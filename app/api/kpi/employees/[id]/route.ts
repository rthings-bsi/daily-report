import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  assertEmployeeAreaAccess,
  assertUniqueAbsentNo,
  canManageEmployees,
  resolveWriteAreaPayload,
  rethrowIfStalePrismaClient,
  serializeKpiEmployee,
} from '@/lib/kpi-employee-server';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!canManageEmployees(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: tidak memiliki hak mengelola Master Karyawan' },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const existing = await prisma.kpiEmployee.findUnique({ where: { id } });
    if (!existing) {
      throw new ApiError(404, 'Data karyawan tidak ditemukan');
    }

    assertEmployeeAreaAccess(ctx, existing);

    const body = (await req.json()) as {
      name?: string;
      absentNo?: string;
      jabatan?: string;
      division?: string;
      department?: string;
      area?: string;
      gudangId?: number | string | null;
      defaultTemplateId?: string | null;
      isActive?: boolean;
    };

    const nextName = body.name !== undefined ? body.name.trim() : existing.name;
    if (!nextName) {
      throw new ApiError(400, 'Nama Karyawan tidak boleh kosong');
    }

    const nextAbsentNo = body.absentNo !== undefined ? body.absentNo.trim() : existing.absentNo;
    if (nextAbsentNo !== existing.absentNo) {
      await assertUniqueAbsentNo(nextAbsentNo, id);
    }

    const areaUpdate =
      body.area !== undefined || body.gudangId !== undefined
        ? resolveWriteAreaPayload(ctx, body.area !== undefined ? body.area : body.gudangId)
        : null;

    const nextTemplateId =
      body.defaultTemplateId !== undefined
        ? body.defaultTemplateId?.trim() || null
        : existing.defaultTemplateId;

    if (nextTemplateId) {
      const tpl = await prisma.kpiTemplate.findUnique({
        where: { id: nextTemplateId },
        select: { id: true },
      });
      if (!tpl) {
        throw new ApiError(400, 'Template KPI default tidak ditemukan');
      }
    }

    let updated;
    try {
      updated = await prisma.kpiEmployee.update({
        where: { id },
        data: {
          name: nextName,
          absentNo: nextAbsentNo,
          jabatan: body.jabatan !== undefined ? body.jabatan.trim() || existing.jabatan : existing.jabatan,
          division: body.division !== undefined ? body.division.trim() || existing.division : existing.division,
          department:
            body.department !== undefined ? body.department.trim() || existing.department : existing.department,
          ...(areaUpdate
            ? {
                area: areaUpdate.area,
                gudangId: areaUpdate.gudangId,
                gudangIds: areaUpdate.gudangIdsJson,
              }
            : {}),
          defaultTemplateId: nextTemplateId,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive,
        },
      });
    } catch (err) {
      rethrowIfStalePrismaClient(err);
    }

    return NextResponse.json(serializeKpiEmployee(updated));
  } catch (err) {
    return respondError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!canManageEmployees(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: tidak memiliki hak mengelola Master Karyawan' },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const existing = await prisma.kpiEmployee.findUnique({ where: { id } });
    if (!existing) {
      throw new ApiError(404, 'Data karyawan tidak ditemukan');
    }

    assertEmployeeAreaAccess(ctx, existing);

    await prisma.kpiEmployee.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return respondError(err);
  }
}
