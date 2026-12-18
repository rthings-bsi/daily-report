import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { roundTo } from '@/lib/kpi';
import {
  buildMachineMasterMap,
  parseDowntimeSupplyWorkbook,
  resolveMachineMapping,
  summarizeDowntimeSupplyRows,
  type DowntimeSupplyParsedRow,
  type MachineMasterItem,
} from '@/lib/kpi-downtime-supply';
import {
  ensureDefaultMachineMaster,
  syncDowntimeSupplyToAssessmentTx,
} from '@/lib/kpi-downtime-supply-server';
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

interface ClientParsedDowntimePayload {
  fileName?: unknown;
  previewOnly?: unknown;
  replaceMode?: unknown;
  rows?: unknown;
  warnings?: unknown;
}

function sanitizeClientDowntimeRows(
  rawRows: unknown[],
  machines: MachineMasterItem[]
): { rows: DowntimeSupplyParsedRow[]; unmappedMachines: string[] } {
  const masterMap = buildMachineMasterMap(machines);
  const clean: DowntimeSupplyParsedRow[] = [];
  const unmappedSet = new Set<string>();

  for (const item of rawRows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const tanggal = typeof r.tanggal === 'string' ? r.tanggal.trim() : '';
    const year = Number(r.year);
    const month = Number(r.month);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(tanggal) ||
      !Number.isInteger(year) ||
      year < 2020 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      continue;
    }

    const excelArea = typeof r.excelArea === 'string' ? r.excelArea.trim() : '';
    const machineCode = (typeof r.machineCode === 'string' ? r.machineCode : '').trim().toUpperCase();
    const rawNum = Number(r.tungguBahan);
    const tungguBahan = roundTo(Math.max(0, Number.isFinite(rawNum) ? rawNum : 0), 2);
    const isOnTime = tungguBahan <= 0;
    const mapped = resolveMachineMapping(machineCode, excelArea, masterMap);
    if (machineCode && !mapped.fromMaster) {
      unmappedSet.add(machineCode);
    }

    clean.push({
      year,
      month,
      tanggal,
      customer: typeof r.customer === 'string' ? r.customer.trim() : '',
      materialCode: typeof r.materialCode === 'string' ? r.materialCode.trim() : '',
      excelArea,
      area: mapped.area,
      gudangId: mapped.gudangId,
      orderNo: typeof r.orderNo === 'string' ? r.orderNo.trim() : '',
      machineCode,
      tungguBahan,
      isOnTime,
    });
  }

  return { rows: clean, unmappedMachines: Array.from(unmappedSet).sort() };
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
    const machines = await ensureDefaultMachineMaster();
    const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

    let fileName = 'Downtime_Supply.xlsx';
    let previewOnly = false;
    let replaceMode: 'by_date' | 'by_month' = 'by_date';
    let parsedRows: DowntimeSupplyParsedRow[] = [];
    let unmappedMachines: string[] = [];
    let parsedWarnings: string[] = [];
    let precomputedFullSummary: ReturnType<typeof parseDowntimeSupplyWorkbook> | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        throw new ApiError(400, 'File Excel/CSV Downtime Supply wajib dilampirkan');
      }

      fileName = file.name;
      previewOnly = formData.get('previewOnly') === 'true';
      replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

      const buffer = Buffer.from(await file.arrayBuffer());
      const parsed = parseDowntimeSupplyWorkbook(buffer, machines);
      precomputedFullSummary = parsed;
      parsedRows = parsed.rows;
      unmappedMachines = parsed.unmappedMachines;
      parsedWarnings = parsed.warnings;
    } else {
      const payload = await readCompressedJsonBody<ClientParsedDowntimePayload>(req);
      if (typeof payload.fileName === 'string' && payload.fileName.trim()) {
        fileName = payload.fileName.trim();
      }
      previewOnly = payload.previewOnly === true;
      replaceMode = payload.replaceMode === 'by_month' ? 'by_month' : 'by_date';
      const sanitized = Array.isArray(payload.rows)
        ? sanitizeClientDowntimeRows(payload.rows, machines)
        : { rows: [], unmappedMachines: [] };
      parsedRows = sanitized.rows;
      unmappedMachines = sanitized.unmappedMachines;
      const clientWarnings = Array.isArray(payload.warnings)
        ? payload.warnings
            .filter((w): w is string => typeof w === 'string' && !w.startsWith('Kode Mesin belum terdaftar'))
            .slice(0, 20)
        : [];
      parsedWarnings =
        unmappedMachines.length > 0
          ? [
              ...clientWarnings,
              `Kode Mesin belum terdaftar di Master Mesin (fallback ke kolom Area Excel): ${unmappedMachines.join(', ')}`,
            ]
          : clientWarnings;
    }

    if (parsedRows.length === 0) {
      throw new ApiError(
        400,
        parsedWarnings[0] ||
          'Tidak ditemukan data Downtime Supply (Tanggal, Kode Mesin, Tunggu Bahan) yang valid di file Excel.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsedRows, 'Downtime Supply');
    const scopedRows = scopedResult.rows;
    const summary =
      precomputedFullSummary && scopedRows.length === parsedRows.length
        ? precomputedFullSummary
        : summarizeDowntimeSupplyRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsedWarnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName,
        totalRows: summary.totalRows,
        onTimeRows: summary.onTimeRows,
        downtimeRows: summary.downtimeRows,
        totalDowntimeMinutes: summary.totalDowntimeMinutes,
        datesCovered: summary.datesCovered,
        months: summary.months,
        unmappedMachines,
        warnings,
      });
    }

    if (!('kpiDowntimeSupplyRecord' in prisma) || !prisma.kpiDowntimeSupplyRecord) {
      throw new ApiError(
        503,
        'Prisma Client pada server dev masih versi lama sebelum tabel Downtime Supply ditambahkan. Silakan restart server Next.js (Ctrl+C lalu jalankan npm run dev).'
      );
    }

    let syncedAssessments: string[] = [];

    await prisma.$transaction(
      async (tx) => {
        await deleteKpiRecordsScopedTx({
          rows: scopedRows,
          mode: replaceMode,
          dateField: 'tanggal',
          getDate: (r) => r.tanggal,
          getYear: (r) => r.year,
          getMonth: (r) => r.month,
          getGudangId: (r) => r.gudangId,
          uploadedBy: ctx.username,
          deleteWhere: (where) => tx.kpiDowntimeSupplyRecord.deleteMany({ where }),
        });

        for (let i = 0; i < scopedRows.length; i += KPI_INSERT_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + KPI_INSERT_CHUNK_SIZE);
          await tx.kpiDowntimeSupplyRecord.createMany({
            data: chunk.map((r) => ({
              year: r.year,
              month: r.month,
              tanggal: r.tanggal,
              customer: r.customer,
              materialCode: r.materialCode,
              excelArea: r.excelArea,
              area: r.area,
              gudangId: r.gudangId,
              orderNo: r.orderNo,
              machineCode: r.machineCode,
              tungguBahan: r.tungguBahan,
              isOnTime: r.isOnTime,
              sourceFileName: fileName,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName,
            uploadFormat: 'raw_downtime_supply',
            periode: yearsAffected.length === 1 ? yearsAffected[0] : null,
            recordsAffected: summary.months.length,
            entriesAffected: summary.totalRows,
            uploadedBy: ctx.username,
            summaryNote: `Downtime Supply (${summary.months
              .map(
                (m) =>
                  `${m.label}: ${m.onTimeCount}/${m.totalCount} (${m.achPct}%, ${m.totalDowntimeMinutes} mnt)`
              )
              .join(', ')})`.slice(0, 500),
          },
        });

        syncedAssessments = await syncModuleAssessmentsAfterImportTx(tx, {
          rows: scopedRows,
          moduleKey: 'wip_supply',
          notePrefix: 'Auto dari Downtime Supply',
          allowedGudangs: scope.allowedGudangs,
          ownerUsername: ctx.username,
          syncFn: syncDowntimeSupplyToAssessmentTx,
        });
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json({
      ok: true,
      fileName,
      totalRows: summary.totalRows,
      onTimeRows: summary.onTimeRows,
      downtimeRows: summary.downtimeRows,
      totalDowntimeMinutes: summary.totalDowntimeMinutes,
      months: summary.months,
      syncedAssessments,
      warnings,
    });
  } catch (err) {
    return respondError(err);
  }
}
