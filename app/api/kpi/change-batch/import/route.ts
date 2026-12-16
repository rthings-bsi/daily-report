import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { gudangFromSloc } from '@/lib/gudang';
import { roundTo } from '@/lib/kpi';
import {
  classifyBatchChange,
  parseChangeBatchWorkbook,
  summarizeChangeBatchRows,
  type ChangeBatchParsedRow,
} from '@/lib/kpi-change-batch';
import { syncChangeBatchToAssessmentTx } from '@/lib/kpi-change-batch-server';
import {
  deleteKpiRecordsScopedTx,
  resolveKpiAccessScope,
  scopeUploadedModuleRows,
  syncModuleAssessmentsAfterImportTx,
} from '@/lib/kpi-server';
import { readCompressedJsonBody } from '@/lib/upload-decompress-server';

export const dynamic = 'force-dynamic';

const SQLITE_CHUNK_SIZE = 75;

interface ClientParsedChangeBatchPayload {
  fileName?: unknown;
  previewOnly?: unknown;
  replaceMode?: unknown;
  rows?: unknown;
  ignoredOtherMvtRows?: unknown;
  warnings?: unknown;
}

function sanitizeClientChangeBatchRows(rawRows: unknown[]): ChangeBatchParsedRow[] {
  const clean: ChangeBatchParsedRow[] = [];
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

    const fromRaw = typeof r.fromBatch === 'string' ? r.fromBatch : '';
    const toRaw = typeof r.toBatch === 'string' ? r.toBatch : '';
    const sloc = (typeof r.sloc === 'string' ? r.sloc : '').trim().toUpperCase();
    const cls = classifyBatchChange(fromRaw, toRaw);
    const qtyPcsNum = Number(r.qtyPcs);
    const qtyKgNum = Number(r.qtyKg);

    clean.push({
      year,
      month,
      postDate,
      matDoc: typeof r.matDoc === 'string' ? r.matDoc.trim() : '',
      material: typeof r.material === 'string' ? r.material.trim() : '',
      sloc,
      gudangId: gudangFromSloc(sloc),
      unlPoint: typeof r.unlPoint === 'string' ? r.unlPoint.trim() : '',
      fromBatch: cls.fromBatch,
      toBatch: cls.toBatch,
      qtyPcs: roundTo(Math.abs(Number.isFinite(qtyPcsNum) ? qtyPcsNum : 0), 3),
      qtyKg: roundTo(Math.abs(Number.isFinite(qtyKgNum) ? qtyKgNum : 0), 3),
      changeType: cls.changeType,
      isChangeBatch: cls.isChangeBatch,
      reasonText: typeof r.reasonText === 'string' ? r.reasonText.trim() : '',
      userName: typeof r.userName === 'string' ? r.userName.trim() : '',
      enteredAt: typeof r.enteredAt === 'string' ? r.enteredAt.trim() : '',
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

    let fileName = 'MB51_Change_Batch.xlsx';
    let previewOnly = false;
    let replaceMode: 'by_date' | 'by_month' = 'by_date';
    let parsedRows: ChangeBatchParsedRow[] = [];
    let ignoredOtherMvtRows = 0;
    let parsedWarnings: string[] = [];
    let precomputedFullSummary: ReturnType<typeof parseChangeBatchWorkbook> | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/CSV MB51 (MvT 309) wajib dilampirkan');
      }

      fileName = file.name;
      previewOnly = formData.get('previewOnly') === 'true';
      replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

      const buffer = Buffer.from(await file.arrayBuffer());
      const parsed = parseChangeBatchWorkbook(buffer);
      precomputedFullSummary = parsed;
      parsedRows = parsed.rows;
      ignoredOtherMvtRows = parsed.ignoredOtherMvtRows;
      parsedWarnings = parsed.warnings;
    } else {
      const payload = await readCompressedJsonBody<ClientParsedChangeBatchPayload>(req);
      if (typeof payload.fileName === 'string' && payload.fileName.trim()) {
        fileName = payload.fileName.trim();
      }
      previewOnly = payload.previewOnly === true;
      replaceMode = payload.replaceMode === 'by_month' ? 'by_month' : 'by_date';
      ignoredOtherMvtRows = Math.max(0, Math.floor(Number(payload.ignoredOtherMvtRows) || 0));
      parsedWarnings = Array.isArray(payload.warnings)
        ? payload.warnings.filter((w): w is string => typeof w === 'string').slice(0, 25)
        : [];
      parsedRows = Array.isArray(payload.rows) ? sanitizeClientChangeBatchRows(payload.rows) : [];
    }

    if (parsedRows.length === 0) {
      const ignoredNote =
        ignoredOtherMvtRows > 0
          ? ` (${ignoredOtherMvtRows} baris non-309 seperti MvT 311 diabaikan).`
          : '';
      throw new ApiError(
        400,
        parsedWarnings[0] ||
          `Tidak ditemukan pasangan transaksi Change Batch (MvT 309) yang valid di file Excel${ignoredNote}`
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsedRows, 'Change Batch');
    const scopedRows = scopedResult.rows;
    const summary =
      precomputedFullSummary && scopedRows.length === parsedRows.length
        ? precomputedFullSummary
        : summarizeChangeBatchRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsedWarnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
        totalPairs: summary.totalPairs,
        changeBatchCount: summary.changeBatchCount,
        changeGradeCount: summary.changeGradeCount,
        sameCount: summary.sameCount,
        ignoredOtherMvtRows,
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
              sourceFileName: fileName,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName,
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
      fileName,
      totalPairs: summary.totalPairs,
      changeBatchCount: summary.changeBatchCount,
      changeGradeCount: summary.changeGradeCount,
      ignoredOtherMvtRows,
      months: summary.months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
