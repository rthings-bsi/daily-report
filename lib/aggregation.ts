import {
  ProcessedMovement,
  ProcessedStock,
  StockCardItem,
  MovementStats,
  getOperationalDateStr,
  getShiftFromTime,
} from "./excel-parser";
import {
  classifyBatch,
  filterByGudang,
  filterByGudangList,
  getGudangPrefix,
  getUserGudang,
  removeInternalTfSloc,
} from "./gudang";
import { getMovementInfo, MovementGroup } from "./sap-mapping";
import { isRepairPackingWorkCenter } from "./repair-packing";

/**
 * Row shape for the MovementSummary table.
 * Includes operational dimensions (shift, storageLocation, userGudang, Fast/Slow)
 * so all dashboards, filters, charts, and trend queries run without rawMovements JSON.
 */
export interface MovementSummaryRow {
  dateStr: string;
  shift: number | null;
  moveType: string;
  description: string;
  workCenter: string | null;
  storageLocation: string | null;
  userGudang: number | null;
  group: string;
  color: string;
  totalQuantity: number;
  totalUnitQuantity: number;
  totalCount: number;
  fastCount: number;
  slowCount: number;
  fastWeight: number;
  slowWeight: number;
}

/** Normalize MovementSummaryRow before persisting to Prisma */
export function toDbMovementSummary(row: MovementSummaryRow) {
  return {
    dateStr: row.dateStr,
    shift: row.shift ?? null,
    moveType: row.moveType,
    description: row.description,
    workCenter: row.workCenter || null,
    storageLocation: row.storageLocation || null,
    userGudang: row.userGudang ?? null,
    group: row.group,
    color: row.color,
    totalQuantity: row.totalQuantity,
    totalUnitQuantity: row.totalUnitQuantity,
    totalCount: row.totalCount,
    fastCount: row.fastCount ?? 0,
    slowCount: row.slowCount ?? 0,
    fastWeight: row.fastWeight ?? 0,
    slowWeight: row.slowWeight ?? 0,
  };
}

/**
 * Row shape for the StockSummary table.
 * Sums ProcessedStock by (sloc, status) for lightweight persistence & display.
 */
export interface StockSummaryRow {
  sloc: string;
  status: string;
  totalUnitQty: number;
  totalWeight: number;
  itemCount: number;
}

/**
 * Compact pre-summed movement item stored inside `ReportSession.rawMovements` (v2)
 * ONLY for material/batch drill-down screens (/inbound-destination, /outbound-destination,
 * /repair-packing Excel export). Omits redundant timestamps, descriptions, and colors.
 */
export interface CompactDetailItem {
  d: string;          // operational dateStr
  s?: number;         // shift (only preserved for Repair & Packing rows)
  t: string;          // moveType
  g: string;          // group ('Masuk' | 'Keluar' | 'Transfer')
  l?: string;         // storageLocation (normalized upper)
  ug?: number;        // userGudang (1..14)
  w?: string;         // workCenter
  cu?: string;        // resolved customer for Mvt 601 (from stockCards before trimming)
  un?: string;        // userName (only preserved for 311/321 & Repair/Packing operator export)
  m?: string;         // material
  b?: string;         // batch
  q: number;          // SUM quantity (kg, rounded to 3 decimals)
  u: number;          // SUM unitQuantity (pcs)
  c: number;          // COUNT of summed rows
}

/**
 * Compact stock-card summary by (slocPrefix, customer, pasm) for Analytics
 * Top-5 Customers and PASM Fast/Slow ratio without storing thousands of stockCard rows.
 */
export interface CustomerStockSummary {
  sp: string;   // SLOC 2-char prefix (e.g. '5M')
  cu: string;   // Customer name
  p: string;    // PASM ('FAST' | 'SLOW' | '')
  eom: number;  // SUM of ttlStokEom (KG)
  n: number;    // Item count
}

export interface StockCardsV2Payload {
  _v: 2;
  nc: StockCardItem[];
  cs: CustomerStockSummary[];
}

export interface RawMovementsV2Payload {
  _v: 2;
  d: CompactDetailItem[];
}

/**
 * Hydrated raw movement row shape expected by detail consumers and legacy handlers.
 */
