import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { hasPermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { getAllowedGudangIds } from '@/lib/kpi-employee-server';
import { buildEmployeeTemplateWorkbookBuffer } from '@/lib/kpi-employee-excel';
import { ensureDefaultKpiTemplate } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET() {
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
    const templates = await prisma.kpiTemplate.findMany({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: { name: true },
    });

    const buffer = buildEmployeeTemplateWorkbookBuffer(
      getAllowedGudangIds(ctx),
      templates.map((t) => t.name)
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Template_Master_Karyawan_SPINDO.xlsx"',
      },
    });
  } catch (err) {
    return respondError(err);
  }
}
