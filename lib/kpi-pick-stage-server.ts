import type { Prisma } from '@prisma/client';
import { ApiError } from './api-helpers';
import { prisma } from './db';
import { type KpiIndicatorRule, type KpiMonthlyEntryInput } from './kpi';
import {
  computePickStageMonthlyMetrics,
  DEFAULT_PICKING_SLOCS,
  getDefaultPickStageRule,
  normalizePickingSlocs,
  PICK_STAGE_SLOCS_SETTING_KEY,
  type PickStageMonthlyInput,
} from './kpi-pick-stage';
import {
  applySyncedKpiEntriesTx,
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  invalidateKpiCaches,
  listAllKpiModuleLinksForYearsTx,
  serializeKpiAssessment,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

export async function getPickingSlocs(client: PrismaLike = prisma): Promise<string[]> {
  try {
    const row = await client.systemSetting.findUnique({
      where: { key: PICK_STAGE_SLOCS_SETTING_KEY },
    });
    if (!row?.value) return [...DEFAULT_PICKING_SLOCS];
    const parsed = JSON.parse(row.value) as unknown;
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { slocs?: unknown }).slocs)
        ? (parsed as { slocs: unknown[] }).slocs
        : null;
    if (!rawList) return [...DEFAULT_PICKING_SLOCS];
    const normalized = normalizePickingSlocs(rawList.map(String));
    return normalized.length > 0 ? normalized : [...DEFAULT_PICKING_SLOCS];
  } catch {
    return [...DEFAULT_PICKING_SLOCS];
  }
}

export async function collectPickStageSyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    ownerUsername?: string;
    indicators: KpiIndicatorRule[];
  }
): Promise<{ entries: KpiMonthlyEntryInput[]; totalCount: number; skipped: boolean }> {
  if (!('kpiPickStageRecord' in client) || !client.kpiPickStageRecord) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const rule = getDefaultPickStageRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const scopeWhere = buildKpiModuleSyncScopeWhere(
    params.year,
    params.gudangId,
    params.gudangIds,
    params.ownerUsername
  );

  const grouped = await client.kpiPickStageRecord.groupBy({
    by: ['month', 'isAccurate', 'failReason'],
    where: scopeWhere,
    _count: { id: true },
  });

  const byMonth = new Map<
    number,
    { total: number; accurate: number; noLabel: number; wrongSloc: number }
  >();
  for (const g of grouped) {
    const cur = byMonth.get(g.month) ?? { total: 0, accurate: 0, noLabel: 0, wrongSloc: 0 };
    cur.total += g._count.id;
    if (g.isAccurate) cur.accurate += g._count.id;
    if (g.failReason === 'no_label') cur.noLabel += g._count.id;
    if (g.failReason === 'wrong_sloc') cur.wrongSloc += g._count.id;
    byMonth.set(g.month, cur);
  }

  let totalRecords = 0;
  const monthlyInputs: PickStageMonthlyInput[] = Array.from(byMonth.entries()).map(
    ([month, v]) => {
      totalRecords += v.total;
      return {
        month,
        hasData: true,
        totalCount: v.total,
        accurateCount: v.accurate,
        inaccurateCount: Math.max(0, v.total - v.accurate),
        noLabelCount: v.noLabel,
        wrongSlocCount: v.wrongSloc,
      };
    }
  );

  const { months } = computePickStageMonthlyMetrics({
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
        numerator: mRow.accurateCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto-sync Pick & Stage (${scopeLabel}): ${mRow.accurateCount}/${mRow.totalCount} OK (${mRow.noLabelCount} desktop/no label · ${mRow.wrongSlocCount} salah SLoc)`,
      });
    }
  }

  return { entries, totalCount: totalRecords, skipped: false };
}

export async function syncPickStageToAssessmentTx(
  tx: Prisma.TransactionClient,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    assessmentId: string;
    ownerUsername?: string;
  }
): Promise<SerializedKpiAssessment | null> {
  if (!('kpiPickStageRecord' in tx) || !tx.kpiPickStageRecord) {
    return null;
  }

  const assessmentRow = await tx.kpiAssessment.findUnique({
    where: { id: params.assessmentId },
    include: { entries: true },
  });
  if (!assessmentRow || assessmentRow.periode !== params.year) return null;

  const assessment = serializeKpiAssessment(assessmentRow);
  const collected = await collectPickStageSyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    gudangIds: params.gudangIds,
    ownerUsername: params.ownerUsername || assessmentRow.createdBy || undefined,
    indicators: assessment.indicators,
  });
  if (collected.skipped) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}

export async function savePickingSlocsAndRecalcTx(
  tx: Prisma.TransactionClient,
  rawSlocs: string[]
): Promise<{
  slocs: string[];
  recalculatedAccurate: number;
  recalculatedNoLabel: number;
  recalculatedWrongSloc: number;
  syncedAssessments: string[];
}> {
  const slocs = normalizePickingSlocs(rawSlocs);
  if (slocs.length === 0) {
    throw new ApiError(400, 'Minimal 1 SLoc picking wajib diisi (contoh: 5M18 atau 5E09)');
  }

  await tx.systemSetting.upsert({
    where: { key: PICK_STAGE_SLOCS_SETTING_KEY },
    update: { value: JSON.stringify({ slocs }) },
    create: { key: PICK_STAGE_SLOCS_SETTING_KEY, value: JSON.stringify({ slocs }) },
  });

  let recalculatedAccurate = 0;
  let recalculatedNoLabel = 0;
  let recalculatedWrongSloc = 0;
  const syncedAssessments: string[] = [];

  if ('kpiPickStageRecord' in tx && tx.kpiPickStageRecord) {
    await tx.kpiPickStageRecord.updateMany({
      where: { sloc: { in: slocs } },
      data: { isSlocValid: true },
    });
    await tx.kpiPickStageRecord.updateMany({
      where: { sloc: { notIn: slocs } },
      data: { isSlocValid: false },
    });

    const [noLblRes, okRes, wrgRes, yearRows] = await Promise.all([
      tx.kpiPickStageRecord.updateMany({
        where: { hasLabelId: false },
        data: { isAccurate: false, failReason: 'no_label' },
      }),
      tx.kpiPickStageRecord.updateMany({
        where: { hasLabelId: true, sloc: { in: slocs } },
        data: { isAccurate: true, failReason: 'ok' },
      }),
      tx.kpiPickStageRecord.updateMany({
        where: { hasLabelId: true, sloc: { notIn: slocs } },
        data: { isAccurate: false, failReason: 'wrong_sloc' },
      }),
      tx.kpiPickStageRecord.findMany({
        select: { year: true },
        distinct: ['year'],
      }),
    ]);

    recalculatedAccurate = okRes.count;
    recalculatedNoLabel = noLblRes.count;
    recalculatedWrongSloc = wrgRes.count;
    await invalidateKpiCaches(tx);

    if (yearRows.length > 0) {
      const links = await listAllKpiModuleLinksForYearsTx(tx, {
        moduleKey: 'pick_stage',
        years: yearRows.map((r) => r.year),
      });
      for (const link of links) {
        const res = await syncPickStageToAssessmentTx(tx, {
          year: link.year,
          gudangId: link.gudangId,
          assessmentId: link.linkedAssessmentId,
          ownerUsername: link.owner,
        });
        if (res) syncedAssessments.push(res.employeeName);
      }
    }
  }

  return {
    slocs,
    recalculatedAccurate,
    recalculatedNoLabel,
    recalculatedWrongSloc,
    syncedAssessments,
  };
}