export interface RawMovementRow {
  dateStr: string;
  moveType: string;
  description: string;
  material: string | null;
  workCenter: string | null;
  batch: string | null;
  storageLocation: string | null;
  quantity: number;
  unitQuantity: number;
  group: string;
  color: string;
  userName: string | null;
  entryTime?: string | null;
  entryDate?: string | null;
  shift?: number | null;
  userGudang?: number | null;
  customer?: string;
  count?: number;
}

export interface V2MovementStats extends MovementStats {
  _v?: 2;
  rawRowCount?: number;
  summaryRowCount?: number;
  detailRowCount?: number;
}

export interface PreSummarizedUploadPayload {
  preSummarized: true;
  movementSummaries: MovementSummaryRow[];
  stockSummaries: StockSummaryRow[];
  detailMovements: CompactDetailItem[];
  pipaNcCards: StockCardItem[];
  customerStockSummaries: CustomerStockSummary[];
  stats: V2MovementStats;
}

export interface AggregatedSession {
  movementSummaries: MovementSummaryRow[];
  stockSummaries: StockSummaryRow[];
  rawMovements: RawMovementRow[];
  detailMovements: CompactDetailItem[];
  pipaNcCards: StockCardItem[];
  customerStockSummaries: CustomerStockSummary[];
  rawStocks: ProcessedStock[];
  stats: V2MovementStats;
  rawMovementsJson: string | null;
  stockCardsJson: string | null;
}

const isPipaNCBatch = (batch?: string | null): boolean => {
  if (!batch) return false;
  const t = batch.trim().toUpperCase();
  return t.endsWith("C") || t.endsWith("E");
};

const roundKg = (n: number): number => Math.round(n * 1000) / 1000;

export function isV2Stats(statsRaw: string | V2MovementStats | null | undefined): boolean {
  if (!statsRaw) return false;
  try {
    const obj = typeof statsRaw === "string" ? JSON.parse(statsRaw) : statsRaw;
    return obj?._v === 2;
  } catch {
    return false;
  }
}

export function movementDedupKey(m: RawMovementRow): string {
  return [
    m.dateStr,
    m.moveType,
    m.material ?? "",
    m.batch ?? "",
    m.quantity,
    m.userName ?? "",
    m.workCenter ?? "",
    m.storageLocation ?? "",
    m.entryTime ?? "",
  ].join("|");
}

export function deduplicateMovements(rows: RawMovementRow[]): RawMovementRow[] {
  const seen = new Set<string>();
  const result: RawMovementRow[] = [];
  for (const r of rows) {
    const key = movementDedupKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(r);
  }
  return result;
}

export function deduplicateStocks(stocks: any[]): any[] {
  const seen = new Set<string>();
  const result: any[] = [];
  for (const s of stocks) {
    const key = [s.sloc ?? "", s.status ?? "", s.quantity ?? 0, s.tonnage ?? 0].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(s);
  }
  return result;
}

/** Serialize compact v2 detail rows (returns null when empty). */
export function serializeCompactMovements(items: CompactDetailItem[]): string | null {
  if (!items || items.length === 0) return null;
  const payload: RawMovementsV2Payload = { _v: 2, d: items };
  return JSON.stringify(payload);
}

/** Serialize slim v2 stockCards payload (only Pipa NC items + Customer summaries). */
export function serializeCompactStockCards(
  nc: StockCardItem[],
  cs: CustomerStockSummary[]
): string | null {
  if ((!nc || nc.length === 0) && (!cs || cs.length === 0)) return null;
  const payload: StockCardsV2Payload = { _v: 2, nc: nc || [], cs: cs || [] };
  return JSON.stringify(payload);
}

/**
 * Unpack either v2 compact detail payload (`{ _v: 2, d: [...] }`) or legacy
 * `RawMovementRow[]` JSON string into unified `RawMovementRow[]`.
 */
export function unpackCompactMovements(rawJson: string | null | undefined): RawMovementRow[] {
  if (!rawJson) return [];
  let parsed: unknown;
  try {
    parsed = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  } catch {
    return [];
  }

  if (Array.isArray(parsed)) {
    return parsed as RawMovementRow[];
  }

  if (parsed && typeof parsed === "object" && (parsed as RawMovementsV2Payload)._v === 2) {
    const items = (parsed as RawMovementsV2Payload).d || [];
    return items.map((item) => {
      const info = getMovementInfo(item.t);
      const is311 = item.t === "311";
      const description = is311
        ? item.q < 0
          ? "TF Sloc Out"
          : "TF Sloc In"
        : info.description;
      const synthesizedUser = item.un || (item.ug ? `GUDANG${item.ug}` : null);
      return {
        dateStr: item.d,
        moveType: item.t,
        description,
        material: item.m ?? null,
        workCenter: item.w ?? null,
        batch: item.b ?? null,
        storageLocation: item.l ?? null,
        quantity: item.q,
        unitQuantity: item.u,
        group: item.g,
        color: info.color,
        userName: synthesizedUser,
        shift: item.s ?? null,
        userGudang: item.ug ?? null,
        customer: item.cu,
        count: item.c ?? 1,
      };
    });
  }

  return [];
}

