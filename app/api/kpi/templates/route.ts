import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  DEFAULT_KPI_GRADE_SCALE,
  DEFAULT_KPI_INDICATORS,
  DEFAULT_KPI_SIGNOFF,
  type KpiGradeThreshold,
  type KpiIndicatorRule,
  type KpiSignOffConfig,
} from '@/lib/kpi';
import { ensureDefaultKpiTemplate, serializeKpiTemplate } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    await ensureDefaultKpiTemplate();
    const rows = await prisma.kpiTemplate.findMany({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    return NextResponse.json(rows.map(serializeKpiTemplate));
  } catch (err) {
    return respondError(err);
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(
    ctx,
    'kpi:manage-master',
    'Forbidden: role Anda tidak memiliki izin mengubah template KPI'
  );
  if (permErr) return permErr;

  try {
    const body = (await req.json()) as {
      code?: string;
      name?: string;
      formNo?: string;
      revision?: string;
      division?: string;
      department?: string;
      jabatan?: string;
      description?: string;
      isDefault?: boolean;
      indicators?: KpiIndicatorRule[];
      gradeScale?: KpiGradeThreshold[];
      signOff?: KpiSignOffConfig;
    };

    if (!body.name?.trim()) {
      throw new ApiError(400, 'Nama template KPI wajib diisi');
    }

    const code =
      body.code?.trim() ||
      `KPI-${body.department || 'WHT'}-${Date.now().toString().slice(-4)}`.toUpperCase();

    const exists = await prisma.kpiTemplate.findUnique({ where: { code } });
    if (exists) {
      throw new ApiError(409, `Kode template "${code}" sudah digunakan`);
    }

    const indicators = body.indicators?.length ? body.indicators : DEFAULT_KPI_INDICATORS;
    const gradeScale = body.gradeScale?.length ? body.gradeScale : DEFAULT_KPI_GRADE_SCALE;
    const signOff = body.signOff ?? DEFAULT_KPI_SIGNOFF;

    const created = await prisma.$transaction(async (tx) => {
      if (body.isDefault) {
        await tx.kpiTemplate.updateMany({ data: { isDefault: false } });
      }
      return tx.kpiTemplate.create({
        data: {
          code,
          name: body.name!.trim(),
          formNo: body.formNo?.trim() || 'SKF/MR/WHT/X/02',
          revision: body.revision?.trim() || '0',
          division: body.division?.trim() || 'SKF - Operation',
          department: body.department?.trim() || 'Warehouse',
          jabatan: body.jabatan?.trim() || 'Sub Sect. Head',
          description: body.description?.trim() || null,
          isDefault: Boolean(body.isDefault),
          indicatorsJson: JSON.stringify(indicators),
          gradeScaleJson: JSON.stringify(gradeScale),
          signOffJson: JSON.stringify(signOff),
          createdBy: ctx.username,
        },
      });
    });

    return NextResponse.json(serializeKpiTemplate(created), { status: 201 });
  } catch (err) {
    return respondError(err);
  }
}
