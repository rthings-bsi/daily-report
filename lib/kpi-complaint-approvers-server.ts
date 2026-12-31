import { prisma } from '@/lib/db';
import type { UserContext } from '@/lib/api-helpers';
import { canEditKpiTabs, resolveKpiAccessScope } from '@/lib/kpi-server';

export const KPI_COMPLAINT_APPROVER_GUDANGS_KEY = 'kpi_complaint_approver_gudangs';

export interface SpvApproverUserDTO {
  username: string;
  role: string;
  roleName: string;
  roleScope: 'global' | 'gudang' | 'merger';
  gudangId: number | null;
  mergerGudangIds: number[];
}

export interface ComplaintApprovalScope {
  canReview: boolean;
  isGlobal: boolean;
  allowedGudangs: number[] | null;
  hasExplicitMapping: boolean;
}

function normalizeGudangIdList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((v) => Number(v))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 14)
    )
  ).sort((a, b) => a - b);
}

/** Normalize persisted JSON mapping into `username -> sorted unique gudangIds (1..14)`. */
export function normalizeApproverGudangMap(raw: unknown): Record<string, number[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number[]> = {};
  for (const [rawKey, val] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key) continue;
    result[key] = normalizeGudangIdList(val);
  }
  return result;
}

export async function getComplaintApproverGudangMap(): Promise<Record<string, number[]>> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: KPI_COMPLAINT_APPROVER_GUDANGS_KEY },
  });
  if (!row?.value) return {};
  try {
    return normalizeApproverGudangMap(JSON.parse(row.value));
  } catch {
    return {};
  }
}

function findMappedGudangs(
  map: Record<string, number[]>,
  username: string
): number[] | undefined {
  const target = username.trim().toLowerCase();
  if (!target) return undefined;
  for (const [k, v] of Object.entries(map)) {
    if (k.trim().toLowerCase() === target) {
      return v;
    }
  }
  return undefined;
}

/**
 * Resolve effective approval scope for KPI Data Pendukung complaints:
 * - `admin`: global (all warehouses + Dept/Umum).
 * - Non-admin with `kpi:edit-tabs` + explicit mapping in `SystemSetting`: strictly those warehouses.
 * - Non-admin with `kpi:edit-tabs` without explicit mapping:
 *   - `gudang`/`merger` role: fallback to `resolveKpiAccessScope(ctx)`.
 *   - `global` role (e.g. `spv_wh`): fail-closed (`[]`) until Admin assigns warehouses.
 */
export async function resolveComplaintApprovalScope(
  ctx: UserContext
): Promise<ComplaintApprovalScope> {
  if (ctx.isAdmin) {
    return { canReview: true, isGlobal: true, allowedGudangs: null, hasExplicitMapping: false };
  }
  if (!canEditKpiTabs(ctx)) {
    return { canReview: false, isGlobal: false, allowedGudangs: [], hasExplicitMapping: false };
  }

  const map = await getComplaintApproverGudangMap();
  const explicit = findMappedGudangs(map, ctx.username);
  if (explicit !== undefined) {
    return {
      canReview: true,
      isGlobal: false,
      allowedGudangs: explicit,
      hasExplicitMapping: true,
    };
  }

  const roleScope = resolveKpiAccessScope(ctx);
  if (!roleScope.isGlobal) {
    return {
      canReview: true,
      isGlobal: false,
      allowedGudangs: roleScope.allowedGudangs ?? [],
      hasExplicitMapping: false,
    };
  }

  return { canReview: true, isGlobal: false, allowedGudangs: [], hasExplicitMapping: false };
}

/** List non-admin users whose role grants `kpi:edit-tabs`. */
export async function listSpvApproverUsers(): Promise<SpvApproverUserDTO[]> {
  const roles = await prisma.roleConfig.findMany({
    select: { roleId: true, name: true, scope: true, gudangIds: true, permissions: true },
  });

  const roleMap = new Map<
    string,
    {
      name: string;
      scope: 'global' | 'gudang' | 'merger';
      gudangIds: number[];
    }
  >();

  for (const r of roles) {
    if (r.roleId === 'admin') continue;
    let perms: unknown = [];
    try {
      perms = JSON.parse(r.permissions);
    } catch {
      perms = [];
    }
    if (!Array.isArray(perms) || !perms.includes('kpi:edit-tabs')) continue;

    let mergerIds: number[] = [];
    try {
      mergerIds = r.gudangIds ? normalizeGudangIdList(JSON.parse(r.gudangIds)) : [];
    } catch {
      mergerIds = [];
    }
    const safeScope: 'global' | 'gudang' | 'merger' =
      r.scope === 'global' ? 'global' : r.scope === 'merger' ? 'merger' : 'gudang';

    roleMap.set(r.roleId, { name: r.name, scope: safeScope, gudangIds: mergerIds });
  }

  if (roleMap.size === 0) return [];

  const users = await prisma.user.findMany({
    where: { role: { in: Array.from(roleMap.keys()) } },
    select: { username: true, role: true, gudangId: true },
    orderBy: [{ username: 'asc' }],
  });

  return users.map((u) => {
    const r = roleMap.get(u.role)!;
    return {
      username: u.username,
      role: u.role,
      roleName: r.name,
      roleScope: r.scope,
      gudangId: u.gudangId,
      mergerGudangIds: r.gudangIds,
    };
  });
}
