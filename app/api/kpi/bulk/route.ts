import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { DEFAULT_KPI_SIGNOFF } from '@/lib/kpi';
import {
  KPI_AREA_SUPERVISORS_SETTING_KEY,
  normalizeAreaSupervisorMap,
  resolveAreaSupervisor,
} from '@/lib/kpi-area-supervisors';
import {
  canEditKpiTabs,
  canManageKpiScorecard,
  canPullKpiScorecard,
  ensureDefaultKpiTemplate,
  invalidateKpiCaches,
  KPI_TX_OPTIONS,
  resolveKpiAccessScope,
  resolveKpiWriteGudangId,
  serializeKpiTemplate,
  upsertKpiAssessmentTx,
  type SerializedKpiTemplate,
} from '@/lib/kpi-server';
import {
  collectAllKpiModulesData,
  saveAllKpiModuleLinksTx,
  type CollectedKpiModulesResult,
} from '@/lib/kpi-pull-server';

export const dynamic = 'force-dynamic';

const MAX_BULK_SCORECARDS = 200;

interface BulkScorecardItemInput {
  employeeName?: string;
  absentNo?: string;
  division?: string;
  department?: string;
  jabatan?: string;
  area?: string;
  gudangId?: number | null;
  templateId?: string;
}

interface BulkCreateRequestBody {
  periode?: number;
  templateId?: string;
  gudangId?: number | null;
  autoPullModules?: boolean;
  skipExisting?: boolean;
  items?: BulkScorecardItemInput[];
}

