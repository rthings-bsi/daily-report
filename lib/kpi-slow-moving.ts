import * as XLSX from 'xlsx';
import { gudangFromSloc, GUDANG_LIST } from './gudang';
import {
  computePointsFromAchievement,
  DEFAULT_KPI_INDICATORS,
  evaluateKpiEntry,
  KPI_MONTHS,
  KPI_MONTHS_SHORT,
  parseMonthIdentifier,
  roundTo,
  type KpiIndicatorRule,
  type KpiTierName,
  type KpiTierScore,
} from './kpi';
import { parseLocaleNumber } from './kpi-excel';

export interface SlowMovingParsedRow {
  year: number;
  month: number;
  periodeLabel: string;
  sloc: string;
  gudangId: number | null;
  material: string;
  batch: string;
  pasm: string;
  unfifo: string;
  stokBom: number;
  stockEomKg: number;
}

export interface SlowMovingMonthPreview {
  year: number;
  month: number;
  label: string;
  uniqueRows: number;
  totalBom: number;
  totalEomKg: number;
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    uniqueRows: number;
    totalBom: number;
    totalEomKg: number;
  }[];
}

export interface SlowMovingParseResult {
  rows: SlowMovingParsedRow[];
  totalDataRows: number;
  slowRowsRaw: number;
  nonSlowSkipped: number;
  duplicateSkipped: number;
  deduplicated: boolean;
  months: SlowMovingMonthPreview[];
  warnings: string[];
}

export interface SlowMovingMonthlyInput {
  month: number;
  hasData: boolean;
  batchCount: number;
  totalBom: number;
  totalEomKg: number;
  /** Pengeluaran SM murni per Material+Batch (SM masuk/naik diabaikan) */
  pengeluaranKg?: number | null;
  /** Tonase SM masuk/naik per Material+Batch yang diabaikan dari perhitungan */
  masukKg?: number | null;
}

export interface SlowMovingBatchRow {
  month: number;
  gudangId?: number | null;
  material: string;
  batch: string;
  stokBom: number;
  stockEomKg: number;
}

export interface SlowMovingMonthlyComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  batchCount: number;
  totalBom: number;
  currentEomKg: number | null;
  prevEomKg: number | null;
  /** Rumus Selisih Bersih: Total SM Akhir Bulan Ini - SM Akhir Bulan Sebelumnya */
  deltaEomKg: number | null;
  /** Pengeluaran SM murni: Σ max(0, EOM Lalu - EOM Ini) per Material+Batch (SM masuk diabaikan) */
  pengeluaranKg: number | null;
  /** Tonase SM masuk/bertambah yang diabaikan */
  masukKg?: number | null;
  planKg: number | null;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface SlowMovingYearSummary {
  baselineSource: 'prev_year_dec' | 'manual_baseline' | 'first_month_fallback' | 'none';
  startYearKg: number | null;
  endYearKg: number | null;
  endMonthLabel: string | null;
  annualReductionKg: number | null;
  totalPengeluaranMonthsKg: number;
  totalPlanKg: number;
  avgAchPct: number | null;
  avgPoints: number | null;
  monthsWithData: number;
  monthsEvaluated: number;
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normHeader(val: unknown): string {
  return cleanStr(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Parse Periode cells such as "Jan-26", "Feb-2026", "2026-01", or Excel date serial numbers.
 */
export function parseSlowMovingPeriode(
  cell: XLSX.CellObject | undefined,
  fallbackYear?: number
): { year: number; month: number; label: string } | null {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return null;

  const formatted = typeof cell.w === 'string' ? cell.w.trim() : '';

  // Try Excel numeric date serial first when cell is numeric
  if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    if (cell.v > 20000 && cell.v < 80000) {
      const d = XLSX.SSF.parse_date_code(cell.v);
      if (d && d.y >= 2000 && d.m >= 1 && d.m <= 12) {
        return {
          year: d.y,
          month: d.m,
          label: `${KPI_MONTHS_SHORT[d.m - 1]}-${String(d.y).slice(-2)}`,
        };
      }
    }
  }

  const text = formatted || cleanStr(cell.v);
  if (!text) return null;

  // Match "YYYY-MM" or "YYYY/MM"
  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?$/);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    if (month >= 1 && month <= 12) {
      return { year, month, label: `${KPI_MONTHS_SHORT[month - 1]}-${String(year).slice(-2)}` };
    }
  }

  // Match "MM-YYYY" or "MM/YYYY"
  const mmYyyyMatch = text.match(/^(\d{1,2})[-/](\d{4})$/);
  if (mmYyyyMatch) {
    const month = parseInt(mmYyyyMatch[1], 10);
    const year = parseInt(mmYyyyMatch[2], 10);
    if (month >= 1 && month <= 12) {
      return { year, month, label: `${KPI_MONTHS_SHORT[month - 1]}-${String(year).slice(-2)}` };
    }
  }

  // Match "Jan-26", "Jan 2026", "Agu-26", "Des-25", "26-Jan"
  const parts = text.split(/[-/\s,]+/).filter(Boolean);
  let month: number | null = null;
  let year: number | null = null;

  for (const p of parts) {
    if (!month) {
      const parsedM = parseMonthIdentifier(p);
      if (parsedM) {
        month = parsedM;
        continue;
      }
    }
    if (/^\d{4}$/.test(p)) {
      const y = parseInt(p, 10);
      if (y >= 2000 && y <= 2100) year = y;
    } else if (/^\d{2}$/.test(p)) {
      const y2 = parseInt(p, 10);
      year = 2000 + y2;
    }
  }

  if (month && (year || fallbackYear)) {
    const finalYear = year ?? fallbackYear!;
    return {
      year: finalYear,
      month,
      label: `${KPI_MONTHS_SHORT[month - 1]}-${String(finalYear).slice(-2)}`,
    };
  }

  return null;
}

