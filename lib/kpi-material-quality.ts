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
import { parseSetlPostDate } from './kpi-setl';
import { parseWarehouseArea } from './warehouse-areas';

export interface MaterialQualityParsedRow {
  year: number;
  month: number;
  occDate: string; // YYYY-MM-DD
  ncrSeqNo: string;
  ncrNo: string;
  customer: string;
  materialCode: string;
  area: string;
  gudangId: number | null;
  pic: string;
  createdByName: string;
  defectNote: string;
  defectOrigin: string;
  statusClosing: string;
  isClosed: boolean;
}

export interface MaterialQualityMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  closedCount: number;
  openCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    closedCount: number;
    openCount: number;
    achPct: number;
  }[];
}

export interface MaterialQualityParseResult {
  rows: MaterialQualityParsedRow[];
  totalRows: number;
  closedRows: number;
  openRows: number;
  datesCovered: string[];
  months: MaterialQualityMonthPreview[];
  sampleOpenRows: MaterialQualityParsedRow[];
  warnings: string[];
}

export interface MaterialQualityMonthlyInput {
  month: number;
  hasData: boolean;
  totalCount: number;
  closedCount: number;
  openCount: number;
}

export interface MaterialQualityMonthlyComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  totalCount: number;
  closedCount: number;
  openCount: number;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface MaterialQualityYearSummary {
  totalNcr: number;
  totalClosed: number;
  totalOpen: number;
  overallAchPct: number | null;
  avgAchPct: number | null;
  avgPoints: number | null;
  monthsWithData: number;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
  peb: 2,
  mar: 3,
  march: 3,
  maret: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  juni: 6,
  jul: 7,
  july: 7,
  juli: 7,
  aug: 8,
  august: 8,
  agt: 8,
  agst: 8,
  agustus: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  nop: 11,
  nopember: 11,
  dec: 12,
  december: 12,
  des: 12,
  desember: 12,
};

const CLOSED_STATUS_SET = new Set(['CLOSED', 'CLOSE', 'CLSD', 'DONE', 'SELESAI']);

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\u00a0/g, ' ').trim();
}

