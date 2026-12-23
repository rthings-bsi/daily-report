import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { hasPermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  KPI_AREA_SUPERVISORS_SETTING_KEY,
  normalizeAreaSupervisorMap,
} from '@/lib/kpi-area-supervisors';
import { canManageEmployees } from '@/lib/kpi-employee-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!hasPermission(ctx, 'settings') && !hasPermission(ctx, 'kpi')) {
    return NextResponse.json(
      { error: 'Forbidden: tidak memiliki akses ke pengaturan Supervisor Area' },
      { status: 403 }
    );
  }

  try {
    const row = await prisma.systemSetting.findUnique({
      where: { key: KPI_AREA_SUPERVISORS_SETTING_KEY },
    });
    const parsed = row?.value ? JSON.parse(row.value) : {};
    return NextResponse.json({
      supervisors: normalizeAreaSupervisorMap(parsed),
      canManage: canManageEmployees(ctx),
    });
  } catch (err) {
    return respondError(err);
  }
}

export async function PUT(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!canManageEmployees(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: hanya admin/pengelola Master Karyawan yang dapat mengatur Supervisor Area' },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as { supervisors?: unknown };
    const clean = normalizeAreaSupervisorMap(body?.supervisors);
    await prisma.systemSetting.upsert({
      where: { key: KPI_AREA_SUPERVISORS_SETTING_KEY },
      update: { value: JSON.stringify(clean) },
      create: { key: KPI_AREA_SUPERVISORS_SETTING_KEY, value: JSON.stringify(clean) },
    });
    return NextResponse.json({ ok: true, supervisors: clean });
  } catch (err) {
    return respondError(err);
  }
}
