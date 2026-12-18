import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { gudangFromSloc } from '@/lib/gudang';
import {
  normalizeMaterialQualityStatus,
  parseMaterialQualityWorkbook,
  summarizeMaterialQualityRows,
  type MaterialQualityParsedRow,
} from '@/lib/kpi-material-quality';
import { syncMaterialQualityToAssessmentTx } from '@/lib/kpi-material-quality-server';
import {
  deleteKpiRecordsScopedTx,
  KPI_INSERT_CHUNK_SIZE,
  KPI_TX_OPTIONS,
  resolveKpiAccessScope,
  scopeUploadedModuleRows,
  syncModuleAssessmentsAfterImportTx,
} from '@/lib/kpi-server';
import { readCompressedJsonBody } from '@/lib/upload-decompress-server';
import { parseWarehouseArea } from '@/lib/warehouse-areas';

export const dynamic = 'force-dynamic';

interface ClientParsedMaterialQualityPayload {
  fileName?: unknown;
  previewOnly?: unknown;
  replaceMode?: unknown;
  rows?: unknown;
  warnings?: unknown;
}

function sanitizeClientMaterialQualityRows(rawRows: unknown[]): MaterialQualityParsedRow[] {
  const clean: MaterialQualityParsedRow[] = [];
  for (const item of rawRows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const occDate = typeof r.occDate === 'string' ? r.occDate.trim() : '';
    const year = Number(r.year);
    const month = Number(r.month);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(occDate) ||
      !Number.isInteger(year) ||
      year < 2020 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      continue;
    }

    const area = (typeof r.area === 'string' ? r.area : '').replace(/\s+/g, ' ').trim();
    const parsedArea = area ? parseWarehouseArea(area) : null;
    const gudangId = parsedArea?.gudangId ?? (area ? gudangFromSloc(area) : null) ?? null;
    const statusInfo = normalizeMaterialQualityStatus(
      typeof r.statusClosing === 'string' ? r.statusClosing : ''
    );

    clean.push({
      year,
      month,
      occDate,
      ncrSeqNo: typeof r.ncrSeqNo === 'string' ? r.ncrSeqNo.trim() : '',
      ncrNo: typeof r.ncrNo === 'string' ? r.ncrNo.trim() : '',
      customer: typeof r.customer === 'string' ? r.customer.trim() : '',
      materialCode: typeof r.materialCode === 'string' ? r.materialCode.trim() : '',
      area,
      gudangId,
      pic: (typeof r.pic === 'string' ? r.pic : '').trim().toUpperCase(),
      createdByName: (typeof r.createdByName === 'string' ? r.createdByName : '').trim().toUpperCase(),
      defectNote: typeof r.defectNote === 'string' ? r.defectNote.trim() : '',
      defectOrigin: (typeof r.defectOrigin === 'string' ? r.defectOrigin : '').trim().toUpperCase(),
      statusClosing: statusInfo.statusClosing,
      isClosed: statusInfo.isClosed,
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

    let fileName = 'Material_Quality_NCR.xlsx';
    let previewOnly = false;
    let replaceMode: 'by_date' | 'by_month' = 'by_month';
    let parsedRows: MaterialQualityParsedRow[] = [];
    let parsedWarnings: string[] = [];
    let precomputedFullSummary: ReturnType<typeof parseMaterialQualityWorkbook> | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/TSV NCR Material Quality wajib dilampirkan');
      }

      fileName = file.name;
      previewOnly = formData.get('previewOnly') === 'true';
      replaceMode = formData.get('replaceMode') === 'by_date' ? 'by_date' : 'by_month';

      const buffer = Buffer.from(await file.arrayBuffer());
      const parsed = parseMaterialQualityWorkbook(buffer);
      precomputedFullSummary = parsed;
      parsedRows = parsed.rows;
      parsedWarnings = parsed.warnings;
    } else {
      const payload = await readCompressedJsonBody<ClientParsedMaterialQualityPayload>(req);
      if (typeof payload.fileName === 'string' && payload.fileName.trim()) {
        fileName = payload.fileName.trim();
      }
      previewOnly = payload.previewOnly === true;
      replaceMode = payload.replaceMode === 'by_date' ? 'by_date' : 'by_month';
      parsedWarnings = Array.isArray(payload.warnings)
        ? payload.warnings.filter((w): w is string => typeof w === 'string').slice(0, 25)
        : [];
      parsedRows = Array.isArray(payload.rows)
        ? sanitizeClientMaterialQualityRows(payload.rows)
        : [];
    }

    if (parsedRows.length === 0) {
      throw new ApiError(
        400,
        parsedWarnings[0] ||
          'Tidak ditemukan baris data NCR (Occ. Date / NCR / Status Closing) yang valid pada file atau paste Anda.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsedRows, 'Material Quality');
    const scopedRows = scopedResult.rows;
    const summary =
      precomputedFullSummary && scopedRows.length === parsedRows.length
        ? precomputedFullSummary
        : summarizeMaterialQualityRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsedWarnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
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

        for (let i = 0; i < scopedRows.length; i += KPI_INSERT_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + KPI_INSERT_CHUNK_SIZE);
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
              sourceFileName: fileName,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName,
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
      KPI_TX_OPTIONS
    );

    return NextResponse.json({
      ok: true,
      fileName,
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
