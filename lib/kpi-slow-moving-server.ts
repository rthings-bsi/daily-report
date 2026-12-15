import type { Prisma } from '@prisma/client';
import { type KpiIndicatorRule, type KpiMonthlyEntryInput } from './kpi';
import {
  computeSlowMovingMonthlyMetrics,
  getDefaultPemanfaatanSmRule,
  type SlowMovingMonthlyInput,
} from './kpi-slow-moving';
import {
  applySyncedKpiEntriesTx,
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  getKpiSlowMovingPlanForOwner,
  serializeKpiAssessment,
  type KpiStoredSlowMovingPlan,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

export async function collectSlowMovingSyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    ownerUsername: string;
    indicators: KpiIndicatorRule[];
    existingPlan?: KpiStoredSlowMovingPlan | null;
  }
): Promise<{
  entries: KpiMonthlyEntryInput[];
  planRow: KpiStoredSlowMovingPlan | null;
  skipped: boolean;
  hasPlan: boolean;
}> {
  const rule = getDefaultPemanfaatanSmRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], planRow: null, skipped: true, hasPlan: false };
  }

  const planRow =
    params.existingPlan !== undefined
      ? params.existingPlan
      : await getKpiSlowMovingPlanForOwner(client, {
          owner: params.ownerUsername,
          year: params.year,
          gudangId: params.gudangId,
        });
  if (!planRow) {
    return { entries: [], planRow: null, skipped: false, hasPlan: false };
  }

  const hasPlan = planRow.monthlyPlanKgJson !== '{}';
  let monthlyPlanKg: Record<number, number> = {};
  try {
    const parsed = JSON.parse(planRow.monthlyPlanKgJson) as Record<string, number>;
    for (const [k, v] of Object.entries(parsed)) {
      const m = parseInt(k, 10);
      if (m >= 1 && m <= 12 && Number.isFinite(v)) {
        monthlyPlanKg[m] = v;
      }
    }
  } catch {
    monthlyPlanKg = {};
  }

  if (Object.keys(monthlyPlanKg).length === 0) {
    return { entries: [], planRow, skipped: false, hasPlan };
  }

  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    params.ownerUsername
  );
  const prevDecWhere = {
    ...buildKpiModuleSyncScopeWhere(
      params.year - 1,
      params.gudangId,
      params.gudangIds,
      params.ownerUsername
    ),
    month: 12,
  };

  const [monthGroups, prevDecAgg] = await Promise.all([
    client.kpiSlowMovingRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
      _sum: { stokBom: true, stockEomKg: true },
    }),
    client.kpiSlowMovingRecord.aggregate({
      where: prevDecWhere,
      _count: { id: true },
      _sum: { stockEomKg: true },
    }),
  ]);

  const prevYearDecEomKg =
    (prevDecAgg._count.id ?? 0) > 0 ? (prevDecAgg._sum.stockEomKg ?? 0) : null;

  const monthlyInputs: SlowMovingMonthlyInput[] = monthGroups.map((g) => ({
    month: g.month,
    hasData: true,
    batchCount: g._count.id,
    totalBom: g._sum.stokBom ?? 0,
    totalEomKg: g._sum.stockEomKg ?? 0,
  }));

  const { months } = computeSlowMovingMonthlyMetrics({
    monthlyTotals: monthlyInputs,
    prevYearDecEomKg,
    manualBaselineJanKg: planRow.baselinePrevYearDecKg ?? null,
    monthlyPlanKg,
    indicatorRule: rule,
  });

  const scopeLabel = formatKpiModuleScopeLabel(params.gudangId, params.gudangIds);
  const entries: KpiMonthlyEntryInput[] = [];
  for (const mRow of months) {
    if (mRow.achievementPct !== null && mRow.pengeluaranKg !== null && mRow.planKg !== null) {
      entries.push({
        indicatorCode: rule.code,
        month: mRow.month,
        numerator: mRow.pengeluaranKg,
        denominator: mRow.planKg,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari Slow Moving (${scopeLabel})`,
      });
    }
  }

  return { entries, planRow, skipped: false, hasPlan };
}

export async function syncSlowMovingPlanToAssessmentTx(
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
  const owner = params.ownerUsername || assessmentRow.createdBy || 'admin';
  const collected = await collectSlowMovingSyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    gudangIds: params.gudangIds,
    ownerUsername: owner,
    indicators: assessment.indicators,
  });
  if (collected.skipped || !collected.planRow) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
