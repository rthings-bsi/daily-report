import type { Prisma } from '@prisma/client';
import type { KpiIndicatorRule, KpiMonthlyEntryInput } from './kpi';
import {
  computeTransactionAccuracyMonthlyMetrics,
  getDefaultTransactionAccuracyRule,
  TX_ACC_INCLUDED_MVTS_LIST,
  TX_ACC_MAX_FAILED_ROWS_PER_MONTH,
  type TxAccDateBucket,
  type TxAccMonthPayload,
  type TxAccMonthlyInput,
} from './kpi-transaction-accuracy';
import {
  applySyncedKpiEntriesTx,
  formatKpiModuleScopeLabel,
  serializeKpiAssessment,
  type PrismaLike,
  type SerializedKpiAssessment,
} from './kpi-server';

export const TX_ACC_SETTING_PREFIX = 'kpi_tx_acc_v4:';

function normOwner(owner: string): string {
  return owner.trim().toLowerCase() || 'admin';
}

export function txAccKey(owner: string, year: number, month: number): string {
  return `${TX_ACC_SETTING_PREFIX}${normOwner(owner)}:${year}:${month}`;
}

export function parseTxAccKey(
  key: string
): { owner: string; year: number; month: number } | null {
  if (!key.startsWith(TX_ACC_SETTING_PREFIX)) return null;
  const parts = key.slice(TX_ACC_SETTING_PREFIX.length).split(':');
  if (parts.length !== 3) return null;
  const year = parseInt(parts[1], 10);
  const month = parseInt(parts[2], 10);
  if (!parts[0] || !Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { owner: parts[0], year, month };
}

function matchesGudangScope(
  gudangId: number | null,
  filterGudangId: number,
  filterGudangIds?: number[]
): boolean {
  if (Array.isArray(filterGudangIds) && filterGudangIds.length > 0) {
    return gudangId !== null && filterGudangIds.includes(gudangId);
  }
  if (filterGudangId > 0) return gudangId === filterGudangId;
  if (filterGudangId < 0) return false;
  return true;
}

export interface StoredTxAccMonthRecord extends TxAccMonthPayload {
  owner: string;
  updatedAt: string;
  sourceFileName?: string | null;
  pairedMatDocFiltered?: boolean;
}

/**
 * Legacy-snapshot normalizer: strips failed rows whose `matDoc` appears > 1 time
 * (paired/multi-item move documents) and adjusts daily failed counts accordingly.
 */
function normalizeLegacyPairedFailures(rec: StoredTxAccMonthRecord): StoredTxAccMonthRecord {
  if (rec.pairedMatDocFiltered || rec.failedRows.length === 0) return rec;
  const docCounts = new Map<string, number>();
  for (const fr of rec.failedRows) {
    const doc = fr.matDoc?.trim();
    if (doc) docCounts.set(doc, (docCounts.get(doc) ?? 0) + 1);
  }
  let hasPaired = false;
  for (const c of docCounts.values()) {
    if (c > 1) {
      hasPaired = true;
      break;
    }
  }
  if (!hasPaired) return rec;

  const datesClone: Record<string, Record<string, TxAccDateBucket>> = {};
  for (const [d, byG] of Object.entries(rec.dates)) {
    datesClone[d] = {};
    for (const [gKey, b] of Object.entries(byG)) {
      datesClone[d][gKey] = { total: b.total, failed: b.failed };
    }
  }

  const keptFailed: StoredTxAccMonthRecord['failedRows'] = [];
  for (const fr of rec.failedRows) {
    const doc = fr.matDoc?.trim();
    if (doc && (docCounts.get(doc) ?? 0) > 1) {
      const gKey = String(fr.gudangId ?? 0);
      const bucket = datesClone[fr.postDate]?.[gKey];
      if (bucket && bucket.failed > 0) {
        bucket.failed = Math.max(0, bucket.failed - 1);
      }
      continue;
    }
    keptFailed.push(fr);
  }

  return {
    ...rec,
    dates: datesClone,
    failedRows: keptFailed,
    pairedMatDocFiltered: true,
  };
}

export async function listTxAccRecordsByOwners(
  client: PrismaLike,
  params: { owners?: string[]; year?: number }
): Promise<StoredTxAccMonthRecord[]> {
  const rows = await client.systemSetting.findMany({
    where: { key: { startsWith: TX_ACC_SETTING_PREFIX } },
    orderBy: { key: 'asc' },
  });
  const allowedOwners = params.owners ? new Set(params.owners.map(normOwner)) : null;
  const result: StoredTxAccMonthRecord[] = [];
  for (const row of rows) {
    const meta = parseTxAccKey(row.key);
    if (!meta) continue;
    if (allowedOwners && !allowedOwners.has(meta.owner)) continue;
    if (params.year !== undefined && meta.year !== params.year) continue;
    try {
      const parsed = JSON.parse(row.value) as Partial<StoredTxAccMonthRecord>;
      result.push(
        normalizeLegacyPairedFailures({
          owner: meta.owner,
          year: meta.year,
          month: meta.month,
          dates: parsed.dates && typeof parsed.dates === 'object' ? parsed.dates : {},
          failedRows: Array.isArray(parsed.failedRows) ? parsed.failedRows : [],
          failedRowsTruncated: Boolean(parsed.failedRowsTruncated),
          updatedAt: parsed.updatedAt || row.updatedAt.toISOString(),
          sourceFileName: parsed.sourceFileName ?? null,
          pairedMatDocFiltered: Boolean(parsed.pairedMatDocFiltered),
        })
      );
    } catch {
      /* ignore corrupt snapshot */
    }
  }
  return result;
}

export async function resolveOfficialTxAccOwner(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    managerUsernames: string[];
  }
): Promise<string | null> {
  if (params.managerUsernames.length === 0) return null;
  const rankMap = new Map<string, number>();
  params.managerUsernames.forEach((u, idx) => rankMap.set(normOwner(u), idx));

  const records = await listTxAccRecordsByOwners(client, {
    owners: params.managerUsernames,
    year: params.year,
  });

  let bestOwner: string | null = null;
  let bestTime = -1;
  let bestRank = Number.MAX_SAFE_INTEGER;

  for (const rec of records) {
    let hasScopeData = false;
    for (const byG of Object.values(rec.dates)) {
      for (const [gKeyStr, b] of Object.entries(byG)) {
        const gId = parseInt(gKeyStr, 10) || 0;
        if (b.total > 0 && matchesGudangScope(gId > 0 ? gId : null, params.gudangId, params.gudangIds)) {
          hasScopeData = true;
          break;
        }
      }
      if (hasScopeData) break;
    }
    if (!hasScopeData) continue;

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

export async function saveTxAccMonthsTx(
  tx: PrismaLike,
  params: {
    owner: string;
    incomingMonths: TxAccMonthPayload[];
    replaceMode: 'by_date' | 'by_month';
    allowedGudangs?: number[] | null;
    sourceFileName: string | null;
  }
): Promise<{ datesReplaced: number; totalRows: number; failedRows: number }> {
  const nowIso = new Date().toISOString();
  const allowedSet = params.allowedGudangs ? new Set(params.allowedGudangs) : null;
  let datesReplaced = 0;
  let totalRows = 0;
  let failedRows = 0;

  for (const incoming of params.incomingMonths) {
    const key = txAccKey(params.owner, incoming.year, incoming.month);
    const existingRow = await tx.systemSetting.findUnique({ where: { key } });
    let mergedDates: Record<string, Record<string, TxAccDateBucket>> = {};
    let mergedFailed = [] as TxAccMonthPayload['failedRows'];

    if (existingRow?.value) {
      try {
        const parsed = JSON.parse(existingRow.value) as Partial<StoredTxAccMonthRecord>;
        mergedDates = parsed.dates && typeof parsed.dates === 'object' ? { ...parsed.dates } : {};
        mergedFailed = Array.isArray(parsed.failedRows) ? [...parsed.failedRows] : [];
      } catch {
        mergedDates = {};
        mergedFailed = [];
      }
    }

    const incomingGudangKeys = new Set<string>();
    const incomingDateKeys = Object.keys(incoming.dates);
    for (const d of incomingDateKeys) {
      for (const gKey of Object.keys(incoming.dates[d])) {
        incomingGudangKeys.add(gKey);
      }
    }

    if (params.replaceMode === 'by_month') {
      for (const d of Object.keys(mergedDates)) {
        const byG = { ...mergedDates[d] };
        for (const gKey of Object.keys(byG)) {
          const gNum = parseInt(gKey, 10) || 0;
          const isAffected = allowedSet
            ? gNum > 0 && allowedSet.has(gNum)
            : incomingGudangKeys.has(gKey);
          if (isAffected) delete byG[gKey];
        }
        if (Object.keys(byG).length === 0) delete mergedDates[d];
        else mergedDates[d] = byG;
      }
      mergedFailed = mergedFailed.filter((fr) => {
        const gNum = fr.gudangId ?? 0;
        const isAffected = allowedSet
          ? gNum > 0 && allowedSet.has(gNum)
          : incomingGudangKeys.has(String(gNum));
        return !isAffected;
      });
    } else {
      const dateSet = new Set(incomingDateKeys);
      for (const d of incomingDateKeys) {
        if (!mergedDates[d]) continue;
        const byG = { ...mergedDates[d] };
        for (const gKey of Object.keys(incoming.dates[d])) {
          delete byG[gKey];
        }
        if (Object.keys(byG).length === 0) delete mergedDates[d];
        else mergedDates[d] = byG;
      }
      mergedFailed = mergedFailed.filter((fr) => {
        if (!dateSet.has(fr.postDate)) return true;
        const gKey = String(fr.gudangId ?? 0);
        return !incoming.dates[fr.postDate]?.[gKey];
      });
    }

    for (const d of incomingDateKeys) {
      datesReplaced += 1;
      const targetByG = mergedDates[d] ? { ...mergedDates[d] } : {};
      for (const [gKey, bucket] of Object.entries(incoming.dates[d])) {
        targetByG[gKey] = bucket;
        totalRows += bucket.total;
        failedRows += bucket.failed;
      }
      mergedDates[d] = targetByG;
    }

    const nextFailed = [...mergedFailed, ...incoming.failedRows]
      .sort((a, b) => b.postDate.localeCompare(a.postDate) || b.entryTime.localeCompare(a.entryTime))
      .slice(0, TX_ACC_MAX_FAILED_ROWS_PER_MONTH);

    const payload: StoredTxAccMonthRecord = {
      owner: normOwner(params.owner),
      year: incoming.year,
      month: incoming.month,
      dates: mergedDates,
      failedRows: nextFailed,
      failedRowsTruncated:
        Boolean(incoming.failedRowsTruncated) ||
        mergedFailed.length + incoming.failedRows.length > TX_ACC_MAX_FAILED_ROWS_PER_MONTH,
      updatedAt: nowIso,
      sourceFileName: params.sourceFileName,
      pairedMatDocFiltered: true,
    };

    await tx.systemSetting.upsert({
      where: { key },
      update: { value: JSON.stringify(payload) },
      create: { key, value: JSON.stringify(payload) },
    });
  }

  return { datesReplaced, totalRows, failedRows };
}

export async function deleteTxAccData(
  client: PrismaLike,
  params: { owner: string; year: number; month?: number; allowedGudangs?: number[] | null }
): Promise<number> {
  const records = await listTxAccRecordsByOwners(client, {
    owners: [params.owner],
    year: params.year,
  });
  const allowedSet = params.allowedGudangs ? new Set(params.allowedGudangs) : null;
  let deleted = 0;

  for (const rec of records) {
    if (params.month && rec.month !== params.month) continue;
    const key = txAccKey(rec.owner, rec.year, rec.month);

    if (!allowedSet) {
      for (const byG of Object.values(rec.dates)) {
        for (const b of Object.values(byG)) deleted += b.total;
      }
      await client.systemSetting.deleteMany({ where: { key } });
      continue;
    }

    const nextDates: TxAccMonthPayload['dates'] = {};
    for (const [d, byG] of Object.entries(rec.dates)) {
      const kept: Record<string, TxAccDateBucket> = {};
      for (const [gKey, b] of Object.entries(byG)) {
        const gNum = parseInt(gKey, 10) || 0;
        if (gNum > 0 && allowedSet.has(gNum)) {
          deleted += b.total;
        } else {
          kept[gKey] = b;
        }
      }
      if (Object.keys(kept).length > 0) nextDates[d] = kept;
    }

    if (Object.keys(nextDates).length === 0) {
      await client.systemSetting.deleteMany({ where: { key } });
    } else {
      const nextFailed = rec.failedRows.filter(
        (fr) => !(fr.gudangId !== null && allowedSet.has(fr.gudangId))
      );
      await client.systemSetting.update({
        where: { key },
        data: {
          value: JSON.stringify({
            ...rec,
            dates: nextDates,
            failedRows: nextFailed,
            updatedAt: new Date().toISOString(),
          }),
        },
      });
    }
  }
  return deleted;
}

export async function collectTransactionAccuracySyncEntries(
  client: PrismaLike,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
    ownerUsername?: string;
    indicators: KpiIndicatorRule[];
  }
): Promise<{ entries: KpiMonthlyEntryInput[]; totalCount: number; skipped: boolean }> {
  const rule = getDefaultTransactionAccuracyRule(params.indicators);
  if (!params.indicators.some((i) => i.code === rule.code)) {
    return { entries: [], totalCount: 0, skipped: true };
  }

  const records = await listTxAccRecordsByOwners(client, {
    owners: params.ownerUsername ? [params.ownerUsername] : undefined,
    year: params.year,
  });

  let totalRecords = 0;
  const monthlyInputs: TxAccMonthlyInput[] = [];
  for (const rec of records) {
    let total = 0;
    let failed = 0;
    for (const byG of Object.values(rec.dates)) {
      for (const [gKeyStr, b] of Object.entries(byG)) {
        const gId = parseInt(gKeyStr, 10) || 0;
        if (!matchesGudangScope(gId > 0 ? gId : null, params.gudangId, params.gudangIds)) continue;
        total += b.total;
        failed += b.failed;
      }
    }
    if (total > 0) {
      totalRecords += total;
      monthlyInputs.push({
        month: rec.month,
        hasData: true,
        totalCount: total,
        failedCount: failed,
      });
    }
  }

  const { months } = computeTransactionAccuracyMonthlyMetrics({
    monthlyTotals: monthlyInputs,
    indicatorRule: rule,
  });

  const scopeLabel = formatKpiModuleScopeLabel(params.gudangId, params.gudangIds);
  const entries: KpiMonthlyEntryInput[] = [];
  for (const mRow of months) {
    if (mRow.hasData && mRow.achievementPct !== null) {
      entries.push({
        indicatorCode: rule.code,
        month: mRow.month,
        numerator: mRow.accurateCount,
        denominator: mRow.totalCount,
        achievementPct: mRow.achievementPct,
        notes: `Auto dari Transaction Accuracy (${mRow.accurateCount}/${mRow.totalCount}, gagal tanpa Unloading Point: ${mRow.failedCount} · Mvt ${TX_ACC_INCLUDED_MVTS_LIST.join('/')} · ${scopeLabel})`,
      });
    }
  }

  return { entries, totalCount: totalRecords, skipped: false };
}

export async function syncTransactionAccuracyToAssessmentTx(
  tx: Prisma.TransactionClient,
  params: {
    year: number;
    gudangId: number;
    gudangIds?: number[];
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
  const collected = await collectTransactionAccuracySyncEntries(tx, {
    year: params.year,
    gudangId: params.gudangId,
    gudangIds: params.gudangIds,
    ownerUsername: params.ownerUsername || assessmentRow.createdBy || undefined,
    indicators: assessment.indicators,
  });
  if (collected.skipped) return null;

  return applySyncedKpiEntriesTx(tx, assessment, collected.entries);
}
