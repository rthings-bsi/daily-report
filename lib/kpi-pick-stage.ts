import * as XLSX from 'xlsx';
import { getUserGudang, gudangFromSloc, GUDANG_LIST } from './gudang';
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
import { parseSapNumber } from './kpi-change-batch';
import { parseSetlPostDate } from './kpi-setl';

export const PICK_STAGE_SLOCS_SETTING_KEY = 'kpi_pick_stage_slocs';
export const DEFAULT_PICKING_SLOCS = ['5M18'];

export type PickStageFailReason = 'ok' | 'no_label' | 'wrong_sloc';

export function normalizePickingSlocs(input: string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const cleaned = String(raw || '').trim().toUpperCase();
    if (cleaned) out.add(cleaned);
  }
  return Array.from(out).sort();
}

export function isPickingSloc(sloc: string, pickingSlocs: Set<string>): boolean {
  const norm = sloc.trim().toUpperCase();
  return Boolean(norm && pickingSlocs.has(norm));
}

export function evaluatePickStageRow(
  labelIdRaw: string,
  slocRaw: string,
  pickingSet: Set<string>
): {
  labelId: string;
  sloc: string;
  hasLabelId: boolean;
  isSlocValid: boolean;
  isAccurate: boolean;
  failReason: PickStageFailReason;
} {
  const labelId = labelIdRaw.trim().toUpperCase();
  const sloc = slocRaw.trim().toUpperCase();
  const hasLabelId = Boolean(labelId && !['-', '—', '0', 'NULL'].includes(labelId));
  const isSlocValid = isPickingSloc(sloc, pickingSet);

  if (!hasLabelId) {
    return {
      labelId,
      sloc,
      hasLabelId: false,
      isSlocValid,
      isAccurate: false,
      failReason: 'no_label',
    };
  }
  if (!isSlocValid) {
    return {
      labelId,
      sloc,
      hasLabelId: true,
      isSlocValid: false,
      isAccurate: false,
      failReason: 'wrong_sloc',
    };
  }
  return {
    labelId,
    sloc,
    hasLabelId: true,
    isSlocValid: true,
    isAccurate: true,
    failReason: 'ok',
  };
}

export interface PickStageParsedRow {
  year: number;
  month: number;
  postDate: string; // YYYY-MM-DD (Actual GI date)
  plant: string;
  sloc: string;
  gudangId: number | null;
  labelId: string;
  labelType: string;
  pickingBy: string;
  pickingDate: string;
  deliveryNo: string;
  customer: string;
  material: string;
  lengthVal: number;
  pickingQty: number;
  platNo: string;
  shipmentNo: string;
  hasLabelId: boolean;
  isSlocValid: boolean;
  isAccurate: boolean;
  failReason: PickStageFailReason;
}

export interface PickStageSlocBreakdown {
  sloc: string;
  gudangId: number | null;
  gudangName: string;
  totalCount: number;
  accurateCount: number;
  noLabelCount: number;
  wrongSlocCount: number;
  isConfiguredPicking: boolean;
}

export interface PickStageMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  accurateCount: number;
  inaccurateCount: number;
  noLabelCount: number;
  wrongSlocCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    accurateCount: number;
    inaccurateCount: number;
    achPct: number;
  }[];
  slocBreakdown: PickStageSlocBreakdown[];
}

export interface PickStageParseResult {
  rows: PickStageParsedRow[];
  pickingSlocs: string[];
  totalRows: number;
  accurateRows: number;
  inaccurateRows: number;
  noLabelRows: number;
  wrongSlocRows: number;
  datesCovered: string[];
  months: PickStageMonthPreview[];
  sampleErrors: PickStageParsedRow[];
  warnings: string[];
}

export interface PickStageMonthlyInput {
  month: number;
  hasData: boolean;
  totalCount: number;
  accurateCount: number;
  inaccurateCount: number;
  noLabelCount?: number;
  wrongSlocCount?: number;
}

