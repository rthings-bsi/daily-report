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
  computeDowntimeSupplyMonthlyMetrics,
  getDefaultWipSupplyRule,
  type DowntimeSupplyMonthlyInput,
} from '@/lib/kpi-downtime-supply';
import { ensureDefaultMachineMaster } from '@/lib/kpi-downtime-supply-server';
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

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    if (!('kpiDowntimeSupplyRecord' in prisma) || !prisma.kpiDowntimeSupplyRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Downtime Supply ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    const machines = await ensureDefaultMachineMaster();

    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');
    const monthParam = parseInt(searchParams.get('month') || '0', 10);
    const statusParam = searchParams.get('status') || 'all'; // 'all' | 'downtime' | 'ontime'
    const areaParam = (searchParams.get('area') || '').trim();
    const search = (searchParams.get('search') || '').trim();
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(searchParams.get('limit') || '50', 10) || 50));

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const readCtx = await resolveKpiModuleReadContext(prisma, ctx, {
      modelProp: 'kpiDowntimeSupplyRecord',
      gudangWhere: scope.gudangWhere,
      requestedOwner: ownerParam,
    });
    const gudangId = scope.effectiveGudangId;

    const yearGroups = await prisma.kpiDowntimeSupplyRecord.groupBy({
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
    const breakdownWhere =
      monthParam >= 1 && monthParam <= 12 ? { ...scopeWhere, month: monthParam } : scopeWhere;
    const canQueryLink = scope.isGlobal || gudangId > 0;

    const [monthGroups, rawLinkRow, gudangGroups, machineGroups] = await Promise.all([
      prisma.kpiDowntimeSupplyRecord.groupBy({
        by: ['month', 'isOnTime'],
        where: scopeWhere,
        _count: { id: true },
        _sum: { tungguBahan: true },
      }),
      canQueryLink
        ? getKpiModuleLinkForOwner(prisma, {
            owner,
            moduleKey: 'wip_supply',
            year,
            gudangId,
          })
        : Promise.resolve(null),
      prisma.kpiDowntimeSupplyRecord.groupBy({
        by: ['gudangId', 'isOnTime'],
        where: breakdownWhere,
        _count: { id: true },
        _sum: { tungguBahan: true },
      }),
      prisma.kpiDowntimeSupplyRecord.groupBy({
        by: ['machineCode', 'area', 'gudangId', 'isOnTime'],
        where: breakdownWhere,
        _count: { id: true },
        _sum: { tungguBahan: true },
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
            linkedRule = getDefaultWipSupplyRule(parsedInds);
          } catch {
            /* fallback */
          }
        }
      }
    }

    const monthTotals = new Map<number, { total: number; onTime: number; minutes: number }>();
    for (const g of monthGroups) {
      const cur = monthTotals.get(g.month) ?? { total: 0, onTime: 0, minutes: 0 };
      cur.total += g._count.id;
      if (g.isOnTime) cur.onTime += g._count.id;
      cur.minutes += g._sum.tungguBahan ?? 0;
      monthTotals.set(g.month, cur);
    }

    const monthlyInputs: DowntimeSupplyMonthlyInput[] = Array.from(monthTotals.entries()).map(
      ([month, v]) => ({
        month,
        hasData: true,
        totalCount: v.total,
        onTimeCount: v.onTime,
        downtimeCount: Math.max(0, v.total - v.onTime),
        totalDowntimeMinutes: v.minutes,
      })
    );

    const { months: monthlyMetrics, summary } = computeDowntimeSupplyMonthlyMetrics({
      monthlyTotals: monthlyInputs,
      indicatorRule: linkedRule,
    });

    const gudangTotals = new Map<
      number,
      { gudangId: number | null; total: number; onTime: number; minutes: number }
    >();
    for (const g of gudangGroups) {
      const gKey = g.gudangId ?? 0;
      const cur = gudangTotals.get(gKey) ?? {
        gudangId: g.gudangId,
        total: 0,
        onTime: 0,
        minutes: 0,
      };
      cur.total += g._count.id;
      if (g.isOnTime) cur.onTime += g._count.id;
      cur.minutes += g._sum.tungguBahan ?? 0;
      gudangTotals.set(gKey, cur);
    }

    const gudangBreakdown = Array.from(gudangTotals.values())
      .map((ga) => {
        const totalCount = ga.total;
        const onTimeCount = ga.onTime;
        const downtimeCount = Math.max(0, totalCount - onTimeCount);
        const totalMinutes = roundTo(ga.minutes, 2);
        const gInfo = ga.gudangId ? GUDANG_LIST.find((g) => g.gudangId === ga.gudangId) : null;
        return {
          gudangId: ga.gudangId,
          gudangName: gInfo?.name ?? 'Area Lainnya',
          prefix: gInfo?.prefix ?? '—',
          totalCount,
          onTimeCount,
          downtimeCount,
          totalDowntimeMinutes: totalMinutes,
          achPct: totalCount > 0 ? roundTo((onTimeCount / totalCount) * 100, 2) : 0,
        };
      })
      .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

    const downCountByMachine = new Map<string, number>();
    const machineTotals = new Map<
      string,
      { machineCode: string; area: string; gudangId: number | null; total: number; minutes: number }
    >();
    for (const mg of machineGroups) {
      const key = `${mg.machineCode}\0${mg.area}\0${mg.gudangId ?? ''}`;
      const cur = machineTotals.get(key) ?? {
        machineCode: mg.machineCode,
        area: mg.area,
        gudangId: mg.gudangId,
        total: 0,
        minutes: 0,
      };
      cur.total += mg._count.id;
      cur.minutes += mg._sum.tungguBahan ?? 0;
      machineTotals.set(key, cur);
      if (!mg.isOnTime) {
        downCountByMachine.set(
          mg.machineCode,
          (downCountByMachine.get(mg.machineCode) ?? 0) + mg._count.id
        );
      }
    }

    const machineBreakdown = Array.from(machineTotals.values())
      .map((ma) => {
        const totalCount = ma.total;
        const downtimeCount = downCountByMachine.get(ma.machineCode) ?? 0;
        const onTimeCount = Math.max(0, totalCount - downtimeCount);
        const gInfo = ma.gudangId ? GUDANG_LIST.find((g) => g.gudangId === ma.gudangId) : null;
        return {
          machineCode: ma.machineCode || '—',
          area: ma.area || '—',
          gudangId: ma.gudangId,
          gudangName: gInfo?.name ?? '—',
          totalCount,
          onTimeCount,
          downtimeCount,
          totalDowntimeMinutes: roundTo(ma.minutes, 2),
          achPct: totalCount > 0 ? roundTo((onTimeCount / totalCount) * 100, 2) : 0,
        };
      })
      .sort(
        (a, b) =>
          b.totalDowntimeMinutes - a.totalDowntimeMinutes ||
          b.downtimeCount - a.downtimeCount ||
          a.machineCode.localeCompare(b.machineCode)
      );

    const detailWhere: Record<string, unknown> = { ...scopeWhere };
    if (monthParam >= 1 && monthParam <= 12) {
      detailWhere.month = monthParam;
    }
    if (statusParam === 'ontime') {
      detailWhere.isOnTime = true;
    } else if (statusParam === 'downtime') {
      detailWhere.isOnTime = false;
    }
    if (areaParam) {
      detailWhere.area = areaParam;
    }
    if (search) {
      detailWhere.OR = [
        { customer: { contains: search } },
        { materialCode: { contains: search } },
        { orderNo: { contains: search } },
        { machineCode: { contains: search } },
        { area: { contains: search } },
      ];
    }

    const [totalRecords, records] = await Promise.all([
      prisma.kpiDowntimeSupplyRecord.count({ where: detailWhere }),
      prisma.kpiDowntimeSupplyRecord.findMany({
        where: detailWhere,
        orderBy: [{ isOnTime: 'asc' }, { tungguBahan: 'desc' }, { tanggal: 'desc' }],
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
      machineBreakdown,
      machines,
      records,
      totalRecords,
      page,
      limit,
      canManage: canManageKpiData(ctx),
      canManageMachines: canManageKpiMaster(ctx),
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
    if (!('kpiDowntimeSupplyRecord' in prisma) || !prisma.kpiDowntimeSupplyRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Downtime Supply ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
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

    const res = await prisma.kpiDowntimeSupplyRecord.deleteMany({ where });
    await invalidateKpiCaches(prisma);
    return NextResponse.json({ ok: true, deletedCount: res.count });
  } catch (err) {
    return respondError(err);
  }
}
