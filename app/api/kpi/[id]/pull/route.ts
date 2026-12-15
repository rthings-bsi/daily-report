import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { getDefaultMaterialQualityRule } from '@/lib/kpi-material-quality';
import { syncDowntimeSupplyToAssessmentTx } from '@/lib/kpi-downtime-supply-server';
import { syncChangeBatchToAssessmentTx } from '@/lib/kpi-change-batch-server';
import { syncMaterialQualityToAssessmentTx } from '@/lib/kpi-material-quality-server';
import { syncPickStageToAssessmentTx } from '@/lib/kpi-pick-stage-server';
import { syncSetlToAssessmentTx } from '@/lib/kpi-setl-server';
import { syncSlowMovingPlanToAssessmentTx } from '@/lib/kpi-slow-moving-server';
import {
  assertKpiAssessmentAccess,
  getKpiSlowMovingPlanForOwner,
  resolveKpiAccessScope,
  saveKpiModuleLinkForOwnerTx,
  saveKpiSlowMovingPlanForOwnerTx,
  serializeKpiAssessment,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:manage-scorecard',
      'Forbidden: role Anda tidak memiliki izin menyinkronkan Scorecard KPI'
    );
  if (permErr) return permErr;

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

    const year = existingRow.periode;
    const gudangId = requestedGudangId ?? existingRow.gudangId ?? 0;
    if (!scope.isGlobal && gudangId <= 0) {
      throw new ApiError(
        403,
        'Scorecard belum terikat ke gudang spesifik sehingga tidak dapat menarik data lintas gudang.'
      );
    }

    const targetOwner = scope.isGlobal
      ? existingRow.createdBy || ctx.username
      : ctx.username;

    const result = await prisma.$transaction(async (tx) => {
      let latest = serializeKpiAssessment(existingRow);
      const notes: string[] = [];

      const existingPlan = await getKpiSlowMovingPlanForOwner(tx, {
        owner: targetOwner,
        year,
        gudangId,
      });
      await saveKpiSlowMovingPlanForOwnerTx(tx, {
        owner: targetOwner,
        year,
        gudangId,
        baselinePrevYearDecKg: existingPlan?.baselinePrevYearDecKg ?? null,
        monthlyPlanKgJson: existingPlan?.monthlyPlanKgJson ?? '{}',
        linkedAssessmentId: id,
        updatedBy: ctx.username,
      });
      const smRes = await syncSlowMovingPlanToAssessmentTx(tx, {
        year,
        gudangId,
        assessmentId: id,
        ownerUsername: targetOwner,
      });
      if (smRes) {
        latest = smRes;
        const smEntries = smRes.entries.filter((e) => e.indicatorCode === 'pemanfaatan_sm');
        const hasPlan = existingPlan && existingPlan.monthlyPlanKgJson !== '{}';
        notes.push(
          hasPlan
            ? `Slow Moving: ${smEntries.length} bln tersinkron`
            : `Slow Moving: perlu isi Rencana (Plan) di tab Slow Moving untuk hitung Ach%`
        );
      }

      if ('kpiSetlRecord' in tx && tx.kpiSetlRecord) {
        await saveKpiModuleLinkForOwnerTx(tx, {
          owner: targetOwner,
          moduleKey: 'setl_timeliness',
          year,
          gudangId,
          linkedAssessmentId: id,
          updatedBy: ctx.username,
        });
        const setlCount = await tx.kpiSetlRecord.count({
          where:
            gudangId > 0
              ? { year, gudangId, uploadedBy: targetOwner }
              : { year, uploadedBy: targetOwner },
        });
        const setlRes = await syncSetlToAssessmentTx(tx, {
          year,
          gudangId,
          assessmentId: id,
          ownerUsername: targetOwner,
        });
        if (setlRes) {
          latest = setlRes;
          const setlEntries = setlRes.entries.filter((e) => e.indicatorCode === 'setl_timeliness');
          notes.push(
            setlCount > 0
              ? `SETL Timeliness: ${setlEntries.length} bln tersinkron`
              : `SETL Timeliness: belum ada data terupload di ${year}`
          );
        }
      }

      if ('kpiDowntimeSupplyRecord' in tx && tx.kpiDowntimeSupplyRecord) {
        await saveKpiModuleLinkForOwnerTx(tx, {
          owner: targetOwner,
          moduleKey: 'wip_supply',
          year,
          gudangId,
          linkedAssessmentId: id,
          updatedBy: ctx.username,
        });
        const dsCount = await tx.kpiDowntimeSupplyRecord.count({
          where:
            gudangId > 0
              ? { year, gudangId, uploadedBy: targetOwner }
              : { year, uploadedBy: targetOwner },
        });
        const dsRes = await syncDowntimeSupplyToAssessmentTx(tx, {
          year,
          gudangId,
          assessmentId: id,
          ownerUsername: targetOwner,
        });
        if (dsRes) {
          latest = dsRes;
          const dsEntries = dsRes.entries.filter((e) => e.indicatorCode === 'wip_supply');
          notes.push(
            dsCount > 0
              ? `Downtime Supply (WIP): ${dsEntries.length} bln tersinkron`
              : `Downtime Supply (WIP): belum ada data terupload di ${year}`
          );
        }
      }

      if ('kpiChangeBatchRecord' in tx && tx.kpiChangeBatchRecord) {
        await saveKpiModuleLinkForOwnerTx(tx, {
          owner: targetOwner,
          moduleKey: 'change_batch',
          year,
          gudangId,
          linkedAssessmentId: id,
          updatedBy: ctx.username,
        });
        const cbCount = await tx.kpiChangeBatchRecord.count({
          where:
            gudangId > 0
              ? { year, gudangId, uploadedBy: targetOwner }
              : { year, uploadedBy: targetOwner },
        });
        const cbRes = await syncChangeBatchToAssessmentTx(tx, {
          year,
          gudangId,
          assessmentId: id,
          ownerUsername: targetOwner,
        });
        if (cbRes) {
          latest = cbRes;
          const cbEntries = cbRes.entries.filter((e) => e.indicatorCode === 'change_batch');
          notes.push(
            cbCount > 0
              ? `Change Batch: ${cbEntries.length} bln tersinkron`
              : `Change Batch: belum ada data terupload di ${year}`
          );
        }
      }

      if ('kpiPickStageRecord' in tx && tx.kpiPickStageRecord) {
        await saveKpiModuleLinkForOwnerTx(tx, {
          owner: targetOwner,
          moduleKey: 'pick_stage',
          year,
          gudangId,
          linkedAssessmentId: id,
          updatedBy: ctx.username,
        });
        const psCount = await tx.kpiPickStageRecord.count({
          where:
            gudangId > 0
              ? { year, gudangId, uploadedBy: targetOwner }
              : { year, uploadedBy: targetOwner },
        });
        const psRes = await syncPickStageToAssessmentTx(tx, {
          year,
          gudangId,
          assessmentId: id,
          ownerUsername: targetOwner,
        });
        if (psRes) {
          latest = psRes;
          const psEntries = psRes.entries.filter((e) => e.indicatorCode === 'pick_stage');
          notes.push(
            psCount > 0
              ? `Pick & Stage: ${psEntries.length} bln tersinkron`
              : `Pick & Stage: belum ada data terupload di ${year}`
          );
        }
      }

      if ('kpiMaterialQualityRecord' in tx && tx.kpiMaterialQualityRecord) {
        await saveKpiModuleLinkForOwnerTx(tx, {
          owner: targetOwner,
          moduleKey: 'material_quality',
          year,
          gudangId,
          linkedAssessmentId: id,
          updatedBy: ctx.username,
        });
        const mqCount = await tx.kpiMaterialQualityRecord.count({
          where:
            gudangId > 0
              ? { year, gudangId, uploadedBy: targetOwner }
              : { year, uploadedBy: targetOwner },
        });
        const mqRes = await syncMaterialQualityToAssessmentTx(tx, {
          year,
          gudangId,
          assessmentId: id,
          ownerUsername: targetOwner,
        });
        if (mqRes) {
          latest = mqRes;
          const mqRule = getDefaultMaterialQualityRule(mqRes.indicators);
          const mqEntries = mqRes.entries.filter((e) => e.indicatorCode === mqRule.code);
          notes.push(
            mqCount > 0
              ? `Material Quality: ${mqEntries.length} bln tersinkron`
              : `Material Quality: belum ada data terupload di ${year}`
          );
        }
      }

      return { assessment: latest, notes };
    });

    return NextResponse.json({
      ok: true,
      assessment: result.assessment,
      notes: result.notes,
    });
  } catch (err) {
    return respondError(err);
  }
}
