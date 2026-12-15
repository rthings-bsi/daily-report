import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { parseSetlWorkbook, summarizeSetlRows } from '@/lib/kpi-setl';
import { syncSetlToAssessmentTx } from '@/lib/kpi-setl-server';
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
      throw new ApiError(400, 'File Excel/CSV SETL wajib dilampirkan');
    }

    const previewOnly = formData.get('previewOnly') === 'true';
    const replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseSetlWorkbook(buffer);

    if (parsed.rows.length === 0) {
      throw new ApiError(
        400,
        parsed.warnings[0] ||
          'Tidak ditemukan data transaksi SETL (Post.Date & SETL) yang valid di file Excel.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsed.rows, 'SETL');
    const scopedRows = scopedResult.rows;
    const summary =
      scopedRows.length === parsed.rows.length ? parsed : summarizeSetlRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsed.warnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName: file.name,
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        invalidRows: summary.invalidRows,
        datesCovered: summary.datesCovered,
        months: summary.months,
        warnings,
      });
    }

    if (!('kpiSetlRecord' in prisma) || !prisma.kpiSetlRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel SETL ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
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
          deleteWhere: (where) => tx.kpiSetlRecord.deleteMany({ where }),
        });

        for (let i = 0; i < scopedRows.length; i += SQLITE_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + SQLITE_CHUNK_SIZE);
          await tx.kpiSetlRecord.createMany({
            data: chunk.map((r) => ({
              year: r.year,
              month: r.month,
              postDate: r.postDate,
              workCentre: r.workCentre,
              mvt: r.mvt,
              sloc: r.sloc,
              gudangId: r.gudangId,
              orderNo: r.orderNo,
              setlUser: r.setlUser,
              isValid: r.isValid,
              sourceFileName: file.name,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName: file.name,
            uploadFormat: 'raw_setl',
            periode: yearsAffected.length === 1 ? yearsAffected[0] : null,
            recordsAffected: summary.months.length,
            entriesAffected: summary.totalRows,
            uploadedBy: ctx.username,
            summaryNote: `SETL Timeliness (${summary.months
              .map((m) => `${m.label}: ${m.validCount}/${m.totalCount} (${m.achPct}%)`)
              .join(', ')})`.slice(0, 500),
          },
        });

        syncedAssessments = await syncModuleAssessmentsAfterImportTx(tx, {
          rows: scopedRows,
          moduleKey: 'setl_timeliness',
          notePrefix: 'Auto dari SETL',
          allowedGudangs: scope.allowedGudangs,
          ownerUsername: ctx.username,
          syncFn: syncSetlToAssessmentTx,
        });
      },
      { timeout: 60000, maxWait: 10000 }
    );

    return NextResponse.json({
      ok: true,
      fileName: file.name,
      totalRows: summary.totalRows,
      validRows: summary.validRows,
      invalidRows: summary.invalidRows,
      months: summary.months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
