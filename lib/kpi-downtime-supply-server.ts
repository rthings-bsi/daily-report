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

export async function ensureDefaultMachineMaster(): Promise<MachineMasterItem[]> {
  if (!('kpiMachineMaster' in prisma) || !prisma.kpiMachineMaster) {
    return DEFAULT_KPI_MACHINES;
  }

  const count = await prisma.kpiMachineMaster.count();
  if (count === 0) {
    for (const item of DEFAULT_KPI_MACHINES) {
      await prisma.kpiMachineMaster.upsert({
        where: { machineCode: item.machineCode },
        update: {},
        create: {
          machineCode: item.machineCode,
          area: item.area,
          gudangId: item.gudangId,
        },
      });
    }
  }

  return prisma.kpiMachineMaster.findMany({
    orderBy: [{ area: 'asc' }, { gudangId: 'asc' }, { machineCode: 'asc' }],
  });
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