export interface PickStageMonthlyComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  totalCount: number;
  accurateCount: number;
  inaccurateCount: number;
  noLabelCount: number;
  wrongSlocCount: number;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface PickStageYearSummary {
  totalTransactions: number;
  totalAccurate: number;
  totalInaccurate: number;
  totalNoLabel: number;
  totalWrongSloc: number;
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

function readTextCell(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    return cell.w.trim();
  }
  if (typeof cell.v === 'number') {
    return Number.isFinite(cell.v) ? String(cell.v) : '';
  }
  return String(cell.v).trim();
}

function readIdCell(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    if (Number.isInteger(cell.v) || !cell.w || /[eE][+-]/.test(cell.w)) {
      return String(Math.trunc(cell.v));
    }
  }
  return readTextCell(cell);
}

function loadWorkbookSafe(buffer: Buffer | Uint8Array): XLSX.WorkBook {
  const isZip =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  const isOle2 =
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  if (!isZip && !isOle2) {
    const text = new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
    if (text.includes('\t')) {
      const lines = text.split(/\r?\n/);
      while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      const aoa = lines.map((line) => line.split('\t'));
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Picking_Data');
      return wb;
    }
  }

  const isNodeBuffer = typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer);
  return XLSX.read(buffer, { type: isNodeBuffer ? 'buffer' : 'array', cellDates: false });
}

interface DetectedSheetLayout {
  dataStartRow: number;
  maxR: number;
  cols: Record<string, number>;
}

function detectPickStageLayout(ws: XLSX.WorkSheet): DetectedSheetLayout | null {
  const ref = ws['!ref'];
  if (!ref) return null;
  const range = XLSX.utils.decode_range(ref);
  const scanR = Math.min(range.e.r, 25);

  const getCell = (r: number, c: number): XLSX.CellObject | undefined =>
    ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

  // 1. Headered SAP Picking report detection
  for (let r = 0; r <= scanR; r++) {
    const headerNorms: string[] = [];
    for (let c = 0; c <= range.e.c; c++) {
      const cell = getCell(r, c);
      headerNorms.push(normHeader(cell?.w ?? cell?.v));
    }

    const hasLabelCol = headerNorms.some((h) =>
      ['labelid', 'idlabel', 'nolabel'].includes(h)
    );
    const giDateAliases = [
      'actualgidate',
      'gidate',
      'actgdsmvmntdate',
      'actualgdsmvmntdate',
      'actgoodsmovementdate',
      'actualgoodsmovementdate',
      'gdsmvmntdate',
      'postingdate',
      'pstngdate',
      'postdate',
      'tanggal',
      'tgl',
    ];
    const hasGiDateCol = headerNorms.some(
      (h) => giDateAliases.includes(h) || h.includes('mvmntdate') || h.includes('gidate')
    );
    const hasDeliveryOrQty = headerNorms.some((h) =>
      ['delivery', 'deliveryno', 'pickingqty', 'sloc', 'storagelocation'].includes(h)
    );

    if (hasLabelCol || (hasGiDateCol && hasDeliveryOrQty)) {
      const findCol = (aliases: string[]) => headerNorms.findIndex((h) => aliases.includes(h));
      const actualGiIdx = findCol(giDateAliases);

      return {
        dataStartRow: r + 1,
        maxR: range.e.r,
        cols: {
          actualGiDate:
            actualGiIdx >= 0
              ? actualGiIdx
              : headerNorms.findIndex((h) => h.includes('mvmntdate') || h.includes('gidate')),
          plant: findCol(['plant', 'plnt', 'werks']),
          sloc: findCol(['sloc', 'storagelocation', 'storloc', 'lgort', 'storlocation']),
          labelId: findCol(['labelid', 'idlabel', 'nolabel', 'label']),
          labelType: findCol(['labeltype', 'tipelabel']),
          pickingBy: findCol(['pickingby', 'pickedby', 'picker', 'username', 'user']),
          pickingDate: findCol(['pickingdate', 'tglpicking', 'pickdate']),
          deliveryNo: findCol(['delivery', 'deliveryno', 'nodo', 'nomerdo', 'reference', 'vbeln']),
          customer: findCol(['name1', 'customer', 'namacustomer', 'customername', 'shipto', 'cust']),
          material: findCol(['material', 'materialcode', 'kodebarang', 'matnr']),
          lengthVal: findCol(['length', 'panjang']),
          pickingQty: findCol(['pickingqty', 'qty', 'quantity', 'jumlah']),
          platNo: findCol(['platno', 'nopol', 'plat', 'vehicle', 'keterangan']),
          shipmentNo: findCol(['shipment', 'shipmentno', 'shipmentnumber', 'noshipment']),
        },
      };
    }
  }

  // 2. Headerless positional SAP Picking ALV fallback (14 cols per screenshot)
  let checked = 0;
  for (let r = 0; r <= range.e.r && checked < 5; r++) {
    const c0 = getCell(r, 0);
    const c1 = readIdCell(getCell(r, 1));
    const c7 = readIdCell(getCell(r, 7));
    if (!c0 && !c1 && !c7) continue;
    checked++;

    if (parseSetlPostDate(c0) && /^\d{4}$/.test(c1) && /^\d{8,12}$/.test(c7)) {
      return {
        dataStartRow: 0,
        maxR: range.e.r,
        cols: {
          actualGiDate: 0,
          plant: 1,
          sloc: 2,
          labelId: 3,
          labelType: 4,
          pickingBy: 5,
          pickingDate: 6,
          deliveryNo: 7,
          customer: 8,
          material: 9,
          lengthVal: 10,
          pickingQty: 11,
          platNo: 12,
          shipmentNo: 13,
        },
      };
    }
  }

  return null;
}

