import type { Prisma } from '@prisma/client';
import {
  computeAssessmentSummary,
  evaluateKpiEntry,
  type KpiComputedEntry,
  type KpiMonthlyEntryInput,
} from './kpi';
import {
  computeChangeBatchMonthlyMetrics,
  getDefaultChangeBatchRule,
  type ChangeBatchMonthlyInput,
} from './kpi-change-batch';
import {
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
  type SerializedKpiAssessment,
} from './kpi-server';

export async function syncChangeBatchToAssessmentTx(
  tx: Prisma.TransactionClient,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    assessmentId: string;
    ownerUsername?: string;
  }
): Promise<SerializedKpiAssessment | null> {
  if (!('kpiChangeBatchRecord' in tx) || !tx.kpiChangeBatchRecord) {
    return null;
  }

  const assessmentRow = await tx.kpiAssessment.findUnique({
    where: { id: params.assessmentId },
    include: { entries: true },
  });
  if (!assessmentRow || assessmentRow.periode !== params.year) return null;

  const assessment = serializeKpiAssessment(assessmentRow);
  const rule = getDefaultChangeBatchRule(assessment.indicators);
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

  const [allMonthGroups, errMonthGroups, gradeMonthGroups] = await Promise.all([
    tx.kpiChangeBatchRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
    }),
    tx.kpiChangeBatchRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, isChangeBatch: true },
      _count: { id: true },
    }),
    tx.kpiChangeBatchRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, changeType: 'change_grade' },
      _count: { id: true },
    }),
  ]);

  const errByMonth = new Map<number, number>();
  for (const eg of errMonthGroups) errByMonth.set(eg.month, eg._count.id);
  const gradeByMonth = new Map<number, number>();
  for (const gg of gradeMonthGroups) gradeByMonth.set(gg.month, gg._count.id);

  const monthlyInputs: ChangeBatchMonthlyInput[] = allMonthGroups.map((mg) => ({
    month: mg.month,
    hasData: true,
    totalCount: mg._count.id,
    changeBatchCount: errByMonth.get(mg.month) ?? 0,
    changeGradeCount: gradeByMonth.get(mg.month) ?? 0,
  }));

  const { months } = computeChangeBatchMonthlyMetrics({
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

  const scopeLabel = formatKpiModuleScopeLabel(params.gudangId, params.gudangIds);
  for (const mRow of months) {
    if (mRow.hasData && mRow.achievementPct !== null) {
      inputMap.set(`${rule.code}:${mRow.month}`, {
        indicatorCode: rule.code,
        month: mRow.month,
        numerator: mRow.changeBatchCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto-sync Change Batch (${scopeLabel}): ${mRow.changeBatchCount} Change Batch (error) · ${mRow.changeGradeCount} Change Grade (OK) / ${mRow.totalCount} total 309`,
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