/**
 * Derive Pipa NC items and Customer Stock Summaries from either v2 slim payload
 * or legacy full `StockCardItem[]`.
 */
export function summarizeStockCardsForAnalytics(stockCards: StockCardItem[]): {
  pipaNcCards: StockCardItem[];
  customerStockSummaries: CustomerStockSummary[];
} {
  const ncMap = new Map<string, StockCardItem>();
  const csMap = new Map<string, CustomerStockSummary>();

  for (const sc of stockCards) {
    // 1) Pipa NC filter + dedup-sum by material/batch/sloc/remark/SO
    if (isPipaNCBatch(sc.batch) && (sc.ttlStokBom || 0) > 0) {
      const sloc = (sc.sloc || "").trim();
      const ncKey = [
        sloc,
        sc.materialNumber || "",
        sc.batch || "",
        sc.custRemark || "",
        sc.nomorSo || "",
        sc.itemSo || "",
      ].join("|");
      const exNc = ncMap.get(ncKey);
      if (exNc) {
        exNc.ttlStokBom = (exNc.ttlStokBom || 0) + (sc.ttlStokBom || 0);
        exNc.ttlStokEom = (exNc.ttlStokEom || 0) + (sc.ttlStokEom || 0);
      } else {
        ncMap.set(ncKey, { ...sc, sloc });
      }
    }

    // 2) Customer & PASM summary bucket for Analytics charts
    const sp = (sc.sloc || "").trim().toUpperCase().slice(0, 2);
    const cu = (sc.customer || "Unknown").trim() || "Unknown";
    const pasm = (sc.pasm || "").trim().toUpperCase();
    const csKey = `${sp}|${cu}|${pasm}`;
    const exCs = csMap.get(csKey);
    if (exCs) {
      exCs.eom += sc.ttlStokEom || 0;
      exCs.n += 1;
    } else {
      csMap.set(csKey, {
        sp,
        cu,
        p: pasm,
        eom: sc.ttlStokEom || 0,
        n: 1,
      });
    }
  }

  return {
    pipaNcCards: Array.from(ncMap.values()),
    customerStockSummaries: Array.from(csMap.values()),
  };
}

/**
 * Unpack either v2 slim `{ _v: 2, nc, cs }` or legacy `StockCardItem[]`.
 */
export function unpackStockCardsPayload(rawJson: string | null | undefined): {
  stockCards: StockCardItem[];
  customerStockSummaries: CustomerStockSummary[];
  isV2: boolean;
} {
  if (!rawJson) return { stockCards: [], customerStockSummaries: [], isV2: false };
  let parsed: unknown;
  try {
    parsed = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  } catch {
    return { stockCards: [], customerStockSummaries: [], isV2: false };
  }

  if (Array.isArray(parsed)) {
    const legacy = parsed as StockCardItem[];
    const { customerStockSummaries } = summarizeStockCardsForAnalytics(legacy);
    return { stockCards: legacy, customerStockSummaries, isV2: false };
  }

  if (parsed && typeof parsed === "object" && (parsed as StockCardsV2Payload)._v === 2) {
    const v2 = parsed as StockCardsV2Payload;
    return {
      stockCards: v2.nc || [],
      customerStockSummaries: v2.cs || [],
      isV2: true,
    };
  }

  return { stockCards: [], customerStockSummaries: [], isV2: false };
}

/** Convert DB `StockSummary` rows into `ProcessedStock[]` so Analytics/StockReport work without `rawStocks`. */
export function stockSummariesToProcessedStocks(
  rows: Array<{ sloc: string | null; status: string; totalUnitQty: number; totalWeight: number; itemCount: number }>
): ProcessedStock[] {
  return rows.map((r) => ({
    sloc: r.sloc || "",
    status: r.status,
    quantity: r.totalUnitQty,
    tonnage: r.totalWeight,
    itemCount: r.itemCount,
    isPenampungan: r.status === "Sloc Penampungan",
  }));
}

