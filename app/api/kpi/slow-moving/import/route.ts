import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { gudangFromSloc } from '@/lib/gudang';
import { roundTo } from '@/lib/kpi';
import {
  parseSlowMovingWorkbook,
  summarizeSlowMovingRows,
  type SlowMovingParsedRow,
} from '@/lib/kpi-slow-moving';
import { syncSlowMovingPlanToAssessmentTx } from '@/lib/kpi-slow-moving-server';
import {
  deleteKpiRecordsScopedTx,
  KPI_INSERT_CHUNK_SIZE,
  KPI_TX_OPTIONS,
  resolveKpiAccessScope,
  scopeUploadedModuleRows,
  syncModuleAssessmentsAfterImportTx,
} from '@/lib/kpi-server';
import { readCompressedJsonBody } from '@/lib/upload-decompress-server';

export const dynamic = 'force-dynamic';

interface ClientParsedSlowMovingPayload {
  fileName?: unknown;
  previewOnly?: unknown;
  deduplicate?: unknown;
  totalDataRows?: unknown;
  slowRowsRaw?: unknown;
  nonSlowSkipped?: unknown;
  duplicateSkipped?: unknown;
  rows?: unknown;
  warnings?: unknown;
}

function sanitizeClientSlowMovingRows(rawRows: unknown[]): SlowMovingParsedRow[] {
  const clean: SlowMovingParsedRow[] = [];
  for (const item of rawRows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const year = Number(r.year);
    const month = Number(r.month);
    if (!Number.isInteger(year) || year < 2020 || !Number.isInteger(month) || month < 1 || month > 12) {
      continue;
    }

    const sloc = (typeof r.sloc === 'string' ? r.sloc : '').trim().toUpperCase();
    const stokBomNum = Number(r.stokBom);
    const stockEomNum = Number(r.stockEomKg);
    clean.push({
      year,
      month,
      periodeLabel: typeof r.periodeLabel === 'string' ? r.periodeLabel.trim() : '',
      sloc,
      gudangId: gudangFromSloc(sloc),
      material: typeof r.material === 'string' ? r.material.trim() : '',
      batch: typeof r.batch === 'string' ? r.batch.trim() : '',
      pasm: (typeof r.pasm === 'string' ? r.pasm : 'SLOW').trim().toUpperCase() || 'SLOW',
      unfifo: typeof r.unfifo === 'string' ? r.unfifo.trim().toUpperCase() : '',
      stokBom: roundTo(Number.isFinite(stokBomNum) ? stokBomNum : 0, 4),
      stockEomKg: roundTo(Number.isFinite(stockEomNum) ? stockEomNum : 0, 4),
    });
  }
  return clean;
}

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
    const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

    let fileName = 'Slow_Moving.xlsx';
    let previewOnly = false;
    let deduplicated = true;
    let parsedRows: SlowMovingParsedRow[] = [];
    let totalDataRows = 0;
    let slowRowsRaw = 0;
    let nonSlowSkipped = 0;
    let duplicateSkipped = 0;
    let parsedWarnings: string[] = [];
    let precomputedFullMonths: ReturnType<typeof parseSlowMovingWorkbook>['months'] | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/CSV Slow Moving wajib dilampirkan');
      }

      fileName = file.name;
      previewOnly = formData.get('previewOnly') === 'true';
      const deduplicate = formData.get('deduplicate') !== 'false';
      const fallbackYearRaw = formData.get('fallbackYear');
      const fallbackYear =
        typeof fallbackYearRaw === 'string' && /^\d{4}$/.test(fallbackYearRaw)
          ? parseInt(fallbackYearRaw, 10)
          : undefined;

      const buffer = Buffer.from(await file.arrayBuffer());
      const parsed = parseSlowMovingWorkbook(buffer, { deduplicate, fallbackYear });
      deduplicated = parsed.deduplicated;
      parsedRows = parsed.rows;
      totalDataRows = parsed.totalDataRows;
      slowRowsRaw = parsed.slowRowsRaw;
      nonSlowSkipped = parsed.nonSlowSkipped;
      duplicateSkipped = parsed.duplicateSkipped;
      parsedWarnings = parsed.warnings;
      precomputedFullMonths = parsed.months;
    } else {
      const payload = await readCompressedJsonBody<ClientParsedSlowMovingPayload>(req);
      if (typeof payload.fileName === 'string' && payload.fileName.trim()) {
        fileName = payload.fileName.trim();
      }
      previewOnly = payload.previewOnly === true;
      deduplicated = payload.deduplicate !== false;
      parsedRows = Array.isArray(payload.rows) ? sanitizeClientSlowMovingRows(payload.rows) : [];
      totalDataRows = Math.max(parsedRows.length, Math.floor(Number(payload.totalDataRows) || 0));
      slowRowsRaw = Math.max(parsedRows.length, Math.floor(Number(payload.slowRowsRaw) || 0));
      nonSlowSkipped = Math.max(0, Math.floor(Number(payload.nonSlowSkipped) || 0));
      duplicateSkipped = Math.max(0, Math.floor(Number(payload.duplicateSkipped) || 0));
      parsedWarnings = Array.isArray(payload.warnings)
        ? payload.warnings.filter((w): w is string => typeof w === 'string').slice(0, 25)
        : [];
    }

    if (parsedRows.length === 0) {
      throw new ApiError(
        400,
        parsedWarnings[0] ||
          'Tidak ditemukan data PASM = SLOW yang valid di dalam file Excel.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsedRows, 'Slow Moving');
    const scopedRows = scopedResult.rows;
    const months =
      precomputedFullMonths && scopedRows.length === parsedRows.length
        ? precomputedFullMonths
        : summarizeSlowMovingRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsedWarnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
        totalDataRows,
        slowRowsRaw,
        nonSlowSkipped,
        duplicateSkipped,
        uniqueRows: scopedRows.length,
        deduplicated,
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

      for (let i = 0; i < scopedRows.length; i += KPI_INSERT_CHUNK_SIZE) {
        const chunk = scopedRows.slice(i, i + KPI_INSERT_CHUNK_SIZE);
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
            sourceFileName: fileName,
            uploadedBy: ctx.username,
          })),
        });
      }

      const yearsAffected = Array.from(new Set(distinctPeriods.map((p) => p.year)));
      await tx.kpiUploadLog.create({
        data: {
          fileName,
          uploadFormat: 'raw_slow_moving',
          periode: yearsAffected.length === 1 ? yearsAffected[0] : null,
          recordsAffected: months.length,
          entriesAffected: scopedRows.length,
          uploadedBy: ctx.username,
          summaryNote: `Slow Moving (${months.map((m) => m.label).join(', ')}) · ${scopedRows.length} batch unik (duplikat dibuang: ${duplicateSkipped}, non-SLOW: ${nonSlowSkipped})`.slice(0, 500),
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
    }, KPI_TX_OPTIONS);

    return NextResponse.json({
      ok: true,
      fileName,
      uniqueRows: scopedRows.length,
      duplicateSkipped,
      nonSlowSkipped,
      months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
