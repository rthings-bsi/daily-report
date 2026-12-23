import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import {
  ApiError,
  requirePermission,
  requireUserContext,
  respondError,
} from '@/lib/api-helpers';
import { gudangFromSloc, GUDANG_LIST } from '@/lib/gudang';
import { KPI_MONTHS_SHORT, roundTo, type KpiIndicatorRule } from '@/lib/kpi';
import {
  computePickStageMonthlyMetrics,
  getDefaultPickStageRule,
  normalizePickingSlocs,
  type PickStageMonthlyInput,
} from '@/lib/kpi-pick-stage';
import { getPickingSlocs } from '@/lib/kpi-pick-stage-server';
import {
  buildKpiAssessmentWhere,
  canManageKpiData,
  canManageKpiMaster,
  getKpiModuleLinkForOwner,
  invalidateKpiCaches,
  resolveKpiModuleQueryScope,
  resolveKpiModuleReadContext,
  resolveKpiOwnerFilter,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

const STALE_CLIENT_MSG =
  'Prisma Client pada server dev masih versi lama sebelum kolom Pick & Stage diperbarui. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    if (!('kpiPickStageRecord' in prisma) || !prisma.kpiPickStageRecord) {
      throw new ApiError(503, STALE_CLIENT_MSG);
    }

    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');
    const monthParam = parseInt(searchParams.get('month') || '0', 10);
    const statusParam = searchParams.get('status') || 'all'; // 'all' | 'accurate' | 'inaccurate' | 'no_label' | 'wrong_sloc'
    const slocRaw = searchParams.get('sloc') || '';
    const search = (searchParams.get('search') || '').trim();
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(searchParams.get('limit') || '50', 10) || 50));

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const readCtx = await resolveKpiModuleReadContext(prisma, ctx, {
      modelProp: 'kpiPickStageRecord',
      gudangWhere: scope.gudangWhere,
      requestedOwner: ownerParam,
    });
    const gudangId = scope.effectiveGudangId;
    const yearScopeWhere = { ...scope.gudangWhere, ...readCtx.yearWhereOwner };

    const [yearGroups, pickingSlocs] = await Promise.all([
      prisma.kpiPickStageRecord.groupBy({
        by: ['year'],
        where: yearScopeWhere,
        orderBy: { year: 'desc' },
      }),
      getPickingSlocs(),
    ]);

    const availableYears = yearGroups.map((y) => y.year);
    const year =
      Number.isFinite(yearParam) && yearParam >= 2020
        ? yearParam
        : availableYears[0] ?? new Date().getFullYear();

    const owner = await readCtx.resolveOwnerForYear(year);
    const baseRecordWhere = { ...scope.gudangWhere, uploadedBy: owner };
    const scopeWhere = { year, ...baseRecordWhere };
    const monthScopeWhere =
      monthParam >= 1 && monthParam <= 12 ? { ...scopeWhere, month: monthParam } : scopeWhere;
    const canQueryLink = scope.isGlobal || gudangId > 0;
    const needsSeparateDetectedSlocs =
      (monthParam >= 1 && monthParam <= 12) || availableYears.length > 1;

    const [monthGroups, rawLinkRow, gudangGroups, slocGroups, detectedSlocRows] = await Promise.all([
      prisma.kpiPickStageRecord.groupBy({
        by: ['month', 'isAccurate', 'failReason'],
        where: scopeWhere,
        _count: { id: true },
      }),
      canQueryLink
        ? getKpiModuleLinkForOwner(prisma, {
            owner,
            moduleKey: 'pick_stage',
            year,
            gudangId,
          })
        : Promise.resolve(null),
      prisma.kpiPickStageRecord.groupBy({
        by: ['gudangId', 'isAccurate'],
        where: monthScopeWhere,
        _count: { id: true },
      }),
      prisma.kpiPickStageRecord.groupBy({
        by: ['sloc', 'isAccurate', 'failReason'],
        where: monthScopeWhere,
        _count: { id: true },
      }),
      needsSeparateDetectedSlocs
        ? prisma.kpiPickStageRecord.findMany({
            where: { sloc: { not: '' }, ...yearScopeWhere },
            select: { sloc: true },
            distinct: ['sloc'],
          })
        : Promise.resolve(null),
    ]);

    let linkedRule: KpiIndicatorRule | undefined;
    let validLinkedAssessmentId: string | null = null;
    if (rawLinkRow?.linkedAssessmentId) {
      const linked = await prisma.kpiAssessment.findFirst({
        where: buildKpiAssessmentWhere(
          ctx,
          { id: rawLinkRow.linkedAssessmentId },
          owner,
          false
        ),
        select: { id: true, indicatorsJson: true },
      });
      if (linked) {
        validLinkedAssessmentId = linked.id;
        if (linked.indicatorsJson) {
          try {
            const parsedInds = JSON.parse(linked.indicatorsJson) as KpiIndicatorRule[];
            linkedRule = getDefaultPickStageRule(parsedInds);
          } catch {
            /* fallback */
          }
        }
      }
    }

    const monthTotals = new Map<
      number,
      { total: number; accurate: number; noLabel: number; wrongSloc: number }
    >();
    for (const g of monthGroups) {
      const cur = monthTotals.get(g.month) ?? { total: 0, accurate: 0, noLabel: 0, wrongSloc: 0 };
      cur.total += g._count.id;
      if (g.isAccurate) cur.accurate += g._count.id;
      if (g.failReason === 'no_label') cur.noLabel += g._count.id;
      if (g.failReason === 'wrong_sloc') cur.wrongSloc += g._count.id;
      monthTotals.set(g.month, cur);
    }

    const monthlyInputs: PickStageMonthlyInput[] = Array.from(monthTotals.entries()).map(
      ([month, v]) => ({
        month,
        hasData: true,
        totalCount: v.total,
        accurateCount: v.accurate,
        inaccurateCount: Math.max(0, v.total - v.accurate),
        noLabelCount: v.noLabel,
        wrongSlocCount: v.wrongSloc,
      })
    );

    const { months: monthlyMetrics, summary } = computePickStageMonthlyMetrics({
      monthlyTotals: monthlyInputs,
      indicatorRule: linkedRule,
    });

    const gudangTotals = new Map<number, { gudangId: number | null; total: number; accurate: number }>();
    for (const g of gudangGroups) {
      const gKey = g.gudangId ?? 0;
      const cur = gudangTotals.get(gKey) ?? { gudangId: g.gudangId, total: 0, accurate: 0 };
      cur.total += g._count.id;
      if (g.isAccurate) cur.accurate += g._count.id;
      gudangTotals.set(gKey, cur);
    }

    const gudangBreakdown = Array.from(gudangTotals.values())
      .map((ga) => {
        const totalCount = ga.total;
        const accurateCount = ga.accurate;
        const inaccurateCount = Math.max(0, totalCount - accurateCount);
        const gInfo = ga.gudangId ? GUDANG_LIST.find((g) => g.gudangId === ga.gudangId) : null;
        const rawPct = totalCount > 0 ? roundTo((accurateCount / totalCount) * 100, 2) : 0;
        return {
          gudangId: ga.gudangId,
          gudangName: gInfo?.name ?? 'SLoc Lainnya',
          prefix: gInfo?.prefix ?? '—',
          totalCount,
          accurateCount,
          inaccurateCount,
          achPct: inaccurateCount > 0 && rawPct >= 100 ? 99.99 : rawPct,
        };
      })
      .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

    const pickingSet = new Set(pickingSlocs);
    const slocTotals = new Map<
      string,
      { total: number; accurate: number; noLabel: number; wrongSloc: number }
    >();
    for (const g of slocGroups) {
      const cur = slocTotals.get(g.sloc) ?? { total: 0, accurate: 0, noLabel: 0, wrongSloc: 0 };
      cur.total += g._count.id;
      if (g.isAccurate) cur.accurate += g._count.id;
      if (g.failReason === 'no_label') cur.noLabel += g._count.id;
      if (g.failReason === 'wrong_sloc') cur.wrongSloc += g._count.id;
      slocTotals.set(g.sloc, cur);
    }

    const slocBreakdown = Array.from(slocTotals.entries())
      .map(([sloc, v]) => {
        const totalCount = v.total;
        const accurateCount = v.accurate;
        const noLabelCount = v.noLabel;
        const wrongSlocCount = v.wrongSloc;
        const gid = gudangFromSloc(sloc);
        const gInfo = gid ? GUDANG_LIST.find((g) => g.gudangId === gid) : null;
        return {
          sloc,
          gudangId: gid,
          gudangName: sloc ? (gInfo?.name ?? 'Non-Gudang') : 'Kosong',
          totalCount,
          accurateCount,
          noLabelCount,
          wrongSlocCount,
          isConfiguredPicking: pickingSet.has(sloc.trim().toUpperCase()),
        };
      })
      .sort((a, b) => b.totalCount - a.totalCount || a.sloc.localeCompare(b.sloc));

    const detailWhere: Record<string, unknown> = { ...scopeWhere };
    if (monthParam >= 1 && monthParam <= 12) {
      detailWhere.month = monthParam;
    }
    if (statusParam === 'accurate') {
      detailWhere.isAccurate = true;
    } else if (statusParam === 'inaccurate') {
      detailWhere.isAccurate = false;
    } else if (statusParam === 'no_label') {
      detailWhere.failReason = 'no_label';
    } else if (statusParam === 'wrong_sloc') {
      detailWhere.failReason = 'wrong_sloc';
    }
    if (slocRaw === '__EMPTY__') {
      detailWhere.sloc = '';
    } else if (slocRaw.trim()) {
      detailWhere.sloc = slocRaw.trim().toUpperCase();
    }
    if (search) {
      detailWhere.OR = [
        { sloc: { contains: search } },
        { labelId: { contains: search } },
        { pickingBy: { contains: search } },
        { deliveryNo: { contains: search } },
        { customer: { contains: search } },
        { material: { contains: search } },
        { platNo: { contains: search } },
        { shipmentNo: { contains: search } },
      ];
    }

    const [totalRecords, records] = await Promise.all([
      prisma.kpiPickStageRecord.count({ where: detailWhere }),
      prisma.kpiPickStageRecord.findMany({
        where: detailWhere,
        orderBy: [{ isAccurate: 'asc' }, { postDate: 'desc' }, { deliveryNo: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return NextResponse.json({
      year,
      availableYears: availableYears.length > 0 ? availableYears : [year],
      gudangId,
      scopeLabel:
        monthParam >= 1 && monthParam <= 12
          ? `${KPI_MONTHS_SHORT[monthParam - 1]} ${year}`
          : `Tahun ${year}`,
      pickingSlocs,
      detectedSlocs: normalizePickingSlocs(
        detectedSlocRows
          ? detectedSlocRows.map((d) => d.sloc)
          : Array.from(slocTotals.keys()).filter(Boolean)
      ),
      monthlyMetrics,
      summary,
      linkedAssessmentId: validLinkedAssessmentId,
      gudangBreakdown,
      slocBreakdown,
      records,
      totalRecords,
      page,
      limit,
      canManage: canManageKpiData(ctx),
      canManageSettings: canManageKpiMaster(ctx),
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
    if (!('kpiPickStageRecord' in prisma) || !prisma.kpiPickStageRecord) {
      throw new ApiError(503, STALE_CLIENT_MSG);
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

    const res = await prisma.kpiPickStageRecord.deleteMany({ where });
    await invalidateKpiCaches(prisma);
    return NextResponse.json({ ok: true, deletedCount: res.count });
  } catch (err) {
    return respondError(err);
  }
}
