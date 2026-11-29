import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  preparePreSummarizedUpload,
  filterPreSummarizedByGudang,
  serializeCompactMovements,
  serializeCompactStockCards,
  toDbMovementSummary,
  PreSummarizedUploadPayload,
} from "@/lib/aggregation";
import { buildGudangWhere, requireUserContext, requirePermission, respondError } from "@/lib/api-helpers";
import { invalidateTrendCache } from "./trend/route";
import { invalidateAggregateCache } from "./aggregate/route";
import { invalidateRepairPackingCache } from "./repair-packing/route";

// GET /api/reports — list sessions visible to the caller
// Admin sees all; non-admin sees own gudang strictly.
export async function GET() {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const where = buildGudangWhere(ctx);

  const sessions = await prisma.reportSession.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      reportSessionId: true,
      label: true,
      dateStr: true,
      fileName: true,
      createdAt: true,
      gudangId: true,
      stats: true,
      _count: { select: { movements: true } },
    },
  });

  const result = sessions.map(({ stats, _count, gudangId, ...s }) => {
    let totalCount = _count.movements;
    if (stats) {
      try {
        const st = typeof stats === 'string' ? JSON.parse(stats) : stats;
        if (st && st.totalCount !== undefined) totalCount = st.totalCount;
      } catch {
        // Ignore parse error
      }
    }
    return {
      ...s,
      gudangId,
      totalCount,
    };
  });

  return NextResponse.json(result);
}

// POST /api/reports — create a new session, stamped with the caller's gudang
export async function POST(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permCheck = requirePermission(ctx, 'upload');
  if (permCheck) return permCheck;

  // Data baru = hasil lama basi. Buang cache aggregate & trend supaya tidak menampilkan angka lama.
  invalidateTrendCache();
  invalidateAggregateCache();
  invalidateRepairPackingCache();

  const body = await req.json();
  const { label, dateStr, fileName } = body;

  try {
    const isMerger = ctx.roleScope === 'merger' && !!ctx.mergerGudangIds && ctx.mergerGudangIds.length > 0;

    // Normalize both pre-summarized client uploads AND fallback raw uploads
    // through the exact same autosum + authorization pipeline.
    let pre: Omit<PreSummarizedUploadPayload, 'preSummarized'> = body.preSummarized
      ? {
          movementSummaries: Array.isArray(body.movementSummaries) ? body.movementSummaries : [],
          stockSummaries: Array.isArray(body.stockSummaries) ? body.stockSummaries : [],
          detailMovements: Array.isArray(body.detailMovements) ? body.detailMovements : [],
          pipaNcCards: Array.isArray(body.pipaNcCards) ? body.pipaNcCards : [],
          customerStockSummaries: Array.isArray(body.customerStockSummaries) ? body.customerStockSummaries : [],
          stats: body.stats,
        }
      : preparePreSummarizedUpload({
          movements: Array.isArray(body.movements) ? body.movements : [],
          stocks: Array.isArray(body.stocks) ? body.stocks : [],
          stockCards: Array.isArray(body.stockCards) ? body.stockCards : [],
        });

    // Enforce authorized gudang scoping server-side before saving
    if (!ctx.isAdmin && ctx.roleScope !== 'global') {
      if (isMerger) {
        pre = filterPreSummarizedByGudang(pre, ctx.mergerGudangIds!);
      } else if (ctx.gudangId) {
        pre = filterPreSummarizedByGudang(pre, [ctx.gudangId]);
      }
    }

    const {
      movementSummaries,
      stockSummaries,
      detailMovements,
      pipaNcCards,
      customerStockSummaries,
      stats,
    } = pre;

    const gudangId = isMerger
      ? (ctx.gudangId ?? ctx.mergerGudangIds![0] ?? null)
      : ctx.gudangId;
    const gudangIds = isMerger
      ? JSON.stringify(ctx.mergerGudangIds)
      : (ctx.gudangId ? JSON.stringify([ctx.gudangId]) : "[]");

    const reportSession = await prisma.reportSession.create({
      data: {
        label,
        dateStr,
        fileName: fileName ?? null,
        gudangId,
        gudangIds,
        stockCards: serializeCompactStockCards(pipaNcCards, customerStockSummaries),
        stats: JSON.stringify(stats),
        rawMovements: serializeCompactMovements(detailMovements),
        rawStocks: null, // Pre-summed into stockSummaries; never store raw stock rows
        movementSummaries: { create: movementSummaries.map(toDbMovementSummary) },
        stockSummaries: { create: stockSummaries },
      },
    });

    return NextResponse.json({
      reportSessionId: reportSession.reportSessionId,
      stats,
    });
  } catch (err) {
    return respondError(err);
  }
}

// DELETE /api/reports — bulk delete sessions (Both Admin and User)
// User can only delete their own gudang's sessions.
export async function DELETE(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  try {
    const body = await req.json();
    const { ids } = body as { ids: string[] };

    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json({ error: "Invalid IDs array" }, { status: 400 });
    }

    // Build safety constraints: non-admins can only delete sessions tied to their gudang
    const whereClause: any = {
      reportSessionId: { in: ids },
    };

    if (!ctx.isAdmin && ctx.roleScope !== 'global') {
      if (ctx.roleScope === 'merger' && ctx.mergerGudangIds && ctx.mergerGudangIds.length > 0) {
        whereClause.OR = [
          { gudangId: { in: ctx.mergerGudangIds } },
          ...ctx.mergerGudangIds.map((id) => ({ gudangIds: { contains: String(id) } })),
        ];
      } else {
        whereClause.gudangId = ctx.gudangId;
      }
    }

    // Execute bulk deletion directly in database
    const result = await prisma.reportSession.deleteMany({
      where: whereClause,
    });

    invalidateTrendCache();
    invalidateAggregateCache();
    invalidateRepairPackingCache();

    return NextResponse.json({ ok: true, deletedCount: result.count });
  } catch (err) {
    return respondError(err);
  }
}
