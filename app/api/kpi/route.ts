import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { DEFAULT_KPI_SIGNOFF } from '@/lib/kpi';
import {
  buildKpiAssessmentWhere,
  buildKpiModuleAvailabilityCacheKey,
  buildKpiModuleRecordWhere,
  canEditKpiMatrix,
  canEditKpiTabs,
  canManageKpiMaster,
  canManageKpiScorecard,
  canPullKpiScorecard,
  ensureDefaultKpiTemplate,
  getCachedKpiModuleAvailability,
  KPI_OWNER_ALL,
  listKpiAvailableOwners,
  listOfficialKpiDataManagerUsernames,
  resolveKpiAccessScope,
  resolveKpiOwnerFilter,
  resolveKpiWriteGudangId,
  resolveOfficialKpiModuleOwnersByYear,
  setCachedKpiModuleAvailability,
  KPI_TX_OPTIONS,
  serializeKpiAssessment,
  serializeKpiTemplate,
  upsertKpiAssessmentTx,
  type KpiModuleAvailability,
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

    const scope = resolveKpiAccessScope(ctx);
    const assessmentOwner = resolveKpiOwnerFilter(ctx, ownerParam, true);
    const moduleOwner = resolveKpiOwnerFilter(ctx, ownerParam, false);
    const extraWhere: Record<string, unknown> = {};
    if (periodeParam) {
      const yr = parseInt(periodeParam, 10);
      if (Number.isFinite(yr)) extraWhere.periode = yr;
    }
    if (deptParam) {
      extraWhere.department = deptParam;
    }
    const where = buildKpiAssessmentWhere(ctx, extraWhere, ownerParam, true);
    const isDataManager = canEditKpiTabs(ctx);
    const moduleWhere = buildKpiModuleRecordWhere(ctx, undefined, moduleOwner.effectiveOwner);
    const moduleGudangWhere = { ...moduleWhere };
    delete moduleGudangWhere.uploadedBy;
    const uploadLogWhere = assessmentOwner.isAllOwners
      ? {}
      : { uploadedBy: assessmentOwner.effectiveOwner ?? ctx.username };

    const availabilityCacheKey = buildKpiModuleAvailabilityCacheKey({
      isDataManager,
      effectiveOwner: moduleOwner.effectiveOwner ?? ctx.username,
      gudangWhere: moduleGudangWhere,
    });
    const cachedAvailability = getCachedKpiModuleAvailability(availabilityCacheKey);

    const loadModuleAvailability = async (): Promise<KpiModuleAvailability> => {
      if (cachedAvailability) return cachedAvailability;
      // Non-manager users (warehouse operators) read availability from official KPI data managers (one winner per year)
      const managerUsernames = isDataManager
        ? []
        : await listOfficialKpiDataManagerUsernames(prisma);
      const buildAvailabilityWhere = async (
        modelProp:
          | 'kpiSlowMovingRecord'
          | 'kpiSetlRecord'
          | 'kpiDowntimeSupplyRecord'
          | 'kpiChangeBatchRecord'
          | 'kpiPickStageRecord'
          | 'kpiMaterialQualityRecord'
      ): Promise<Record<string, unknown> | null> => {
        if (isDataManager) return moduleWhere;
        if (managerUsernames.length === 0) return null;
        const ownersByYear = await resolveOfficialKpiModuleOwnersByYear(prisma, {
          modelProp,
          gudangWhere: moduleGudangWhere,
          managerUsernames,
        });
        if (ownersByYear.size === 0) return null;
        return {
          ...moduleGudangWhere,
          OR: Array.from(ownersByYear.entries()).map(([yr, owner]) => ({
            year: yr,
            uploadedBy: owner,
          })),
        };
      };

      const [
        slowMoving,
        setl,
        downtimeSupply,
        changeBatch,
        pickStage,
        materialQuality,
      ] = await Promise.all([
        (async (): Promise<Record<number, { monthsCount: number; totalRows: number }>> => {
          if (!('kpiSlowMovingRecord' in prisma) || !prisma.kpiSlowMovingRecord) return {};
          const smWhere = await buildAvailabilityWhere('kpiSlowMovingRecord');
          if (!smWhere) return {};
          const smGroups = await prisma.kpiSlowMovingRecord.groupBy({
            by: ['year', 'month'],
            where: smWhere,
            _count: { id: true },
          });
          const map: Record<number, { months: Set<number>; totalRows: number }> = {};
          for (const g of smGroups) {
            if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0 };
            map[g.year].months.add(g.month);
            map[g.year].totalRows += g._count.id;
          }
          return Object.fromEntries(
            Object.entries(map).map(([yr, v]) => [
              Number(yr),
              { monthsCount: v.months.size, totalRows: v.totalRows },
            ])
          );
        })(),
        (async (): Promise<
          Record<number, { monthsCount: number; totalRows: number; validRows: number }>
        > => {
          if (!('kpiSetlRecord' in prisma) || !prisma.kpiSetlRecord) return {};
          const setlWhere = await buildAvailabilityWhere('kpiSetlRecord');
          if (!setlWhere) return {};
          const setlGroups = await prisma.kpiSetlRecord.groupBy({
            by: ['year', 'month', 'isValid'],
            where: setlWhere,
            _count: { id: true },
          });
          const map: Record<number, { months: Set<number>; totalRows: number; validRows: number }> =
            {};
          for (const g of setlGroups) {
            if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0, validRows: 0 };
            map[g.year].months.add(g.month);
            map[g.year].totalRows += g._count.id;
            if (g.isValid) map[g.year].validRows += g._count.id;
          }
          return Object.fromEntries(
            Object.entries(map).map(([yr, v]) => [
              Number(yr),
              {
                monthsCount: v.months.size,
                totalRows: v.totalRows,
                validRows: v.validRows,
              },
            ])
          );
        })(),
        (async (): Promise<
          Record<
            number,
            { monthsCount: number; totalRows: number; onTimeRows: number; totalMinutes: number }
          >
        > => {
          if (!('kpiDowntimeSupplyRecord' in prisma) || !prisma.kpiDowntimeSupplyRecord) return {};
          const dsWhere = await buildAvailabilityWhere('kpiDowntimeSupplyRecord');
          if (!dsWhere) return {};
          const dsGroups = await prisma.kpiDowntimeSupplyRecord.groupBy({
            by: ['year', 'month', 'isOnTime'],
            where: dsWhere,
            _count: { id: true },
            _sum: { tungguBahan: true },
          });
          const map: Record<
            number,
            { months: Set<number>; totalRows: number; onTimeRows: number; totalMinutes: number }
          > = {};
          for (const g of dsGroups) {
            if (!map[g.year]) {
              map[g.year] = { months: new Set(), totalRows: 0, onTimeRows: 0, totalMinutes: 0 };
            }
            map[g.year].months.add(g.month);
            map[g.year].totalRows += g._count.id;
            if (g.isOnTime) map[g.year].onTimeRows += g._count.id;
            map[g.year].totalMinutes += g._sum.tungguBahan ?? 0;
          }
          return Object.fromEntries(
            Object.entries(map).map(([yr, v]) => [
              Number(yr),
              {
                monthsCount: v.months.size,
                totalRows: v.totalRows,
                onTimeRows: v.onTimeRows,
                totalMinutes: Math.round(v.totalMinutes * 100) / 100,
              },
            ])
          );
        })(),
        (async (): Promise<
          Record<
            number,
            {
              monthsCount: number;
              totalRows: number;
              changeBatchRows: number;
              changeGradeRows: number;
            }
          >
        > => {
          if (!('kpiChangeBatchRecord' in prisma) || !prisma.kpiChangeBatchRecord) return {};
          const cbWhere = await buildAvailabilityWhere('kpiChangeBatchRecord');
          if (!cbWhere) return {};
          const cbGroups = await prisma.kpiChangeBatchRecord.groupBy({
            by: ['year', 'month', 'isChangeBatch', 'changeType'],
            where: cbWhere,
            _count: { id: true },
          });
          const map: Record<
            number,
            {
              months: Set<number>;
              totalRows: number;
              changeBatchRows: number;
              changeGradeRows: number;
            }
          > = {};
          for (const g of cbGroups) {
            if (!map[g.year]) {
              map[g.year] = {
                months: new Set(),
                totalRows: 0,
                changeBatchRows: 0,
                changeGradeRows: 0,
              };
            }
            map[g.year].months.add(g.month);
            map[g.year].totalRows += g._count.id;
            if (g.isChangeBatch) map[g.year].changeBatchRows += g._count.id;
            if (g.changeType === 'change_grade') map[g.year].changeGradeRows += g._count.id;
          }
          return Object.fromEntries(
            Object.entries(map).map(([yr, v]) => [
              Number(yr),
              {
                monthsCount: v.months.size,
                totalRows: v.totalRows,
                changeBatchRows: v.changeBatchRows,
                changeGradeRows: v.changeGradeRows,
              },
            ])
          );
        })(),
        (async (): Promise<
          Record<
            number,
            { monthsCount: number; totalRows: number; accurateRows: number; inaccurateRows: number }
          >
        > => {
          if (!('kpiPickStageRecord' in prisma) || !prisma.kpiPickStageRecord) return {};
          const psWhere = await buildAvailabilityWhere('kpiPickStageRecord');
          if (!psWhere) return {};
          const psGroups = await prisma.kpiPickStageRecord.groupBy({
            by: ['year', 'month', 'isAccurate'],
            where: psWhere,
            _count: { id: true },
          });
          const map: Record<
            number,
            { months: Set<number>; totalRows: number; accurateRows: number }
          > = {};
          for (const g of psGroups) {
            if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0, accurateRows: 0 };
            map[g.year].months.add(g.month);
            map[g.year].totalRows += g._count.id;
            if (g.isAccurate) map[g.year].accurateRows += g._count.id;
          }
          return Object.fromEntries(
            Object.entries(map).map(([yr, v]) => [
              Number(yr),
              {
                monthsCount: v.months.size,
                totalRows: v.totalRows,
                accurateRows: v.accurateRows,
                inaccurateRows: Math.max(0, v.totalRows - v.accurateRows),
              },
            ])
          );
        })(),
        (async (): Promise<
          Record<
            number,
            { monthsCount: number; totalRows: number; closedRows: number; openRows: number }
          >
        > => {
          if (!('kpiMaterialQualityRecord' in prisma) || !prisma.kpiMaterialQualityRecord) return {};
          const mqWhere = await buildAvailabilityWhere('kpiMaterialQualityRecord');
          if (!mqWhere) return {};
          const mqGroups = await prisma.kpiMaterialQualityRecord.groupBy({
            by: ['year', 'month', 'isClosed'],
            where: mqWhere,
            _count: { id: true },
          });
          const map: Record<
            number,
            { months: Set<number>; totalRows: number; closedRows: number }
          > = {};
          for (const g of mqGroups) {
            if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0, closedRows: 0 };
            map[g.year].months.add(g.month);
            map[g.year].totalRows += g._count.id;
            if (g.isClosed) map[g.year].closedRows += g._count.id;
          }
          return Object.fromEntries(
            Object.entries(map).map(([yr, v]) => [
              Number(yr),
              {
                monthsCount: v.months.size,
                totalRows: v.totalRows,
                closedRows: v.closedRows,
                openRows: Math.max(0, v.totalRows - v.closedRows),
              },
            ])
          );
        })(),
      ]);

      const data: KpiModuleAvailability = {
        slowMoving,
        setl,
        downtimeSupply,
        changeBatch,
        pickStage,
        materialQuality,
      };
      setCachedKpiModuleAvailability(availabilityCacheKey, data);
      return data;
    };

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
        loadModuleAvailability(),
      ]);

    const templates =
      rawTemplates.length > 0 ? rawTemplates : [await ensureDefaultKpiTemplate()];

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

    const signOff = {
      ...tpl.signOff,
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
