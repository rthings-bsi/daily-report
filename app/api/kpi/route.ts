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
  buildKpiAssessmentWhere,
  canEditKpiMatrix,
  canEditKpiTabs,
  canManageKpiMaster,
  canManageKpiScorecard,
  canPullKpiScorecard,
  ensureDefaultKpiTemplate,
  ensureOperatorKpiTemplate,
  KPI_OWNER_ALL,
  listKpiAvailableOwners,
  loadKpiModuleAvailability,
  resolveKpiAccessScope,
  resolveKpiOwnerFilter,
  resolveKpiWriteGudangId,
  KPI_TX_OPTIONS,
  serializeKpiAssessment,
  serializeKpiTemplate,
  upsertKpiAssessmentTx,
} from '@/lib/kpi-server';
import { collectAllKpiModulesData, saveAllKpiModuleLinksTx } from '@/lib/kpi-pull-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const periodeParam = searchParams.get('periode');
    const deptParam = searchParams.get('department');
    const ownerParam = searchParams.get('owner');

    const includeAvailability = searchParams.get('includeAvailability') === '1';
    const scope = resolveKpiAccessScope(ctx);
    const assessmentOwner = resolveKpiOwnerFilter(ctx, ownerParam, true);
    const extraWhere: Record<string, unknown> = {};
    if (periodeParam) {
      const yr = parseInt(periodeParam, 10);
      if (Number.isFinite(yr)) extraWhere.periode = yr;
    }
    if (deptParam) {
      extraWhere.department = deptParam;
    }
    const where = buildKpiAssessmentWhere(ctx, extraWhere, ownerParam, true);
    const uploadLogWhere = assessmentOwner.isAllOwners
      ? {}
      : { uploadedBy: assessmentOwner.effectiveOwner ?? ctx.username };

    // Keep critical path fast (~100ms): heavy raw-table availability lives on GET /api/kpi/availability
    const [assessments, rawTemplates, uploadLogs, availableOwners, moduleAvailability] =
      await Promise.all([
        prisma.kpiAssessment.findMany({
          where,
          include: {
            entries: { orderBy: [{ month: 'asc' }] },
          },
          orderBy: [{ periode: 'desc' }, { avgScore: 'desc' }, { employeeName: 'asc' }],
        }),
        prisma.kpiTemplate.findMany({
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        }),
        prisma.kpiUploadLog.findMany({
          where: uploadLogWhere,
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        scope.isGlobal ? listKpiAvailableOwners(ctx) : Promise.resolve([] as string[]),
        includeAvailability ? loadKpiModuleAvailability(ctx, ownerParam) : Promise.resolve(null),
      ]);

    let templates =
      rawTemplates.length > 0 ? rawTemplates : [await ensureDefaultKpiTemplate()];
    if (await ensureOperatorKpiTemplate()) {
      templates = await prisma.kpiTemplate.findMany({
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });
    }

    return NextResponse.json({
      assessments: assessments.map(serializeKpiAssessment),
      templates: templates.map(serializeKpiTemplate),
      uploadLogs: uploadLogs.map((l) => ({
        ...l,
        createdAt: l.createdAt.toISOString(),
      })),
      moduleAvailability,
      canEditMatrix: canEditKpiMatrix(ctx),
      canManageScorecard: canManageKpiScorecard(ctx),
      canPullScorecard: canPullKpiScorecard(ctx),
      canEditTabs: canEditKpiTabs(ctx),
      canManage:
        canManageKpiScorecard(ctx) ||
        canPullKpiScorecard(ctx) ||
        canEditKpiTabs(ctx) ||
        canEditKpiMatrix(ctx),
      canManageTemplates: canManageKpiMaster(ctx),
      isGlobalScope: scope.isGlobal,
      currentUsername: ctx.username,
      effectiveOwner: assessmentOwner.isAllOwners
        ? KPI_OWNER_ALL
        : (assessmentOwner.effectiveOwner ?? ctx.username),
      availableOwners,
      allowedGudangs: scope.allowedGudangs,
      lockedGudangId:
        scope.allowedGudangs && scope.allowedGudangs.length === 1
          ? scope.allowedGudangs[0]
          : null,
    });
  } catch (err) {
    return respondError(err);
  }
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
    const body = (await req.json()) as {
      employeeName?: string;
      absentNo?: string;
      periode?: number;
      division?: string;
      department?: string;
      jabatan?: string;
      area?: string;
      gudangId?: number | null;
      templateId?: string;
      autoPullModules?: boolean;
    };

    const employeeName = body.employeeName?.trim();
    if (!employeeName) {
      throw new ApiError(400, 'Nama Karyawan / Scorecard wajib diisi');
    }

    const periode =
      typeof body.periode === 'number' && Number.isInteger(body.periode) && body.periode >= 2020
        ? body.periode
        : new Date().getFullYear();

    const tplRow =
      (body.templateId
        ? await prisma.kpiTemplate.findUnique({ where: { id: body.templateId } })
        : null) ?? (await ensureDefaultKpiTemplate());
    const tpl = serializeKpiTemplate(tplRow);

    const isCombinedMerger =
      ctx.roleScope === 'merger' &&
      Array.isArray(scope.allowedGudangs) &&
      scope.allowedGudangs.length > 1 &&
      (body.gudangId === null || body.gudangId === undefined || body.gudangId === 0);
    const gudangScope = isCombinedMerger
      ? null
      : resolveKpiWriteGudangId(ctx, body.gudangId, true);
    const moduleGudangId = isCombinedMerger ? 0 : (gudangScope ?? 0);
    const moduleGudangIds = isCombinedMerger ? scope.allowedGudangs! : undefined;
    const canAutoPullScope = moduleGudangId > 0 || Boolean(moduleGudangIds?.length) || scope.isGlobal;
    const autoPull = canManageKpiScorecard(ctx)
      ? body.autoPullModules !== false && canAutoPullScope
      : canAutoPullScope;

    let resolvedArea = body.area?.trim() || '';
    if (!resolvedArea && gudangScope === null && !moduleGudangIds?.length) {
      const empMatch = await prisma.kpiEmployee.findFirst({
        where: body.absentNo?.trim()
          ? { absentNo: body.absentNo.trim() }
          : { name: employeeName },
        select: { area: true },
      });
      if (empMatch?.area) resolvedArea = empMatch.area;
    }

    const supSetting = await prisma.systemSetting.findUnique({
      where: { key: KPI_AREA_SUPERVISORS_SETTING_KEY },
    });
    const supMap = normalizeAreaSupervisorMap(
      supSetting?.value ? JSON.parse(supSetting.value) : {}
    );
    const areaSupervisor = resolveAreaSupervisor(supMap, {
      area: resolvedArea,
      gudangId: gudangScope,
      gudangIds: moduleGudangIds,
    });

    const signOff = {
      ...tpl.signOff,
      ...(areaSupervisor
        ? {
            dibuat: {
              label: tpl.signOff.dibuat?.label || DEFAULT_KPI_SIGNOFF.dibuat.label,
              name: areaSupervisor.name,
              title: areaSupervisor.title || DEFAULT_KPI_SIGNOFF.dibuat.title,
            },
          }
        : {}),
      diterima: {
        ...DEFAULT_KPI_SIGNOFF.diterima,
        name: employeeName,
        title: body.jabatan?.trim() || tpl.jabatan,
      },
    };

    const collected = autoPull
      ? await collectAllKpiModulesData(prisma, {
          owner: ctx.username,
          year: periode,
          gudangId: moduleGudangId,
          gudangIds: moduleGudangIds,
          indicators: tpl.indicators,
          useOfficialDataSource: !canEditKpiTabs(ctx),
        })
      : null;

    const result = await prisma.$transaction(
      async (tx) => {
        const saved = await upsertKpiAssessmentTx(tx, {
          templateId: tpl.id,
          employeeName,
          absentNo: body.absentNo?.trim() ?? '',
          periode,
          division: body.division?.trim() || tpl.division,
          department: body.department?.trim() || tpl.department,
          jabatan: body.jabatan?.trim() || tpl.jabatan,
          gudangId: gudangScope,
          formNo: tpl.formNo,
          revision: tpl.revision,
          sourceType: 'manual',
          sourceFileName: null,
          indicators: tpl.indicators,
          gradeScale: tpl.gradeScale,
          signOff,
          entries: collected?.entries ?? [],
          mode: 'merge',
          createdBy: ctx.username,
          restrictCreatedBy: ctx.username,
        });

        if (collected) {
          await saveAllKpiModuleLinksTx(tx, {
            owner: ctx.username,
            year: periode,
            gudangId: moduleGudangId,
            assessmentId: saved.assessment.id,
            updatedBy: ctx.username,
            existingSmPlan: collected.existingSmPlan,
          });
        }

        return saved.assessment;
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return respondError(err);
  }
}
