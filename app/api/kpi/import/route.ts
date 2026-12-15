import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  computeAssessmentSummary,
  DEFAULT_KPI_GRADE_SCALE,
  DEFAULT_KPI_INDICATORS,
  evaluateKpiEntry,
  getSampleMulyonoPayload,
  type KpiComputedEntry,
} from '@/lib/kpi';
import { parseKpiWorkbook } from '@/lib/kpi-excel';
import {
  KPI_TX_OPTIONS,
  ensureDefaultKpiTemplate,
  findMatchingAssessment,
  resolveKpiAccessScope,
  resolveKpiWriteGudangId,
  serializeKpiTemplate,
  upsertKpiAssessmentTx,
} from '@/lib/kpi-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:manage-scorecard',
      'Forbidden: role Anda tidak memiliki izin mengimpor Form KPI'
    );
  if (permErr) return permErr;

  try {
    const scope = resolveKpiAccessScope(ctx);
    const defaultTplRow = await ensureDefaultKpiTemplate();
    const contentType = req.headers.get('content-type') || '';

    // 1. JSON mode: load sample dataset or direct JSON import
    if (contentType.includes('application/json')) {
      const body = (await req.json()) as {
        action?: string;
        mode?: 'merge' | 'replace';
        templateId?: string;
        gudangId?: number | null;
      };

      if (body.action === 'load_sample') {
        const targetGudangId = resolveKpiWriteGudangId(ctx, body.gudangId, true);
        const restrictCreatedBy = ctx.username;

        const tplRow =
          (body.templateId
            ? await prisma.kpiTemplate.findUnique({ where: { id: body.templateId } })
            : null) ?? defaultTplRow;
        const tpl = serializeKpiTemplate(tplRow);
        const sample = getSampleMulyonoPayload();

        const result = await prisma.$transaction(
          async (tx) => {
            const saved = await upsertKpiAssessmentTx(tx, {
              templateId: tpl.id,
              employeeName: sample.employeeName,
              absentNo: sample.absentNo,
              periode: sample.periode,
              division: sample.division,
              department: sample.department,
              jabatan: sample.jabatan,
              gudangId: targetGudangId,
              formNo: sample.formNo,
              revision: sample.revision,
              sourceType: 'spindo_form',
              sourceFileName: 'Contoh_KPI_MULYONO_2026.xlsx',
              indicators: tpl.indicators,
              gradeScale: tpl.gradeScale,
              signOff: sample.signOff,
              entries: sample.entries,
              mode: body.mode ?? 'replace',
              createdBy: ctx.username,
              restrictCreatedBy,
            });

            await tx.kpiUploadLog.create({
              data: {
                fileName: 'Contoh_KPI_MULYONO_2026.xlsx',
                uploadFormat: 'spindo_form',
                periode: sample.periode,
                recordsAffected: 1,
                entriesAffected: saved.entriesWritten,
                uploadedBy: ctx.username,
                summaryNote: 'Memuat data contoh KPI Warehouse Dept 2026 (MULYONO - KA 017)',
              },
            });

            return saved;
          },
          KPI_TX_OPTIONS
        );

        return NextResponse.json({
          ok: true,
          assessments: [result.assessment],
          entriesAffected: result.entriesWritten,
        });
      }

      throw new ApiError(400, 'Action JSON tidak dikenali');
    }

    // 2. Multipart Excel/CSV upload
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new ApiError(400, 'File Excel/CSV wajib dilampirkan');
    }

    const mode = formData.get('mode') === 'replace' ? 'replace' : 'merge';
    const previewOnly = formData.get('previewOnly') === 'true';
    const templateIdParam = formData.get('templateId');
    const fallbackPeriodeParam = formData.get('fallbackPeriode');
    const fallbackGudangParam = formData.get('fallbackGudangId');
    const parsedFallbackGudang =
      typeof fallbackGudangParam === 'string' && /^\d+$/.test(fallbackGudangParam)
        ? parseInt(fallbackGudangParam, 10)
        : null;
    const fallbackGudangId =
      parsedFallbackGudang && parsedFallbackGudang >= 1 && parsedFallbackGudang <= 14
        ? parsedFallbackGudang
        : null;

    const tplRow =
      (typeof templateIdParam === 'string' && templateIdParam
        ? await prisma.kpiTemplate.findUnique({ where: { id: templateIdParam } })
        : null) ?? defaultTplRow;
    const tpl = serializeKpiTemplate(tplRow);

    const fallbackPeriode =
      typeof fallbackPeriodeParam === 'string' && /^\d{4}$/.test(fallbackPeriodeParam)
        ? parseInt(fallbackPeriodeParam, 10)
        : new Date().getFullYear();

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = parseKpiWorkbook(buffer, {
      baseIndicators: tpl.indicators.length > 0 ? tpl.indicators : DEFAULT_KPI_INDICATORS,
      baseGradeScale: tpl.gradeScale.length > 0 ? tpl.gradeScale : DEFAULT_KPI_GRADE_SCALE,
      fallbackPeriode,
    });

    if (parsed.employees.length === 0) {
      throw new ApiError(
        400,
        parsed.warnings[0] ||
          'File tidak dapat dibaca sebagai Form KPI SPINDO maupun Data Mentah. Gunakan template Excel yang tersedia.'
      );
    }

    for (const emp of parsed.employees) {
      if (!scope.isGlobal) {
        const allowed = scope.allowedGudangs ?? [];
        if (emp.gudangId !== null && emp.gudangId !== undefined) {
          if (!allowed.includes(emp.gudangId)) {
            throw new ApiError(
              403,
              `Forbidden: scorecard "${emp.employeeName}" mencantumkan Gudang ${emp.gudangId} yang berada di luar cakupan akses Anda.`
            );
          }
        } else {
          emp.gudangId = resolveKpiWriteGudangId(ctx, fallbackGudangId, true);
        }
      } else if (emp.gudangId == null && fallbackGudangId) {
        emp.gudangId = fallbackGudangId;
      }
    }

    // Preview mode: evaluate without persisting or holding a transaction
    if (previewOnly) {
      const previews = await Promise.all(
        parsed.employees.map(async (emp) => {
          const restrictCreatedBy = ctx.username;
          const existing = await findMatchingAssessment(
            prisma,
            emp.absentNo,
            emp.employeeName,
            emp.periode,
            emp.department,
            emp.gudangId ?? null,
            restrictCreatedBy
          );
          const indMap = new Map(emp.indicators.map((i) => [i.code, i]));
          const evaluated: KpiComputedEntry[] = [];
          for (const inp of emp.entries) {
            const ind = indMap.get(inp.indicatorCode);
            if (!ind) continue;
            const ce = evaluateKpiEntry(inp, ind);
            if (ce.achievementPct !== null) evaluated.push(ce);
          }
          const summary = computeAssessmentSummary(emp.indicators, evaluated, emp.gradeScale);
          return {
            employeeName: emp.employeeName,
            absentNo: emp.absentNo,
            periode: emp.periode,
            division: emp.division,
            department: emp.department,
            jabatan: emp.jabatan,
            gudangId: emp.gudangId ?? null,
            sheetName: emp.sheetName,
            willUpdate: Boolean(existing),
            indicatorsCount: emp.indicators.length,
            entriesCount: evaluated.length,
            avgScore: summary.avgScore,
            rawAvgScore: summary.rawAvgScore,
            finalGrade: summary.finalGrade,
            activeMonths: summary.activeMonths,
            monthlySummary: summary.monthlySummary,
            warnings: emp.warnings,
          };
        })
      );

      return NextResponse.json({
        preview: true,
        format: parsed.format,
        fileName: file.name,
        warnings: parsed.warnings,
        employees: previews,
      });
    }

    // Commit mode: calculate and persist
    const savedList = await prisma.$transaction(
      async (tx) => {
        const results = [];
        let totalEntries = 0;

        for (const emp of parsed.employees) {
          const restrictCreatedBy = ctx.username;
          const res = await upsertKpiAssessmentTx(tx, {
            templateId: tpl.id,
            employeeName: emp.employeeName,
            absentNo: emp.absentNo,
            periode: emp.periode,
            division: emp.division,
            department: emp.department,
            jabatan: emp.jabatan,
            gudangId: emp.gudangId ?? null,
            formNo: emp.formNo,
            revision: emp.revision,
            sourceType: parsed.format,
            sourceFileName: file.name,
            indicators: emp.indicators,
            gradeScale: emp.gradeScale,
            signOff: emp.signOff,
            entries: emp.entries,
            mode,
            createdBy: ctx.username,
            restrictCreatedBy,
          });
          results.push(res.assessment);
          totalEntries += res.entriesWritten;
        }

        const periods = Array.from(new Set(parsed.employees.map((e) => e.periode)));
        await tx.kpiUploadLog.create({
          data: {
            fileName: file.name,
            uploadFormat: parsed.format,
            periode: periods.length === 1 ? periods[0] : null,
            recordsAffected: results.length,
            entriesAffected: totalEntries,
            uploadedBy: ctx.username,
            summaryNote: `Mode ${mode === 'merge' ? 'Gabung Bulan' : 'Timpa Periode'} — ${results
              .map((a) => `${a.employeeName} (${a.finalGrade}/${a.avgScore})`)
              .join(', ')}`.slice(0, 500),
          },
        });

        return { results, totalEntries };
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json({
      ok: true,
      format: parsed.format,
      warnings: parsed.warnings,
      assessments: savedList.results,
      entriesAffected: savedList.totalEntries,
    });
  } catch (err) {
    return respondError(err);
  }
}