/** Convert enriched `MovementSummaryRow[]` into `ProcessedMovement[]` for client filters & charts. */
export function movementSummariesToProcessedMovements(
  rows: MovementSummaryRow[]
): ProcessedMovement[] {
  return rows.map((s, idx) => ({
    movementId: `ms-${idx}`,
    postingDate: s.dateStr as unknown as Date,
    dateStr: s.dateStr,
    moveType: s.moveType,
    description: s.description,
    group: s.group as MovementGroup,
    workCenter: s.workCenter || "",
    batch: "",
    quantity: s.totalQuantity,
    unitQuantity: s.totalUnitQuantity || 0,
    userName: s.userGudang ? `GUDANG${s.userGudang}` : "",
    storageLocation: s.storageLocation || "",
    color: s.color,
    movementStatus:
      s.fastCount > 0 && s.slowCount === 0
        ? "Fast"
        : s.slowCount > 0 && s.fastCount === 0
        ? "Slow"
        : "Unknown",
    shift: (s.shift as 1 | 2 | 3) || undefined,
    fastCount: s.fastCount,
    slowCount: s.slowCount,
    fastWeight: s.fastWeight,
    slowWeight: s.slowWeight,
    totalCount: s.totalCount,
    userGudang: s.userGudang,
  }));
}

export function computeStatsFromMovementSummaries(
  rows: MovementSummaryRow[],
  extra?: { rawRowCount?: number; detailRowCount?: number }
): V2MovementStats {
  let totalIncoming = 0;
  let totalOutgoing = 0;
  let incomingCount = 0;
  let outgoingCount = 0;
  let totalCount = 0;

  for (const r of rows) {
    const cnt = r.totalCount || 0;
    totalCount += cnt;
    if (r.group === "Masuk") {
      totalIncoming += r.totalQuantity;
      incomingCount += cnt;
    } else if (r.group === "Keluar") {
      totalOutgoing += Math.abs(r.totalQuantity);
      outgoingCount += cnt;
    }
  }

  return {
    _v: 2,
    totalIncoming,
    totalOutgoing,
    netMovement: totalIncoming - totalOutgoing,
    incomingCount,
    outgoingCount,
    totalCount,
    summaryRowCount: rows.length,
    ...(extra?.rawRowCount !== undefined ? { rawRowCount: extra.rawRowCount } : {}),
    ...(extra?.detailRowCount !== undefined ? { detailRowCount: extra.detailRowCount } : {}),
  };
}

interface AggregateArgs {
  movements: ProcessedMovement[];
  stocks: ProcessedStock[];
  stockCards?: StockCardItem[];
}

/**
 * Auto-summarize raw Excel movements, stocks, and stockCards BEFORE DB upload.
 * Both browser UI uploads and server-side imports run this exact pipeline:
 * 1. Cancel internal 311 SLOC transfers before grouping.
 * 2. Pre-sum movements by (dateStr, shift, moveType, description, workCenter, storageLocation, userGudang, group, color).
 * 3. Pre-sum compact detail items by material/batch (preserving exact 601 customer from stockCards).
 * 4. Pre-sum stocks by (sloc, status) -> rawStocks eliminated.
 * 5. Trim & autosum stockCards into ONLY Pipa NC items + Customer/PASM summaries.
 */
