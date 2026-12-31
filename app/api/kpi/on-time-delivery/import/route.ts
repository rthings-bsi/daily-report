import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  buildOtdSummaryFromPayloads,
  parseOnTimeDeliveryWorkbook,
  parseOtdCount,
  type OtdMonthPayload,
} from '@/lib/kpi-on-time-delivery';
import {
  saveOtdMonthsTx,
  syncOnTimeDeliveryToAssessmentTx,
} from '@/lib/kpi-on-time-delivery-server';
import {
  invalidateKpiCaches,
  KPI_TX_OPTIONS,
  resolveKpiAccessScope,
  syncModuleAssessmentsAfterImportTx,
} from '@/lib/kpi-server';
import { readCompressedJsonBody } from '@/lib/upload-decompress-server';

export const dynamic = 'force-dynamic';

interface ClientOtdBody {
  fileName?: unknown;
  year?: unknown;
  previewOnly?: unknown;
  months?: unknown;
  hasGate131Columns?: unknown;
  warnings?: unknown;
}

function sanitizeClientOtdMonths(rawMonths: unknown[], fallbackYear: number): OtdMonthPayload[] {
  const map = new Map<number, OtdMonthPayload>();
  for (const item of rawMonths) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const month = Number(m.month);
    if (!Number.isInteger(month) || month < 1 || month > 12) continue;
    const yearRaw = Number(m.year);
    const year = Number.isInteger(yearRaw) && yearRaw >= 2020 ? yearRaw : fallbackYear;

    const ontime = parseOtdCount(m.ontime);
    const delay = parseOtdCount(m.delay);
    const judgeKosong = parseOtdCount(m.judgeKosong);
    const rawTotal = parseOtdCount(m.totalShipment);
    const totalShipment = rawTotal > 0 ? rawTotal : ontime + delay + judgeKosong;
    if (totalShipment <= 0 && ontime <= 0 && delay <= 0) continue;

    const gOntime = parseOtdCount(m.gate131Ontime);
    const gDelay = parseOtdCount(m.gate131Delay);
    const gTotalRaw = parseOtdCount(m.gate131Total);
    const gate131Total = gTotalRaw > 0 ? gTotalRaw : gOntime + gDelay;
    const gate131JudgeKosong =
      m.gate131JudgeKosong !== undefined
        ? parseOtdCount(m.gate131JudgeKosong)
        : Math.max(0, gate131Total - gOntime - gDelay);

    map.set(month, {
      year,
      month,
      totalShipment,
      ontime,
      delay,
      judgeKosong,
      gate131Total,
      gate131Ontime: gOntime,
      gate131Delay: gDelay,
      gate131JudgeKosong,
    });
  }
  return Array.from(map.values()).sort((a, b) => a.month - b.month);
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

    let fileName = 'on-time-delivery.xlsx';
    let targetYear = new Date().getFullYear();
    let previewOnly = false;
    let parsedSummary;

    if (
      contentType.includes('application/json') ||
      contentType.includes('application/octet-stream') ||
      req.headers.get('content-encoding') === 'gzip'
    ) {
      const body = (await readCompressedJsonBody(req)) as ClientOtdBody;
      fileName =
        typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim() : fileName;
      const yr = Number(body.year);
      if (Number.isInteger(yr) && yr >= 2020 && yr <= 2100) targetYear = yr;
      previewOnly = body.previewOnly === true;
      if (!Array.isArray(body.months) || body.months.length === 0) {
        throw new ApiError(400, 'Payload data On Time Delivery kosong.');
      }
      const cleanMonths = sanitizeClientOtdMonths(body.months, targetYear);
      if (cleanMonths.length === 0) {
        throw new ApiError(400, 'Tidak ada baris bulan valid dalam data On Time Delivery.');
      }
      const warnings = Array.isArray(body.warnings)
        ? body.warnings.filter((w): w is string => typeof w === 'string')
        : [];
      parsedSummary = buildOtdSummaryFromPayloads(
        targetYear,
        cleanMonths,
        Boolean(body.hasGate131Columns) || cleanMonths.some((m) => m.gate131Total > 0),
        warnings
      );
    } else {
      const fd = await req.formData();
      const file = fd.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/CSV On Time Delivery wajib diunggah.');
      }
      fileName = file.name || fileName;
      const yr = parseInt(String(fd.get('year') || ''), 10);
      if (Number.isInteger(yr) && yr >= 2020 && yr <= 2100) targetYear = yr;
      previewOnly = fd.get('previewOnly') === 'true';
      const ab = await file.arrayBuffer();
      parsedSummary = parseOnTimeDeliveryWorkbook(ab, targetYear);
      targetYear = parsedSummary.year;
    }

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
        ...parsedSummary,
      });
    }

    const saved = await prisma.$transaction(async (tx) => {
      const saveRes = await saveOtdMonthsTx(tx, {
        owner: ctx.username,
        year: targetYear,
        incomingMonths: parsedSummary.months,
        sourceFileName: fileName,
      });

      const syncedNames = await syncModuleAssessmentsAfterImportTx(tx, {
        rows: [{ year: targetYear, gudangId: 0 }],
        moduleKey: 'on_time_delivery',
        notePrefix: 'Auto dari On Time Delivery',
        ownerUsername: ctx.username,
        allowedGudangs: scope.isGlobal ? null : scope.allowedGudangs,
        syncFn: syncOnTimeDeliveryToAssessmentTx,
      });

      await tx.kpiUploadLog.create({
        data: {
          fileName,
          uploadFormat: 'raw_on_time_delivery',
          periode: targetYear,
          recordsAffected: saveRes.monthsSaved,
          entriesAffected: syncedNames.length,
          uploadedBy: ctx.username,
          summaryNote: `On Time Delivery ${targetYear} (${saveRes.monthsSaved} bulan, ${saveRes.totalShipment.toLocaleString('id-ID')} shipment · Judge Kosong dihitung ONTIME)`,
        },
      });

      await invalidateKpiCaches(tx);
      return { ...saveRes, syncedNames };
    }, KPI_TX_OPTIONS);

    return NextResponse.json({
      ok: true,
      fileName,
      year: targetYear,
      monthsSaved: saved.monthsSaved,
      totalShipment: saved.totalShipment,
      syncedAssessments: saved.syncedNames,
      warnings: parsedSummary.warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
