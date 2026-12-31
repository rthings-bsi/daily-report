import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { ApiError, requirePermission, requireUserContext, respondError } from '@/lib/api-helpers';
import {
  listOfficialKpiDataManagerUsernames,
  resolveKpiAccessScope,
} from '@/lib/kpi-server';
import {
  isValidComplaintModule,
  KPI_COMPLAINT_MONTH_LABELS,
} from '@/lib/kpi-complaints';
import {
  listTxAccRecordsByOwners,
  resolveOfficialTxAccOwner,
} from '@/lib/kpi-transaction-accuracy-server';
import {
  listOtdRecordsByOwners,
  resolveOfficialOtdOwner,
} from '@/lib/kpi-on-time-delivery-server';

export const dynamic = 'force-dynamic';

export interface ComplaintSelectableItem {
  id: string;
  recordRef: string;
  title: string;
  subtitle: string;
  currentValue: string;
  suggestedField: string;
  gudangId: number | null;
}

const MAX_FETCH = 1000;
const MAX_RETURN = 500;

function matchesQuery(item: ComplaintSelectableItem, q: string): boolean {
  if (!q) return true;
  return [item.recordRef, item.title, item.subtitle, item.currentValue]
    .join(' ')
    .toLowerCase()
    .includes(q);
}