export function preparePreSummarizedUpload(args: AggregateArgs): PreSummarizedUploadPayload {
  const { movements = [], stocks = [], stockCards = [] } = args;
  const rawRowCount = movements.length;

  // Normalize operationalDate, shift, sloc, and userGudang on every incoming row
  const normalized = movements.map((m) => {
    const opDate = m.entryTime
      ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime)
      : m.dateStr;
    const mShift = m.shift ?? (m.entryTime ? getShiftFromTime(m.entryTime) : undefined) ?? null;
    const sloc = (m.storageLocation || "").trim().toUpperCase();
    const uGudang = m.userGudang ?? getUserGudang(m.userName);
    const wc = (m.workCenter || "").trim();
    const rowCount = m.totalCount ?? (m as unknown as RawMovementRow).count ?? 1;
    const status =
      m.movementStatus && m.movementStatus !== "Unknown"
        ? m.movementStatus
        : classifyBatch(m.batch || "");
    return {
      ...m,
      dateStr: opDate,
      shift: (mShift as 1 | 2 | 3) || undefined,
      storageLocation: sloc,
      workCenter: wc,
      userGudang: uGudang,
      totalCount: rowCount,
      movementStatus: status,
    };
  });

  // Cancel matched internal 311 transfers (+/- pairs in same gudang) BEFORE summing
  const cleanMovements = removeInternalTfSloc(normalized);

  // Build batch -> customer lookup BEFORE discarding non-NC stockCards
  const batchToCustomer = new Map<string, string>();
  for (const sc of stockCards) {
    if (sc.batch && sc.customer && !batchToCustomer.has(sc.batch)) {
      batchToCustomer.set(sc.batch, sc.customer.trim());
    }
  }

  // ── 1) MovementSummary (main dashboard, KPI, trend, WC, shift, fast/slow) ──
  const summaryMap = new Map<string, MovementSummaryRow>();
  // ── 2) Compact Detail Summary (Destination & Repair-Packing export) ──
  const detailMap = new Map<string, CompactDetailItem>();

  for (const m of cleanMovements) {
    const mShift = m.shift ?? null;
    const sloc = m.storageLocation || "";
    const uGudang = m.userGudang ?? null;
    const wc = m.workCenter || "";
    const rowCount = m.totalCount ?? 1;

    const sumKey = [
      m.dateStr,
      mShift ?? "",
      m.moveType,
      m.description,
      wc,
      sloc,
      uGudang ?? "",
      m.group,
      m.color,
    ].join("|");

    const hasPrecomputedFastSlow =
      m.fastWeight !== undefined || m.slowWeight !== undefined ||
      m.fastCount !== undefined || m.slowCount !== undefined;
    const fCnt = hasPrecomputedFastSlow ? (m.fastCount || 0) : m.movementStatus === "Fast" ? rowCount : 0;
    const sCnt = hasPrecomputedFastSlow ? (m.slowCount || 0) : m.movementStatus === "Slow" ? rowCount : 0;
    const fWt = hasPrecomputedFastSlow ? (m.fastWeight || 0) : m.movementStatus === "Fast" ? Math.abs(m.quantity) : 0;
    const sWt = hasPrecomputedFastSlow ? (m.slowWeight || 0) : m.movementStatus === "Slow" ? Math.abs(m.quantity) : 0;

    const exSum = summaryMap.get(sumKey);
    if (exSum) {
      exSum.totalQuantity += m.quantity;
      exSum.totalUnitQuantity += m.unitQuantity || 0;
      exSum.totalCount += rowCount;
      exSum.fastCount += fCnt;
      exSum.slowCount += sCnt;
      exSum.fastWeight += fWt;
      exSum.slowWeight += sWt;
    } else {
      summaryMap.set(sumKey, {
        dateStr: m.dateStr,
        shift: mShift,
        moveType: m.moveType,
        description: m.description,
        workCenter: wc || null,
        storageLocation: sloc || null,
        userGudang: uGudang,
        group: m.group,
        color: m.color,
        totalQuantity: m.quantity,
        totalUnitQuantity: m.unitQuantity || 0,
        totalCount: rowCount,
        fastCount: fCnt,
        slowCount: sCnt,
        fastWeight: fWt,
        slowWeight: sWt,
      });
    }

    // Detail summary key preserves shift & operator ONLY for Repair & Packing (or userName for 311/321 Inbound).
    const isRp = isRepairPackingWorkCenter(wc);
    const keepUser = isRp || m.moveType === "311" || m.moveType === "321";
    const un = keepUser ? (m.userName || "").trim() : "";
    const cu = m.moveType === "601" ? (m.customer || (m.batch ? batchToCustomer.get(m.batch) || "" : "")) : "";
    const detailShift = isRp ? (mShift ?? undefined) : undefined;
    const mat = (m.material || "").trim();
    const bat = (m.batch || "").trim();

    const detKey = [
      m.dateStr,
      detailShift ?? "",
      m.moveType,
      m.group,
      sloc,
      uGudang ?? "",
      wc,
      cu,
      un,
      mat,
      bat,
    ].join("|");

    const exDet = detailMap.get(detKey);
    if (exDet) {
      exDet.q = roundKg(exDet.q + m.quantity);
      exDet.u += m.unitQuantity || 0;
      exDet.c += rowCount;
    } else {
      const det: CompactDetailItem = {
        d: m.dateStr,
        t: m.moveType,
        g: m.group,
        q: roundKg(m.quantity),
        u: m.unitQuantity || 0,
        c: rowCount,
      };
      if (detailShift) det.s = detailShift;
      if (sloc) det.l = sloc;
      if (uGudang) det.ug = uGudang;
      if (wc) det.w = wc;
      if (cu) det.cu = cu;
      if (un) det.un = un;
      if (mat) det.m = mat;
      if (bat) det.b = bat;
      detailMap.set(detKey, det);
    }
  }

  const movementSummaries = Array.from(summaryMap.values()).map((r) => ({
    ...r,
    totalQuantity: roundKg(r.totalQuantity),
    fastWeight: roundKg(r.fastWeight),
    slowWeight: roundKg(r.slowWeight),
  }));
  const detailMovements = Array.from(detailMap.values());

  // ── 3) StockSummary — key = sloc|status ──
  const stockSummaryMap = new Map<string, StockSummaryRow>();
  for (const s of stocks) {
    const sloc = (s.sloc || "").trim().toUpperCase();
    const status = s.status || "Unknown";
    const key = `${sloc}|${status}`;
    const itemCnt = s.itemCount ?? 1;
    const ex = stockSummaryMap.get(key);
    if (ex) {
      ex.totalUnitQty += s.quantity || 0;
      ex.totalWeight += s.tonnage || 0;
      ex.itemCount += itemCnt;
    } else {
      stockSummaryMap.set(key, {
        sloc,
        status,
        totalUnitQty: s.quantity || 0,
        totalWeight: s.tonnage || 0,
        itemCount: itemCnt,
      });
    }
  }
  const stockSummaries = Array.from(stockSummaryMap.values()).map((r) => ({
    ...r,
    totalWeight: roundKg(r.totalWeight),
  }));

  // ── 4) Slim StockCards: ONLY Pipa NC items + Customer/PASM summary ──
  const { pipaNcCards, customerStockSummaries } = summarizeStockCardsForAnalytics(stockCards);

  const stats = computeStatsFromMovementSummaries(movementSummaries, {
    rawRowCount,
    detailRowCount: detailMovements.length,
  });

  return {
    preSummarized: true,
    movementSummaries,
    stockSummaries,
    detailMovements,
    pipaNcCards,
    customerStockSummaries,
    stats,
  };
}

