import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  buildAllSpindoFormsWorkbookBuffer,
  buildRawTemplateWorkbookBuffer,
  buildSpindoFormWorkbookBuffer,
} from '@/lib/kpi-excel';
import {
  assertKpiAssessmentAccess,
  buildKpiAssessmentWhere,
  ensureDefaultKpiTemplate,
  resolveKpiOwnerFilter,
  serializeKpiAssessment,
  serializeKpiTemplate,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const type = searchParams.get('type') || 'spindo_template';
    const assessmentId = searchParams.get('id');
    const templateId = searchParams.get('templateId');

    const defaultTplRow = await ensureDefaultKpiTemplate();
    const tplRow =
      (templateId ? await prisma.kpiTemplate.findUnique({ where: { id: templateId } }) : null) ??
      defaultTplRow;
    const tpl = serializeKpiTemplate(tplRow);

    if (type === 'raw_template') {
      const buffer = buildRawTemplateWorkbookBuffer(tpl.indicators);
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="Template_Data_Mentah_KPI.xlsx"',
        },
      });
    }

    if (type === 'export_all') {
      const idsParam = searchParams.get('ids');
      const ownerParam = searchParams.get('owner');
      const periodeParam = parseInt(searchParams.get('periode') || '', 10);

      const requestedIds = idsParam
        ? idsParam
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

      const { effectiveOwner, isAllOwners } = resolveKpiOwnerFilter(ctx, ownerParam, true);
      const baseWhere: Record<string, unknown> = {};
      if (requestedIds.length > 0) {
        baseWhere.id = { in: requestedIds };
      }
      if (Number.isFinite(periodeParam) && periodeParam >= 2020) {
        baseWhere.periode = periodeParam;
      }

      const rows = await prisma.kpiAssessment.findMany({
        where: buildKpiAssessmentWhere(ctx, baseWhere, effectiveOwner, isAllOwners),
        include: { entries: { orderBy: [{ month: 'asc' }] } },
        orderBy: [{ periode: 'desc' }, { employeeName: 'asc' }],
      });

      if (rows.length === 0) {
        throw new ApiError(404, 'Tidak ada scorecard KPI untuk di-export.');
      }

      for (const row of rows) {
        assertKpiAssessmentAccess(ctx, row);
      }

      const serialized = rows.map(serializeKpiAssessment);
      const buffer = buildAllSpindoFormsWorkbookBuffer(
        serialized.map((data) => ({
          employeeName: data.employeeName,
          absentNo: data.absentNo,
          periode: data.periode,
          division: data.division,
          department: data.department,
          jabatan: data.jabatan,
          formNo: data.formNo,
          revision: data.revision,
          indicators: data.indicators,
          gradeScale: data.gradeScale,
          signOff: data.signOff,
          entries: data.entries.map((e) => ({
            indicatorCode: e.indicatorCode,
            month: e.month,
            numerator: e.numerator,
            denominator: e.denominator,
            achievementPct: e.achievementPct,
            notes: e.notes,
          })),
        }))
      );

      const periods = Array.from(new Set(serialized.map((s) => s.periode)));
      const periodSuffix = periods.length === 1 ? String(periods[0]) : 'All';
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="KPI_Semua_Scorecard_${serialized.length}_${periodSuffix}.xlsx"`,
        },
      });
    }

    if (type === 'export' && assessmentId) {
      const row = await prisma.kpiAssessment.findUnique({
        where: { id: assessmentId },
        include: { entries: { orderBy: [{ month: 'asc' }] } },
      });
      if (!row) {
        throw new ApiError(404, 'Data penilaian KPI tidak ditemukan');
      }
      assertKpiAssessmentAccess(ctx, row);
      const data = serializeKpiAssessment(row);
      const buffer = buildSpindoFormWorkbookBuffer({
        employeeName: data.employeeName,
        absentNo: data.absentNo,
        periode: data.periode,
        division: data.division,
        department: data.department,
        jabatan: data.jabatan,
        formNo: data.formNo,
        revision: data.revision,
        indicators: data.indicators,
        gradeScale: data.gradeScale,
        signOff: data.signOff,
        entries: data.entries.map((e) => ({
          indicatorCode: e.indicatorCode,
          month: e.month,
          numerator: e.numerator,
          denominator: e.denominator,
          achievementPct: e.achievementPct,
          notes: e.notes,
        })),
      });

      const safeName = data.employeeName.replace(/[^a-zA-Z0-9_-]+/g, '_');
      return new NextResponse(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="KPI_${safeName}_${data.periode}.xlsx"`,
        },
      });
    }

    const buffer = buildSpindoFormWorkbookBuffer({
      formNo: tpl.formNo,
      revision: tpl.revision,
      division: tpl.division,
      department: tpl.department,
      jabatan: tpl.jabatan,
      indicators: tpl.indicators,
      gradeScale: tpl.gradeScale,
      signOff: tpl.signOff,
    });

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Template_KPI_SPINDO_SKF_MR_WHT_X_02.xlsx"',
      },
    });
  } catch (err) {
    return respondError(err);
  }
}
