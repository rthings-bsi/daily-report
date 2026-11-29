/**
 * Backfill / compact script for legacy & pre-v2 sessions.
 *
 * Modes:
 *   npx tsx scripts/backfill-sessions.ts --dry-run            # inspect counts only
 *   npx tsx scripts/backfill-sessions.ts                      # migrate legacy Movement/Stock sessions -> v2 autosum
 *   npx tsx scripts/backfill-sessions.ts --compact            # ALSO compact existing v1 sessions (rich JSON -> v2 summaries)
 *   npx tsx scripts/backfill-sessions.ts --purge-legacy       # ALSO delete Movement[]/Stock[] rows
 */
import { PrismaClient } from '@prisma/client';
import {
  preparePreSummarizedUpload,
  serializeCompactMovements,
  serializeCompactStockCards,
  toDbMovementSummary,
  unpackCompactMovements,
  unpackStockCardsPayload,
  isV2Stats,
} from '../lib/aggregation';
import type { ProcessedMovement, ProcessedStock } from '../lib/excel-parser';
import { classifyBatch } from '../lib/gudang';

const prisma = new PrismaClient();

const DRY_RUN = process.argv.includes('--dry-run');
const COMPACT = process.argv.includes('--compact');
const PURGE_LEGACY = process.argv.includes('--purge-legacy');
const BATCH = 50;

async function main() {
  const allSessions = await prisma.reportSession.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      reportSessionId: true,
      label: true,
      stats: true,
      rawMovements: true,
      rawStocks: true,
      stockCards: true,
    },
  });

  const targetSessions = allSessions.filter((s) => {
    if (!s.stats || !s.rawMovements) return true;
    if (COMPACT && (!isV2Stats(s.stats) || s.rawStocks !== null)) return true;
    return false;
  });

  const mode = `${DRY_RUN ? 'DRY RUN' : 'WRITE'}${COMPACT ? ' + COMPACT' : ''}${PURGE_LEGACY ? ' + PURGE LEGACY' : ''}`;
  console.log(`[backfill] Found ${targetSessions.length} session(s) needing update (${mode})`);

  if (targetSessions.length === 0) {
    console.log('[backfill] Nothing to do.');
    return;
  }

  let ok = 0;
  let fail = 0;
  for (let i = 0; i < targetSessions.length; i += BATCH) {
    const slice = targetSessions.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (s) => {
        try {
          await migrateOne(s);
          ok += 1;
        } catch (e) {
          fail += 1;
          console.error(`[backfill] FAIL ${s.reportSessionId} "${s.label}":`, e);
        }
      }),
    );
    const done = Math.min(i + BATCH, targetSessions.length);
    console.log(`[backfill] progress: ${done}/${targetSessions.length} ok=${ok} fail=${fail}`);
  }

  console.log(`[backfill] DONE ok=${ok} fail=${fail}${DRY_RUN ? ' (no writes performed)' : ''}`);
}

async function migrateOne(session: {
  reportSessionId: string;
  label: string;
  stats: string | null;
  rawMovements: string | null;
  rawStocks: string | null;
  stockCards: string | null;
}): Promise<void> {
  const { reportSessionId, label } = session;

  let movements: ProcessedMovement[] = [];
  let stocks: ProcessedStock[] = [];
  const { stockCards } = unpackStockCardsPayload(session.stockCards);

  if (session.rawMovements) {
    const rawList = unpackCompactMovements(session.rawMovements);
    movements = rawList.map((m, idx) => ({
      movementId: `bf-${idx}`,
      postingDate: m.dateStr as unknown as Date,
      dateStr: m.dateStr,
      moveType: m.moveType,
      description: m.description,
      group: m.group as ProcessedMovement['group'],
      workCenter: m.workCenter ?? '',
      batch: m.batch ?? '',
      quantity: m.quantity,
      unitQuantity: m.unitQuantity || 0,
      userName: m.userName ?? '',
      storageLocation: m.storageLocation ?? '',
      color: m.color,
      movementStatus: classifyBatch(m.batch ?? ''),
      material: m.material ?? undefined,
      entryTime: m.entryTime ?? undefined,
      entryDate: m.entryDate ?? undefined,
      shift: (m.shift as 1 | 2 | 3) || undefined,
      customer: m.customer,
      totalCount: m.count ?? 1,
    }));
  } else {
    const movementRows = await prisma.movement.findMany({ where: { reportSessionId } });
    movements = movementRows.map((m) => ({
      movementId: m.movementId,
      postingDate: m.postingDate,
      dateStr: m.dateStr,
      moveType: m.moveType,
      description: m.description,
      group: m.group as ProcessedMovement['group'],
      workCenter: m.workCenter ?? '',
      batch: m.batch ?? '',
      quantity: m.quantity,
      unitQuantity: m.unitQuantity,
      userName: m.userName ?? '',
      storageLocation: m.storageLocation ?? '',
      color: m.color,
      movementStatus: classifyBatch(m.batch ?? ''),
      material: undefined,
    }));
  }

  if (session.rawStocks) {
    try {
      stocks = JSON.parse(session.rawStocks);
    } catch {
      stocks = [];
    }
  } else {
    const stockRows = await prisma.stock.findMany({ where: { reportSessionId } });
    stocks = stockRows.map((s) => ({
      status: s.material,
      sloc: s.sloc ?? '',
      quantity: s.unitQty,
      tonnage: s.weight,
    }));
  }

  const pre = preparePreSummarizedUpload({ movements, stocks, stockCards });

  if (DRY_RUN) {
    const oldBytes = (session.rawMovements?.length || 0) + (session.rawStocks?.length || 0) + (session.stockCards?.length || 0);
    const newRM = serializeCompactMovements(pre.detailMovements);
    const newSC = serializeCompactStockCards(pre.pipaNcCards, pre.customerStockSummaries);
    const newBytes = (newRM?.length || 0) + (newSC?.length || 0);
    console.log(
      `[dry-run] ${reportSessionId} "${label}" rawMoves=${movements.length} -> MS=${pre.movementSummaries.length} SS=${pre.stockSummaries.length} detail=${pre.detailMovements.length} (${Math.round(oldBytes / 1024)}KB -> ${Math.round(newBytes / 1024)}KB)`,
    );
    return;
  }

  await prisma.$transaction(async (tx) => {
    await tx.movementSummary.deleteMany({ where: { reportSessionId } });
    if (stocks.length > 0) {
      await tx.stockSummary.deleteMany({ where: { reportSessionId } });
      await tx.stockSummary.createMany({
        data: pre.stockSummaries.map((row) => ({ ...row, reportSessionId })),
      });
    }

    if (pre.movementSummaries.length > 0) {
      await tx.movementSummary.createMany({
        data: pre.movementSummaries.map((row) => ({ ...toDbMovementSummary(row), reportSessionId })),
      });
    }

    await tx.reportSession.update({
      where: { reportSessionId },
      data: {
        stats: JSON.stringify(pre.stats),
        rawMovements: serializeCompactMovements(pre.detailMovements),
        rawStocks: null,
        stockCards: serializeCompactStockCards(pre.pipaNcCards, pre.customerStockSummaries),
      },
    });

    if (PURGE_LEGACY) {
      await tx.movement.deleteMany({ where: { reportSessionId } });
      await tx.stock.deleteMany({ where: { reportSessionId } });
    }
  });
}

main()
  .catch((e) => {
    console.error('[backfill] FATAL:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
