import type { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { ApiError, hasPermission, requirePermission, requireUserContext, respondError, type UserContext } from './api-helpers';
import { prisma } from './db';
import {
  computeAssessmentSummary,
  DEFAULT_KPI_GRADE_SCALE,
  DEFAULT_KPI_INDICATORS,
  DEFAULT_KPI_SIGNOFF,
  DEFAULT_KPI_TEMPLATE_META,
  OPERATOR_KPI_INDICATORS,
  OPERATOR_KPI_TEMPLATE_META,
  OPERATOR_LOADING_KPI_INDICATORS,
  OPERATOR_LOADING_KPI_TEMPLATE_META,
  evaluateKpiEntry,
  normalizeKpiSignOff,
  type KpiComputedEntry,
  type KpiGradeThreshold,
  type KpiIndicatorRule,
  type KpiMonthlyEntryInput,
  type KpiMonthlySummaryItem,
  type KpiSignOffConfig,
  type KpiTierName,
  type KpiTierScore,
} from './kpi';

export interface SerializedKpiTemplate {
  id: string;
  code: string;
  name: string;
  formNo: string;
  revision: string;
  division: string;
  department: string;
  jabatan: string;
  description: string | null;
  isDefault: boolean;
  gradeScale: KpiGradeThreshold[];
  indicators: KpiIndicatorRule[];
  signOff: KpiSignOffConfig;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedKpiAssessment {
  id: string;
  templateId: string | null;
  periode: number;
  employeeName: string;
  absentNo: string;
  jabatan: string;
  division: string;
  department: string;
  gudangId: number | null;
  formNo: string;
  revision: string;
  sourceType: string;
  sourceFileName: string | null;
  indicators: KpiIndicatorRule[];
  gradeScale: KpiGradeThreshold[];
  signOff: KpiSignOffConfig;
  avgScore: number;
  finalGrade: string;
  activeMonths: number;
  monthlySummary: KpiMonthlySummaryItem[];
  entries: KpiComputedEntry[];
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export const KPI_OWNER_ALL = '__all__';

export const KPI_TX_OPTIONS = {
  timeout: 60000,
  maxWait: 10000,
} as const;

export const KPI_INSERT_CHUNK_SIZE = process.env.DATABASE_URL?.startsWith('file:') ? 75 : 500;

export interface KpiAccessScope {
  isGlobal: boolean;
  allowedGudangs: number[] | null;
}

/** Resolve which warehouses a user can access in KPI (`null` = all warehouses / global). */
export function resolveKpiAccessScope(ctx: UserContext): KpiAccessScope {
  if (ctx.isAdmin || ctx.roleScope === 'global') {
    return { isGlobal: true, allowedGudangs: null };
  }
  if (ctx.roleScope === 'merger' && Array.isArray(ctx.mergerGudangIds)) {
    const ids = Array.from(
      new Set(
        ctx.mergerGudangIds.filter(
          (id) => Number.isInteger(id) && id >= 1 && id <= 14
        )
      )
    ).sort((a, b) => a - b);
    return { isGlobal: false, allowedGudangs: ids };
  }
  if (ctx.gudangId && Number.isInteger(ctx.gudangId) && ctx.gudangId >= 1 && ctx.gudangId <= 14) {
    return { isGlobal: false, allowedGudangs: [ctx.gudangId] };
  }
  return { isGlobal: false, allowedGudangs: [] };
}

/** Resolve effective owner username filter. Non-global roles are always pinned to self; global defaults to self unless overridden. */
export function resolveKpiOwnerFilter(
  ctx: UserContext,
  requestedOwner?: string | null,
  allowAll = false
): { effectiveOwner: string | null; isAllOwners: boolean } {
  const scope = resolveKpiAccessScope(ctx);
  if (!scope.isGlobal) {
    return { effectiveOwner: ctx.username, isAllOwners: false };
  }
  const clean = (requestedOwner ?? '').trim();
  if (allowAll && clean === KPI_OWNER_ALL) {
    return { effectiveOwner: null, isAllOwners: true };
  }
  if (clean && clean !== KPI_OWNER_ALL) {
    return { effectiveOwner: clean, isAllOwners: false };
  }
  return { effectiveOwner: ctx.username, isAllOwners: false };
}

export function canEditKpiMatrix(ctx: UserContext): boolean {
  return ctx.isAdmin || hasPermission(ctx, 'kpi:edit-matrix');
}

export function canManageKpiScorecard(ctx: UserContext): boolean {
  return ctx.isAdmin || hasPermission(ctx, 'kpi:manage-scorecard');
}

export function canPullKpiScorecard(ctx: UserContext): boolean {
  return (
    ctx.isAdmin ||
    hasPermission(ctx, 'kpi:pull-scorecard') ||
    hasPermission(ctx, 'kpi:manage-scorecard')
  );
}

export function canEditKpiTabs(ctx: UserContext): boolean {
  return ctx.isAdmin || hasPermission(ctx, 'kpi:edit-tabs');
}

export function canManageKpiMaster(ctx: UserContext): boolean {
  return ctx.isAdmin || hasPermission(ctx, 'kpi:manage-master');
}

export function canManageKpiData(ctx: UserContext): boolean {
  return canEditKpiTabs(ctx);
}

export function buildKpiAssessmentWhere(
  ctx: UserContext,
  extra?: Record<string, unknown>,
  requestedOwner?: string | null,
  allowAll = false
): Record<string, unknown> {
  const scope = resolveKpiAccessScope(ctx);
  const owner = resolveKpiOwnerFilter(ctx, requestedOwner, allowAll);
  const base: Record<string, unknown> = { ...(extra ?? {}) };

  if (scope.isGlobal) {
    if (!owner.isAllOwners && owner.effectiveOwner) {
      base.createdBy = owner.effectiveOwner;
    }
    return base;
  }

  base.createdBy = ctx.username;
  if (scope.allowedGudangs && scope.allowedGudangs.length > 0) {
    if (ctx.roleScope === 'merger' && scope.allowedGudangs.length > 1) {
      base.AND = [
        { OR: [{ gudangId: { in: scope.allowedGudangs } }, { gudangId: null }] },
      ];
      return base;
    }
    base.gudangId =
      scope.allowedGudangs.length === 1
        ? scope.allowedGudangs[0]
        : { in: scope.allowedGudangs };
    return base;
  }
  // Fail-closed: non-global user with no assigned warehouse sees only self-created unscoped items
  base.gudangId = null;
  return base;
}

export function buildKpiModuleRecordWhere(
  ctx: UserContext,
  extra?: Record<string, unknown>,
  requestedOwner?: string | null
): Record<string, unknown> {
  const scope = resolveKpiAccessScope(ctx);
  // Raw supporting module queries always pin to a single owner (never '__all__') to prevent doubling
  const { effectiveOwner } = resolveKpiOwnerFilter(ctx, requestedOwner, false);
  const base: Record<string, unknown> = {
    ...(extra ?? {}),
    uploadedBy: effectiveOwner ?? ctx.username,
  };
  if (scope.isGlobal) return base;
  if (scope.allowedGudangs && scope.allowedGudangs.length > 0) {
    base.gudangId =
      scope.allowedGudangs.length === 1
        ? scope.allowedGudangs[0]
        : { in: scope.allowedGudangs };
    return base;
  }
  base.gudangId = -1;
  return base;
}

export function assertKpiAssessmentAccess(
  ctx: UserContext,
  row: { gudangId: number | null; createdBy: string | null }
): void {
  const scope = resolveKpiAccessScope(ctx);
  if (scope.isGlobal) return;
  if (row.createdBy !== ctx.username) {
    throw new ApiError(403, 'Forbidden: scorecard KPI ini milik pengguna lain');
  }
  if (scope.allowedGudangs && scope.allowedGudangs.length > 0) {
    if (row.gudangId !== null && scope.allowedGudangs.includes(row.gudangId)) {
      return;
    }
    if (row.gudangId === null && ctx.roleScope === 'merger' && scope.allowedGudangs.length > 1) {
      return;
    }
    throw new ApiError(403, 'Forbidden: scorecard KPI berada di luar cakupan gudang Anda');
  }
  if (row.gudangId === null) {
    return;
  }
  throw new ApiError(403, 'Forbidden: scorecard KPI ini milik pengguna atau gudang lain');
}

export function resolveKpiWriteGudangId(
  ctx: UserContext,
  requestedGudangId: number | null | undefined,
  allowMergerDefault = true
): number | null {
  const scope = resolveKpiAccessScope(ctx);
  const cleanReq =
    typeof requestedGudangId === 'number' &&
    Number.isInteger(requestedGudangId) &&
    requestedGudangId >= 1 &&
    requestedGudangId <= 14
      ? requestedGudangId
      : null;

  if (scope.isGlobal) return cleanReq;

  const allowed = scope.allowedGudangs ?? [];
  if (allowed.length === 0) {
    if (cleanReq !== null) {
      throw new ApiError(403, 'Forbidden: akun Anda belum terikat ke gudang PIC');
    }
    return null;
  }

  if (cleanReq !== null) {
    if (!allowed.includes(cleanReq)) {
      throw new ApiError(
        403,
        `Forbidden: akses KPI Anda dibatasi untuk Gudang ${allowed.join(', ')}`
      );
    }
    return cleanReq;
  }

  if (allowed.length === 1) return allowed[0];
  if (allowMergerDefault) return allowed[0];
  throw new ApiError(
    400,
    `Pilih target gudang spesifik sesuai cakupan akses Anda (Gudang ${allowed.join(', ')})`
  );
}

export interface KpiModuleQueryScope {
  isGlobal: boolean;
  allowedGudangs: number[] | null;
  effectiveGudangId: number;
  gudangIdsForSync?: number[];
  gudangWhere: Record<string, unknown>;
}

export function resolveKpiModuleQueryScope(
  ctx: UserContext,
  requestedGudangId: number
): KpiModuleQueryScope {
  const scope = resolveKpiAccessScope(ctx);
  const cleanReq =
    Number.isInteger(requestedGudangId) && requestedGudangId >= 1 && requestedGudangId <= 14
      ? requestedGudangId
      : 0;

  if (scope.isGlobal) {
    return {
      isGlobal: true,
      allowedGudangs: null,
      effectiveGudangId: cleanReq,
      gudangWhere: cleanReq > 0 ? { gudangId: cleanReq } : {},
    };
  }

  const allowed = scope.allowedGudangs ?? [];
  if (allowed.length === 0) {
    return {
      isGlobal: false,
      allowedGudangs: [],
      effectiveGudangId: -1,
      gudangWhere: { gudangId: -1 },
    };
  }

  if (allowed.length === 1) {
    const gId = allowed[0];
    return {
      isGlobal: false,
      allowedGudangs: allowed,
      effectiveGudangId: gId,
      gudangWhere: { gudangId: gId },
    };
  }

  if (cleanReq > 0 && allowed.includes(cleanReq)) {
    return {
      isGlobal: false,
      allowedGudangs: allowed,
      effectiveGudangId: cleanReq,
      gudangIdsForSync: [cleanReq],
      gudangWhere: { gudangId: cleanReq },
    };
  }

  return {
    isGlobal: false,
    allowedGudangs: allowed,
    effectiveGudangId: 0,
    gudangIdsForSync: allowed,
    gudangWhere: { gudangId: { in: allowed } },
  };
}

export function scopeUploadedModuleRows<T extends { gudangId: number | null }>(
  ctx: UserContext,
  rows: T[],
  moduleLabel: string
): { rows: T[]; warnings: string[]; skippedOtherGudang: number } {
  const scope = resolveKpiAccessScope(ctx);
  if (scope.isGlobal) {
    return { rows, warnings: [], skippedOtherGudang: 0 };
  }

  const allowed = scope.allowedGudangs ?? [];
  if (allowed.length === 0) {
    throw new ApiError(
      403,
      'Forbidden: akun Anda belum terikat ke gudang PIC untuk mengupload data pendukung KPI.'
    );
  }

  let skippedOtherGudang = 0;
  let hasExplicitOtherGudang = false;
  for (const r of rows) {
    if (r.gudangId !== null && !allowed.includes(r.gudangId)) {
      hasExplicitOtherGudang = true;
      break;
    }
  }

  const scoped: T[] = [];
  for (const r of rows) {
    if (r.gudangId !== null) {
      if (allowed.includes(r.gudangId)) {
        scoped.push(r);
      } else {
        skippedOtherGudang++;
      }
      continue;
    }
    // Single-gudang file with blank/unmapped row belongs to the uploader's warehouse unless multi-warehouse rows were present
    if (allowed.length === 1 && !hasExplicitOtherGudang) {
      scoped.push({ ...r, gudangId: allowed[0] });
    } else {
      skippedOtherGudang++;
    }
  }

  if (scoped.length === 0) {
    throw new ApiError(
      400,
      `Tidak ada baris data ${moduleLabel} yang sesuai cakupan akses Anda (Gudang ${allowed.join(', ')}).${
        skippedOtherGudang > 0 ? ` (${skippedOtherGudang} baris di luar gudang Anda diabaikan)` : ''
      }`
    );
  }

  const warnings: string[] = [];
  if (skippedOtherGudang > 0) {
    warnings.push(
      `${skippedOtherGudang} baris di luar cakupan gudang Anda (Gudang ${allowed.join(', ')}) otomatis dilewati.`
    );
  }

  return { rows: scoped, warnings, skippedOtherGudang };
}

export const KPI_NO_OFFICIAL_OWNER = '__no_official_owner__';

export type KpiModuleModelKey =
  | 'kpiSlowMovingRecord'
  | 'kpiSetlRecord'
  | 'kpiDowntimeSupplyRecord'
  | 'kpiChangeBatchRecord'
  | 'kpiPickStageRecord'
  | 'kpiMaterialQualityRecord';

type KpiModuleDelegateLike = {
  groupBy: (args: Record<string, unknown>) => Promise<
    Array<{
      year?: number;
      uploadedBy: string | null;
      _max?: { createdAt?: Date | null };
    }>
  >;
};

function getKpiModuleDelegate(
  client: PrismaLike,
  modelProp: KpiModuleModelKey
): KpiModuleDelegateLike | null {
  const rec = client as unknown as Record<string, unknown>;
  const delegate = rec[modelProp];
  if (!delegate || typeof delegate !== 'object') return null;
  return delegate as KpiModuleDelegateLike;
}

const KPI_CACHE_TTL_MS = 60_000;
const KPI_AVAIL_SNAPSHOT_TTL_MS = 5 * 60_000;
const KPI_AVAIL_SNAPSHOT_PREFIX = 'kpi_avail_snap:';

export interface KpiModuleAvailability {
  slowMoving: Record<number, { monthsCount: number; totalRows: number }>;
  setl: Record<number, { monthsCount: number; totalRows: number; validRows: number }>;
  downtimeSupply: Record<
    number,
    { monthsCount: number; totalRows: number; onTimeRows: number; totalMinutes: number }
  >;
  changeBatch: Record<
    number,
    {
      monthsCount: number;
      totalRows: number;
      changeBatchRows: number;
      changeGradeRows: number;
    }
  >;
  pickStage: Record<
    number,
    { monthsCount: number; totalRows: number; accurateRows: number; inaccurateRows: number }
  >;
  materialQuality: Record<
    number,
    { monthsCount: number; totalRows: number; closedRows: number; openRows: number }
  >;
}

let officialManagersCache: { usernames: string[]; expiresAt: number } | null = null;
const availableOwnersCache = new Map<string, { owners: string[]; expiresAt: number }>();
const officialOwnerCache = new Map<string, { owner: string | null; expiresAt: number }>();
const officialOwnersByYearCache = new Map<
  string,
  { map: Map<number, string>; expiresAt: number }
>();
const moduleAvailabilityCache = new Map<
  string,
  { data: KpiModuleAvailability; expiresAt: number }
>();

export async function invalidateKpiCaches(client: PrismaLike = prisma): Promise<void> {
  officialManagersCache = null;
  availableOwnersCache.clear();
  officialOwnerCache.clear();
  officialOwnersByYearCache.clear();
  moduleAvailabilityCache.clear();
  try {
    await client.systemSetting.deleteMany({
      where: { key: { startsWith: KPI_AVAIL_SNAPSHOT_PREFIX } },
    });
  } catch {
    /* keep L1 clear even if DB snapshot cleanup fails */
  }
}

export async function loadKpiModuleAvailability(
  ctx: UserContext,
  ownerParam?: string | null
): Promise<KpiModuleAvailability> {
  const isDataManager = canEditKpiTabs(ctx);
  const moduleOwner = resolveKpiOwnerFilter(ctx, ownerParam, false);
  const moduleWhere = buildKpiModuleRecordWhere(ctx, undefined, moduleOwner.effectiveOwner);
  const moduleGudangWhere = { ...moduleWhere };
  delete moduleGudangWhere.uploadedBy;

  const cacheKey = buildKpiModuleAvailabilityCacheKey({
    isDataManager,
    effectiveOwner: moduleOwner.effectiveOwner ?? ctx.username,
    gudangWhere: moduleGudangWhere,
  });

  // L1 RAM cache (per warm serverless instance)
  const l1 = getCachedKpiModuleAvailability(cacheKey);
  if (l1) return l1;

  // L2 persistent rollup snapshot in SystemSetting (survives cold starts & multi-instance routing)
  const snapKey = `${KPI_AVAIL_SNAPSHOT_PREFIX}${cacheKey}`;
  try {
    const snap = await prisma.systemSetting.findUnique({ where: { key: snapKey } });
    if (snap?.value) {
      const parsed = safeJsonParse<{ data?: KpiModuleAvailability; expiresAt?: number } | null>(
        snap.value,
        null
      );
      if (parsed?.data && typeof parsed.expiresAt === 'number' && Date.now() <= parsed.expiresAt) {
        setCachedKpiModuleAvailability(cacheKey, parsed.data);
        return parsed.data;
      }
    }
  } catch {
    /* fallback to computing from tables */
  }

  const managerUsernames = isDataManager
    ? []
    : await listOfficialKpiDataManagerUsernames(prisma);
  const buildAvailabilityWhere = async (
    modelProp: KpiModuleModelKey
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

  const [slowMoving, setl, downtimeSupply, changeBatch, pickStage, materialQuality] =
    await Promise.all([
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
        const map: Record<number, { months: Set<number>; totalRows: number; accurateRows: number }> =
          {};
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
        const map: Record<number, { months: Set<number>; totalRows: number; closedRows: number }> =
          {};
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
  setCachedKpiModuleAvailability(cacheKey, data);

  try {
    const serialized = JSON.stringify({
      data,
      expiresAt: Date.now() + KPI_AVAIL_SNAPSHOT_TTL_MS,
    });
    await prisma.systemSetting.upsert({
      where: { key: snapKey },
      update: { value: serialized },
      create: { key: snapKey, value: serialized },
    });
  } catch {
    /* non-fatal: L1 cache already populated */
  }
  return data;
}

export function buildKpiModuleAvailabilityCacheKey(params: {
  isDataManager: boolean;
  effectiveOwner: string;
  gudangWhere: Record<string, unknown>;
}): string {
  const gVal = params.gudangWhere.gudangId;
  const gKey =
    typeof gVal === 'number'
      ? `g${gVal}`
      : gVal &&
          typeof gVal === 'object' &&
          'in' in gVal &&
          Array.isArray((gVal as { in: unknown[] }).in)
        ? `g${[...(gVal as { in: number[] }).in].sort((a, b) => a - b).join(',')}`
        : 'all';
  return params.isDataManager ? `mgr:${params.effectiveOwner}:${gKey}` : `off:${gKey}`;
}

export function getCachedKpiModuleAvailability(key: string): KpiModuleAvailability | null {
  const entry = moduleAvailabilityCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    moduleAvailabilityCache.delete(key);
    return null;
  }
  return entry.data;
}

export function setCachedKpiModuleAvailability(key: string, data: KpiModuleAvailability): void {
  if (moduleAvailabilityCache.size > 200) {
    moduleAvailabilityCache.clear();
  }
  moduleAvailabilityCache.set(key, { data, expiresAt: Date.now() + KPI_CACHE_TTL_MS });
}

function serializeGudangWhereKey(gudangWhere: Record<string, unknown>): string {
  const gVal = gudangWhere.gudangId;
  if (typeof gVal === 'number') return `g${gVal}`;
  if (
    gVal &&
    typeof gVal === 'object' &&
    'in' in gVal &&
    Array.isArray((gVal as { in: unknown[] }).in)
  ) {
    return `g${[...(gVal as { in: number[] }).in].sort((a, b) => a - b).join(',')}`;
  }
  return 'all';
}

/** Mengembalikan daftar username role Pengelola Data KPI (admin & role dengan izin `kpi:edit-tabs`), admin di urutan awal. */
export async function listOfficialKpiDataManagerUsernames(
  client: PrismaLike
): Promise<string[]> {
  const useCache = client === prisma;
  if (useCache && officialManagersCache && Date.now() <= officialManagersCache.expiresAt) {
    return officialManagersCache.usernames;
  }
  const roles = await client.roleConfig.findMany({
    select: { roleId: true, permissions: true },
  });
  const managerRoleIds = new Set<string>(['admin']);
  for (const r of roles) {
    const perms = safeJsonParse<unknown>(r.permissions, []);
    if (Array.isArray(perms) && perms.includes('kpi:edit-tabs')) {
      managerRoleIds.add(r.roleId);
    }
  }
  const users = await client.user.findMany({
    where: { role: { in: Array.from(managerRoleIds) } },
    select: { username: true, role: true },
    orderBy: [{ createdAt: 'asc' }],
  });
  const ordered = [
    ...users.filter((u) => u.role === 'admin').map((u) => u.username),
    ...users.filter((u) => u.role !== 'admin').map((u) => u.username),
  ];
  const result = Array.from(new Set(ordered.filter(Boolean)));
  if (useCache) {
    officialManagersCache = { usernames: result, expiresAt: Date.now() + KPI_CACHE_TTL_MS };
  }
  return result;
}

/** Memilih satu sumber Pengelola Data KPI resmi per modul/tahun/gudang berdasarkan upload terbaru (tie-break: admin dulu) untuk cegah double-count. */
export function pickOfficialOwnerFromGroups(
  rows: Array<{ uploadedBy: string | null; _max?: { createdAt?: Date | null } }>,
  managerUsernames: string[]
): string | null {
  if (rows.length === 0 || managerUsernames.length === 0) return null;
  const rankMap = new Map<string, number>();
  managerUsernames.forEach((u, idx) => rankMap.set(u, idx));

  let bestOwner: string | null = null;
  let bestTime = -1;
  let bestRank = Number.MAX_SAFE_INTEGER;

  for (const row of rows) {
    const owner = row.uploadedBy?.trim();
    if (!owner) continue;
    const rank = rankMap.get(owner);
    if (rank === undefined) continue;
    const t = row._max?.createdAt instanceof Date ? row._max.createdAt.getTime() : 0;
    if (t > bestTime || (t === bestTime && rank < bestRank)) {
      bestOwner = owner;
      bestTime = t;
      bestRank = rank;
    }
  }
  return bestOwner;
}

export async function resolveOfficialKpiModuleOwner(
  client: PrismaLike,
  params: {
    modelProp: KpiModuleModelKey;
    gudangWhere: Record<string, unknown>;
    year?: number;
    managerUsernames?: string[];
  }
): Promise<string | null> {
  const delegate = getKpiModuleDelegate(client, params.modelProp);
  if (!delegate) return null;
  const managers =
    params.managerUsernames ?? (await listOfficialKpiDataManagerUsernames(client));
  if (managers.length === 0) return null;

  const useCache = client === prisma;
  const cacheKey = `${params.modelProp}|${params.year ?? 'all'}|${serializeGudangWhereKey(params.gudangWhere)}|${managers.join(',')}`;
  if (useCache) {
    const cached = officialOwnerCache.get(cacheKey);
    if (cached && Date.now() <= cached.expiresAt) return cached.owner;
    if (cached) officialOwnerCache.delete(cacheKey);
  }

  const where: Record<string, unknown> = {
    ...params.gudangWhere,
    uploadedBy: { in: managers },
  };
  if (params.year !== undefined) {
    where.year = params.year;
  }

  const groups = await delegate.groupBy({
    by: ['uploadedBy'],
    where,
    _max: { createdAt: true },
  });
  const owner = pickOfficialOwnerFromGroups(groups, managers);
  if (useCache) {
    if (officialOwnerCache.size > 400) officialOwnerCache.clear();
    officialOwnerCache.set(cacheKey, { owner, expiresAt: Date.now() + KPI_CACHE_TTL_MS });
  }
  return owner;
}

/** Peta owner resmi per tahun (`year -> username`) untuk satu modul agar `GET /api/kpi` bebas double-count. */
export async function resolveOfficialKpiModuleOwnersByYear(
  client: PrismaLike,
  params: {
    modelProp: KpiModuleModelKey;
    gudangWhere: Record<string, unknown>;
    managerUsernames: string[];
  }
): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  if (params.managerUsernames.length === 0) return result;
  const delegate = getKpiModuleDelegate(client, params.modelProp);
  if (!delegate) return result;

  const useCache = client === prisma;
  const cacheKey = `${params.modelProp}|${serializeGudangWhereKey(params.gudangWhere)}|${params.managerUsernames.join(',')}`;
  if (useCache) {
    const cached = officialOwnersByYearCache.get(cacheKey);
    if (cached && Date.now() <= cached.expiresAt) return new Map(cached.map);
    if (cached) officialOwnersByYearCache.delete(cacheKey);
  }

  const groups = await delegate.groupBy({
    by: ['year', 'uploadedBy'],
    where: {
      ...params.gudangWhere,
      uploadedBy: { in: params.managerUsernames },
    },
    _max: { createdAt: true },
  });

  const byYear = new Map<
    number,
    Array<{ uploadedBy: string | null; _max?: { createdAt?: Date | null } }>
  >();
  for (const g of groups) {
    if (typeof g.year !== 'number') continue;
    if (!byYear.has(g.year)) byYear.set(g.year, []);
    byYear.get(g.year)!.push(g);
  }
  for (const [yr, list] of byYear.entries()) {
    const picked = pickOfficialOwnerFromGroups(list, params.managerUsernames);
    if (picked) result.set(yr, picked);
  }
  if (useCache) {
    if (officialOwnersByYearCache.size > 200) officialOwnersByYearCache.clear();
    officialOwnersByYearCache.set(cacheKey, {
      map: new Map(result),
      expiresAt: Date.now() + KPI_CACHE_TTL_MS,
    });
  }
  return result;
}

/**
 * Menentukan filter sumber data untuk halaman/API tab pendukung KPI:
 * - Role Pengelola Data (`admin` / `kpi:edit-tabs`): melihat workspace upload sendiri (atau filter owner utk global).
 * - Role non-pengelola (user gudang): membaca data resmi dari Pengelola Data KPI per gudang & tahun.
 */
export async function resolveKpiModuleReadContext(
  client: PrismaLike,
  ctx: UserContext,
  params: {
    modelProp: KpiModuleModelKey;
    gudangWhere: Record<string, unknown>;
    requestedOwner?: string | null;
  }
): Promise<{
  isOfficialMode: boolean;
  yearWhereOwner: Record<string, unknown>;
  resolveOwnerForYear: (year: number) => Promise<string>;
}> {
  if (canEditKpiTabs(ctx)) {
    const { effectiveOwner } = resolveKpiOwnerFilter(ctx, params.requestedOwner, false);
    const owner = effectiveOwner ?? ctx.username;
    return {
      isOfficialMode: false,
      yearWhereOwner: { uploadedBy: owner },
      resolveOwnerForYear: async () => owner,
    };
  }

  const managerUsernames = await listOfficialKpiDataManagerUsernames(client);
  if (managerUsernames.length === 0) {
    return {
      isOfficialMode: true,
      yearWhereOwner: { uploadedBy: KPI_NO_OFFICIAL_OWNER },
      resolveOwnerForYear: async () => KPI_NO_OFFICIAL_OWNER,
    };
  }

  return {
    isOfficialMode: true,
    yearWhereOwner: { uploadedBy: { in: managerUsernames } },
    resolveOwnerForYear: async (year: number) => {
      const picked = await resolveOfficialKpiModuleOwner(client, {
        modelProp: params.modelProp,
        gudangWhere: params.gudangWhere,
        year,
        managerUsernames,
      });
      return picked ?? KPI_NO_OFFICIAL_OWNER;
    },
  };
}

export function buildKpiModuleSyncScopeWhere(
  year: number,
  gudangId: number,
  gudangIds?: number[],
  ownerUsername?: string | null
): Record<string, unknown> {
  const ownerClause = ownerUsername ? { uploadedBy: ownerUsername } : {};
  if (gudangId > 0) return { year, gudangId, ...ownerClause };
  if (gudangIds && gudangIds.length > 0) return { year, gudangId: { in: gudangIds }, ...ownerClause };
  return { year, ...ownerClause };
}

export function formatKpiModuleScopeLabel(gudangId: number, gudangIds?: number[]): string {
  if (gudangId > 0) return `Gudang ${gudangId}`;
  if (gudangIds && gudangIds.length > 0) return `Gudang ${gudangIds.join(', ')}`;
  return 'Semua Gudang';
}

export type KpiModuleLinkKey =
  | 'change_batch'
  | 'setl_timeliness'
  | 'wip_supply'
  | 'pick_stage'
  | 'material_quality'
  | 'transaction_accuracy'
  | 'on_time_delivery';

export interface KpiStoredSlowMovingPlan {
  owner: string;
  year: number;
  gudangId: number;
  baselinePrevYearDecKg: number | null;
  monthlyPlanKgJson: string;
  linkedAssessmentId: string | null;
  updatedBy: string;
}

export interface KpiStoredModuleLink {
  owner: string;
  moduleKey: KpiModuleLinkKey;
  year: number;
  gudangId: number;
  linkedAssessmentId: string | null;
  updatedBy: string;
}

export type PrismaLike = Prisma.TransactionClient | typeof prisma;

function normalizeOwnerKey(owner: string): string {
  return owner.trim().toLowerCase();
}

export type KpiSmPlanVariant = 'sm' | 'unfifo';

export function kpiSlowMovingPlanKey(
  owner: string,
  year: number,
  gudangId: number,
  variant: KpiSmPlanVariant = 'sm'
): string {
  const prefix = variant === 'unfifo' ? 'kpi_unfifo_plan' : 'kpi_sm_plan';
  return `${prefix}:${normalizeOwnerKey(owner)}:${year}:${gudangId}`;
}

export function kpiModuleLinkKey(
  owner: string,
  moduleKey: KpiModuleLinkKey,
  year: number,
  gudangId: number
): string {
  return `kpi_mod_link:${normalizeOwnerKey(owner)}:${moduleKey}:${year}:${gudangId}`;
}

export async function getKpiSlowMovingPlanForOwner(
  client: PrismaLike,
  params: { owner: string; year: number; gudangId: number; variant?: KpiSmPlanVariant }
): Promise<KpiStoredSlowMovingPlan | null> {
  const owner = params.owner.trim();
  if (!owner) return null;
  const variant: KpiSmPlanVariant = params.variant === 'unfifo' ? 'unfifo' : 'sm';
  const key = kpiSlowMovingPlanKey(owner, params.year, params.gudangId, variant);
  const settingRow = await client.systemSetting.findUnique({ where: { key } });
  if (settingRow?.value) {
    const parsed = safeJsonParse<Partial<KpiStoredSlowMovingPlan> | null>(settingRow.value, null);
    if (parsed && typeof parsed.monthlyPlanKgJson === 'string') {
      return {
        owner: parsed.owner || owner,
        year: parsed.year ?? params.year,
        gudangId: parsed.gudangId ?? params.gudangId,
        baselinePrevYearDecKg: parsed.baselinePrevYearDecKg ?? null,
        monthlyPlanKgJson: parsed.monthlyPlanKgJson,
        linkedAssessmentId: parsed.linkedAssessmentId ?? null,
        updatedBy: parsed.updatedBy || owner,
      };
    }
  }

  if (variant === 'unfifo') {
    return null;
  }

  if ('kpiSlowMovingPlan' in client && client.kpiSlowMovingPlan) {
    const legacy = await client.kpiSlowMovingPlan.findUnique({
      where: { year_gudangId: { year: params.year, gudangId: params.gudangId } },
    });
    if (
      legacy &&
      normalizeOwnerKey(legacy.updatedBy ?? '') === normalizeOwnerKey(owner)
    ) {
      return {
        owner: legacy.updatedBy || owner,
        year: legacy.year,
        gudangId: legacy.gudangId,
        baselinePrevYearDecKg: legacy.baselinePrevYearDecKg,
        monthlyPlanKgJson: legacy.monthlyPlanKgJson,
        linkedAssessmentId: legacy.linkedAssessmentId,
        updatedBy: legacy.updatedBy || owner,
      };
    }
  }
  return null;
}

export async function saveKpiSlowMovingPlanForOwnerTx(
  tx: PrismaLike,
  params: {
    owner: string;
    year: number;
    gudangId: number;
    baselinePrevYearDecKg: number | null;
    monthlyPlanKgJson: string;
    linkedAssessmentId: string | null;
    updatedBy: string;
    variant?: KpiSmPlanVariant;
  }
): Promise<KpiStoredSlowMovingPlan> {
  const payload: KpiStoredSlowMovingPlan = {
    owner: params.owner.trim(),
    year: params.year,
    gudangId: params.gudangId,
    baselinePrevYearDecKg: params.baselinePrevYearDecKg,
    monthlyPlanKgJson: params.monthlyPlanKgJson,
    linkedAssessmentId: params.linkedAssessmentId,
    updatedBy: params.updatedBy,
  };
  const key = kpiSlowMovingPlanKey(payload.owner, params.year, params.gudangId, params.variant ?? 'sm');
  await tx.systemSetting.upsert({
    where: { key },
    update: { value: JSON.stringify(payload) },
    create: { key, value: JSON.stringify(payload) },
  });
  return payload;
}

export async function listKpiSlowMovingPlansForOwnerTx(
  tx: PrismaLike,
  params: { owner: string; year: number }
): Promise<KpiStoredSlowMovingPlan[]> {
  const owner = params.owner.trim();
  if (!owner) return [];
  const prefix = `kpi_sm_plan:${normalizeOwnerKey(owner)}:${params.year}:`;
  const [settingRows, legacyRows] = await Promise.all([
    tx.systemSetting.findMany({ where: { key: { startsWith: prefix } } }),
    'kpiSlowMovingPlan' in tx && tx.kpiSlowMovingPlan
      ? tx.kpiSlowMovingPlan.findMany({
          where: { year: params.year, linkedAssessmentId: { not: null } },
        })
      : Promise.resolve([]),
  ]);

  const byGudang = new Map<number, KpiStoredSlowMovingPlan>();
  for (const sr of settingRows) {
    const parsed = safeJsonParse<Partial<KpiStoredSlowMovingPlan> | null>(sr.value, null);
    if (!parsed || typeof parsed.gudangId !== 'number') continue;
    byGudang.set(parsed.gudangId, {
      owner: parsed.owner || owner,
      year: parsed.year ?? params.year,
      gudangId: parsed.gudangId,
      baselinePrevYearDecKg: parsed.baselinePrevYearDecKg ?? null,
      monthlyPlanKgJson: parsed.monthlyPlanKgJson ?? '{}',
      linkedAssessmentId: parsed.linkedAssessmentId ?? null,
      updatedBy: parsed.updatedBy || owner,
    });
  }

  for (const lr of legacyRows) {
    if (normalizeOwnerKey(lr.updatedBy ?? '') !== normalizeOwnerKey(owner)) continue;
    if (byGudang.has(lr.gudangId)) continue;
    byGudang.set(lr.gudangId, {
      owner: lr.updatedBy || owner,
      year: lr.year,
      gudangId: lr.gudangId,
      baselinePrevYearDecKg: lr.baselinePrevYearDecKg,
      monthlyPlanKgJson: lr.monthlyPlanKgJson,
      linkedAssessmentId: lr.linkedAssessmentId,
      updatedBy: lr.updatedBy || owner,
    });
  }

  return Array.from(byGudang.values());
}

export async function getKpiModuleLinkForOwner(
  client: PrismaLike,
  params: { owner: string; moduleKey: KpiModuleLinkKey; year: number; gudangId: number }
): Promise<KpiStoredModuleLink | null> {
  const owner = params.owner.trim();
  if (!owner) return null;
  const key = kpiModuleLinkKey(owner, params.moduleKey, params.year, params.gudangId);
  const settingRow = await client.systemSetting.findUnique({ where: { key } });
  if (settingRow?.value) {
    const parsed = safeJsonParse<Partial<KpiStoredModuleLink> | null>(settingRow.value, null);
    if (parsed) {
      return {
        owner: parsed.owner || owner,
        moduleKey: parsed.moduleKey ?? params.moduleKey,
        year: parsed.year ?? params.year,
        gudangId: parsed.gudangId ?? params.gudangId,
        linkedAssessmentId: parsed.linkedAssessmentId ?? null,
        updatedBy: parsed.updatedBy || owner,
      };
    }
  }

  if ('kpiModuleLink' in client && client.kpiModuleLink) {
    const legacy = await client.kpiModuleLink.findUnique({
      where: {
        moduleKey_year_gudangId: {
          moduleKey: params.moduleKey,
          year: params.year,
          gudangId: params.gudangId,
        },
      },
    });
    if (
      legacy &&
      normalizeOwnerKey(legacy.updatedBy ?? '') === normalizeOwnerKey(owner)
    ) {
      return {
        owner: legacy.updatedBy || owner,
        moduleKey: params.moduleKey,
        year: legacy.year,
        gudangId: legacy.gudangId,
        linkedAssessmentId: legacy.linkedAssessmentId,
        updatedBy: legacy.updatedBy || owner,
      };
    }
  }
  return null;
}

export async function saveKpiModuleLinkForOwnerTx(
  tx: PrismaLike,
  params: {
    owner: string;
    moduleKey: KpiModuleLinkKey;
    year: number;
    gudangId: number;
    linkedAssessmentId: string | null;
    updatedBy: string;
  }
): Promise<KpiStoredModuleLink> {
  const payload: KpiStoredModuleLink = {
    owner: params.owner.trim(),
    moduleKey: params.moduleKey,
    year: params.year,
    gudangId: params.gudangId,
    linkedAssessmentId: params.linkedAssessmentId,
    updatedBy: params.updatedBy,
  };
  const key = kpiModuleLinkKey(payload.owner, params.moduleKey, params.year, params.gudangId);
  await tx.systemSetting.upsert({
    where: { key },
    update: { value: JSON.stringify(payload) },
    create: { key, value: JSON.stringify(payload) },
  });
  return payload;
}

export async function listKpiModuleLinksForOwnerTx(
  tx: PrismaLike,
  params: { owner: string; moduleKey: KpiModuleLinkKey; year: number }
): Promise<KpiStoredModuleLink[]> {
  const owner = params.owner.trim();
  if (!owner) return [];
  const prefix = `kpi_mod_link:${normalizeOwnerKey(owner)}:${params.moduleKey}:${params.year}:`;
  const [settingRows, legacyRows] = await Promise.all([
    tx.systemSetting.findMany({ where: { key: { startsWith: prefix } } }),
    'kpiModuleLink' in tx && tx.kpiModuleLink
      ? tx.kpiModuleLink.findMany({
          where: {
            moduleKey: params.moduleKey,
            year: params.year,
            linkedAssessmentId: { not: null },
          },
        })
      : Promise.resolve([]),
  ]);

  const byGudang = new Map<number, KpiStoredModuleLink>();
  for (const sr of settingRows) {
    const parsed = safeJsonParse<Partial<KpiStoredModuleLink> | null>(sr.value, null);
    if (!parsed || typeof parsed.gudangId !== 'number') continue;
    byGudang.set(parsed.gudangId, {
      owner: parsed.owner || owner,
      moduleKey: params.moduleKey,
      year: parsed.year ?? params.year,
      gudangId: parsed.gudangId,
      linkedAssessmentId: parsed.linkedAssessmentId ?? null,
      updatedBy: parsed.updatedBy || owner,
    });
  }

  for (const lr of legacyRows) {
    if (normalizeOwnerKey(lr.updatedBy ?? '') !== normalizeOwnerKey(owner)) continue;
    if (byGudang.has(lr.gudangId)) continue;
    byGudang.set(lr.gudangId, {
      owner: lr.updatedBy || owner,
      moduleKey: params.moduleKey,
      year: lr.year,
      gudangId: lr.gudangId,
      linkedAssessmentId: lr.linkedAssessmentId,
      updatedBy: lr.updatedBy || owner,
    });
  }

  return Array.from(byGudang.values());
}

export async function listAllKpiModuleLinksForYearsTx(
  tx: PrismaLike,
  params: { moduleKey: KpiModuleLinkKey; years: number[] }
): Promise<{ owner: string; year: number; gudangId: number; linkedAssessmentId: string }[]> {
  if (params.years.length === 0) return [];
  const yearSet = new Set(params.years);
  const [settingRows, legacyRows] = await Promise.all([
    tx.systemSetting.findMany({ where: { key: { startsWith: 'kpi_mod_link:' } } }),
    'kpiModuleLink' in tx && tx.kpiModuleLink
      ? tx.kpiModuleLink.findMany({
          where: {
            moduleKey: params.moduleKey,
            year: { in: params.years },
            linkedAssessmentId: { not: null },
          },
        })
      : Promise.resolve([]),
  ]);

  const combined = new Map<
    string,
    { owner: string; year: number; gudangId: number; linkedAssessmentId: string }
  >();

  for (const sr of settingRows) {
    const parsed = safeJsonParse<Partial<KpiStoredModuleLink> | null>(sr.value, null);
    if (
      !parsed ||
      parsed.moduleKey !== params.moduleKey ||
      typeof parsed.year !== 'number' ||
      !yearSet.has(parsed.year) ||
      typeof parsed.gudangId !== 'number' ||
      !parsed.linkedAssessmentId ||
      !parsed.owner
    ) {
      continue;
    }
    const dedupKey = `${normalizeOwnerKey(parsed.owner)}:${parsed.year}:${parsed.gudangId}`;
    combined.set(dedupKey, {
      owner: parsed.owner,
      year: parsed.year,
      gudangId: parsed.gudangId,
      linkedAssessmentId: parsed.linkedAssessmentId,
    });
  }

  for (const lr of legacyRows) {
    if (!lr.linkedAssessmentId) continue;
    const owner = (lr.updatedBy || 'admin').trim();
    const dedupKey = `${normalizeOwnerKey(owner)}:${lr.year}:${lr.gudangId}`;
    if (combined.has(dedupKey)) continue;
    combined.set(dedupKey, {
      owner,
      year: lr.year,
      gudangId: lr.gudangId,
      linkedAssessmentId: lr.linkedAssessmentId,
    });
  }

  return Array.from(combined.values());
}

export async function listKpiAvailableOwners(ctx: UserContext): Promise<string[]> {
  const scope = resolveKpiAccessScope(ctx);
  if (!scope.isGlobal) return [];

  const cached = availableOwnersCache.get(ctx.username);
  if (cached && Date.now() <= cached.expiresAt) {
    return cached.owners;
  }

  const ownerSet = new Set<string>();
  const add = (val: string | null | undefined) => {
    const clean = (val ?? '').trim();
    if (clean) ownerSet.add(clean);
  };

  add(ctx.username);

  // Only query lightweight metadata tables (avoid distinct scans on 700k+ raw rows)
  await Promise.all([
    prisma.kpiAssessment
      .findMany({ select: { createdBy: true }, distinct: ['createdBy'] })
      .then((rows) => rows.forEach((r) => add(r.createdBy)))
      .catch(() => {}),
    prisma.kpiUploadLog
      .findMany({ select: { uploadedBy: true }, distinct: ['uploadedBy'] })
      .then((rows) => rows.forEach((r) => add(r.uploadedBy)))
      .catch(() => {}),
  ]);

  const others = Array.from(ownerSet)
    .filter((name) => name !== ctx.username)
    .sort((a, b) => a.localeCompare(b, 'id'));

  const owners = ctx.username ? [ctx.username, ...others] : others;
  if (availableOwnersCache.size > 50) availableOwnersCache.clear();
  availableOwnersCache.set(ctx.username, { owners, expiresAt: Date.now() + KPI_CACHE_TTL_MS });
  return owners;
}

/** Mengambil daftar gudangIds bila pemilik scorecard memiliki role scope `merger` (mis. [10,11,12] atau [3,4]). */
export async function resolveMergerGudangIdsForOwner(
  client: PrismaLike,
  ownerUsername: string | null | undefined
): Promise<number[] | undefined> {
  const clean = (ownerUsername ?? '').trim();
  if (!clean) return undefined;
  const user = await client.user.findUnique({
    where: { username: clean },
    select: { role: true },
  });
  if (!user?.role) return undefined;
  const roleCfg = await client.roleConfig.findUnique({
    where: { roleId: user.role },
    select: { scope: true, gudangIds: true },
  });
  if (!roleCfg || roleCfg.scope !== 'merger' || !roleCfg.gudangIds) return undefined;
  const parsed = safeJsonParse<unknown>(roleCfg.gudangIds, []);
  if (!Array.isArray(parsed)) return undefined;
  const ids = Array.from(
    new Set(
      parsed
        .map((v) => Number(v))
        .filter((id) => Number.isInteger(id) && id >= 1 && id <= 14)
    )
  ).sort((a, b) => a - b);
  return ids.length > 1 ? ids : undefined;
}

export async function resolveKpiModuleSyncTarget(
  ctx: UserContext,
  bodyGudangId: unknown,
  linkedAssessmentId: string | null | undefined,
  requestedOwner?: string | null
): Promise<{
  gudangId: number;
  gudangIds?: number[];
  linkedAssessmentId: string | null;
  owner: string;
}> {
  const scope = resolveKpiAccessScope(ctx);
  let validatedAssessmentId: string | null = null;
  let assessmentGudangId: number | null = null;
  let assessmentCreatedBy: string | null = null;

  if (linkedAssessmentId) {
    const assessment = await prisma.kpiAssessment.findUnique({
      where: { id: linkedAssessmentId },
      select: { id: true, gudangId: true, createdBy: true },
    });
    if (!assessment) {
      throw new ApiError(404, 'Scorecard KPI tujuan tidak ditemukan');
    }
    assertKpiAssessmentAccess(ctx, assessment);
    validatedAssessmentId = assessment.id;
    assessmentGudangId = assessment.gudangId;
    assessmentCreatedBy = assessment.createdBy;
  }

  const reqGudang =
    typeof bodyGudangId === 'number' && Number.isInteger(bodyGudangId)
      ? bodyGudangId
      : 0;

  if (scope.isGlobal) {
    const cleanRequestedOwner = (requestedOwner ?? '').trim();
    const resolvedOwner =
      assessmentCreatedBy?.trim() ||
      (cleanRequestedOwner && cleanRequestedOwner !== KPI_OWNER_ALL
        ? cleanRequestedOwner
        : ctx.username);
    return {
      gudangId: reqGudang >= 0 && reqGudang <= 14 ? reqGudang : 0,
      linkedAssessmentId: validatedAssessmentId,
      owner: resolvedOwner,
    };
  }

  const owner = ctx.username;
  const allowed = scope.allowedGudangs ?? [];
  if (allowed.length === 0) {
    throw new ApiError(
      403,
      'Forbidden: akun Anda belum terikat ke gudang PIC untuk menyinkronkan data modul.'
    );
  }

  if (reqGudang > 0) {
    if (!allowed.includes(reqGudang)) {
      throw new ApiError(
        403,
        `Forbidden: target gudang di luar cakupan akses Anda (Gudang ${allowed.join(', ')})`
      );
    }
    return { gudangId: reqGudang, linkedAssessmentId: validatedAssessmentId, owner };
  }

  // Combined merger scope (e.g. Gudang 10-12 or Gudang 3-4)
  if (ctx.roleScope === 'merger' && allowed.length > 1) {
    return {
      gudangId: 0,
      gudangIds: allowed,
      linkedAssessmentId: validatedAssessmentId,
      owner,
    };
  }

  if (assessmentGudangId && allowed.includes(assessmentGudangId)) {
    return { gudangId: assessmentGudangId, linkedAssessmentId: validatedAssessmentId, owner };
  }

  if (allowed.length === 1) {
    return { gudangId: allowed[0], linkedAssessmentId: validatedAssessmentId, owner };
  }

  throw new ApiError(
    400,
    `Pilih gudang spesifik (${allowed.map((g) => `Gudang ${g}`).join(' / ')}) sebelum melakukan sinkronisasi atau menyimpan rencana.`
  );
}

export async function handleKpiModuleSyncRequest(
  req: NextRequest,
  moduleKey: KpiModuleLinkKey,
  syncFn: (
    tx: Prisma.TransactionClient,
    args: { year: number; gudangId: number; assessmentId: string; ownerUsername?: string }
  ) => Promise<SerializedKpiAssessment | null>
): Promise<NextResponse> {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  if (!canEditKpiTabs(ctx) && !canManageKpiScorecard(ctx)) {
    return NextResponse.json(
      { error: 'Forbidden: role Anda tidak memiliki izin menyinkronkan data KPI' },
      { status: 403 }
    );
  }

  try {
    const body = (await req.json()) as {
      year: number;
      gudangId?: number;
      linkedAssessmentId?: string | null;
      owner?: string | null;
    };

    if (!body.year || !Number.isInteger(body.year) || body.year < 2020) {
      throw new ApiError(400, 'Tahun wajib valid');
    }

    const { gudangId, linkedAssessmentId, owner } = await resolveKpiModuleSyncTarget(
      ctx,
      body.gudangId,
      body.linkedAssessmentId,
      body.owner
    );

    const syncedAssessment = await prisma.$transaction(
      async (tx) => {
        await saveKpiModuleLinkForOwnerTx(tx, {
          owner,
          moduleKey,
          year: body.year,
          gudangId,
          linkedAssessmentId,
          updatedBy: ctx.username,
        });

        if (!linkedAssessmentId) return null;
        return syncFn(tx, {
          year: body.year,
          gudangId,
          assessmentId: linkedAssessmentId,
          ownerUsername: owner,
        });
      },
      KPI_TX_OPTIONS
    );

    return NextResponse.json({ ok: true, syncedAssessment });
  } catch (err) {
    return respondError(err);
  }
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const KPI_BUILTIN_TEMPLATES_SEED_KEY = 'kpi_seeded_operator_tpl_v4';
let operatorTemplateSeedChecked = false;

const BUILTIN_EXTRA_TEMPLATES = [
  { meta: OPERATOR_KPI_TEMPLATE_META, indicators: OPERATOR_KPI_INDICATORS },
  { meta: OPERATOR_LOADING_KPI_TEMPLATE_META, indicators: OPERATOR_LOADING_KPI_INDICATORS },
];

function patchBuggyExact100Thresholds(indicators: KpiIndicatorRule[]): {
  indicators: KpiIndicatorRule[];
  changed: boolean;
} {
  let changed = false;
  const next = indicators.map((ind) => {
    const hasBug = ind.thresholds.some(
      (t) =>
        t.tier === 'Very good' &&
        t.enabled &&
        t.displayLabel?.trim() === '= 100%' &&
        t.min === 98 &&
        t.minInclusive === false
    );
    if (!hasBug) return ind;
    changed = true;
    return {
      ...ind,
      thresholds: ind.thresholds.map((t) => {
        if (
          t.tier === 'Optimal' &&
          t.enabled &&
          t.min === 96 &&
          t.minInclusive === false &&
          t.max === 98 &&
          t.maxInclusive === true
        ) {
          return {
            ...t,
            displayLabel: '> 96% - < 100%',
            max: 100,
            maxInclusive: false,
          };
        }
        if (
          t.tier === 'Very good' &&
          t.enabled &&
          t.displayLabel?.trim() === '= 100%' &&
          t.min === 98 &&
          t.minInclusive === false
        ) {
          return { ...t, min: 100, minInclusive: true };
        }
        return t;
      }),
    };
  });
  return { indicators: next, changed };
}

/** Seed/sync built-in Operator & Operator Loading KPI templates once per version (sentinel prevents recreating if an admin removes them later). */
export async function ensureOperatorKpiTemplate(): Promise<boolean> {
  if (operatorTemplateSeedChecked) return false;
  try {
    const existingSentinel = await prisma.systemSetting.findUnique({
      where: { key: KPI_BUILTIN_TEMPLATES_SEED_KEY },
    });
    if (existingSentinel) {
      operatorTemplateSeedChecked = true;
      return false;
    }

    for (const tpl of BUILTIN_EXTRA_TEMPLATES) {
      const existingTpl = await prisma.kpiTemplate.findUnique({
        where: { code: tpl.meta.code },
        select: { id: true },
      });
      if (existingTpl) {
        await prisma.kpiTemplate.update({
          where: { id: existingTpl.id },
          data: {
            description: tpl.meta.description,
            indicatorsJson: JSON.stringify(tpl.indicators),
          },
        });
      } else {
        await prisma.kpiTemplate.create({
          data: {
            ...tpl.meta,
            gradeScaleJson: JSON.stringify(DEFAULT_KPI_GRADE_SCALE),
            indicatorsJson: JSON.stringify(tpl.indicators),
            signOffJson: JSON.stringify(DEFAULT_KPI_SIGNOFF),
            createdBy: 'system',
          },
        });
      }
    }

    // One-time repair for existing assessments copied from the buggy `Very good = 100% (min: 98)` rule
    const assessments = await prisma.kpiAssessment.findMany({
      include: { entries: true },
    });
    for (const row of assessments) {
      const rawInds = safeJsonParse<KpiIndicatorRule[]>(row.indicatorsJson, []);
      const patched = patchBuggyExact100Thresholds(rawInds);
      if (!patched.changed) continue;
      const gradeScale = safeJsonParse<KpiGradeThreshold[]>(
        row.gradeScaleJson,
        DEFAULT_KPI_GRADE_SCALE
      );
      const evaluatedEntries: KpiComputedEntry[] = row.entries.map((e) => {
        const ind = patched.indicators.find((i) => i.code === e.indicatorCode);
        if (!ind) {
          return {
            indicatorCode: e.indicatorCode,
            month: e.month,
            numerator: e.numerator,
            denominator: e.denominator,
            achievementPct: e.achievementPct,
            tier: (e.tier as KpiTierName | null) ?? null,
            tierScore: (e.tierScore as KpiTierScore | null) ?? null,
            points: e.points,
            notes: e.notes,
          };
        }
        return {
          ...evaluateKpiEntry(
            {
              indicatorCode: e.indicatorCode,
              month: e.month,
              numerator: e.numerator,
              denominator: e.denominator,
              achievementPct: e.achievementPct,
              notes: e.notes,
            },
            ind
          ),
          notes: e.notes,
        };
      });
      const summary = computeAssessmentSummary(
        patched.indicators,
        evaluatedEntries,
        gradeScale
      );
      await prisma.$transaction(async (tx) => {
        await tx.kpiAssessment.update({
          where: { id: row.id },
          data: {
            indicatorsJson: JSON.stringify(patched.indicators),
            avgScore: summary.avgScore,
            finalGrade: summary.finalGrade,
            activeMonths: summary.activeMonths,
            monthlySummaryJson: JSON.stringify(summary.monthlySummary),
          },
        });
        for (let i = 0; i < row.entries.length; i++) {
          const entry = row.entries[i];
          const evalRes = evaluatedEntries[i];
          await tx.kpiMonthlyEntry.update({
            where: { id: entry.id },
            data: {
              achievementPct: evalRes.achievementPct,
              tier: evalRes.tier,
              tierScore: evalRes.tierScore,
              points: evalRes.points,
            },
          });
        }
      }, KPI_TX_OPTIONS);
    }

    await invalidateKpiCaches(prisma);
    await prisma.systemSetting.upsert({
      where: { key: KPI_BUILTIN_TEMPLATES_SEED_KEY },
      update: { value: '1' },
      create: { key: KPI_BUILTIN_TEMPLATES_SEED_KEY, value: '1' },
    });
    operatorTemplateSeedChecked = true;
    return true;
  } catch {
    return false;
  }
}

export async function ensureDefaultKpiTemplate() {
  const existing = await prisma.kpiTemplate.findFirst({
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
  await ensureOperatorKpiTemplate();
  if (existing) return existing;

  return prisma.kpiTemplate.create({
    data: {
      ...DEFAULT_KPI_TEMPLATE_META,
      gradeScaleJson: JSON.stringify(DEFAULT_KPI_GRADE_SCALE),
      indicatorsJson: JSON.stringify(DEFAULT_KPI_INDICATORS),
      signOffJson: JSON.stringify(DEFAULT_KPI_SIGNOFF),
      createdBy: 'system',
    },
  });
}

export function serializeKpiTemplate(row: {
  id: string;
  code: string;
  name: string;
  formNo: string;
  revision: string;
  division: string;
  department: string;
  jabatan: string;
  description: string | null;
  isDefault: boolean;
  gradeScaleJson: string;
  indicatorsJson: string;
  signOffJson: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}): SerializedKpiTemplate {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    formNo: row.formNo,
    revision: row.revision,
    division: row.division,
    department: row.department,
    jabatan: row.jabatan,
    description: row.description,
    isDefault: row.isDefault,
    gradeScale: safeJsonParse<KpiGradeThreshold[]>(row.gradeScaleJson, DEFAULT_KPI_GRADE_SCALE),
    indicators: safeJsonParse<KpiIndicatorRule[]>(row.indicatorsJson, DEFAULT_KPI_INDICATORS),
    signOff: normalizeKpiSignOff(
      safeJsonParse<KpiSignOffConfig>(row.signOffJson, DEFAULT_KPI_SIGNOFF)
    ),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializeKpiAssessment(row: {
  id: string;
  templateId: string | null;
  periode: number;
  employeeName: string;
  absentNo: string;
  jabatan: string;
  division: string;
  department: string;
  gudangId: number | null;
  formNo: string;
  revision: string;
  sourceType: string;
  sourceFileName: string | null;
  indicatorsJson: string;
  gradeScaleJson: string;
  signOffJson: string | null;
  avgScore: number;
  finalGrade: string;
  activeMonths: number;
  monthlySummaryJson: string;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  entries: {
    indicatorCode: string;
    month: number;
    numerator: number | null;
    denominator: number | null;
    achievementPct: number | null;
    tier: string | null;
    tierScore: number | null;
    points: number | null;
    notes: string | null;
  }[];
}): SerializedKpiAssessment {
  const indicators = safeJsonParse<KpiIndicatorRule[]>(row.indicatorsJson, DEFAULT_KPI_INDICATORS);
  const gradeScale = safeJsonParse<KpiGradeThreshold[]>(row.gradeScaleJson, DEFAULT_KPI_GRADE_SCALE);
  const entries: KpiComputedEntry[] = row.entries.map((e) => ({
    indicatorCode: e.indicatorCode,
    month: e.month,
    numerator: e.numerator,
    denominator: e.denominator,
    achievementPct: e.achievementPct,
    tier: (e.tier as KpiTierName | null) ?? null,
    tierScore: (e.tierScore as KpiTierScore | null) ?? null,
    points: e.points,
    notes: e.notes,
  }));
  const recomputed = computeAssessmentSummary(indicators, entries, gradeScale);

  return {
    id: row.id,
    templateId: row.templateId,
    periode: row.periode,
    employeeName: row.employeeName,
    absentNo: row.absentNo,
    jabatan: row.jabatan,
    division: row.division,
    department: row.department,
    gudangId: row.gudangId,
    formNo: row.formNo,
    revision: row.revision,
    sourceType: row.sourceType,
    sourceFileName: row.sourceFileName,
    indicators,
    gradeScale,
    signOff: normalizeKpiSignOff(
      safeJsonParse<KpiSignOffConfig>(row.signOffJson, DEFAULT_KPI_SIGNOFF)
    ),
    avgScore: recomputed.avgScore,
    finalGrade: recomputed.finalGrade,
    activeMonths: recomputed.activeMonths,
    monthlySummary: recomputed.monthlySummary,
    entries,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface UpsertAssessmentParams {
  templateId?: string | null;
  employeeName: string;
  absentNo: string;
  periode: number;
  division: string;
  department: string;
  jabatan: string;
  gudangId?: number | null;
  formNo: string;
  revision: string;
  sourceType: string;
  sourceFileName?: string | null;
  indicators: KpiIndicatorRule[];
  gradeScale: KpiGradeThreshold[];
  signOff: KpiSignOffConfig;
  entries: KpiMonthlyEntryInput[];
  mode: 'merge' | 'replace';
  createdBy: string;
  restrictCreatedBy?: string;
}

function normAbsentKey(s: string): string {
  return s.trim().toUpperCase().replace(/\s+/g, '');
}

function normTextKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

export async function findMatchingAssessment(
  tx: PrismaLike,
  absentNo: string,
  employeeName: string,
  periode: number,
  department: string,
  gudangId?: number | null,
  restrictCreatedBy?: string
) {
  const cleanAbsKey = normAbsentKey(absentNo);
  const cleanNameKey = normTextKey(employeeName);
  const cleanDeptKey = normTextKey(department);

  const candidates = await tx.kpiAssessment.findMany({
    where: restrictCreatedBy
      ? { periode, createdBy: restrictCreatedBy, gudangId: gudangId ?? null }
      : { periode },
    include: { entries: true },
  });

  const targetGudang = gudangId ?? null;
  const scopedCandidates =
    targetGudang !== null
      ? candidates.filter((a) => a.gudangId === targetGudang)
      : candidates;

  if (cleanAbsKey) {
    const byAbsent = scopedCandidates.find(
      (a) =>
        normAbsentKey(a.absentNo) === cleanAbsKey &&
        normTextKey(a.department) === cleanDeptKey
    );
    if (byAbsent) return byAbsent;
  }

  const nameMatches = scopedCandidates.filter(
    (a) =>
      normTextKey(a.employeeName) === cleanNameKey &&
      normTextKey(a.department) === cleanDeptKey
  );
  if (nameMatches.length === 0) return null;

  if (targetGudang !== null) {
    return nameMatches.find((a) => a.gudangId === targetGudang) ?? null;
  }

  return nameMatches.find((a) => a.gudangId === null) ?? nameMatches[0];
}

export async function deleteKpiRecordsScopedTx<T>(params: {
  rows: T[];
  mode: 'by_date' | 'by_month';
  dateField: 'postDate' | 'tanggal' | 'occDate' | null;
  getDate?: (row: T) => string;
  getYear: (row: T) => number;
  getMonth: (row: T) => number;
  getGudangId: (row: T) => number | null;
  uploadedBy?: string;
  deleteWhere: (where: Record<string, unknown>) => Promise<unknown>;
}) {
  const {
    rows,
    mode,
    dateField,
    getDate,
    getYear,
    getMonth,
    getGudangId,
    uploadedBy,
    deleteWhere,
  } = params;
  const ownerFilter = uploadedBy ? { uploadedBy } : {};

  if (mode === 'by_month' || !dateField || !getDate) {
    const periodGudangPairs = new Map<
      string,
      { year: number; month: number; gudangId: number | null }
    >();
    for (const r of rows) {
      const year = getYear(r);
      const month = getMonth(r);
      const gudangId = getGudangId(r);
      const key = `${year}:${month}:${gudangId ?? 'null'}`;
      if (!periodGudangPairs.has(key)) {
        periodGudangPairs.set(key, { year, month, gudangId });
      }
    }
    for (const pair of periodGudangPairs.values()) {
      await deleteWhere({
        year: pair.year,
        month: pair.month,
        gudangId: pair.gudangId,
        ...ownerFilter,
      });
    }
    return;
  }

  const datesByGudang = new Map<number | null, Set<string>>();
  for (const r of rows) {
    const gId = getGudangId(r);
    let set = datesByGudang.get(gId);
    if (!set) {
      set = new Set<string>();
      datesByGudang.set(gId, set);
    }
    set.add(getDate(r));
  }

  for (const [gudangId, dateSet] of datesByGudang.entries()) {
    const dates = Array.from(dateSet);
    for (let i = 0; i < dates.length; i += 200) {
      await deleteWhere({
        [dateField]: { in: dates.slice(i, i + 200) },
        gudangId,
        ...ownerFilter,
      });
    }
  }
}

export async function syncModuleAssessmentsAfterImportTx(
  tx: Prisma.TransactionClient,
  params: {
    rows: { year: number; gudangId: number | null }[];
    moduleKey: KpiModuleLinkKey | 'slow_moving';
    notePrefix: string;
    ownerUsername: string;
    allowedGudangs?: number[] | null;
    syncFn: (
      tx: Prisma.TransactionClient,
      args: { year: number; gudangId: number; assessmentId: string; ownerUsername?: string }
    ) => Promise<SerializedKpiAssessment | null>;
  }
): Promise<string[]> {
  const { rows, moduleKey, notePrefix, ownerUsername, allowedGudangs, syncFn } = params;
  const affectedGudangsByYear = new Map<number, Set<number>>();
  for (const r of rows) {
    let set = affectedGudangsByYear.get(r.year);
    if (!set) {
      set = new Set<number>();
      affectedGudangsByYear.set(r.year, set);
    }
    if (typeof r.gudangId === 'number' && r.gudangId > 0) {
      set.add(r.gudangId);
    }
  }

  const syncedNames: string[] = [];

  for (const [yr, affectedGudangs] of affectedGudangsByYear.entries()) {
    const syncedAssessmentIds = new Set<string>();
    const links =
      moduleKey === 'slow_moving'
        ? await listKpiSlowMovingPlansForOwnerTx(tx, { owner: ownerUsername, year: yr })
        : await listKpiModuleLinksForOwnerTx(tx, {
            owner: ownerUsername,
            moduleKey,
            year: yr,
          });

    for (const link of links) {
      if (!link.linkedAssessmentId) continue;
      if (allowedGudangs) {
        if (link.gudangId <= 0 || !allowedGudangs.includes(link.gudangId)) continue;
      }
      if (link.gudangId > 0 && !affectedGudangs.has(link.gudangId)) continue;
      syncedAssessmentIds.add(link.linkedAssessmentId);
      const res = await syncFn(tx, {
        year: yr,
        gudangId: link.gudangId,
        assessmentId: link.linkedAssessmentId,
        ownerUsername,
      });
      if (res) syncedNames.push(res.employeeName);
    }

    const extraAssessments = await tx.kpiAssessment.findMany({
      where: { periode: yr, createdBy: ownerUsername },
      select: {
        id: true,
        gudangId: true,
        entries: {
          where: { notes: { startsWith: notePrefix } },
          select: { id: true },
          take: 1,
        },
      },
    });

    for (const a of extraAssessments) {
      if (syncedAssessmentIds.has(a.id) || a.entries.length === 0) continue;
      const scopeGudang = a.gudangId ?? 0;
      if (allowedGudangs) {
        if (scopeGudang <= 0 || !allowedGudangs.includes(scopeGudang)) continue;
      }
      if (scopeGudang !== 0 && !affectedGudangs.has(scopeGudang)) continue;

      syncedAssessmentIds.add(a.id);
      const res = await syncFn(tx, {
        year: yr,
        gudangId: scopeGudang,
        assessmentId: a.id,
        ownerUsername,
      });
      if (res) syncedNames.push(res.employeeName);
    }
  }

  await invalidateKpiCaches(tx);
  return Array.from(new Set(syncedNames));
}

export async function upsertKpiAssessmentTx(
  tx: Prisma.TransactionClient,
  params: UpsertAssessmentParams
) {
  const existing = await findMatchingAssessment(
    tx,
    params.absentNo,
    params.employeeName,
    params.periode,
    params.department,
    params.gudangId ?? null,
    params.restrictCreatedBy
  );

  const indicatorByCode = new Map(params.indicators.map((ind) => [ind.code, ind]));

  // Merge or replace entries
  const mergedInputMap = new Map<string, KpiMonthlyEntryInput>();
  if (existing && params.mode === 'merge') {
    for (const old of existing.entries) {
      mergedInputMap.set(`${old.indicatorCode}:${old.month}`, {
        indicatorCode: old.indicatorCode,
        month: old.month,
        numerator: old.numerator,
        denominator: old.denominator,
        achievementPct: old.achievementPct,
        notes: old.notes,
      });
    }
  }

  for (const incoming of params.entries) {
    if (!indicatorByCode.has(incoming.indicatorCode)) continue;
    if (incoming.month < 1 || incoming.month > 12) continue;
    mergedInputMap.set(`${incoming.indicatorCode}:${incoming.month}`, incoming);
  }

  const computedEntries: KpiComputedEntry[] = [];
  for (const input of mergedInputMap.values()) {
    const ind = indicatorByCode.get(input.indicatorCode);
    if (!ind) continue;
    const evaluated = evaluateKpiEntry(input, ind);
    if (evaluated.achievementPct !== null) {
      computedEntries.push(evaluated);
    }
  }

  const summary = computeAssessmentSummary(
    params.indicators,
    computedEntries,
    params.gradeScale
  );

  let assessmentId: string;
  if (existing) {
    await tx.kpiAssessment.update({
      where: { id: existing.id },
      data: {
        templateId: params.templateId ?? existing.templateId,
        employeeName: params.employeeName.trim(),
        absentNo: params.absentNo.trim(),
        jabatan: params.jabatan,
        division: params.division,
        department: params.department,
        gudangId: params.gudangId ?? existing.gudangId,
        formNo: params.formNo,
        revision: params.revision,
        sourceType: params.sourceType,
        sourceFileName: params.sourceFileName ?? existing.sourceFileName,
        indicatorsJson: JSON.stringify(params.indicators),
        gradeScaleJson: JSON.stringify(params.gradeScale),
        signOffJson: JSON.stringify(params.signOff),
        avgScore: summary.avgScore,
        finalGrade: summary.finalGrade,
        activeMonths: summary.activeMonths,
        monthlySummaryJson: JSON.stringify(summary.monthlySummary),
      },
    });
    assessmentId = existing.id;
    await tx.kpiMonthlyEntry.deleteMany({ where: { assessmentId } });
  } else {
    const created = await tx.kpiAssessment.create({
      data: {
        templateId: params.templateId ?? null,
        periode: params.periode,
        employeeName: params.employeeName.trim(),
        absentNo: params.absentNo.trim(),
        jabatan: params.jabatan,
        division: params.division,
        department: params.department,
        gudangId: params.gudangId ?? null,
        formNo: params.formNo,
        revision: params.revision,
        sourceType: params.sourceType,
        sourceFileName: params.sourceFileName ?? null,
        indicatorsJson: JSON.stringify(params.indicators),
        gradeScaleJson: JSON.stringify(params.gradeScale),
        signOffJson: JSON.stringify(params.signOff),
        avgScore: summary.avgScore,
        finalGrade: summary.finalGrade,
        activeMonths: summary.activeMonths,
        monthlySummaryJson: JSON.stringify(summary.monthlySummary),
        createdBy: params.createdBy,
      },
    });
    assessmentId = created.id;
  }

  if (computedEntries.length > 0) {
    await tx.kpiMonthlyEntry.createMany({
      data: computedEntries.map((ce) => ({
        assessmentId,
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

  const saved = await tx.kpiAssessment.findUniqueOrThrow({
    where: { id: assessmentId },
    include: { entries: { orderBy: [{ month: 'asc' }] } },
  });

  return {
    assessment: serializeKpiAssessment(saved),
    entriesWritten: computedEntries.length,
    wasUpdated: Boolean(existing),
  };
}

export async function applySyncedKpiEntriesTx(
  tx: PrismaLike,
  assessment: SerializedKpiAssessment,
  newEntries: KpiMonthlyEntryInput[]
): Promise<SerializedKpiAssessment> {
  if (newEntries.length === 0) {
    return assessment;
  }

  const inputMap = new Map<string, KpiMonthlyEntryInput>();
  for (const e of assessment.entries) {
    inputMap.set(`${e.indicatorCode}:${e.month}`, {
      indicatorCode: e.indicatorCode,
      month: e.month,
      numerator: e.numerator,
      denominator: e.denominator,
      achievementPct: e.achievementPct,
      notes: e.notes,
    });
  }
  for (const ne of newEntries) {
    inputMap.set(`${ne.indicatorCode}:${ne.month}`, ne);
  }

  const indMap = new Map(assessment.indicators.map((i) => [i.code, i]));
  const computedEntries: KpiComputedEntry[] = [];
  for (const inp of inputMap.values()) {
    const ind = indMap.get(inp.indicatorCode);
    if (!ind) continue;
    const evaluated = evaluateKpiEntry(inp, ind);
    if (evaluated.achievementPct !== null) {
      computedEntries.push(evaluated);
    }
  }

  const summary = computeAssessmentSummary(
    assessment.indicators,
    computedEntries,
    assessment.gradeScale
  );

  await tx.kpiAssessment.update({
    where: { id: assessment.id },
    data: {
      avgScore: summary.avgScore,
      finalGrade: summary.finalGrade,
      activeMonths: summary.activeMonths,
      monthlySummaryJson: JSON.stringify(summary.monthlySummary),
    },
  });

  await tx.kpiMonthlyEntry.deleteMany({ where: { assessmentId: assessment.id } });
  if (computedEntries.length > 0) {
    await tx.kpiMonthlyEntry.createMany({
      data: computedEntries.map((ce) => ({
        assessmentId: assessment.id,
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

  const updated = await tx.kpiAssessment.findUniqueOrThrow({
    where: { id: assessment.id },
    include: { entries: { orderBy: [{ month: 'asc' }] } },
  });

  return serializeKpiAssessment(updated);
}