function getNumericCell(cell: XLSX.CellObject | undefined): number {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return 0;
  if (typeof cell.v === 'number') {
    return Number.isFinite(cell.v) ? cell.v : 0;
  }
  const parsed = parseLocaleNumber(cell.w ?? cell.v);
  return parsed ?? 0;
}

export function parseSlowMovingWorkbook(
  buffer: Buffer | Uint8Array,
  options?: { deduplicate?: boolean; fallbackYear?: number }
): SlowMovingParseResult {
  const deduplicate = options?.deduplicate ?? true;
  const fallbackYear = options?.fallbackYear;
  const isNodeBuffer = typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer);
  const wb = XLSX.read(buffer, {
    type: isNodeBuffer ? 'buffer' : 'array',
    cellNF: true,
    cellText: true,
  });

  const warnings: string[] = [];
  let totalDataRows = 0;
  let slowRowsRaw = 0;
  let nonSlowSkipped = 0;
  let duplicateSkipped = 0;

  const dedupMap = new Map<string, SlowMovingParsedRow>();
  const allRows: SlowMovingParsedRow[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const ref = ws['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);

    // Locate header row in top 15 rows
    let headerRow = -1;
    let colPeriode = -1;
    let colSloc = -1;
    let colMaterial = -1;
    let colBatch = -1;
    let colPasm = -1;
    let colUnfifo = -1;
    let colBom = -1;
    let colEom = -1;

    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 15); r++) {
      let foundPeriode = -1;
      let foundSloc = -1;
      let foundMat = -1;
      let foundBatch = -1;
      let foundPasm = -1;
      let foundUnfifo = -1;
      let foundBom = -1;
      let foundEom = -1;

      for (let c = range.s.c; c <= Math.min(range.e.c, 25); c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
        const h = normHeader(cell?.w ?? cell?.v);
        if (!h) continue;

        if (h === 'periode' || h === 'period' || h === 'bulan') foundPeriode = c;
        else if (h === 'storagelocation' || h === 'sloc' || h === 'lgort') foundSloc = c;
        else if (h === 'material' || h === 'matnr' || h === 'kodebarang') foundMat = c;
        else if (h === 'batch' || h === 'charg' || h === 'lot') foundBatch = c;
        else if (h === 'pasm' || h === 'statuspasm' || h === 'kategori') foundPasm = c;
        else if (h === 'unfifo' || h === 'fifo') foundUnfifo = c;
        else if (h.includes('bom') && (h.includes('stok') || h.includes('stock') || h.includes('ttl'))) foundBom = c;
        else if (h.includes('eom') && (h.includes('stok') || h.includes('stock') || h.includes('ttl'))) foundEom = c;
      }

      if (foundPeriode !== -1 && (foundSloc !== -1 || foundMat !== -1) && foundEom !== -1) {
        headerRow = r;
        colPeriode = foundPeriode;
        colSloc = foundSloc;
        colMaterial = foundMat;
        colBatch = foundBatch;
        colPasm = foundPasm;
        colUnfifo = foundUnfifo;
        colBom = foundBom;
        colEom = foundEom;
        break;
      }
    }

    if (headerRow === -1) continue;

    for (let r = headerRow + 1; r <= range.e.r; r++) {
      const cPeriode = ws[XLSX.utils.encode_cell({ r, c: colPeriode })] as XLSX.CellObject | undefined;
      const cSloc = colSloc >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colSloc })] as XLSX.CellObject | undefined) : undefined;
      const cMat = colMaterial >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colMaterial })] as XLSX.CellObject | undefined) : undefined;
      const cBatch = colBatch >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colBatch })] as XLSX.CellObject | undefined) : undefined;
      const cPasm = colPasm >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colPasm })] as XLSX.CellObject | undefined) : undefined;
      const cUnfifo = colUnfifo >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colUnfifo })] as XLSX.CellObject | undefined) : undefined;
      const cBom = colBom >= 0 ? (ws[XLSX.utils.encode_cell({ r, c: colBom })] as XLSX.CellObject | undefined) : undefined;
      const cEom = ws[XLSX.utils.encode_cell({ r, c: colEom })] as XLSX.CellObject | undefined;

      const slocRaw = cleanStr(cSloc?.w ?? cSloc?.v).toUpperCase();
      const matRaw = cleanStr(cMat?.w ?? cMat?.v);
      const batchRaw = cleanStr(cBatch?.w ?? cBatch?.v);

      // Skip empty trailing rows
      if (!cPeriode?.v && !slocRaw && !matRaw) continue;

      const parsedPeriode = parseSlowMovingPeriode(cPeriode, fallbackYear);
      if (!parsedPeriode) {
        if (slocRaw || matRaw) {
          warnings.push(`Sheet "${sheetName}" baris ${r + 1}: Periode "${cleanStr(cPeriode?.w ?? cPeriode?.v)}" tidak dikenali.`);
        }
        continue;
      }

      totalDataRows++;

      const pasmVal = cleanStr(cPasm?.w ?? cPasm?.v).toUpperCase() || 'SLOW';
      if (colPasm >= 0 && pasmVal !== 'SLOW') {
        nonSlowSkipped++;
        continue;
      }

      slowRowsRaw++;

      const row: SlowMovingParsedRow = {
        year: parsedPeriode.year,
        month: parsedPeriode.month,
        periodeLabel: parsedPeriode.label,
        sloc: slocRaw,
        gudangId: gudangFromSloc(slocRaw),
        material: matRaw,
        batch: batchRaw,
        pasm: pasmVal,
        unfifo: cleanStr(cUnfifo?.w ?? cUnfifo?.v).toUpperCase(),
        stokBom: roundTo(getNumericCell(cBom), 2),
        stockEomKg: roundTo(getNumericCell(cEom), 2),
      };

      if (deduplicate) {
        const key = `${row.year}-${row.month}|${row.sloc}|${row.material.toUpperCase()}|${row.batch.toUpperCase()}`;
        if (dedupMap.has(key)) {
          duplicateSkipped++;
          continue;
        }
        dedupMap.set(key, row);
      } else {
        allRows.push(row);
      }
    }
  }

  const finalRows = deduplicate ? Array.from(dedupMap.values()) : allRows;

  const months = summarizeSlowMovingRows(finalRows);

  if (finalRows.length === 0 && warnings.length === 0) {
    warnings.push(
      'Tidak ditemukan header kolom Slow Moving (Periode, Storage Location, Material, Batch, PASM, TTL STOCK EOm).'
    );
  }

  return {
    rows: finalRows,
    totalDataRows,
    slowRowsRaw,
    nonSlowSkipped,
    duplicateSkipped,
    deduplicated: deduplicate,
    months,
    warnings,
  };
}

