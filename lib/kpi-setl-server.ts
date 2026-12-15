import type { Prisma } from '@prisma/client';
import { type KpiIndicatorRule, type KpiMonthlyEntryInput } from './kpi';
import {
  computeSetlMonthlyMetrics,
  getDefaultSetlRule,
  type SetlMonthlyInput,
} from './kpi-setl';
import {
  applySyncedKpiEntriesTx,
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

export async function collectSetlSyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    ownerUsername?: string;
    indicators: KpiIndicatorRule[];
  }
): Promise<{ entries: KpiMonthlyEntryInput[]; totalCount: number; skipped: boolean }> {
  if (!('kpiSetlRecord' in client) || !client.kpiSetlRecord) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const rule = getDefaultSetlRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    params.ownerUsername
  );

  const [allMonthGroups, validMonthGroups] = await Promise.all([
    client.kpiSetlRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
    }),
    client.kpiSetlRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, isValid: true },
      _count: { id: true },
    }),
  ]);

  const validByMonth = new Map<number, number>();
  for (const vg of validMonthGroups) {
    validByMonth.set(vg.month, vg._count.id);
  }

  let totalRecords = 0;
  const monthlyInputs: SetlMonthlyInput[] = allMonthGroups.map((mg) => {
    const totalCount = mg._count.id;
    totalRecords += totalCount;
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

  const scopeLabel = formatKpiModuleScopeLabel(params.gudangId, params.gudangIds);
  const entries: KpiMonthlyEntryInput[] = [];
  for (const mRow of months) {
    if (mRow.hasData && mRow.achievementPct !== null) {
      entries.push({
        indicatorCode: rule.code,
        month: mRow.month,
        numerator: mRow.validCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari SETL (${mRow.validCount}/${mRow.totalCount} · ${scopeLabel})`,
      });
    }
  }

  return { entries, totalCount: totalRecords, skipped: false };
}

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
  const collected = await collectSetlSyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    gudangIds: params.gudangIds,
    ownerUsername: params.ownerUsername || assessmentRow.createdBy || undefined,
    indicators: assessment.indicators,
  });
  if (collected.skipped) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
