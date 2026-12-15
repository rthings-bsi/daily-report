import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { parseDowntimeSupplyWorkbook, summarizeDowntimeSupplyRows } from '@/lib/kpi-downtime-supply';
import {
  ensureDefaultMachineMaster,
  syncDowntimeSupplyToAssessmentTx,
} from '@/lib/kpi-downtime-supply-server';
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
      throw new ApiError(400, 'File Excel/CSV Downtime Supply wajib dilampirkan');
    }

    const previewOnly = formData.get('previewOnly') === 'true';
    const replaceMode = formData.get('replaceMode') === 'by_month' ? 'by_month' : 'by_date';

    const machines = await ensureDefaultMachineMaster();
    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseDowntimeSupplyWorkbook(buffer, machines);

    if (parsed.rows.length === 0) {
      throw new ApiError(
        400,
        parsed.warnings[0] ||
          'Tidak ditemukan data Downtime Supply (Tanggal, Kode Mesin, Tunggu Bahan) yang valid di file Excel.'
      );
    }

    const scopedResult = scopeUploadedModuleRows(ctx, parsed.rows, 'Downtime Supply');
    const scopedRows = scopedResult.rows;
    const summary =
      scopedRows.length === parsed.rows.length
        ? parsed
        : summarizeDowntimeSupplyRows(scopedRows);
    const warnings = [...scopedResult.warnings, ...parsed.warnings].slice(0, 25);

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName: file.name,
        totalRows: summary.totalRows,
        onTimeRows: summary.onTimeRows,
        downtimeRows: summary.downtimeRows,
        totalDowntimeMinutes: summary.totalDowntimeMinutes,
        datesCovered: summary.datesCovered,
        months: summary.months,
        unmappedMachines: parsed.unmappedMachines,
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

        for (let i = 0; i < scopedRows.length; i += SQLITE_CHUNK_SIZE) {
          const chunk = scopedRows.slice(i, i + SQLITE_CHUNK_SIZE);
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
              sourceFileName: file.name,
              uploadedBy: ctx.username,
            })),
          });
        }

        const yearsAffected = Array.from(new Set(scopedRows.map((r) => r.year)));
        await tx.kpiUploadLog.create({
          data: {
            fileName: file.name,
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
      { timeout: 60000, maxWait: 10000 }
    );

    return NextResponse.json({
      ok: true,
      fileName: file.name,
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