/** Filter a pre-summarized upload payload strictly by authorized gudang(s). */
export function filterPreSummarizedByGudang(
  payload: Omit<PreSummarizedUploadPayload, "preSummarized">,
  allowedGudangIds: number[]
): Omit<PreSummarizedUploadPayload, "preSummarized"> {
  if (!allowedGudangIds || allowedGudangIds.length === 0) return payload;
  const prefixes = allowedGudangIds.map(getGudangPrefix).filter(Boolean);
  const slocAllowed = (sloc?: string | null, status?: string | null) => {
    const u = (sloc || "").toUpperCase();
    return prefixes.some((p) => u.startsWith(p)) || status === "Sloc Penampungan";
  };

  // Filter movementSummaries via canonical filterByGudang / filterByGudangList
  const msWrapped = payload.movementSummaries.map((ms, idx) => ({
    idx,
    moveType: ms.moveType,
    storageLocation: ms.storageLocation || "",
    quantity: ms.totalQuantity,
    userName: ms.userGudang ? `GUDANG${ms.userGudang}` : "",
  }));
  const filteredMsWrapped =
    allowedGudangIds.length === 1
      ? filterByGudang(msWrapped, allowedGudangIds[0])
      : filterByGudangList(msWrapped, allowedGudangIds);
  const movementSummaries = filteredMsWrapped.map((w) => payload.movementSummaries[w.idx]);

  // Filter detailMovements via the exact same canonical filter
  const detWrapped = payload.detailMovements.map((d, idx) => ({
    idx,
    moveType: d.t,
    storageLocation: d.l || "",
    quantity: d.q,
    userName: d.un || (d.ug ? `GUDANG${d.ug}` : ""),
  }));
  const filteredDetWrapped =
    allowedGudangIds.length === 1
      ? filterByGudang(detWrapped, allowedGudangIds[0])
      : filterByGudangList(detWrapped, allowedGudangIds);
  const detailMovements: CompactDetailItem[] = filteredDetWrapped.map((w) => payload.detailMovements[w.idx]);

  const stockSummaries = payload.stockSummaries.filter((ss) => slocAllowed(ss.sloc, ss.status));
  const pipaNcCards = payload.pipaNcCards.filter((sc) => slocAllowed(sc.sloc));
  const customerStockSummaries = payload.customerStockSummaries.filter((cs) =>
    prefixes.some((p) => cs.sp.startsWith(p))
  );

  const stats = computeStatsFromMovementSummaries(movementSummaries, {
    rawRowCount: payload.stats?.rawRowCount,
    detailRowCount: detailMovements.length,
  });

  return {
    movementSummaries,
    stockSummaries,
    detailMovements,
    pipaNcCards,
    customerStockSummaries,
    stats,
  };
}