function normHeader(val: unknown): string {
  return cleanStr(val).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readTextCell(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    return cleanStr(cell.w);
  }
  if (typeof cell.v === 'number') {
    return Number.isFinite(cell.v) ? String(cell.v) : '';
  }
  return cleanStr(cell.v);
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

export function normalizeMaterialQualityStatus(raw: string): {
  statusClosing: string;
  isClosed: boolean;
} {
  const upper = cleanStr(raw).toUpperCase();
  if (!upper) return { statusClosing: 'OPEN', isClosed: false };
  if (CLOSED_STATUS_SET.has(upper)) {
    return { statusClosing: 'CLOSED', isClosed: true };
  }
  if (upper === 'OPEN') {
    return { statusClosing: 'OPEN', isClosed: false };
  }
  return { statusClosing: upper, isClosed: false };
}

/**
 * Parse Occ. Date supporting Excel serials, Date objects, spaced/dotted month-name strings
 * (e.g. "07 . Jan . 26", "29 Des 2026"), and numeric DD/MM/YYYY or YYYY-MM-DD formats.
 */
export function parseMaterialQualityDate(
  cell: XLSX.CellObject | undefined
): { year: number; month: number; occDate: string } | null {
  if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return null;

  if (typeof cell.v === 'string' || (typeof cell.w === 'string' && typeof cell.v !== 'number')) {
    const raw = cleanStr(cell.v instanceof Date ? '' : cell.w ?? cell.v);
    if (raw) {
      const dmyWord = raw.match(/^(\d{1,2})[\s.\-/]+([A-Za-z]+)[\s.\-/]+(\d{2,4})$/);
      if (dmyWord) {
        const day = parseInt(dmyWord[1], 10);
        const month = MONTH_NAME_MAP[dmyWord[2].toLowerCase()];
        let year = parseInt(dmyWord[3], 10);
        if (dmyWord[3].length === 2) year += 2000;
        if (month && month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
          return {
            year,
            month,
            occDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          };
        }
      }

      const ymdWord = raw.match(/^(\d{4})[\s.\-/]+([A-Za-z]+)[\s.\-/]+(\d{1,2})$/);
      if (ymdWord) {
        const year = parseInt(ymdWord[1], 10);
        const month = MONTH_NAME_MAP[ymdWord[2].toLowerCase()];
        const day = parseInt(ymdWord[3], 10);
        if (month && month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
          return {
            year,
            month,
            occDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          };
        }
      }
    }
  }

  const parsedNumeric = parseSetlPostDate(cell);
  if (!parsedNumeric) return null;
  return {
    year: parsedNumeric.year,
    month: parsedNumeric.month,
    occDate: parsedNumeric.postDate,
  };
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
      XLSX.utils.book_append_sheet(wb, ws, 'NCR_Data');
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

function detectMaterialQualityLayout(ws: XLSX.WorkSheet): DetectedSheetLayout | null {
  const ref = ws['!ref'];
  if (!ref) return null;
  const range = XLSX.utils.decode_range(ref);
  const scanR = Math.min(range.e.r, 14);

  const getCell = (r: number, c: number): XLSX.CellObject | undefined =>
    ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

  for (let r = 0; r <= scanR; r++) {
    const headerNorms: string[] = [];
    for (let c = 0; c <= range.e.c; c++) {
      const cell = getCell(r, c);
      headerNorms.push(normHeader(cell?.w ?? cell?.v));
    }

    const findCol = (aliases: string[]) => headerNorms.findIndex((h) => aliases.includes(h));
    const occDateIdx = findCol(['occdate', 'occurrencedate', 'tanggal', 'tgl', 'date']);
    const ncrIdx = findCol(['ncr', 'noncr', 'ncrno', 'nomorncr', 'nomerncr']);
    const statusIdx = findCol(['statusclosing', 'status', 'closingstatus', 'closing']);

    if (occDateIdx >= 0 && (ncrIdx >= 0 || statusIdx >= 0)) {
      let ncrSeqIdx = findCol(['no2', 'seqno', 'seq', 'ncrseq', 'ncrseqno', 'nomorurutncr']);
      if (ncrSeqIdx < 0) {
        const noIndices = headerNorms
          .map((h, i) => (h === 'no' ? i : -1))
          .filter((i) => i >= 0);
        if (noIndices.length >= 2) {
          ncrSeqIdx =
            noIndices.find((i) => i > occDateIdx && (ncrIdx < 0 || i < ncrIdx)) ?? noIndices[1];
        } else if (noIndices.length === 1 && noIndices[0] > occDateIdx) {
          ncrSeqIdx = noIndices[0];
        }
      }

      return {
        dataStartRow: r + 1,
        maxR: range.e.r,
        cols: {
          occDate: occDateIdx,
          ncrSeqNo: ncrSeqIdx,
          ncrNo: ncrIdx,
          customer: findCol(['customer', 'cust', 'pelanggan', 'namacustomer']),
          materialCode: findCol(['kodematerial', 'material', 'materialcode', 'itemcode']),
          area: findCol(['area', 'gudang', 'gd', 'sloc', 'lokasi']),
          pic: findCol(['pic', 'departmentpic']),
          createdByName: findCol(['dibuat', 'dibuatoleh', 'createdby', 'madeby', 'creator']),
          defectNote: findCol(['defectnote', 'note', 'catatan', 'keterangan', 'problem']),
          defectOrigin: findCol(['defectorigin', 'origin', 'sumber', 'problemorigin']),
          statusClosing: statusIdx,
        },
      };
    }
  }

  // Headerless 12-column paste fallback
  let checked = 0;
  for (let r = 0; r <= range.e.r && checked < 5; r++) {
    const c1 = getCell(r, 1);
    const c3 = readTextCell(getCell(r, 3)).toUpperCase();
    const c11 = readTextCell(getCell(r, 11)).toUpperCase();
    if (!c1 && !c3 && !c11) continue;
    checked++;

    if (
      parseMaterialQualityDate(c1) &&
      (c3.includes('NCR') || CLOSED_STATUS_SET.has(c11) || c11 === 'OPEN')
    ) {
      return {
        dataStartRow: 0,
        maxR: range.e.r,
        cols: {
          occDate: 1,
          ncrSeqNo: 2,
          ncrNo: 3,
          customer: 4,
          materialCode: 5,
          area: 6,
          pic: 7,
          createdByName: 8,
          defectNote: 9,
          defectOrigin: 10,
          statusClosing: 11,
        },
      };
    }
  }

  return null;
}

export function summarizeMaterialQualityRows(
  rows: MaterialQualityParsedRow[],
  warnings: string[] = []
): MaterialQualityParseResult {
  const monthMap = new Map<
    string,
    {
      year: number;
      month: number;
      totalCount: number;
      closedCount: number;
      openCount: number;
      dates: Set<string>;
      gudangs: Map<number, { totalCount: number; closedCount: number; openCount: number }>;
    }
  >();

  let closedRows = 0;
  let openRows = 0;
  const dateSet = new Set<string>();
  const sampleOpenRows: MaterialQualityParsedRow[] = [];

  for (const row of rows) {
    dateSet.add(row.occDate);
    if (row.isClosed) {
      closedRows++;
    } else {
      openRows++;
      if (sampleOpenRows.length < 20) sampleOpenRows.push(row);
    }

    const mKey = `${row.year}-${String(row.month).padStart(2, '0')}`;
    let mg = monthMap.get(mKey);
    if (!mg) {
      mg = {
        year: row.year,
        month: row.month,
        totalCount: 0,
        closedCount: 0,
        openCount: 0,
        dates: new Set(),
        gudangs: new Map(),
      };
      monthMap.set(mKey, mg);
    }
    mg.totalCount++;
    if (row.isClosed) mg.closedCount++;
    else mg.openCount++;
    mg.dates.add(row.occDate);

    const gKey = row.gudangId ?? 0;
    const gg = mg.gudangs.get(gKey) ?? { totalCount: 0, closedCount: 0, openCount: 0 };
    gg.totalCount++;
    if (row.isClosed) gg.closedCount++;
    else gg.openCount++;
    mg.gudangs.set(gKey, gg);
  }

  const months: MaterialQualityMonthPreview[] = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, mg]) => ({
      year: mg.year,
      month: mg.month,
      label: `${KPI_MONTHS[mg.month - 1]} ${mg.year}`,
      totalCount: mg.totalCount,
      closedCount: mg.closedCount,
      openCount: mg.openCount,
      achPct: mg.totalCount > 0 ? roundTo((mg.closedCount / mg.totalCount) * 100, 2) : 0,
      datesCovered: Array.from(mg.dates).sort(),
      gudangBreakdown: Array.from(mg.gudangs.entries())
        .sort(([a], [b]) => (a === 0 ? 999 : a) - (b === 0 ? 999 : b))
        .map(([gId, stats]) => ({
          gudangId: gId === 0 ? null : gId,
          gudangName:
            gId === 0
              ? 'Area Lainnya'
              : GUDANG_LIST.find((g) => g.gudangId === gId)?.name ?? `Gudang ${gId}`,
          totalCount: stats.totalCount,
          closedCount: stats.closedCount,
          openCount: stats.openCount,
          achPct:
            stats.totalCount > 0 ? roundTo((stats.closedCount / stats.totalCount) * 100, 2) : 0,
        })),
    }));

  return {
    rows,
    totalRows: rows.length,
    closedRows,
    openRows,
    datesCovered: Array.from(dateSet).sort(),
    months,
    sampleOpenRows,
    warnings,
  };
}

