import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import {
  ApiError,
  requirePermission,
  requireUserContext,
  respondError,
} from '@/lib/api-helpers';
import { GUDANG_LIST } from '@/lib/gudang';
import { computeAssessmentSummary, KPI_MONTHS_SHORT, roundTo, type KpiIndicatorRule } from '@/lib/kpi';
import {
  computeSlowMovingMonthlyMetrics,
  computeSlowMovingOutByMonth,
  getDefaultPemanfaatanSmRule,
  getSlowMovingBatchKey,
  isUnfifoValue,
} from '@/lib/kpi-slow-moving';
import {
  buildKpiAssessmentWhere,
  canEditKpiTabs,
  canManageKpiData,
  canPullKpiScorecard,
  getKpiSlowMovingPlanForOwner,
  invalidateKpiCaches,
  listKpiSlowMovingPlansForOwnerTx,
  resolveKpiModuleQueryScope,
  resolveKpiModuleReadContext,
  resolveKpiOwnerFilter,
  serializeKpiAssessment,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    if (!('kpiSlowMovingRecord' in prisma) || !prisma.kpiSlowMovingRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Slow Moving ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');
    const monthParam = parseInt(searchParams.get('month') || '0', 10);
    const search = (searchParams.get('search') || '').trim();
    const unfifoOnly = searchParams.get('unfifoOnly') === '1';
    const planVariant = unfifoOnly ? 'unfifo' : 'sm';
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(searchParams.get('limit') || '50', 10) || 50));

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const readCtx = await resolveKpiModuleReadContext(prisma, ctx, {
      modelProp: 'kpiSlowMovingRecord',
      gudangWhere: scope.gudangWhere,
      requestedOwner: ownerParam,
    });
    const gudangId = scope.effectiveGudangId;

    // Available years within caller warehouse + owner scope
    const yearGroups = await prisma.kpiSlowMovingRecord.groupBy({
      by: ['year'],
      where: { ...scope.gudangWhere, ...readCtx.yearWhereOwner },
      orderBy: { year: 'desc' },
    });
    const availableYears = yearGroups.map((y) => y.year);
    const currentYr = new Date().getFullYear();
    const year = Number.isFinite(yearParam) && yearParam >= 2020
      ? yearParam
      : availableYears[0] ?? currentYr;

    const owner = await readCtx.resolveOwnerForYear(year);
    const baseRecordWhere = { ...scope.gudangWhere, uploadedBy: owner };
    const scopeWhere = { year, ...baseRecordWhere };
    const prevDecWhere = { year: year - 1, month: 12, ...baseRecordWhere };
    const canQueryPlan =
      scope.isGlobal || gudangId > 0 || (scope.allowedGudangs?.length ?? 0) > 1;

    const [rawCurrentYearRows, rawPrevDecRows, officialPlanRow, selfPlanRow] = await Promise.all([
      prisma.kpiSlowMovingRecord.findMany({
        where: scopeWhere,
        select: {
          month: true,
          gudangId: true,
          material: true,
          batch: true,
          unfifo: true,
          stokBom: true,
          stockEomKg: true,
        },
      }),
      prisma.kpiSlowMovingRecord.findMany({
        where: prevDecWhere,
        select: {
          month: true,
          gudangId: true,
          material: true,
          batch: true,
          unfifo: true,
          stokBom: true,
          stockEomKg: true,
        },
      }),
      canQueryPlan
        ? getKpiSlowMovingPlanForOwner(prisma, { owner, year, gudangId, variant: planVariant })
        : Promise.resolve(null),
      canQueryPlan && readCtx.isOfficialMode && ctx.username !== owner
        ? getKpiSlowMovingPlanForOwner(prisma, { owner: ctx.username, year, gudangId, variant: planVariant })
        : Promise.resolve(null),
    ]);

    const currentYearRows = unfifoOnly
      ? rawCurrentYearRows.filter((r) => isUnfifoValue(r.unfifo))
      : rawCurrentYearRows;
    const prevDecRows = unfifoOnly
      ? rawPrevDecRows.filter((r) => isUnfifoValue(r.unfifo))
      : rawPrevDecRows;

    const hasOwnPlanData =
      selfPlanRow !== null &&
      (selfPlanRow.monthlyPlanKgJson !== '{}' || selfPlanRow.baselinePrevYearDecKg !== null);
    const rawPlanRow = hasOwnPlanData ? selfPlanRow : officialPlanRow;
    const planOwnerForLink = hasOwnPlanData ? ctx.username : owner;

    let linkedRule: KpiIndicatorRule | undefined;
    let validLinkedAssessmentId: string | null = null;
    if (rawPlanRow?.linkedAssessmentId) {
      const linked = await prisma.kpiAssessment.findFirst({
        where: buildKpiAssessmentWhere(
          ctx,
          { id: rawPlanRow.linkedAssessmentId },
          planOwnerForLink,
          false
        ),
        select: { id: true, indicatorsJson: true },
      });
      if (linked) {
        validLinkedAssessmentId = linked.id;
        if (linked.indicatorsJson) {
          try {
            const parsedInds = JSON.parse(linked.indicatorsJson) as KpiIndicatorRule[];
            linkedRule = getDefaultPemanfaatanSmRule(parsedInds);
          } catch {
            /* fallback */
          }
        }
      }
    }
    const planRow = rawPlanRow;

    let monthlyPlanKg: Record<number, number> = {};
    if (planRow?.monthlyPlanKgJson) {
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
    }

    const { monthlyInputs, prevYearDecEomKg } = computeSlowMovingOutByMonth(
      prevDecRows,
      currentYearRows
    );

    const { months: monthlyMetrics, summary } = computeSlowMovingMonthlyMetrics({
      monthlyTotals: monthlyInputs,
      prevYearDecEomKg,
      manualBaselineJanKg: planRow?.baselinePrevYearDecKg ?? null,
      monthlyPlanKg,
      indicatorRule: linkedRule,
    });

    // Gudang breakdown (1..14 + unclassified) for target month vs previous month (OUT only per Material+Batch)
    const activeMonths = monthlyMetrics.filter((m) => m.hasData).map((m) => m.month);
    const targetDetailMonth =
      monthParam >= 1 && monthParam <= 12
        ? monthParam
        : activeMonths[activeMonths.length - 1] ?? 1;
    const prevDetailMonth = targetDetailMonth > 1 ? targetDetailMonth - 1 : null;

    const gudangBreakdownMap = new Map<
      number,
      {
        gudangId: number | null;
        gudangName: string;
        prefix: string;
        batchCount: number;
        totalBom: number;
        eomKg: number;
        currByKey: Map<string, number>;
        prevByKey: Map<string, number> | null;
      }
    >();

    const ensureGudangEntry = (gId: number | null) => {
      const gKey = gId ?? 0;
      let entry = gudangBreakdownMap.get(gKey);
      if (!entry) {
        const gInfo = gId ? GUDANG_LIST.find((g) => g.gudangId === gId) : null;
        entry = {
          gudangId: gId,
          gudangName: gInfo?.name ?? 'SLoc Lainnya',
          prefix: gInfo?.prefix ?? '—',
          batchCount: 0,
          totalBom: 0,
          eomKg: 0,
          currByKey: new Map<string, number>(),
          prevByKey: null,
        };
        gudangBreakdownMap.set(gKey, entry);
      }
      return entry;
    };

    const prevSourceRows = prevDetailMonth === null ? prevDecRows : currentYearRows;
    for (const r of prevSourceRows) {
      if (prevDetailMonth !== null && r.month !== prevDetailMonth) continue;
      const entry = ensureGudangEntry(r.gudangId);
      if (!entry.prevByKey) entry.prevByKey = new Map<string, number>();
      const k = getSlowMovingBatchKey(r.material, r.batch);
      entry.prevByKey.set(k, (entry.prevByKey.get(k) ?? 0) + (r.stockEomKg || 0));
    }

    for (const r of currentYearRows) {
      if (r.month !== targetDetailMonth) continue;
      const entry = ensureGudangEntry(r.gudangId);
      const eom = r.stockEomKg || 0;
      entry.batchCount += 1;
      entry.totalBom += r.stokBom || 0;
      entry.eomKg += eom;
      const k = getSlowMovingBatchKey(r.material, r.batch);
      entry.currByKey.set(k, (entry.currByKey.get(k) ?? 0) + eom);
    }

    const gudangBreakdown = Array.from(gudangBreakdownMap.values())
      .filter((g) => g.batchCount > 0 || g.prevByKey !== null)
      .map((g) => {
        let prevEomKg: number | null = null;
        let pengeluaranKg: number | null = null;
        if (g.prevByKey) {
          let prevSum = 0;
          let outSum = 0;
          for (const [k, pv] of g.prevByKey.entries()) {
            prevSum += pv;
            const cv = g.currByKey.get(k) ?? 0;
            if (pv > cv) outSum += pv - cv;
          }
          prevEomKg = roundTo(prevSum, 2);
          pengeluaranKg = roundTo(outSum, 2);
        }
        return {
          gudangId: g.gudangId,
          gudangName: g.gudangName,
          prefix: g.prefix,
          batchCount: g.batchCount,
          totalBom: roundTo(g.totalBom, 2),
          eomKg: roundTo(g.eomKg, 2),
          prevEomKg,
          pengeluaranKg,
        };
      })
      .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

    // Detail records (paginated)
    const detailWhere: Record<string, unknown> = { ...scopeWhere };
    if (unfifoOnly) {
      detailWhere.unfifo = { in: ['UNFIFO', 'unfifo', 'Unfifo'] };
    }
    if (monthParam >= 1 && monthParam <= 12) {
      detailWhere.month = monthParam;
    } else if (activeMonths.length > 0 && !search) {
      detailWhere.month = targetDetailMonth;
    }
    if (search) {
      detailWhere.OR = [
        { sloc: { contains: search } },
        { material: { contains: search } },
        { batch: { contains: search } },
      ];
    }

    const [totalRecords, records] = await Promise.all([
      prisma.kpiSlowMovingRecord.count({ where: detailWhere }),
      prisma.kpiSlowMovingRecord.findMany({
        where: detailWhere,
        orderBy: [{ month: 'desc' }, { gudangId: 'asc' }, { stockEomKg: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return NextResponse.json({
      year,
      availableYears: availableYears.length > 0 ? availableYears : [year],
      gudangId,
      unfifoOnly,
      targetDetailMonth,
      targetDetailMonthLabel: `${KPI_MONTHS_SHORT[targetDetailMonth - 1]} ${year}`,
      monthlyMetrics,
      summary,
      prevYearDecEomKg,
      plan: {
        baselinePrevYearDecKg: planRow?.baselinePrevYearDecKg ?? null,
        monthlyPlanKg,
        linkedAssessmentId: validLinkedAssessmentId,
      },
      gudangBreakdown,
      records,
      totalRecords,
      page,
      limit,
      canManage: canManageKpiData(ctx),
      canEditPlan: canEditKpiTabs(ctx) || canPullKpiScorecard(ctx),
      effectiveOwner: owner,
      allowedGudangs: scope.allowedGudangs,
      lockedGudangId:
        scope.allowedGudangs && scope.allowedGudangs.length === 1
          ? scope.allowedGudangs[0]
          : null,
    });
  } catch (err) {
    return respondError(err);
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:edit-tabs',
      'Forbidden: role Anda tidak memiliki izin menghapus data tab pendukung KPI'
    );
  if (permErr) return permErr;

  try {
    if (!('kpiSlowMovingRecord' in prisma) || !prisma.kpiSlowMovingRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Slow Moving ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    const { searchParams } = new URL(req.url);
    const year = parseInt(searchParams.get('year') || '', 10);
    const monthParam = searchParams.get('month');
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');

    if (!Number.isFinite(year) || year < 2020) {
      throw new ApiError(400, 'Tahun wajib valid');
    }

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const { effectiveOwner } = resolveKpiOwnerFilter(ctx, ownerParam, false);
    const owner = effectiveOwner ?? ctx.username;

    const where: Record<string, unknown> = { year, ...scope.gudangWhere, uploadedBy: owner };
    if (monthParam) {
      const month = parseInt(monthParam, 10);
      if (Number.isFinite(month) && month >= 1 && month <= 12) {
        where.month = month;
      }
    }

    const res = await prisma.kpiSlowMovingRecord.deleteMany({ where });
    await invalidateKpiCaches(prisma);

    // Recompute affected linked assessments within caller & owner scope
    const ownerPlans = await listKpiSlowMovingPlansForOwnerTx(prisma, { owner, year });
    const plans = ownerPlans.filter((p) => {
      if (!p.linkedAssessmentId) return false;
      if (scope.effectiveGudangId > 0) return p.gudangId === scope.effectiveGudangId;
      if (!scope.isGlobal && scope.allowedGudangs?.length) {
        return scope.allowedGudangs.includes(p.gudangId);
      }
      return true;
    });
    for (const plan of plans) {
      if (!plan.linkedAssessmentId) continue;
      const assessment = await prisma.kpiAssessment.findFirst({
        where: buildKpiAssessmentWhere(ctx, { id: plan.linkedAssessmentId }, owner, false),
        include: { entries: true },
      });
      if (!assessment) continue;
      const serialized = serializeKpiAssessment(assessment);
      const summary = computeAssessmentSummary(
        serialized.indicators,
        serialized.entries,
        serialized.gradeScale
      );
      await prisma.kpiAssessment.update({
        where: { id: assessment.id },
        data: {
          avgScore: summary.avgScore,
          finalGrade: summary.finalGrade,
          activeMonths: summary.activeMonths,
          monthlySummaryJson: JSON.stringify(summary.monthlySummary),
        },
      });
    }

    return NextResponse.json({ ok: true, deletedCount: res.count });
  } catch (err) {
    return respondError(err);
  }
}
