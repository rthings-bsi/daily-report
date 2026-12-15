import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { parseSlowMovingWorkbook, summarizeSlowMovingRows } from '@/lib/kpi-slow-moving';
import { syncSlowMovingPlanToAssessmentTx } from '@/lib/kpi-slow-moving-server';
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
      throw new ApiError(400, 'File Excel/CSV Slow Moving wajib dilampirkan');
    }

    const previewOnly = formData.get('previewOnly') === 'true';
    const deduplicate = formData.get('deduplicate') !== 'false';
    const fallbackYearRaw = formData.get('fallbackYear');
    const fallbackYear =
      typeof fallbackYearRaw === 'string' && /^\d{4}$/.test(fallbackYearRaw)
        ? parseInt(fallbackYearRaw, 10)
        : undefined;

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseSlowMovingWorkbook(buffer, { deduplicate, fallbackYear });

    if (parsed.rows.length === 0) {
      throw new ApiError(
        400,
        parsed.warnings[0] ||
          'Tidak ditemukan data PASM = SLOW yang valid di dalam file Excel.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsed.rows, 'Slow Moving');
    const scopedRows = scopedResult.rows;
    const months =
      scopedRows.length === parsed.rows.length
        ? parsed.months
        : summarizeSlowMovingRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsed.warnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName: file.name,
        totalDataRows: parsed.totalDataRows,
        slowRowsRaw: parsed.slowRowsRaw,
        nonSlowSkipped: parsed.nonSlowSkipped,
        duplicateSkipped: parsed.duplicateSkipped,
        uniqueRows: scopedRows.length,
        deduplicated: parsed.deduplicated,
        months,
        warnings,
      });
    }

    const distinctPeriods = Array.from(
      new Set(scopedRows.map((r) => `${r.year}-${r.month}`))
    ).map((key) => {
      const [y, m] = key.split('-').map(Number);
      return { year: y, month: m };
    });

    let syncedAssessments: string[] = [];

    if (!('kpiSlowMovingRecord' in prisma) || !prisma.kpiSlowMovingRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Slow Moving ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    await prisma.$transaction(async (tx) => {
      await deleteKpiRecordsScopedTx({
        rows: scopedRows,
        mode: 'by_month',
        dateField: null,
        getYear: (r) => r.year,
        getMonth: (r) => r.month,
        getGudangId: (r) => r.gudangId,
        uploadedBy: ctx.username,
        deleteWhere: (where) => tx.kpiSlowMovingRecord.deleteMany({ where }),
      });

      for (let i = 0; i < scopedRows.length; i += SQLITE_CHUNK_SIZE) {
        const chunk = scopedRows.slice(i, i + SQLITE_CHUNK_SIZE);
        await tx.kpiSlowMovingRecord.createMany({
          data: chunk.map((r) => ({
            year: r.year,
            month: r.month,
            periodeLabel: r.periodeLabel,
            sloc: r.sloc,
            gudangId: r.gudangId,
            material: r.material,
            batch: r.batch,
            pasm: r.pasm,
            unfifo: r.unfifo,
            stokBom: r.stokBom,
            stockEomKg: r.stockEomKg,
            sourceFileName: file.name,
            uploadedBy: ctx.username,
          })),
        });
      }

      const yearsAffected = Array.from(new Set(distinctPeriods.map((p) => p.year)));
      await tx.kpiUploadLog.create({
        data: {
          fileName: file.name,
          uploadFormat: 'raw_slow_moving',
          periode: yearsAffected.length === 1 ? yearsAffected[0] : null,
          recordsAffected: months.length,
          entriesAffected: scopedRows.length,
          uploadedBy: ctx.username,
          summaryNote: `Slow Moving (${months.map((m) => m.label).join(', ')}) · ${scopedRows.length} batch unik (duplikat dibuang: ${parsed.duplicateSkipped}, non-SLOW: ${parsed.nonSlowSkipped})`.slice(0, 500),
        },
      });

      // Auto-sync any KPI plans linked to an assessment for affected years within caller scope
      syncedAssessments = await syncModuleAssessmentsAfterImportTx(tx, {
        rows: scopedRows,
        moduleKey: 'slow_moving',
        notePrefix: 'Auto dari Slow Moving',
        allowedGudangs: scope.allowedGudangs,
        ownerUsername: ctx.username,
        syncFn: syncSlowMovingPlanToAssessmentTx,
      });
    }, { timeout: 60000, maxWait: 10000 });

    return NextResponse.json({
      ok: true,
      fileName: file.name,
      uniqueRows: scopedRows.length,
      duplicateSkipped: parsed.duplicateSkipped,
      nonSlowSkipped: parsed.nonSlowSkipped,
      months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
