import * as XLSX from 'xlsx';
import { gudangFromSloc, GUDANG_LIST } from './gudang';
import {
  computePointsFromAchievement,
  evaluateKpiEntry,
  KPI_MONTHS,
  KPI_MONTHS_SHORT,
  OPERATOR_KPI_INDICATORS,
  roundTo,
  type KpiIndicatorRule,
  type KpiTierName,
  type KpiTierScore,
} from './kpi';
import { parseSetlPostDate } from './kpi-setl';

export const TX_ACC_INCLUDED_MVTS_LIST = ['101', '102', '261', '262', '309'] as const;
export const TX_ACC_INCLUDED_MVTS = new Set<string>(TX_ACC_INCLUDED_MVTS_LIST);
export const TX_ACC_MAX_FAILED_ROWS_PER_MONTH = 5000;

export interface TxAccDateBucket {
  total: number;
  failed: number;
}

export interface TxAccFailedRow {
  postDate: string; // YYYY-MM-DD
  entryTime: string;
  sloc: string;
  gudangId: number | null;
  mvt: string;
  unloadingPoint: string;
  matDoc: string;
  matDocItem: string;
  orderNo: string;
  workCentre: string;
  material: string;
  batch: string;
  qty: number;
  userName: string;
}

export interface TxAccMonthPayload {
  year: number;
  month: number;
  /** Map: YYYY-MM-DD -> gudangIdKey ('0' for unmapped) -> counts */
  dates: Record<string, Record<string, TxAccDateBucket>>;
  failedRows: TxAccFailedRow[];
  failedRowsTruncated?: boolean;
}

export interface TxAccMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  accurateCount: number;
  failedCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    accurateCount: number;
    failedCount: number;
    achPct: number;
  }[];
}

export interface TxAccParseResult {
  monthsPayload: TxAccMonthPayload[];
  totalRows: number;
  accurateCount: number;
  failedCount: number;
  ignoredOtherMvtRows: number;
  datesCovered: string[];
  months: TxAccMonthPreview[];
  sampleFailedRows: TxAccFailedRow[];
  warnings: string[];
}

export interface TxAccMonthlyInput {
  month: number;
  hasData: boolean;
  totalCount: number;
  failedCount: number;
}

export interface TxAccMonthlyComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  totalCount: number;
  accurateCount: number;
  failedCount: number;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface TxAccYearSummary {
  totalTransactions: number;
  totalAccurate: number;
  totalFailed: number;
  overallAchPct: number | null;
  avgAchPct: number | null;
  avgPoints: number | null;
  monthsWithData: number;
}

export function getDefaultTransactionAccuracyRule(
  indicators?: KpiIndicatorRule[]
): KpiIndicatorRule {
  const list = indicators?.length ? indicators : OPERATOR_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'transaction_accuracy') ??
    OPERATOR_KPI_INDICATORS.find((i) => i.code === 'transaction_accuracy')!
  );
}

