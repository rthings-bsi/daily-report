import * as XLSX from 'xlsx';
import {
  computePointsFromAchievement,
  evaluateKpiEntry,
  KPI_MONTHS,
  KPI_MONTHS_SHORT,
  OPERATOR_LOADING_KPI_INDICATORS,
  roundTo,
  type KpiIndicatorRule,
  type KpiTierName,
  type KpiTierScore,
} from './kpi';

export type OtdScopeMode = 'all' | 'gate_13_1';

export interface OtdMonthPayload {
  year: number;
  month: number; // 1..12
  totalShipment: number;
  ontime: number;
  delay: number;
  judgeKosong: number;
  gate131Total: number;
  gate131Ontime: number;
  gate131Delay: number;
  gate131JudgeKosong: number;
}

export interface OtdMonthComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  totalShipment: number;
  ontime: number;
  delay: number;
  judgeKosong: number;
  effectiveOntime: number;
  achievementPct: number | null;
  gate131Total: number;
  gate131Ontime: number;
  gate131Delay: number;
  gate131JudgeKosong: number;
  gate131EffectiveOntime: number;
  gate131AchievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface OtdYearSummary {
  scopeMode: OtdScopeMode;
  totalShipment: number;
  ontime: number;
  judgeKosong: number;
  effectiveOntime: number;
  delay: number;
  overallAchPct: number | null;
  avgAchPct: number | null;
  avgPoints: number | null;
  monthsWithData: number;
  hasGate131Data: boolean;
  gate131Total: number;
  gate131EffectiveOntime: number;
  gate131Delay: number;
  gate131OverallAchPct: number | null;
}

export interface OtdParseResult {
  year: number;
  months: OtdMonthPayload[];
  hasGate131Columns: boolean;
  totalShipment: number;
  totalEffectiveOntime: number;
  totalDelay: number;
  totalJudgeKosong: number;
  overallAchPct: number | null;
  warnings: string[];
}

export function getDefaultOnTimeDeliveryRule(
  indicators?: KpiIndicatorRule[]
): KpiIndicatorRule {
  const list = indicators?.length ? indicators : OPERATOR_LOADING_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'on_time_delivery') ??
    OPERATOR_LOADING_KPI_INDICATORS.find((i) => i.code === 'on_time_delivery')!
  );
}

export function calcOtdEffectiveOntime(
  total: number,
  ontime: number,
  judgeKosong: number
): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(total, ontime + judgeKosong));
}

