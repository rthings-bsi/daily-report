import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import {
  ApiError,
  requirePermission,
  requireUserContext,
  respondError,
} from '@/lib/api-helpers';
import { GUDANG_LIST } from '@/lib/gudang';
import { KPI_MONTHS_SHORT, roundTo, type KpiIndicatorRule } from '@/lib/kpi';
import {
  computeChangeBatchMonthlyMetrics,
  getDefaultChangeBatchRule,
  type ChangeBatchMonthlyInput,
} from '@/lib/kpi-change-batch';
import {
  buildKpiAssessmentWhere,
  canManageKpiData,
  getKpiModuleLinkForOwner,
  invalidateKpiCaches,
  resolveKpiModuleQueryScope,
  resolveKpiModuleReadContext,
  resolveKpiOwnerFilter,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

const STALE_CLIENT_MSG =
  'Prisma Client pada server dev masih versi lama sebelum tabel Change Batch ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    if (!('kpiChangeBatchRecord' in prisma) || !prisma.kpiChangeBatchRecord) {
      throw new ApiError(503, STALE_CLIENT_MSG);
    }

    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');
    const monthParam = parseInt(searchParams.get('month') || '0', 10);
    const statusParam = searchParams.get('status') || 'all'; // 'all' | 'change_batch' | 'change_grade'
    const search = (searchParams.get('search') || '').trim();
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(searchParams.get('limit') || '50', 10) || 50));

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const readCtx = await resolveKpiModuleReadContext(prisma, ctx, {
      modelProp: 'kpiChangeBatchRecord',
      gudangWhere: scope.gudangWhere,
      requestedOwner: ownerParam,
    });
    const gudangId = scope.effectiveGudangId;

    const yearGroups = await prisma.kpiChangeBatchRecord.groupBy({
      by: ['year'],
      where: { ...scope.gudangWhere, ...readCtx.yearWhereOwner },
      orderBy: { year: 'desc' },
    });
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

    const [monthGroups, rawLinkRow, gudangGroups] = await Promise.all([
      prisma.kpiChangeBatchRecord.groupBy({
        by: ['month', 'isChangeBatch', 'changeType'],
        where: scopeWhere,
        _count: { id: true },
      }),
      canQueryLink
        ? getKpiModuleLinkForOwner(prisma, {
            owner,
            moduleKey: 'change_batch',
            year,
            gudangId,
          })
        : Promise.resolve(null),
      prisma.kpiChangeBatchRecord.groupBy({
        by: ['gudangId', 'isChangeBatch', 'changeType'],
        where: monthScopeWhere,
        _count: { id: true },
      }),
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
            linkedRule = getDefaultChangeBatchRule(parsedInds);
          } catch {
            /* fallback */
          }
        }
      }
    }

    const monthTotals = new Map<number, { total: number; err: number; grade: number }>();
    for (const g of monthGroups) {
      const cur = monthTotals.get(g.month) ?? { total: 0, err: 0, grade: 0 };
      cur.total += g._count.id;
      if (g.isChangeBatch) cur.err += g._count.id;
      if (g.changeType === 'change_grade') cur.grade += g._count.id;
      monthTotals.set(g.month, cur);
    }

    const monthlyInputs: ChangeBatchMonthlyInput[] = Array.from(monthTotals.entries()).map(
      ([month, v]) => ({
        month,
        hasData: true,
        totalCount: v.total,
        changeBatchCount: v.err,
        changeGradeCount: v.grade,
      })
    );

    const { months: monthlyMetrics, summary } = computeChangeBatchMonthlyMetrics({
      monthlyTotals: monthlyInputs,
      indicatorRule: linkedRule,
    });

    const gudangTotals = new Map<
      number,
      { gudangId: number | null; total: number; err: number; grade: number }
    >();
    for (const g of gudangGroups) {
      const gKey = g.gudangId ?? 0;
      const cur = gudangTotals.get(gKey) ?? { gudangId: g.gudangId, total: 0, err: 0, grade: 0 };
      cur.total += g._count.id;
      if (g.isChangeBatch) cur.err += g._count.id;
      if (g.changeType === 'change_grade') cur.grade += g._count.id;
      gudangTotals.set(gKey, cur);
    }

    const gudangBreakdown = Array.from(gudangTotals.values())
      .map((ga) => {
        const totalCount = ga.total;
        const changeBatchCount = ga.err;
        const changeGradeCount = ga.grade;
        const gInfo = ga.gudangId ? GUDANG_LIST.find((g) => g.gudangId === ga.gudangId) : null;
        const rawPct = totalCount > 0 ? roundTo((changeBatchCount / totalCount) * 100, 2) : 0;
        return {
          gudangId: ga.gudangId,
          gudangName: gInfo?.name ?? 'SLoc Lainnya',
          prefix: gInfo?.prefix ?? '—',
          totalCount,
          changeBatchCount,
          changeGradeCount,
          achPct: changeBatchCount > 0 && rawPct === 0 ? 0.01 : rawPct,
        };
      })
      .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

    const detailWhere: Record<string, unknown> = { ...scopeWhere };
    if (monthParam >= 1 && monthParam <= 12) {
      detailWhere.month = monthParam;
    }
    if (statusParam === 'change_batch') {
      detailWhere.isChangeBatch = true;
    } else if (statusParam === 'change_grade') {
      detailWhere.isChangeBatch = false;
    }
    if (search) {
      detailWhere.OR = [
        { matDoc: { contains: search } },
        { material: { contains: search } },
        { fromBatch: { contains: search } },
        { toBatch: { contains: search } },
        { sloc: { contains: search } },
        { userName: { contains: search } },
        { reasonText: { contains: search } },
      ];
    }

    const [totalRecords, records] = await Promise.all([
      prisma.kpiChangeBatchRecord.count({ where: detailWhere }),
      prisma.kpiChangeBatchRecord.findMany({
        where: detailWhere,
        orderBy: [{ isChangeBatch: 'desc' }, { postDate: 'desc' }, { matDoc: 'desc' }],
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
      monthlyMetrics,
      summary,
      linkedAssessmentId: validLinkedAssessmentId,
      gudangBreakdown,
      records,
      totalRecords,
      page,
      limit,
      canManage: canManageKpiData(ctx),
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
    if (!('kpiChangeBatchRecord' in prisma) || !prisma.kpiChangeBatchRecord) {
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

    const res = await prisma.kpiChangeBatchRecord.deleteMany({ where });
    await invalidateKpiCaches(prisma);
    return NextResponse.json({ ok: true, deletedCount: res.count });
  } catch (err) {
    return respondError(err);
  }
}
