import type { KpiEmployee } from '@prisma/client';
import { prisma } from './db';
import { ApiError, hasPermission, type UserContext } from './api-helpers';
import type { ParsedKpiEmployeeRow } from './kpi-employee-excel';
import {
  formatGudangIdsLabel,
  parseWarehouseArea,
  resolveEmployeeAreaInfo,
} from './warehouse-areas';

export function serializeKpiEmployee(row: KpiEmployee) {
  const areaInfo = resolveEmployeeAreaInfo({
    area: (row as { area?: string }).area,
    gudangId: row.gudangId,
    gudangIds: (row as { gudangIds?: string }).gudangIds,
  });

  return {
    id: row.id,
    name: row.name,
    absentNo: row.absentNo,
    jabatan: row.jabatan,
    division: row.division,
    department: row.department,
    area: areaInfo.area,
    gudangId: areaInfo.gudangId,
    gudangIds: areaInfo.gudangIds,
    defaultTemplateId: row.defaultTemplateId,
    isActive: row.isActive,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function canManageEmployees(ctx: UserContext): boolean {
  return ctx.isAdmin || hasPermission(ctx, 'settings');
}

export function getAllowedGudangIds(ctx: UserContext): number[] | null {
  if (ctx.isAdmin || ctx.roleScope === 'global') return null;
  if (ctx.roleScope === 'merger' && ctx.mergerGudangIds && ctx.mergerGudangIds.length > 0) {
    return ctx.mergerGudangIds;
  }
  if (ctx.gudangId && ctx.gudangId >= 1 && ctx.gudangId <= 14) {
    return [ctx.gudangId];
  }
  return [];
}

export function parseGudangIdValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '' || raw === 0 || raw === '0' || raw === 'all') {
    return null;
  }
  const n = typeof raw === 'number' ? raw : parseInt(String(raw), 10);
  if (Number.isInteger(n) && n >= 1 && n <= 14) return n;
  return null;
}

export function hasWriteAreaScope(
  allowed: number[] | null,
  recordGudangIds: number[]
): boolean {
  if (!allowed) return true;
  if (recordGudangIds.length === 0 || allowed.length === 0) return false;
  return recordGudangIds.every((id) => allowed.includes(id));
}

export function hasReadAreaScope(
  allowed: number[] | null,
  recordArea: string,
  recordGudangIds: number[],
  activeOnly: boolean
): boolean {
  if (!allowed) return true;
  if (allowed.length === 0) return false;
  if (recordGudangIds.length > 0) {
    return recordGudangIds.some((id) => allowed.includes(id));
  }
  return activeOnly && !recordArea;
}

export function resolveWriteAreaPayload(
  ctx: UserContext,
  rawAreaOrGudang: unknown
): { area: string; gudangId: number | null; gudangIdsJson: string; gudangIds: number[] } {
  const allowed = getAllowedGudangIds(ctx);
  const parsed = parseWarehouseArea(rawAreaOrGudang);
  if (parsed.error) {
    throw new ApiError(400, parsed.error);
  }

  let area = parsed.area;
  let gudangId = parsed.gudangId;
  let gudangIds = parsed.gudangIds;

  if (allowed) {
    if (gudangIds.length === 0) {
      if (!area && allowed.length === 1) {
        area = formatGudangIdsLabel([allowed[0]]);
        gudangId = allowed[0];
        gudangIds = [allowed[0]];
      } else {
        throw new ApiError(
          403,
          `Pilih area gudang sesuai cakupan akses Anda (${formatGudangIdsLabel(allowed)})`
        );
      }
    } else if (!hasWriteAreaScope(allowed, gudangIds)) {
      throw new ApiError(
        403,
        `Forbidden: Anda hanya dapat mengelola karyawan untuk Gudang ${allowed.join(', ')}`
      );
    }
  }

  return {
    area,
    gudangId,
    gudangIdsJson: JSON.stringify(gudangIds),
    gudangIds,
  };
}

