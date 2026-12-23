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

  const grouped = await client.kpiMaterialQualityRecord.groupBy({
    by: ['month', 'isClosed'],
    where: scopeWhere,
    _count: { id: true },
  });

  const byMonth = new Map<number, { total: number; closed: number }>();
  for (const g of grouped) {
    const cur = byMonth.get(g.month) ?? { total: 0, closed: 0 };
    cur.total += g._count.id;
    if (g.isClosed) cur.closed += g._count.id;
    byMonth.set(g.month, cur);
  }

  let totalRecords = 0;
  const monthlyInputs: MaterialQualityMonthlyInput[] = Array.from(byMonth.entries()).map(
    ([month, v]) => {
      totalRecords += v.total;
      return {
        month,
        hasData: true,
        totalCount: v.total,
        closedCount: v.closed,
        openCount: Math.max(0, v.total - v.closed),
      };
    }
  );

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
