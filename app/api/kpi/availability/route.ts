import { NextRequest, NextResponse } from 'next/server';
import { requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { loadKpiModuleAvailability } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const ownerParam = searchParams.get('owner');
    const moduleAvailability = await loadKpiModuleAvailability(ctx, ownerParam);

    return NextResponse.json(
      { moduleAvailability },
      {
        headers: {
          'Cache-Control': 'private, max-age=30, stale-while-revalidate=60',
        },
      }
    );
  } catch (err) {
    return respondError(err);
  }
}
