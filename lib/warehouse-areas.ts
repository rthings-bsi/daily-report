import { GUDANG_LIST, GUDANG_PREFIX } from './gudang';

export interface WarehouseAreaOption {
  value: string;
  label: string;
  gudangIds: number[];
  kind: 'unit' | 'gudang' | 'merger' | 'custom';
}

export const ACTUAL_WAREHOUSE_AREAS: WarehouseAreaOption[] = [
  { value: 'Office Warehouse', label: 'Office Warehouse', gudangIds: [], kind: 'unit' },
  { value: 'Repair & Retur', label: 'Repair & Retur', gudangIds: [], kind: 'unit' },
  { value: 'Raw Material', label: 'Raw Material', gudangIds: [], kind: 'unit' },
  { value: 'Forklift & S.Box', label: 'Forklift & S.Box', gudangIds: [], kind: 'unit' },
  { value: 'Gudang 1', label: 'Gudang 1 (5A)', gudangIds: [1], kind: 'gudang' },
  { value: 'Gudang 2', label: 'Gudang 2 (5B)', gudangIds: [2], kind: 'gudang' },
  { value: 'Gudang 3-4', label: 'Gudang 3-4 (Merger)', gudangIds: [3, 4], kind: 'merger' },
  { value: 'Gudang 5', label: 'Gudang 5 (5E)', gudangIds: [5], kind: 'gudang' },
  { value: 'Gudang 10-12', label: 'Gudang 10-12 (Merger)', gudangIds: [10, 11, 12], kind: 'merger' },
  { value: 'Gudang 13', label: 'Gudang 13 (5M)', gudangIds: [13], kind: 'gudang' },
  { value: 'Gudang 14', label: 'Gudang 14 (5N)', gudangIds: [14], kind: 'gudang' },
];

export const EXTRA_SINGLE_GUDANG_AREAS: WarehouseAreaOption[] = GUDANG_LIST.filter(
  (g) => ![1, 2, 5, 13, 14].includes(g.gudangId)
).map((g) => ({
  value: g.name,
  label: `${g.name} (${g.prefix})`,
  gudangIds: [g.gudangId],
  kind: 'gudang',
}));

const UNIT_AREA_ALIASES: Record<string, string> = {
  officewarehouse: 'Office Warehouse',
  officewh: 'Office Warehouse',
  office: 'Office Warehouse',
  repairretur: 'Repair & Retur',
  repairandretur: 'Repair & Retur',
  repairreturn: 'Repair & Retur',
  repairandreturn: 'Repair & Retur',
  repair: 'Repair & Retur',
  retur: 'Repair & Retur',
  rawmaterial: 'Raw Material',
  rawmat: 'Raw Material',
  forkliftsbox: 'Forklift & S.Box',
  forkliftandsbox: 'Forklift & S.Box',
  forklift: 'Forklift & S.Box',
  sbox: 'Forklift & S.Box',
};

const ALL_GUDANG_KEYWORDS = new Set([
  '-',
  'all',
  'semua',
  'semuagudang',
  'semuaarea',
  'semuadept',
  'semuagudangdept',
  'dept',
  'global',
  'deptglobal',
  'alldept',
  '0',
]);

