import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  buildTxAccSummaryFromPayloads,
  normalizeMvtCode,
  parseTransactionAccuracyWorkbook,
  TX_ACC_INCLUDED_MVTS,
  TX_ACC_INCLUDED_MVTS_LIST,
  TX_ACC_MAX_FAILED_ROWS_PER_MONTH,
  type TxAccDateBucket,
  type TxAccFailedRow,
  type TxAccMonthPayload,
} from '@/lib/kpi-transaction-accuracy';
import {
  saveTxAccMonthsTx,
  syncTransactionAccuracyToAssessmentTx,
} from '@/lib/kpi-transaction-accuracy-server';
import {
  invalidateKpiCaches,
  KPI_TX_OPTIONS,
  resolveKpiAccessScope,
  syncModuleAssessmentsAfterImportTx,
} from '@/lib/kpi-server';
import { readCompressedJsonBody } from '@/lib/upload-decompress-server';

export const dynamic = 'force-dynamic';

interface ClientTxAccBody {
  fileName?: unknown;
  previewOnly?: unknown;
  replaceMode?: unknown;
  monthsPayload?: unknown;
  warnings?: unknown;
  ignoredOtherMvtRows?: unknown;
}

function sanitizeClientMonthsPayload(
  rawMonths: unknown[],
  allowedGudangs: number[] | null
): { months: TxAccMonthPayload[]; skippedOtherGudang: number } {
  const allowedSet = allowedGudangs ? new Set(allowedGudangs) : null;
  let skippedOtherGudang = 0;
  const clean: TxAccMonthPayload[] = [];

  for (const item of rawMonths) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const year = Number(m.year);
    const month = Number(m.month);
    if (!Number.isInteger(year) || year < 2020 || !Number.isInteger(month) || month < 1 || month > 12) {
      continue;
    }
    const rawDates = m.dates && typeof m.dates === 'object' ? (m.dates as Record<string, unknown>) : {};
    const dates: Record<string, Record<string, TxAccDateBucket>> = {};
    for (const [dateStr, rawByG] of Object.entries(rawDates)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !rawByG || typeof rawByG !== 'object') continue;
      const byG: Record<string, TxAccDateBucket> = {};
      for (const [gKeyStr, rawB] of Object.entries(rawByG as Record<string, unknown>)) {
        const gNum = parseInt(gKeyStr, 10) || 0;
        const bRec = rawB as Partial<TxAccDateBucket>;
        const total = Math.max(0, Math.floor(Number(bRec?.total) || 0));
        const failed = Math.min(total, Math.max(0, Math.floor(Number(bRec?.failed) || 0)));
        if (allowedSet && !(gNum > 0 && allowedSet.has(gNum))) {
          skippedOtherGudang += total;
          continue;
        }
        if (total > 0) {
          byG[String(gNum)] = { total, failed };
        }
      }
      if (Object.keys(byG).length > 0) dates[dateStr] = byG;
    }
    if (Object.keys(dates).length === 0) continue;

    const rawFailed = Array.isArray(m.failedRows) ? m.failedRows : [];
    const failedRows: TxAccFailedRow[] = [];
    for (const rf of rawFailed) {
      if (failedRows.length >= TX_ACC_MAX_FAILED_ROWS_PER_MONTH) break;
      if (!rf || typeof rf !== 'object') continue;
      const f = rf as Record<string, unknown>;
      const gId = f.gudangId === null || f.gudangId === undefined ? null : Number(f.gudangId);
      const validGid = gId !== null && Number.isInteger(gId) && gId >= 1 && gId <= 14 ? gId : null;
      if (allowedSet && !(validGid !== null && allowedSet.has(validGid))) continue;
      const mvt = normalizeMvtCode(f.mvt);
      if (!TX_ACC_INCLUDED_MVTS.has(mvt)) continue;
      failedRows.push({
        postDate: typeof f.postDate === 'string' ? f.postDate.trim() : '',
        entryTime: typeof f.entryTime === 'string' ? f.entryTime.trim() : '',
        sloc: typeof f.sloc === 'string' ? f.sloc.trim().toUpperCase() : '',
        gudangId: validGid,
        mvt,
        unloadingPoint: typeof f.unloadingPoint === 'string' ? f.unloadingPoint.trim() : '',
        matDoc: typeof f.matDoc === 'string' ? f.matDoc.trim() : '',
        matDocItem: typeof f.matDocItem === 'string' ? f.matDocItem.trim() : '',
        orderNo: typeof f.orderNo === 'string' ? f.orderNo.trim() : '',
        workCentre: typeof f.workCentre === 'string' ? f.workCentre.trim() : '',
        material: typeof f.material === 'string' ? f.material.trim() : '',
        batch: typeof f.batch === 'string' ? f.batch.trim() : '',
        qty: Number.isFinite(Number(f.qty)) ? Number(f.qty) : 0,
        userName: typeof f.userName === 'string' ? f.userName.trim().toUpperCase() : '',
      });
    }

    clean.push({
      year,
      month,
      dates,
      failedRows,
      failedRowsTruncated: Boolean(m.failedRowsTruncated),
    });
  }

  return { months: clean, skippedOtherGudang };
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
    const contentType = req.headers.get('content-type') || '';

    let fileName = 'mb51-transaction-accuracy.xlsx';
    let previewOnly = false;
    let replaceMode: 'by_date' | 'by_month' = 'by_date';
    let parsedSummary;

    if (
      contentType.includes('application/json') ||
      contentType.includes('application/octet-stream') ||
      req.headers.get('content-encoding') === 'gzip'
    ) {
      const body = (await readCompressedJsonBody(req)) as ClientTxAccBody;
      fileName = typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim() : fileName;
      previewOnly = body.previewOnly === true;
      replaceMode = body.replaceMode === 'by_month' ? 'by_month' : 'by_date';
      if (!Array.isArray(body.monthsPayload) || body.monthsPayload.length === 0) {
        throw new ApiError(400, 'Payload data Transaction Accuracy kosong.');
      }
      const warnings = Array.isArray(body.warnings)
        ? body.warnings.filter((w): w is string => typeof w === 'string')
        : [];
      const sanitized = sanitizeClientMonthsPayload(
        body.monthsPayload,
        scope.isGlobal ? null : scope.allowedGudangs
      );
      if (sanitized.months.length === 0) {
        throw new ApiError(400, 'Tidak ada transaksi MB51 valid sesuai cakupan gudang Anda.');
      }
      if (sanitized.skippedOtherGudang > 0) {
        warnings.push(
          `${sanitized.skippedOtherGudang.toLocaleString('id-ID')} baris di luar cakupan gudang Anda otomatis dilewati.`
        );
      }
      parsedSummary = buildTxAccSummaryFromPayloads(
        sanitized.months,
        warnings,
        Number(body.ignoredOtherMvtRows) || 0
      );
    } else {
      const fd = await req.formData();
      const file = fd.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/CSV MB51 wajib diunggah.');
      }
      fileName = file.name || fileName;
      previewOnly = fd.get('previewOnly') === 'true';
      replaceMode = fd.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';
      const ab = await file.arrayBuffer();
      const rawParsed = parseTransactionAccuracyWorkbook(ab);
      if (scope.isGlobal) {
        parsedSummary = rawParsed;
      } else {
        const sanitized = sanitizeClientMonthsPayload(rawParsed.monthsPayload, scope.allowedGudangs);
        if (sanitized.months.length === 0) {
          throw new ApiError(400, 'Tidak ada transaksi MB51 valid sesuai cakupan gudang Anda.');
        }
        const warnings = [...rawParsed.warnings];
        if (sanitized.skippedOtherGudang > 0) {
          warnings.push(
            `${sanitized.skippedOtherGudang.toLocaleString('id-ID')} baris di luar cakupan gudang Anda otomatis dilewati.`
          );
        }
        parsedSummary = buildTxAccSummaryFromPayloads(
          sanitized.months,
          warnings,
          rawParsed.ignoredOtherMvtRows
        );
      }
    }

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
        totalRows: parsedSummary.totalRows,
        accurateCount: parsedSummary.accurateCount,
        failedCount: parsedSummary.failedCount,
        ignoredOtherMvtRows: parsedSummary.ignoredOtherMvtRows,
        datesCovered: parsedSummary.datesCovered,
        months: parsedSummary.months,
        sampleFailedRows: parsedSummary.sampleFailedRows,
        warnings: parsedSummary.warnings,
      });
    }

    const saved = await prisma.$transaction(async (tx) => {
      const saveRes = await saveTxAccMonthsTx(tx, {
        owner: ctx.username,
        incomingMonths: parsedSummary.monthsPayload,
        replaceMode,
        allowedGudangs: scope.isGlobal ? null : scope.allowedGudangs,
        sourceFileName: fileName,
      });

      const affectedRows: { year: number; gudangId: number | null }[] = [];
      for (const mp of parsedSummary.monthsPayload) {
        const gSet = new Set<number>();
        for (const byG of Object.values(mp.dates)) {
          for (const gKey of Object.keys(byG)) {
            const gNum = parseInt(gKey, 10) || 0;
            if (gNum > 0) gSet.add(gNum);
          }
        }
        for (const gId of gSet) affectedRows.push({ year: mp.year, gudangId: gId });
      }

      const syncedNames = await syncModuleAssessmentsAfterImportTx(tx, {
        rows: affectedRows,
        moduleKey: 'transaction_accuracy',
        notePrefix: 'Auto dari Transaction Accuracy',
        ownerUsername: ctx.username,
        allowedGudangs: scope.isGlobal ? null : scope.allowedGudangs,
        syncFn: syncTransactionAccuracyToAssessmentTx,
      });

      await tx.kpiUploadLog.create({
        data: {
          fileName,
          uploadFormat: 'raw_transaction_accuracy',
          periode: parsedSummary.monthsPayload[0]?.year ?? new Date().getFullYear(),
          recordsAffected: saveRes.totalRows,
          entriesAffected: syncedNames.length,
          uploadedBy: ctx.username,
          summaryNote: `MB51 Transaction Accuracy (Mvt ${TX_ACC_INCLUDED_MVTS_LIST.join('/')} · ${saveRes.totalRows} baris, ${saveRes.failedRows} tanpa Unloading Point · mode ${replaceMode === 'by_month' ? 'bulan' : 'tanggal'})`,
        },
      });

      await invalidateKpiCaches(tx);
      return { ...saveRes, syncedNames };
    }, KPI_TX_OPTIONS);

    return NextResponse.json({
      ok: true,
      fileName,
      totalRows: saved.totalRows,
      failedRows: saved.failedRows,
      datesReplaced: saved.datesReplaced,
      syncedAssessments: saved.syncedNames,
      months: parsedSummary.months,
      warnings: parsedSummary.warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