export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;
  if (!canPullKpiScorecard(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: role Anda tidak memiliki izin membuat atau menarik Scorecard KPI' },
      { status: 403 }
    );
  }

  try {
    const scope = resolveKpiAccessScope(ctx);
    const body = (await req.json()) as BulkCreateRequestBody;

    if (!Array.isArray(body.items) || body.items.length === 0) {
      throw new ApiError(400, 'Pilih minimal 1 karyawan untuk dibuatkan scorecard.');
    }
    if (body.items.length > MAX_BULK_SCORECARDS) {
      throw new ApiError(
        400,
        `Maksimal ${MAX_BULK_SCORECARDS} scorecard per proses buat massal.`
      );
    }

    const periode =
      typeof body.periode === 'number' && Number.isInteger(body.periode) && body.periode >= 2020
        ? body.periode
        : new Date().getFullYear();
    const skipExisting = body.skipExisting !== false;

    const cleanItems = body.items
      .map((item) => ({
        employeeName: typeof item.employeeName === 'string' ? item.employeeName.trim() : '',
        absentNo: typeof item.absentNo === 'string' ? item.absentNo.trim() : '',
        division: typeof item.division === 'string' ? item.division.trim() : '',
        department: typeof item.department === 'string' ? item.department.trim() : '',
        jabatan: typeof item.jabatan === 'string' ? item.jabatan.trim() : '',
        area: typeof item.area === 'string' ? item.area.trim() : '',
        gudangId: item.gudangId,
        templateId: typeof item.templateId === 'string' ? item.templateId.trim() : '',
      }))
      .filter((item) => item.employeeName.length > 0);

    if (cleanItems.length === 0) {
      throw new ApiError(400, 'Tidak ada karyawan valid yang dipilih.');
    }

    // Load templates, area supervisors, and existing period assessments in 1 parallel round trip
    const requestedTplIds = Array.from(
      new Set(
        [body.templateId?.trim() || '', ...cleanItems.map((i) => i.templateId)].filter(Boolean)
      )
    );

    const [defaultTplRow, tplRows, supSetting, existingRows] = await Promise.all([
      ensureDefaultKpiTemplate(),
      requestedTplIds.length > 0
        ? prisma.kpiTemplate.findMany({ where: { id: { in: requestedTplIds } } })
        : Promise.resolve([]),
      prisma.systemSetting.findUnique({ where: { key: KPI_AREA_SUPERVISORS_SETTING_KEY } }),
      skipExisting
        ? prisma.kpiAssessment.findMany({
            where: { periode, createdBy: ctx.username },
            select: { employeeName: true, absentNo: true },
          })
        : Promise.resolve([]),
    ]);

    const defaultTpl = serializeKpiTemplate(defaultTplRow);
    const tplMap = new Map<string, SerializedKpiTemplate>();
    tplMap.set(defaultTpl.id, defaultTpl);
    for (const r of tplRows) {
      const s = serializeKpiTemplate(r);
      tplMap.set(s.id, s);
    }
    const fallbackTpl = (body.templateId ? tplMap.get(body.templateId) : undefined) ?? defaultTpl;

    const supMap = normalizeAreaSupervisorMap(
      supSetting?.value ? JSON.parse(supSetting.value) : {}
    );

    const existingNameSet = new Set(
      existingRows.map((r) => r.employeeName.trim().toLowerCase())
    );
    const existingAbsentSet = new Set(
      existingRows.map((r) => r.absentNo.trim().toLowerCase()).filter(Boolean)
    );

    const useOfficialDataSource = !canEditKpiTabs(ctx);
    const isMerger =
      ctx.roleScope === 'merger' &&
      Array.isArray(scope.allowedGudangs) &&
      scope.allowedGudangs.length > 1;

    // Filter skipped + prepare resolved items
    const skippedNames: string[] = [];
    const seenBatchKeys = new Set<string>();
    const prepared: Array<{
      item: (typeof cleanItems)[number];
      tpl: SerializedKpiTemplate;
      gudangScope: number | null;
      moduleGudangId: number;
      moduleGudangIds: number[] | undefined;
      autoPull: boolean;
      pullKey: string;
    }> = [];

    for (const item of cleanItems) {
      const nameKey = item.employeeName.toLowerCase();
      const absKey = item.absentNo.toLowerCase();
      const batchKey = absKey ? `abs:${absKey}` : `name:${nameKey}`;
      if (seenBatchKeys.has(batchKey)) continue;
      seenBatchKeys.add(batchKey);

      if (
        skipExisting &&
        (existingNameSet.has(nameKey) || (absKey && existingAbsentSet.has(absKey)))
      ) {
        skippedNames.push(item.employeeName);
        continue;
      }

      const tpl = (item.templateId ? tplMap.get(item.templateId) : undefined) ?? fallbackTpl;
      const rawGudang =
        body.gudangId !== undefined && body.gudangId !== null && body.gudangId > 0
          ? body.gudangId
          : item.gudangId;
      const isCombinedMerger =
        isMerger && (rawGudang === null || rawGudang === undefined || rawGudang === 0);
      const gudangScope = isCombinedMerger
        ? null
        : resolveKpiWriteGudangId(ctx, rawGudang, true);
      const moduleGudangId = isCombinedMerger ? 0 : (gudangScope ?? 0);
      const moduleGudangIds = isCombinedMerger ? scope.allowedGudangs! : undefined;
      const canAutoPullScope =
        moduleGudangId > 0 || Boolean(moduleGudangIds?.length) || scope.isGlobal;
      const autoPull = canManageKpiScorecard(ctx)
        ? body.autoPullModules !== false && canAutoPullScope
        : canAutoPullScope;

      const pullKey = `${tpl.id}:${moduleGudangId}:${moduleGudangIds?.join(',') ?? ''}`;
      prepared.push({
        item,
        tpl,
        gudangScope,
        moduleGudangId,
        moduleGudangIds,
        autoPull,
        pullKey,
      });
    }

    // Deduplicate collectAllKpiModulesData across employees sharing the same (template, gudangScope)
    const collectedByKey = new Map<string, CollectedKpiModulesResult>();
    const uniquePullTargets = new Map<
      string,
      {
        tpl: SerializedKpiTemplate;
        moduleGudangId: number;
        moduleGudangIds: number[] | undefined;
      }
    >();
    for (const p of prepared) {
      if (p.autoPull && !uniquePullTargets.has(p.pullKey)) {
        uniquePullTargets.set(p.pullKey, {
          tpl: p.tpl,
          moduleGudangId: p.moduleGudangId,
          moduleGudangIds: p.moduleGudangIds,
        });
      }
    }

    await Promise.all(
      Array.from(uniquePullTargets.entries()).map(async ([key, target]) => {
        const res = await collectAllKpiModulesData(prisma, {
          owner: ctx.username,
          year: periode,
          gudangId: target.moduleGudangId,
          gudangIds: target.moduleGudangIds,
          indicators: target.tpl.indicators,
          useOfficialDataSource,
        });
        collectedByKey.set(key, res);
      })
    );

    const createdIds: string[] = [];
    const CHUNK_SIZE = 10;
    const savedLinkScopes = new Set<string>();

    for (let i = 0; i < prepared.length; i += CHUNK_SIZE) {
      const chunk = prepared.slice(i, i + CHUNK_SIZE);
      await prisma.$transaction(
        async (tx) => {
          for (const p of chunk) {
            const areaSupervisor = resolveAreaSupervisor(supMap, {
              area: p.item.area,
              gudangId: p.gudangScope,
              gudangIds: p.moduleGudangIds,
            });
            const signOff = {
              ...p.tpl.signOff,
              ...(areaSupervisor
                ? {
                    dibuat: {
                      label: p.tpl.signOff.dibuat?.label || DEFAULT_KPI_SIGNOFF.dibuat.label,
                      name: areaSupervisor.name,
                      title: areaSupervisor.title || DEFAULT_KPI_SIGNOFF.dibuat.title,
                    },
                  }
                : {}),
              diterima: {
                ...DEFAULT_KPI_SIGNOFF.diterima,
                name: p.item.employeeName,
                title: p.item.jabatan || p.tpl.jabatan,
              },
            };

            const collected = p.autoPull ? collectedByKey.get(p.pullKey) ?? null : null;
            const saved = await upsertKpiAssessmentTx(tx, {
              templateId: p.tpl.id,
              employeeName: p.item.employeeName,
              absentNo: p.item.absentNo,
              periode,
              division: p.item.division || p.tpl.division,
              department: p.item.department || p.tpl.department,
              jabatan: p.item.jabatan || p.tpl.jabatan,
              gudangId: p.gudangScope,
              formNo: p.tpl.formNo,
              revision: p.tpl.revision,
              sourceType: 'manual',
              sourceFileName: null,
              indicators: p.tpl.indicators,
              gradeScale: p.tpl.gradeScale,
              signOff,
              entries: collected?.entries ?? [],
              mode: 'merge',
              createdBy: ctx.username,
              restrictCreatedBy: ctx.username,
            });
            createdIds.push(saved.assessment.id);

            const linkScopeKey = `${periode}:${p.moduleGudangId}`;
            if (collected && !savedLinkScopes.has(linkScopeKey)) {
              savedLinkScopes.add(linkScopeKey);
              await saveAllKpiModuleLinksTx(tx, {
                owner: ctx.username,
                year: periode,
                gudangId: p.moduleGudangId,
                assessmentId: saved.assessment.id,
                updatedBy: ctx.username,
                existingSmPlan: collected.existingSmPlan,
              });
            }
          }
        },
        KPI_TX_OPTIONS
      );
    }

    if (createdIds.length > 0) {
      await invalidateKpiCaches(prisma);
    }

    return NextResponse.json(
      {
        ok: true,
        createdCount: createdIds.length,
        skippedCount: skippedNames.length,
        firstId: createdIds[0] ?? null,
        createdIds,
        skippedNames,
      },
      { status: 201 }
    );
  } catch (err) {
    return respondError(err);
  }
}
