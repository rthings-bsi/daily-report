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
  computeMaterialQualityMonthlyMetrics,
  getDefaultMaterialQualityRule,
  type MaterialQualityMonthlyInput,
} from '@/lib/kpi-material-quality';
import {
  buildKpiAssessmentWhere,
  canManageKpiData,
  ensureDefaultKpiTemplate,
  getKpiModuleLinkForOwner,
  resolveKpiModuleQueryScope,
  resolveKpiModuleReadContext,
  resolveKpiOwnerFilter,
  serializeKpiTemplate,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    if (!('kpiMaterialQualityRecord' in prisma) || !prisma.kpiMaterialQualityRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Material Quality ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');
    const monthParam = parseInt(searchParams.get('month') || '0', 10);
    const statusParam = searchParams.get('status') || 'all'; // 'all' | 'closed' | 'open'
    const search = (searchParams.get('search') || '').trim();
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(searchParams.get('limit') || '50', 10) || 50));

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const readCtx = await resolveKpiModuleReadContext(prisma, ctx, {
      modelProp: 'kpiMaterialQualityRecord',
      gudangWhere: scope.gudangWhere,
      requestedOwner: ownerParam,
    });
    const gudangId = scope.effectiveGudangId;

    const yearGroups = await prisma.kpiMaterialQualityRecord.groupBy({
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
    const canQueryLink = scope.isGlobal || gudangId > 0;

    const [allMonthGroups, closedMonthGroups, rawLinkRow, gudangAllGroups, gudangClosedGroups] =
      await Promise.all([
        prisma.kpiMaterialQualityRecord.groupBy({
          by: ['month'],
          where: scopeWhere,
          _count: { id: true },
        }),
        prisma.kpiMaterialQualityRecord.groupBy({
          by: ['month'],
          where: { ...scopeWhere, isClosed: true },
          _count: { id: true },
        }),
        canQueryLink
          ? getKpiModuleLinkForOwner(prisma, {
              owner,
              moduleKey: 'material_quality',
              year,
              gudangId,
            })
          : Promise.resolve(null),
        prisma.kpiMaterialQualityRecord.groupBy({
          by: ['gudangId'],
          where: monthParam >= 1 && monthParam <= 12 ? { ...scopeWhere, month: monthParam } : scopeWhere,
          _count: { id: true },
        }),
        prisma.kpiMaterialQualityRecord.groupBy({
          by: ['gudangId'],
          where:
            monthParam >= 1 && monthParam <= 12
              ? { ...scopeWhere, month: monthParam, isClosed: true }
              : { ...scopeWhere, isClosed: true },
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
            linkedRule = getDefaultMaterialQualityRule(parsedInds);
          } catch {
            /* fallback */
          }
        }
      }
    }

    if (!linkedRule) {
      const defaultTplRow = await ensureDefaultKpiTemplate();
      const tpl = serializeKpiTemplate(defaultTplRow);
      linkedRule = getDefaultMaterialQualityRule(tpl.indicators);
    }

    const closedByMonth = new Map<number, number>();
    for (const cg of closedMonthGroups) {
      closedByMonth.set(cg.month, cg._count.id);
    }

    const monthlyInputs: MaterialQualityMonthlyInput[] = allMonthGroups.map((mg) => {
      const totalCount = mg._count.id;
      const closedCount = closedByMonth.get(mg.month) ?? 0;
      return {
        month: mg.month,
        hasData: true,
        totalCount,
        closedCount,
        openCount: Math.max(0, totalCount - closedCount),
      };
    });

    const { months: monthlyMetrics, summary } = computeMaterialQualityMonthlyMetrics({
      monthlyTotals: monthlyInputs,
      indicatorRule: linkedRule,
    });

    const closedByGudang = new Map<number, number>();
    for (const gc of gudangClosedGroups) {
      closedByGudang.set(gc.gudangId ?? 0, gc._count.id);
    }

    const gudangBreakdown = gudangAllGroups
      .map((ga) => {
        const gKey = ga.gudangId ?? 0;
        const totalCount = ga._count.id;
        const closedCount = closedByGudang.get(gKey) ?? 0;
        const openCount = Math.max(0, totalCount - closedCount);
        const gInfo = ga.gudangId ? GUDANG_LIST.find((g) => g.gudangId === ga.gudangId) : null;
        return {
          gudangId: ga.gudangId,
          gudangName: gInfo?.name ?? 'Area Lainnya',
          prefix: gInfo?.prefix ?? '—',
          totalCount,
          closedCount,
          openCount,
          achPct: totalCount > 0 ? roundTo((closedCount / totalCount) * 100, 2) : 0,
        };
      })
      .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

    const detailWhere: Record<string, unknown> = { ...scopeWhere };
    if (monthParam >= 1 && monthParam <= 12) {
      detailWhere.month = monthParam;
    }
    if (statusParam === 'closed') {
      detailWhere.isClosed = true;
    } else if (statusParam === 'open') {
      detailWhere.isClosed = false;
    }
    if (search) {
      detailWhere.OR = [
        { ncrNo: { contains: search } },
        { ncrSeqNo: { contains: search } },
        { customer: { contains: search } },
        { materialCode: { contains: search } },
        { area: { contains: search } },
        { pic: { contains: search } },
        { createdByName: { contains: search } },
        { defectNote: { contains: search } },
        { defectOrigin: { contains: search } },
      ];
    }

    const [totalRecords, records] = await Promise.all([
      prisma.kpiMaterialQualityRecord.count({ where: detailWhere }),
      prisma.kpiMaterialQualityRecord.findMany({
        where: detailWhere,
        orderBy: [{ isClosed: 'asc' }, { occDate: 'desc' }, { ncrNo: 'asc' }],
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
    if (!('kpiMaterialQualityRecord' in prisma) || !prisma.kpiMaterialQualityRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Material Quality ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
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

    const res = await prisma.kpiMaterialQualityRecord.deleteMany({ where });
    return NextResponse.json({ ok: true, deletedCount: res.count });
  } catch (err) {
    return respondError(err);
  }
}
