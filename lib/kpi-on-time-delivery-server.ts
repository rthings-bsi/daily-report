import type { Prisma } from '@prisma/client';
import type { KpiIndicatorRule, KpiMonthlyEntryInput } from './kpi';
import {
  computeOtdMonthlyMetrics,
  getDefaultOnTimeDeliveryRule,
  type OtdMonthPayload,
  type OtdScopeMode,
} from './kpi-on-time-delivery';
import {
  applySyncedKpiEntriesTx,
  serializeKpiAssessment,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

export const OTD_SETTING_PREFIX = 'kpi_otd_v1:';

function normOwner(owner: string): string {
  return owner.trim().toLowerCase() || 'admin';
}

export function otdKey(owner: string, year: number): string {
  return `${OTD_SETTING_PREFIX}${normOwner(owner)}:${year}`;
}

export function parseOtdKey(key: string): { owner: string; year: number } | null {
  if (!key.startsWith(OTD_SETTING_PREFIX)) return null;
  const parts = key.slice(OTD_SETTING_PREFIX.length).split(':');
  if (parts.length !== 2) return null;
  const year = parseInt(parts[1], 10);
  if (!parts[0] || !Number.isInteger(year) || year < 2020) return null;
  return { owner: parts[0], year };
}

export interface StoredOtdYearRecord {
  owner: string;
  year: number;
  months: OtdMonthPayload[];
  updatedAt: string;
  sourceFileName?: string | null;
}

export async function listOtdRecordsByOwners(
  client: PrismaLike,
  params: { owners?: string[]; year?: number }
): Promise<StoredOtdYearRecord[]> {
  const rows = await client.systemSetting.findMany({
    where: { key: { startsWith: OTD_SETTING_PREFIX } },
    orderBy: { key: 'asc' },
  });
  const allowedOwners = params.owners ? new Set(params.owners.map(normOwner)) : null;
  const result: StoredOtdYearRecord[] = [];
  for (const row of rows) {
    const meta = parseOtdKey(row.key);
    if (!meta) continue;
    if (allowedOwners && !allowedOwners.has(meta.owner)) continue;
    if (params.year !== undefined && meta.year !== params.year) continue;
    try {
      const parsed = JSON.parse(row.value) as Partial<StoredOtdYearRecord>;
      result.push({
        owner: meta.owner,
        year: meta.year,
        months: Array.isArray(parsed.months) ? parsed.months : [],
        updatedAt: parsed.updatedAt || row.updatedAt.toISOString(),
        sourceFileName: parsed.sourceFileName ?? null,
      });
    } catch {
      /* ignore corrupt snapshot */
    }
  }
  return result;
}

export async function resolveOfficialOtdOwner(
  client: PrismaLike,
  params: { year: number; managerUsernames: string[] }
): Promise<string | null> {
  if (params.managerUsernames.length === 0) return null;
  const rankMap = new Map<string, number>();
  params.managerUsernames.forEach((u, idx) => rankMap.set(normOwner(u), idx));

  const records = await listOtdRecordsByOwners(client, {
    owners: params.managerUsernames,
    year: params.year,
  });

  let bestOwner: string | null = null;
  let bestTime = -1;
  let bestRank = Number.MAX_SAFE_INTEGER;

  for (const rec of records) {
    if (!rec.months.some((m) => m.totalShipment > 0 || m.gate131Total > 0)) continue;
    const t = Date.parse(rec.updatedAt) || 0;
    const rank = rankMap.get(rec.owner) ?? Number.MAX_SAFE_INTEGER;
    if (t > bestTime || (t === bestTime && rank < bestRank)) {
      bestOwner = rec.owner;
      bestTime = t;
      bestRank = rank;
    }
  }
  return bestOwner;
}

export async function saveOtdMonthsTx(
  tx: PrismaLike,
  params: {
    owner: string;
    year: number;
    incomingMonths: OtdMonthPayload[];
    sourceFileName: string | null;
  }
): Promise<{ monthsSaved: number; totalShipment: number }> {
  const key = otdKey(params.owner, params.year);
  const existingRow = await tx.systemSetting.findUnique({ where: { key } });
  const monthMap = new Map<number, OtdMonthPayload>();

  if (existingRow?.value) {
    try {
      const parsed = JSON.parse(existingRow.value) as Partial<StoredOtdYearRecord>;
      if (Array.isArray(parsed.months)) {
        for (const m of parsed.months) {
          if (m && Number.isInteger(m.month) && m.month >= 1 && m.month <= 12) {
            monthMap.set(m.month, m);
          }
        }
      }
    } catch {
      /* reset corrupt */
    }
  }

  let totalShipment = 0;
  for (const inc of params.incomingMonths) {
    monthMap.set(inc.month, { ...inc, year: params.year });
    totalShipment += inc.totalShipment;
  }

  const merged = Array.from(monthMap.values()).sort((a, b) => a.month - b.month);
  const payload: StoredOtdYearRecord = {
    owner: normOwner(params.owner),
    year: params.year,
    months: merged,
    updatedAt: new Date().toISOString(),
    sourceFileName: params.sourceFileName,
  };

  await tx.systemSetting.upsert({
    where: { key },
    update: { value: JSON.stringify(payload) },
    create: { key, value: JSON.stringify(payload) },
  });

  return { monthsSaved: params.incomingMonths.length, totalShipment };
}

export async function deleteOtdData(
  client: PrismaLike,
  params: { owner: string; year: number; month?: number }
): Promise<number> {
  const key = otdKey(params.owner, params.year);
  const existingRow = await client.systemSetting.findUnique({ where: { key } });
  if (!existingRow?.value) return 0;

  if (!params.month) {
    let count = 0;
    try {
      const parsed = JSON.parse(existingRow.value) as Partial<StoredOtdYearRecord>;
      count = Array.isArray(parsed.months) ? parsed.months.length : 0;
    } catch {
      count = 0;
    }
    await client.systemSetting.deleteMany({ where: { key } });
    return count;
  }

  let months: OtdMonthPayload[] = [];
  try {
    const parsed = JSON.parse(existingRow.value) as Partial<StoredOtdYearRecord>;
    months = Array.isArray(parsed.months) ? parsed.months : [];
  } catch {
    months = [];
  }

  const remaining = months.filter((m) => m.month !== params.month);
  if (remaining.length === months.length) return 0;
  if (remaining.length === 0) {
    await client.systemSetting.deleteMany({ where: { key } });
  } else {
    await client.systemSetting.update({
      where: { key },
      data: {
        value: JSON.stringify({
          owner: normOwner(params.owner),
          year: params.year,
          months: remaining,
          updatedAt: new Date().toISOString(),
        }),
      },
    });
  }
  return 1;
}

export function resolveAutoOtdScopeMode(
  gudangId: number,
  records: OtdMonthPayload[],
  preferred?: OtdScopeMode
): OtdScopeMode {
  if (preferred === 'all' || preferred === 'gate_13_1') return preferred;
  if (gudangId === 13 && records.some((r) => r.gate131Total > 0)) {
    return 'gate_13_1';
  }
  return 'all';
}

export async function collectOnTimeDeliverySyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    scopeMode?: OtdScopeMode;
    ownerUsername?: string;
    indicators: KpiIndicatorRule[];
  }
): Promise<{ entries: KpiMonthlyEntryInput[]; totalCount: number; skipped: boolean; scopeMode: OtdScopeMode }> {
  const rule = getDefaultOnTimeDeliveryRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], totalCount: 0, skipped: true, scopeMode: params.scopeMode ?? 'all' };
  }

  const records = await listOtdRecordsByOwners(client, {
    owners: params.ownerUsername ? [params.ownerUsername] : undefined,
    year: params.year,
  });
  const monthPayloads = records[0]?.months ?? [];
  const effectiveScope = resolveAutoOtdScopeMode(params.gudangId, monthPayloads, params.scopeMode);

  const { months, summary } = computeOtdMonthlyMetrics({
    records: monthPayloads,
    scopeMode: effectiveScope,
    indicatorRule: rule,
  });

  const scopeLabel = effectiveScope === 'gate_13_1' ? 'Gate 13.1' : 'Semua Shipment';
  const entries: KpiMonthlyEntryInput[] = [];
  for (const m of months) {
    const total = effectiveScope === 'gate_13_1' ? m.gate131Total : m.totalShipment;
    const ontime = effectiveScope === 'gate_13_1' ? m.gate131Ontime : m.ontime;
    const judgeKosong = effectiveScope === 'gate_13_1' ? m.gate131JudgeKosong : m.judgeKosong;
    const delay = effectiveScope === 'gate_13_1' ? m.gate131Delay : m.delay;
    const effOntime = effectiveScope === 'gate_13_1' ? m.gate131EffectiveOntime : m.effectiveOntime;
    const ach = effectiveScope === 'gate_13_1' ? m.gate131AchievementPct : m.achievementPct;

    if (total > 0 && ach !== null) {
      entries.push({
        indicatorCode: rule.code,
        month: m.month,
        numerator: effOntime,
        denominator: total,
        achievementPct: ach,
        notes: `Auto dari On Time Delivery (${scopeLabel}: ${effOntime}/${total}, ONTIME ${ontime} + Judge Kosong ${judgeKosong}, Delay ${delay})`,
      });
    }
  }

  return { entries, totalCount: summary.totalShipment, skipped: false, scopeMode: effectiveScope };
}

export async function syncOnTimeDeliveryToAssessmentTx(
  tx: Prisma.TransactionClient,
  params: {
    year: number;
    gudangId: number;
    scopeMode?: OtdScopeMode;
    assessmentId: string;
    ownerUsername?: string;
  }
): Promise<SerializedKpiAssessment | null> {
  const assessmentRow = await tx.kpiAssessment.findUnique({
    where: { id: params.assessmentId },
    include: { entries: true },
  });
  if (!assessmentRow) return null;

  const assessment = serializeKpiAssessment(assessmentRow);
  const collected = await collectOnTimeDeliverySyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    scopeMode: params.scopeMode,
    ownerUsername: params.ownerUsername || assessmentRow.createdBy || undefined,
    indicators: assessment.indicators,
  });
  if (collected.skipped) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