export function calcTxAccPct(totalCount: number, failedCount: number): number {
  if (totalCount <= 0) return 0;
  const accurate = Math.max(0, totalCount - failedCount);
  const pct = roundTo((accurate / totalCount) * 100, 2);
  // Prevent tiny failure rate (e.g. 1 / 50,000) from rounding up to 100% and falsely scoring Very good
  if (failedCount > 0 && pct >= 100) return 99.99;
  return pct;
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normHeader(val: unknown): string {
  return cleanStr(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeMvtCode(raw: unknown): string {
  const s = cleanStr(raw).replace(/\.0+$/, '');
  if (!s) return '';
  const digits = s.replace(/^0+/, '');
  return digits || '0';
}

function parseLocaleQty(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = cleanStr(raw);
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) {
    const normalized =
      s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : 0;
  }
  if (s.includes(',') && !s.includes('.')) {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function formatExcelTime(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const hh = String(raw.getHours()).padStart(2, '0');
    const mm = String(raw.getMinutes()).padStart(2, '0');
    const ss = String(raw.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  if (typeof raw === 'number' && raw >= 0 && raw < 1) {
    const totalSec = Math.round(raw * 86400);
    const hh = String(Math.floor(totalSec / 3600) % 24).padStart(2, '0');
    const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return cleanStr(raw);
}

function toDateCell(raw: unknown): XLSX.CellObject | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (raw instanceof Date) return { t: 'd', v: raw };
  if (typeof raw === 'number') return { t: 'n', v: raw };
  return { t: 's', v: String(raw), w: String(raw) };
}

function findHeaderRow(rows: unknown[][]): {
  headerRowIdx: number;
  cols: Record<string, number>;
} | null {
  const limit = Math.min(rows.length, 25);
  for (let r = 0; r < limit; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const cols: Record<string, number> = {};
    for (let c = 0; c < row.length; c++) {
      const h = normHeader(row[c]);
      if (!h) continue;
      if (cols.postDate === undefined && (h === 'postingdate' || h === 'postdate')) {
        cols.postDate = c;
      } else if (cols.entryDate === undefined && h === 'entrydate') {
        cols.entryDate = c;
      } else if (cols.entryTime === undefined && (h === 'timeofentry' || h === 'entrytime')) {
        cols.entryTime = c;
      } else if (
        cols.sloc === undefined &&
        (h === 'storagelocation' || h === 'sloc' || h === 'storloc' || h === 'storageloc')
      ) {
        cols.sloc = c;
      } else if (
        cols.mvt === undefined &&
        (h === 'movementtype' || h === 'mvt' || h === 'movtype' || h === 'mvttype')
      ) {
        cols.mvt = c;
      } else if (
        cols.unloadingPoint === undefined &&
        (h === 'unloadingpoint' || h === 'unlpoint' || h === 'unloadingpt' || h === 'unloading')
      ) {
        cols.unloadingPoint = c;
      } else if (
        cols.matDoc === undefined &&
        (h === 'materialdocument' || h === 'matdoc' || h === 'matdocument')
      ) {
        cols.matDoc = c;
      } else if (
        cols.matDocItem === undefined &&
        (h === 'materialdocitem' || h === 'matdocitem' || h === 'item')
      ) {
        cols.matDocItem = c;
      } else if (cols.orderNo === undefined && (h === 'order' || h === 'orderno')) {
        cols.orderNo = c;
      } else if (
        cols.workCentre === undefined &&
        (h === 'workcenter' || h === 'workcentre' || h === 'wc')
      ) {
        cols.workCentre = c;
      } else if (cols.material === undefined && (h === 'material' || h === 'materialcode')) {
        cols.material = c;
      } else if (cols.batch === undefined && h === 'batch') {
        cols.batch = c;
      } else if (
        cols.qtyEntry === undefined &&
        (h === 'qtyinunofentry' || h === 'qtyentry' || h === 'quantity')
      ) {
        cols.qtyEntry = c;
      } else if (
        cols.userName === undefined &&
        (h === 'username' || h === 'user' || h === 'userid')
      ) {
        cols.userName = c;
      }
    }
    if (
      (cols.postDate !== undefined || cols.entryDate !== undefined) &&
      cols.mvt !== undefined &&
      cols.unloadingPoint !== undefined
    ) {
      return { headerRowIdx: r, cols };
    }
  }
  return null;
}

export function buildTxAccSummaryFromPayloads(
  monthsPayload: TxAccMonthPayload[],
  warnings: string[] = [],
  ignoredOtherMvtRows = 0
): TxAccParseResult {
  const sorted = [...monthsPayload].sort((a, b) => a.year - b.year || a.month - b.month);
  let totalRows = 0;
  let failedCount = 0;
  const allDatesSet = new Set<string>();
  const sampleFailedRows: TxAccFailedRow[] = [];

  const months: TxAccMonthPreview[] = sorted.map((mp) => {
    let mTotal = 0;
    let mFailed = 0;
    const gMap = new Map<number, { total: number; failed: number }>();
    const datesCovered = Object.keys(mp.dates).sort();

    for (const dateStr of datesCovered) {
      allDatesSet.add(dateStr);
      const byG = mp.dates[dateStr];
      for (const [gKeyStr, bucket] of Object.entries(byG)) {
        const gKey = parseInt(gKeyStr, 10) || 0;
        const cur = gMap.get(gKey) ?? { total: 0, failed: 0 };
        cur.total += bucket.total;
        cur.failed += bucket.failed;
        gMap.set(gKey, cur);

        mTotal += bucket.total;
        mFailed += bucket.failed;
      }
    }

    totalRows += mTotal;
    failedCount += mFailed;

    for (const fr of mp.failedRows) {
      if (sampleFailedRows.length >= 25) break;
      sampleFailedRows.push(fr);
    }

    const gudangBreakdown = Array.from(gMap.entries())
      .map(([gKey, v]) => {
        const gId = gKey > 0 ? gKey : null;
        const gInfo = gId ? GUDANG_LIST.find((g) => g.gudangId === gId) : null;
        return {
          gudangId: gId,
          gudangName: gInfo?.name ?? 'SLoc Lainnya',
          totalCount: v.total,
          accurateCount: Math.max(0, v.total - v.failed),
          failedCount: v.failed,
          achPct: calcTxAccPct(v.total, v.failed),
        };
      })
      .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

    return {
      year: mp.year,
      month: mp.month,
      label: `${KPI_MONTHS[mp.month - 1] ?? mp.month} ${mp.year}`,
      totalCount: mTotal,
      accurateCount: Math.max(0, mTotal - mFailed),
      failedCount: mFailed,
      achPct: calcTxAccPct(mTotal, mFailed),
      datesCovered,
      gudangBreakdown,
    };
  });

  return {
    monthsPayload: sorted,
    totalRows,
    accurateCount: Math.max(0, totalRows - failedCount),
    failedCount,
    ignoredOtherMvtRows,
    datesCovered: Array.from(allDatesSet).sort(),
    months,
    sampleFailedRows,
    warnings,
  };
}

/**
 * Parse SAP MB51 Excel/CSV directly into compact daily rollups + failed rows.
 * Only Movement Type 101, 102, 261, 262, 309 are counted; blank `Unloading Point` = failed,
 * EXCEPT when the same `Material Document` appears more than once in the MB51 sheet
 * (paired move / transfer posting such as MvT 309 -/+ or multi-item document).
 */
export function parseTransactionAccuracyWorkbook(buffer: ArrayBuffer | Uint8Array): TxAccParseResult {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('File Excel/CSV kosong (tidak ada sheet).');
  }
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  const headerInfo = findHeaderRow(rows);
  if (!headerInfo) {
    throw new Error(
      'Header kolom MB51 tidak ditemukan. Pastikan terdapat kolom "Posting Date" (atau "Entry Date"), "Movement Type", dan "Unloading Point".'
    );
  }

  const { headerRowIdx, cols } = headerInfo;
  const dateCol = cols.postDate ?? cols.entryDate!;
  const monthMap = new Map<string, TxAccMonthPayload>();
  const warnings: string[] = [];
  let skippedInvalidDate = 0;
  let ignoredOtherMvtRows = 0;
  let ignoredPairedMoveFailures = 0;

  // Pass 1: count occurrences of each Material Document across the entire sheet
  // so paired/multi-item move documents (same Mat. Doc > 1 row) are not flagged as errors.
  const matDocCounts = new Map<string, number>();
  if (cols.matDoc !== undefined) {
    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row) || row.length === 0) continue;
      const doc = cleanStr(row[cols.matDoc]);
      if (!doc) continue;
      matDocCounts.set(doc, (matDocCounts.get(doc) ?? 0) + 1);
    }
  }

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const mvt = normalizeMvtCode(row[cols.mvt]);
    if (!mvt) continue;
    if (!TX_ACC_INCLUDED_MVTS.has(mvt)) {
      ignoredOtherMvtRows += 1;
      continue;
    }

    const rawDate = row[dateCol] ?? (cols.entryDate !== undefined ? row[cols.entryDate] : '');
    const parsedDate = parseSetlPostDate(toDateCell(rawDate));
    if (!parsedDate) {
      skippedInvalidDate += 1;
      continue;
    }

    const sloc = cols.sloc !== undefined ? cleanStr(row[cols.sloc]).toUpperCase() : '';
    const gudangId = sloc ? gudangFromSloc(sloc) : null;
    const gKey = String(gudangId ?? 0);
    const mKey = `${parsedDate.year}:${parsedDate.month}`;
    const matDoc = cols.matDoc !== undefined ? cleanStr(row[cols.matDoc]) : '';
    const unloadingPoint = cleanStr(row[cols.unloadingPoint]);
    const isPairedMoveDoc = Boolean(matDoc) && (matDocCounts.get(matDoc) ?? 0) > 1;
    const isFailed = unloadingPoint === '' && !isPairedMoveDoc;
    if (unloadingPoint === '' && isPairedMoveDoc) {
      ignoredPairedMoveFailures += 1;
    }

    let mp = monthMap.get(mKey);
    if (!mp) {
      mp = {
        year: parsedDate.year,
        month: parsedDate.month,
        dates: {},
        failedRows: [],
      };
      monthMap.set(mKey, mp);
    }

    if (!mp.dates[parsedDate.postDate]) mp.dates[parsedDate.postDate] = {};
    const bucket = mp.dates[parsedDate.postDate][gKey] ?? { total: 0, failed: 0 };
    bucket.total += 1;

    if (isFailed) {
      bucket.failed += 1;
      if (mp.failedRows.length < TX_ACC_MAX_FAILED_ROWS_PER_MONTH) {
        mp.failedRows.push({
          postDate: parsedDate.postDate,
          entryTime: cols.entryTime !== undefined ? formatExcelTime(row[cols.entryTime]) : '',
          sloc,
          gudangId,
          mvt,
          unloadingPoint: '',
          matDoc,
          matDocItem: cols.matDocItem !== undefined ? cleanStr(row[cols.matDocItem]) : '',
          orderNo: cols.orderNo !== undefined ? cleanStr(row[cols.orderNo]) : '',
          workCentre: cols.workCentre !== undefined ? cleanStr(row[cols.workCentre]) : '',
          material: cols.material !== undefined ? cleanStr(row[cols.material]) : '',
          batch: cols.batch !== undefined ? cleanStr(row[cols.batch]) : '',
          qty: cols.qtyEntry !== undefined ? parseLocaleQty(row[cols.qtyEntry]) : 0,
          userName: cols.userName !== undefined ? cleanStr(row[cols.userName]).toUpperCase() : '',
        });
      } else {
        mp.failedRowsTruncated = true;
      }
    }

    mp.dates[parsedDate.postDate][gKey] = bucket;
  }

  if (monthMap.size === 0) {
    throw new Error(
      `Tidak ada transaksi valid untuk Movement Type ${TX_ACC_INCLUDED_MVTS_LIST.join(', ')} pada file.`
    );
  }
  if (skippedInvalidDate > 0) {
    warnings.push(`${skippedInvalidDate} baris dilewati karena tanggal Posting/Entry Date tidak valid.`);
  }
  if (ignoredOtherMvtRows > 0) {
    warnings.push(
      `${ignoredOtherMvtRows.toLocaleString('id-ID')} baris Movement Type lain di luar (${TX_ACC_INCLUDED_MVTS_LIST.join(', ')}) diabaikan.`
    );
  }
  if (ignoredPairedMoveFailures > 0) {
    warnings.push(
      `${ignoredPairedMoveFailures.toLocaleString('id-ID')} baris tanpa Unloading Point dengan Mat. Doc sama (data pindahan/move) tidak dihitung gagal.`
    );
  }
  for (const mp of monthMap.values()) {
    if (mp.failedRowsTruncated) {
      warnings.push(
        `Detail transaksi gagal bulan ${mp.month}/${mp.year} dibatasi ${TX_ACC_MAX_FAILED_ROWS_PER_MONTH.toLocaleString('id-ID')} baris; total hitungan tetap akurat 100%.`
      );
    }
  }

  return buildTxAccSummaryFromPayloads(Array.from(monthMap.values()), warnings, ignoredOtherMvtRows);
}

