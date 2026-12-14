import { NextResponse } from 'next/server';
import { requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { buildDowntimeSupplyTemplateWorkbookBuffer } from '@/lib/kpi-downtime-supply';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const buffer = buildDowntimeSupplyTemplateWorkbookBuffer();
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Template_Downtime_Supply_SPINDO.xlsx"',
      },
    });
  } catch (err) {
    return respondError(err);
  }
}
