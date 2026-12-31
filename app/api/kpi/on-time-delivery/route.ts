import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import type { KpiIndicatorRule } from '@/lib/kpi';
import {
  computeOtdMonthlyMetrics,
  getDefaultOnTimeDeliveryRule,
  type OtdScopeMode,
} from '@/lib/kpi-on-time-delivery';
import {
  deleteOtdData,
  listOtdRecordsByOwners,
  resolveOfficialOtdOwner,
} from '@/lib/kpi-on-time-delivery-server';
import {
  buildKpiAssessmentWhere,
  canEditKpiTabs,
  canManageKpiData,
  getKpiModuleLinkForOwner,
  invalidateKpiCaches,
  KPI_NO_OFFICIAL_OWNER,
  listOfficialKpiDataManagerUsernames,
  resolveKpiOwnerFilter,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const ownerParam = searchParams.get('owner');
    const scopeMode: OtdScopeMode =
      searchParams.get('scopeMode') === 'gate_13_1' ? 'gate_13_1' : 'all';

    const isDataManager = canEditKpiTabs(ctx);
    const managerUsernames = isDataManager
      ? []
      : await listOfficialKpiDataManagerUsernames(prisma);
    const readOwners = isDataManager
      ? [resolveKpiOwnerFilter(ctx, ownerParam, false).effectiveOwner ?? ctx.username]
      : managerUsernames;

    const allRecords = await listOtdRecordsByOwners(prisma, { owners: readOwners });
    const yearSet = new Set<number>();
    for (const rec of allRecords) {
      if (rec.months.some((m) => m.totalShipment > 0 || m.gate131Total > 0)) {
        yearSet.add(rec.year);
      }
    }
    const availableYears = Array.from(yearSet).sort((a, b) => b - a);
    const year =
      Number.isFinite(yearParam) && yearParam >= 2020
        ? yearParam
        : availableYears[0] ?? new Date().getFullYear();

    const owner = isDataManager
      ? readOwners[0]
      : (await resolveOfficialOtdOwner(prisma, { year, managerUsernames })) ??
        KPI_NO_OFFICIAL_OWNER;

    const record = allRecords.find(
      (r) => r.year === year && r.owner === owner.trim().toLowerCase()
    );
    const monthsPayload = record?.months ?? [];

    const rawLinkRow = await getKpiModuleLinkForOwner(prisma, {
      owner,
      moduleKey: 'on_time_delivery',
      year,
      gudangId: 0,
    });

    let linkedRule: KpiIndicatorRule | undefined;
    let validLinkedAssessmentId: string | null = null;
    if (rawLinkRow?.linkedAssessmentId) {
      const linked = await prisma.kpiAssessment.findFirst({
        where: buildKpiAssessmentWhere(ctx, { id: rawLinkRow.linkedAssessmentId }, owner, false),
        select: { id: true, indicatorsJson: true },
      });
      if (linked) {
        validLinkedAssessmentId = linked.id;
        if (linked.indicatorsJson) {
          try {
            const parsedInds = JSON.parse(linked.indicatorsJson) as KpiIndicatorRule[];
            linkedRule = getDefaultOnTimeDeliveryRule(parsedInds);
          } catch {
            /* fallback */
          }
        }
      }
    }

    const { months: monthlyMetrics, summary } = computeOtdMonthlyMetrics({
      records: monthsPayload,
      scopeMode,
      indicatorRule: linkedRule,
    });

    return NextResponse.json({
      year,
      availableYears: availableYears.length > 0 ? availableYears : [year],
      scopeMode,
      monthlyMetrics,
      summary,
      linkedAssessmentId: validLinkedAssessmentId,
      sourceFileName: record?.sourceFileName ?? null,
      updatedAt: record?.updatedAt ?? null,
      canManage: canManageKpiData(ctx),
      effectiveOwner: owner,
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
    const { searchParams } = new URL(req.url);
    const year = parseInt(searchParams.get('year') || '', 10);
    const monthParam = searchParams.get('month');
    const ownerParam = searchParams.get('owner');

    if (!Number.isFinite(year) || year < 2020) {
      throw new ApiError(400, 'Tahun wajib valid');
    }

    const { effectiveOwner } = resolveKpiOwnerFilter(ctx, ownerParam, false);
    const owner = effectiveOwner ?? ctx.username;

    const deletedCount = await deleteOtdData(prisma, {
      owner,
      year,
      month: monthParam ? parseInt(monthParam, 10) || undefined : undefined,
    });
    await invalidateKpiCaches(prisma);

    return NextResponse.json({ ok: true, deletedCount });
  } catch (err) {
    return respondError(err);
  }
}
