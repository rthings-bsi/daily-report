import type { NextRequest } from 'next/server';
import { syncPickStageToAssessmentTx } from '@/lib/kpi-pick-stage-server';
import { handleKpiModuleSyncRequest } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return handleKpiModuleSyncRequest(req, 'pick_stage', syncPickStageToAssessmentTx);
}