export function parseMaterialQualityWorkbook(buffer: Buffer | Uint8Array): MaterialQualityParseResult {
  const wb = loadWorkbookSafe(buffer);
  const rows: MaterialQualityParsedRow[] = [];
  const warnings: string[] = [];

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const layout = detectMaterialQualityLayout(ws);
    if (!layout) continue;

    const getCell = (r: number, c: number): XLSX.CellObject | undefined =>
      c >= 0 ? (ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined) : undefined;

    for (let r = layout.dataStartRow; r <= layout.maxR; r++) {
      const occCell = getCell(r, layout.cols.occDate);
      const occText = readTextCell(occCell);
      const ncrNo = readTextCell(getCell(r, layout.cols.ncrNo));
      const customer = readTextCell(getCell(r, layout.cols.customer));
      const materialCode = readTextCell(getCell(r, layout.cols.materialCode));
      const statusRaw = readTextCell(getCell(r, layout.cols.statusClosing));

      if (!occText && !ncrNo && !customer && !materialCode && !statusRaw) continue;
      if ([occText, ncrNo, customer, materialCode, statusRaw].some((s) => /^(grand\s*)?total$/i.test(s))) {
        continue;
      }

      const parsedDate = parseMaterialQualityDate(occCell);
      if (!parsedDate) {
        if (ncrNo || customer || materialCode) {
          warnings.push(`Sheet "${sheetName}" baris ${r + 1}: Occ. Date "${occText}" tidak valid.`);
        }
        continue;
      }

      if (!ncrNo && !customer && !materialCode && !statusRaw) continue;

      const ncrSeqNo = readIdCell(getCell(r, layout.cols.ncrSeqNo));
      const area = readTextCell(getCell(r, layout.cols.area)).replace(/\s+/g, ' ').trim();
      const parsedArea = area ? parseWarehouseArea(area) : null;
      const gudangId = parsedArea?.gudangId ?? (area ? gudangFromSloc(area) : null) ?? null;

      const pic = readTextCell(getCell(r, layout.cols.pic)).toUpperCase();
      const createdByName = readTextCell(getCell(r, layout.cols.createdByName)).toUpperCase();
      const defectNote = readTextCell(getCell(r, layout.cols.defectNote));
      const defectOrigin = readTextCell(getCell(r, layout.cols.defectOrigin)).toUpperCase();
      const statusInfo = normalizeMaterialQualityStatus(statusRaw);

      rows.push({
        year: parsedDate.year,
        month: parsedDate.month,
        occDate: parsedDate.occDate,
        ncrSeqNo,
        ncrNo,
        customer,
        materialCode,
        area,
        gudangId,
        pic,
        createdByName,
        defectNote,
        defectOrigin,
        statusClosing: statusInfo.statusClosing,
        isClosed: statusInfo.isClosed,
      });
    }
  }

  if (rows.length === 0 && warnings.length === 0) {
    warnings.push(
      'Tidak ditemukan kolom standar Material Quality NCR (Occ. Date, NCR, Customer, Area, Status Closing).'
    );
  }

  return summarizeMaterialQualityRows(rows, warnings);
}

