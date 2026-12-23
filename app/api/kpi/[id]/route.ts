import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  computeAssessmentSummary,
  evaluateKpiEntry,
  MANUAL_KPI_INDICATOR_CODES,
  type KpiComputedEntry,
  type KpiMonthlyEntryInput,
  type KpiSignOffConfig,
} from '@/lib/kpi';
import {
  KPI_TX_OPTIONS,
  assertKpiAssessmentAccess,
  serializeKpiAssessment,
  serializeKpiTemplate,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { id } = await params;
    const row = await prisma.kpiAssessment.findUnique({
      where: { id },
      include: { entries: { orderBy: [{ month: 'asc' }] } },
    });
    if (!row) throw new ApiError(404, 'Penilaian KPI tidak ditemukan');
    assertKpiAssessmentAccess(ctx, row);
    return NextResponse.json(serializeKpiAssessment(row));
  } catch (err) {
    return respondError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:edit-matrix',
      'Forbidden: hanya Admin atau role dengan izin Input Manual KPI yang dapat mengubah indikator ini'
    );
  if (permErr) return permErr;

  try {
    const { id } = await params;
    const existingRow = await prisma.kpiAssessment.findUnique({
      where: { id },
      include: { entries: true },
    });
    if (!existingRow) throw new ApiError(404, 'Penilaian KPI tidak ditemukan');
    assertKpiAssessmentAccess(ctx, existingRow);

    const existing = serializeKpiAssessment(existingRow);
    const body = (await req.json()) as {
      employeeName?: string;
      absentNo?: string;
      jabatan?: string;
      division?: string;
      department?: string;
      periode?: number;
      formNo?: string;
      revision?: string;
      signOff?: KpiSignOffConfig;
      entries?: KpiMonthlyEntryInput[];
      recalculateWithTemplateId?: string;
    };

    if (!ctx.isAdmin) {
      const hasMetaChange =
        body.recalculateWithTemplateId !== undefined ||
        body.employeeName !== undefined ||
        body.absentNo !== undefined ||
        body.jabatan !== undefined ||
        body.division !== undefined ||
        body.department !== undefined ||
        body.periode !== undefined ||
        body.formNo !== undefined ||
        body.revision !== undefined ||
        body.signOff !== undefined;
      if (hasMetaChange) {
        throw new ApiError(
          403,
          'Forbidden: hanya Admin yang dapat mengubah Info & TTD atau template scorecard'
        );
      }
      if (Array.isArray(body.entries)) {
        const forbiddenEntry = body.entries.find(
          (patch) => !MANUAL_KPI_INDICATOR_CODES.has(patch.indicatorCode)
        );
        if (forbiddenEntry) {
          throw new ApiError(
            403,
            'Forbidden: hanya Admin yang dapat mengedit indikator otomatis — role Anda hanya dapat mengisi indikator Input Manual'
          );
        }
      }
    }

    let indicators = existing.indicators;
    let gradeScale = existing.gradeScale;
    let nextTemplateId = existing.templateId;

    if (body.recalculateWithTemplateId) {
      const tplRow = await prisma.kpiTemplate.findUnique({
        where: { id: body.recalculateWithTemplateId },
      });
      if (!tplRow) throw new ApiError(404, 'Template KPI tidak ditemukan');
      const tpl = serializeKpiTemplate(tplRow);
      indicators = tpl.indicators;
      gradeScale = tpl.gradeScale;
      nextTemplateId = tpl.id;
    }

    const indMap = new Map(indicators.map((ind) => [ind.code, ind]));

    // Merge patched entries into existing entries
    const entryMap = new Map<string, KpiMonthlyEntryInput>();
    for (const e of existing.entries) {
      entryMap.set(`${e.indicatorCode}:${e.month}`, {
        indicatorCode: e.indicatorCode,
        month: e.month,
        numerator: e.numerator,
        denominator: e.denominator,
        achievementPct: e.achievementPct,
        notes: e.notes,
      });
    }

    if (Array.isArray(body.entries)) {
      for (const patch of body.entries) {
        const key = `${patch.indicatorCode}:${patch.month}`;
        const clearEntry =
          (patch.numerator === null || patch.numerator === undefined) &&
          (patch.denominator === null || patch.denominator === undefined) &&
          (patch.achievementPct === null || patch.achievementPct === undefined);
        if (clearEntry) {
          entryMap.delete(key);
        } else {
          entryMap.set(key, patch);
        }
      }
    }

    const computedEntries: KpiComputedEntry[] = [];
    for (const input of entryMap.values()) {
      const ind = indMap.get(input.indicatorCode);
      if (!ind) continue;
      const evaluated = evaluateKpiEntry(input, ind);
      if (evaluated.achievementPct !== null) {
        computedEntries.push(evaluated);
      }
    }

    const summary = computeAssessmentSummary(indicators, computedEntries, gradeScale);

    const updated = await prisma.$transaction(
      async (tx) => {
        await tx.kpiAssessment.update({
          where: { id },
          data: {
            templateId: nextTemplateId,
            employeeName: body.employeeName?.trim() || existing.employeeName,
            absentNo: body.absentNo !== undefined ? body.absentNo.trim() : existing.absentNo,
            jabatan: body.jabatan?.trim() || existing.jabatan,
            division: body.division?.trim() || existing.division,
            department: body.department?.trim() || existing.department,
            periode:
              typeof body.periode === 'number' && Number.isFinite(body.periode)
                ? body.periode
                : existing.periode,
            formNo: body.formNo?.trim() || existing.formNo,
            revision: body.revision?.trim() || existing.revision,
            indicatorsJson: JSON.stringify(indicators),
            gradeScaleJson: JSON.stringify(gradeScale),
            signOffJson: JSON.stringify(body.signOff ?? existing.signOff),
            avgScore: summary.avgScore,
            finalGrade: summary.finalGrade,
            activeMonths: summary.activeMonths,
            monthlySummaryJson: JSON.stringify(summary.monthlySummary),
          },
        });

        await tx.kpiMonthlyEntry.deleteMany({ where: { assessmentId: id } });

        if (computedEntries.length > 0) {
          await tx.kpiMonthlyEntry.createMany({
            data: computedEntries.map((ce) => ({
              assessmentId: id,
              indicatorCode: ce.indicatorCode,
              month: ce.month,
              numerator: ce.numerator,
              denominator: ce.denominator,
              achievementPct: ce.achievementPct,
              tier: ce.tier,
              tierScore: ce.tierScore,
              points: ce.points,
              notes: ce.notes,
            })),
          });
        }

        return tx.kpiAssessment.findUniqueOrThrow({
          where: { id },
          include: { entries: { orderBy: [{ month: 'asc' }] } },
        });
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json(serializeKpiAssessment(updated));
  } catch (err) {
    return respondError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;
  if (!ctx.isAdmin) {
    return NextResponse.json(
      { error: 'Forbidden: hanya Admin yang dapat menghapus scorecard KPI' },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const existingRow = await prisma.kpiAssessment.findUnique({
      where: { id },
      select: { id: true, gudangId: true, createdBy: true },
    });
    if (!existingRow) throw new ApiError(404, 'Penilaian KPI tidak ditemukan');
    assertKpiAssessmentAccess(ctx, existingRow);

    await prisma.kpiAssessment.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return respondError(err);
  }
}
