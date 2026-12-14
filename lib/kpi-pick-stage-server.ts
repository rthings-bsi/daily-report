import type { Prisma } from '@prisma/client';
import { ApiError } from './api-helpers';
import { prisma } from './db';
import {
  computeAssessmentSummary,
  evaluateKpiEntry,
  type KpiComputedEntry,
  type KpiMonthlyEntryInput,
} from './kpi';
import {
  computePickStageMonthlyMetrics,
  DEFAULT_PICKING_SLOCS,
  getDefaultPickStageRule,
  normalizePickingSlocs,
  PICK_STAGE_SLOCS_SETTING_KEY,
  type PickStageMonthlyInput,
} from './kpi-pick-stage';
import {
  buildKpiModuleSyncScopeWhere,
  formatKpiModuleScopeLabel,
  listAllKpiModuleLinksForYearsTx,
  serializeKpiAssessment,
  type SerializedKpiAssessment,
} from './kpi-server';

type PrismaLike = Prisma.TransactionClient | typeof prisma;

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
  const rule = getDefaultPickStageRule(assessment.indicators);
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

  const [allMonthGroups, accurateMonthGroups, noLabelMonthGroups, wrongSlocMonthGroups] =
    await Promise.all([
      tx.kpiPickStageRecord.groupBy({
        by: ['month'],
        where: scopeWhere,
        _count: { id: true },
      }),
      tx.kpiPickStageRecord.groupBy({
        by: ['month'],
        where: { ...scopeWhere, isAccurate: true },
        _count: { id: true },
      }),
      tx.kpiPickStageRecord.groupBy({
        by: ['month'],
        where: { ...scopeWhere, failReason: 'no_label' },
        _count: { id: true },
      }),
      tx.kpiPickStageRecord.groupBy({
        by: ['month'],
        where: { ...scopeWhere, failReason: 'wrong_sloc' },
        _count: { id: true },
      }),
    ]);

  const accByMonth = new Map<number, number>();
  for (const ag of accurateMonthGroups) accByMonth.set(ag.month, ag._count.id);
  const noLblByMonth = new Map<number, number>();
  for (const ng of noLabelMonthGroups) noLblByMonth.set(ng.month, ng._count.id);
  const wrgByMonth = new Map<number, number>();
  for (const wg of wrongSlocMonthGroups) wrgByMonth.set(wg.month, wg._count.id);

  const monthlyInputs: PickStageMonthlyInput[] = allMonthGroups.map((mg) => {
    const totalCount = mg._count.id;
    const accurateCount = accByMonth.get(mg.month) ?? 0;
    return {
      month: mg.month,
      hasData: true,
      totalCount,
      accurateCount,
      inaccurateCount: Math.max(0, totalCount - accurateCount),
      noLabelCount: noLblByMonth.get(mg.month) ?? 0,
      wrongSlocCount: wrgByMonth.get(mg.month) ?? 0,
    };
  });

  const { months } = computePickStageMonthlyMetrics({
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
        numerator: mRow.accurateCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto-sync Pick & Stage (${scopeLabel}): ${mRow.accurateCount}/${mRow.totalCount} OK (${mRow.noLabelCount} desktop/no label · ${mRow.wrongSlocCount} salah SLoc)`,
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