export function assertEmployeeAreaAccess(
  ctx: UserContext,
  row: { area?: string | null; gudangId?: number | null; gudangIds?: string | null }
) {
  const allowed = getAllowedGudangIds(ctx);
  if (!allowed) return;
  const info = resolveEmployeeAreaInfo(row);
  if (!hasWriteAreaScope(allowed, info.gudangIds)) {
    throw new ApiError(403, 'Forbidden: data karyawan berada di luar cakupan gudang Anda');
  }
}

export function rethrowIfStalePrismaClient(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("Unknown argument 'area'") || msg.includes("Unknown argument 'gudangIds'") || msg.includes('Unknown arg')) {
    const clientMsg =
      process.env.NODE_ENV === 'production'
        ? 'Sistem sedang memperbarui struktur data. Silakan muat ulang halaman dan coba lagi.'
        : 'Server dev masih memakai skema Prisma lama sebelum field Area ditambahkan. Silakan restart server Next.js (Ctrl+C lalu npm run dev), lalu coba lagi.';
    throw new ApiError(503, clientMsg);
  }
  throw err;
}

export async function assertUniqueAbsentNo(absentNo: string, excludeId?: string) {
  const normalized = absentNo.trim().toUpperCase();
  if (!normalized) return;

  const existingRows = await prisma.kpiEmployee.findMany({
    where: { NOT: { absentNo: '' } },
    select: { id: true, absentNo: true, name: true },
  });

  const conflict = existingRows.find(
    (r) => r.id !== excludeId && r.absentNo.trim().toUpperCase() === normalized
  );
  if (conflict) {
    throw new ApiError(
      409,
      `No. Absen "${absentNo.trim()}" sudah digunakan oleh ${conflict.name}`
    );
  }
}

export type EmployeeImportMode = 'upsert' | 'skip';

export interface PlannedEmployeeRow {
  rowNumber: number;
  action: 'create' | 'update' | 'skip' | 'error';
  matchedId: string | null;
  reason: string | null;
  name: string;
  absentNo: string;
  jabatan: string;
  department: string;
  division: string;
  area: string;
  gudangId: number | null;
  gudangIds: number[];
  defaultTemplateId: string | null;
  defaultTemplateName: string;
  isActive: boolean;
}

export interface EmployeeImportPlan {
  rows: PlannedEmployeeRow[];
  summary: {
    totalRows: number;
    createCount: number;
    updateCount: number;
    skipCount: number;
    errorCount: number;
  };
}

