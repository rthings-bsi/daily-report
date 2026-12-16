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

export type BatchChangeType = 'change_batch' | 'change_grade' | 'same';

export interface BatchClassification {
  fromBatch: string;
  toBatch: string;
  changeType: BatchChangeType;
  isChangeBatch: boolean;
}

export interface ChangeBatchParsedRow {
  year: number;
  month: number;
  postDate: string; // YYYY-MM-DD
  matDoc: string;
  material: string;
  sloc: string;
  gudangId: number | null;
  unlPoint: string;
  fromBatch: string;
  toBatch: string;
  qtyPcs: number;
  qtyKg: number;
  changeType: BatchChangeType;
  isChangeBatch: boolean;
  reasonText: string;
  userName: string;
  enteredAt: string;
}

export interface ChangeBatchMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  changeBatchCount: number;
  changeGradeCount: number;
  sameCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    changeBatchCount: number;
    changeGradeCount: number;
    achPct: number;
  }[];
}

export interface ChangeBatchParseResult {
  rows: ChangeBatchParsedRow[];
  totalPairs: number;
  changeBatchCount: number;
  changeGradeCount: number;
  sameCount: number;
  ignoredOtherMvtRows: number;
  datesCovered: string[];
  months: ChangeBatchMonthPreview[];
  sampleErrors: ChangeBatchParsedRow[];
  warnings: string[];
}

export interface ChangeBatchMonthlyInput {
  month: number;
  hasData: boolean;
  totalCount: number;
  changeBatchCount: number;
  changeGradeCount: number;
}

export interface ChangeBatchMonthlyComputed {
  month: number;
  label: string;
  shortLabel: string;
  hasData: boolean;
  totalCount: number;
  changeBatchCount: number;
  changeGradeCount: number;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
}

export interface ChangeBatchYearSummary {
  totalTransactions: number;
  totalChangeBatch: number;
  totalChangeGrade: number;
  overallErrorRatePct: number | null;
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
    // Prefer exact integer representation when Excel formats long SAP IDs in scientific notation or grouped decimals
    if (Number.isInteger(cell.v) || !cell.w || /[eE][+-]/.test(cell.w)) {
      return String(Math.trunc(cell.v));
    }
  }
  return readTextCell(cell);
}

function readTimeCell(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    return cell.w.trim();
  }
  if (typeof cell.v === 'number' && Number.isFinite(cell.v) && cell.v >= 0 && cell.v < 1) {
    const totalSec = Math.round(cell.v * 86400);
    const hh = String(Math.floor(totalSec / 3600) % 24).padStart(2, '0');
    const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return readTextCell(cell);
}

function extractMvtCode(cell: XLSX.CellObject | undefined): string {
  const raw = readIdCell(cell).replace(/\s+/g, '');
  if (!raw) return '';
  const match = raw.match(/^(\d{3})/);
  return match ? match[1] : raw;
}

/**
 * Parse SAP numeric cells handling trailing minus ("45-", "1.080-", "33,66-"),
 * leading minus, and SAP European/Indonesian thousand "." vs decimal "," formatting.
 */
