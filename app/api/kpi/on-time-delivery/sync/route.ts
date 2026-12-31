import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import type { OtdScopeMode } from '@/lib/kpi-on-time-delivery';
import { syncOnTimeDeliveryToAssessmentTx } from '@/lib/kpi-on-time-delivery-server';
import {
  assertKpiAssessmentAccess,
  KPI_TX_OPTIONS,
  resolveKpiModuleSyncTarget,
  saveKpiModuleLinkForOwnerTx,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:edit-tabs',
      'Forbidden: role Anda tidak memiliki izin menyinkronkan data tab pendukung KPI'
    );
  if (permErr) return permErr;

  try {
    const body = (await req.json()) as {
      year?: number;
      scopeMode?: OtdScopeMode;
      assessmentId?: string;
      owner?: string;
    };

    const year =
      typeof body.year === 'number' && Number.isInteger(body.year) && body.year >= 2020
        ? body.year
        : new Date().getFullYear();
    const scopeMode: OtdScopeMode = body.scopeMode === 'gate_13_1' ? 'gate_13_1' : 'all';
    const assessmentId = body.assessmentId?.trim();
    if (!assessmentId) {
      throw new ApiError(400, 'Pilih scorecard KPI target terlebih dahulu.');
    }

    const existingAssessment = await prisma.kpiAssessment.findUnique({
      where: { id: assessmentId },
      select: { id: true, gudangId: true, createdBy: true },
    });
    if (!existingAssessment) {
      throw new ApiError(404, 'Scorecard KPI tidak ditemukan');
    }
    assertKpiAssessmentAccess(ctx, existingAssessment);

    const { owner } = await resolveKpiModuleSyncTarget(
      ctx,
      0,
      assessmentId,
      body.owner ?? existingAssessment.createdBy
    );

    const updated = await prisma.$transaction(async (tx) => {
      await saveKpiModuleLinkForOwnerTx(tx, {
        owner,
        moduleKey: 'on_time_delivery',
        year,
        gudangId: 0,
        linkedAssessmentId: assessmentId,
        updatedBy: ctx.username,
      });
      return syncOnTimeDeliveryToAssessmentTx(tx, {
        year,
        gudangId: existingAssessment.gudangId ?? 0,
        scopeMode,
        assessmentId,
        ownerUsername: owner,
      });
    }, KPI_TX_OPTIONS);

    if (!updated) {
      throw new ApiError(
        400,
        'Scorecard target tidak memiliki indikator On Time Delivery (gunakan template Operator Loading).'
      );
    }

    return NextResponse.json({ ok: true, assessment: updated });
  } catch (err) {
    return respondError(err);
  }
}