function normAlnum(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export async function planKpiEmployeeImport(params: {
  ctx: UserContext;
  parsedRows: ParsedKpiEmployeeRow[];
  mode: EmployeeImportMode;
  fallbackAreaRaw?: string | null;
}): Promise<EmployeeImportPlan> {
  const { ctx, parsedRows, mode } = params;
  const allowedGudangs = getAllowedGudangIds(ctx);

  const fallbackParsed = parseWarehouseArea(params.fallbackAreaRaw ?? '');
  if (fallbackParsed.error) {
    throw new ApiError(400, fallbackParsed.error);
  }

  let fallbackArea = fallbackParsed.area;
  let fallbackGudangId = fallbackParsed.gudangId;
  let fallbackGudangIds = fallbackParsed.gudangIds;

  if (allowedGudangs) {
    if (fallbackGudangIds.length > 0 && !hasWriteAreaScope(allowedGudangs, fallbackGudangIds)) {
      throw new ApiError(
        403,
        `Forbidden: Area default berada di luar cakupan akses (${allowedGudangs.join(', ')})`
      );
    }
    if (fallbackGudangIds.length === 0 && !fallbackArea && allowedGudangs.length === 1) {
      fallbackArea = formatGudangIdsLabel([allowedGudangs[0]]);
      fallbackGudangId = allowedGudangs[0];
      fallbackGudangIds = [allowedGudangs[0]];
    }
  }

  const [existingRows, templates] = await Promise.all([
    prisma.kpiEmployee.findMany({
      orderBy: [{ createdAt: 'asc' }],
    }),
    prisma.kpiTemplate.findMany({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        jabatan: true,
        department: true,
        division: true,
        isDefault: true,
      },
    }),
  ]);

  const defaultTpl = templates.find((t) => t.isDefault) ?? templates[0] ?? null;
  const tplNameById = new Map(templates.map((t) => [t.id, t.name]));

  const resolveTemplate = (raw: string): { id: string | null; specified: boolean; error: string | null } => {
    const clean = raw.trim();
    if (!clean) return { id: null, specified: false, error: null };

    const norm = normAlnum(clean);
    if (['default', 'defaulttemplate', 'ikutitemplatedefault'].includes(norm) || clean === '-') {
      return { id: null, specified: true, error: null };
    }

    const found = templates.find(
      (t) =>
        t.id.toLowerCase() === clean.toLowerCase() ||
        t.code.toLowerCase() === clean.toLowerCase() ||
        t.name.toLowerCase() === clean.toLowerCase() ||
        normAlnum(t.name) === norm ||
        normAlnum(t.code) === norm
    );
    if (!found) {
      return { id: null, specified: true, error: `Template KPI "${clean}" tidak ditemukan` };
    }
    return { id: found.id, specified: true, error: null };
  };

  const existingByAbsent = new Map<string, KpiEmployee>();
  const existingByName = new Map<string, KpiEmployee[]>();
  for (const row of existingRows) {
    const absKey = row.absentNo.trim().toUpperCase();
    if (absKey) existingByAbsent.set(absKey, row);
    const nameKey = row.name.trim().toLowerCase();
    if (nameKey) {
      const bucket = existingByName.get(nameKey) ?? [];
      bucket.push(row);
      existingByName.set(nameKey, bucket);
    }
  }

  const seenAbsentNos = new Set<string>();
  const seenNameArea = new Set<string>();
  const seenMatchedIds = new Set<string>();
  const planned: PlannedEmployeeRow[] = [];

  const templateDisplay = (id: string | null) =>
    id ? tplNameById.get(id) ?? 'Custom' : 'Default Template';

  const makeRow = (
    r: ParsedKpiEmployeeRow,
    overrides: Partial<PlannedEmployeeRow> & Pick<PlannedEmployeeRow, 'action' | 'reason'>
  ): PlannedEmployeeRow => {
    const defaultTemplateId = overrides.defaultTemplateId ?? null;
    return {
      rowNumber: r.rowNumber,
      matchedId: null,
      name: r.name.trim() || '—',
      absentNo: r.absentNo.trim(),
      jabatan: r.jabatan || defaultTpl?.jabatan || 'Sub Sect. Head',
      department: r.department || defaultTpl?.department || 'Warehouse',
      division: r.division || defaultTpl?.division || 'SKF - Operation',
      area: '',
      gudangId: null,
      gudangIds: [],
      isActive: r.isActive,
      ...overrides,
      defaultTemplateId,
      defaultTemplateName: templateDisplay(defaultTemplateId),
    };
  };

  for (const r of parsedRows) {
    const name = r.name.trim();
    const absentNo = r.absentNo.trim();
    const absKey = absentNo.toUpperCase();
    const tplRes = resolveTemplate(r.templateRaw);

    let rowError: string | null = null;
    if (!name) {
      rowError = 'Nama Karyawan wajib diisi';
    } else if (r.areaError) {
      rowError = r.areaError;
    } else if (r.statusError) {
      rowError = r.statusError;
    } else if (tplRes.error) {
      rowError = tplRes.error;
    }

    const targetArea = r.areaSpecified ? r.area : fallbackArea;
    const targetGudangId = r.areaSpecified ? r.gudangId : fallbackGudangId;
    const targetGudangIds = r.areaSpecified ? r.gudangIds : fallbackGudangIds;

    if (!rowError && allowedGudangs && !hasWriteAreaScope(allowedGudangs, targetGudangIds)) {
      rowError =
        targetGudangIds.length === 0
          ? `Area gudang wajib dipilih (${allowedGudangs.map((g) => `Gudang ${g}`).join(', ')})`
          : `Area "${targetArea}" berada di luar cakupan akses Anda`;
    }

    if (!rowError && absKey) {
      if (seenAbsentNos.has(absKey)) {
        rowError = `Duplikat No. Absen "${absentNo}" di dalam file`;
      } else {
        seenAbsentNos.add(absKey);
      }
    }

    if (!rowError && !absKey) {
      const naKey = `${name.toLowerCase()}::${targetArea.toLowerCase()}`;
      if (seenNameArea.has(naKey)) {
        rowError = `Duplikat Nama "${name}" di area yang sama dalam file`;
      } else {
        seenNameArea.add(naKey);
      }
    }

    if (rowError) {
      planned.push(
        makeRow(r, {
          action: 'error',
          reason: rowError,
          area: targetArea,
          gudangId: targetGudangId,
          gudangIds: targetGudangIds,
          defaultTemplateId: tplRes.id,
        })
      );
      continue;
    }

    let matched: KpiEmployee | undefined;
    if (absKey) {
      matched = existingByAbsent.get(absKey);
    }
    if (!matched) {
      const sameNameRows = existingByName.get(name.toLowerCase()) ?? [];
      const matchesTargetArea = (e: KpiEmployee) => {
        const info = resolveEmployeeAreaInfo(e as KpiEmployee & { area?: string; gudangIds?: string });
        return info.area.toLowerCase() === targetArea.toLowerCase();
      };
      if (!absKey) {
        matched = sameNameRows.find(matchesTargetArea) ?? sameNameRows[0];
      } else {
        matched =
          sameNameRows.find((e) => !e.absentNo.trim() && matchesTargetArea(e)) ??
          sameNameRows.find((e) => !e.absentNo.trim());
      }
    }

    if (matched) {
      if (seenMatchedIds.has(matched.id)) {
        planned.push(
          makeRow(r, {
            action: 'error',
            reason: `Baris ganda untuk karyawan "${matched.name}" di dalam file`,
            area: targetArea,
            gudangId: targetGudangId,
            gudangIds: targetGudangIds,
            defaultTemplateId: tplRes.id,
          })
        );
        continue;
      }

      const matchedInfo = resolveEmployeeAreaInfo(matched as KpiEmployee & { area?: string; gudangIds?: string });
      if (allowedGudangs && !hasWriteAreaScope(allowedGudangs, matchedInfo.gudangIds)) {
        planned.push(
          makeRow(r, {
            action: 'error',
            reason: `Data "${matched.name}" terdaftar di ${matchedInfo.area || 'Semua / Dept'} (di luar akses Anda)`,
            jabatan: r.jabatan || matched.jabatan,
            department: r.department || matched.department,
            division: r.division || matched.division,
            area: targetArea,
            gudangId: targetGudangId,
            gudangIds: targetGudangIds,
            defaultTemplateId: tplRes.id,
          })
        );
        continue;
      }

      seenMatchedIds.add(matched.id);
      const matchedAbsKey = matched.absentNo.trim().toUpperCase();
      if (matchedAbsKey) seenAbsentNos.add(matchedAbsKey);

      const useFileArea = r.areaSpecified || (!matchedInfo.area && matchedInfo.gudangIds.length === 0);
      const nextArea = useFileArea ? targetArea : matchedInfo.area;
      const nextGudangId = useFileArea ? targetGudangId : matchedInfo.gudangId;
      const nextGudangIds = useFileArea ? targetGudangIds : matchedInfo.gudangIds;
      const nextTemplateId = tplRes.specified ? tplRes.id : matched.defaultTemplateId;

      if (mode === 'skip') {
        planned.push(
          makeRow(r, {
            action: 'skip',
            matchedId: matched.id,
            reason: absKey && matchedAbsKey ? 'No. Absen sudah ada' : 'Nama sudah terdaftar',
            name: matched.name,
            absentNo: absentNo || matched.absentNo,
            jabatan: r.jabatan || matched.jabatan,
            department: r.department || matched.department,
            division: r.division || matched.division,
            area: nextArea,
            gudangId: nextGudangId,
            gudangIds: nextGudangIds,
            defaultTemplateId: nextTemplateId,
            isActive: r.isActiveSpecified ? r.isActive : matched.isActive,
          })
        );
        continue;
      }

      planned.push(
        makeRow(r, {
          action: 'update',
          matchedId: matched.id,
          reason: 'Data diperbarui',
          name,
          absentNo: absentNo || matched.absentNo,
          jabatan: r.jabatan || matched.jabatan,
          department: r.department || matched.department,
          division: r.division || matched.division,
          area: nextArea,
          gudangId: nextGudangId,
          gudangIds: nextGudangIds,
          defaultTemplateId: nextTemplateId,
          isActive: r.isActiveSpecified ? r.isActive : matched.isActive,
        })
      );
      continue;
    }

    const chosenTpl = (tplRes.id ? templates.find((t) => t.id === tplRes.id) : null) ?? defaultTpl;
    planned.push(
      makeRow(r, {
        action: 'create',
        reason: 'Karyawan baru',
        name,
        absentNo,
        jabatan: r.jabatan || chosenTpl?.jabatan || 'Sub Sect. Head',
        department: r.department || chosenTpl?.department || 'Warehouse',
        division: r.division || chosenTpl?.division || 'SKF - Operation',
        area: targetArea,
        gudangId: targetGudangId,
        gudangIds: targetGudangIds,
        defaultTemplateId: tplRes.id,
        isActive: r.isActive,
      })
    );
  }

  return {
    rows: planned,
    summary: {
      totalRows: planned.length,
      createCount: planned.filter((r) => r.action === 'create').length,
      updateCount: planned.filter((r) => r.action === 'update').length,
      skipCount: planned.filter((r) => r.action === 'skip').length,
      errorCount: planned.filter((r) => r.action === 'error').length,
    },
  };
}

