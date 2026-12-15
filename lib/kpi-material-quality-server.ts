import type { Prisma } from '@prisma/client';
import { type KpiIndicatorRule, type KpiMonthlyEntryInput } from './kpi';
import {
  computeMaterialQualityMonthlyMetrics,
  getDefaultMaterialQualityRule,
  type MaterialQualityMonthlyInput,
} from './kpi-material-quality';
import {
  applySyncedKpiEntriesTx,
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

export async function collectMaterialQualitySyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    ownerUsername?: string;
    indicators: KpiIndicatorRule[];
  }
): Promise<{
  entries: KpiMonthlyEntryInput[];
  totalCount: number;
  skipped: boolean;
  ruleCode: string;
}> {
  if (!('kpiMaterialQualityRecord' in client) || !client.kpiMaterialQualityRecord) {
    return { entries: [], totalCount: 0, skipped: true, ruleCode: 'material_quality' };
  }

  const rule = getDefaultMaterialQualityRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], totalCount: 0, skipped: true, ruleCode: rule.code };
  }

  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    params.ownerUsername
  );

  const [allMonthGroups, closedMonthGroups] = await Promise.all([
    client.kpiMaterialQualityRecord.groupBy({
      by: ['month'],
      where: scopeWhere,
      _count: { id: true },
    }),
    client.kpiMaterialQualityRecord.groupBy({
      by: ['month'],
      where: { ...scopeWhere, isClosed: true },
      _count: { id: true },
    }),
  ]);

  const closedByMonth = new Map<number, number>();
  for (const cg of closedMonthGroups) {
    closedByMonth.set(cg.month, cg._count.id);
  }

  let totalRecords = 0;
  const monthlyInputs: MaterialQualityMonthlyInput[] = allMonthGroups.map((mg) => {
    const totalCount = mg._count.id;
    totalRecords += totalCount;
    const closedCount = closedByMonth.get(mg.month) ?? 0;
    return {
      month: mg.month,
      hasData: true,
      totalCount,
      closedCount,
      openCount: Math.max(0, totalCount - closedCount),
    };
  });

  const { months } = computeMaterialQualityMonthlyMetrics({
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
        numerator: mRow.closedCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari Material Quality (${mRow.closedCount}/${mRow.totalCount} closed · ${scopeLabel})`,
      });
    }
  }

  return { entries, totalCount: totalRecords, skipped: false, ruleCode: rule.code };
}

export async function syncMaterialQualityToAssessmentTx(
  tx: Prisma.TransactionClient,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    assessmentId: string;
    ownerUsername?: string;
  }
): Promise<SerializedKpiAssessment | null> {
  if (!('kpiMaterialQualityRecord' in tx) || !tx.kpiMaterialQualityRecord) {
    return null;
  }

  const assessmentRow = await tx.kpiAssessment.findUnique({
    where: { id: params.assessmentId },
    include: { entries: true },
  });
  if (!assessmentRow) return null;

  const assessment = serializeKpiAssessment(assessmentRow);
  const collected = await collectMaterialQualitySyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    gudangIds: params.gudangIds,
    ownerUsername: params.ownerUsername || assessmentRow.createdBy || undefined,
    indicators: assessment.indicators,
  });
  if (collected.skipped) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
