import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { GUDANG_LIST } from '@/lib/gudang';
import { KPI_MONTHS_SHORT, type KpiIndicatorRule } from '@/lib/kpi';
import {
  calcTxAccPct,
  computeTransactionAccuracyMonthlyMetrics,
  getDefaultTransactionAccuracyRule,
  TX_ACC_INCLUDED_MVTS,
  type TxAccFailedRow,
  type TxAccMonthlyInput,
} from '@/lib/kpi-transaction-accuracy';
import {
  deleteTxAccData,
  listTxAccRecordsByOwners,
  resolveOfficialTxAccOwner,
} from '@/lib/kpi-transaction-accuracy-server';
import {
  buildKpiAssessmentWhere,
  canEditKpiTabs,
  canManageKpiData,
  getKpiModuleLinkForOwner,
  invalidateKpiCaches,
  KPI_NO_OFFICIAL_OWNER,
  listOfficialKpiDataManagerUsernames,
  resolveKpiModuleQueryScope,
  resolveKpiOwnerFilter,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

function matchesScope(
  gudangId: number | null,
  scope: { isGlobal: boolean; allowedGudangs: number[] | null; effectiveGudangId: number }
): boolean {
  if (scope.effectiveGudangId > 0) return gudangId === scope.effectiveGudangId;
  if (scope.effectiveGudangId < 0) return false;
  if (!scope.isGlobal && scope.allowedGudangs) {
    return gudangId !== null && scope.allowedGudangs.includes(gudangId);
  }
  return true;
}

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const yearParam = parseInt(searchParams.get('year') || '', 10);
    const reqGudang = parseInt(searchParams.get('gudangId') || '0', 10);
    const ownerParam = searchParams.get('owner');
    const monthParam = parseInt(searchParams.get('month') || '0', 10);
    const mvtParam = (searchParams.get('mvt') || 'all').trim();
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(searchParams.get('limit') || '50', 10) || 50));

    const scope = resolveKpiModuleQueryScope(
      ctx,
      Number.isFinite(reqGudang) && reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0
    );
    const isDataManager = canEditKpiTabs(ctx);
    const managerUsernames = isDataManager
      ? []
      : await listOfficialKpiDataManagerUsernames(prisma);
    const readOwners = isDataManager
      ? [resolveKpiOwnerFilter(ctx, ownerParam, false).effectiveOwner ?? ctx.username]
      : managerUsernames;

    const allRecords = await listTxAccRecordsByOwners(prisma, { owners: readOwners });
    const yearSet = new Set<number>();
    for (const rec of allRecords) {
      let hasInScope = false;
      for (const byG of Object.values(rec.dates)) {
        for (const [gKeyStr, b] of Object.entries(byG)) {
          const gNum = parseInt(gKeyStr, 10) || 0;
          if (b.total > 0 && matchesScope(gNum > 0 ? gNum : null, scope)) {
            hasInScope = true;
            break;
          }
        }
        if (hasInScope) break;
      }
      if (hasInScope) yearSet.add(rec.year);
    }
    const availableYears = Array.from(yearSet).sort((a, b) => b - a);
    const year =
      Number.isFinite(yearParam) && yearParam >= 2020
        ? yearParam
        : availableYears[0] ?? new Date().getFullYear();

    const owner = isDataManager
      ? readOwners[0]
      : (await resolveOfficialTxAccOwner(prisma, {
          year,
          gudangId: scope.effectiveGudangId,
          gudangIds: scope.gudangIdsForSync,
          managerUsernames,
        })) ?? KPI_NO_OFFICIAL_OWNER;

    const yearRecords = allRecords.filter(
      (rec) => rec.year === year && rec.owner === owner.trim().toLowerCase()
    );

    const canQueryLink = scope.isGlobal || scope.effectiveGudangId > 0;
    const rawLinkRow = canQueryLink
      ? await getKpiModuleLinkForOwner(prisma, {
          owner,
          moduleKey: 'transaction_accuracy',
          year,
          gudangId: scope.effectiveGudangId,
        })
      : null;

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
            linkedRule = getDefaultTransactionAccuracyRule(parsedInds);
          } catch {
            /* fallback */
          }
        }
      }
    }

    const monthlyInputs: TxAccMonthlyInput[] = [];
    const gudangTotals = new Map<number, { total: number; failed: number }>();
    const filteredFailed: TxAccFailedRow[] = [];

    for (const rec of yearRecords) {
      let mTotal = 0;
      let mFailed = 0;
      for (const byG of Object.values(rec.dates)) {
        for (const [gKeyStr, b] of Object.entries(byG)) {
          const gNum = parseInt(gKeyStr, 10) || 0;
          const gId = gNum > 0 ? gNum : null;
          if (!matchesScope(gId, scope)) continue;

          mTotal += b.total;
          mFailed += b.failed;

          if (!(monthParam >= 1 && monthParam <= 12) || rec.month === monthParam) {
            const cur = gudangTotals.get(gNum) ?? { total: 0, failed: 0 };
            cur.total += b.total;
            cur.failed += b.failed;
            gudangTotals.set(gNum, cur);
          }
        }
      }

      if (mTotal > 0) {
        monthlyInputs.push({
          month: rec.month,
          hasData: true,
          totalCount: mTotal,
          failedCount: mFailed,
        });
      }

      if (!(monthParam >= 1 && monthParam <= 12) || rec.month === monthParam) {
        for (const fr of rec.failedRows) {
          if (!matchesScope(fr.gudangId, scope)) continue;
          if (TX_ACC_INCLUDED_MVTS.has(mvtParam) && fr.mvt !== mvtParam) continue;
          if (search) {
            const hay = `${fr.matDoc} ${fr.orderNo} ${fr.sloc} ${fr.material} ${fr.batch} ${fr.userName} ${fr.workCentre}`.toLowerCase();
            if (!hay.includes(search)) continue;
          }
          filteredFailed.push(fr);
        }
      }
    }

    filteredFailed.sort(
      (a, b) => b.postDate.localeCompare(a.postDate) || b.entryTime.localeCompare(a.entryTime)
    );

    const { months: monthlyMetrics, summary } = computeTransactionAccuracyMonthlyMetrics({
      monthlyTotals: monthlyInputs,
      indicatorRule: linkedRule,
    });

    const gudangBreakdown = Array.from(gudangTotals.entries())
      .map(([gKey, v]) => {
        const gId = gKey > 0 ? gKey : null;
        const gInfo = gId ? GUDANG_LIST.find((g) => g.gudangId === gId) : null;
        return {
          gudangId: gId,
          gudangName: gInfo?.name ?? 'SLoc Lainnya',
          prefix: gInfo?.prefix ?? '—',
          totalCount: v.total,
          accurateCount: Math.max(0, v.total - v.failed),
          failedCount: v.failed,
          achPct: calcTxAccPct(v.total, v.failed),
        };
      })
      .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

    const start = (page - 1) * limit;
    const records = filteredFailed.slice(start, start + limit);

    return NextResponse.json({
      year,
      availableYears: availableYears.length > 0 ? availableYears : [year],
      gudangId: scope.effectiveGudangId,
      scopeLabel:
        monthParam >= 1 && monthParam <= 12
          ? `${KPI_MONTHS_SHORT[monthParam - 1]} ${year}`
          : `Tahun ${year}`,
      monthlyMetrics,
      summary,
      linkedAssessmentId: validLinkedAssessmentId,
      gudangBreakdown,
      records,
      totalRecords: filteredFailed.length,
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

    const deletedCount = await deleteTxAccData(prisma, {
      owner,
      year,
      month: monthParam ? parseInt(monthParam, 10) || undefined : undefined,
      allowedGudangs: scope.isGlobal
        ? scope.effectiveGudangId > 0
          ? [scope.effectiveGudangId]
          : null
        : scope.allowedGudangs,
    });
    await invalidateKpiCaches(prisma);

    return NextResponse.json({ ok: true, deletedCount });
  } catch (err) {
    return respondError(err);
  }
}
