import { prisma } from "./db";
import type { UserContext } from "./api-helpers";
import {
  computeStatsFromMovementSummaries,
  type CustomerStockSummary,
  isV2Stats,
  type MovementSummaryRow,
  preparePreSummarizedUpload,
  unpackCompactMovements,
  unpackStockCardsPayload,
} from "./aggregation";
import { type ProcessedMovement, type StockCardItem } from "./excel-parser";
import type { MovementGroup } from "./sap-mapping";
import {
  classifyBatch,
  DEFAULT_GUDANG_CAPACITIES,
  filterByGudang,
  filterByGudangList,
  getGudangPrefix,
  gudangFromSloc,
  reclassify311,
} from "./gudang";
import { isRepairPackingWorkCenter } from "./repair-packing";

const fmtTon = (kg: number): string =>
  (kg / 1000).toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 2 });

const fmtNum = (n: number): string => n.toLocaleString("id-ID");

const isPipaNCBatch = (batch?: string | null): boolean => {
  if (!batch) return false;
  const t = batch.trim().toUpperCase();
  return t.endsWith("C") || t.endsWith("E");
};

function buildSessionScopeWhere(ctx: UserContext): Record<string, unknown> {
  if (ctx.isAdmin || ctx.roleScope === "global") return {};
  const isMerger =
    ctx.roleScope === "merger" &&
    Array.isArray(ctx.mergerGudangIds) &&
    ctx.mergerGudangIds.length > 0;
  if (isMerger) {
    return {
      OR: [
        { gudangId: { in: ctx.mergerGudangIds } },
        { gudangId: null },
        ...ctx.mergerGudangIds!.map((id) => ({ gudangIds: { contains: String(id) } })),
      ],
    };
  }
  if (ctx.gudangId !== null && ctx.gudangId !== undefined) {
    return {
      OR: [
        { gudangId: ctx.gudangId },
        { gudangId: null },
        { gudangIds: { contains: String(ctx.gudangId) } },
      ],
    };
  }
  return { gudangId: null };
}

function getScopeLabel(ctx: UserContext): string {
  if (ctx.isAdmin || ctx.roleScope === "global") return "Semua Gudang (Admin / Global)";
  if (ctx.roleScope === "merger" && ctx.mergerGudangIds?.length) {
    return `Merger Gudang ${ctx.mergerGudangIds.join(", ")}`;
  }
  if (ctx.gudangId) return `Gudang ${ctx.gudangId}`;
  return "Akun Pengguna";
}

function getAllowedGudangIds(ctx: UserContext): number[] | null {
  if (ctx.isAdmin || ctx.roleScope === "global") return null;
  if (ctx.roleScope === "merger" && ctx.mergerGudangIds?.length) {
    return ctx.mergerGudangIds;
  }
  if (ctx.gudangId) return [ctx.gudangId];
  return [];
}

/**
 * Build an accurate, multi-tenant-scoped real-time briefing from the SPINDO
 * database (ReportSession, MovementSummary, StockSummary, Pipa NC, Customers,
 * Capacity, Repair & Packing, and Audit SLoc) for Eko AI.
 */
