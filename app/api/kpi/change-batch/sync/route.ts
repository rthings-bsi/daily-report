import type { NextRequest } from 'next/server';
import { syncChangeBatchToAssessmentTx } from '@/lib/kpi-change-batch-server';
import { handleKpiModuleSyncRequest } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return handleKpiModuleSyncRequest(req, 'change_batch', syncChangeBatchToAssessmentTx);
}