export function parsePickStageWorkbook(
  buffer: Buffer | Uint8Array,
  pickingSlocsRaw: string[] = DEFAULT_PICKING_SLOCS
): PickStageParseResult {
  const pickingSlocs = normalizePickingSlocs(pickingSlocsRaw);
  const pickingSet = new Set(pickingSlocs);

  const wb = loadWorkbookSafe(buffer);
  const rows: PickStageParsedRow[] = [];
  const warnings: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const layout = detectPickStageLayout(ws);
    if (!layout) continue;

    const getCell = (r: number, c: number): XLSX.CellObject | undefined =>
      c >= 0 ? (ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined) : undefined;

    let sheetUsesCommaDecimal = false;
    for (let r = layout.dataStartRow; r <= Math.min(layout.maxR, layout.dataStartRow + 80); r++) {
      for (const qc of [layout.cols.lengthVal, layout.cols.pickingQty]) {
        const txt = readTextCell(getCell(r, qc));
        if (txt.includes(',')) {
          sheetUsesCommaDecimal = true;
          break;
        }
      }
      if (sheetUsesCommaDecimal) break;
    }

    for (let r = layout.dataStartRow; r <= layout.maxR; r++) {
      const giCell = getCell(r, layout.cols.actualGiDate);
      const deliveryNo = readIdCell(getCell(r, layout.cols.deliveryNo));
      const material = readTextCell(getCell(r, layout.cols.material));

      // Skip blank or SAP subtotal rows (keep rows with valid GI date / Delivery even when SLoc or Label ID is empty!)
      if (!giCell && !deliveryNo && !material) continue;

      const parsedGi = parseSetlPostDate(giCell);
      if (!parsedGi) {
        if (deliveryNo || material) {
          warnings.push(`Sheet "${sheetName}" baris ${r + 1}: Actual GI date tidak valid.`);
        }
        continue;
      }

      const slocRaw = readTextCell(getCell(r, layout.cols.sloc));
      const labelIdRaw = readIdCell(getCell(r, layout.cols.labelId));
      const pickingBy = readTextCell(getCell(r, layout.cols.pickingBy)).toUpperCase();
      const evalRes = evaluatePickStageRow(labelIdRaw, slocRaw, pickingSet);

      const pickDateCell = getCell(r, layout.cols.pickingDate);
      const pickDateParsed = parseSetlPostDate(pickDateCell);
      const pickingDate = pickDateParsed?.postDate ?? readTextCell(pickDateCell);

      const lenCell = getCell(r, layout.cols.lengthVal);
      const qtyCell = getCell(r, layout.cols.pickingQty);
      const lengthVal = Math.abs(
        parseSapNumber(typeof lenCell?.v === 'number' ? lenCell.v : readTextCell(lenCell), {
          commaDecimal: sheetUsesCommaDecimal,
        }) ?? 0
      );
      const pickingQty = Math.abs(
        parseSapNumber(typeof qtyCell?.v === 'number' ? qtyCell.v : readTextCell(qtyCell), {
          commaDecimal: sheetUsesCommaDecimal,
        }) ?? 0
      );

      rows.push({
        year: parsedGi.year,
        month: parsedGi.month,
        postDate: parsedGi.postDate,
        plant: readIdCell(getCell(r, layout.cols.plant)),
        sloc: evalRes.sloc,
        gudangId: gudangFromSloc(evalRes.sloc) ?? getUserGudang(pickingBy),
        labelId: evalRes.labelId,
        labelType: readTextCell(getCell(r, layout.cols.labelType)).toUpperCase(),
        pickingBy,
        pickingDate,
        deliveryNo,
        customer: readTextCell(getCell(r, layout.cols.customer)),
        material,
        lengthVal: roundTo(lengthVal, 2),
        pickingQty: roundTo(pickingQty, 2),
        platNo: readTextCell(getCell(r, layout.cols.platNo)),
        shipmentNo: readIdCell(getCell(r, layout.cols.shipmentNo)),
        hasLabelId: evalRes.hasLabelId,
        isSlocValid: evalRes.isSlocValid,
        isAccurate: evalRes.isAccurate,
        failReason: evalRes.failReason,
      });
    }
  }

  const summary = summarizePickStageRows(rows, pickingSlocs);
  return {
    rows,
    ...summary,
    warnings: warnings.slice(0, 25),
  };
}