export async function buildWarehouseAiContext(ctx: UserContext): Promise<string> {
  const todayWib = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const where = buildSessionScopeWhere(ctx);
  const allowedGudangs = getAllowedGudangIds(ctx);
  const allowedPrefixes =
    allowedGudangs === null ? null : allowedGudangs.map(getGudangPrefix).filter(Boolean);

  // Pull recent report sessions (compact summaries + slim stockCards)
  const rawSessions = await prisma.reportSession.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 40,
    select: {
      reportSessionId: true,
      label: true,
      dateStr: true,
      gudangId: true,
      createdAt: true,
      stats: true,
      stockCards: true,
      movementSummaries: true,
      stockSummaries: true,
    },
  });

  // Deduplicate latest snapshot per (gudangId ?? 'global', session.dateStr)
  const seenGudangDate = new Set<string>();
  const sessions = rawSessions.filter((s) => {
    const key = `${s.gudangId ?? "global"}_${s.dateStr}`;
    if (seenGudangDate.has(key)) return false;
    seenGudangDate.add(key);
    return true;
  });

  // Hydrate legacy v1 sessions lazily if any exist in the recent window
  const legacyIds = sessions.filter((s) => !isV2Stats(s.stats)).map((s) => s.reportSessionId);
  const legacyMsMap = new Map<string, MovementSummaryRow[]>();
  if (legacyIds.length > 0) {
    const legacyRows = await prisma.reportSession.findMany({
      where: { reportSessionId: { in: legacyIds } },
      select: { reportSessionId: true, rawMovements: true },
    });
    for (const lr of legacyRows) {
      if (!lr.rawMovements) continue;
      const unpacked = unpackCompactMovements(lr.rawMovements);
      const hydrated: ProcessedMovement[] = unpacked.map((m, idx) => ({
        movementId: `ai-leg-${idx}`,
        postingDate: m.dateStr as unknown as Date,
        dateStr: m.dateStr,
        moveType: m.moveType,
        description: m.description,
        group: m.group as MovementGroup,
        workCenter: m.workCenter || "",
        batch: m.batch || "",
        quantity: m.quantity,
        unitQuantity: m.unitQuantity || 0,
        userName: m.userName || "",
        storageLocation: m.storageLocation || "",
        color: m.color,
        movementStatus: classifyBatch(m.batch || ""),
        material: m.material || undefined,
        entryTime: m.entryTime || undefined,
        entryDate: m.entryDate || undefined,
        shift: (m.shift as 1 | 2 | 3) || undefined,
      }));
      legacyMsMap.set(
        lr.reportSessionId,
        preparePreSummarizedUpload({ movements: hydrated, stocks: [] }).movementSummaries
      );
    }
  }

  // Track which dates have local gudang uploads so global sessions don't double count
  const localUploadsByDate = new Map<string, Set<number>>();
  for (const s of sessions) {
    if (s.gudangId !== null && s.gudangId !== undefined) {
      const mark = (dStr: string) => {
        if (!dStr) return;
        if (!localUploadsByDate.has(dStr)) localUploadsByDate.set(dStr, new Set<number>());
        localUploadsByDate.get(dStr)!.add(s.gudangId!);
      };
      mark(s.dateStr);
      for (const ms of s.movementSummaries) mark(ms.dateStr);
    }
  }

  // Gather deduplicated, gudang-scoped movement summaries
  const seenScopeTxDate = new Set<string>();
  const rawCollectedMs: MovementSummaryRow[] = [];
  for (const s of sessions) {
    const isGlobal = s.gudangId === null || s.gudangId === undefined;
    const scopeKey = String(s.gudangId ?? "global");
    const rows: MovementSummaryRow[] = isV2Stats(s.stats)
      ? s.movementSummaries.map((ms) => ({
          dateStr: ms.dateStr,
          shift: ms.shift ?? null,
          moveType: ms.moveType,
          description: ms.description,
          workCenter: ms.workCenter || null,
          storageLocation: ms.storageLocation || null,
          userGudang: ms.userGudang ?? null,
          group: ms.group,
          color: ms.color,
          totalQuantity: ms.totalQuantity,
          totalUnitQuantity: ms.totalUnitQuantity || 0,
          totalCount: ms.totalCount || 0,
          fastCount: ms.fastCount || 0,
          slowCount: ms.slowCount || 0,
          fastWeight: ms.fastWeight || 0,
          slowWeight: ms.slowWeight || 0,
        }))
      : legacyMsMap.get(s.reportSessionId) || [];

    const datesInSession = new Set<string>();
    for (const r of rows) {
      const scopeDateKey = `${scopeKey}_${r.dateStr}`;
      if (seenScopeTxDate.has(scopeDateKey)) continue;
      datesInSession.add(scopeDateKey);

      if (isGlobal) {
        const uploadSet = localUploadsByDate.get(r.dateStr);
        if (uploadSet) {
          const slocGudang = gudangFromSloc(r.storageLocation);
          if (slocGudang !== null && uploadSet.has(slocGudang)) continue;
        }
      }
      rawCollectedMs.push(r);
    }
    for (const k of datesInSession) seenScopeTxDate.add(k);
  }

  // Apply strict gudang access filter & 311 reclassification when scoped
  let wrappedMs = rawCollectedMs.map((ms, idx) => ({
    ...ms,
    idx,
    quantity: ms.totalQuantity,
    userName: ms.userGudang ? `GUDANG${ms.userGudang}` : "",
    storageLocation: ms.storageLocation || "",
  }));

  if (allowedGudangs !== null && allowedGudangs.length === 1) {
    wrappedMs = reclassify311(filterByGudang(wrappedMs, allowedGudangs[0]), allowedGudangs[0]);
  } else if (allowedGudangs !== null && allowedGudangs.length > 1) {
    wrappedMs = filterByGudangList(wrappedMs, allowedGudangs).map((m) => {
      if (m.moveType !== "311" || m.group !== "Transfer") return m;
      return m.quantity < 0
        ? { ...m, description: "TF Sloc Out", group: "Keluar" }
        : { ...m, description: "TF Sloc In", group: "Masuk" };
    });
  }

  const scopedMs: MovementSummaryRow[] = wrappedMs.map((w) => ({
    ...w,
    group: w.group,
    description: w.description,
  }));

  // Group movements by date (most recent 14 operational dates)
  const byDateMap = new Map<string, MovementSummaryRow[]>();
  for (const ms of scopedMs) {
    if (!ms.dateStr) continue;
    const arr = byDateMap.get(ms.dateStr) || [];
    arr.push(ms);
    byDateMap.set(ms.dateStr, arr);
  }
  const sortedDates = Array.from(byDateMap.keys()).sort((a, b) => b.localeCompare(a));
  const latestDataDate = sortedDates[0] || null;
  const focusDate = byDateMap.has(todayWib) ? todayWib : latestDataDate;
  const focusRows = focusDate ? byDateMap.get(focusDate) || [] : [];

  // Overall stats & latest date breakdown
  const overallStats = computeStatsFromMovementSummaries(scopedMs);
  const focusStats = computeStatsFromMovementSummaries(focusRows);

  // MoveType & Shift & WorkCenter & RepairPacking & Per-Gudang breakdown for focusDate
  const focusMvtMap = new Map<string, { desc: string; group: string; count: number; kg: number; fastCnt: number; slowCnt: number }>();
  const focusShiftMap = new Map<string, { inKg: number; outKg: number; count: number }>();
  const focusGudangMap = new Map<string, { inKg: number; outKg: number; count: number }>();
  const focusWcMap = new Map<string, { kg: number; count: number }>();
  let rpRecords = 0, rpInKg = 0, rpOutKg = 0, rpInPcs = 0, rpOutPcs = 0;

  for (const r of focusRows) {
    const mvtKey = `${r.moveType} (${r.description}) [${r.group}]`;
    const mEntry = focusMvtMap.get(mvtKey) || { desc: r.description, group: r.group, count: 0, kg: 0, fastCnt: 0, slowCnt: 0 };
    mEntry.count += r.totalCount;
    mEntry.kg += Math.abs(r.totalQuantity);
    mEntry.fastCnt += r.fastCount;
    mEntry.slowCnt += r.slowCount;
    focusMvtMap.set(mvtKey, mEntry);

    const shKey = r.shift ? `Shift ${r.shift}` : "Tanpa Jam/Shift";
    const sEntry = focusShiftMap.get(shKey) || { inKg: 0, outKg: 0, count: 0 };
    if (r.group === "Masuk") sEntry.inKg += r.totalQuantity;
    else if (r.group === "Keluar") sEntry.outKg += Math.abs(r.totalQuantity);
    sEntry.count += r.totalCount;
    focusShiftMap.set(shKey, sEntry);

    const gNum = gudangFromSloc(r.storageLocation) ?? r.userGudang;
    const gName = gNum ? `Gudang ${gNum}` : "Lainnya";
    const gEntry = focusGudangMap.get(gName) || { inKg: 0, outKg: 0, count: 0 };
    if (r.group === "Masuk") gEntry.inKg += r.totalQuantity;
    else if (r.group === "Keluar") gEntry.outKg += Math.abs(r.totalQuantity);
    gEntry.count += r.totalCount;
    focusGudangMap.set(gName, gEntry);

    const wcName = (r.workCenter || "").trim() || "UNASSIGNED";
    const wEntry = focusWcMap.get(wcName) || { kg: 0, count: 0 };
    wEntry.kg += Math.abs(r.totalQuantity);
    wEntry.count += r.totalCount;
    focusWcMap.set(wcName, wEntry);

    if (isRepairPackingWorkCenter(r.workCenter)) {
      const isMasuk = r.group === "Masuk" || r.moveType === "101" || r.moveType === "262";
      rpRecords += r.totalCount;
      if (isMasuk) {
        rpInKg += Math.abs(r.totalQuantity);
        rpInPcs += Math.abs(r.totalUnitQuantity);
      } else {
        rpOutKg += Math.abs(r.totalQuantity);
        rpOutPcs += Math.abs(r.totalUnitQuantity);
      }
    }
  }

  // Latest Stock Snapshot & Utilization per Gudang
  const latestStockSession = sessions.find((s) => s.stockSummaries.length > 0 || s.stockCards);
  const latestStockDate = latestStockSession?.dateStr;
  const stockSessionsSameDate = latestStockSession
    ? sessions.filter((s) => s.dateStr === latestStockDate)
    : [];

  let stockFastKg = 0, stockFastItems = 0;
  let stockSlowKg = 0, stockSlowItems = 0;
  let stockPenKg = 0, stockPenItems = 0;
  const stockByGudangKg = new Map<string, { kg: number; items: number }>();
  const pipaNcAll: StockCardItem[] = [];
  const csAll = new Map<string, CustomerStockSummary>();

  const matchesPrefix = (sloc?: string | null) => {
    if (!allowedPrefixes) return true;
    const u = (sloc || "").toUpperCase();
    return allowedPrefixes.some((p) => u.startsWith(p));
  };

  for (const s of stockSessionsSameDate) {
    const isGlobal = s.gudangId === null || s.gudangId === undefined;
    const uploadSet = localUploadsByDate.get(s.dateStr);
    const keepGlobal = (sloc?: string | null) => {
      if (!isGlobal || !uploadSet) return true;
      const gId = gudangFromSloc(sloc ?? null);
      return !(gId !== null && uploadSet.has(gId));
    };

    for (const ss of s.stockSummaries) {
      if (!keepGlobal(ss.sloc) || (!matchesPrefix(ss.sloc) && ss.status !== "Sloc Penampungan")) {
        continue;
      }
      if (ss.status === "Sloc Penampungan") {
        stockPenKg += ss.totalWeight;
        stockPenItems += ss.itemCount;
      } else if (ss.status === "Fast Moving") {
        stockFastKg += ss.totalWeight;
        stockFastItems += ss.itemCount;
      } else if (ss.status === "Slow Moving") {
        stockSlowKg += ss.totalWeight;
        stockSlowItems += ss.itemCount;
      }
      const gNum = gudangFromSloc(ss.sloc);
      const gName = gNum ? `Gudang ${gNum}` : "Lainnya";
      const prev = stockByGudangKg.get(gName) || { kg: 0, items: 0 };
      prev.kg += ss.totalWeight;
      prev.items += ss.itemCount;
      stockByGudangKg.set(gName, prev);
    }

    if (s.stockCards) {
      const unpacked = unpackStockCardsPayload(s.stockCards);
      for (const sc of unpacked.stockCards) {
        if (!keepGlobal(sc.sloc) || !matchesPrefix(sc.sloc)) continue;
        if (isPipaNCBatch(sc.batch) && (sc.ttlStokBom || 0) > 0) {
          pipaNcAll.push(sc);
        }
      }
      for (const cs of unpacked.customerStockSummaries) {
        if (isGlobal && uploadSet) {
          const gId = gudangFromSloc(cs.sp);
          if (gId !== null && uploadSet.has(gId)) continue;
        }
        if (allowedPrefixes && !allowedPrefixes.some((p) => cs.sp.startsWith(p))) continue;
        const ex = csAll.get(cs.cu) || { sp: cs.sp, cu: cs.cu, p: cs.p, eom: 0, n: 0 };
        ex.eom += cs.eom;
        ex.n += cs.n;
        csAll.set(cs.cu, ex);
      }
    }
  }

  // Load any custom capacities from GudangSetting
  const customCapRows = await prisma.gudangSetting.findMany({
    where: { key: "capacity" },
  });
  const capacityMap: Record<string, number> = { ...DEFAULT_GUDANG_CAPACITIES };
  for (const row of customCapRows) {
    try {
      const obj = JSON.parse(row.value) as Record<string, number>;
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === "number" && v > 0) capacityMap[k] = v;
      }
    } catch { /* ignore */ }
  }

  const utilizationList = Array.from(stockByGudangKg.entries())
    .map(([name, val]) => {
      const stockTon = val.kg / 1000;
      const cap = capacityMap[name] || 0;
      const utilPct = cap > 0 ? Math.round((stockTon / cap) * 100) : 0;
      return { name, stockTon, cap, utilPct, items: val.items };
    })
    .sort((a, b) => b.utilPct - a.utilPct);

  // Pipa NC aggregate
  const ncGradeC = pipaNcAll.filter((x) => x.batch.trim().toUpperCase().endsWith("C")).length;
  const ncGradeE = pipaNcAll.filter((x) => x.batch.trim().toUpperCase().endsWith("E")).length;
  const ncBomPcs = pipaNcAll.reduce((a, x) => a + (x.ttlStokBom || 0), 0);
  const ncEomKg = pipaNcAll.reduce((a, x) => a + (x.ttlStokEom || 0), 0);

  const topCustomers = Array.from(csAll.values())
    .filter((c) => c.cu && c.cu !== "Unknown")
    .sort((a, b) => b.eom - a.eom)
    .slice(0, 5);

  // Latest Audit SLoc sessions
  const auditWhere =
    ctx.isAdmin || ctx.roleScope === "global"
      ? {}
      : allowedGudangs?.length
      ? { OR: [{ gudangId: { in: allowedGudangs } }, { gudangId: null }] }
      : { gudangId: null };
  const auditSessions = await prisma.auditSlocSession.findMany({
    where: auditWhere,
    orderBy: { createdAt: "desc" },
    take: 5,
    select: {
      title: true,
      dateStr: true,
      totalItems: true,
      matchCount: true,
      diffCount: true,
      totalQtySap: true,
      totalKgSap: true,
      totalQtyAudit: true,
      totalKgAudit: true,
      totalDiffQty: true,
      totalDiffKg: true,
    },
  });

  // Format crisp structured DB context
  const lines: string[] = [];
  lines.push(`[DATA GUDANG TERKINI — REALTIME DATABASE SPINDO]`);
  lines.push(`Hak Akses User: ${ctx.username} (${ctx.role}) | Scope Data: ${getScopeLabel(ctx)}`);
  lines.push(`Tanggal Sistem Sekarang: ${todayWib} WIB | Jumlah Sesi Upload Aktif: ${sessions.length}`);
  if (latestDataDate) {
    lines.push(
      `Tanggal Data Transaksi Terbaru di DB: ${latestDataDate}${
        latestDataDate === todayWib
          ? " (sama dengan hari ini)"
          : ` (CATATAN: belum ada upload transaksi bertanggal ${todayWib}, data terbaru adalah ${latestDataDate})`
      }`
    );
  } else {
    lines.push(`Status Data: Belum ada sesi laporan movement yang tersimpan untuk scope ini.`);
  }

  if (focusDate && focusRows.length > 0) {
    lines.push(``);
    lines.push(`1. RINGKASAN PERGERAKAN TANGGAL ${focusDate}:`);
    lines.push(
      `• Total Inbound (Masuk): ${fmtTon(focusStats.totalIncoming)} TON (${fmtNum(focusStats.incomingCount)} trx)`
    );
    lines.push(
      `• Total Outbound (Keluar): ${fmtTon(focusStats.totalOutgoing)} TON (${fmtNum(focusStats.outgoingCount)} trx)`
    );
    lines.push(
      `• Net Flow: ${focusStats.netMovement >= 0 ? "+" : ""}${fmtTon(focusStats.netMovement)} TON | Total Pergerakan: ${fmtNum(focusStats.totalCount ?? 0)} trx`
    );

    const topMvts = Array.from(focusMvtMap.entries())
      .sort((a, b) => b[1].kg - a[1].kg || b[1].count - a[1].count)
      .slice(0, 8);
    if (topMvts.length > 0) {
      lines.push(
        `• Per Movement Type: ${topMvts
          .map(([k, v]) => `${k}: ${fmtTon(v.kg)} T (${fmtNum(v.count)} trx, Fast=${v.fastCnt}/Slow=${v.slowCnt})`)
          .join("; ")}`
      );
    }

    const shifts = Array.from(focusShiftMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    if (shifts.length > 0) {
      lines.push(
        `• Per Shift: ${shifts
          .map(([sh, v]) => `${sh}: In ${fmtTon(v.inKg)} T / Out ${fmtTon(v.outKg)} T (${fmtNum(v.count)} trx)`)
          .join("; ")}`
      );
    }

    const perGudangMov = Array.from(focusGudangMap.entries()).sort(
      (a, b) => b[1].inKg + b[1].outKg - (a[1].inKg + a[1].outKg)
    );
    if (perGudangMov.length > 1) {
      lines.push(
        `• Per Gudang (${focusDate}): ${perGudangMov
          .slice(0, 8)
          .map(([g, v]) => `${g}: In ${fmtTon(v.inKg)} T / Out ${fmtTon(v.outKg)} T`)
          .join("; ")}`
      );
    }

    const topWcs = Array.from(focusWcMap.entries())
      .sort((a, b) => b[1].kg - a[1].kg)
      .slice(0, 5);
    if (topWcs.length > 0) {
      lines.push(
        `• Top Work Center: ${topWcs
          .map(([w, v]) => `${w}: ${fmtTon(v.kg)} T (${fmtNum(v.count)} trx)`)
          .join("; ")}`
      );
    }

    if (rpRecords > 0) {
      const rpRatio = rpOutKg > 0 ? ((rpInKg / rpOutKg) * 100).toFixed(1) : "0";
      lines.push(
        `• Lini Repair & Packing (${focusDate}): ${fmtNum(rpRecords)} trx | GR Masuk ${fmtTon(rpInKg)} T (${fmtNum(rpInPcs)} pcs) | GI Keluar ${fmtTon(rpOutKg)} T (${fmtNum(rpOutPcs)} pcs) | Net ${rpInKg - rpOutKg >= 0 ? "+" : ""}${fmtTon(rpInKg - rpOutKg)} T | Rasio ${rpRatio}%`
      );
    }
  }

  if (sortedDates.length > 1) {
    lines.push(``);
    lines.push(`2. TREN HARIAN TERBARU (hingga 10 tanggal terakhir, total ${fmtNum(overallStats.totalCount ?? 0)} trx akumulasi):`);
    for (const d of sortedDates.slice(0, 10)) {
      const st = computeStatsFromMovementSummaries(byDateMap.get(d) || []);
      lines.push(
        `• ${d}: Masuk ${fmtTon(st.totalIncoming)} T (${st.incomingCount} trx) | Keluar ${fmtTon(st.totalOutgoing)} T (${st.outgoingCount} trx) | Net ${st.netMovement >= 0 ? "+" : ""}${fmtTon(st.netMovement)} T`
      );
    }
  }

  const totalStockKg = stockFastKg + stockSlowKg + stockPenKg;
  const totalStockItems = stockFastItems + stockSlowItems + stockPenItems;
  if (totalStockItems > 0 || utilizationList.length > 0) {
    lines.push(``);
    lines.push(`3. SNAPSHOT STOK & UTILISASI KAPASITAS (Data ${latestStockDate || "-"}):`);
    lines.push(
      `• Total Stok: ${fmtTon(totalStockKg)} TON (${fmtNum(totalStockItems)} item) | Fast Moving: ${fmtTon(stockFastKg)} T (${fmtNum(stockFastItems)} item) | Slow Moving: ${fmtTon(stockSlowKg)} T (${fmtNum(stockSlowItems)} item) | SLOC Penampungan: ${fmtTon(stockPenKg)} T (${fmtNum(stockPenItems)} item)`
    );
    if (utilizationList.length > 0) {
      lines.push(
        `• Utilisasi Gudang (tertinggi ke terendah): ${utilizationList
          .slice(0, 10)
          .map((u) => `${u.name}: ${fmtTon(u.stockTon * 1000)} T / Kapasitas ${fmtNum(u.cap)} T (${u.utilPct}%)`)
          .join("; ")}`
      );
    }
  }

  if (pipaNcAll.length > 0 || topCustomers.length > 0) {
    lines.push(``);
    lines.push(`4. DATA PIPA NC & TOP CUSTOMER (Snapshot ${latestStockDate || "-"}):`);
    if (pipaNcAll.length > 0) {
      lines.push(
        `• Pipa NC Aktif: ${fmtNum(pipaNcAll.length)} item (Grade C: ${fmtNum(ncGradeC)}, Grade E: ${fmtNum(ncGradeE)}) | Total BOM: ${fmtNum(ncBomPcs)} pcs | Total Tonase EOM: ${fmtTon(ncEomKg)} TON`
      );
    }
    if (topCustomers.length > 0) {
      lines.push(
        `• Top 5 Customer (berdasarkan stok EOM): ${topCustomers
          .map((c, i) => `${i + 1}. ${c.cu} (${fmtTon(c.eom)} TON)`)
          .join("; ")}`
      );
    }
  }

  if (auditSessions.length > 0) {
    lines.push(``);
    lines.push(`5. AUDIT SLOC TERBARU:`);
    for (const a of auditSessions) {
      lines.push(
        `• "${a.title}" (${a.dateStr}): ${fmtNum(a.totalItems)} item (Match ${fmtNum(a.matchCount)}, Selisih ${fmtNum(a.diffCount)}) | Selisih Qty: ${fmtNum(Math.round(a.totalDiffQty))} pcs | Selisih KG: ${fmtNum(Math.round(a.totalDiffKg))} kg (${fmtTon(a.totalDiffKg)} TON)`
      );
    }
  }

  return lines.join("\n");
}
