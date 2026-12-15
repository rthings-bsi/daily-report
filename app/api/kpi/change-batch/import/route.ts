import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { parseChangeBatchWorkbook, summarizeChangeBatchRows } from '@/lib/kpi-change-batch';
import { syncChangeBatchToAssessmentTx } from '@/lib/kpi-change-batch-server';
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
      throw new ApiError(400, 'File Excel/CSV MB51 (MvT 309) wajib dilampirkan');
    }

    const previewOnly = formData.get('previewOnly') === 'true';
    const replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseChangeBatchWorkbook(buffer);

    if (parsed.totalPairs === 0) {
      const ignoredNote =
        parsed.ignoredOtherMvtRows > 0
          ? ` (${parsed.ignoredOtherMvtRows} baris non-309 seperti MvT 311 diabaikan).`
          : '';
      throw new ApiError(
        400,
        parsed.warnings[0] ||
          `Tidak ditemukan pasangan transaksi Change Batch (MvT 309) yang valid di file Excel${ignoredNote}`
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsed.rows, 'Change Batch');
    const scopedRows = scopedResult.rows;
    const summary =
      scopedRows.length === parsed.rows.length
        ? parsed
        : summarizeChangeBatchRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsed.warnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName: file.name,
        totalPairs: summary.totalPairs,
        changeBatchCount: summary.changeBatchCount,
        changeGradeCount: summary.changeGradeCount,
        sameCount: summary.sameCount,
        ignoredOtherMvtRows: parsed.ignoredOtherMvtRows,
        datesCovered: summary.datesCovered,
        months: summary.months,
        sampleErrors: summary.sampleErrors,
        warnings,
      });
    }

    if (!('kpiChangeBatchRecord' in prisma) || !prisma.kpiChangeBatchRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Change Batch ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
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
          deleteWhere: (where) => tx.kpiChangeBatchRecord.deleteMany({ where }),
        });

        for (let i = 0; i < scopedRows.length; i += SQLITE_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + SQLITE_CHUNK_SIZE);
          await tx.kpiChangeBatchRecord.createMany({
            data: chunk.map((r) => ({
              year: r.year,
              month: r.month,
              postDate: r.postDate,
              matDoc: r.matDoc,
              material: r.material,
              sloc: r.sloc,
              gudangId: r.gudangId,
              unlPoint: r.unlPoint,
              fromBatch: r.fromBatch,
              toBatch: r.toBatch,
              qtyPcs: r.qtyPcs,
              qtyKg: r.qtyKg,
              changeType: r.changeType,
              isChangeBatch: r.isChangeBatch,
              reasonText: r.reasonText,
              userName: r.userName,
              enteredAt: r.enteredAt,
              sourceFileName: file.name,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName: file.name,
            uploadFormat: 'raw_change_batch',
            periode: yearsAffected.length === 1 ? yearsAffected[0] : null,
            recordsAffected: summary.months.length,
            entriesAffected: summary.totalPairs,
            uploadedBy: ctx.username,
            summaryNote: `Change Batch 309 (${summary.months
              .map(
                (m) =>
                  `${m.label}: ${m.changeBatchCount} Change Batch, ${m.changeGradeCount} Change Grade / ${m.totalCount} (${m.achPct}%)`
              )
              .join(', ')})`.slice(0, 500),
          },
        });

        syncedAssessments = await syncModuleAssessmentsAfterImportTx(tx, {
          rows: scopedRows,
          moduleKey: 'change_batch',
          notePrefix: 'Auto-sync Change Batch',
          allowedGudangs: scope.allowedGudangs,
          ownerUsername: ctx.username,
          syncFn: syncChangeBatchToAssessmentTx,
        });
      },
      { timeout: 60000, maxWait: 10000 }
    );

    return NextResponse.json({
      ok: true,
      fileName: file.name,
      totalPairs: summary.totalPairs,
      changeBatchCount: summary.changeBatchCount,
      changeGradeCount: summary.changeGradeCount,
      ignoredOtherMvtRows: parsed.ignoredOtherMvtRows,
      months: summary.months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
