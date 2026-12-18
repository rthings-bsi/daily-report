import * as XLSX from 'xlsx';
import { gudangFromSloc, GUDANG_LIST } from './gudang';
import {
  computePointsFromAchievement,
  DEFAULT_KPI_INDICATORS,
  evaluateKpiEntry,
  KPI_MONTHS,
  KPI_MONTHS_SHORT,
  roundTo,
  type KpiIndicatorRule,
  type KpiTierName,
  type KpiTierScore,
} from './kpi';

export interface SetlParsedRow {
  year: number;
  month: number;
  postDate: string; // YYYY-MM-DD
  workCentre: string;
  mvt: string;
  sloc: string;
  gudangId: number | null;
  orderNo: string;
  setlUser: string;
  isValid: boolean;
}

export interface SetlMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  validCount: number;
  invalidCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    validCount: number;
    invalidCount: number;
    achPct: number;
  }[];
}

export interface SetlParseResult {
  rows: SetlParsedRow[];
  totalRows: number;
  validRows: number;
  invalidRows: number;
  datesCovered: string[];
  months: SetlMonthPreview[];
  warnings: string[];
}

export interface SetlMonthlyInput {
  month: number;
  hasData: boolean;
  totalCount: number;
  validCount: number;
  invalidCount: number;
}

export interface SetlMonthlyComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  totalCount: number;
  validCount: number;
  invalidCount: number;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface SetlYearSummary {
  totalTransactions: number;
  totalValid: number;
  totalInvalid: number;
  overallAchPct: number | null;
  avgAchPct: number | null;
  avgPoints: number | null;
  monthsWithData: number;
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normHeader(val: unknown): string {
  return cleanStr(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readCodeCell(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    return cell.w.trim();
  }
  if (typeof cell.v === 'number') {
    return Number.isFinite(cell.v) ? String(Math.trunc(cell.v)) : '';
  }
  return String(cell.v).trim();
}

/**
 * Parse SAP Post.Date cell using DD/MM/YYYY convention (e.g. "01/11/2026" -> "2026-11-01")
 * or Excel numeric date serials.
 */
export function parseSetlPostDate(
  cell: XLSX.CellObject | undefined
): { year: number; month: number; postDate: string } | null {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return null;

  // Numeric Excel serial date
  if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    if (cell.v > 20000 && cell.v < 90000) {
      const d = XLSX.SSF.parse_date_code(cell.v);
      if (d && d.y >= 2000 && d.m >= 1 && d.m <= 12 && d.d >= 1 && d.d <= 31) {
        const mm = String(d.m).padStart(2, '0');
        const dd = String(d.d).padStart(2, '0');
        return { year: d.y, month: d.m, postDate: `${d.y}-${mm}-${dd}` };
      }
    }
  }

  const raw = cleanStr(cell.v instanceof Date ? '' : cell.w ?? cell.v);
  if (cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    const y = cell.v.getUTCFullYear();
    const m = cell.v.getUTCMonth() + 1;
    const d = cell.v.getUTCDate();
    return {
      year: y,
      month: m,
      postDate: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    };
  }

  if (!raw) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const ymd = raw.match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})$/);
  if (ymd) {
    const year = parseInt(ymd[1], 10);
    const month = parseInt(ymd[2], 10);
    const day = parseInt(ymd[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        year,
        month,
        postDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  }

  // DD/MM/YYYY or DD.MM.YYYY or DD-MM-YYYY (or 2-digit year)
  const dmy = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10);
    let year = parseInt(dmy[3], 10);
    if (dmy[3].length === 2) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000) {
      return {
        year,
        month,
        postDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  }

  return null;
}