export function parseSapNumber(
  val: unknown,
  opts?: { integerHint?: boolean; commaDecimal?: boolean }
): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }

  let s = String(val).trim();
  if (!s || s === '-' || s === '—') return null;

  let isNegative = false;
  if (s.endsWith('-')) {
    isNegative = true;
    s = s.slice(0, -1).trim();
  } else if (s.startsWith('-')) {
    isNegative = true;
    s = s.slice(1).trim();
  }

  s = s.replace(/\s+/g, '');
  if (!s) return null;

  if (s.includes(',') && s.includes('.')) {
    if (s.indexOf('.') < s.indexOf(',')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    const commaCount = (s.match(/,/g) ?? []).length;
    s = commaCount > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (s.includes('.')) {
    const dotCount = (s.match(/\./g) ?? []).length;
    if (dotCount > 1) {
      s = s.replace(/\./g, '');
    } else if (/^\d{1,3}\.\d{3}$/.test(s) && (opts?.integerHint || opts?.commaDecimal)) {
      s = s.replace(/\./g, '');
    }
  }

  const num = parseFloat(s);
  if (!Number.isFinite(num)) return null;
  return isNegative ? -Math.abs(num) : num;
}

/**
 * Business rule for Change Batch Accuracy Rate:
 * - Same batch -> 'same' (not error)
 * - Same core batch prefix (excluding trailing single grade letter A-Z), e.g. 5264231HGA -> 5264231HGC -> 'change_grade' (not error)
 * - Core batch prefix changed, e.g. 5264231HGA -> 5264232HGA -> 'change_batch' (error!)
 */
export function classifyBatchChange(
  fromBatchRaw: string,
  toBatchRaw: string
): BatchClassification {
  const fromBatch = fromBatchRaw.trim().toUpperCase();
  const toBatch = toBatchRaw.trim().toUpperCase();

  if (!fromBatch || !toBatch || fromBatch === toBatch) {
    return { fromBatch, toBatch, changeType: 'same', isChangeBatch: false };
  }

  const fromBase = fromBatch.length > 1 ? fromBatch.slice(0, -1) : fromBatch;
  const toBase = toBatch.length > 1 ? toBatch.slice(0, -1) : toBatch;
  const fromGrade = fromBatch.slice(-1);
  const toGrade = toBatch.slice(-1);

  if (fromBase === toBase && /^[A-Z]$/.test(fromGrade) && /^[A-Z]$/.test(toGrade)) {
    return { fromBatch, toBatch, changeType: 'change_grade', isChangeBatch: false };
  }

  return { fromBatch, toBatch, changeType: 'change_batch', isChangeBatch: true };
}

interface RawMb51Line {
  rowNum: number;
  year: number;
  month: number;
  postDate: string;
  matDoc: string;
  material: string;
  sloc: string;
  unlPoint: string;
  batch: string;
  qtyPcs: number;
  qtyKg: number;
  reasonText: string;
  userName: string;
  enteredAt: string;
  isNeg: boolean;
}

function findHeaderRow(ws: XLSX.WorkSheet): {
  headerRow: number;
  maxR: number;
  maxC: number;
  mode: 'paired' | 'mb51';
  cols: Record<string, number>;
  qtyPcsCol: number;
  qtyKgCol: number;
} | null {
  const ref = ws['!ref'];
  if (!ref) return null;
  const range = XLSX.utils.decode_range(ref);
  const scanR = Math.min(range.e.r, 25);

  for (let r = 0; r <= scanR; r++) {
    const headerNorms: string[] = [];
    for (let c = 0; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
      headerNorms.push(normHeader(cell?.w ?? cell?.v));
    }

    const fromCol = headerNorms.findIndex((h) =>
      ['frombatch', 'batchasal', 'batchlama', 'oldbatch', 'asalbatch'].includes(h)
    );
    const toCol = headerNorms.findIndex((h) =>
      ['tobatch', 'batchtujuan', 'batchbaru', 'newbatch', 'tujuanbatch'].includes(h)
    );
    const batchCol = headerNorms.findIndex((h) => h === 'batch' || h === 'charg');

    const qtyCols: number[] = [];
    headerNorms.forEach((h, idx) => {
      if (
        h === 'quantity' ||
        h === 'qty' ||
        h === 'qtypcs' ||
        h === 'qtykg' ||
        h === 'qtypc' ||
        h === 'jumlah'
      ) {
        qtyCols.push(idx);
      }
    });

    const isPaired = fromCol >= 0 && toCol >= 0;
    const isMb51 = batchCol >= 0 && qtyCols.length > 0;
    if (!isPaired && !isMb51) continue;

    let qtyPcsCol = -1;
    let qtyKgCol = -1;
    for (const qc of qtyCols) {
      const h = headerNorms[qc];
      const nextH = headerNorms[qc + 1] ?? '';
      if (h.includes('kg') || nextH === 'bun' || nextH === 'baseunit') {
        if (qtyKgCol < 0) qtyKgCol = qc;
      } else if (
        h.includes('pcs') ||
        h.includes('pc') ||
        nextH === 'eun' ||
        nextH === 'unitofentry' ||
        nextH === 'uom'
      ) {
        if (qtyPcsCol < 0) qtyPcsCol = qc;
      }
    }
    if (qtyPcsCol < 0 && qtyCols.length >= 1) {
      qtyPcsCol = qtyCols.find((c) => c !== qtyKgCol) ?? -1;
    }
    if (qtyKgCol < 0 && qtyCols.length >= 2) {
      qtyKgCol = qtyCols.find((c) => c !== qtyPcsCol) ?? -1;
    }

    const findCol = (aliases: string[]) => headerNorms.findIndex((h) => aliases.includes(h));

    return {
      headerRow: r,
      maxR: range.e.r,
      maxC: range.e.c,
      mode: isPaired ? 'paired' : 'mb51',
      cols: {
        postDate: findCol(['postingdate', 'postdate', 'tanggal', 'tgl', 'docdate']),
        enteredOn: findCol(['enteredon', 'entrydate']),
        matDoc: findCol(['matdoc', 'materialdoc', 'materialdocument', 'nodok', 'documentno']),
        material: findCol(['material', 'materialcode', 'kodebarang', 'matnr']),
        mvt: findCol(['mvt', 'movementtype', 'bwart']),
        sloc: findCol(['sloc', 'storagelocation', 'lgort']),
        batch: batchCol,
        fromBatch: fromCol,
        toBatch: toCol,
        unlPoint: findCol(['unlpoint', 'unloadingpoint', 'ablad']),
        text: findCol(['text', 'itemtext', 'sgtxt', 'keterangan', 'remark']),
        userName: findCol(['username', 'user', 'usnam']),
        enteredAt: findCol(['enteredat', 'timeofentry', 'cputm', 'jam']),
      },
      qtyPcsCol,
      qtyKgCol,
    };
  }

  return null;
}

function pairMb51Group(
  lines: RawMb51Line[],
  warnings: string[]
): ChangeBatchParsedRow[] {
  const negs = lines.filter((l) => l.isNeg);
  const poss = lines.filter((l) => !l.isNeg);
  const usedPos = new Set<number>();
  const paired: ChangeBatchParsedRow[] = [];

  const matchPass = (
    neg: RawMb51Line,
    predicate: (pos: RawMb51Line) => boolean
  ): RawMb51Line | null => {
    for (let i = 0; i < poss.length; i++) {
      if (usedPos.has(i)) continue;
      if (predicate(poss[i])) {
        usedPos.add(i);
        return poss[i];
      }
    }
    return null;
  };

  for (const neg of negs) {
    const qtyMatchPcs = (pos: RawMb51Line) =>
      Math.abs(Math.abs(neg.qtyPcs) - Math.abs(pos.qtyPcs)) < 1e-4;
    const qtyMatchKg = (pos: RawMb51Line) =>
      neg.qtyKg === 0 || pos.qtyKg === 0 || Math.abs(Math.abs(neg.qtyKg) - Math.abs(pos.qtyKg)) < 0.05;
    const unlMatch = (pos: RawMb51Line) =>
      Boolean(neg.unlPoint && pos.unlPoint && neg.unlPoint === pos.unlPoint);
    const matMatch = (pos: RawMb51Line) =>
      !neg.material || !pos.material || neg.material === pos.material;

    const pos =
      matchPass(neg, (p) => matMatch(p) && unlMatch(p) && qtyMatchPcs(p) && qtyMatchKg(p)) ??
      matchPass(neg, (p) => matMatch(p) && unlMatch(p) && qtyMatchPcs(p)) ??
      matchPass(neg, (p) => matMatch(p) && qtyMatchPcs(p)) ??
      matchPass(neg, (p) => matMatch(p) && unlMatch(p)) ??
      matchPass(neg, (p) => matMatch(p)) ??
      matchPass(neg, () => true);

    if (!pos) {
      warnings.push(
        `Baris ${neg.rowNum} (Mat.Doc ${neg.matDoc || '-'}, Batch ${neg.batch}): tidak ditemukan pasangan (+) dalam dokumen.`
      );
      continue;
    }

    const sloc = (neg.sloc || pos.sloc).toUpperCase();
    const cls = classifyBatchChange(neg.batch, pos.batch);
    paired.push({
      year: neg.year,
      month: neg.month,
      postDate: neg.postDate,
      matDoc: neg.matDoc || pos.matDoc,
      material: neg.material || pos.material,
      sloc,
      gudangId: gudangFromSloc(sloc),
      unlPoint: neg.unlPoint || pos.unlPoint,
      fromBatch: cls.fromBatch,
      toBatch: cls.toBatch,
      qtyPcs: roundTo(Math.abs(neg.qtyPcs || pos.qtyPcs), 3),
      qtyKg: roundTo(Math.abs(neg.qtyKg || pos.qtyKg), 3),
      changeType: cls.changeType,
      isChangeBatch: cls.isChangeBatch,
      reasonText: neg.reasonText || pos.reasonText,
      userName: neg.userName || pos.userName,
      enteredAt: neg.enteredAt || pos.enteredAt,
    });
  }

  poss.forEach((p, idx) => {
    if (!usedPos.has(idx)) {
      warnings.push(
        `Baris ${p.rowNum} (Mat.Doc ${p.matDoc || '-'}, Batch ${p.batch}): baris (+) tanpa pasangan (-) diabaikan.`
      );
    }
  });

  return paired;
}

export function parseChangeBatchWorkbook(buffer: Buffer | Uint8Array): ChangeBatchParseResult {
  const isNodeBuffer = typeof Buffer !== 'undefined' && Buffer.isBuffer(buffer);
  const wb = XLSX.read(buffer, { type: isNodeBuffer ? 'buffer' : 'array', cellDates: false });
  const rows: ChangeBatchParsedRow[] = [];
  const warnings: string[] = [];
  let ignoredOtherMvtRows = 0;

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const hdr = findHeaderRow(ws);
    if (!hdr) continue;

    const getCell = (r: number, c: number): XLSX.CellObject | undefined =>
      c >= 0 ? (ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined) : undefined;

    // Detect comma-decimal convention from quantity cells in sheet
    let sheetUsesCommaDecimal = false;
    for (let r = hdr.headerRow + 1; r <= Math.min(hdr.maxR, hdr.headerRow + 80); r++) {
      for (const qc of [hdr.qtyPcsCol, hdr.qtyKgCol]) {
        const txt = readTextCell(getCell(r, qc));
        if (txt.includes(',')) {
          sheetUsesCommaDecimal = true;
          break;
        }
      }
      if (sheetUsesCommaDecimal) break;
    }

    if (hdr.mode === 'paired') {
      let lastPostDate: { year: number; month: number; postDate: string } | null = null;
      for (let r = hdr.headerRow + 1; r <= hdr.maxR; r++) {
        const fromRaw = readTextCell(getCell(r, hdr.cols.fromBatch));
        const toRaw = readTextCell(getCell(r, hdr.cols.toBatch));
        if (!fromRaw && !toRaw) continue;

        const parsedDate =
          parseSetlPostDate(getCell(r, hdr.cols.postDate)) ??
          parseSetlPostDate(getCell(r, hdr.cols.enteredOn));
        if (parsedDate) lastPostDate = parsedDate;
        const effectiveDate = parsedDate ?? lastPostDate;
        if (!effectiveDate) {
          warnings.push(`Sheet "${sheetName}" baris ${r + 1}: Posting Date tidak valid.`);
          continue;
        }

        const mvt = extractMvtCode(getCell(r, hdr.cols.mvt));
        if (hdr.cols.mvt >= 0 && mvt && mvt !== '309') {
          ignoredOtherMvtRows++;
          continue;
        }

        const sloc = readTextCell(getCell(r, hdr.cols.sloc)).toUpperCase();
        const cls = classifyBatchChange(fromRaw, toRaw);
        const qtyPcs = Math.abs(
          parseSapNumber(readTextCell(getCell(r, hdr.qtyPcsCol)), {
            integerHint: true,
            commaDecimal: sheetUsesCommaDecimal,
          }) ?? 0
        );
        const qtyKg = Math.abs(
          parseSapNumber(readTextCell(getCell(r, hdr.qtyKgCol)), {
            commaDecimal: sheetUsesCommaDecimal,
          }) ?? 0
        );

        rows.push({
          year: effectiveDate.year,
          month: effectiveDate.month,
          postDate: effectiveDate.postDate,
          matDoc: readIdCell(getCell(r, hdr.cols.matDoc)),
          material: readTextCell(getCell(r, hdr.cols.material)),
          sloc,
          gudangId: gudangFromSloc(sloc),
          unlPoint: readIdCell(getCell(r, hdr.cols.unlPoint)),
          fromBatch: cls.fromBatch,
          toBatch: cls.toBatch,
          qtyPcs: roundTo(qtyPcs, 3),
          qtyKg: roundTo(qtyKg, 3),
          changeType: cls.changeType,
          isChangeBatch: cls.isChangeBatch,
          reasonText: readTextCell(getCell(r, hdr.cols.text)),
          userName: readTextCell(getCell(r, hdr.cols.userName)),
          enteredAt: readTimeCell(getCell(r, hdr.cols.enteredAt)),
        });
      }
      continue;
    }

    // Mode B: SAP MB51 Raw Export with carry-down & non-adjacent document pairing
    const groups = new Map<string, RawMb51Line[]>();
    let lastPostDate: { year: number; month: number; postDate: string } | null = null;
    let lastMvt = '';

    for (let r = hdr.headerRow + 1; r <= hdr.maxR; r++) {
      const matDoc = readIdCell(getCell(r, hdr.cols.matDoc));
      const material = readTextCell(getCell(r, hdr.cols.material));
      const batch = readTextCell(getCell(r, hdr.cols.batch));
      const rawDate =
        parseSetlPostDate(getCell(r, hdr.cols.postDate)) ??
        parseSetlPostDate(getCell(r, hdr.cols.enteredOn));
      if (rawDate) lastPostDate = rawDate;

      const rawMvt = extractMvtCode(getCell(r, hdr.cols.mvt));

      // SAP ALV subtotal/total lines have no Mat.Doc & no Batch -> reset MvT carry-down (keep Posting Date) and skip
      if ((!matDoc && !batch) || (!batch && !material)) {
        lastMvt = '';
        continue;
      }

      if (rawMvt) {
        lastMvt = rawMvt;
      }

      const effectiveMvt = rawMvt || lastMvt;
      if (hdr.cols.mvt >= 0 && effectiveMvt !== '309') {
        ignoredOtherMvtRows++;
        continue;
      }

      if (!batch) continue;
      if (!lastPostDate) {
        warnings.push(`Sheet "${sheetName}" baris ${r + 1}: Posting Date tidak ditemukan.`);
        continue;
      }

      const pcsCell = getCell(r, hdr.qtyPcsCol);
      const kgCell = getCell(r, hdr.qtyKgCol);
      const qtyPcs = parseSapNumber(
        typeof pcsCell?.v === 'number' ? pcsCell.v : readTextCell(pcsCell),
        { integerHint: true, commaDecimal: sheetUsesCommaDecimal }
      );
      const qtyKg = parseSapNumber(
        typeof kgCell?.v === 'number' ? kgCell.v : readTextCell(kgCell),
        { commaDecimal: sheetUsesCommaDecimal }
      );

      if ((qtyPcs === null || qtyPcs === 0) && (qtyKg === null || qtyKg === 0)) {
        continue;
      }

      const isNeg = (qtyPcs !== null && qtyPcs < 0) || (qtyKg !== null && qtyKg < 0);
      const sloc = readTextCell(getCell(r, hdr.cols.sloc)).toUpperCase();
      const userName = readTextCell(getCell(r, hdr.cols.userName));
      const enteredAt = readTimeCell(getCell(r, hdr.cols.enteredAt));

      const line: RawMb51Line = {
        rowNum: r + 1,
        year: lastPostDate.year,
        month: lastPostDate.month,
        postDate: lastPostDate.postDate,
        matDoc,
        material,
        sloc,
        unlPoint: readIdCell(getCell(r, hdr.cols.unlPoint)),
        batch,
        qtyPcs: qtyPcs ?? 0,
        qtyKg: qtyKg ?? 0,
        reasonText: readTextCell(getCell(r, hdr.cols.text)),
        userName,
        enteredAt,
        isNeg,
      };

      const groupKey = matDoc
        ? `doc:${matDoc}`
        : `fb:${line.postDate}|${line.material}|${line.sloc}|${line.userName}|${line.enteredAt}`;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey)!.push(line);
    }

    for (const lines of groups.values()) {
      rows.push(...pairMb51Group(lines, warnings));
    }
  }

  const summary = summarizeChangeBatchRows(rows);
  return {
    rows,
    ...summary,
    ignoredOtherMvtRows,
    warnings: warnings.slice(0, 25),
  };
}

