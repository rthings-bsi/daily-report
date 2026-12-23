import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import { DEFAULT_KPI_SIGNOFF } from '@/lib/kpi';
import {
  buildKpiAssessmentWhere,
  buildKpiModuleRecordWhere,
  canEditKpiMatrix,
  canEditKpiTabs,
  canManageKpiMaster,
  canManageKpiScorecard,
  canPullKpiScorecard,
  ensureDefaultKpiTemplate,
  KPI_OWNER_ALL,
  listKpiAvailableOwners,
  listOfficialKpiDataManagerUsernames,
  resolveKpiAccessScope,
  resolveKpiOwnerFilter,
  resolveKpiWriteGudangId,
  resolveOfficialKpiModuleOwnersByYear,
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
      assessments,
      rawTemplates,
      uploadLogs,
      availableOwners,
      slowMovingByYear,
      setlByYear,
      downtimeSupplyByYear,
      changeBatchByYear,
      pickStageByYear,
      materialQualityByYear,
    ] = await Promise.all([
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
        const [setlAll, setlValid] = await Promise.all([
          prisma.kpiSetlRecord.groupBy({
            by: ['year', 'month'],
            where: setlWhere,
            _count: { id: true },
          }),
          prisma.kpiSetlRecord.groupBy({
            by: ['year'],
            where: { ...setlWhere, isValid: true },
            _count: { id: true },
          }),
        ]);
        const validYearMap = new Map<number, number>();
        for (const v of setlValid) validYearMap.set(v.year, v._count.id);

        const map: Record<number, { months: Set<number>; totalRows: number }> = {};
        for (const g of setlAll) {
          if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0 };
          map[g.year].months.add(g.month);
          map[g.year].totalRows += g._count.id;
        }
        return Object.fromEntries(
          Object.entries(map).map(([yr, v]) => [
            Number(yr),
            {
              monthsCount: v.months.size,
              totalRows: v.totalRows,
              validRows: validYearMap.get(Number(yr)) ?? 0,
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
        const [dsAll, dsOnTime] = await Promise.all([
          prisma.kpiDowntimeSupplyRecord.groupBy({
            by: ['year', 'month'],
            where: dsWhere,
            _count: { id: true },
            _sum: { tungguBahan: true },
          }),
          prisma.kpiDowntimeSupplyRecord.groupBy({
            by: ['year'],
            where: { ...dsWhere, isOnTime: true },
            _count: { id: true },
          }),
        ]);
        const onTimeYearMap = new Map<number, number>();
        for (const v of dsOnTime) onTimeYearMap.set(v.year, v._count.id);

        const map: Record<number, { months: Set<number>; totalRows: number; totalMinutes: number }> =
          {};
        for (const g of dsAll) {
          if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0, totalMinutes: 0 };
          map[g.year].months.add(g.month);
          map[g.year].totalRows += g._count.id;
          map[g.year].totalMinutes += g._sum.tungguBahan ?? 0;
        }
        return Object.fromEntries(
          Object.entries(map).map(([yr, v]) => [
            Number(yr),
            {
              monthsCount: v.months.size,
              totalRows: v.totalRows,
              onTimeRows: onTimeYearMap.get(Number(yr)) ?? 0,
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
        const [cbAll, cbErr, cbGrade] = await Promise.all([
          prisma.kpiChangeBatchRecord.groupBy({
            by: ['year', 'month'],
            where: cbWhere,
            _count: { id: true },
          }),
          prisma.kpiChangeBatchRecord.groupBy({
            by: ['year'],
            where: { ...cbWhere, isChangeBatch: true },
            _count: { id: true },
          }),
          prisma.kpiChangeBatchRecord.groupBy({
            by: ['year'],
            where: { ...cbWhere, changeType: 'change_grade' },
            _count: { id: true },
          }),
        ]);
        const errYearMap = new Map<number, number>();
        for (const e of cbErr) errYearMap.set(e.year, e._count.id);
        const gradeYearMap = new Map<number, number>();
        for (const g of cbGrade) gradeYearMap.set(g.year, g._count.id);

        const map: Record<number, { months: Set<number>; totalRows: number }> = {};
        for (const g of cbAll) {
          if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0 };
          map[g.year].months.add(g.month);
          map[g.year].totalRows += g._count.id;
        }
        return Object.fromEntries(
          Object.entries(map).map(([yr, v]) => [
            Number(yr),
            {
              monthsCount: v.months.size,
              totalRows: v.totalRows,
              changeBatchRows: errYearMap.get(Number(yr)) ?? 0,
              changeGradeRows: gradeYearMap.get(Number(yr)) ?? 0,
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
        const [psAll, psAcc] = await Promise.all([
          prisma.kpiPickStageRecord.groupBy({
            by: ['year', 'month'],
            where: psWhere,
            _count: { id: true },
          }),
          prisma.kpiPickStageRecord.groupBy({
            by: ['year'],
            where: { ...psWhere, isAccurate: true },
            _count: { id: true },
          }),
        ]);
        const accYearMap = new Map<number, number>();
        for (const a of psAcc) accYearMap.set(a.year, a._count.id);

        const map: Record<number, { months: Set<number>; totalRows: number }> = {};
        for (const g of psAll) {
          if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0 };
          map[g.year].months.add(g.month);
          map[g.year].totalRows += g._count.id;
        }
        return Object.fromEntries(
          Object.entries(map).map(([yr, v]) => {
            const accurateRows = accYearMap.get(Number(yr)) ?? 0;
            return [
              Number(yr),
              {
                monthsCount: v.months.size,
                totalRows: v.totalRows,
                accurateRows,
                inaccurateRows: Math.max(0, v.totalRows - accurateRows),
              },
            ];
          })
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
        const [mqAll, mqClosed] = await Promise.all([
          prisma.kpiMaterialQualityRecord.groupBy({
            by: ['year', 'month'],
            where: mqWhere,
            _count: { id: true },
          }),
          prisma.kpiMaterialQualityRecord.groupBy({
            by: ['year'],
            where: { ...mqWhere, isClosed: true },
            _count: { id: true },
          }),
        ]);
        const closedYearMap = new Map<number, number>();
        for (const c of mqClosed) closedYearMap.set(c.year, c._count.id);

        const map: Record<number, { months: Set<number>; totalRows: number }> = {};
        for (const g of mqAll) {
          if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0 };
          map[g.year].months.add(g.month);
          map[g.year].totalRows += g._count.id;
        }
        return Object.fromEntries(
          Object.entries(map).map(([yr, v]) => {
            const closedRows = closedYearMap.get(Number(yr)) ?? 0;
            return [
              Number(yr),
              {
                monthsCount: v.months.size,
                totalRows: v.totalRows,
                closedRows,
                openRows: Math.max(0, v.totalRows - closedRows),
              },
            ];
          })
        );
      })(),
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
      moduleAvailability: {
        slowMoving: slowMovingByYear,
        setl: setlByYear,
        downtimeSupply: downtimeSupplyByYear,
        changeBatch: changeBatchByYear,
        pickStage: pickStageByYear,
        materialQuality: materialQualityByYear,
      },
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

    const gudangScope = resolveKpiWriteGudangId(ctx, body.gudangId, true);
    const moduleGudangId = gudangScope ?? 0;
    const autoPull = canManageKpiScorecard(ctx)
      ? body.autoPullModules !== false && (moduleGudangId > 0 || scope.isGlobal)
      : moduleGudangId > 0 || scope.isGlobal;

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