export function parseSetlWorkbook(buffer: Buffer | Uint8Array): SetlParseResult {
  const isNodeBuffer = typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer);
  const wb = XLSX.read(buffer, {
    type: isNodeBuffer ? 'buffer' : 'array',
    cellNF: true,
    cellText: true,
  });
  const rows: SetlParsedRow[] = [];
  const warnings: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const ref = ws['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);

    let headerRow = -1;
    let colDate = -1;
    let colWc = -1;
    let colMvt = -1;
    let colSloc = -1;
    let colOrder = -1;
    let colSetl = -1;

    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 15); r++) {
      let fDate = -1;
      let fWc = -1;
      let fMvt = -1;
      let fSloc = -1;
      let fOrder = -1;
      let fSetl = -1;

      for (let c = range.s.c; c <= Math.min(range.e.c, 25); c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
        const h = normHeader(cell?.w ?? cell?.v);
        if (!h) continue;

        if (h === 'postdate' || h === 'postingdate' || h === 'pstngdate' || h === 'tanggal') fDate = c;
        else if (h === 'workcentre' || h === 'workcenter' || h === 'wc' || h === 'arbpl') fWc = c;
        else if (h === 'mvt' || h === 'movetype' || h === 'bwart') fMvt = c;
        else if (h === 'sloc' || h === 'storagelocation' || h === 'lgort') fSloc = c;
        else if (h === 'order' || h === 'orderno' || h === 'aufnr') fOrder = c;
        else if (h === 'setl' || h === 'setluser' || h === 'usersetl') fSetl = c;
      }

      if (fDate !== -1 && fSetl !== -1) {
        headerRow = r;
        colDate = fDate;
        colWc = fWc;
        colMvt = fMvt;
        colSloc = fSloc;
        colOrder = fOrder;
        colSetl = fSetl;
        break;
      }
    }

    if (headerRow === -1) continue;

    for (let r = headerRow + 1; r <= range.e.r; r++) {
      const cDate = ws[XLSX.utils.encode_cell({ r, c: colDate })] as XLSX.CellObject | undefined;
      const cWc = colWc >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colWc })] as XLSX.CellObject | undefined) : undefined;
      const cMvt = colMvt >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colMvt })] as XLSX.CellObject | undefined) : undefined;
      const cSloc = colSloc >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colSloc })] as XLSX.CellObject | undefined) : undefined;
      const cOrder = colOrder >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colOrder })] as XLSX.CellObject | undefined) : undefined;
      const cSetl = ws[XLSX.utils.encode_cell({ r, c: colSetl })] as XLSX.CellObject | undefined;

      const wcVal = cleanStr(cWc?.w ?? cWc?.v);
      const mvtVal = readCodeCell(cMvt);
      const slocVal = cleanStr(cSloc?.w ?? cSloc?.v).toUpperCase();
      const orderVal = readCodeCell(cOrder);
      const setlVal = cleanStr(cSetl?.w ?? cSetl?.v);

      if (!cDate?.v && !wcVal && !mvtVal && !slocVal && !orderVal && !setlVal) continue;

      const parsedDate = parseSetlPostDate(cDate);
      if (!parsedDate) {
        if (wcVal || slocVal || orderVal) {
          warnings.push(`Sheet "${sheetName}" baris ${r + 1}: Post.Date "${cleanStr(cDate?.w ?? cDate?.v)}" tidak valid.`);
        }
        continue;
      }

      rows.push({
        year: parsedDate.year,
        month: parsedDate.month,
        postDate: parsedDate.postDate,
        workCentre: wcVal,
        mvt: mvtVal,
        sloc: slocVal,
        gudangId: gudangFromSloc(slocVal),
        orderNo: orderVal,
        setlUser: setlVal,
        isValid: setlVal.length > 0,
      });
    }
  }

  if (rows.length === 0 && warnings.length === 0) {
    warnings.push(
      'Tidak ditemukan header kolom SETL (Post.Date, Work Centre, Mvt, SLOC, Order, SETL).'
    );
  }

  const summary = summarizeSetlRows(rows);
  return {
    rows,
    ...summary,
    warnings,
  };
}

export function summarizeSetlRows(rows: SetlParsedRow[]): Omit<SetlParseResult, 'rows' | 'warnings'> {
  const dateSet = new Set<string>();
  let validRows = 0;
  let invalidRows = 0;

  const monthMap = new Map<
    string,
    {
      year: number;
      month: number;
      totalCount: number;
      validCount: number;
      invalidCount: number;
      dates: Set<string>;
      gudangs: Map<number, { totalCount: number; validCount: number; invalidCount: number }>;
    }
  >();

  for (const row of rows) {
    dateSet.add(row.postDate);
    if (row.isValid) validRows++;
    else invalidRows++;

    const mKey = `${row.year}-${String(row.month).padStart(2, '0')}`;
    let mg = monthMap.get(mKey);
    if (!mg) {
      mg = {
        year: row.year,
        month: row.month,
        totalCount: 0,
        validCount: 0,
        invalidCount: 0,
        dates: new Set(),
        gudangs: new Map(),
      };
      monthMap.set(mKey, mg);
    }
    mg.totalCount++;
    if (row.isValid) mg.validCount++;
    else mg.invalidCount++;
    mg.dates.add(row.postDate);

    const gKey = row.gudangId ?? 0;
    const gg = mg.gudangs.get(gKey) ?? { totalCount: 0, validCount: 0, invalidCount: 0 };
    gg.totalCount++;
    if (row.isValid) gg.validCount++;
    else gg.invalidCount++;
    mg.gudangs.set(gKey, gg);
  }

  const months: SetlMonthPreview[] = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, mg]) => ({
      year: mg.year,
      month: mg.month,
      label: `${KPI_MONTHS[mg.month - 1]} ${mg.year}`,
      totalCount: mg.totalCount,
      validCount: mg.validCount,
      invalidCount: mg.invalidCount,
      achPct: mg.totalCount > 0 ? roundTo((mg.validCount / mg.totalCount) * 100, 2) : 0,
      datesCovered: Array.from(mg.dates).sort(),
      gudangBreakdown: Array.from(mg.gudangs.entries())
        .sort(([a], [b]) => (a === 0 ? 999 : a) - (b === 0 ? 999 : b))
        .map(([gId, stats]) => ({
          gudangId: gId === 0 ? null : gId,
          gudangName:
            gId === 0
              ? 'SLoc Lainnya'
              : GUDANG_LIST.find((g) => g.gudangId === gId)?.name ?? `Gudang ${gId}`,
          totalCount: stats.totalCount,
          validCount: stats.validCount,
          invalidCount: stats.invalidCount,
          achPct: stats.totalCount > 0 ? roundTo((stats.validCount / stats.totalCount) * 100, 2) : 0,
        })),
    }));

  return {
    totalRows: rows.length,
    validRows,
    invalidRows,
    datesCovered: Array.from(dateSet).sort(),
    months,
  };
}

