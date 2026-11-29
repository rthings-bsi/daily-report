import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { assertOwnsSession, requireUserContext, respondError } from "@/lib/api-helpers";
import { getShiftFromTime, getOperationalDateStr } from "@/lib/excel-parser";
import { invalidateRepairPackingCache } from "../repair-packing/route";
import { invalidateTrendCache } from "../trend/route";
import { invalidateAggregateCache } from "../aggregate/route";
import { classifyBatch } from "@/lib/gudang";
import {
  isV2Stats,
  stockSummariesToProcessedStocks,
  unpackCompactMovements,
  unpackStockCardsPayload,
} from "@/lib/aggregation";

export const dynamic = "force-dynamic";

// GET /api/reports/:reportSessionId?detail=true — load a specific session.
// Default (no ?detail=true): returns enriched summaries + Pipa NC / customer summaries only (lightweight).
// With ?detail=true: also returns unpacked detail movements for /inbound-destination & /outbound-destination.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ reportSessionId: string }> }
) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const detail = new URL(req.url).searchParams.get("detail") === "true";

  const { reportSessionId: id } = await params;

  try {
    await assertOwnsSession(ctx, id);
  } catch (err) {
    return respondError(err);
  }

  const report = await prisma.reportSession.findUnique({
    where: { reportSessionId: id },
    select: {
      reportSessionId: true,
      label: true,
      dateStr: true,
      fileName: true,
      createdAt: true,
      updatedAt: true,
      gudangId: true,
      gudangIds: true,
      stats: true,
      stockCards: true,
      rawMovements: detail,
      rawStocks: detail,
      movementSummaries: true,
      stockSummaries: true,
    },
  });

  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const {
    rawMovements: _rawMovements,
    rawStocks: _rawStocks,
    stockCards: _stockCards,
    ...rest
  } = report;

  const isV2 = isV2Stats(report.stats);
  const { stockCards, customerStockSummaries } = unpackStockCardsPayload(report.stockCards);

  // V2 movementSummaries already persist shift, storageLocation, userGudang,
  // fastCount, slowCount, fastWeight, slowWeight directly in DB columns.
  let enrichedSummaries = report.movementSummaries;

  // Legacy v1 enrichment fallback: hydrate Fast/Slow, shift & storageLocation only if session predates v2 schema
  if (!isV2 && report.movementSummaries.length > 0) {
    try {
      const legacyRaw = report.rawMovements
        ? report.rawMovements
        : (await prisma.reportSession.findUnique({ where: { reportSessionId: id }, select: { rawMovements: true } }))?.rawMovements;
      const rawList = legacyRaw ? unpackCompactMovements(legacyRaw) : [];
      if (rawList.length > 0) {
        const breakdownMap = new Map<string, { fastCount: number; slowCount: number; fastWeight: number; slowWeight: number }>();
        for (const m of rawList) {
          const dStr = m.dateStr || "";
          const key = `${dStr}|${m.moveType}|${m.workCenter || ""}|${m.group}|${m.color}`;
          const status = classifyBatch(m.batch || "");
          const entry = breakdownMap.get(key) || { fastCount: 0, slowCount: 0, fastWeight: 0, slowWeight: 0 };
          const w = Math.abs(m.quantity || 0);
          if (status === "Fast") {
            entry.fastCount += 1;
            entry.fastWeight += w;
          } else if (status === "Slow") {
            entry.slowCount += 1;
            entry.slowWeight += w;
          }
          breakdownMap.set(key, entry);
        }
        enrichedSummaries = report.movementSummaries.map((s) => {
          const key = `${s.dateStr}|${s.moveType}|${s.workCenter || ""}|${s.group}|${s.color}`;
          const b = breakdownMap.get(key);
          return {
            ...s,
            fastCount: b?.fastCount ?? s.fastCount ?? 0,
            slowCount: b?.slowCount ?? s.slowCount ?? 0,
            fastWeight: b?.fastWeight ?? s.fastWeight ?? 0,
            slowWeight: b?.slowWeight ?? s.slowWeight ?? 0,
          };
        });
      }
    } catch (e) {
      console.error("Failed enriching legacy movementSummaries:", e);
    }
  }

  let stats: Record<string, unknown> | null = null;
  if (report.stats) {
    try {
      stats = JSON.parse(report.stats);
    } catch {
      stats = null;
    }
  }

  let movements: any[] = [];
  if (detail && report.rawMovements) {
    const rawList = unpackCompactMovements(report.rawMovements);
    movements = rawList.map((m, idx) => {
      const opDate = m.entryTime ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime) : m.dateStr;
      const mShift = m.shift || (m.entryTime ? getShiftFromTime(m.entryTime) : undefined);
      return {
        movementId: `move-${idx}`,
        postingDate: opDate,
        dateStr: opDate,
        moveType: m.moveType,
        description: m.description,
        material: m.material || undefined,
        workCenter: m.workCenter || "",
        batch: m.batch || "",
        quantity: m.quantity,
        unitQuantity: m.unitQuantity || 0,
        userName: m.userName || "",
        storageLocation: m.storageLocation || "",
        group: m.group,
        color: m.color,
        movementStatus: classifyBatch(m.batch || ""),
        entryTime: m.entryTime || undefined,
        entryDate: m.entryDate || undefined,
        shift: mShift,
        customer: m.customer,
        userGudang: m.userGudang,
        count: m.count ?? 1,
      };
    });
  } else if (detail && !report.rawMovements && !isV2) {
    // Very old legacy session stored in Movement/Stock relational rows
    const legacy = await prisma.reportSession.findUnique({
      where: { reportSessionId: id },
      select: { movements: true, stocks: true },
    });
    if (legacy) {
      movements = legacy.movements.map((m) => ({
        movementId: m.movementId,
        postingDate: m.postingDate.toISOString(),
        dateStr: m.dateStr,
        moveType: m.moveType,
        description: m.description,
        workCenter: m.workCenter,
        batch: m.batch,
        storageLocation: m.storageLocation,
        quantity: m.quantity,
        unitQuantity: m.unitQuantity,
        group: m.group,
        color: m.color,
        userName: m.userName,
        movementStatus: classifyBatch(m.batch || ""),
        count: 1,
      }));
    }
  }

  let stocks: any[] = [];
  if (report.rawStocks) {
    try {
      stocks = JSON.parse(report.rawStocks);
    } catch {
      stocks = [];
    }
  } else if (report.stockSummaries.length > 0) {
    stocks = stockSummariesToProcessedStocks(report.stockSummaries);
  }

  return NextResponse.json({
    ...rest,
    movements,
    movementSummaries: enrichedSummaries,
    stockSummaries: report.stockSummaries,
    stocks,
    stockCards,
    customerStockSummaries,
    ...(stats ? { stats } : {}),
  });
}

// DELETE /api/reports/:reportSessionId — delete a session
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ reportSessionId: string }> }
) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const { reportSessionId: id } = await params;

  try {
    await assertOwnsSession(ctx, id);
    await prisma.reportSession.delete({ where: { reportSessionId: id } });
    invalidateRepairPackingCache();
    invalidateTrendCache();
    invalidateAggregateCache();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return respondError(err);
  }
}
