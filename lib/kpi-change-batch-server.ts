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

  const grouped = await client.kpiChangeBatchRecord.groupBy({
    by: ['month', 'isChangeBatch', 'changeType'],
    where: scopeWhere,
    _count: { id: true },
  });

  const byMonth = new Map<number, { total: number; err: number; grade: number }>();
  for (const g of grouped) {
    const cur = byMonth.get(g.month) ?? { total: 0, err: 0, grade: 0 };
    cur.total += g._count.id;
    if (g.isChangeBatch) cur.err += g._count.id;
    if (g.changeType === 'change_grade') cur.grade += g._count.id;
    byMonth.set(g.month, cur);
  }

  let totalRecords = 0;
  const monthlyInputs: ChangeBatchMonthlyInput[] = Array.from(byMonth.entries()).map(
    ([month, v]) => {
      totalRecords += v.total;
      return {
        month,
        hasData: true,
        totalCount: v.total,
        changeBatchCount: v.err,
        changeGradeCount: v.grade,
      };
    }
  );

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
