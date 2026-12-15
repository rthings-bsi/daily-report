import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import { type KpiIndicatorRule, type KpiMonthlyEntryInput } from './kpi';
import {
  computeDowntimeSupplyMonthlyMetrics,
  DEFAULT_KPI_MACHINES,
  getDefaultWipSupplyRule,
  type DowntimeSupplyMonthlyInput,
  type MachineMasterItem,
} from './kpi-downtime-supply';
import {
  applySyncedKpiEntriesTx,
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

const EXSPANSI_GUDANG_13_MACHINES = new Set([
  'DEB-510',
  'EXSW-502',
  'EXSW-503',
  'EBR-507',
  'HZS-501',
]);

export async function ensureDefaultMachineMaster(): Promise<MachineMasterItem[]> {
  if (!('kpiMachineMaster' in prisma) || !prisma.kpiMachineMaster) {
    return DEFAULT_KPI_MACHINES;
  }

  let machines = await prisma.kpiMachineMaster.findMany({
    orderBy: [{ area: 'asc' }, { gudangId: 'asc' }, { machineCode: 'asc' }],
  });

  if (machines.length === 0) {
    await prisma.kpiMachineMaster.createMany({
      data: DEFAULT_KPI_MACHINES.map((item) => ({
        machineCode: item.machineCode,
        area: item.area,
        gudangId: item.gudangId,
      })),
    });
    machines = await prisma.kpiMachineMaster.findMany({
      orderBy: [{ area: 'asc' }, { gudangId: 'asc' }, { machineCode: 'asc' }],
    });
    return machines;
  }

  // Migrasi satu kali untuk data lama Area 01/02 -> Existing, Area 03 -> Exspansi (G13/G12)
  // serta pastikan mesin Exspansi Gudang 13 (termasuk DEB-510) tidak tertinggal di Gudang 12
  const legacyArea3G13 = Array.from(EXSPANSI_GUDANG_13_MACHINES);
  const hasLegacyAreas = machines.some(
    (m) => m.area === 'Area 01' || m.area === 'Area 02' || m.area === 'Area 03'
  );
  const needsExspansiG13Sync = machines.some(
    (m) => m.area === 'Exspansi' && EXSPANSI_GUDANG_13_MACHINES.has(m.machineCode) && m.gudangId !== 13
  );
  if (hasLegacyAreas || needsExspansiG13Sync) {
    const tasks: Promise<unknown>[] = [];
    if (hasLegacyAreas) {
      tasks.push(
        prisma.kpiMachineMaster.updateMany({
          where: { area: { in: ['Area 01', 'Area 02'] } },
          data: { area: 'Existing' },
        }),
        prisma.kpiDowntimeSupplyRecord.updateMany({
          where: { area: { in: ['Area 01', 'Area 02'] } },
          data: { area: 'Existing' },
        }),
        prisma.kpiMachineMaster.updateMany({
          where: { area: 'Area 03', machineCode: { in: legacyArea3G13 } },
          data: { area: 'Exspansi', gudangId: 13 },
        }),
        prisma.kpiDowntimeSupplyRecord.updateMany({
          where: { area: 'Area 03', machineCode: { in: legacyArea3G13 } },
          data: { area: 'Exspansi', gudangId: 13 },
        }),
        prisma.kpiMachineMaster.updateMany({
          where: { area: 'Area 03', machineCode: { notIn: legacyArea3G13 } },
          data: { area: 'Exspansi', gudangId: 12 },
        }),
        prisma.kpiDowntimeSupplyRecord.updateMany({
          where: { area: 'Area 03', machineCode: { notIn: legacyArea3G13 } },
          data: { area: 'Exspansi', gudangId: 12 },
        })
      );
    }
    if (needsExspansiG13Sync) {
      tasks.push(
        prisma.kpiMachineMaster.updateMany({
          where: { area: 'Exspansi', machineCode: { in: legacyArea3G13 }, gudangId: { not: 13 } },
          data: { gudangId: 13 },
        }),
        prisma.kpiDowntimeSupplyRecord.updateMany({
          where: { area: 'Exspansi', machineCode: { in: legacyArea3G13 }, gudangId: { not: 13 } },
          data: { gudangId: 13 },
        })
      );
    }
    await Promise.all(tasks);

    machines = await prisma.kpiMachineMaster.findMany({
      orderBy: [{ area: 'asc' }, { gudangId: 'asc' }, { machineCode: 'asc' }],
    });
  }

  return machines;
}

export async function collectDowntimeSupplySyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    ownerUsername?: string;
    indicators: KpiIndicatorRule[];
  }
): Promise<{ entries: KpiMonthlyEntryInput[]; totalCount: number; skipped: boolean }> {
  if (!('kpiDowntimeSupplyRecord' in client) || !client.kpiDowntimeSupplyRecord) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const rule = getDefaultWipSupplyRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    params.ownerUsername
  );

  const [allMonthGroups, onTimeMonthGroups] = await Promise.all([
    client.kpiDowntimeSupplyRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
      _sum: { tungguBahan: true },
    }),
    client.kpiDowntimeSupplyRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, isOnTime: true },
      _count: { id: true },
    }),
  ]);

  const onTimeByMonth = new Map<number, number>();
  for (const og of onTimeMonthGroups) {
    onTimeByMonth.set(og.month, og._count.id);
  }

  let totalRecords = 0;
  const monthlyInputs: DowntimeSupplyMonthlyInput[] = allMonthGroups.map((mg) => {
    const totalCount = mg._count.id;
    totalRecords += totalCount;
    const onTimeCount = onTimeByMonth.get(mg.month) ?? 0;
    return {
      month: mg.month,
      hasData: true,
      totalCount,
      onTimeCount,
      downtimeCount: Math.max(0, totalCount - onTimeCount),
      totalDowntimeMinutes: mg._sum.tungguBahan ?? 0,
    };
  });

  const { months } = computeDowntimeSupplyMonthlyMetrics({
    monthlyTotals: monthlyInputs,
    indicatorRule: rule,
  });

  const scopeLabel = formatKpiModuleScopeLabel(params.gudangId, params.gudangIds);
  const entries: KpiMonthlyEntryInput[] = [];
  for (const mRow of months) {
    if (mRow.hasData && mRow.achievementPct !== null) {
      entries.push({
        indicatorCode: rule.code,
        month: mRow.month,
        numerator: mRow.onTimeCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari Downtime Supply (${mRow.onTimeCount}/${mRow.totalCount} on-time, ${mRow.totalDowntimeMinutes} mnt · ${scopeLabel})`,
      });
    }
  }

  return { entries, totalCount: totalRecords, skipped: false };
}

export async function syncDowntimeSupplyToAssessmentTx(
  tx: Prisma.TransactionClient,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    assessmentId: string;
    ownerUsername?: string;
  }
): Promise<SerializedKpiAssessment | null> {
  const assessmentRow = await tx.kpiAssessment.findUnique({
    where: { id: params.assessmentId },
    include: { entries: true },
  });
  if (!assessmentRow) return null;

  const assessment = serializeKpiAssessment(assessmentRow);
  const collected = await collectDowntimeSupplySyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    gudangIds: params.gudangIds,
    ownerUsername: params.ownerUsername || assessmentRow.createdBy || undefined,
    indicators: assessment.indicators,
  });
  if (collected.skipped) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