export function summarizeChangeBatchRows(
  rows: ChangeBatchParsedRow[]
): Omit<ChangeBatchParseResult, 'rows' | 'ignoredOtherMvtRows' | 'warnings'> {
  const dateSet = new Set<string>();
  const monthBuckets = new Map<
    string,
    {
      year: number;
      month: number;
      rows: ChangeBatchParsedRow[];
      dates: Set<string>;
      gudangs: Map<number | null, { total: number; cb: number; cg: number }>;
    }
  >();

  let changeBatchCount = 0;
  let changeGradeCount = 0;
  let sameCount = 0;

  for (const row of rows) {
    dateSet.add(row.postDate);
    if (row.isChangeBatch) changeBatchCount++;
    else if (row.changeType === 'change_grade') changeGradeCount++;
    else sameCount++;

    const mk = `${row.year}-${row.month}`;
    if (!monthBuckets.has(mk)) {
      monthBuckets.set(mk, {
        year: row.year,
        month: row.month,
        rows: [],
        dates: new Set(),
        gudangs: new Map(),
      });
    }
    const mb = monthBuckets.get(mk)!;
    mb.rows.push(row);
    mb.dates.add(row.postDate);

    if (!mb.gudangs.has(row.gudangId)) {
      mb.gudangs.set(row.gudangId, { total: 0, cb: 0, cg: 0 });
    }
    const gb = mb.gudangs.get(row.gudangId)!;
    gb.total++;
    if (row.isChangeBatch) gb.cb++;
    else if (row.changeType === 'change_grade') gb.cg++;
  }

  const months: ChangeBatchMonthPreview[] = Array.from(monthBuckets.values())
    .sort((a, b) => (a.year !== b.year ? a.year - b.year : a.month - b.month))
    .map((mb) => {
      const totalCount = mb.rows.length;
      const cbCount = mb.rows.filter((r) => r.isChangeBatch).length;
      const cgCount = mb.rows.filter((r) => r.changeType === 'change_grade').length;
      const sCount = totalCount - cbCount - cgCount;
      const rawAch = totalCount > 0 ? roundTo((cbCount / totalCount) * 100, 2) : 0;
      const achPct = cbCount > 0 && rawAch === 0 ? 0.01 : rawAch;

      const gudangBreakdown = Array.from(mb.gudangs.entries())
        .map(([gid, g]) => {
          const gInfo = gid ? GUDANG_LIST.find((x) => x.gudangId === gid) : null;
          const gRaw = g.total > 0 ? roundTo((g.cb / g.total) * 100, 2) : 0;
          return {
            gudangId: gid,
            gudangName: gInfo?.name ?? 'SLoc Lainnya',
            totalCount: g.total,
            changeBatchCount: g.cb,
            changeGradeCount: g.cg,
            achPct: g.cb > 0 && gRaw === 0 ? 0.01 : gRaw,
          };
        })
        .sort((a, b) => (a.gudangId ?? 999) - (b.gudangId ?? 999));

      return {
        year: mb.year,
        month: mb.month,
        label: `${KPI_MONTHS_SHORT[mb.month - 1]} ${mb.year}`,
        totalCount,
        changeBatchCount: cbCount,
        changeGradeCount: cgCount,
        sameCount: sCount,
        achPct,
        datesCovered: Array.from(mb.dates).sort(),
        gudangBreakdown,
      };
    });

  return {
    totalPairs: rows.length,
    changeBatchCount,
    changeGradeCount,
    sameCount,
    datesCovered: Array.from(dateSet).sort(),
    months,
    sampleErrors: rows.filter((r) => r.isChangeBatch).slice(0, 5),
  };
}

