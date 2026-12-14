import type { NextRequest } from 'next/server';
import { syncDowntimeSupplyToAssessmentTx } from '@/lib/kpi-downtime-supply-server';
import { handleKpiModuleSyncRequest } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return handleKpiModuleSyncRequest(req, 'wip_supply', syncDowntimeSupplyToAssessmentTx);
}
