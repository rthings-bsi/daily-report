import { NextRequest } from 'next/server';
import { syncMaterialQualityToAssessmentTx } from '@/lib/kpi-material-quality-server';
import { handleKpiModuleSyncRequest } from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return handleKpiModuleSyncRequest(req, 'material_quality', syncMaterialQualityToAssessmentTx);
}