export function calcOtdPct(effectiveOntime: number, total: number): number {
  if (total <= 0) return 0;
  const pct = roundTo((effectiveOntime / total) * 100, 2);
  if (effectiveOntime < total && pct >= 100) return 99.99;
  return pct;
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normHeader(val: unknown): string {
  return cleanStr(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

const MONTH_NAME_MAP: Record<string, number> = {
  januari: 1,
  january: 1,
  jan: 1,
  februari: 2,
  february: 2,
  feb: 2,
  maret: 3,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  june: 6,
  jun: 6,
  juli: 7,
  july: 7,
  jul: 7,
  agustus: 8,
  august: 8,
  agu: 8,
  agt: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  october: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nov: 11,
  desember: 12,
  december: 12,
  des: 12,
  dec: 12,
};

export function parseOtdMonth(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 12) {
    return raw;
  }
  const s = cleanStr(raw).toLowerCase();
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) {
    const n = parseInt(s, 10);
    return n >= 1 && n <= 12 ? n : null;
  }
  const alpha = s.replace(/[^a-z]/g, '');
  if (MONTH_NAME_MAP[alpha]) return MONTH_NAME_MAP[alpha];
  for (const [k, v] of Object.entries(MONTH_NAME_MAP)) {
    if (k.length >= 3 && alpha.startsWith(k)) return v;
  }
  return null;
}

/** Parse integer count supporting Indonesian thousands separator (e.g. "1.027" -> 1027). */
export function parseOtdCount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  const s = cleanStr(raw);
  if (!s || s === '-' || s === '—') return 0;
  // Indonesian thousands separator: "1.027", "12.345"
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    return Math.max(0, parseInt(s.replace(/\./g, ''), 10) || 0);
  }
  // US thousands separator: "1,027", "12,345"
  if (/^\d{1,3}(,\d{3})+$/.test(s)) {
    return Math.max(0, parseInt(s.replace(/,/g, ''), 10) || 0);
  }
  // Mixed separators
  if (s.includes(',') && s.includes('.')) {
    const normalized =
      s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
    const n = Number(normalized);
    return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  }
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function findHeaderRow(rows: unknown[][]): {
  headerRowIdx: number;
  cols: Record<string, number>;
} | null {
  const limit = Math.min(rows.length, 20);
  for (let r = 0; r < limit; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const cols: Record<string, number> = {};
    for (let c = 0; c < row.length; c++) {
      const h = normHeader(row[c]);
      if (!h) continue;
      if (cols.bulan === undefined && (h === 'bulan' || h === 'month' || h === 'bln')) {
        cols.bulan = c;
      } else if (cols.tahun === undefined && (h === 'tahun' || h === 'year' || h === 'thn')) {
        cols.tahun = c;
      } else if (
        cols.gate131Total === undefined &&
        h.includes('gate131') &&
        (h.includes('total') || h.includes('shipment'))
      ) {
        cols.gate131Total = c;
      } else if (
        cols.gate131Ontime === undefined &&
        h.includes('gate131') &&
        h.includes('ontime') &&
        !h.includes('pct') &&
        !cleanStr(row[c]).includes('%')
      ) {
        cols.gate131Ontime = c;
      } else if (
        cols.gate131Delay === undefined &&
        h.includes('gate131') &&
        h.includes('delay')
      ) {
        cols.gate131Delay = c;
      } else if (
        cols.gate131JudgeKosong === undefined &&
        h.includes('gate131') &&
        (h.includes('judge') || h.includes('kosong'))
      ) {
        cols.gate131JudgeKosong = c;
      } else if (
        cols.totalShipment === undefined &&
        !h.includes('gate') &&
        (h === 'totalshipment' || h === 'total' || h === 'totalpengiriman' || h === 'shipment')
      ) {
        cols.totalShipment = c;
      } else if (
        cols.ontime === undefined &&
        !h.includes('gate') &&
        (h === 'ontime' || h === 'tepatwaktu') &&
        !cleanStr(row[c]).includes('%')
      ) {
        cols.ontime = c;
      } else if (
        cols.delay === undefined &&
        !h.includes('gate') &&
        (h === 'delay' || h === 'terlambat' || h === 'late')
      ) {
        cols.delay = c;
      } else if (
        cols.judgeKosong === undefined &&
        !h.includes('gate') &&
        (h === 'judgekosong' || h === 'kosong' || h === 'blank' || h === 'judgeblank' || h === 'judgenull')
      ) {
        cols.judgeKosong = c;
      }
    }
    if (cols.bulan !== undefined && (cols.totalShipment !== undefined || cols.ontime !== undefined)) {
      return { headerRowIdx: r, cols };
    }
  }
  return null;
}