/**
 * Legacy-compatible aggregator used by aggregate API re-aggregation & backfill scripts.
 * Produces compact v2 JSON representations alongside enriched summary rows.
 */
export function aggregateSessionData(args: AggregateArgs): AggregatedSession {
  const pre = preparePreSummarizedUpload(args);
  const rawMovementsJson = serializeCompactMovements(pre.detailMovements);
  const stockCardsJson = serializeCompactStockCards(pre.pipaNcCards, pre.customerStockSummaries);

  return {
    movementSummaries: pre.movementSummaries,
    stockSummaries: pre.stockSummaries,
    rawMovements: unpackCompactMovements(rawMovementsJson),
    detailMovements: pre.detailMovements,
    pipaNcCards: pre.pipaNcCards,
    customerStockSummaries: pre.customerStockSummaries,
    rawStocks: [],
    stats: pre.stats,
    rawMovementsJson,
    stockCardsJson,
  };
}

export interface SessionDateCandidate {
  reportSessionId: string;
  scopeKey: string;
  sessionDateStr: string;
  rows: { dateStr: string; totalQuantity: number }[];
}

export interface ScopeDateWinner {
  reportSessionId: string;
  isExactDate: boolean;
  absWeight: number;
}

/**
 * Memilih sesi pemenang untuk setiap kombinasi (scopeKey, txDate) agar baris susulan/backdated
 * berukuran kecil di sesi upload terbaru tidak menimpa & menghapus sesi penuh milik hari sebelumnya.
 *
 * Aturan (sessions diurutkan createdAt DESC — index lebih kecil = lebih baru):
 * 1. Jika ada sesi khusus tanggal tsb (`sessionDateStr === txDate`), sesi itu menang,
 *    kecuali ada sesi lebih baru dengan total tonase >= tonase sesi khusus (re-upload multi-hari lengkap).
 * 2. Jika tidak ada sesi khusus tanggal tsb, pilih sesi dengan total tonase terbesar (seri -> terbaru).
 */
export function selectBestSessionsByScopeDate(
  sessions: SessionDateCandidate[]
): Map<string, ScopeDateWinner> {
  type Entry = ScopeDateWinner & { sessionIndex: number };
  const buckets = new Map<string, Entry[]>();

  for (let idx = 0; idx < sessions.length; idx++) {
    const s = sessions[idx];
    const weightByDate = new Map<string, number>();
    for (const r of s.rows) {
      if (!r.dateStr) continue;
      weightByDate.set(
        r.dateStr,
        (weightByDate.get(r.dateStr) ?? 0) + Math.abs(r.totalQuantity || 0)
      );
    }

    for (const [txDate, absWeight] of weightByDate.entries()) {
      const key = `${s.scopeKey}_${txDate}`;
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push({
        reportSessionId: s.reportSessionId,
        sessionIndex: idx,
        isExactDate: s.sessionDateStr === txDate,
        absWeight,
      });
    }
  }

  const winners = new Map<string, ScopeDateWinner>();
  for (const [key, list] of buckets.entries()) {
    const exact = list.find((e) => e.isExactDate);
    if (exact) {
      let best = exact;
      for (const cand of list) {
        if (cand.sessionIndex < exact.sessionIndex && cand.absWeight >= best.absWeight) {
          best = cand;
        }
      }
      winners.set(key, {
        reportSessionId: best.reportSessionId,
        isExactDate: best.isExactDate,
        absWeight: best.absWeight,
      });
    } else {
      let best = list[0];
      for (let i = 1; i < list.length; i++) {
        if (list[i].absWeight > best.absWeight) {
          best = list[i];
        }
      }
      winners.set(key, {
        reportSessionId: best.reportSessionId,
        isExactDate: best.isExactDate,
        absWeight: best.absWeight,
      });
    }
  }

  return winners;
}
