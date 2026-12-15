import type { Prisma } from '@prisma/client';
import { type KpiIndicatorRule, type KpiMonthlyEntryInput } from './kpi';
import {
  computeChangeBatchMonthlyMetrics,
  getDefaultChangeBatchRule,
  type ChangeBatchMonthlyInput,
} from './kpi-change-batch';
import {
  applySyncedKpiEntriesTx,
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

export async function collectChangeBatchSyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    ownerUsername?: string;
    indicators: KpiIndicatorRule[];
  }
): Promise<{ entries: KpiMonthlyEntryInput[]; totalCount: number; skipped: boolean }> {
  if (!('kpiChangeBatchRecord' in client) || !client.kpiChangeBatchRecord) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const rule = getDefaultChangeBatchRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    params.ownerUsername
  );

  const [allMonthGroups, errMonthGroups, gradeMonthGroups] = await Promise.all([
    client.kpiChangeBatchRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
    }),
    client.kpiChangeBatchRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, isChangeBatch: true },
      _count: { id: true },
    }),
    client.kpiChangeBatchRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, changeType: 'change_grade' },
      _count: { id: true },
    }),
  ]);

  const errByMonth = new Map<number, number>();
  for (const eg of errMonthGroups) errByMonth.set(eg.month, eg._count.id);
  const gradeByMonth = new Map<number, number>();
  for (const gg of gradeMonthGroups) gradeByMonth.set(gg.month, gg._count.id);

  let totalRecords = 0;
  const monthlyInputs: ChangeBatchMonthlyInput[] = allMonthGroups.map((mg) => {
    totalRecords += mg._count.id;
    return {
      month: mg.month,
      hasData: true,
      totalCount: mg._count.id,
      changeBatchCount: errByMonth.get(mg.month) ?? 0,
      changeGradeCount: gradeByMonth.get(mg.month) ?? 0,
    };
  });

  const { months } = computeChangeBatchMonthlyMetrics({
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
        numerator: mRow.changeBatchCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto-sync Change Batch (${scopeLabel}): ${mRow.changeBatchCount} Change Batch (error) · ${mRow.changeGradeCount} Change Grade (OK) / ${mRow.totalCount} total 309`,
      });
    }
  }

  return { entries, totalCount: totalRecords, skipped: false };
}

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
  const collected = await collectChangeBatchSyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    gudangIds: params.gudangIds,
    ownerUsername: params.ownerUsername || assessmentRow.createdBy || undefined,
    indicators: assessment.indicators,
  });
  if (collected.skipped) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
