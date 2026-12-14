import type { Prisma } from '@prisma/client';
import {
  computeAssessmentSummary,
  evaluateKpiEntry,
  type KpiComputedEntry,
  type KpiMonthlyEntryInput,
} from './kpi';
import {
  computeSetlMonthlyMetrics,
  getDefaultSetlRule,
  type SetlMonthlyInput,
} from './kpi-setl';
import {
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
  type SerializedKpiAssessment,
} from './kpi-server';

export async function syncSetlToAssessmentTx(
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
  const rule = getDefaultSetlRule(assessment.indicators);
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

  const [allMonthGroups, validMonthGroups] = await Promise.all([
    tx.kpiSetlRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
    }),
    tx.kpiSetlRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, isValid: true },
      _count: { id: true },
    }),
  ]);

  const validByMonth = new Map<number, number>();
  for (const vg of validMonthGroups) {
    validByMonth.set(vg.month, vg._count.id);
  }

  const monthlyInputs: SetlMonthlyInput[] = allMonthGroups.map((mg) => {
    const totalCount = mg._count.id;
    const validCount = validByMonth.get(mg.month) ?? 0;
    return {
      month: mg.month,
      hasData: true,
      totalCount,
      validCount,
      invalidCount: Math.max(0, totalCount - validCount),
    };
  });

  const { months } = computeSetlMonthlyMetrics({
    monthlyTotals: monthlyInputs,
    indicatorRule: rule,
  });

  // Merge with existing entries of other indicators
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
        numerator: mRow.validCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari SETL (${mRow.validCount}/${mRow.totalCount} · ${formatKpiModuleScopeLabel(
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
