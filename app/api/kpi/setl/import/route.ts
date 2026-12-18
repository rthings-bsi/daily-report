import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { gudangFromSloc } from '@/lib/gudang';
import { parseSetlWorkbook, summarizeSetlRows, type SetlParsedRow } from '@/lib/kpi-setl';
import { syncSetlToAssessmentTx } from '@/lib/kpi-setl-server';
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

interface ClientParsedSetlPayload {
  fileName?: unknown;
  previewOnly?: unknown;
  replaceMode?: unknown;
  rows?: unknown;
  warnings?: unknown;
}

function sanitizeClientSetlRows(rawRows: unknown[]): SetlParsedRow[] {
  const clean: SetlParsedRow[] = [];
  for (const item of rawRows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const postDate = typeof r.postDate === 'string' ? r.postDate.trim() : '';
    const year = Number(r.year);
    const month = Number(r.month);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(postDate) ||
      !Number.isInteger(year) ||
      year < 2020 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      continue;
    }

    const sloc = (typeof r.sloc === 'string' ? r.sloc : '').trim().toUpperCase();
    const setlUser = (typeof r.setlUser === 'string' ? r.setlUser : '').trim();
    clean.push({
      year,
      month,
      postDate,
      workCentre: (typeof r.workCentre === 'string' ? r.workCentre : '').trim().toUpperCase(),
      mvt: (typeof r.mvt === 'string' ? r.mvt : '').trim(),
      sloc,
      gudangId: gudangFromSloc(sloc),
      orderNo: (typeof r.orderNo === 'string' ? r.orderNo : '').trim(),
      setlUser,
      isValid: setlUser !== '',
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

    let fileName = 'SETL_Timeliness.xlsx';
    let previewOnly = false;
    let replaceMode: 'by_date' | 'by_month' = 'by_date';
    let parsedRows: SetlParsedRow[] = [];
    let parsedWarnings: string[] = [];
    let precomputedFullSummary: ReturnType<typeof parseSetlWorkbook> | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/CSV SETL wajib dilampirkan');
      }

      fileName = file.name;
      previewOnly = formData.get('previewOnly') === 'true';
      replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

      const buffer = Buffer.from(await file.arrayBuffer());
      const parsed = parseSetlWorkbook(buffer);
      precomputedFullSummary = parsed;
      parsedRows = parsed.rows;
      parsedWarnings = parsed.warnings;
    } else {
      const payload = await readCompressedJsonBody<ClientParsedSetlPayload>(req);
      if (typeof payload.fileName === 'string' && payload.fileName.trim()) {
        fileName = payload.fileName.trim();
      }
      previewOnly = payload.previewOnly === true;
      replaceMode = payload.replaceMode === 'by_month' ? 'by_month' : 'by_date';
      parsedWarnings = Array.isArray(payload.warnings)
        ? payload.warnings.filter((w): w is string => typeof w === 'string').slice(0, 25)
        : [];
      parsedRows = Array.isArray(payload.rows) ? sanitizeClientSetlRows(payload.rows) : [];
    }

    if (parsedRows.length === 0) {
      throw new ApiError(
        400,
        parsedWarnings[0] ||
          'Tidak ditemukan data transaksi SETL (Post.Date & SETL) yang valid di file Excel.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsedRows, 'SETL');
    const scopedRows = scopedResult.rows;
    const summary =
      precomputedFullSummary && scopedRows.length === parsedRows.length
        ? precomputedFullSummary
        : summarizeSetlRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsedWarnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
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

        for (let i = 0; i < scopedRows.length; i += KPI_INSERT_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + KPI_INSERT_CHUNK_SIZE);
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
              sourceFileName: fileName,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName,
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
      KPI_TX_OPTIONS
    );

    return NextResponse.json({
      ok: true,
      fileName,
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
