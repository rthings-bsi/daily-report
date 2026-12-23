import { ACTUAL_WAREHOUSE_AREAS } from './warehouse-areas';

export const KPI_AREA_SUPERVISORS_SETTING_KEY = 'kpi_area_supervisors';
export const DEFAULT_SUPERVISOR_SIGN_TITLE = 'WAREHOUSE SECT. HEAD';

export interface AreaSupervisorEntry {
  name: string;
  title: string;
}

export type AreaSupervisorMap = Record<string, AreaSupervisorEntry>;

/** Normalize persisted JSON mapping into a clean `area -> { name, title }` record. */
export function normalizeAreaSupervisorMap(raw: unknown): AreaSupervisorMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: AreaSupervisorMap = {};
  for (const [rawKey, val] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key || !val || typeof val !== 'object') continue;
    const rec = val as { name?: unknown; title?: unknown };
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name) continue;
    const title =
      typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : DEFAULT_SUPERVISOR_SIGN_TITLE;
    result[key] = { name, title };
  }
  return result;
}

function findEntryCaseInsensitive(
  map: AreaSupervisorMap,
  areaName: string
): AreaSupervisorEntry | null {
  const target = areaName.trim().toLowerCase();
  if (!target) return null;
  for (const [k, v] of Object.entries(map)) {
    if (k.trim().toLowerCase() === target && v.name.trim()) {
      return v;
    }
  }
  return null;
}

/**
 * Resolve the configured Supervisor / Section Head for a scorecard's area or warehouse scope.
 * Checks exact `area` name first, then matches `gudangId` / `gudangIds` against `ACTUAL_WAREHOUSE_AREAS`
 * (covering merged warehouses such as Gudang 3-4 and Gudang 10-12).
 */
export function resolveAreaSupervisor(
  map: AreaSupervisorMap,
  params: {
    area?: string | null;
    gudangId?: number | null;
    gudangIds?: number[] | null;
  }
): AreaSupervisorEntry | null {
  if (params.area) {
    const exact = findEntryCaseInsensitive(map, params.area);
    if (exact) return exact;
  }

  const ids: number[] = [];
  if (Array.isArray(params.gudangIds) && params.gudangIds.length > 0) {
    ids.push(...params.gudangIds);
  } else if (typeof params.gudangId === 'number' && params.gudangId >= 1 && params.gudangId <= 14) {
    ids.push(params.gudangId);
  }

  if (ids.length > 0) {
    // 1. Exact warehouse list match (e.g. [10,11,12] -> Gudang 10-12, [13] -> Gudang 13)
    const idSet = new Set(ids);
    for (const opt of ACTUAL_WAREHOUSE_AREAS) {
      if (
        opt.gudangIds.length === idSet.size &&
        opt.gudangIds.every((id) => idSet.has(id))
      ) {
        const matched = findEntryCaseInsensitive(map, opt.value);
        if (matched) return matched;
      }
    }
    // 2. Single-gudang fallback against `Gudang N` key or containing merger area (e.g. 10 -> Gudang 10-12)
    if (ids.length === 1) {
      const single = findEntryCaseInsensitive(map, `Gudang ${ids[0]}`);
      if (single) return single;
    }
    for (const opt of ACTUAL_WAREHOUSE_AREAS) {
      if (opt.gudangIds.length > 0 && ids.some((id) => opt.gudangIds.includes(id))) {
        const matched = findEntryCaseInsensitive(map, opt.value);
        if (matched) return matched;
      }
    }
  }

  return null;
}