export function summarizeSlowMovingRows(finalRows: SlowMovingParsedRow[]): SlowMovingMonthPreview[] {
  const monthGroupMap = new Map<
    string,
    {
      year: number;
      month: number;
      uniqueRows: number;
      totalBom: number;
      totalEomKg: number;
      gudangs: Map<number, { uniqueRows: number; totalBom: number; totalEomKg: number }>;
    }
  >();

  for (const row of finalRows) {
    const mKey = `${row.year}-${String(row.month).padStart(2, '0')}`;
    let mg = monthGroupMap.get(mKey);
    if (!mg) {
      mg = {
        year: row.year,
        month: row.month,
        uniqueRows: 0,
        totalBom: 0,
        totalEomKg: 0,
        gudangs: new Map(),
      };
      monthGroupMap.set(mKey, mg);
    }
    mg.uniqueRows++;
    mg.totalBom += row.stokBom;
    mg.totalEomKg += row.stockEomKg;

    const gKey = row.gudangId ?? 0;
    const gg = mg.gudangs.get(gKey) ?? { uniqueRows: 0, totalBom: 0, totalEomKg: 0 };
    gg.uniqueRows++;
    gg.totalBom += row.stokBom;
    gg.totalEomKg += row.stockEomKg;
    mg.gudangs.set(gKey, gg);
  }

  return Array.from(monthGroupMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, mg]) => ({
      year: mg.year,
      month: mg.month,
      label: `${KPI_MONTHS[mg.month - 1]} ${mg.year}`,
      uniqueRows: mg.uniqueRows,
      totalBom: roundTo(mg.totalBom, 2),
      totalEomKg: roundTo(mg.totalEomKg, 2),
      gudangBreakdown: Array.from(mg.gudangs.entries())
        .sort(([a], [b]) => (a === 0 ? 999 : a) - (b === 0 ? 999 : b))
        .map(([gId, stats]) => ({
          gudangId: gId === 0 ? null : gId,
          gudangName:
            gId === 0
              ? 'SLoc Lainnya'
              : GUDANG_LIST.find((g) => g.gudangId === gId)?.name ?? `Gudang ${gId}`,
          uniqueRows: stats.uniqueRows,
          totalBom: roundTo(stats.totalBom, 2),
          totalEomKg: roundTo(stats.totalEomKg, 2),
        })),
    }));
}

