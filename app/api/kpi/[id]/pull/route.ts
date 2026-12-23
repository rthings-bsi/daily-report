import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  collectAllKpiModulesData,
  formatKpiPullNotes,
  saveAllKpiModuleLinksTx,
} from '@/lib/kpi-pull-server';
import {
  assertKpiAssessmentAccess,
  canEditKpiTabs,
  canPullKpiScorecard,
  resolveKpiAccessScope,
  resolveMergerGudangIdsForOwner,
  KPI_TX_OPTIONS,
  applySyncedKpiEntriesTx,
  serializeKpiAssessment,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;
  if (!canPullKpiScorecard(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: role Anda tidak memiliki izin menarik/menyinkronkan Scorecard KPI' },
      { status: 403 }
    );
  }

  try {
    const scope = resolveKpiAccessScope(ctx);
    const { id } = await params;
    let requestedGudangId: number | undefined;
    try {
      const body = (await req.json()) as { gudangId?: number };
      if (typeof body?.gudangId === 'number' && body.gudangId >= 0 && body.gudangId <= 14) {
        requestedGudangId = body.gudangId;
      }
    } catch {
      /* empty body allowed */
    }

    const existingRow = await prisma.kpiAssessment.findUnique({
      where: { id },
      include: { entries: true },
    });
    if (!existingRow) {
      throw new ApiError(404, 'Scorecard KPI tidak ditemukan');
    }
    assertKpiAssessmentAccess(ctx, existingRow);

    if (!scope.isGlobal && requestedGudangId !== undefined) {
      if (
        requestedGudangId === 0 ||
        !scope.allowedGudangs ||
        !scope.allowedGudangs.includes(requestedGudangId)
      ) {
        throw new ApiError(403, 'Forbidden: target gudang berada di luar cakupan akses Anda');
      }
    }

    const isMergerUser =
      ctx.roleScope === 'merger' &&
      Array.isArray(scope.allowedGudangs) &&
      scope.allowedGudangs.length > 1;
    const year = existingRow.periode;
    let gudangId = requestedGudangId ?? existingRow.gudangId ?? 0;
    let gudangIds: number[] | undefined;

    if (isMergerUser && (requestedGudangId === undefined || requestedGudangId === 0)) {
      gudangId = 0;
      gudangIds = scope.allowedGudangs!;
    } else if (scope.isGlobal && gudangId === 0 && existingRow.createdBy) {
      gudangIds = await resolveMergerGudangIdsForOwner(prisma, existingRow.createdBy);
    }

    if (!scope.isGlobal && gudangId <= 0 && !gudangIds?.length) {
      throw new ApiError(
        403,
        'Scorecard belum terikat ke gudang spesifik sehingga tidak dapat menarik data lintas gudang.'
      );
    }

    const targetOwner = scope.isGlobal
      ? existingRow.createdBy || ctx.username
      : ctx.username;

    const baseAssessment = serializeKpiAssessment(existingRow);
    const collected = await collectAllKpiModulesData(prisma, {
      owner: targetOwner,
      year,
      gudangId,
      gudangIds,
      indicators: baseAssessment.indicators,
      useOfficialDataSource: !canEditKpiTabs(ctx),
    });

    const result = await prisma.$transaction(
      async (tx) => {
        await saveAllKpiModuleLinksTx(tx, {
          owner: targetOwner,
          year,
          gudangId,
          assessmentId: id,
          updatedBy: ctx.username,
          existingSmPlan: collected.existingSmPlan,
        });

        const latest = await applySyncedKpiEntriesTx(tx, baseAssessment, collected.entries);
        return {
          assessment: latest,
          notes: formatKpiPullNotes(collected, latest, year),
        };
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json({
      ok: true,
      assessment: result.assessment,
      notes: result.notes,
    });
  } catch (err) {
    return respondError(err);
  }
}