export function parseOnTimeDeliveryWorkbook(
  buffer: ArrayBuffer | Uint8Array,
  defaultYear: number
): OtdParseResult {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  if (!wb.SheetNames.length) {
    throw new Error('File Excel/CSV kosong atau tidak memiliki sheet.');
  }

  let matchedSheet: { rows: unknown[][]; headerRowIdx: number; cols: Record<string, number> } | null = null;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const found = findHeaderRow(rows);
    if (found) {
      matchedSheet = { rows, ...found };
      break;
    }
  }

  if (!matchedSheet) {
    throw new Error(
      'Header tabel tidak dikenali. Pastikan ada kolom: Bulan, Total Shipment, ONTIME, DELAY, Judge Kosong (opsional: Gate 13.1 Total/ONTIME/DELAY).'
    );
  }

  const { rows, headerRowIdx, cols } = matchedSheet;
  const warnings: string[] = [];
  const monthMap = new Map<number, OtdMonthPayload>();
  let detectedYear = defaultYear;
  const hasGate131Columns =
    cols.gate131Total !== undefined ||
    cols.gate131Ontime !== undefined ||
    cols.gate131Delay !== undefined;

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const bulanRaw = row[cols.bulan];
    const month = parseOtdMonth(bulanRaw);
    if (!month) {
      const label = cleanStr(bulanRaw).toLowerCase();
      if (label === 'total' || label === 'grand total' || label === 'rata-rata' || label === 'average') {
        continue;
      }
      continue;
    }

    let rowYear = defaultYear;
    if (cols.tahun !== undefined) {
      const parsedYr = parseInt(cleanStr(row[cols.tahun]), 10);
      if (Number.isInteger(parsedYr) && parsedYr >= 2020 && parsedYr <= 2100) {
        rowYear = parsedYr;
        detectedYear = parsedYr;
      }
    }

    const rawOntime = cols.ontime !== undefined ? parseOtdCount(row[cols.ontime]) : 0;
    const rawDelay = cols.delay !== undefined ? parseOtdCount(row[cols.delay]) : 0;
    const hasJudgeCol = cols.judgeKosong !== undefined;
    const rawJudgeKosong = hasJudgeCol ? parseOtdCount(row[cols.judgeKosong]) : 0;
    const rawTotal = cols.totalShipment !== undefined ? parseOtdCount(row[cols.totalShipment]) : 0;

    const totalShipment =
      rawTotal > 0 ? rawTotal : rawOntime + rawDelay + rawJudgeKosong;
    const judgeKosong = hasJudgeCol
      ? rawJudgeKosong
      : Math.max(0, totalShipment - rawOntime - rawDelay);

    if (totalShipment === 0 && rawOntime === 0 && rawDelay === 0) continue;

    if (rawTotal > 0 && rawOntime + rawDelay + judgeKosong !== rawTotal) {
      warnings.push(
        `${KPI_MONTHS[month - 1]}: Total (${rawTotal}) ≠ ONTIME (${rawOntime}) + DELAY (${rawDelay}) + Judge Kosong (${judgeKosong}).`
      );
    }

    const gOntime = cols.gate131Ontime !== undefined ? parseOtdCount(row[cols.gate131Ontime]) : 0;
    const gDelay = cols.gate131Delay !== undefined ? parseOtdCount(row[cols.gate131Delay]) : 0;
    const hasGJudgeCol = cols.gate131JudgeKosong !== undefined;
    const gTotalRaw = cols.gate131Total !== undefined ? parseOtdCount(row[cols.gate131Total]) : 0;
    const gate131Total = gTotalRaw > 0 ? gTotalRaw : gOntime + gDelay;
    const gate131JudgeKosong = hasGJudgeCol
      ? parseOtdCount(row[cols.gate131JudgeKosong])
      : Math.max(0, gate131Total - gOntime - gDelay);

    monthMap.set(month, {
      year: rowYear,
      month,
      totalShipment,
      ontime: rawOntime,
      delay: rawDelay,
      judgeKosong,
      gate131Total,
      gate131Ontime: gOntime,
      gate131Delay: gDelay,
      gate131JudgeKosong,
    });
  }

  const months = Array.from(monthMap.values()).sort((a, b) => a.month - b.month);
  if (months.length === 0) {
    throw new Error('Tidak ditemukan baris bulan valid (Januari–Desember) dengan data shipment.');
  }

  return buildOtdSummaryFromPayloads(detectedYear, months, hasGate131Columns, warnings);
}

export function buildOtdSummaryFromPayloads(
  year: number,
  months: OtdMonthPayload[],
  hasGate131Columns: boolean,
  warnings: string[] = []
): OtdParseResult {
  let totalShipment = 0;
  let totalEffectiveOntime = 0;
  let totalDelay = 0;
  let totalJudgeKosong = 0;

  for (const m of months) {
    totalShipment += m.totalShipment;
    totalJudgeKosong += m.judgeKosong;
    totalDelay += m.delay;
    totalEffectiveOntime += calcOtdEffectiveOntime(m.totalShipment, m.ontime, m.judgeKosong);
  }

  return {
    year,
    months,
    hasGate131Columns,
    totalShipment,
    totalEffectiveOntime,
    totalDelay,
    totalJudgeKosong,
    overallAchPct: totalShipment > 0 ? calcOtdPct(totalEffectiveOntime, totalShipment) : null,
    warnings,
  };
}