/**
 * Resolve the active KPI indicator rule for Material Quality across both default (`pipa_nc_sortir`)
 * and seeded/imported SPINDO DB templates (`indikator_8` under category Material Quality and Utilization Rate).
 */
export function getDefaultMaterialQualityRule(
  indicators?: KpiIndicatorRule[]
): KpiIndicatorRule {
  const list = indicators?.length ? indicators : DEFAULT_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'pipa_nc_sortir' || i.code === 'material_quality') ??
    list.find(
      (i) =>
        i.code !== 'pemanfaatan_sm' &&
        (/material\s*quality|pipa\s*nc|sortir\s*repair|ncr/i.test(i.name.trim()) ||
          /pipa\s*nc|ncr|sortir\s*repair/i.test(i.formula))
    ) ??
    list.find(
      (i) => i.code !== 'pemanfaatan_sm' && /material\s*quality/i.test(i.category)
    ) ??
    DEFAULT_KPI_INDICATORS.find((i) => i.code === 'pipa_nc_sortir')!
  );
}

export function computeMaterialQualityMonthlyMetrics(params: {
  monthlyTotals: MaterialQualityMonthlyInput[];
  indicatorRule?: KpiIndicatorRule;
}): {
  months: MaterialQualityMonthlyComputed[];
  summary: MaterialQualityYearSummary;
} {
  const rule = getDefaultMaterialQualityRule(
    params.indicatorRule ? [params.indicatorRule] : undefined
  );
  const byMonth = new Map<number, MaterialQualityMonthlyInput>();
  for (const item of params.monthlyTotals) {
    byMonth.set(item.month, item);
  }

  const months: MaterialQualityMonthlyComputed[] = [];
  let totalNcr = 0;
  let totalClosed = 0;
  let totalOpen = 0;
  let sumAch = 0;
  let monthsWithData = 0;

  for (let m = 1; m <= 12; m++) {
    const curr = byMonth.get(m);
    const hasData = Boolean(curr?.hasData && curr.totalCount > 0);
    const totalCount = curr?.totalCount ?? 0;
    const closedCount = curr?.closedCount ?? 0;
    const openCount = curr?.openCount ?? 0;

    let achievementPct: number | null = null;
    let tier: KpiTierName | null = null;
    let tierScore: KpiTierScore | null = null;
    let points: number | null = null;

    if (hasData) {
      monthsWithData++;
      totalNcr += totalCount;
      totalClosed += closedCount;
      totalOpen += openCount;

      const evaluated = evaluateKpiEntry(
        {
          indicatorCode: rule.code,
          month: m,
          numerator: closedCount,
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
      closedCount,
      openCount,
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
      totalNcr,
      totalClosed,
      totalOpen,
      overallAchPct: totalNcr > 0 ? roundTo((totalClosed / totalNcr) * 100, 2) : null,
      avgAchPct,
      avgPoints: computePointsFromAchievement(avgAchPct, rule),
      monthsWithData,
    },
  };
}

export function buildMaterialQualityTemplateWorkbookBuffer(): Buffer {
  const aoa: (string | number)[][] = [
    [
      'No.',
      'Occ. Date',
      'No. ',
      'NCR',
      'Customer',
      'Kode Material',
      'Area',
      'PIC',
      'DIBUAT',
      'Defect Note',
      'Defect Origin',
      'Status Closing',
    ],
    [
      1,
      '07 . Jan . 26',
      48,
      '48 / NCR-SKF / I / 2026',
      'RODA PRIMA LANCAR',
      'X3B10AOA0150+04000',
      'GD.13',
      'WAREHOUSE',
      'AZHAR',
      '',
      'WAREHOUSE ST',
      'CLOSED',
    ],
    [
      2,
      '10 . Jan . 26',
      80,
      '80 / NCR-SKF / I / 2026',
      'RODA PRIMA LANCAR',
      'XCB10AOA0190+07800',
      'GD.13',
      'WAREHOUSE',
      'RICKY S',
      '',
      'WAREHOUSE ST',
      'CLOSED',
    ],
    [
      3,
      '14 . Jan . 26',
      126,
      '126 / NCR-SKF / I / 2026',
      'RODA PRIMA LANCAR',
      'ZCB10BOK0340+01990',
      'GD.13',
      'WAREHOUSE',
      'RICKY S',
      'PIPA HASIL SORTIR CACAT ROLL',
      'WAREHOUSE ST',
      'OPEN',
    ],
  ];

  const guideAoa: (string | number)[][] = [
    ['Kolom', 'Keterangan', 'Contoh'],
    ['Occ. Date', 'Tanggal terbit NCR (DD . Mon . YY / DD/MM/YYYY / YYYY-MM-DD)', '07 . Jan . 26'],
    ['No. (kedua)', 'Nomor urut NCR', '48'],
    ['NCR', 'Nomor dokumen NCR lengkap', '48 / NCR-SKF / I / 2026'],
    ['Customer', 'Nama customer terdampak', 'RODA PRIMA LANCAR'],
    ['Kode Material', 'Kode material SAP (bisa lebih dari satu, pisah koma)', 'X3B10AOA0150+04000'],
    ['Area', 'Area/Gudang PIC (mis. GD.13, Gudang 13, 5M18)', 'GD.13'],
    ['PIC & DIBUAT', 'Departemen PIC & pembuat NCR', 'WAREHOUSE / AZHAR'],
    ['Defect Note & Origin', 'Catatan & sumber masalah', 'WAREHOUSE ST'],
    ['Status Closing', 'CLOSED = selesai/close, selain CLOSED (OPEN/kosong) = belum close', 'CLOSED atau OPEN'],
    ['Rumus KPI (15%)', 'Persentase Closing = (Total Status CLOSED / Total NCR) x 100%', '12 / 13 = 92,31%'],
  ];

  const wsData = XLSX.utils.aoa_to_sheet(aoa);
  wsData['!cols'] = [
    { wch: 6 },
    { wch: 15 },
    { wch: 8 },
    { wch: 24 },
    { wch: 26 },
    { wch: 24 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 28 },
    { wch: 16 },
    { wch: 15 },
  ];

  const wsGuide = XLSX.utils.aoa_to_sheet(guideAoa);
  wsGuide['!cols'] = [{ wch: 22 }, { wch: 56 }, { wch: 28 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsData, 'Data_NCR');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Petunjuk');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