export function summarizePickStageRows(
  rows: PickStageParsedRow[],
  pickingSlocs: string[]
): Omit<PickStageParseResult, 'rows' | 'warnings'> {
  const pickingSet = new Set(pickingSlocs);
  const dateSet = new Set<string>();
  const monthBuckets = new Map<
    string,
    {
      year: number;
      month: number;
      rows: PickStageParsedRow[];
      dates: Set<string>;
      gudangs: Map<number | null, { total: number; acc: number; inacc: number }>;
      slocs: Map<string, { total: number; acc: number; noLabel: number; wrongSloc: number }>;
    }
  >();

  let accurateRows = 0;
  let noLabelRows = 0;
  let wrongSlocRows = 0;

  for (const row of rows) {
    dateSet.add(row.postDate);
    if (row.isAccurate) accurateRows++;
    else if (row.failReason === 'no_label') noLabelRows++;
    else wrongSlocRows++;

    const mk = `${row.year}-${row.month}`;
    if (!monthBuckets.has(mk)) {
      monthBuckets.set(mk, {
        year: row.year,
        month: row.month,
        rows: [],
        dates: new Set(),
        gudangs: new Map(),
        slocs: new Map(),
      });
    }
    const mb = monthBuckets.get(mk)!;
    mb.rows.push(row);
    mb.dates.add(row.postDate);

    if (!mb.gudangs.has(row.gudangId)) {
      mb.gudangs.set(row.gudangId, { total: 0, acc: 0, inacc: 0 });
    }
    const gb = mb.gudangs.get(row.gudangId)!;
    gb.total++;
    if (row.isAccurate) gb.acc++;
    else gb.inacc++;

    if (!mb.slocs.has(row.sloc)) {
      mb.slocs.set(row.sloc, { total: 0, acc: 0, noLabel: 0, wrongSloc: 0 });
    }
    const sb = mb.slocs.get(row.sloc)!;
    sb.total++;
    if (row.isAccurate) sb.acc++;
    else if (row.failReason === 'no_label') sb.noLabel++;
    else sb.wrongSloc++;
  }

  const months: PickStageMonthPreview[] = Array.from(monthBuckets.values())
    .sort((a, b) => (a.year !== b.year ? a.year - b.year : a.month - b.month))
    .map((mb) => {
      const totalCount = mb.rows.length;
      const accCount = mb.rows.filter((r) => r.isAccurate).length;
      const noLbl = mb.rows.filter((r) => r.failReason === 'no_label').length;
      const wrgSloc = mb.rows.filter((r) => r.failReason === 'wrong_sloc').length;
      const inaccCount = totalCount - accCount;
      const rawAch = totalCount > 0 ? roundTo((accCount / totalCount) * 100, 2) : 0;
      const achPct = inaccCount > 0 && rawAch >= 100 ? 99.99 : rawAch;

      const gudangBreakdown = Array.from(mb.gudangs.entries())
        .map(([gid, g]) => {
          const gInfo = gid ? GUDANG_LIST.find((x) => x.gudangId === gid) : null;
          const gRaw = g.total > 0 ? roundTo((g.acc / g.total) * 100, 2) : 0;
          return {
            gudangId: gid,
            gudangName: gInfo?.name ?? 'SLoc Lainnya',
            totalCount: g.total,
            accurateCount: g.acc,
            inaccurateCount: g.inacc,
            achPct: g.inacc > 0 && gRaw >= 100 ? 99.99 : gRaw,
          };
        })
        .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

      const slocBreakdown: PickStageSlocBreakdown[] = Array.from(mb.slocs.entries())
        .map(([sloc, s]) => {
          const gid = gudangFromSloc(sloc);
          const gInfo = gid ? GUDANG_LIST.find((x) => x.gudangId === gid) : null;
          return {
            sloc,
            gudangId: gid,
            gudangName: sloc ? (gInfo?.name ?? 'Non-Gudang') : 'Kosong',
            totalCount: s.total,
            accurateCount: s.acc,
            noLabelCount: s.noLabel,
            wrongSlocCount: s.wrongSloc,
            isConfiguredPicking: pickingSet.has(sloc),
          };
        })
        .sort((a, b) => b.totalCount - a.totalCount || a.sloc.localeCompare(b.sloc));

      return {
        year: mb.year,
        month: mb.month,
        label: `${KPI_MONTHS_SHORT[mb.month - 1]} ${mb.year}`,
        totalCount,
        accurateCount: accCount,
        inaccurateCount: inaccCount,
        noLabelCount: noLbl,
        wrongSlocCount: wrgSloc,
        achPct,
        datesCovered: Array.from(mb.dates).sort(),
        gudangBreakdown,
        slocBreakdown,
      };
    });

  return {
    pickingSlocs,
    totalRows: rows.length,
    accurateRows,
    inaccurateRows: noLabelRows + wrongSlocRows,
    noLabelRows,
    wrongSlocRows,
    datesCovered: Array.from(dateSet).sort(),
    months,
    sampleErrors: rows.filter((r) => !r.isAccurate).slice(0, 5),
  };
}

