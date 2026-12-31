import type { Prisma } from '@prisma/client';
import { invalidateKpiCaches, type PrismaLike } from './kpi-server';
import { listTxAccRecordsByOwners, txAccKey } from './kpi-transaction-accuracy-server';

export interface ApplyComplaintResult {
  applied: boolean;
  message: string;
}

interface ComplaintRowLike {
  id: string;
  module: string;
  year: number;
  month: number | null;
  gudangId: number | null;
  targetOwner: string | null;
  recordId: string;
  recordRef: string;
  currentValue: string;
  proposedValue: string;
}

function parseFirstNumber(text: string): number | null {
  const cleaned = text.replace(/,/g, '.').trim();
  if (!cleaned) return null;
  const m = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function isAffirmativeFix(proposed: string, positivePattern: RegExp): boolean {
  const p = proposed.trim();
  if (!p) return true;
  return positivePattern.test(p);
}

/**
 * Applies an approved KPI data complaint directly to the underlying source row.
 * Uses `recordId` when present for exact 1-to-1 matching, with safe fallback
 * matching by (year, month, gudangId, reference, currentValue) for older rows.
 */
export async function applyApprovedComplaint(
  client: PrismaLike,
  complaint: ComplaintRowLike
): Promise<ApplyComplaintResult> {
  const proposed = complaint.proposedValue.trim();
  const baseScope: Record<string, unknown> = {
    year: complaint.year,
    ...(complaint.month !== null ? { month: complaint.month } : {}),
    ...(complaint.gudangId !== null ? { gudangId: complaint.gudangId } : {}),
  };

  if (complaint.module === 'downtime_supply') {
    const parsedNum = parseFirstNumber(proposed);
    const nextTunggu =
      /on\s*time|normal|nol|hapus/i.test(proposed) || proposed === ''
        ? 0
        : parsedNum !== null && parsedNum >= 0
          ? parsedNum
          : null;

    if (nextTunggu === null) {
      return {
        applied: false,
        message: 'Disetujui, namun nilai usulan Downtime tidak berupa angka menit atau "On Time".',
      };
    }

    const nextIsOnTime = nextTunggu <= 0;
    let updatedCount = 0;

    if (complaint.recordId) {
      const res = await client.kpiDowntimeSupplyRecord.updateMany({
        where: { id: complaint.recordId },
        data: { tungguBahan: nextTunggu, isOnTime: nextIsOnTime },
      });
      updatedCount = res.count;
    }

    if (updatedCount === 0 && complaint.recordRef) {
      const currentNum = parseFirstNumber(complaint.currentValue);
      const res = await client.kpiDowntimeSupplyRecord.updateMany({
        where: {
          ...baseScope,
          orderNo: complaint.recordRef,
          ...(currentNum !== null ? { tungguBahan: currentNum } : {}),
        },
        data: { tungguBahan: nextTunggu, isOnTime: nextIsOnTime },
      });
      updatedCount = res.count;
    }

    if (updatedCount > 0) {
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data Downtime Supply diperbarui (${updatedCount} baris -> ${nextTunggu} mnt, ${nextIsOnTime ? 'On Time' : 'Downtime'}). Klik Sinkronkan scorecard bila perlu.`,
      };
    }
    return {
      applied: false,
      message: 'Disetujui, tetapi baris Downtime Supply terkait tidak ditemukan.',
    };
  }

  if (complaint.module === 'pick_stage') {
    const markAccurate = isAffirmativeFix(proposed, /akurat|ok|valid|benar|on\s*time|ya|1|true/i);
    const data = markAccurate
      ? { isAccurate: true, isSlocValid: true, hasLabelId: true, failReason: 'ok' }
      : { isAccurate: false, failReason: proposed.slice(0, 60) || 'manual_review' };

    let updatedCount = 0;
    if (complaint.recordId) {
      const res = await client.kpiPickStageRecord.updateMany({
        where: { id: complaint.recordId },
        data,
      });
      updatedCount = res.count;
    }
    if (updatedCount === 0 && complaint.recordRef) {
      const res = await client.kpiPickStageRecord.updateMany({
        where: {
          ...baseScope,
          OR: [{ deliveryNo: complaint.recordRef }, { labelId: complaint.recordRef }],
        },
        data,
      });
      updatedCount = res.count;
    }

    if (updatedCount > 0) {
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data Pick & Stage diperbarui (${updatedCount} baris -> ${markAccurate ? 'Akurat' : data.failReason}).`,
      };
    }
    return {
      applied: false,
      message: 'Disetujui, tetapi baris Pick & Stage terkait tidak ditemukan.',
    };
  }

  if (complaint.module === 'setl') {
    const markValid = isAffirmativeFix(proposed, /valid|tepat|on\s*time|ok|benar|ya|1|true/i);
    const markInvalid = /tidak|terlambat|late|invalid|false|0/i.test(proposed);
    const isValid = markInvalid ? false : markValid;

    let updatedCount = 0;
    if (complaint.recordId) {
      const res = await client.kpiSetlRecord.updateMany({
        where: { id: complaint.recordId },
        data: { isValid },
      });
      updatedCount = res.count;
    }
    if (updatedCount === 0 && complaint.recordRef) {
      const res = await client.kpiSetlRecord.updateMany({
        where: { ...baseScope, orderNo: complaint.recordRef },
        data: { isValid },
      });
      updatedCount = res.count;
    }

    if (updatedCount > 0) {
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data SETL Timeliness diperbarui (${updatedCount} baris -> ${isValid ? 'Valid' : 'Tidak Valid'}).`,
      };
    }
    return {
      applied: false,
      message: 'Disetujui, tetapi baris SETL terkait tidak ditemukan.',
    };
  }

  if (complaint.module === 'material_quality') {
    const nextStatus = proposed ? proposed.toUpperCase().slice(0, 40) : 'CLOSED';
    const isClosed = /clos|selesai|done|resolved/i.test(nextStatus);

    let updatedCount = 0;
    if (complaint.recordId) {
      const res = await client.kpiMaterialQualityRecord.updateMany({
        where: { id: complaint.recordId },
        data: { statusClosing: nextStatus, isClosed },
      });
      updatedCount = res.count;
    }
    if (updatedCount === 0 && complaint.recordRef) {
      const res = await client.kpiMaterialQualityRecord.updateMany({
        where: { ...baseScope, ncrNo: complaint.recordRef },
        data: { statusClosing: nextStatus, isClosed },
      });
      updatedCount = res.count;
    }

    if (updatedCount > 0) {
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data Material Quality (NCR) diperbarui (${updatedCount} baris -> ${nextStatus}).`,
      };
    }
    return {
      applied: false,
      message: 'Disetujui, tetapi baris NCR terkait tidak ditemukan.',
    };
  }

  if (complaint.module === 'change_batch') {
    const clearPenalty = isAffirmativeFix(proposed, /normal|bukan|tidak|ok|valid|false|0|hapus/i);
    const data: Prisma.KpiChangeBatchRecordUpdateManyMutationInput = clearPenalty
      ? { isChangeBatch: false, reasonText: proposed || 'Revisi disetujui' }
      : { reasonText: proposed };

    let updatedCount = 0;
    if (complaint.recordId) {
      const res = await client.kpiChangeBatchRecord.updateMany({
        where: { id: complaint.recordId },
        data,
      });
      updatedCount = res.count;
    }
    if (updatedCount === 0 && complaint.recordRef) {
      const res = await client.kpiChangeBatchRecord.updateMany({
        where: { ...baseScope, matDoc: complaint.recordRef },
        data,
      });
      updatedCount = res.count;
    }

    if (updatedCount > 0) {
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data Change Batch diperbarui (${updatedCount} baris).`,
      };
    }
    return {
      applied: false,
      message: 'Disetujui, tetapi baris Change Batch terkait tidak ditemukan.',
    };
  }

  if (complaint.module === 'unfifo_rate') {
    const clearUnfifo = isAffirmativeFix(proposed, /fifo|ok|normal|kosong|hapus|clear|-/i);
    const nextUnfifo = clearUnfifo ? '' : proposed.toUpperCase().slice(0, 40);

    let updatedCount = 0;
    if (complaint.recordId) {
      const res = await client.kpiSlowMovingRecord.updateMany({
        where: { id: complaint.recordId },
        data: { unfifo: nextUnfifo },
      });
      updatedCount = res.count;
    }
    if (updatedCount > 0) {
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data UNFIFO Rate diperbarui (${updatedCount} baris -> ${nextUnfifo || 'FIFO'}).`,
      };
    }
    return {
      applied: false,
      message: 'Disetujui, tetapi baris UNFIFO terkait tidak ditemukan (gunakan input dari tab Pilih dari Data).',
    };
  }

  if (complaint.module === 'slow_moving') {
    const parsedNum = parseFirstNumber(proposed);
    const data: Prisma.KpiSlowMovingRecordUpdateManyMutationInput = /fast|bukan|non|normal|hapus/i.test(proposed)
      ? { pasm: 'FAST' }
      : parsedNum !== null && parsedNum >= 0
        ? { stockEomKg: parsedNum }
        : { pasm: proposed.toUpperCase().slice(0, 40) || 'FAST' };

    let updatedCount = 0;
    if (complaint.recordId) {
      const res = await client.kpiSlowMovingRecord.updateMany({
        where: { id: complaint.recordId },
        data,
      });
      updatedCount = res.count;
    }
    if (updatedCount > 0) {
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data Slow Moving diperbarui (${updatedCount} baris).`,
      };
    }
    return {
      applied: false,
      message: 'Disetujui, tetapi baris Slow Moving terkait tidak ditemukan (gunakan input dari tab Pilih dari Data).',
    };
  }

  if (complaint.module === 'transaction_accuracy') {
    const owners = complaint.targetOwner ? [complaint.targetOwner] : undefined;
    const recs = await listTxAccRecordsByOwners(client, { owners, year: complaint.year });
    const [refDoc, refItem] = complaint.recordRef.split('/');

    for (const rec of recs) {
      if (complaint.month !== null && rec.month !== complaint.month) continue;
      const idx = rec.failedRows.findIndex((fr, rowIdx) => {
        if (complaint.recordId && `${rec.year}-${rec.month}-${fr.matDoc}-${fr.matDocItem}-${rowIdx}` === complaint.recordId) {
          return true;
        }
        return Boolean(refDoc && fr.matDoc === refDoc && (!refItem || fr.matDocItem === refItem));
      });
      if (idx === -1) continue;

      const removed = rec.failedRows[idx];
      const nextFailed = rec.failedRows.filter((_, i) => i !== idx);
      const nextDates = { ...rec.dates };
      const gKey = String(removed.gudangId ?? 0);
      if (nextDates[removed.postDate]?.[gKey]) {
        nextDates[removed.postDate] = {
          ...nextDates[removed.postDate],
          [gKey]: {
            ...nextDates[removed.postDate][gKey],
            failed: Math.max(0, nextDates[removed.postDate][gKey].failed - 1),
          },
        };
      }
      const key = txAccKey(rec.owner, rec.year, rec.month);
      await client.systemSetting.update({
        where: { key },
        data: {
          value: JSON.stringify({
            ...rec,
            dates: nextDates,
            failedRows: nextFailed,
            updatedAt: new Date().toISOString(),
          }),
        },
      });
      await invalidateKpiCaches(client);
      return {
        applied: true,
        message: `Data Transaction Accuracy diperbarui (Mat Doc ${removed.matDoc} dihapus dari daftar gagal).`,
      };
    }

    return {
      applied: false,
      message: 'Disetujui, tetapi baris Transaction Accuracy terkait tidak ditemukan.',
    };
  }

  return {
    applied: false,
    message: 'Disetujui. Untuk On Time Delivery (rekap bulanan multi-metrik), silakan perbarui atau upload ulang Excel di tab modul terkait.',
  };
}
