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
  ensureDefaultKpiTemplate,
  getKpiSlowMovingPlanForOwner,
  KPI_OWNER_ALL,
  listKpiAvailableOwners,
  resolveKpiAccessScope,
  resolveKpiOwnerFilter,
  resolveKpiWriteGudangId,
  saveKpiModuleLinkForOwnerTx,
  saveKpiSlowMovingPlanForOwnerTx,
  serializeKpiAssessment,
  serializeKpiTemplate,
  upsertKpiAssessmentTx,
} from '@/lib/kpi-server';
import { syncDowntimeSupplyToAssessmentTx } from '@/lib/kpi-downtime-supply-server';
import { syncChangeBatchToAssessmentTx } from '@/lib/kpi-change-batch-server';
import { syncMaterialQualityToAssessmentTx } from '@/lib/kpi-material-quality-server';
import { syncPickStageToAssessmentTx } from '@/lib/kpi-pick-stage-server';
import { syncSetlToAssessmentTx } from '@/lib/kpi-setl-server';
import { syncSlowMovingPlanToAssessmentTx } from '@/lib/kpi-slow-moving-server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    await ensureDefaultKpiTemplate();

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
    const moduleWhere = buildKpiModuleRecordWhere(ctx, undefined, moduleOwner.effectiveOwner);
    const uploadLogWhere = assessmentOwner.isAllOwners
      ? {}
      : { uploadedBy: assessmentOwner.effectiveOwner ?? ctx.username };

    const [assessments, templates, uploadLogs, availableOwners] = await Promise.all([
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
    ]);

    // Check raw data availability across supporting tabs
    let slowMovingByYear: Record<number, { monthsCount: number; totalRows: number }> = {};
    let setlByYear: Record<number, { monthsCount: number; totalRows: number; validRows: number }> = {};
    let downtimeSupplyByYear: Record<
      number,
      { monthsCount: number; totalRows: number; onTimeRows: number; totalMinutes: number }
    > = {};
    let changeBatchByYear: Record<
      number,
      { monthsCount: number; totalRows: number; changeBatchRows: number; changeGradeRows: number }
    > = {};
    let pickStageByYear: Record<
      number,
      { monthsCount: number; totalRows: number; accurateRows: number; inaccurateRows: number }
    > = {};

    if ('kpiSlowMovingRecord' in prisma && prisma.kpiSlowMovingRecord) {
      const smGroups = await prisma.kpiSlowMovingRecord.groupBy({
        by: ['year', 'month'],
        where: moduleWhere,
        _count: { id: true },
      });
      const map: Record<number, { months: Set<number>; totalRows: number }> = {};
      for (const g of smGroups) {
        if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0 };
        map[g.year].months.add(g.month);
        map[g.year].totalRows += g._count.id;
      }
      slowMovingByYear = Object.fromEntries(
        Object.entries(map).map(([yr, v]) => [
          Number(yr),
          { monthsCount: v.months.size, totalRows: v.totalRows },
        ])
      );
    }

    if ('kpiSetlRecord' in prisma && prisma.kpiSetlRecord) {
      const [setlAll, setlValid] = await Promise.all([
        prisma.kpiSetlRecord.groupBy({
          by: ['year', 'month'],
          where: moduleWhere,
          _count: { id: true },
        }),
        prisma.kpiSetlRecord.groupBy({
          by: ['year'],
          where: { ...moduleWhere, isValid: true },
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
      setlByYear = Object.fromEntries(
        Object.entries(map).map(([yr, v]) => [
          Number(yr),
          {
            monthsCount: v.months.size,
            totalRows: v.totalRows,
            validRows: validYearMap.get(Number(yr)) ?? 0,
          },
        ])
      );
    }

    if ('kpiDowntimeSupplyRecord' in prisma && prisma.kpiDowntimeSupplyRecord) {
      const [dsAll, dsOnTime] = await Promise.all([
        prisma.kpiDowntimeSupplyRecord.groupBy({
          by: ['year', 'month'],
          where: moduleWhere,
          _count: { id: true },
          _sum: { tungguBahan: true },
        }),
        prisma.kpiDowntimeSupplyRecord.groupBy({
          by: ['year'],
          where: { ...moduleWhere, isOnTime: true },
          _count: { id: true },
        }),
      ]);
      const onTimeYearMap = new Map<number, number>();
      for (const v of dsOnTime) onTimeYearMap.set(v.year, v._count.id);

      const map: Record<number, { months: Set<number>; totalRows: number; totalMinutes: number }> = {};
      for (const g of dsAll) {
        if (!map[g.year]) map[g.year] = { months: new Set(), totalRows: 0, totalMinutes: 0 };
        map[g.year].months.add(g.month);
        map[g.year].totalRows += g._count.id;
        map[g.year].totalMinutes += g._sum.tungguBahan ?? 0;
      }
      downtimeSupplyByYear = Object.fromEntries(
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
    }

    if ('kpiChangeBatchRecord' in prisma && prisma.kpiChangeBatchRecord) {
      const [cbAll, cbErr, cbGrade] = await Promise.all([
        prisma.kpiChangeBatchRecord.groupBy({
          by: ['year', 'month'],
          where: moduleWhere,
          _count: { id: true },
        }),
        prisma.kpiChangeBatchRecord.groupBy({
          by: ['year'],
          where: { ...moduleWhere, isChangeBatch: true },
          _count: { id: true },
        }),
        prisma.kpiChangeBatchRecord.groupBy({
          by: ['year'],
          where: { ...moduleWhere, changeType: 'change_grade' },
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
      changeBatchByYear = Object.fromEntries(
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
    }

    if ('kpiPickStageRecord' in prisma && prisma.kpiPickStageRecord) {
      const [psAll, psAcc] = await Promise.all([
        prisma.kpiPickStageRecord.groupBy({
          by: ['year', 'month'],
          where: moduleWhere,
          _count: { id: true },
        }),
        prisma.kpiPickStageRecord.groupBy({
          by: ['year'],
          where: { ...moduleWhere, isAccurate: true },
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
      pickStageByYear = Object.fromEntries(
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
    }

    let materialQualityByYear: Record<
      number,
      { monthsCount: number; totalRows: number; closedRows: number; openRows: number }
    > = {};
    if ('kpiMaterialQualityRecord' in prisma && prisma.kpiMaterialQualityRecord) {
      const [mqAll, mqClosed] = await Promise.all([
        prisma.kpiMaterialQualityRecord.groupBy({
          by: ['year', 'month'],
          where: moduleWhere,
          _count: { id: true },
        }),
        prisma.kpiMaterialQualityRecord.groupBy({
          by: ['year'],
          where: { ...moduleWhere, isClosed: true },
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
      materialQualityByYear = Object.fromEntries(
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
    }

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
      canEditTabs: canEditKpiTabs(ctx),
      canManage: canManageKpiScorecard(ctx) || canEditKpiTabs(ctx) || canEditKpiMatrix(ctx),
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

  const permErr =
    requirePermission(ctx, 'kpi') ??
    requirePermission(
      ctx,
      'kpi:manage-scorecard',
      'Forbidden: role Anda tidak memiliki izin membuat Scorecard KPI'
    );
  if (permErr) return permErr;

  try {
    const scope = resolveKpiAccessScope(ctx);
    const defaultTplRow = await ensureDefaultKpiTemplate();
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
        : null) ?? defaultTplRow;
    const tpl = serializeKpiTemplate(tplRow);

    const gudangScope = resolveKpiWriteGudangId(ctx, body.gudangId, true);
    const moduleGudangId = gudangScope ?? 0;
    const autoPull = body.autoPullModules !== false && (moduleGudangId > 0 || scope.isGlobal);

    const signOff = {
      ...tpl.signOff,
      diterima: {
        ...DEFAULT_KPI_SIGNOFF.diterima,
        name: employeeName,
        title: body.jabatan?.trim() || tpl.jabatan,
      },
    };

    const result = await prisma.$transaction(async (tx) => {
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
        entries: [],
        mode: 'merge',
        createdBy: ctx.username,
        restrictCreatedBy: ctx.username,
      });

      let latestAssessment = saved.assessment;

      if (autoPull) {
        const existingSmPlan = await getKpiSlowMovingPlanForOwner(tx, {
          owner: ctx.username,
          year: periode,
          gudangId: moduleGudangId,
        });
        await saveKpiSlowMovingPlanForOwnerTx(tx, {
          owner: ctx.username,
          year: periode,
          gudangId: moduleGudangId,
          baselinePrevYearDecKg: existingSmPlan?.baselinePrevYearDecKg ?? null,
          monthlyPlanKgJson: existingSmPlan?.monthlyPlanKgJson ?? '{}',
          linkedAssessmentId: latestAssessment.id,
          updatedBy: ctx.username,
        });
        const smSynced = await syncSlowMovingPlanToAssessmentTx(tx, {
          year: periode,
          gudangId: moduleGudangId,
          assessmentId: latestAssessment.id,
          ownerUsername: ctx.username,
        });
        if (smSynced) latestAssessment = smSynced;

        await saveKpiModuleLinkForOwnerTx(tx, {
          owner: ctx.username,
          moduleKey: 'setl_timeliness',
          year: periode,
          gudangId: moduleGudangId,
          linkedAssessmentId: latestAssessment.id,
          updatedBy: ctx.username,
        });
        const setlSynced = await syncSetlToAssessmentTx(tx, {
          year: periode,
          gudangId: moduleGudangId,
          assessmentId: latestAssessment.id,
          ownerUsername: ctx.username,
        });
        if (setlSynced) latestAssessment = setlSynced;

        if ('kpiDowntimeSupplyRecord' in tx && tx.kpiDowntimeSupplyRecord) {
          await saveKpiModuleLinkForOwnerTx(tx, {
            owner: ctx.username,
            moduleKey: 'wip_supply',
            year: periode,
            gudangId: moduleGudangId,
            linkedAssessmentId: latestAssessment.id,
            updatedBy: ctx.username,
          });
          const dsSynced = await syncDowntimeSupplyToAssessmentTx(tx, {
            year: periode,
            gudangId: moduleGudangId,
            assessmentId: latestAssessment.id,
            ownerUsername: ctx.username,
          });
          if (dsSynced) latestAssessment = dsSynced;
        }

        if ('kpiChangeBatchRecord' in tx && tx.kpiChangeBatchRecord) {
          await saveKpiModuleLinkForOwnerTx(tx, {
            owner: ctx.username,
            moduleKey: 'change_batch',
            year: periode,
            gudangId: moduleGudangId,
            linkedAssessmentId: latestAssessment.id,
            updatedBy: ctx.username,
          });
          const cbSynced = await syncChangeBatchToAssessmentTx(tx, {
            year: periode,
            gudangId: moduleGudangId,
            assessmentId: latestAssessment.id,
            ownerUsername: ctx.username,
          });
          if (cbSynced) latestAssessment = cbSynced;
        }

        if ('kpiPickStageRecord' in tx && tx.kpiPickStageRecord) {
          await saveKpiModuleLinkForOwnerTx(tx, {
            owner: ctx.username,
            moduleKey: 'pick_stage',
            year: periode,
            gudangId: moduleGudangId,
            linkedAssessmentId: latestAssessment.id,
            updatedBy: ctx.username,
          });
          const psSynced = await syncPickStageToAssessmentTx(tx, {
            year: periode,
            gudangId: moduleGudangId,
            assessmentId: latestAssessment.id,
            ownerUsername: ctx.username,
          });
          if (psSynced) latestAssessment = psSynced;
        }

        if ('kpiMaterialQualityRecord' in tx && tx.kpiMaterialQualityRecord) {
          await saveKpiModuleLinkForOwnerTx(tx, {
            owner: ctx.username,
            moduleKey: 'material_quality',
            year: periode,
            gudangId: moduleGudangId,
            linkedAssessmentId: latestAssessment.id,
            updatedBy: ctx.username,
          });
          const mqSynced = await syncMaterialQualityToAssessmentTx(tx, {
            year: periode,
            gudangId: moduleGudangId,
            assessmentId: latestAssessment.id,
            ownerUsername: ctx.username,
          });
          if (mqSynced) latestAssessment = mqSynced;
        }
      }

      return latestAssessment;
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return respondError(err);
  }
}