export function getDefaultPickStageRule(indicators?: KpiIndicatorRule[]): KpiIndicatorRule {
  const list = indicators?.length ? indicators : DEFAULT_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'pick_stage') ??
    DEFAULT_KPI_INDICATORS.find((i) => i.code === 'pick_stage')!
  );
}

export function computePickStageMonthlyMetrics(params: {
  monthlyTotals: PickStageMonthlyInput[];
  indicatorRule?: KpiIndicatorRule;
}): {
  months: PickStageMonthlyComputed[];
  summary: PickStageYearSummary;
} {
  const rule = getDefaultPickStageRule(
    params.indicatorRule ? [params.indicatorRule] : undefined
  );
  const byMonth = new Map<number, PickStageMonthlyInput>();
  for (const item of params.monthlyTotals) {
    byMonth.set(item.month, item);
  }

  const months: PickStageMonthlyComputed[] = [];
  let totalTransactions = 0;
  let totalAccurate = 0;
  let totalInaccurate = 0;
  let totalNoLabel = 0;
  let totalWrongSloc = 0;
  let sumAch = 0;
  let monthsWithData = 0;

  for (let m = 1; m <= 12; m++) {
    const curr = byMonth.get(m);
    const hasData = Boolean(curr?.hasData && curr.totalCount > 0);
    const totalCount = curr?.totalCount ?? 0;
    const accurateCount = curr?.accurateCount ?? 0;
    const inaccurateCount = curr?.inaccurateCount ?? 0;
    const noLabelCount = curr?.noLabelCount ?? 0;
    const wrongSlocCount = curr?.wrongSlocCount ?? Math.max(0, inaccurateCount - noLabelCount);

    let achievementPct: number | null = null;
    let tier: KpiTierName | null = null;
    let tierScore: KpiTierScore | null = null;
    let points: number | null = null;

    if (hasData) {
      monthsWithData++;
      totalTransactions += totalCount;
      totalAccurate += accurateCount;
      totalInaccurate += inaccurateCount;
      totalNoLabel += noLabelCount;
      totalWrongSloc += wrongSlocCount;

      const rawPct = totalCount > 0 ? roundTo((accurateCount / totalCount) * 100, 2) : 0;
      const effectivePct = inaccurateCount > 0 && rawPct >= 100 ? 99.99 : rawPct;

      const evaluated = evaluateKpiEntry(
        {
          indicatorCode: rule.code,
          month: m,
          numerator: accurateCount,
          denominator: totalCount,
          achievementPct: effectivePct,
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
      accurateCount,
      inaccurateCount,
      noLabelCount,
      wrongSlocCount,
      achievementPct,
      tier,
      tierScore,
      points,
    });
  }

  const rawOverall =
    totalTransactions > 0 ? roundTo((totalAccurate / totalTransactions) * 100, 2) : null;
  const avgAchPct = monthsWithData > 0 ? roundTo(sumAch / monthsWithData, 2) : null;

  return {
    months,
    summary: {
      totalTransactions,
      totalAccurate,
      totalInaccurate,
      totalNoLabel,
      totalWrongSloc,
      overallAchPct:
        rawOverall !== null && totalInaccurate > 0 && rawOverall >= 100 ? 99.99 : rawOverall,
      avgAchPct,
      avgPoints: computePointsFromAchievement(avgAchPct, rule),
      monthsWithData,
    },
  };
}

export function buildPickStageTemplateWorkbookBuffer(
  pickingSlocsRaw: string[] = DEFAULT_PICKING_SLOCS
): Buffer {
  const pickingSlocs = normalizePickingSlocs(pickingSlocsRaw);
  const sampleValidSloc = pickingSlocs[0] ?? DEFAULT_PICKING_SLOCS[0];

  const aoa: (string | number)[][] = [
    [
      'Actual GI date',
      'Plant',
      'SLoc',
      'Label ID',
      'Label Type',
      'Picking By',
      'Picking Date',
      'Delivery',
      'Name 1',
      'Material',
      'Length',
      'Picking Qty',
      'Plat No.',
      'Shipment',
    ],
    // 1. OK: Label ID terisi + SLoc sesuai SLoc Picking
    [
      '01.12.2026',
      '1105',
      sampleValidSloc,
      '4002256700',
      'CC',
      'GUDANG05E',
      '30.11.2026',
      '8010753056',
      'PT. DELA CEMARA INDAH',
      'X1B13AKA0150+08650',
      '865,00',
      '39',
      'B 9548 UDD',
      '6010295955',
    ],
    // 2. GAGAL Desktop: Label ID kosong
    [
      '01.12.2026',
      '1105',
      '1523',
      '',
      '',
      '',
      '',
      '8030015705',
      'PT. BAOSTEEL INDONESIA STEEL',
      'C1-292P-0320-1190',
      '5.154,00',
      '20.970,00',
      'Hanya transaksi',
      '',
    ],
    // 3. GAGAL Salah SLoc: Label ID ada, tetapi SLoc bukan SLoc Picking
    [
      '01.12.2026',
      '1105',
      '5N12',
      '4002265496',
      'CC',
      '',
      '',
      '8040012997',
      'PT. MENARA TERUS MAKMUR',
      'XCB29BEA0530+02920',
      '292,00',
      '162',
      '',
      '',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 13 },
    { wch: 7 },
    { wch: 7 },
    { wch: 13 },
    { wch: 11 },
    { wch: 13 },
    { wch: 13 },
    { wch: 13 },
    { wch: 30 },
    { wch: 22 },
    { wch: 11 },
    { wch: 12 },
    { wch: 18 },
    { wch: 13 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Picking_Data');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
