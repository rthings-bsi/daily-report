import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import type { KpiGradeThreshold, KpiIndicatorRule, KpiSignOffConfig } from '@/lib/kpi';
import { serializeKpiTemplate } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(
    ctx,
    'kpi:manage-master',
    'Forbidden: role Anda tidak memiliki izin mengubah template KPI'
  );
  if (permErr) return permErr;

  try {
    const { id } = await params;
    const existing = await prisma.kpiTemplate.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, 'Template KPI tidak ditemukan');

    const body = (await req.json()) as {
      name?: string;
      formNo?: string;
      revision?: string;
      division?: string;
      department?: string;
      jabatan?: string;
      description?: string | null;
      isDefault?: boolean;
      indicators?: KpiIndicatorRule[];
      gradeScale?: KpiGradeThreshold[];
      signOff?: KpiSignOffConfig;
    };

    const updated = await prisma.$transaction(async (tx) => {
      if (body.isDefault) {
        await tx.kpiTemplate.updateMany({ data: { isDefault: false } });
      }
      return tx.kpiTemplate.update({
        where: { id },
        data: {
          name: body.name?.trim() || existing.name,
          formNo: body.formNo?.trim() || existing.formNo,
          revision: body.revision?.trim() || existing.revision,
          division: body.division?.trim() || existing.division,
          department: body.department?.trim() || existing.department,
          jabatan: body.jabatan?.trim() || existing.jabatan,
          description: body.description !== undefined ? body.description : existing.description,
          isDefault: body.isDefault !== undefined ? body.isDefault : existing.isDefault,
          indicatorsJson: body.indicators
            ? JSON.stringify(body.indicators)
            : existing.indicatorsJson,
          gradeScaleJson: body.gradeScale
            ? JSON.stringify(body.gradeScale)
            : existing.gradeScaleJson,
          signOffJson: body.signOff ? JSON.stringify(body.signOff) : existing.signOffJson,
        },
      });
    });

    return NextResponse.json(serializeKpiTemplate(updated));
  } catch (err) {
    return respondError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(
    ctx,
    'kpi:manage-master',
    'Forbidden: role Anda tidak memiliki izin mengubah template KPI'
  );
  if (permErr) return permErr;

  try {
    const { id } = await params;
    const existing = await prisma.kpiTemplate.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, 'Template KPI tidak ditemukan');
    if (existing.isDefault) {
      throw new ApiError(400, 'Template default tidak dapat dihapus');
    }

    await prisma.kpiTemplate.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return respondError(err);
  }
}
