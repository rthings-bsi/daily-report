import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import {
  computeAssessmentSummary,
  evaluateKpiEntry,
  type KpiComputedEntry,
  type KpiMonthlyEntryInput,
} from './kpi';
import {
  computeDowntimeSupplyMonthlyMetrics,
  DEFAULT_KPI_MACHINES,
  getDefaultWipSupplyRule,
  type DowntimeSupplyMonthlyInput,
  type MachineMasterItem,
} from './kpi-downtime-supply';
import {
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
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
  const rule = getDefaultWipSupplyRule(assessment.indicators);
  if (!assessment.indicators.some((i) => i.code === rule.code)) {
    return null;
  }

  const owner = params.ownerUsername || assessmentRow.createdBy || undefined;
  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    owner
  );

  const [allMonthGroups, onTimeMonthGroups] = await Promise.all([
    tx.kpiDowntimeSupplyRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
      _sum: { tungguBahan: true },
    }),
    tx.kpiDowntimeSupplyRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, isOnTime: true },
      _count: { id: true },
    }),
  ]);

  const onTimeByMonth = new Map<number, number>();
  for (const og of onTimeMonthGroups) {
    onTimeByMonth.set(og.month, og._count.id);
  }

  const monthlyInputs: DowntimeSupplyMonthlyInput[] = allMonthGroups.map((mg) => {
    const totalCount = mg._count.id;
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

  const inputMap = new Map<string, KpiMonthlyEntryInput>();
  for (const e of assessment.entries) {
    inputMap.set(`${e.indicatorCode}:${e.month}`, {
      indicatorCode: e.indicatorCode,
      month: e.month,
      numerator: e.numerator,
      denominator: e.denominator,
      achievementPct: e.achievementPct,
      notes: e.notes,
    });
  }

  for (const mRow of months) {
    if (mRow.hasData && mRow.achievementPct !== null) {
      inputMap.set(`${rule.code}:${mRow.month}`, {
        indicatorCode: rule.code,
        month: mRow.month,
        numerator: mRow.onTimeCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari Downtime Supply (${mRow.onTimeCount}/${mRow.totalCount} on-time, ${mRow.totalDowntimeMinutes} mnt · ${formatKpiModuleScopeLabel(
          params.gudangId,
          params.gudangIds
        )})`,
      });
    }
  }

  const indMap = new Map(assessment.indicators.map((i) => [i.code, i]));
  const computedEntries: KpiComputedEntry[] = [];
  for (const inp of inputMap.values()) {
    const ind = indMap.get(inp.indicatorCode);
    if (!ind) continue;
    const evaluated = evaluateKpiEntry(inp, ind);
    if (evaluated.achievementPct !== null) {
      computedEntries.push(evaluated);
    }
  }

  const summary = computeAssessmentSummary(
    assessment.indicators,
    computedEntries,
    assessment.gradeScale
  );

  await tx.kpiAssessment.update({
    where: { id: assessment.id },
    data: {
      avgScore: summary.avgScore,
      finalGrade: summary.finalGrade,
      activeMonths: summary.activeMonths,
      monthlySummaryJson: JSON.stringify(summary.monthlySummary),
    },
  });

  await tx.kpiMonthlyEntry.deleteMany({ where: { assessmentId: assessment.id } });
  if (computedEntries.length > 0) {
    await tx.kpiMonthlyEntry.createMany({
      data: computedEntries.map((ce) => ({
        assessmentId: assessment.id,
        indicatorCode: ce.indicatorCode,
        month: ce.month,
        numerator: ce.numerator,
        denominator: ce.denominator,
        achievementPct: ce.achievementPct,
        tier: ce.tier,
        tierScore: ce.tierScore,
        points: ce.points,
        notes: ce.notes,
      })),
    });
  }

  const updated = await tx.kpiAssessment.findUniqueOrThrow({
    where: { id: assessment.id },
    include: { entries: { orderBy: [{ month: 'asc' }] } },
  });

  return serializeKpiAssessment(updated);
}