function normAlnum(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function formatGudangIdsLabel(ids: number[]): string {
  const unique = Array.from(new Set(ids.filter((n) => Number.isInteger(n) && n >= 1 && n <= 14))).sort(
    (a, b) => a - b
  );
  if (unique.length === 0) return '';
  if (unique.length === 1) return `Gudang ${unique[0]}`;

  const isContiguous = unique.every((n, i) => i === 0 || n === unique[i - 1] + 1);
  if (isContiguous) {
    return `Gudang ${unique[0]}-${unique[unique.length - 1]}`;
  }
  return `Gudang ${unique.join(', ')}`;
}

export interface ParsedWarehouseArea {
  area: string;
  gudangId: number | null;
  gudangIds: number[];
  specified: boolean;
  error: string | null;
}

export function parseWarehouseArea(raw: unknown): ParsedWarehouseArea {
  const trimmed = String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!trimmed) {
    return { area: '', gudangId: null, gudangIds: [], specified: false, error: null };
  }

  const norm = normAlnum(trimmed);
  if (ALL_GUDANG_KEYWORDS.has(norm) || trimmed === '-') {
    return { area: '', gudangId: null, gudangIds: [], specified: true, error: null };
  }

  // Known operational areas (Office Warehouse, Repair & Retur, Raw Material, Forklift & S.Box)
  if (UNIT_AREA_ALIASES[norm]) {
    return {
      area: UNIT_AREA_ALIASES[norm],
      gudangId: null,
      gudangIds: [],
      specified: true,
      error: null,
    };
  }

  // SLOC prefix code (5A..5N or 5M01)
  const slocMatch = trimmed.toUpperCase().match(/^(5[A-N])(?:[0-9A-Z]{0,2})?$/);
  if (slocMatch && GUDANG_PREFIX[slocMatch[1]]) {
    const id = GUDANG_PREFIX[slocMatch[1]];
    return {
      area: `Gudang ${id}`,
      gudangId: id,
      gudangIds: [id],
      specified: true,
      error: null,
    };
  }

  // Strip optional trailing annotation like "(5M)" or "(Merger)" and optional leading "Gudang" prefix
  const withoutParens = trimmed.replace(/\s*\([^)]*\)\s*$/g, '').trim();
  const hasGudangPrefix = /^(?:gudang|gdg|gd|wh|warehouse|g)(?:[\s.#:\-]+|(?=\d))/i.test(withoutParens);
  const body = withoutParens.replace(/^(?:gudang|gdg|gd|wh|warehouse|g)(?:[\s.#:\-]+|(?=\d))/i, '').trim();

  // Check if body looks like a single number, range (3-4, 10-12), or list (10, 11, 12 / 3 & 4)
  if (/^[\d\s,\-&/–]+(?:\s*(?:s\/d|sd|to|dan)\s*[\d\s]+)*$/i.test(body) && /\d/.test(body)) {
    const parts = body
      .replace(/\s*(?:dan)\s*/gi, ',')
      .split(/[,&/]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const collected: number[] = [];
    let invalid = false;

    for (const part of parts) {
      const rangeMatch = part.match(/^(\d{1,3})\s*(?:-|–|s\/d|sd|to)\s*(\d{1,3})$/i);
      if (rangeMatch) {
        const start = parseInt(rangeMatch[1], 10);
        const end = parseInt(rangeMatch[2], 10);
        if (start < 1 || end > 14 || start > end) {
          invalid = true;
          break;
        }
        for (let n = start; n <= end; n++) collected.push(n);
        continue;
      }

      const singleMatch = part.match(/^(\d{1,3})$/);
      if (singleMatch) {
        const num = parseInt(singleMatch[1], 10);
        if (num < 1 || num > 14) {
          invalid = true;
          break;
        }
        collected.push(num);
        continue;
      }

      invalid = true;
      break;
    }

    if (invalid || collected.length === 0) {
      return {
        area: '',
        gudangId: null,
        gudangIds: [],
        specified: true,
        error: `Area/Gudang "${trimmed}" tidak valid (gunakan Gudang 1–14, merger mis. Gudang 3-4, atau nama area seperti Office Warehouse)`,
      };
    }

    const uniqueIds = Array.from(new Set(collected)).sort((a, b) => a - b);
    return {
      area: formatGudangIdsLabel(uniqueIds),
      gudangId: uniqueIds[0],
      gudangIds: uniqueIds,
      specified: true,
      error: null,
    };
  }

  // If prefixed with Gudang/Gdg and contains invalid digits (e.g. "Gudang #99"), reject
  if (hasGudangPrefix && /\d/.test(body)) {
    return {
      area: '',
      gudangId: null,
      gudangIds: [],
      specified: true,
      error: `Area/Gudang "${trimmed}" tidak valid (gunakan Gudang 1–14, merger mis. Gudang 3-4, atau nama area seperti Office Warehouse)`,
    };
  }

  // Accept any other descriptive non-numbered operational area (trimmed)
  return {
    area: trimmed,
    gudangId: null,
    gudangIds: [],
    specified: true,
    error: null,
  };
}

export function parseGudangIdsJson(
  rawJson: string | null | undefined,
  legacyGudangId?: number | null
): number[] {
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        const clean = parsed
          .map((x) => Number(x))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 14);
        if (clean.length > 0) return Array.from(new Set(clean)).sort((a, b) => a - b);
      }
    } catch {
      /* ignore invalid json */
    }
  }
  if (legacyGudangId && legacyGudangId >= 1 && legacyGudangId <= 14) {
    return [legacyGudangId];
  }
  return [];
}

export function resolveEmployeeAreaInfo(row: {
  area?: string | null;
  gudangId?: number | null;
  gudangIds?: string | null;
}): { area: string; gudangId: number | null; gudangIds: number[] } {
  const gudangIds = parseGudangIdsJson(row.gudangIds, row.gudangId);
  const rawArea = (row.area ?? '').trim();
  if (rawArea) {
    // Backfill gudangIds if rawArea represents Gudang/merger and gudangIds is still empty
    const parsed = gudangIds.length === 0 ? parseWarehouseArea(rawArea) : null;
    const effectiveIds = parsed && parsed.gudangIds.length > 0 ? parsed.gudangIds : gudangIds;
    return {
      area: rawArea,
      gudangId: effectiveIds[0] ?? row.gudangId ?? null,
      gudangIds: effectiveIds,
    };
  }
  if (gudangIds.length > 0) {
    return {
      area: formatGudangIdsLabel(gudangIds),
      gudangId: gudangIds[0],
      gudangIds,
    };
  }
  return { area: '', gudangId: null, gudangIds: [] };
}

const ACTUAL_ORDER_MAP = new Map(ACTUAL_WAREHOUSE_AREAS.map((a, idx) => [a.value, idx]));

export function compareEmployeeAreas(a: string, b: string): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;

  const idxA = ACTUAL_ORDER_MAP.get(a);
  const idxB = ACTUAL_ORDER_MAP.get(b);
  if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
  if (idxA !== undefined) return -1;
  if (idxB !== undefined) return 1;

  const numA = a.match(/^Gudang\s+(\d+)/i);
  const numB = b.match(/^Gudang\s+(\d+)/i);
  if (numA && numB) return parseInt(numA[1], 10) - parseInt(numB[1], 10);
  if (numA) return -1;
  if (numB) return 1;

  return a.localeCompare(b, 'id');
}