export function computeTransactionAccuracyMonthlyMetrics(params: {
  monthlyTotals: TxAccMonthlyInput[];
  indicatorRule?: KpiIndicatorRule;
}): { months: TxAccMonthlyComputed[]; summary: TxAccYearSummary } {
  const rule = getDefaultTransactionAccuracyRule(
    params.indicatorRule ? [params.indicatorRule] : undefined
  );
  const inputByMonth = new Map<number, TxAccMonthlyInput>();
  for (const item of params.monthlyTotals) {
    inputByMonth.set(item.month, item);
  }

  let totalTransactions = 0;
  let totalFailed = 0;
  let achSum = 0;
  let ptsSum = 0;
  let monthsWithData = 0;

  const months: TxAccMonthlyComputed[] = KPI_MONTHS.map((label, idx) => {
    const month = idx + 1;
    const inp = inputByMonth.get(month);
    if (!inp || !inp.hasData || inp.totalCount <= 0) {
      return {
        month,
        label,
        shortLabel: KPI_MONTHS_SHORT[idx],
        hasData: false,
        totalCount: 0,
        accurateCount: 0,
        failedCount: 0,
        achievementPct: null,
        tier: null,
        tierScore: null,
        points: null,
      };
    }

    const failedCount = Math.max(0, inp.failedCount);
    const accurateCount = Math.max(0, inp.totalCount - failedCount);
    const achPct = calcTxAccPct(inp.totalCount, failedCount);
    const evaluated = evaluateKpiEntry(
      {
        indicatorCode: rule.code,
        month,
        achievementPct: achPct,
      },
      rule
    );
    const points = evaluated.points ?? computePointsFromAchievement(achPct, rule);

    totalTransactions += inp.totalCount;
    totalFailed += failedCount;
    achSum += achPct;
    ptsSum += points ?? 0;
    monthsWithData += 1;

    return {
      month,
      label,
      shortLabel: KPI_MONTHS_SHORT[idx],
      hasData: true,
      totalCount: inp.totalCount,
      accurateCount,
      failedCount,
      achievementPct: achPct,
      tier: evaluated.tier,
      tierScore: evaluated.tierScore,
      points,
    };
  });

  return {
    months,
    summary: {
      totalTransactions,
      totalAccurate: Math.max(0, totalTransactions - totalFailed),
      totalFailed,
      overallAchPct: totalTransactions > 0 ? calcTxAccPct(totalTransactions, totalFailed) : null,
      avgAchPct: monthsWithData > 0 ? roundTo(achSum / monthsWithData, 2) : null,
      avgPoints: monthsWithData > 0 ? roundTo(ptsSum / monthsWithData, 2) : null,
      monthsWithData,
    },
  };
}
