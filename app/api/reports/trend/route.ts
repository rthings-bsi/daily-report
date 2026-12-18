import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  filterByGudang,
  filterByGudangList,
  gudangFromSloc,
  reclassify311,
  removeInternalTfSloc,
} from "@/lib/gudang";
import { requireUserContext, respondError } from "@/lib/api-helpers";
import {
  deduplicateMovements,
  isV2Stats,
  RawMovementRow,
  selectBestSessionsByScopeDate,
  unpackCompactMovements,
} from "@/lib/aggregation";
import { getShiftFromTime, getOperationalDateStr } from "@/lib/excel-parser";

const trendCache = new Map<string, { data: unknown; expiresAt: number }>();
const TREND_CACHE_TTL_MS = 60_000;

export function invalidateTrendCache() {
  trendCache.clear();
}

export async function GET(request: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  try {
    const { searchParams } = new URL(request.url);

    const requestedGudang = searchParams.get("gudang");
    const start = searchParams.get("start");
    const end = searchParams.get("end");
    const shift = searchParams.get("shift");
    const shiftNum = shift ? Number(shift) : null;
    const isMerger = ctx.roleScope === "merger" && !!ctx.mergerGudangIds && ctx.mergerGudangIds.length > 0;
    const effectiveGudang =
      ctx.isAdmin || ctx.roleScope === "global" || isMerger
        ? requestedGudang
          ? Number(requestedGudang)
          : null
        : ctx.gudangId;

    const cacheKey = `${ctx.userId ?? "anon"}|${effectiveGudang ?? "all"}|${start ?? ""}|${end ?? ""}|${shift ?? ""}`;
    const cached = trendCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return NextResponse.json(cached.data);
    }

    let gudangWhere: Record<string, unknown> = {};
    if (ctx.isAdmin || ctx.roleScope === "global") {
      gudangWhere = effectiveGudang
        ? { OR: [{ gudangId: effectiveGudang }, { gudangId: null }, { gudangIds: { contains: String(effectiveGudang) } }] }
        : {};
    } else if (isMerger) {
      if (effectiveGudang) {
        gudangWhere = { OR: [{ gudangId: effectiveGudang }, { gudangId: null }, { gudangIds: { contains: String(effectiveGudang) } }] };
      } else {
        gudangWhere = {
          OR: [
            { gudangId: { in: ctx.mergerGudangIds } },
            { gudangId: null },
            ...ctx.mergerGudangIds!.map((id) => ({ gudangIds: { contains: String(id) } })),
          ],
        };
      }
    } else {
      gudangWhere =
        ctx.gudangId === null
          ? { gudangId: null }
          : { OR: [{ gudangId: ctx.gudangId }, { gudangId: null }, { gudangIds: { contains: String(ctx.gudangId) } }] };
    }

    const summaryWhere = {
      ...(start || end
        ? {
            dateStr: {
              ...(start ? { gte: start } : {}),
              ...(end ? { lte: end } : {}),
            },
          }
        : {}),
      ...(shiftNum ? { shift: shiftNum } : {}),
    };

    let candidateSessionIds: string[] | undefined;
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

      const [inRange, noSummarySessions] = await Promise.all([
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
            ...gudangWhere,
            rawMovements: { not: null },
            movementSummaries: { none: {} },
            dateStr: dateFilter,
          },
          select: { reportSessionId: true },
        }),
      ]);

      const idSet = new Set(inRange.map((r) => r.reportSessionId));
      for (const s of noSummarySessions) idSet.add(s.reportSessionId);

      candidateSessionIds = Array.from(idSet);
      if (candidateSessionIds.length === 0) {
        return NextResponse.json([]);
      }
    }

    const rawSessions = await prisma.reportSession.findMany({
      where: {
        ...gudangWhere,
        ...(candidateSessionIds ? { reportSessionId: { in: candidateSessionIds } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: candidateSessionIds ? undefined : 200,
      select: {
        reportSessionId: true,
        dateStr: true,
        gudangId: true,
        createdAt: true,
        stats: true,
        movementSummaries: {
          where: summaryWhere,
          select: {
            dateStr: true,
            shift: true,
            moveType: true,
            description: true,
            storageLocation: true,
            userGudang: true,
            group: true,
            totalQuantity: true,
          },
        },
      },
    });

    // Latest snapshot per (gudangId, session.dateStr)
    const seenGudangDate = new Set<string>();
    const sessions = rawSessions.filter((s) => {
      const key = `${s.gudangId ?? "global"}_${s.dateStr}`;
      if (seenGudangDate.has(key)) return false;
      seenGudangDate.add(key);
      return true;
    });

    // Pilih sesi pemenang per (scopeKey, txDate) agar baris susulan/backdated di sesi baru
    // tidak menimpa sesi penuh hari sebelumnya.
    const scopeDateWinners = selectBestSessionsByScopeDate(
      sessions
        .filter((s) => isV2Stats(s.stats))
        .map((s) => ({
          reportSessionId: s.reportSessionId,
          scopeKey: String(s.gudangId ?? "global"),
          sessionDateStr: s.dateStr,
          rows: s.movementSummaries,
        }))
    );

    // Hitung bobot data global pemenang per (gudangId, txDate) untuk pembanding terhadap upload lokal non-exact
    const globalWeightByGudangDate = new Map<string, number>();
    for (const s of sessions) {
      if ((s.gudangId === null || s.gudangId === undefined) && isV2Stats(s.stats)) {
        for (const ms of s.movementSummaries) {
          const winner = scopeDateWinners.get(`global_${ms.dateStr}`);
          if (!winner || winner.reportSessionId !== s.reportSessionId) continue;
          const gId = gudangFromSloc(ms.storageLocation ?? null);
          if (gId !== null) {
            const k = `${gId}_${ms.dateStr}`;
            globalWeightByGudangDate.set(
              k,
              (globalWeightByGudangDate.get(k) ?? 0) + Math.abs(ms.totalQuantity || 0)
            );
          }
        }
      }
    }

    // Identify local gudangs per date so overlapping global rows are excluded
    // (hanya jika upload lokal memang sesi tanggal tsb, atau bobotnya >= data global utk tanggal tsb)
    const localUploadsByDate = new Map<string, Set<number>>();
    const markLocalDate = (dStr: string, gId: number) => {
      if (!dStr) return;
      if (!localUploadsByDate.has(dStr)) localUploadsByDate.set(dStr, new Set<number>());
      localUploadsByDate.get(dStr)!.add(gId);
    };
    for (const s of sessions) {
      if (s.gudangId !== null && s.gudangId !== undefined) {
        if (isV2Stats(s.stats)) {
          const checkedDates = new Set<string>();
          for (const ms of s.movementSummaries) {
            if (!ms.dateStr || checkedDates.has(ms.dateStr)) continue;
            checkedDates.add(ms.dateStr);
            const winner = scopeDateWinners.get(`${s.gudangId}_${ms.dateStr}`);
            if (!winner || winner.reportSessionId !== s.reportSessionId) continue;
            const globalWt = globalWeightByGudangDate.get(`${s.gudangId}_${ms.dateStr}`) ?? 0;
            if (winner.isExactDate || winner.absWeight >= globalWt) {
              markLocalDate(ms.dateStr, s.gudangId);
            }
          }
        } else {
          markLocalDate(s.dateStr, s.gudangId);
        }
      }
    }

    // Pull legacy rawMovements ONLY for sessions predating v2 schema
    const legacyIds = sessions.filter((s) => !isV2Stats(s.stats)).map((s) => s.reportSessionId);
    const legacyRawMap = new Map<string, RawMovementRow[]>();
    if (legacyIds.length > 0) {
      const legacySessions = await prisma.reportSession.findMany({
        where: { reportSessionId: { in: legacyIds } },
        select: { reportSessionId: true, rawMovements: true },
      });
      for (const ls of legacySessions) {
        if (ls.rawMovements) {
          legacyRawMap.set(ls.reportSessionId, unpackCompactMovements(ls.rawMovements));
        }
      }
    }

    // Combine v2 MovementSummaries + legacy raw rows into date buckets
    type TrendCandidate = {
      dateStr: string;
      moveType: string;
      description: string;
      group: string;
      storageLocation?: string;
      userName?: string;
      quantity: number;
    };

    const candidates: TrendCandidate[] = [];
    const legacyRowsForDedup: any[] = [];

    for (const s of sessions) {
      const isGlobal = s.gudangId === null || s.gudangId === undefined;
      const scopeKey = String(s.gudangId ?? "global");

      if (isV2Stats(s.stats)) {
        for (const ms of s.movementSummaries) {
          const scopeDateKey = `${scopeKey}_${ms.dateStr}`;
          const winner = scopeDateWinners.get(scopeDateKey);
          if (!winner || winner.reportSessionId !== s.reportSessionId) continue;

          if (isGlobal) {
            const uploadSet = localUploadsByDate.get(ms.dateStr);
            if (uploadSet) {
              const slocGudang = gudangFromSloc(ms.storageLocation ?? null);
              if (slocGudang !== null && uploadSet.has(slocGudang)) continue;
            }
          } else if (!winner.isExactDate && !localUploadsByDate.get(ms.dateStr)?.has(s.gudangId!)) {
            // Baris susulan non-exact di sesi lokal lebih kecil dari data global hari tsb -> pakai data global
            continue;
          }

          candidates.push({
            dateStr: ms.dateStr,
            moveType: ms.moveType,
            description: ms.description,
            group: ms.group,
            storageLocation: ms.storageLocation || "",
            userName: ms.userGudang ? `GUDANG${ms.userGudang}` : "",
            quantity: ms.totalQuantity,
          });
        }
      } else {
        const raw = legacyRawMap.get(s.reportSessionId) || [];
        for (const m of raw) {
          const opDate = m.entryTime ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime) : m.dateStr;
          const sShift = m.shift || (m.entryTime ? getShiftFromTime(m.entryTime) : undefined);
          if (start && opDate && opDate < start) continue;
          if (end && opDate && opDate > end) continue;
          if (shiftNum && sShift !== shiftNum) continue;
          if (isGlobal) {
            const uploadSet = localUploadsByDate.get(opDate);
            if (uploadSet) {
              const slocGudang = gudangFromSloc(m.storageLocation ?? null);
              if (slocGudang !== null && uploadSet.has(slocGudang)) continue;
            }
          }
          legacyRowsForDedup.push({ ...m, dateStr: opDate, shift: sShift });
        }
      }
    }

    if (legacyRowsForDedup.length > 0) {
      const dedupedLegacy = deduplicateMovements(legacyRowsForDedup as RawMovementRow[]);
      const cleanLegacy = removeInternalTfSloc(
        dedupedLegacy.map((m) => ({
          ...m,
          storageLocation: m.storageLocation ?? undefined,
          userName: m.userName ?? undefined,
        }))
      );
      for (const m of cleanLegacy) {
        candidates.push({
          dateStr: m.dateStr,
          moveType: m.moveType,
          description: m.description,
          group: m.group,
          storageLocation: m.storageLocation || "",
          userName: m.userName || "",
          quantity: m.quantity,
        });
      }
    }

    let filtered = candidates;
    if (effectiveGudang !== null) {
      filtered = filterByGudang(filtered, effectiveGudang);
    } else if (isMerger) {
      filtered = filterByGudangList(filtered, ctx.mergerGudangIds!);
    }

    if (effectiveGudang !== null) {
      filtered = reclassify311(filtered, effectiveGudang);
    } else if (isMerger) {
      filtered = filtered.map((m) => {
        if (m.moveType !== "311" || m.group !== "Transfer") return m;
        return m.quantity < 0
          ? { ...m, description: "TF Sloc Out", group: "Keluar" }
          : { ...m, description: "TF Sloc In", group: "Masuk" };
      });
    }

    const map = new Map<string, { date: string; masuk: number; keluar: number }>();
    for (const m of filtered) {
      const date = m.dateStr;
      if (!date) continue;
      const e = map.get(date) || { date, masuk: 0, keluar: 0 };
      if (m.group === "Masuk") e.masuk += m.quantity;
      else if (m.group === "Keluar") e.keluar += Math.abs(m.quantity);
      map.set(date, e);
    }

    const result = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
    trendCache.set(cacheKey, { data: result, expiresAt: Date.now() + TREND_CACHE_TTL_MS });

    return NextResponse.json(result);
  } catch (error) {
    return respondError(error);
  }
}
