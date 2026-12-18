import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { getUserGudang, gudangFromSloc } from '@/lib/gudang';
import { roundTo } from '@/lib/kpi';
import {
  evaluatePickStageRow,
  normalizePickingSlocs,
  parsePickStageWorkbook,
  summarizePickStageRows,
  type PickStageParsedRow,
} from '@/lib/kpi-pick-stage';
import { getPickingSlocs, syncPickStageToAssessmentTx } from '@/lib/kpi-pick-stage-server';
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

interface ClientParsedPickStagePayload {
  fileName?: unknown;
  previewOnly?: unknown;
  replaceMode?: unknown;
  rows?: unknown;
  warnings?: unknown;
}

function sanitizeClientPickStageRows(
  rawRows: unknown[],
  pickingSlocsRaw: string[]
): PickStageParsedRow[] {
  const pickingSet = new Set(normalizePickingSlocs(pickingSlocsRaw));
  const clean: PickStageParsedRow[] = [];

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

    const labelIdRaw = typeof r.labelId === 'string' ? r.labelId : '';
    const slocRaw = typeof r.sloc === 'string' ? r.sloc : '';
    const pickingBy = (typeof r.pickingBy === 'string' ? r.pickingBy : '').trim().toUpperCase();
    const evalRes = evaluatePickStageRow(labelIdRaw, slocRaw, pickingSet);
    const lenNum = Number(r.lengthVal);
    const qtyNum = Number(r.pickingQty);

    clean.push({
      year,
      month,
      postDate,
      plant: typeof r.plant === 'string' ? r.plant.trim() : '',
      sloc: evalRes.sloc,
      gudangId: gudangFromSloc(evalRes.sloc) ?? getUserGudang(pickingBy),
      labelId: evalRes.labelId,
      labelType: (typeof r.labelType === 'string' ? r.labelType : '').trim().toUpperCase(),
      pickingBy,
      pickingDate: typeof r.pickingDate === 'string' ? r.pickingDate.trim() : '',
      deliveryNo: typeof r.deliveryNo === 'string' ? r.deliveryNo.trim() : '',
      customer: typeof r.customer === 'string' ? r.customer.trim() : '',
      material: typeof r.material === 'string' ? r.material.trim() : '',
      lengthVal: roundTo(Math.abs(Number.isFinite(lenNum) ? lenNum : 0), 2),
      pickingQty: roundTo(Math.abs(Number.isFinite(qtyNum) ? qtyNum : 0), 2),
      platNo: typeof r.platNo === 'string' ? r.platNo.trim() : '',
      shipmentNo: typeof r.shipmentNo === 'string' ? r.shipmentNo.trim() : '',
      hasLabelId: evalRes.hasLabelId,
      isSlocValid: evalRes.isSlocValid,
      isAccurate: evalRes.isAccurate,
      failReason: evalRes.failReason,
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
    const pickingSlocs = await getPickingSlocs();
    const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

    let fileName = 'Pick_Stage.xlsx';
    let previewOnly = false;
    let replaceMode: 'by_date' | 'by_month' = 'by_date';
    let parsedRows: PickStageParsedRow[] = [];
    let parsedWarnings: string[] = [];
    let resolvedPickingSlocs = normalizePickingSlocs(pickingSlocs);
    let precomputedFullSummary: ReturnType<typeof parsePickStageWorkbook> | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/TSV Picking wajib dilampirkan');
      }

      fileName = file.name;
      previewOnly = formData.get('previewOnly') === 'true';
      replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

      const buffer = Buffer.from(await file.arrayBuffer());
      const parsed = parsePickStageWorkbook(buffer, pickingSlocs);
      precomputedFullSummary = parsed;
      parsedRows = parsed.rows;
      parsedWarnings = parsed.warnings;
      resolvedPickingSlocs = parsed.pickingSlocs;
    } else {
      const payload = await readCompressedJsonBody<ClientParsedPickStagePayload>(req);
      if (typeof payload.fileName === 'string' && payload.fileName.trim()) {
        fileName = payload.fileName.trim();
      }
      previewOnly = payload.previewOnly === true;
      replaceMode = payload.replaceMode === 'by_month' ? 'by_month' : 'by_date';
      parsedWarnings = Array.isArray(payload.warnings)
        ? payload.warnings.filter((w): w is string => typeof w === 'string').slice(0, 25)
        : [];
      parsedRows = Array.isArray(payload.rows)
        ? sanitizeClientPickStageRows(payload.rows, pickingSlocs)
        : [];
    }

    if (parsedRows.length === 0) {
      throw new ApiError(
        400,
        parsedWarnings[0] ||
          'Tidak ditemukan baris data Picking (Actual GI date / Delivery) yang valid pada file atau paste Anda.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsedRows, 'Pick & Stage');
    const scopedRows = scopedResult.rows;
    const summary =
      precomputedFullSummary && scopedRows.length === parsedRows.length
        ? precomputedFullSummary
        : summarizePickStageRows(scopedRows, resolvedPickingSlocs);
    const warnings = [...scopedResult.warnings, ...parsedWarnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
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

        for (let i = 0; i < scopedRows.length; i += KPI_INSERT_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + KPI_INSERT_CHUNK_SIZE);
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
              sourceFileName: fileName,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName,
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
      KPI_TX_OPTIONS
    );

    return NextResponse.json({
      ok: true,
      fileName,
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