/** Kunci pencocokan batch SM (Material + Batch) agar pindah SLoc dalam gudang tidak dihitung keluar. */
export function getSlowMovingBatchKey(material: string, batch: string): string {
  return `${cleanStr(material).toUpperCase()}|${cleanStr(batch).toUpperCase()}`;
}

/**
 * Mengagregasi data bulanan dan menghitung pengeluaran SM murni per Material+Batch:
 * Pengeluaran SM = Σ max(0, EOM_{m-1}(k) - EOM_m(k)).
 * Batch baru / kenaikan stok (SM masuk) diabaikan agar tidak mengurangi nilai pengeluaran.
 */
export function computeSlowMovingOutByMonth(
  prevDecRows: SlowMovingBatchRow[],
  currentYearRows: SlowMovingBatchRow[]
): {
  monthlyInputs: SlowMovingMonthlyInput[];
  prevYearDecEomKg: number | null;
} {
  const prevDecMap = new Map<string, number>();
  let prevDecSum = 0;
  for (const r of prevDecRows) {
    const k = getSlowMovingBatchKey(r.material, r.batch);
    const eom = r.stockEomKg || 0;
    prevDecMap.set(k, (prevDecMap.get(k) ?? 0) + eom);
    prevDecSum += eom;
  }
  const hasPrevDec = prevDecRows.length > 0;
  const prevYearDecEomKg = hasPrevDec ? roundTo(prevDecSum, 2) : null;

  const monthBuckets = new Map<
    number,
    { batchCount: number; totalBom: number; totalEomKg: number; byKey: Map<string, number> }
  >();
  for (const r of currentYearRows) {
    let b = monthBuckets.get(r.month);
    if (!b) {
      b = { batchCount: 0, totalBom: 0, totalEomKg: 0, byKey: new Map<string, number>() };
      monthBuckets.set(r.month, b);
    }
    const eom = r.stockEomKg || 0;
    b.batchCount += 1;
    b.totalBom += r.stokBom || 0;
    b.totalEomKg += eom;
    const k = getSlowMovingBatchKey(r.material, r.batch);
    b.byKey.set(k, (b.byKey.get(k) ?? 0) + eom);
  }

  const monthlyInputs: SlowMovingMonthlyInput[] = [];
  for (let m = 1; m <= 12; m++) {
    const curr = monthBuckets.get(m);
    if (!curr) continue;
    const prevMap = m === 1 ? (hasPrevDec ? prevDecMap : null) : monthBuckets.get(m - 1)?.byKey ?? null;

    let pengeluaranKg: number | null = null;
    let masukKg: number | null = null;
    if (prevMap !== null) {
      let outSum = 0;
      let inSum = 0;
      for (const [k, pv] of prevMap.entries()) {
        const cv = curr.byKey.get(k) ?? 0;
        if (pv > cv) outSum += pv - cv;
      }
      for (const [k, cv] of curr.byKey.entries()) {
        const pv = prevMap.get(k) ?? 0;
        if (cv > pv) inSum += cv - pv;
      }
      pengeluaranKg = roundTo(outSum, 2);
      masukKg = roundTo(inSum, 2);
    }

    monthlyInputs.push({
      month: m,
      hasData: true,
      batchCount: curr.batchCount,
      totalBom: roundTo(curr.totalBom, 2),
      totalEomKg: roundTo(curr.totalEomKg, 2),
      pengeluaranKg,
      masukKg,
    });
  }

  return { monthlyInputs, prevYearDecEomKg };
}

