import type { Prisma } from '@prisma/client';
import { type KpiIndicatorRule, type KpiMonthlyEntryInput } from './kpi';
import {
  computeSlowMovingMonthlyMetrics,
  computeSlowMovingOutByMonth,
  getDefaultPemanfaatanSmRule,
  isUnfifoRateIndicator,
  isUnfifoValue,
} from './kpi-slow-moving';
import {
  applySyncedKpiEntriesTx,
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  getKpiSlowMovingPlanForOwner,
  serializeKpiAssessment,
  type KpiSmPlanVariant,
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
    planOwnerUsername?: string;
    indicators: KpiIndicatorRule[];
    existingPlan?: KpiStoredSlowMovingPlan | null;
    unfifoOnly?: boolean;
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

  const useUnfifo = params.unfifoOnly ?? isUnfifoRateIndicator(rule);
  const planVariant: KpiSmPlanVariant = useUnfifo ? 'unfifo' : 'sm';

  let planRow: KpiStoredSlowMovingPlan | null = null;
  if (params.existingPlan !== undefined) {
    planRow = params.existingPlan;
  } else {
    const readPlan = async (targetOwner: string): Promise<KpiStoredSlowMovingPlan | null> => {
      const primary = await getKpiSlowMovingPlanForOwner(client, {
        owner: targetOwner,
        year: params.year,
        gudangId: params.gudangId,
        variant: planVariant,
      });
      if (primary && primary.monthlyPlanKgJson !== '{}') return primary;
      if (useUnfifo) {
        const fallback = await getKpiSlowMovingPlanForOwner(client, {
          owner: targetOwner,
          year: params.year,
          gudangId: params.gudangId,
          variant: 'sm',
        });
        if (fallback) return fallback;
      }
      return primary;
    };

    if (params.planOwnerUsername && params.planOwnerUsername !== params.ownerUsername) {
      const selfPlan = await readPlan(params.planOwnerUsername);
      if (selfPlan && selfPlan.monthlyPlanKgJson !== '{}') {
        planRow = selfPlan;
      }
    }
    if (!planRow) {
      planRow = await readPlan(params.ownerUsername);
    }
  }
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

  const [rawCurrentYearRows, rawPrevDecRows] = await Promise.all([
    client.kpiSlowMovingRecord.findMany({
      where: scopeWhere,
      select: {
        month: true,
        gudangId: true,
        material: true,
        batch: true,
        unfifo: true,
        stokBom: true,
        stockEomKg: true,
      },
    }),
    client.kpiSlowMovingRecord.findMany({
      where: prevDecWhere,
      select: {
        month: true,
        gudangId: true,
        material: true,
        batch: true,
        unfifo: true,
        stokBom: true,
        stockEomKg: true,
      },
    }),
  ]);

  const currentYearRows = useUnfifo
    ? rawCurrentYearRows.filter((r) => isUnfifoValue(r.unfifo))
    : rawCurrentYearRows;
  const prevDecRows = useUnfifo
    ? rawPrevDecRows.filter((r) => isUnfifoValue(r.unfifo))
    : rawPrevDecRows;

  const { monthlyInputs, prevYearDecEomKg } = computeSlowMovingOutByMonth(
    prevDecRows,
    currentYearRows
  );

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
        notes: useUnfifo
          ? `Auto dari UNFIFO Rate (${scopeLabel} · filter UNFIFO)`
          : `Auto dari Slow Moving (${scopeLabel})`,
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
    planOwnerUsername?: string;
    unfifoOnly?: boolean;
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
    planOwnerUsername: params.planOwnerUsername,
    indicators: assessment.indicators,
    unfifoOnly: params.unfifoOnly,
  });
  if (collected.skipped || !collected.planRow) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
