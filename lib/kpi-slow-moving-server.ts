import type { Prisma } from '@prisma/client';
import {
  computeAssessmentSummary,
  evaluateKpiEntry,
  type KpiComputedEntry,
  type KpiMonthlyEntryInput,
} from './kpi';
import {
  computeSlowMovingMonthlyMetrics,
  getDefaultPemanfaatanSmRule,
  type SlowMovingMonthlyInput,
} from './kpi-slow-moving';
import {
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  getKpiSlowMovingPlanForOwner,
  serializeKpiAssessment,
  type SerializedKpiAssessment,
} from './kpi-server';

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
  const rule = getDefaultPemanfaatanSmRule(assessment.indicators);
  const hasRuleInAssessment = assessment.indicators.some((i) => i.code === rule.code);
  if (!hasRuleInAssessment) return null;

  const owner = params.ownerUsername || assessmentRow.createdBy || 'admin';
  const planRow = await getKpiSlowMovingPlanForOwner(tx, {
    owner,
    year: params.year,
    gudangId: params.gudangId,
  });
  if (!planRow) return null;

  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    owner
  );
  const prevDecWhere = {
    ...buildKpiModuleSyncScopeWhere(params.year - 1, params.gudangId, params.gudangIds, owner),
    month: 12,
  };

  const [monthGroups, prevDecAgg] = await Promise.all([
    tx.kpiSlowMovingRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
      _sum: { stokBom: true, stockEomKg: true },
    }),
    tx.kpiSlowMovingRecord.aggregate({
      where: prevDecWhere,
      _count: { id: true },
      _sum: { stockEomKg: true },
    }),
  ]);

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

  // Merge existing entries (preserving other KPI indicators)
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
    if (mRow.achievementPct !== null && mRow.pengeluaranKg !== null && mRow.planKg !== null) {
      inputMap.set(`${rule.code}:${mRow.month}`, {
        indicatorCode: rule.code,
        month: mRow.month,
        numerator: mRow.pengeluaranKg,
        denominator: mRow.planKg,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari Slow Moving (${formatKpiModuleScopeLabel(params.gudangId, params.gudangIds)})`,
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
