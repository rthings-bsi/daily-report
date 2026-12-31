import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  getComplaintApproverGudangMap,
  KPI_COMPLAINT_APPROVER_GUDANGS_KEY,
  listSpvApproverUsers,
  normalizeApproverGudangMap,
} from '@/lib/kpi-complaint-approvers-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!ctx.isAdmin) {
    return NextResponse.json(
      { error: 'Forbidden: hanya Admin yang dapat mengatur gudang approval SPV' },
      { status: 403 }
    );
  }

  try {
    const [users, mappings] = await Promise.all([
      listSpvApproverUsers(),
      getComplaintApproverGudangMap(),
    ]);
    return NextResponse.json({ users, mappings });
  } catch (err) {
    return respondError(err);
  }
}

export async function PUT(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  if (!ctx.isAdmin) {
    return NextResponse.json(
      { error: 'Forbidden: hanya Admin yang dapat mengatur gudang approval SPV' },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json().catch(() => null)) as { mappings?: unknown } | null;
    if (!body || typeof body.mappings !== 'object' || body.mappings === null) {
      throw new ApiError(400, 'Payload mappings tidak valid');
    }

    const clean = normalizeApproverGudangMap(body.mappings);
    await prisma.systemSetting.upsert({
      where: { key: KPI_COMPLAINT_APPROVER_GUDANGS_KEY },
      update: { value: JSON.stringify(clean) },
      create: {
        key: KPI_COMPLAINT_APPROVER_GUDANGS_KEY,
        value: JSON.stringify(clean),
      },
    });
    return NextResponse.json({ ok: true, mappings: clean });
  } catch (err) {
    return respondError(err);
  }
}
