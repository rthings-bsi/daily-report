import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  KPI_TX_OPTIONS,
  resolveKpiModuleSyncTarget,
  saveKpiSlowMovingPlanForOwnerTx,
} from '@/lib/kpi-server';
import { syncSlowMovingPlanToAssessmentTx } from '@/lib/kpi-slow-moving-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:edit-tabs',
      'Forbidden: role Anda tidak memiliki izin mengubah rencana Slow Moving'
    );
  if (permErr) return permErr;

  try {
    const body = (await req.json()) as {
      year: number;
      gudangId?: number;
      baselinePrevYearDecKg?: number | null;
      monthlyPlanKg?: Record<string, number | null>;
      linkedAssessmentId?: string | null;
      syncToAssessment?: boolean;
      owner?: string;
    };

    if (!body.year || !Number.isInteger(body.year) || body.year < 2020) {
      throw new ApiError(400, 'Tahun wajib valid');
    }

    const { gudangId, linkedAssessmentId, owner } = await resolveKpiModuleSyncTarget(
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
        });

        let syncedAssessment = null;
        if (body.syncToAssessment && linkedAssessmentId) {
          syncedAssessment = await syncSlowMovingPlanToAssessmentTx(tx, {
            year: body.year,
            gudangId,
            assessmentId: linkedAssessmentId,
            ownerUsername: owner,
          });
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