export function getDefaultSetlRule(indicators?: KpiIndicatorRule[]): KpiIndicatorRule {
  const list = indicators?.length ? indicators : DEFAULT_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'setl_timeliness') ??
    DEFAULT_KPI_INDICATORS.find((i) => i.code === 'setl_timeliness')!
  );
}

export function computeSetlMonthlyMetrics(params: {
  monthlyTotals: SetlMonthlyInput[];
  indicatorRule?: KpiIndicatorRule;
}): {
  months: SetlMonthlyComputed[];
  summary: SetlYearSummary;
} {
  const rule = getDefaultSetlRule(params.indicatorRule ? [params.indicatorRule] : undefined);
  const byMonth = new Map<number, SetlMonthlyInput>();
  for (const item of params.monthlyTotals) {
    byMonth.set(item.month, item);
  }

  const months: SetlMonthlyComputed[] = [];
  let totalTransactions = 0;
  let totalValid = 0;
  let totalInvalid = 0;
  let sumAch = 0;
  let monthsWithData = 0;

  for (let m = 1; m <= 12; m++) {
    const curr = byMonth.get(m);
    const hasData = Boolean(curr?.hasData && curr.totalCount > 0);
    const totalCount = curr?.totalCount ?? 0;
    const validCount = curr?.validCount ?? 0;
    const invalidCount = curr?.invalidCount ?? 0;

    let achievementPct: number | null = null;
    let tier: KpiTierName | null = null;
    let tierScore: KpiTierScore | null = null;
    let points: number | null = null;

    if (hasData) {
      monthsWithData++;
      totalTransactions += totalCount;
      totalValid += validCount;
      totalInvalid += invalidCount;

      const evaluated = evaluateKpiEntry(
        {
          indicatorCode: rule.code,
          month: m,
          numerator: validCount,
          denominator: totalCount,
        },
        rule
      );
      achievementPct = evaluated.achievementPct;
      tier = evaluated.tier;
      tierScore = evaluated.tierScore;
      points = evaluated.points;
      if (achievementPct !== null) sumAch += achievementPct;
    }

    months.push({
      month: m,
      label: KPI_MONTHS[m - 1],
      shortLabel: KPI_MONTHS_SHORT[m - 1],
      hasData,
      totalCount,
      validCount,
      invalidCount,
      achievementPct,
      tier,
      tierScore,
      points,
    });
  }

  const avgAchPct = monthsWithData > 0 ? roundTo(sumAch / monthsWithData, 2) : null;

  return {
    months,
    summary: {
      totalTransactions,
      totalValid,
      totalInvalid,
      overallAchPct:
        totalTransactions > 0 ? roundTo((totalValid / totalTransactions) * 100, 2) : null,
      avgAchPct,
      avgPoints: computePointsFromAchievement(avgAchPct, rule),
      monthsWithData,
    },
  };
}

export function buildSetlTemplateWorkbookBuffer(): Buffer {
  const aoa: (string | number)[][] = [
    ['Post.Date', 'Work Centre', 'Mvt', 'SLOC', 'Order', 'SETL'],
    ['01/11/2026', 'M&P-502', '101', '5M11', '500000442274', 'MP02DADANG'],
    ['01/11/2026', 'M&P-502', '261', '5M11', '500000442274', 'MP02DADANG'],
    ['01/11/2026', 'M&P-502', '262', '5M11', '500000442274', 'WHKARU_RICKY'],
    ['01/11/2026', 'M&P-502', '101', '5M05', '500000442379', ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 13 },
    { wch: 14 },
    { wch: 8 },
    { wch: 10 },
    { wch: 16 },
    { wch: 18 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'SETL_Data');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
