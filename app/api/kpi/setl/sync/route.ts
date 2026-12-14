import type { NextRequest } from 'next/server';
import { syncSetlToAssessmentTx } from '@/lib/kpi-setl-server';
import { handleKpiModuleSyncRequest } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return handleKpiModuleSyncRequest(req, 'setl_timeliness', syncSetlToAssessmentTx);
}