export function computeOtdMonthlyMetrics(params: {
  records: OtdMonthPayload[];
  scopeMode?: OtdScopeMode;
  indicatorRule?: KpiIndicatorRule;
}): { months: OtdMonthComputed[]; summary: OtdYearSummary } {
  const scopeMode: OtdScopeMode = params.scopeMode === 'gate_13_1' ? 'gate_13_1' : 'all';
  const rule = getDefaultOnTimeDeliveryRule(params.indicatorRule ? [params.indicatorRule] : undefined);
  const byMonth = new Map<number, OtdMonthPayload>();
  for (const rec of params.records) byMonth.set(rec.month, rec);

  let totalShipment = 0;
  let totalOntime = 0;
  let totalJudgeKosong = 0;
  let totalEffectiveOntime = 0;
  let totalDelay = 0;
  let sumAch = 0;
  let sumPts = 0;
  let monthsWithData = 0;

  let gate131Total = 0;
  let gate131EffectiveOntime = 0;
  let gate131Delay = 0;

  const months: OtdMonthComputed[] = KPI_MONTHS.map((label, idx) => {
    const month = idx + 1;
    const rec = byMonth.get(month);

    const tAll = rec?.totalShipment ?? 0;
    const oAll = rec?.ontime ?? 0;
    const dAll = rec?.delay ?? 0;
    const jAll = rec?.judgeKosong ?? 0;
    const effAll = calcOtdEffectiveOntime(tAll, oAll, jAll);
    const achAll = tAll > 0 ? calcOtdPct(effAll, tAll) : null;

    const tG = rec?.gate131Total ?? 0;
    const oG = rec?.gate131Ontime ?? 0;
    const dG = rec?.gate131Delay ?? 0;
    const jG = rec?.gate131JudgeKosong ?? 0;
    const effG = calcOtdEffectiveOntime(tG, oG, jG);
    const achG = tG > 0 ? calcOtdPct(effG, tG) : null;

    if (tG > 0) {
      gate131Total += tG;
      gate131EffectiveOntime += effG;
      gate131Delay += dG;
    }

    const activeTotal = scopeMode === 'gate_13_1' ? tG : tAll;
    const activeOntime = scopeMode === 'gate_13_1' ? oG : oAll;
    const activeDelay = scopeMode === 'gate_13_1' ? dG : dAll;
    const activeJudge = scopeMode === 'gate_13_1' ? jG : jAll;
    const activeEff = scopeMode === 'gate_13_1' ? effG : effAll;
    const activeAch = scopeMode === 'gate_13_1' ? achG : achAll;
    const hasData = activeTotal > 0;

    let tier: KpiTierName | null = null;
    let tierScore: KpiTierScore | null = null;
    let points: number | null = null;

    if (hasData && activeAch !== null) {
      const evaluated = evaluateKpiEntry(
        {
          indicatorCode: rule.code,
          month,
          achievementPct: activeAch,
        },
        rule
      );
      tier = evaluated.tier;
      tierScore = evaluated.tierScore;
      points = evaluated.points ?? computePointsFromAchievement(activeAch, rule);

      totalShipment += activeTotal;
      totalOntime += activeOntime;
      totalJudgeKosong += activeJudge;
      totalEffectiveOntime += activeEff;
      totalDelay += activeDelay;
      sumAch += activeAch;
      if (points !== null) sumPts += points;
      monthsWithData += 1;
    }

    return {
      month,
      label,
      shortLabel: KPI_MONTHS_SHORT[idx],
      hasData,
      totalShipment: tAll,
      ontime: oAll,
      delay: dAll,
      judgeKosong: jAll,
      effectiveOntime: effAll,
      achievementPct: achAll,
      gate131Total: tG,
      gate131Ontime: oG,
      gate131Delay: dG,
      gate131JudgeKosong: jG,
      gate131EffectiveOntime: effG,
      gate131AchievementPct: achG,
      tier,
      tierScore,
      points,
    };
  });

  return {
    months,
    summary: {
      scopeMode,
      totalShipment,
      ontime: totalOntime,
      judgeKosong: totalJudgeKosong,
      effectiveOntime: totalEffectiveOntime,
      delay: totalDelay,
      overallAchPct: totalShipment > 0 ? calcOtdPct(totalEffectiveOntime, totalShipment) : null,
      avgAchPct: monthsWithData > 0 ? roundTo(sumAch / monthsWithData, 2) : null,
      avgPoints: monthsWithData > 0 ? roundTo(sumPts / monthsWithData, 2) : null,
      monthsWithData,
      hasGate131Data: gate131Total > 0,
      gate131Total,
      gate131EffectiveOntime,
      gate131Delay,
      gate131OverallAchPct:
        gate131Total > 0 ? calcOtdPct(gate131EffectiveOntime, gate131Total) : null,
    },
  };
}
