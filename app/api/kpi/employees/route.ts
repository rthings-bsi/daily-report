import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, hasPermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  buildKpiAssessmentWhere,
  ensureDefaultKpiTemplate,
  KPI_OWNER_ALL,
  KPI_TX_OPTIONS,
} from '@/lib/kpi-server';
import {
  assertEmployeeAreaAccess,
  assertUniqueAbsentNo,
  canManageEmployees,
  getAllowedGudangIds,
  hasReadAreaScope,
  parseGudangIdValue,
  resolveWriteAreaPayload,
  rethrowIfStalePrismaClient,
  serializeKpiEmployee,
} from '@/lib/kpi-employee-server';
import { compareEmployeeAreas, formatGudangIdsLabel } from '@/lib/warehouse-areas';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!hasPermission(ctx, 'settings') && !hasPermission(ctx, 'kpi')) {
    return NextResponse.json(
      { error: 'Forbidden: tidak memiliki akses ke Master Karyawan' },
      { status: 403 }
    );
  }

  try {
    await ensureDefaultKpiTemplate();

    const { searchParams } = new URL(req.url);
    const activeOnly = searchParams.get('activeOnly') === 'true';
    const gudangParam = searchParams.get('gudangId');
    const areaParam = searchParams.get('area');

    const allowedGudangs = getAllowedGudangIds(ctx);

    const [rows, templates] = await Promise.all([
      prisma.kpiEmployee.findMany({
        where: activeOnly ? { isActive: true } : undefined,
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      }),
      prisma.kpiTemplate.findMany({
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          name: true,
          jabatan: true,
          division: true,
          department: true,
          isDefault: true,
        },
      }),
    ]);

    const requestedGudang = gudangParam && gudangParam !== 'all' ? parseGudangIdValue(gudangParam) : null;
    const requestedArea = areaParam && areaParam !== 'all' ? areaParam.trim() : null;

    const employees = rows
      .map(serializeKpiEmployee)
      .filter((emp) => {
        if (!hasReadAreaScope(allowedGudangs, emp.area, emp.gudangIds, activeOnly)) {
          return false;
        }
        if (requestedArea !== null) {
          return emp.area === requestedArea;
        }
        if (gudangParam && gudangParam !== 'all') {
          if (gudangParam === '0') return emp.gudangIds.length === 0;
          if (requestedGudang !== null) return emp.gudangIds.includes(requestedGudang);
        }
        return true;
      })
      .sort((a, b) => {
        const areaCmp = compareEmployeeAreas(a.area, b.area);
        if (areaCmp !== 0) return areaCmp;
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return a.name.localeCompare(b.name, 'id');
      });

    return NextResponse.json({
      employees,
      templates,
      canManage: canManageEmployees(ctx),
      allowedGudangs,
      lockedGudangId: allowedGudangs && allowedGudangs.length === 1 ? allowedGudangs[0] : null,
    });
  } catch (err) {
    return respondError(err);
  }
}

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
    const body = (await req.json()) as {
      action?: string;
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

    const allowedGudangs = getAllowedGudangIds(ctx);

    if (body.action === 'sync_from_assessments') {
      const assessmentWhere = buildKpiAssessmentWhere(ctx, undefined, KPI_OWNER_ALL, true);

      const [assessments, existingEmployees] = await Promise.all([
        prisma.kpiAssessment.findMany({
          where: assessmentWhere,
          orderBy: [{ periode: 'desc' }, { updatedAt: 'desc' }],
          select: {
            employeeName: true,
            absentNo: true,
            jabatan: true,
            division: true,
            department: true,
            gudangId: true,
            templateId: true,
          },
        }),
        prisma.kpiEmployee.findMany({
          select: { name: true, absentNo: true },
        }),
      ]);

      const knownAbsent = new Set(
        existingEmployees.map((e) => e.absentNo.trim().toUpperCase()).filter(Boolean)
      );
      const knownNames = new Set(
        existingEmployees.map((e) => e.name.trim().toLowerCase()).filter(Boolean)
      );

      let importedCount = 0;
      let skippedCount = 0;

      for (const a of assessments) {
        const cleanName = a.employeeName.trim();
        if (!cleanName) continue;
        const cleanAbs = a.absentNo.trim();
        const absKey = cleanAbs.toUpperCase();
        const nameKey = cleanName.toLowerCase();

        if ((absKey && knownAbsent.has(absKey)) || knownNames.has(nameKey)) {
          skippedCount += 1;
          continue;
        }

        const resolvedGudang =
          a.gudangId ?? (allowedGudangs && allowedGudangs.length === 1 ? allowedGudangs[0] : null);
        const resolvedArea = resolvedGudang ? formatGudangIdsLabel([resolvedGudang]) : '';
        const resolvedGudangIdsJson = resolvedGudang ? JSON.stringify([resolvedGudang]) : '[]';

        try {
          await prisma.kpiEmployee.create({
            data: {
              name: cleanName,
              absentNo: cleanAbs,
              jabatan: a.jabatan.trim() || 'Sub Sect. Head',
              division: a.division.trim() || 'SKF - Operation',
              department: a.department.trim() || 'Warehouse',
              area: resolvedArea,
              gudangId: resolvedGudang,
              gudangIds: resolvedGudangIdsJson,
              defaultTemplateId: a.templateId || null,
              isActive: true,
              createdBy: ctx.username || null,
            },
          });
        } catch (err) {
          rethrowIfStalePrismaClient(err);
        }

        if (absKey) knownAbsent.add(absKey);
        knownNames.add(nameKey);
        importedCount += 1;
      }

      return NextResponse.json({ importedCount, skippedCount });
    }

    const name = body.name?.trim() ?? '';
    if (!name) {
      throw new ApiError(400, 'Nama Karyawan wajib diisi');
    }

    const absentNo = body.absentNo?.trim() ?? '';
    await assertUniqueAbsentNo(absentNo);

    const areaPayload = resolveWriteAreaPayload(
      ctx,
      body.area !== undefined ? body.area : body.gudangId
    );
    const defaultTemplateId = body.defaultTemplateId?.trim() || null;

    if (defaultTemplateId) {
      const tpl = await prisma.kpiTemplate.findUnique({
        where: { id: defaultTemplateId },
        select: { id: true },
      });
      if (!tpl) {
        throw new ApiError(400, 'Template KPI default tidak ditemukan');
      }
    }

    let created;
    try {
      created = await prisma.kpiEmployee.create({
        data: {
          name,
          absentNo,
          jabatan: body.jabatan?.trim() || 'Sub Sect. Head',
          division: body.division?.trim() || 'SKF - Operation',
          department: body.department?.trim() || 'Warehouse',
          area: areaPayload.area,
          gudangId: areaPayload.gudangId,
          gudangIds: areaPayload.gudangIdsJson,
          defaultTemplateId,
          isActive: body.isActive !== false,
          createdBy: ctx.username || null,
        },
      });
    } catch (err) {
      rethrowIfStalePrismaClient(err);
    }

    return NextResponse.json(serializeKpiEmployee(created), { status: 201 });
  } catch (err) {
    return respondError(err);
  }
}

