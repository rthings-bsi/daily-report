import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserContext, respondError } from "@/lib/api-helpers";
import {
  aggregateSessionData,
  computeStatsFromMovementSummaries,
  CustomerStockSummary,
  deduplicateMovements,
  isV2Stats,
  MovementSummaryRow,
  preparePreSummarizedUpload,
  RawMovementRow,
  selectBestSessionsByScopeDate,
  StockSummaryRow,
  stockSummariesToProcessedStocks,
  unpackCompactMovements,
  unpackStockCardsPayload,
} from "@/lib/aggregation";
import { MovementGroup } from "@/lib/sap-mapping";
import { getShiftFromTime, getOperationalDateStr, StockCardItem } from "@/lib/excel-parser";
import {
  classifyBatch,
  filterByGudang,
  filterByGudangList,
  getGudangPrefix,
  gudangFromSloc,
  removeInternalTfSloc,
} from "@/lib/gudang";

export const dynamic = "force-dynamic";

const aggregateCache = new Map<string, { data: unknown; expiresAt: number }>();
const AGGREGATE_CACHE_TTL_MS = 60_000;

export function invalidateAggregateCache() {
  aggregateCache.clear();
}

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const { searchParams } = new URL(req.url);
  const gudangIdParam = searchParams.get("gudangId");
  const start = searchParams.get("start");
  const end = searchParams.get("end");
  const shift = searchParams.get("shift");
  const shiftNum = shift ? Number(shift) : null;
  const detail = searchParams.get("detail") === "true";

  const cacheKey = `${ctx.userId ?? "anon"}|${gudangIdParam ?? "all"}|${start ?? ""}|${end ?? ""}|${shift ?? ""}|${detail}`;
  const cached = aggregateCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return NextResponse.json(cached.data);
  }

  const where: Record<string, unknown> = {};
  const isMerger = ctx.roleScope === "merger" && !!ctx.mergerGudangIds && ctx.mergerGudangIds.length > 0;

  if (ctx.isAdmin || ctx.roleScope === "global") {
    if (gudangIdParam) {
      const gNum = parseInt(gudangIdParam, 10);
      where.OR = [
        { gudangId: gNum },
        { gudangId: null },
        { gudangIds: { contains: String(gNum) } },
      ];
    }
  } else if (isMerger) {
    if (gudangIdParam) {
      const gNum = parseInt(gudangIdParam, 10);
      where.OR = [
        { gudangId: gNum },
        { gudangId: null },
        { gudangIds: { contains: String(gNum) } },
      ];
    } else {
      where.OR = [
        { gudangId: { in: ctx.mergerGudangIds } },
        { gudangId: null },
        ...ctx.mergerGudangIds!.map((id) => ({ gudangIds: { contains: String(id) } })),
      ];
    }
  } else {
    if (ctx.gudangId !== null) {
      where.OR = [
        { gudangId: ctx.gudangId },
        { gudangIds: { contains: String(ctx.gudangId) } },
      ];
    } else {
      where.gudangId = null;
    }
  }

  if (start || end) {
    const dateFilter: Record<string, string> = {};
    if (start) {
      const d = new Date(start);
      d.setDate(d.getDate() - 7);
      dateFilter.gte = d.toISOString().split("T")[0];
    }
    if (end) {
      const d = new Date(end);
      d.setDate(d.getDate() + 7);
      dateFilter.lte = d.toISOString().split("T")[0];
    }
    where.dateStr = dateFilter;
  }

  const hasDateFilter = !!(start || end);

  try {
    const baseSelect = {
      reportSessionId: true,
      gudangId: true,
      dateStr: true,
      label: true,
      createdAt: true,
      stats: true,
      stockCards: true,
      movementSummaries: true,
      stockSummaries: true,
      ...(detail ? { rawMovements: true, rawStocks: true } : {}),
    } as const;

    let latestSession: any = null;
    let otherSessions: any[] = [];
    if (hasDateFilter) {
      const legacyDateFilter: Record<string, string> = {};
      if (start) {
        const d = new Date(start);
        d.setDate(d.getDate() - 7);
        legacyDateFilter.gte = d.toISOString().split("T")[0];
      }
      if (end) {
        const d = new Date(end);
        d.setDate(d.getDate() + 7);
        legacyDateFilter.lte = d.toISOString().split("T")[0];
      }

      const [foundLatest, inRange, noSummarySessions] = await Promise.all([
        prisma.reportSession.findFirst({
          where,
          orderBy: { createdAt: "desc" },
          select: baseSelect,
        }),
        prisma.movementSummary.findMany({
          where: {
            dateStr: {
              ...(start ? { gte: start } : {}),
              ...(end ? { lte: end } : {}),
            },
          },
          distinct: ["reportSessionId"],
          select: { reportSessionId: true },
        }),
        prisma.reportSession.findMany({
          where: {
            ...where,
            rawMovements: { not: null },
            movementSummaries: { none: {} },
            dateStr: legacyDateFilter,
          },
          select: { reportSessionId: true },
        }),
      ]);

      latestSession = foundLatest;
      if (!latestSession) {
        return NextResponse.json({
          movements: [],
          stocks: [],
          stockCards: [],
          customerStockSummaries: [],
          stats: null,
          movementSummaries: [],
          stockSummaries: [],
          sessionCount: 0,
          sessions: [],
        });
      }

      const idSet = new Set(inRange.map((r) => r.reportSessionId));
      idSet.add(latestSession.reportSessionId);
      for (const s of noSummarySessions) idSet.add(s.reportSessionId);

      otherSessions = await prisma.reportSession.findMany({
        where: {
          ...where,
          reportSessionId: { in: Array.from(idSet), not: latestSession.reportSessionId },
        },
        orderBy: { createdAt: "desc" },
        select: {
          reportSessionId: true,
          gudangId: true,
          dateStr: true,
          label: true,
          createdAt: true,
          stats: true,
          stockCards: true,
          movementSummaries: true,
          stockSummaries: true,
          ...(detail ? { rawMovements: true } : {}),
        },
      });
    } else {
      latestSession = await prisma.reportSession.findFirst({
        where,
        orderBy: { createdAt: "desc" },
        select: baseSelect,
      });

      if (!latestSession) {
        return NextResponse.json({
          movements: [],
          stocks: [],
          stockCards: [],
          customerStockSummaries: [],
          stats: null,
          movementSummaries: [],
          stockSummaries: [],
          sessionCount: 0,
          sessions: [],
        });
      }

      otherSessions = await prisma.reportSession.findMany({
        where: {
          ...where,
          reportSessionId: { not: latestSession.reportSessionId },
          ...(isMerger && !gudangIdParam ? {} : { dateStr: latestSession.dateStr }),
        },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: baseSelect,
      });
    }

    const seenGudangDate = new Set<string>();
    const sessions: any[] = [];
    for (const s of [latestSession, ...otherSessions]) {
      const key =
        isMerger && !gudangIdParam
          ? String(s.gudangId ?? "global")
          : `${s.gudangId ?? "global"}_${s.dateStr}`;
      if (!seenGudangDate.has(key)) {
        seenGudangDate.add(key);
        sessions.push(s);
      }
    }

    // Map tanggal -> gudang mana saja yang mengunggah sesi lokal
    const localUploadsByDate = new Map<string, Set<number>>();
    for (const s of sessions) {
      if (s.gudangId !== null && s.gudangId !== undefined) {
        const markDate = (dStr: string) => {
          if (!dStr) return;
          if (!localUploadsByDate.has(dStr)) localUploadsByDate.set(dStr, new Set<number>());
          localUploadsByDate.get(dStr)!.add(s.gudangId);
        };
        markDate(s.dateStr);
        if (Array.isArray(s.movementSummaries)) {
          for (const ms of s.movementSummaries) markDate(ms.dateStr);
        }
      }
    }

    const effectiveGudangId =
      ctx.isAdmin || ctx.roleScope === "global" || isMerger
        ? gudangIdParam
          ? parseInt(gudangIdParam, 10)
          : null
        : ctx.gudangId;

    const prefixesForFilter =
      effectiveGudangId !== null
        ? [getGudangPrefix(effectiveGudangId)].filter(Boolean)
        : isMerger
        ? ctx.mergerGudangIds!.map(getGudangPrefix).filter(Boolean)
        : [];

    const matchesSlocFilter = (sloc?: string | null, status?: string | null) => {
      if (prefixesForFilter.length === 0) return true;
      const u = (sloc || "").toUpperCase();
      return prefixesForFilter.some((p) => u.startsWith(p)) || status === "Sloc Penampungan";
    };

    // Unpack StockSummaries, StockCards (Pipa NC + CustomerSummary), and optional legacy rawStocks
    let allStocks: any[] = [];
    const mergedStockSummaryMap = new Map<string, StockSummaryRow>();
    const allStockCards: StockCardItem[] = [];
    const csMap = new Map<string, CustomerStockSummary>();

    const collectStocksForSession = (s: any) => {
      const isGlobal = s.gudangId === null || s.gudangId === undefined;
      const uploadSet = localUploadsByDate.get(s.dateStr);

      const keepForGlobal = (sloc?: string | null) => {
        if (!isGlobal || !uploadSet) return true;
        const slocGudang = gudangFromSloc(sloc ?? null);
        return !(slocGudang !== null && uploadSet.has(slocGudang));
      };

      if (Array.isArray(s.stockSummaries)) {
        for (const ss of s.stockSummaries) {
          if (!keepForGlobal(ss.sloc) || !matchesSlocFilter(ss.sloc, ss.status)) continue;
          const sloc = (ss.sloc || "").toUpperCase();
          const k = `${sloc}|${ss.status}`;
          const ex = mergedStockSummaryMap.get(k);
          if (ex) {
            ex.totalUnitQty += ss.totalUnitQty || 0;
            ex.totalWeight += ss.totalWeight || 0;
            ex.itemCount += ss.itemCount || 0;
          } else {
            mergedStockSummaryMap.set(k, {
              sloc,
              status: ss.status,
              totalUnitQty: ss.totalUnitQty || 0,
              totalWeight: ss.totalWeight || 0,
              itemCount: ss.itemCount || 0,
            });
          }
        }
      }

      if (s.rawStocks) {
        try {
          const parsedStocks: any[] = JSON.parse(s.rawStocks);
          for (const st of parsedStocks) {
            if (!keepForGlobal(st.sloc) || !matchesSlocFilter(st.sloc, st.status)) continue;
            allStocks.push(st);
          }
        } catch {
          // ignore malformed legacy rawStocks
        }
      }

      if (s.stockCards) {
        const unpacked = unpackStockCardsPayload(s.stockCards);
        for (const sc of unpacked.stockCards) {
          if (!keepForGlobal(sc.sloc) || !matchesSlocFilter(sc.sloc, (sc as any).status)) continue;
          allStockCards.push(sc);
        }
        for (const cs of unpacked.customerStockSummaries) {
          if (isGlobal && uploadSet) {
            const gId = gudangFromSloc(cs.sp);
            if (gId !== null && uploadSet.has(gId)) continue;
          }
          if (prefixesForFilter.length > 0 && !prefixesForFilter.some((p) => cs.sp.startsWith(p))) {
            continue;
          }
          const k = `${cs.sp}|${cs.cu}|${cs.p}`;
          const ex = csMap.get(k);
          if (ex) {
            ex.eom += cs.eom;
            ex.n += cs.n;
          } else {
            csMap.set(k, { ...cs });
          }
        }
      }
    };

    for (const s of sessions) {
      collectStocksForSession(s);
    }

    const stockSummaries = Array.from(mergedStockSummaryMap.values());
    if (allStocks.length === 0 && stockSummaries.length > 0) {
      allStocks = stockSummariesToProcessedStocks(stockSummaries);
    }

    const seenStockCards = new Set<string>();
    const uniqueStockCards = allStockCards.filter((sc) => {
      const key = `${sc.batch}|${sc.materialNumber}|${sc.sloc}`;
      if (seenStockCards.has(key)) return false;
      seenStockCards.add(key);
      return true;
    });
    const customerStockSummaries = Array.from(csMap.values());

    // ─────────────────────────────────────────────────────────────────────
    // FAST PATH (!detail): serve Main Dashboard purely from MovementSummary
    // without touching rawMovements on v2 sessions.
    // ─────────────────────────────────────────────────────────────────────
    if (!detail) {
      const legacyIds = sessions
        .filter((s) => !isV2Stats(s.stats))
        .map((s) => s.reportSessionId);

      const legacyMap = new Map<string, MovementSummaryRow[]>();
      if (legacyIds.length > 0) {
        const legacyRows = await prisma.reportSession.findMany({
          where: { reportSessionId: { in: legacyIds } },
          select: { reportSessionId: true, rawMovements: true },
        });
        for (const lr of legacyRows) {
          if (!lr.rawMovements) continue;
          const raw = unpackCompactMovements(lr.rawMovements);
          const hydrated = raw.map((m, idx) => ({
            movementId: `leg-${idx}`,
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
          legacyMap.set(lr.reportSessionId, preparePreSummarizedUpload({ movements: hydrated, stocks: [] }).movementSummaries);
        }
      }

      // Pilih sesi pemenang per (scopeKey, txDate) agar baris susulan/backdated di sesi baru
      // tidak menimpa sesi penuh hari sebelumnya.
      const preparedForSessions = sessions.map((s) => {
        const isGlobal = s.gudangId === null || s.gudangId === undefined;
        const scopeKey = String(s.gudangId ?? "global");
        const sourceRows: MovementSummaryRow[] = isV2Stats(s.stats)
          ? (s.movementSummaries || []).map((ms: any) => ({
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
          : legacyMap.get(s.reportSessionId) || [];
        return { s, isGlobal, scopeKey, sourceRows };
      });

      const scopeDateWinners = selectBestSessionsByScopeDate(
        preparedForSessions.map(({ s, scopeKey, sourceRows }) => ({
          reportSessionId: s.reportSessionId,
          scopeKey,
          sessionDateStr: s.dateStr,
          rows: sourceRows,
        }))
      );

      const globalWeightByGudangDate = new Map<string, number>();
      for (const { s, isGlobal, sourceRows } of preparedForSessions) {
        if (!isGlobal) continue;
        for (const r of sourceRows) {
          const winner = scopeDateWinners.get(`global_${r.dateStr}`);
          if (!winner || winner.reportSessionId !== s.reportSessionId) continue;
          const gId = gudangFromSloc(r.storageLocation ?? null);
          if (gId !== null) {
            const k = `${gId}_${r.dateStr}`;
            globalWeightByGudangDate.set(
              k,
              (globalWeightByGudangDate.get(k) ?? 0) + Math.abs(r.totalQuantity || 0)
            );
          }
        }
      }

      const effectiveLocalByDate = new Map<string, Set<number>>();
      const markEffectiveLocal = (dStr: string, gId: number) => {
        if (!dStr) return;
        if (!effectiveLocalByDate.has(dStr)) effectiveLocalByDate.set(dStr, new Set<number>());
        effectiveLocalByDate.get(dStr)!.add(gId);
      };
      for (const { s, isGlobal, sourceRows } of preparedForSessions) {
        if (isGlobal || s.gudangId === null || s.gudangId === undefined) continue;
        const checked = new Set<string>();
        for (const r of sourceRows) {
          if (!r.dateStr || checked.has(r.dateStr)) continue;
          checked.add(r.dateStr);
          const winner = scopeDateWinners.get(`${s.gudangId}_${r.dateStr}`);
          if (!winner || winner.reportSessionId !== s.reportSessionId) continue;
          const globalWt = globalWeightByGudangDate.get(`${s.gudangId}_${r.dateStr}`) ?? 0;
          if (winner.isExactDate || winner.absWeight >= globalWt) {
            markEffectiveLocal(r.dateStr, s.gudangId);
          }
        }
      }

      const collectedSummaries: MovementSummaryRow[] = [];

      for (const { s, isGlobal, scopeKey, sourceRows } of preparedForSessions) {
        for (const r of sourceRows) {
          const scopeDateKey = `${scopeKey}_${r.dateStr}`;
          const winner = scopeDateWinners.get(scopeDateKey);
          if (!winner || winner.reportSessionId !== s.reportSessionId) continue;

          if (isGlobal) {
            const uploadSet = effectiveLocalByDate.get(r.dateStr);
            if (uploadSet) {
              const slocGudang = gudangFromSloc(r.storageLocation ?? null);
              if (slocGudang !== null && uploadSet.has(slocGudang)) continue;
            }
          } else if (!winner.isExactDate && !effectiveLocalByDate.get(r.dateStr)?.has(s.gudangId)) {
            continue;
          }

          if (start && r.dateStr < start) continue;
          if (end && r.dateStr > end) continue;
          if (shiftNum && r.shift !== shiftNum) continue;

          collectedSummaries.push(r);
        }
      }

      const wrapped = collectedSummaries.map((ms, idx) => ({
        idx,
        moveType: ms.moveType,
        quantity: ms.totalQuantity,
        userName: ms.userGudang ? `GUDANG${ms.userGudang}` : "",
        storageLocation: ms.storageLocation || "",
      }));

      const filteredWrapped =
        effectiveGudangId !== null
          ? filterByGudang(wrapped, effectiveGudangId)
          : isMerger
          ? filterByGudangList(wrapped, ctx.mergerGudangIds!)
          : wrapped;

      const mergeMap = new Map<string, MovementSummaryRow>();
      for (const w of filteredWrapped) {
        const ms = collectedSummaries[w.idx];
        const key = [
          ms.dateStr,
          ms.shift ?? "",
          ms.moveType,
          ms.description,
          ms.workCenter || "",
          ms.storageLocation || "",
          ms.userGudang ?? "",
          ms.group,
          ms.color,
        ].join("|");
        const ex = mergeMap.get(key);
        if (ex) {
          ex.totalQuantity += ms.totalQuantity;
          ex.totalUnitQuantity += ms.totalUnitQuantity;
          ex.totalCount += ms.totalCount;
          ex.fastCount += ms.fastCount;
          ex.slowCount += ms.slowCount;
          ex.fastWeight += ms.fastWeight;
          ex.slowWeight += ms.slowWeight;
        } else {
          mergeMap.set(key, { ...ms });
        }
      }

      const finalSummaries = Array.from(mergeMap.values());
      const stats = computeStatsFromMovementSummaries(finalSummaries);

      const payload = {
        movements: [],
        movementSummaries: finalSummaries,
        stockSummaries,
        stocks: allStocks,
        stockCards: uniqueStockCards,
        customerStockSummaries,
        stats,
        sessionCount: sessions.length,
        sessions: sessions.map((s) => ({
          reportSessionId: s.reportSessionId,
          gudangId: s.gudangId,
          dateStr: s.dateStr,
          label: s.label,
          createdAt: s.createdAt,
        })),
      };

      aggregateCache.set(cacheKey, { data: payload, expiresAt: Date.now() + AGGREGATE_CACHE_TTL_MS });
      return NextResponse.json(payload);
    }

    // ─────────────────────────────────────────────────────────────────────
    // DETAIL PATH (?detail=true — /inbound-destination & /outbound-destination)
    // Uses compact pre-summed v2 detail movements (or legacy rawMovements).
    // ─────────────────────────────────────────────────────────────────────
    const unpackedDetailSessions = sessions
      .filter((s) => Boolean(s.rawMovements))
      .map((s) => {
        const isGlobal = s.gudangId === null || s.gudangId === undefined;
        const scopeKey = String(s.gudangId ?? "global");
        const raw = unpackCompactMovements(s.rawMovements).map((m) => ({
          ...m,
          dateStr: m.entryTime
            ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime)
            : m.dateStr,
        }));
        return { s, isGlobal, scopeKey, raw };
      });

    const detailWinners = selectBestSessionsByScopeDate(
      unpackedDetailSessions.map(({ s, scopeKey, raw }) => ({
        reportSessionId: s.reportSessionId,
        scopeKey,
        sessionDateStr: s.dateStr,
        rows: raw.map((m) => ({ dateStr: m.dateStr, totalQuantity: m.quantity })),
      }))
    );

    const detailGlobalWt = new Map<string, number>();
    for (const { s, isGlobal, raw } of unpackedDetailSessions) {
      if (!isGlobal) continue;
      for (const m of raw) {
        const w = detailWinners.get(`global_${m.dateStr}`);
        if (!w || w.reportSessionId !== s.reportSessionId) continue;
        const gId = gudangFromSloc(m.storageLocation ?? null);
        if (gId !== null) {
          const k = `${gId}_${m.dateStr}`;
          detailGlobalWt.set(k, (detailGlobalWt.get(k) ?? 0) + Math.abs(m.quantity || 0));
        }
      }
    }

    const detailLocalByDate = new Map<string, Set<number>>();
    const markDetailLocal = (dStr: string, gId: number) => {
      if (!dStr) return;
      if (!detailLocalByDate.has(dStr)) detailLocalByDate.set(dStr, new Set<number>());
      detailLocalByDate.get(dStr)!.add(gId);
    };
    for (const { s, isGlobal, raw } of unpackedDetailSessions) {
      if (isGlobal || s.gudangId === null || s.gudangId === undefined) continue;
      const checked = new Set<string>();
      for (const m of raw) {
        if (!m.dateStr || checked.has(m.dateStr)) continue;
        checked.add(m.dateStr);
        const w = detailWinners.get(`${s.gudangId}_${m.dateStr}`);
        if (!w || w.reportSessionId !== s.reportSessionId) continue;
        const globalWt = detailGlobalWt.get(`${s.gudangId}_${m.dateStr}`) ?? 0;
        if (w.isExactDate || w.absWeight >= globalWt) {
          markDetailLocal(m.dateStr, s.gudangId);
        }
      }
    }

    let allRawMovements: RawMovementRow[] = [];

    for (const { s, isGlobal, scopeKey, raw } of unpackedDetailSessions) {
      for (const m of raw) {
        const opDate = m.dateStr;
        const scopeDateKey = `${scopeKey}_${opDate}`;
        const w = detailWinners.get(scopeDateKey);
        if (!w || w.reportSessionId !== s.reportSessionId) continue;

        if (isGlobal) {
          const uploadSet = detailLocalByDate.get(opDate);
          if (uploadSet) {
            const slocGudang = gudangFromSloc(m.storageLocation ?? null);
            if (slocGudang !== null && uploadSet.has(slocGudang)) continue;
          }
        } else if (!w.isExactDate && !detailLocalByDate.get(opDate)?.has(s.gudangId)) {
          continue;
        }
        allRawMovements.push(m);
      }
    }

    if (effectiveGudangId !== null) {
      allRawMovements = filterByGudang(allRawMovements, effectiveGudangId);
    } else if (isMerger) {
      allRawMovements = filterByGudangList(allRawMovements, ctx.mergerGudangIds!);
    }

    if (start || end) {
      allRawMovements = allRawMovements.filter((m) => {
        const d = m.dateStr || "";
        if (!d) return true;
        if (start && d < start) return false;
        if (end && d > end) return false;
        return true;
      });
    }

    if (shiftNum) {
      allRawMovements = allRawMovements.filter((m) => {
        const s = m.shift || (m.entryTime ? getShiftFromTime(m.entryTime) : undefined);
        return s === shiftNum;
      });
    }

    allRawMovements = deduplicateMovements(allRawMovements);
    allRawMovements = removeInternalTfSloc(allRawMovements as any) as RawMovementRow[];

    const movements = allRawMovements.map((m: RawMovementRow, idx: number) => {
      const mShift = (m.shift as 1 | 2 | 3) || (m.entryTime ? getShiftFromTime(m.entryTime) : undefined);
      return {
        movementId: `agg-${idx}`,
        postingDate: new Date(m.dateStr + "T12:00:00Z"),
        dateStr: m.dateStr,
        moveType: m.moveType,
        description: m.description,
        material: m.material || undefined,
        workCenter: m.workCenter || "",
        batch: m.batch || "",
        quantity: m.quantity,
        unitQuantity: m.unitQuantity || 0,
        userName: m.userName || "",
        storageLocation: m.storageLocation || "",
        group: m.group as MovementGroup,
        color: m.color,
        movementStatus: classifyBatch(m.batch || ""),
        entryTime: m.entryTime || undefined,
        entryDate: m.entryDate || undefined,
        shift: mShift,
        customer: m.customer,
        userGudang: m.userGudang,
        totalCount: m.count ?? 1,
        count: m.count ?? 1,
      };
    });

    const aggregated = aggregateSessionData({
      movements,
      stocks: allStocks,
      stockCards: uniqueStockCards,
    });

    const payload = {
      movements,
      movementSummaries: aggregated.movementSummaries,
      stockSummaries: aggregated.stockSummaries,
      stocks: allStocks,
      stockCards: uniqueStockCards,
      customerStockSummaries,
      stats: aggregated.stats,
      sessionCount: sessions.length,
      sessions: sessions.map((s) => ({
        reportSessionId: s.reportSessionId,
        gudangId: s.gudangId,
        dateStr: s.dateStr,
        label: s.label,
        createdAt: s.createdAt,
      })),
    };

    aggregateCache.set(cacheKey, { data: payload, expiresAt: Date.now() + AGGREGATE_CACHE_TTL_MS });
    return NextResponse.json(payload);
  } catch (err) {
    return respondError(err);
  }
}
