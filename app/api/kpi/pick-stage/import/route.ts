import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { parsePickStageWorkbook, summarizePickStageRows } from '@/lib/kpi-pick-stage';
import { getPickingSlocs, syncPickStageToAssessmentTx } from '@/lib/kpi-pick-stage-server';
import {
  deleteKpiRecordsScopedTx,
  resolveKpiAccessScope,
  scopeUploadedModuleRows,
  syncModuleAssessmentsAfterImportTx,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

const SQLITE_CHUNK_SIZE = 75;

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:edit-tabs',
      'Forbidden: role Anda tidak memiliki izin mengupload data tab pendukung KPI'
    );
  if (permErr) return permErr;

  try {
    const scope = resolveKpiAccessScope(ctx);
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new ApiError(400, 'File Excel/TSV Picking wajib dilampirkan');
    }

    const previewOnly = formData.get('previewOnly') === 'true';
    const replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

    const pickingSlocs = await getPickingSlocs();
    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parsePickStageWorkbook(buffer, pickingSlocs);

    if (parsed.totalRows === 0) {
      throw new ApiError(
        400,
        parsed.warnings[0] ||
          'Tidak ditemukan baris data Picking (Actual GI date / Delivery) yang valid pada file atau paste Anda.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsed.rows, 'Pick & Stage');
    const scopedRows = scopedResult.rows;
    const summary =
      scopedRows.length === parsed.rows.length
        ? parsed
        : summarizePickStageRows(scopedRows, parsed.pickingSlocs);
    const warnings = [...scopedResult.warnings, ...parsed.warnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName: file.name,
        pickingSlocs: summary.pickingSlocs,
        totalRows: summary.totalRows,
        accurateRows: summary.accurateRows,
        inaccurateRows: summary.inaccurateRows,
        noLabelRows: summary.noLabelRows,
        wrongSlocRows: summary.wrongSlocRows,
        datesCovered: summary.datesCovered,
        months: summary.months,
        sampleErrors: summary.sampleErrors,
        warnings,
      });
    }

    if (!('kpiPickStageRecord' in prisma) || !prisma.kpiPickStageRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum kolom Pick & Stage diperbarui. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    let syncedAssessments: string[] = [];

    await prisma.$transaction(
      async (tx) => {
        await deleteKpiRecordsScopedTx({
          rows: scopedRows,
          mode: replaceMode,
          dateField: 'postDate',
          getDate: (r) => r.postDate,
          getYear: (r) => r.year,
          getMonth: (r) => r.month,
          getGudangId: (r) => r.gudangId,
          uploadedBy: ctx.username,
          deleteWhere: (where) => tx.kpiPickStageRecord.deleteMany({ where }),
        });

        for (let i = 0; i < scopedRows.length; i += SQLITE_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + SQLITE_CHUNK_SIZE);
          await tx.kpiPickStageRecord.createMany({
            data: chunk.map((r) => ({
              year: r.year,
              month: r.month,
              postDate: r.postDate,
              plant: r.plant,
              sloc: r.sloc,
              gudangId: r.gudangId,
              labelId: r.labelId,
              labelType: r.labelType,
              pickingBy: r.pickingBy,
              pickingDate: r.pickingDate,
              deliveryNo: r.deliveryNo,
              customer: r.customer,
              material: r.material,
              lengthVal: r.lengthVal,
              pickingQty: r.pickingQty,
              platNo: r.platNo,
              shipmentNo: r.shipmentNo,
              hasLabelId: r.hasLabelId,
              isSlocValid: r.isSlocValid,
              isAccurate: r.isAccurate,
              failReason: r.failReason,
              sourceFileName: file.name,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName: file.name,
            uploadFormat: 'raw_pick_stage',
            periode: yearsAffected.length === 1 ? yearsAffected[0] : null,
            recordsAffected: summary.months.length,
            entriesAffected: summary.totalRows,
            uploadedBy: ctx.username,
            summaryNote: `Pick & Stage (${summary.months
              .map(
                (m) =>
                  `${m.label}: ${m.accurateCount}/${m.totalCount} OK · ${m.noLabelCount} desktop · ${m.wrongSlocCount} salah SLoc`
              )
              .join(', ')})`.slice(0, 500),
          },
        });

        syncedAssessments = await syncModuleAssessmentsAfterImportTx(tx, {
          rows: scopedRows,
          moduleKey: 'pick_stage',
          notePrefix: 'Auto-sync Pick & Stage',
          allowedGudangs: scope.allowedGudangs,
          ownerUsername: ctx.username,
          syncFn: syncPickStageToAssessmentTx,
        });
      },
      { timeout: 60000, maxWait: 10000 }
    );

    return NextResponse.json({
      ok: true,
      fileName: file.name,
      pickingSlocs: summary.pickingSlocs,
      totalRows: summary.totalRows,
      accurateRows: summary.accurateRows,
      inaccurateRows: summary.inaccurateRows,
      noLabelRows: summary.noLabelRows,
      wrongSlocRows: summary.wrongSlocRows,
      months: summary.months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
