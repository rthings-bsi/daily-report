import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { normalizePickingSlocs } from '@/lib/kpi-pick-stage';
import { getPickingSlocs, savePickingSlocsAndRecalcTx } from '@/lib/kpi-pick-stage-server';
import { buildKpiModuleRecordWhere } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const ownerParam = searchParams.get('owner');
    const pickingSlocs = await getPickingSlocs();
    let detectedSlocs: string[] = [];
    if ('kpiPickStageRecord' in prisma && prisma.kpiPickStageRecord) {
      const rows = await prisma.kpiPickStageRecord.findMany({
        where: { sloc: { not: '' }, ...buildKpiModuleRecordWhere(ctx, undefined, ownerParam) },
        select: { sloc: true },
        distinct: ['sloc'],
      });
      detectedSlocs = normalizePickingSlocs(rows.map((r) => r.sloc));
    }

    return NextResponse.json({ pickingSlocs, detectedSlocs });
  } catch (err) {
    return respondError(err);
  }
}

export async function PUT(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(
    ctx,
    'kpi:manage-master',
    'Forbidden: role Anda tidak memiliki izin mengubah SLoc Picking'
  );
  if (permErr) return permErr;

  try {
    const body = (await req.json()) as { slocs?: unknown };
    if (!Array.isArray(body?.slocs)) {
      throw new ApiError(400, 'Daftar SLoc Picking harus berupa array');
    }

    const result = await prisma.$transaction(
      (tx) => savePickingSlocsAndRecalcTx(tx, body.slocs as string[]),
      { timeout: 60000, maxWait: 10000 }
    );

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return respondError(err);
  }
}
