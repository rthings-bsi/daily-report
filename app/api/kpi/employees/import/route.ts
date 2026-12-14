import { NextRequest, NextResponse } from 'next/server';
import { ApiError, requireUserContext, respondError } from '@/lib/api-helpers';
import { parseKpiEmployeeWorkbook } from '@/lib/kpi-employee-excel';
import {
  canManageEmployees,
  commitKpiEmployeeImport,
  planKpiEmployeeImport,
  type EmployeeImportMode,
} from '@/lib/kpi-employee-server';
import { ensureDefaultKpiTemplate } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!canManageEmployees(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: tidak memiliki hak mengelola Master Karyawan' },
      { status: 403 }
    );
  }

  try {
    await ensureDefaultKpiTemplate();

    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new ApiError(400, 'File Excel atau CSV data karyawan wajib dilampirkan');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ApiError(400, 'Ukuran file melebihi batas maksimal 5 MB');
    }

    const previewOnly = formData.get('previewOnly') === 'true';
    const mode: EmployeeImportMode = formData.get('mode') === 'skip' ? 'skip' : 'upsert';
    const fallbackAreaRaw =
      (formData.get('fallbackArea') as string | null) ??
      (formData.get('fallbackGudangId') as string | null) ??
      '';

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseKpiEmployeeWorkbook(buffer);

    if (parsed.rows.length === 0) {
      throw new ApiError(
        400,
        parsed.warnings[0] || 'Tidak ada baris data karyawan yang ditemukan di dalam file.'
      );
    }

    const plan = await planKpiEmployeeImport({
      ctx,
      parsedRows: parsed.rows,
      mode,
      fallbackAreaRaw,
    });

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        fileName: file.name,
        sheetName: parsed.sheetName,
        hasColumns: parsed.hasColumns,
        warnings: parsed.warnings,
        summary: plan.summary,
        rows: plan.rows,
      });
    }

    const actionableCount = plan.summary.createCount + plan.summary.updateCount;
    if (actionableCount === 0) {
      throw new ApiError(
        400,
        plan.summary.errorCount > 0
          ? 'Tidak ada baris valid yang dapat disimpan. Periksa error pada preview.'
          : 'Semua data pada file sudah terdaftar (tidak ada perubahan).'
      );
    }

    const result = await commitKpiEmployeeImport(plan, ctx.username);
    return NextResponse.json({
      preview: false,
      fileName: file.name,
      summary: plan.summary,
      ...result,
    });
  } catch (err) {
    return respondError(err);
  }
}