export async function GET(req: NextRequest) {
  const ctx = await requireUserContext();
  if (ctx instanceof NextResponse) return ctx;

  const permErr = requirePermission(ctx, 'kpi');
  if (permErr) return permErr;

  try {
    const { searchParams } = new URL(req.url);
    const moduleParam = searchParams.get('module');
    if (!isValidComplaintModule(moduleParam)) {
      throw new ApiError(400, 'Modul data pendukung tidak valid');
    }

    const year = parseInt(searchParams.get('year') ?? '', 10);
    if (!Number.isInteger(year) || year < 2020 || year > 2100) {
      throw new ApiError(400, 'Tahun periode tidak valid');
    }

    const monthParam = searchParams.get('month');
    let month: number | null = null;
    if (monthParam && monthParam !== 'all') {
      const m = parseInt(monthParam, 10);
      if (!Number.isInteger(m) || m < 1 || m > 12) {
        throw new ApiError(400, 'Bulan periode tidak valid');
      }
      month = m;
    }

    const q = (searchParams.get('q') ?? '').trim().toLowerCase();
    const scope = resolveKpiAccessScope(ctx);
    const gudangParam = searchParams.get('gudangId');
    let gudangFilter: number | null = null;
    if (gudangParam && gudangParam !== 'all') {
      const gid = parseInt(gudangParam, 10);
      if (Number.isInteger(gid) && gid >= 1 && gid <= 14) {
        if (!scope.isGlobal && scope.allowedGudangs && !scope.allowedGudangs.includes(gid)) {
          throw new ApiError(403, 'Forbidden: gudang di luar cakupan akses Anda');
        }
        gudangFilter = gid;
      }
    }

    const gudangWhere: Record<string, unknown> = {};
    if (gudangFilter !== null) {
      gudangWhere.gudangId = gudangFilter;
    } else if (!scope.isGlobal) {
      const allowed = scope.allowedGudangs ?? [];
      gudangWhere.gudangId = allowed.length === 1 ? allowed[0] : allowed.length > 1 ? { in: allowed } : -1;
    }

    const baseWhere: Record<string, unknown> = {
      year,
      ...(month !== null ? { month } : {}),
      ...gudangWhere,
    };

    const managers = await listOfficialKpiDataManagerUsernames(prisma);
    const requestedOwner = (searchParams.get('owner') ?? '').trim();
    const pinnedOwner =
      requestedOwner && (scope.isGlobal || managers.includes(requestedOwner))
        ? requestedOwner
        : null;
    const ownerWhere = pinnedOwner
      ? { uploadedBy: pinnedOwner }
      : managers.length > 0
        ? { uploadedBy: { in: managers } }
        : {};

    let items: ComplaintSelectableItem[] = [];
    let totalMatched = 0;

    if (moduleParam === 'change_batch') {
      const rows = await prisma.kpiChangeBatchRecord.findMany({
        where: { ...baseWhere, ...ownerWhere, isChangeBatch: true },
        orderBy: [{ postDate: 'desc' }, { createdAt: 'desc' }],
        take: MAX_FETCH,
      });
      items = rows.map((r) => ({
        id: r.id,
        recordRef: r.matDoc || r.material || r.postDate,
        title: `${r.matDoc || 'Mat Doc -'} · ${r.material || '-'}`,
        subtitle: `${r.postDate} · ${r.sloc || '-'} · ${r.fromBatch || '-'} -> ${r.toBatch || '-'}`,
        currentValue: r.isChangeBatch ? `Change Batch (${r.changeType})` : r.changeType || 'Normal',
        suggestedField: 'Status / Alasan Change Batch',
        gudangId: r.gudangId,
      }));
    } else if (moduleParam === 'slow_moving' || moduleParam === 'unfifo_rate') {
      const rows = await prisma.kpiSlowMovingRecord.findMany({
        where: {
          ...baseWhere,
          ...ownerWhere,
          ...(moduleParam === 'unfifo_rate' ? { unfifo: { not: '' } } : { pasm: 'SLOW' }),
        },
        orderBy: [{ month: 'desc' }, { stockEomKg: 'desc' }],
        take: MAX_FETCH,
      });
      items = rows.map((r) => ({
        id: r.id,
        recordRef: `${r.material}${r.batch ? ` / ${r.batch}` : ''}`,
        title: `${r.material}${r.batch ? ` · Batch ${r.batch}` : ''}`,
        subtitle: `${r.periodeLabel} · SLoc ${r.sloc} · ${r.stockEomKg} kg`,
        currentValue:
          moduleParam === 'unfifo_rate'
            ? `UNFIFO: ${r.unfifo || '-'}`
            : `PASM: ${r.pasm}${r.unfifo ? ` · ${r.unfifo}` : ''}`,
        suggestedField: moduleParam === 'unfifo_rate' ? 'Status UNFIFO' : 'Status PASM / Stok EOM',
        gudangId: r.gudangId,
      }));
    } else if (moduleParam === 'setl') {
      const rows = await prisma.kpiSetlRecord.findMany({
        where: { ...baseWhere, ...ownerWhere, isValid: false },
        orderBy: [{ postDate: 'desc' }, { createdAt: 'desc' }],
        take: MAX_FETCH,
      });
      items = rows.map((r) => ({
        id: r.id,
        recordRef: r.orderNo || `${r.postDate} / ${r.workCentre}`,
        title: `${r.orderNo || 'Order -'} · WC ${r.workCentre || '-'}`,
        subtitle: `${r.postDate} · MvT ${r.mvt || '-'} · SLoc ${r.sloc || '-'} · ${r.setlUser || '-'}`,
        currentValue: r.isValid ? 'Valid (Tepat Waktu)' : 'Tidak Valid (Terlambat)',
        suggestedField: 'Status Ketepatan SETL',
        gudangId: r.gudangId,
      }));
    } else if (moduleParam === 'downtime_supply') {
      const rows = await prisma.kpiDowntimeSupplyRecord.findMany({
        where: { ...baseWhere, ...ownerWhere, isOnTime: false },
        orderBy: [{ tanggal: 'desc' }, { createdAt: 'desc' }],
        take: MAX_FETCH,
      });
      items = rows.map((r) => ({
        id: r.id,
        recordRef: r.orderNo || `${r.tanggal} / ${r.machineCode}`,
        title: `${r.orderNo || 'Order -'} · Mesin ${r.machineCode || '-'}`,
        subtitle: `${r.tanggal} · ${r.materialCode || '-'} · ${r.customer || r.area || '-'}`,
        currentValue: r.isOnTime ? 'On Time' : `Tunggu ${r.tungguBahan} mnt`,
        suggestedField: 'Waktu Tunggu (menit)',
        gudangId: r.gudangId,
      }));
    } else if (moduleParam === 'pick_stage') {
      const rows = await prisma.kpiPickStageRecord.findMany({
        where: { ...baseWhere, ...ownerWhere, isAccurate: false },
        orderBy: [{ postDate: 'desc' }, { createdAt: 'desc' }],
        take: MAX_FETCH,
      });
      items = rows.map((r) => ({
        id: r.id,
        recordRef: r.deliveryNo || r.labelId || r.postDate,
        title: `DO ${r.deliveryNo || '-'} · Label ${r.labelId || '-'}`,
        subtitle: `${r.postDate} · SLoc ${r.sloc || '-'} · ${r.customer || r.material || '-'}`,
        currentValue: r.isAccurate ? 'Akurat' : `Gagal (${r.failReason})`,
        suggestedField: 'Status Akurasi / Label ID / SLoc',
        gudangId: r.gudangId,
      }));
    } else if (moduleParam === 'material_quality') {
      const rows = await prisma.kpiMaterialQualityRecord.findMany({
        where: { ...baseWhere, ...ownerWhere, isClosed: false },
        orderBy: [{ occDate: 'desc' }, { createdAt: 'desc' }],
        take: MAX_FETCH,
      });
      items = rows.map((r) => ({
        id: r.id,
        recordRef: r.ncrNo || r.ncrSeqNo || r.occDate,
        title: `${r.ncrNo || 'NCR -'} · ${r.customer || '-'}`,
        subtitle: `${r.occDate} · ${r.materialCode || '-'} · ${r.area || '-'}`,
        currentValue: r.statusClosing || (r.isClosed ? 'CLOSED' : 'OPEN'),
        suggestedField: 'Status Closing NCR',
        gudangId: r.gudangId,
      }));
    } else if (moduleParam === 'transaction_accuracy') {
      const allowedGudangs = !scope.isGlobal ? (scope.allowedGudangs ?? []) : [];
      const ownerTarget =
        pinnedOwner ||
        (await resolveOfficialTxAccOwner(prisma, {
          year,
          gudangId: gudangFilter ?? 0,
          gudangIds: gudangFilter === null && allowedGudangs.length > 0 ? allowedGudangs : undefined,
          managerUsernames: managers,
        }));
      if (ownerTarget) {
        const recs = await listTxAccRecordsByOwners(prisma, { owners: [ownerTarget], year });
        const collected: ComplaintSelectableItem[] = [];
        for (const rec of recs) {
          if (month !== null && rec.month !== month) continue;
          for (let idx = 0; idx < rec.failedRows.length; idx++) {
            const fr = rec.failedRows[idx];
            if (gudangFilter !== null && fr.gudangId !== gudangFilter) continue;
            if (
              gudangFilter === null &&
              !scope.isGlobal &&
              allowedGudangs.length > 0 &&
              (fr.gudangId === null || !allowedGudangs.includes(fr.gudangId))
            ) {
              continue;
            }
            collected.push({
              id: `${rec.year}-${rec.month}-${fr.matDoc}-${fr.matDocItem}-${idx}`,
              recordRef: fr.matDoc ? `${fr.matDoc}${fr.matDocItem ? `/${fr.matDocItem}` : ''}` : fr.postDate,
              title: `Mat Doc ${fr.matDoc || '-'} · MvT ${fr.mvt || '-'}`,
              subtitle: `${fr.postDate} · SLoc ${fr.sloc || '-'} · ${fr.material || '-'} · ${fr.userName || '-'}`,
              currentValue: `Unloading: ${fr.unloadingPoint || 'Kosong'}`,
              suggestedField: 'Unloading Point / Status Akurasi',
              gudangId: fr.gudangId,
            });
            if (collected.length >= MAX_FETCH) break;
          }
          if (collected.length >= MAX_FETCH) break;
        }
        items = collected;
      }
    } else if (moduleParam === 'on_time_delivery') {
      const ownerTarget =
        pinnedOwner ||
        (await resolveOfficialOtdOwner(prisma, { year, managerUsernames: managers }));
      if (ownerTarget) {
        const recs = await listOtdRecordsByOwners(prisma, { owners: [ownerTarget], year });
        for (const rec of recs) {
          for (const m of rec.months) {
            if (month !== null && m.month !== month) continue;
            if (
              m.delay === 0 &&
              m.judgeKosong === 0 &&
              m.gate131Delay === 0 &&
              m.gate131JudgeKosong === 0
            ) {
              continue;
            }
            const mLabel = KPI_COMPLAINT_MONTH_LABELS[m.month - 1] ?? `Bln ${m.month}`;
            items.push({
              id: `${rec.year}-${m.month}`,
              recordRef: `${mLabel} ${rec.year}`,
              title: `On Time Delivery · ${mLabel} ${rec.year}`,
              subtitle: `Total ${m.totalShipment} shipment · Gate 13.1: ${m.gate131Total}`,
              currentValue: `Ontime ${m.ontime} · Delay ${m.delay} · Kosong ${m.judgeKosong}`,
              suggestedField: 'Jumlah Ontime / Delay / Shipment',
              gudangId: null,
            });
          }
        }
      }
    }

    const matched = items.filter((item) => matchesQuery(item, q));
    totalMatched = matched.length;

    return NextResponse.json({
      items: matched.slice(0, MAX_RETURN),
      totalMatched,
      truncated: totalMatched > MAX_RETURN,
    });
  } catch (err) {
    return respondError(err);
  }
}