export function isUnfifoValue(raw: string | null | undefined): boolean {
  return cleanStr(raw).toUpperCase() === 'UNFIFO';
}

export function isUnfifoRateIndicator(indicator: KpiIndicatorRule): boolean {
  return (
    indicator.code === 'unfifo_rate' ||
    (indicator.code === 'pemanfaatan_sm' && /unfifo/i.test(indicator.name))
  );
}

export function getDefaultPemanfaatanSmRule(
  indicators?: KpiIndicatorRule[]
): KpiIndicatorRule {
  const list = indicators?.length ? indicators : DEFAULT_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'pemanfaatan_sm' || i.code === 'unfifo_rate') ??
    DEFAULT_KPI_INDICATORS.find((i) => i.code === 'pemanfaatan_sm')!
  );
}

export function computeSlowMovingMonthlyMetrics(params: {
  monthlyTotals: SlowMovingMonthlyInput[];
  prevYearDecEomKg: number | null;
  manualBaselineJanKg: number | null;
  monthlyPlanKg: Record<number, number>;
  indicatorRule?: KpiIndicatorRule;
}): {
  months: SlowMovingMonthlyComputed[];
  summary: SlowMovingYearSummary;
} {
  const rule = getDefaultPemanfaatanSmRule(params.indicatorRule ? [params.indicatorRule] : undefined);
  const byMonth = new Map<number, SlowMovingMonthlyInput>();
  for (const item of params.monthlyTotals) {
    byMonth.set(item.month, item);
  }

  const janBaseline =
    params.manualBaselineJanKg !== null && Number.isFinite(params.manualBaselineJanKg)
      ? params.manualBaselineJanKg
      : params.prevYearDecEomKg !== null && Number.isFinite(params.prevYearDecEomKg)
        ? params.prevYearDecEomKg
        : null;

  const baselineSource: SlowMovingYearSummary['baselineSource'] =
    params.manualBaselineJanKg !== null && Number.isFinite(params.manualBaselineJanKg)
      ? 'manual_baseline'
      : params.prevYearDecEomKg !== null && Number.isFinite(params.prevYearDecEomKg)
        ? 'prev_year_dec'
        : 'none';

  const months: SlowMovingMonthlyComputed[] = [];
  let sumPengeluaran = 0;
  let sumPlan = 0;
  let sumAch = 0;
  let monthsEvaluated = 0;
  let monthsWithData = 0;

  for (let m = 1; m <= 12; m++) {
    const curr = byMonth.get(m);
    const hasData = Boolean(curr?.hasData);
    if (hasData) monthsWithData++;

    const currentEomKg = hasData ? roundTo(curr!.totalEomKg, 2) : null;
    let prevEomKg: number | null = null;
    if (m === 1) {
      prevEomKg = janBaseline !== null ? roundTo(janBaseline, 2) : null;
    } else {
      const prev = byMonth.get(m - 1);
      prevEomKg = prev?.hasData ? roundTo(prev.totalEomKg, 2) : null;
    }

    const deltaEomKg =
      currentEomKg !== null && prevEomKg !== null
        ? roundTo(currentEomKg - prevEomKg, 2)
        : null;
    const hasPrecomputedOut =
      curr?.pengeluaranKg !== undefined && curr?.pengeluaranKg !== null && Number.isFinite(curr.pengeluaranKg);
    const pengeluaranKg = hasPrecomputedOut
      ? roundTo(curr!.pengeluaranKg!, 2)
      : currentEomKg !== null && prevEomKg !== null
        ? Math.max(0, roundTo(prevEomKg - currentEomKg, 2))
        : null;
    const masukKg =
      curr?.masukKg !== undefined && curr?.masukKg !== null && Number.isFinite(curr.masukKg)
        ? roundTo(curr.masukKg, 2)
        : null;

    const rawPlan = params.monthlyPlanKg[m];
    const planKg =
      rawPlan !== undefined && rawPlan !== null && Number.isFinite(rawPlan) && rawPlan > 0
        ? roundTo(rawPlan, 2)
        : null;

    let achievementPct: number | null = null;
    let tier: KpiTierName | null = null;
    let tierScore: KpiTierScore | null = null;
    let points: number | null = null;

    if (pengeluaranKg !== null && planKg !== null && planKg > 0) {
      const evaluated = evaluateKpiEntry(
        {
          indicatorCode: rule.code,
          month: m,
          numerator: pengeluaranKg,
          denominator: planKg,
        },
        rule
      );
      achievementPct = evaluated.achievementPct;
      tier = evaluated.tier;
      tierScore = evaluated.tierScore;
      points = evaluated.points;
      if (achievementPct !== null && points !== null) {
        sumAch += achievementPct;
        monthsEvaluated++;
      }
    }

    if (pengeluaranKg !== null) sumPengeluaran += pengeluaranKg;
    if (planKg !== null) sumPlan += planKg;

    months.push({
      month: m,
      label: KPI_MONTHS[m - 1],
      shortLabel: KPI_MONTHS_SHORT[m - 1],
      hasData,
      batchCount: curr?.batchCount ?? 0,
      totalBom: roundTo(curr?.totalBom ?? 0, 2),
      currentEomKg,
      prevEomKg,
      deltaEomKg,
      pengeluaranKg,
      masukKg,
      planKg,
      achievementPct,
      tier,
      tierScore,
      points,
    });
  }

  const activeMonths = months.filter((m) => m.hasData && m.currentEomKg !== null);
  const firstActive = activeMonths[0] ?? null;
  const lastActive = activeMonths[activeMonths.length - 1] ?? null;

  const startYearKg =
    janBaseline !== null
      ? roundTo(janBaseline, 2)
      : firstActive?.currentEomKg ?? null;
  const endYearKg = lastActive?.currentEomKg ?? null;
  const annualReductionKg =
    startYearKg !== null && endYearKg !== null
      ? roundTo(startYearKg - endYearKg, 2)
      : null;

  const avgAchPct = monthsEvaluated > 0 ? roundTo(sumAch / monthsEvaluated, 2) : null;

  return {
    months,
    summary: {
      baselineSource:
        baselineSource !== 'none'
          ? baselineSource
          : firstActive
            ? 'first_month_fallback'
            : 'none',
      startYearKg,
      endYearKg,
      endMonthLabel: lastActive?.label ?? null,
      annualReductionKg,
      totalPengeluaranMonthsKg: roundTo(sumPengeluaran, 2),
      totalPlanKg: roundTo(sumPlan, 2),
      avgAchPct,
      avgPoints: computePointsFromAchievement(avgAchPct, rule),
      monthsWithData,
      monthsEvaluated,
    },
  };
}

export function buildSlowMovingTemplateWorkbookBuffer(): Buffer {
  const aoa: (string | number)[][] = [
    [
      'Periode',
      'Storage Location',
      'Material',
      'Batch',
      'PASM',
      'UNFIFO',
      'TTL STOK BOm',
      'TTL STOCK EOm',
    ],
    ['Jan-26', '5M01', 'H3B08EBR0455-06000', '4241051I0A', 'SLOW', 'UNFIFO', 449, 13223.05],
    ['Jan-26', '5M01', 'H3B08EBR0455-06000', '4241053I0A', 'SLOW', 'UNFIFO', 427, 12575.15],
    ['Feb-26', '5M01', 'H3B08EBR0455-06000', '4241051I0A', 'SLOW', 'UNFIFO', 310, 9129.5],
    ['Feb-26', '5A01', 'H3B08EBR0455-06000', '4241059I0A', 'SLOW', 'UNFIFO', 120, 3534.0],
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 11 },
    { wch: 18 },
    { wch: 24 },
    { wch: 16 },
    { wch: 10 },
    { wch: 10 },
    { wch: 15 },
    { wch: 16 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Slow_Moving');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