const EMPLOYEE_CREATE_CHUNK_SIZE = 100;
const EMPLOYEE_UPDATE_BATCH_SIZE = 6;

export async function commitKpiEmployeeImport(plan: EmployeeImportPlan, username?: string | null) {
  const toCreate = plan.rows.filter((r) => r.action === 'create');
  const toUpdate = plan.rows.filter((r) => r.action === 'update' && r.matchedId);

  try {
    // Hindari interactive $transaction ratusan query berurutan ke Supabase (default timeout 5s
    // memicu "Transaction not found" pada PgBouncer / Vercel produksi).
    for (let i = 0; i < toUpdate.length; i += EMPLOYEE_UPDATE_BATCH_SIZE) {
      const batch = toUpdate.slice(i, i + EMPLOYEE_UPDATE_BATCH_SIZE);
      await Promise.all(
        batch.map((row) =>
          prisma.kpiEmployee.update({
            where: { id: row.matchedId! },
            data: {
              name: row.name,
              absentNo: row.absentNo,
              jabatan: row.jabatan,
              department: row.department,
              division: row.division,
              area: row.area,
              gudangId: row.gudangId,
              gudangIds: JSON.stringify(row.gudangIds),
              defaultTemplateId: row.defaultTemplateId,
              isActive: row.isActive,
            },
          })
        )
      );
    }

    for (let i = 0; i < toCreate.length; i += EMPLOYEE_CREATE_CHUNK_SIZE) {
      const chunk = toCreate.slice(i, i + EMPLOYEE_CREATE_CHUNK_SIZE);
      await prisma.kpiEmployee.createMany({
        data: chunk.map((row) => ({
          name: row.name,
          absentNo: row.absentNo,
          jabatan: row.jabatan,
          department: row.department,
          division: row.division,
          area: row.area,
          gudangId: row.gudangId,
          gudangIds: JSON.stringify(row.gudangIds),
          defaultTemplateId: row.defaultTemplateId,
          isActive: row.isActive,
          createdBy: username || null,
        })),
      });
    }
  } catch (err) {
    rethrowIfStalePrismaClient(err);
  }

  return {
    createdCount: toCreate.length,
    updatedCount: toUpdate.length,
    skippedCount: plan.summary.skipCount,
    errorCount: plan.summary.errorCount,
  };
}
