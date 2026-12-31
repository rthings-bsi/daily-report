import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  canEditKpiTabs,
  canPullKpiScorecard,
  KPI_TX_OPTIONS,
  resolveKpiModuleSyncTarget,
  resolveOfficialKpiModuleOwner,
  saveKpiSlowMovingPlanForOwnerTx,
} from '@/lib/kpi-server';
import { syncSlowMovingPlanToAssessmentTx } from '@/lib/kpi-slow-moving-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;
  if (!canEditKpiTabs(ctx) && !canPullKpiScorecard(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: role Anda tidak memiliki izin mengubah rencana Slow Moving' },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      year: number;
      gudangId?: number;
      baselinePrevYearDecKg?: number | null;
      monthlyPlanKg?: Record<string, number | null>;
      linkedAssessmentId?: string | null;
      syncToAssessment?: boolean;
      owner?: string;
      unfifoOnly?: boolean;
    };

    if (!body.year || !Number.isInteger(body.year) || body.year < 2020) {
      throw new ApiError(400, 'Tahun wajib valid');
    }

    const { gudangId, gudangIds, linkedAssessmentId, owner } = await resolveKpiModuleSyncTarget(
      ctx,
      body.gudangId,
      body.linkedAssessmentId,
      body.owner
    );

    const cleanPlan: Record<string, number> = {};
    if (body.monthlyPlanKg) {
      for (const [k, v] of Object.entries(body.monthlyPlanKg)) {
        const m = parseInt(k, 10);
        if (m >= 1 && m <= 12 && typeof v === 'number' && Number.isFinite(v) && v > 0) {
          cleanPlan[String(m)] = v;
        }
      }
    }

    const baseline =
      typeof body.baselinePrevYearDecKg === 'number' && Number.isFinite(body.baselinePrevYearDecKg)
        ? body.baselinePrevYearDecKg
        : null;

    const result = await prisma.$transaction(
      async (tx) => {
        await saveKpiSlowMovingPlanForOwnerTx(tx, {
          owner,
          year: body.year,
          gudangId,
          baselinePrevYearDecKg: baseline,
          monthlyPlanKgJson: JSON.stringify(cleanPlan),
          linkedAssessmentId,
          updatedBy: ctx.username,
          variant: body.unfifoOnly ? 'unfifo' : 'sm',
        });

        let syncedAssessment = null;
        if (body.syncToAssessment && linkedAssessmentId) {
          const gudangWhere =
            gudangId > 0
              ? { gudangId }
              : gudangIds && gudangIds.length > 0
                ? { gudangId: { in: gudangIds } }
                : {};
          const dataOwnerUsername = canEditKpiTabs(ctx)
            ? owner
            : await resolveOfficialKpiModuleOwner(tx, {
                modelProp: 'kpiSlowMovingRecord',
                gudangWhere,
                year: body.year,
              });
          if (dataOwnerUsername) {
            syncedAssessment = await syncSlowMovingPlanToAssessmentTx(tx, {
              year: body.year,
              gudangId,
              gudangIds,
              assessmentId: linkedAssessmentId,
              ownerUsername: dataOwnerUsername,
              planOwnerUsername: owner,
              unfifoOnly: body.unfifoOnly,
            });
          }
        }

        return { syncedAssessment };
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json({
      ok: true,
      syncedAssessment: result.syncedAssessment,
    });
  } catch (err) {
    return respondError(err);
  }
}
