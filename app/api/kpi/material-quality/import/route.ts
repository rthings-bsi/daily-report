import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  parseMaterialQualityWorkbook,
  summarizeMaterialQualityRows,
} from '@/lib/kpi-material-quality';
import { syncMaterialQualityToAssessmentTx } from '@/lib/kpi-material-quality-server';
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
      throw new ApiError(400, 'File Excel/TSV NCR Material Quality wajib dilampirkan');
    }

    const previewOnly = formData.get('previewOnly') === 'true';
    const replaceMode = formData.get('replaceMode') === 'by_date' ? 'by_date' : 'by_month';

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseMaterialQualityWorkbook(buffer);

    if (parsed.totalRows === 0) {
      throw new ApiError(
        400,
        parsed.warnings[0] ||
          'Tidak ditemukan baris data NCR (Occ. Date / NCR / Status Closing) yang valid pada file atau paste Anda.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsed.rows, 'Material Quality');
    const scopedRows = scopedResult.rows;
    const summary =
      scopedRows.length === parsed.rows.length
        ? parsed
        : summarizeMaterialQualityRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsed.warnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName: file.name,
        totalRows: summary.totalRows,
        closedRows: summary.closedRows,
        openRows: summary.openRows,
        datesCovered: summary.datesCovered,
        months: summary.months,
        sampleOpenRows: summary.sampleOpenRows,
        warnings,
      });
    }

    if (!('kpiMaterialQualityRecord' in prisma) || !prisma.kpiMaterialQualityRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Material Quality ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    let syncedAssessments: string[] = [];

    await prisma.$transaction(
      async (tx) => {
        await deleteKpiRecordsScopedTx({
          rows: scopedRows,
          mode: replaceMode,
          dateField: 'occDate',
          getDate: (r) => r.occDate,
          getYear: (r) => r.year,
          getMonth: (r) => r.month,
          getGudangId: (r) => r.gudangId,
          uploadedBy: ctx.username,
          deleteWhere: (where) => tx.kpiMaterialQualityRecord.deleteMany({ where }),
        });

        for (let i = 0; i < scopedRows.length; i += SQLITE_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + SQLITE_CHUNK_SIZE);
          await tx.kpiMaterialQualityRecord.createMany({
            data: chunk.map((r) => ({
              year: r.year,
              month: r.month,
              occDate: r.occDate,
              ncrSeqNo: r.ncrSeqNo,
              ncrNo: r.ncrNo,
              customer: r.customer,
              materialCode: r.materialCode,
              area: r.area,
              gudangId: r.gudangId,
              pic: r.pic,
              createdByName: r.createdByName,
              defectNote: r.defectNote,
              defectOrigin: r.defectOrigin,
              statusClosing: r.statusClosing,
              isClosed: r.isClosed,
              sourceFileName: file.name,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName: file.name,
            uploadFormat: 'raw_material_quality',
            periode: yearsAffected.length === 1 ? yearsAffected[0] : null,
            recordsAffected: summary.months.length,
            entriesAffected: summary.totalRows,
            uploadedBy: ctx.username,
            summaryNote: `Material Quality NCR (${summary.months
              .map((m) => `${m.label}: ${m.closedCount}/${m.totalCount} closed`)
              .join(', ')})`.slice(0, 500),
          },
        });

        syncedAssessments = await syncModuleAssessmentsAfterImportTx(tx, {
          rows: scopedRows,
          moduleKey: 'material_quality',
          notePrefix: 'Auto dari Material Quality',
          allowedGudangs: scope.allowedGudangs,
          ownerUsername: ctx.username,
          syncFn: syncMaterialQualityToAssessmentTx,
        });
      },
      { timeout: 60000, maxWait: 10000 }
    );

    return NextResponse.json({
      ok: true,
      fileName: file.name,
      totalRows: summary.totalRows,
      closedRows: summary.closedRows,
      openRows: summary.openRows,
      months: summary.months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