export function getDefaultChangeBatchRule(indicators?: KpiIndicatorRule[]): KpiIndicatorRule {
  const list = indicators?.length ? indicators : DEFAULT_KPI_INDICATORS;
  return (
    list.find((i) => i.code === 'change_batch') ??
    DEFAULT_KPI_INDICATORS.find((i) => i.code === 'change_batch')!
  );
}

export function computeChangeBatchMonthlyMetrics(params: {
  monthlyTotals: ChangeBatchMonthlyInput[];
  indicatorRule?: KpiIndicatorRule;
}): {
  months: ChangeBatchMonthlyComputed[];
  summary: ChangeBatchYearSummary;
} {
  const rule = getDefaultChangeBatchRule(
    params.indicatorRule ? [params.indicatorRule] : undefined
  );
  const byMonth = new Map<number, ChangeBatchMonthlyInput>();
  for (const item of params.monthlyTotals) {
    byMonth.set(item.month, item);
  }

  const months: ChangeBatchMonthlyComputed[] = [];
  let totalTransactions = 0;
  let totalChangeBatch = 0;
  let totalChangeGrade = 0;
  let sumAch = 0;
  let monthsWithData = 0;

  for (let m = 1; m <= 12; m++) {
    const curr = byMonth.get(m);
    const hasData = Boolean(curr?.hasData && curr.totalCount > 0);
    const totalCount = curr?.totalCount ?? 0;
    const changeBatchCount = curr?.changeBatchCount ?? 0;
    const changeGradeCount = curr?.changeGradeCount ?? 0;

    let achievementPct: number | null = null;
    let tier: KpiTierName | null = null;
    let tierScore: KpiTierScore | null = null;
    let points: number | null = null;

    if (hasData) {
      monthsWithData++;
      totalTransactions += totalCount;
      totalChangeBatch += changeBatchCount;
      totalChangeGrade += changeGradeCount;

      const rawPct = totalCount > 0 ? roundTo((changeBatchCount / totalCount) * 100, 2) : 0;
      const effectivePct = changeBatchCount > 0 && rawPct === 0 ? 0.01 : rawPct;

      const evaluated = evaluateKpiEntry(
        {
          indicatorCode: rule.code,
          month: m,
          numerator: changeBatchCount,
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
      changeBatchCount,
      changeGradeCount,
      achievementPct,
      tier,
      tierScore,
      points,
    });
  }

  const overallRaw =
    totalTransactions > 0 ? roundTo((totalChangeBatch / totalTransactions) * 100, 2) : null;
  const avgAchPct = monthsWithData > 0 ? roundTo(sumAch / monthsWithData, 2) : null;

  return {
    months,
    summary: {
      totalTransactions,
      totalChangeBatch,
      totalChangeGrade,
      overallErrorRatePct:
        overallRaw !== null && totalChangeBatch > 0 && overallRaw === 0 ? 0.01 : overallRaw,
      avgAchPct,
      avgPoints: computePointsFromAchievement(avgAchPct, rule),
      monthsWithData,
    },
  };
}

export function buildChangeBatchTemplateWorkbookBuffer(): Buffer {
  const aoa: (string | number)[][] = [
    [
      'Posting Date',
      'Entered on',
      'Mat. Doc.',
      'Material',
      'MvT',
      'SLoc',
      'Batch',
      'Quantity',
      'EUn',
      'Unl. Point',
      'Quantity',
      'BUn',
      'Text',
      'User name',
      'Entered at',
    ],
    // Contoh 1: Change Grade (5264231HGA -> 5264231HGC) = Bukan error
    [
      '09.12.2026',
      '09.12.2026',
      '4912819780',
      'XCB10BOK0340+01975',
      '309',
      '5M08',
      '5264231HGA',
      '45-',
      'PC',
      '3001573566',
      '33,66-',
      'KG',
      '239/NCR.SKF/XI/2026 DENT BARET (Change Grade OK)',
      'GUDANG13A',
      '16:22:59',
    ],
    [
      '',
      '09.12.2026',
      '4912819780',
      'XCB10BOK0340+01975',
      '',
      '5M08',
      '5264231HGC',
      '45',
      'PC',
      '3001573566',
      '33,66',
      'KG',
      '239/NCR.SKF/XI/2026 DENT BARET (Change Grade OK)',
      'GUDANG13A',
      '16:22:59',
    ],
    // Contoh 2: Full Change Batch (5264231HGA -> 5264232HGA) = Error KPI
    [
      '',
      '09.12.2026',
      '4912819999',
      'XCB10BOK0340+01975',
      '',
      '5M08',
      '5264231HGA',
      '10-',
      'PC',
      '3001573999',
      '7,48-',
      'KG',
      'CONTOH FULL CHANGE BATCH (MASUK ERROR KPI)',
      'GUDANG13A',
      '16:30:00',
    ],
    [
      '',
      '09.12.2026',
      '4912819999',
      'XCB10BOK0340+01975',
      '',
      '5M08',
      '5264232HGA',
      '10',
      'PC',
      '3001573999',
      '7,48',
      'KG',
      'CONTOH FULL CHANGE BATCH (MASUK ERROR KPI)',
      'GUDANG13A',
      '16:30:00',
    ],
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 13 },
    { wch: 13 },
    { wch: 13 },
    { wch: 22 },
    { wch: 6 },
    { wch: 7 },
    { wch: 14 },
    { wch: 10 },
    { wch: 5 },
    { wch: 13 },
    { wch: 10 },
    { wch: 5 },
    { wch: 46 },
    { wch: 12 },
    { wch: 10 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'MB51_309');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