const DELETE_CHUNK_SIZE = 200;

export async function DELETE(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!canManageEmployees(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: tidak memiliki hak mengelola Master Karyawan' },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as { ids?: unknown };
    const rawIds = Array.isArray(body?.ids) ? body.ids : [];
    const ids = Array.from(
      new Set(rawIds.map((item) => String(item ?? '').trim()).filter(Boolean))
    );

    if (ids.length === 0) {
      throw new ApiError(400, 'Pilih minimal satu karyawan yang akan dihapus');
    }

    for (let i = 0; i < ids.length; i += DELETE_CHUNK_SIZE) {
      const chunk = ids.slice(i, i + DELETE_CHUNK_SIZE);
      const rows = await prisma.kpiEmployee.findMany({
        where: { id: { in: chunk } },
      });
      for (const row of rows) {
        assertEmployeeAreaAccess(ctx, row);
      }
    }

    let deletedCount = 0;
    await prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < ids.length; i += DELETE_CHUNK_SIZE) {
          const chunk = ids.slice(i, i + DELETE_CHUNK_SIZE);
          const res = await tx.kpiEmployee.deleteMany({
            where: { id: { in: chunk } },
          });
          deletedCount += res.count;
        }
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json({ ok: true, deletedCount });
  } catch (err) {
    return respondError(err);
  }
}
