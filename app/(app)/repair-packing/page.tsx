'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AnimatePresence, motion } from 'framer-motion';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Filter,
  Loader2,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { GUDANG_LIST } from '@/lib/gudang';
import { PageHeader } from '@/components/PageHeader';
import { useTheme } from '@/components/ThemeProvider';
import { copyDashboardToClipboard } from '@/lib/clipboard-capture';
import {
  calculateRepairPackingMetrics,
  formatRepairQty,
  type DailyTrendItem,
  type MoveTypeBreakdownItem,
  type RepairPackingItem,
  type RepairPackingMetrics,
  type RepairUnitMode,
  type WorkCenterBreakdownItem,
} from '@/lib/repair-packing';
import { RepairPackingChartsPanel } from '@/components/repair-packing/RepairPackingChartsPanel';
import { RepairPackingBreakdownSection } from '@/components/repair-packing/RepairPackingBreakdownSection';

const getTodayIso = () => new Date().toLocaleDateString('en-CA');

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().split('T')[0];
}

const EMPTY_METRICS: RepairPackingMetrics = {
  totalRecords: 0,
  totalPcsIn: 0,
  totalKgIn: 0,
  totalTonIn: 0,
  totalPcsOut: 0,
  totalKgOut: 0,
  totalTonOut: 0,
  netPcs: 0,
  netTon: 0,
  ratioPct: 0,
};

interface ExtendedUserScope {
  role?: string | null;
  gudangId?: number | null;
  roleScope?: string | null;
  mergerGudangIds?: number[];
  permissions?: string[];
}

export default function RepairPackingPage() {
  const { data: authSession, status } = useSession();
  const { isDark } = useTheme();
  const router = useRouter();
  const contentRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [unitMode, setUnitMode] = useState<RepairUnitMode>('TON');

  const [rawItems, setRawItems] = useState<RepairPackingItem[]>([]);
  const [trendRawItems, setTrendRawItems] = useState<RepairPackingItem[]>([]);
  const [serverWorkCenters, setServerWorkCenters] = useState<string[]>([]);

  const [selectedGudang, setSelectedGudang] = useState<number | null>(null);
  const [startDate, setStartDate] = useState<string>(() => getTodayIso());
  const [endDate, setEndDate] = useState<string>(() => getTodayIso());
  const [datePreset, setDatePreset] = useState<'today' | '7d' | '30d' | 'all'>('today');
  const [selectedShift, setSelectedShift] = useState<number | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'PACKING' | 'REPAIR'>('ALL');
  const [workCenterFilter, setWorkCenterFilter] = useState<string>('');
  const [moveTypeFilter, setMoveTypeFilter] = useState<string>('');

  const [copyStatus, setCopyStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [copyErrorMessage, setCopyErrorMessage] = useState('');
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [capturedImageUrl, setCapturedImageUrl] = useState<string | null>(null);
  const [modalCopied, setModalCopied] = useState(false);

  const sessionUser = authSession?.user as ExtendedUserScope | undefined;
  const isAdmin = sessionUser?.role === 'admin';
  const isMerger = sessionUser?.roleScope === 'merger';
  const mergerGudangIds = useMemo(
    () => (Array.isArray(sessionUser?.mergerGudangIds) ? sessionUser.mergerGudangIds : []),
    [sessionUser?.mergerGudangIds]
  );
  const canFilterGudang = isAdmin || sessionUser?.roleScope === 'global' || isMerger;
  const userPerms = useMemo(() => sessionUser?.permissions ?? [], [sessionUser?.permissions]);
  const hasAccess = isAdmin || userPerms.includes('repair-packing');

  const gudangLabel = selectedGudang
    ? `Gudang ${selectedGudang}`
    : isMerger
    ? `Merger (${mergerGudangIds.join(', ')})`
    : sessionUser?.gudangId
    ? `Gudang ${sessionUser.gudangId}`
    : 'Semua Gudang';

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
    } else if (status === 'authenticated' && !hasAccess) {
      router.push('/');
    }
  }, [status, hasAccess, router]);

  useEffect(() => {
    if (sessionUser && !isAdmin && !isMerger && sessionUser.gudangId) {
      setSelectedGudang(sessionUser.gudangId);
    }
  }, [sessionUser, isAdmin, isMerger]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    if (filterOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [filterOpen]);

  const applyPreset = useCallback((preset: 'today' | '7d' | '30d' | 'all') => {
    setDatePreset(preset);
    const now = new Date();
    const toIso = (d: Date) => d.toLocaleDateString('en-CA');

    if (preset === 'today') {
      const today = toIso(now);
      setStartDate(today);
      setEndDate(today);
    } else if (preset === '7d') {
      const past = new Date();
      past.setDate(past.getDate() - 6);
      setStartDate(toIso(past));
      setEndDate(toIso(now));
    } else if (preset === '30d') {
      const past = new Date();
      past.setDate(past.getDate() - 29);
      setStartDate(toIso(past));
      setEndDate(toIso(now));
    } else {
      setStartDate('');
      setEndDate('');
    }
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedGudang) params.set('gudangId', String(selectedGudang));
      if (startDate) params.set('start', startDate);
      if (endDate) params.set('end', endDate);
      params.set('includeItems', 'true');

      const res = await fetch(`/api/reports/repair-packing?${params.toString()}`);
      if (!res.ok) throw new Error('Gagal mengambil data transaksi repair & packing');

      const data = await res.json();
      setRawItems(data.items || []);
      setTrendRawItems(data.trendItems || []);
      if (Array.isArray(data.availableWorkCenters)) {
        setServerWorkCenters(data.availableWorkCenters);
      }
    } catch {
      // silent fallback keeps previous UI state intact
    } finally {
      setLoading(false);
    }
  }, [selectedGudang, startDate, endDate]);

  useEffect(() => {
    if (status === 'authenticated' && hasAccess) {
      fetchData();
    }
  }, [status, hasAccess, fetchData]);

  const {
    filteredItems,
    metrics,
    byWorkCenter,
    byMoveType,
    dailyTrend,
    trendTotals,
    availableWorkCenters,
  } = useMemo(() => {
    if (!rawItems.length && !trendRawItems.length) {
      return {
        filteredItems: [] as RepairPackingItem[],
        metrics: EMPTY_METRICS,
        byWorkCenter: [] as WorkCenterBreakdownItem[],
        byMoveType: [] as MoveTypeBreakdownItem[],
        dailyTrend: [] as DailyTrendItem[],
        trendTotals: { totalMasuk: 0, totalKeluar: 0, net: 0 },
        availableWorkCenters: serverWorkCenters,
      };
    }

    const matchItem = (item: RepairPackingItem) => {
      if (selectedShift !== null && item.shift !== selectedShift) return false;
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (workCenterFilter && item.workCenter.toLowerCase() !== workCenterFilter.toLowerCase()) return false;
      if (moveTypeFilter && item.moveType !== moveTypeFilter) return false;
      return true;
    };

    const filtered = rawItems.filter(matchItem);
    const calculated = calculateRepairPackingMetrics(filtered);

    const trendFiltered = trendRawItems.filter(matchItem);
    const todayStr = getTodayIso();
    const refEnd =
      endDate ||
      (trendRawItems.length > 0
        ? trendRawItems[0].operationalDate > todayStr || trendRawItems[0].operationalDate < addDays(todayStr, -7)
          ? trendRawItems[0].operationalDate
          : todayStr
        : todayStr);
    const refStart = addDays(refEnd, -6);

    const trendAcc = new Map<string, { masuk: number; keluar: number }>();
    for (const item of trendFiltered) {
      const isMasuk = item.group === 'Masuk' || item.moveType === '101' || item.moveType === '262';
      const val = unitMode === 'TON' ? Math.abs(item.quantity) / 1000 : Math.abs(item.unitQuantity);
      const bucket = trendAcc.get(item.operationalDate) || { masuk: 0, keluar: 0 };
      if (isMasuk) bucket.masuk += val;
      else bucket.keluar += val;
      trendAcc.set(item.operationalDate, bucket);
    }

    const fullDailyTrend: DailyTrendItem[] = [];
    for (let i = 0; i < 7; i++) {
      const dStr = addDays(refStart, i);
      const bucket = trendAcc.get(dStr) || { masuk: 0, keluar: 0 };
      fullDailyTrend.push({
        date: dStr,
        masuk: bucket.masuk,
        keluar: bucket.keluar,
        net: bucket.masuk - bucket.keluar,
      });
    }

    const totalMasuk = fullDailyTrend.reduce((sum, d) => sum + d.masuk, 0);
    const totalKeluar = fullDailyTrend.reduce((sum, d) => sum + d.keluar, 0);

    const wcSet = new Set<string>(serverWorkCenters);
    rawItems.forEach((i) => {
      if (i.workCenter) wcSet.add(i.workCenter);
    });
    trendRawItems.forEach((i) => {
      if (i.workCenter) wcSet.add(i.workCenter);
    });

    return {
      filteredItems: filtered,
      metrics: calculated.metrics,
      byWorkCenter: calculated.byWorkCenter,
      byMoveType: calculated.byMoveType,
      dailyTrend: fullDailyTrend,
      trendTotals: { totalMasuk, totalKeluar, net: totalMasuk - totalKeluar },
      availableWorkCenters: Array.from(wcSet).sort(),
    };
  }, [
    rawItems,
    trendRawItems,
    selectedShift,
    categoryFilter,
    workCenterFilter,
    moveTypeFilter,
    serverWorkCenters,
    endDate,
    unitMode,
  ]);

  const secondaryStats = useMemo(() => {
    const packing = byWorkCenter.filter((wc) => wc.category === 'PACKING');
    const repair = byWorkCenter.filter((wc) => wc.category === 'REPAIR');
    const mvt101 = byMoveType.find((m) => m.moveType === '101');
    const mvt261 = byMoveType.find((m) => m.moveType === '261');
    const returnMvts = byMoveType.filter((m) => m.moveType === '262' || m.moveType === '102');

    return {
      packingTon: packing.reduce((s, wc) => s + wc.tonIn + wc.tonOut, 0),
      packingPcs: packing.reduce((s, wc) => s + wc.pcsIn + wc.pcsOut, 0),
      repairTon: repair.reduce((s, wc) => s + wc.tonIn + wc.tonOut, 0),
      repairPcs: repair.reduce((s, wc) => s + wc.pcsIn + wc.pcsOut, 0),
      gr101Ton: mvt101?.ton || 0,
      gr101Pcs: mvt101?.pcs || 0,
      gi261Ton: mvt261?.ton || 0,
      gi261Pcs: mvt261?.pcs || 0,
      returnTon: returnMvts.reduce((s, m) => s + m.ton, 0),
      returnPcs: returnMvts.reduce((s, m) => s + m.pcs, 0),
    };
  }, [byWorkCenter, byMoveType]);

  const trendRangeStr = useMemo(() => {
    if (!dailyTrend.length) return '7 Hari Terakhir';
    const first = dailyTrend[0].date.split('-').reverse().join('/');
    const last = dailyTrend[dailyTrend.length - 1].date.split('-').reverse().join('/');
    return `${first} - ${last}`;
  }, [dailyTrend]);

  const isDefaultDate = datePreset === 'today';
  const activeFilterCount =
    (selectedGudang ? 1 : 0) +
    (!isDefaultDate ? 1 : 0) +
    (selectedShift !== null ? 1 : 0) +
    (categoryFilter !== 'ALL' ? 1 : 0) +
    (workCenterFilter ? 1 : 0) +
    (moveTypeFilter ? 1 : 0);

  const focusedDateStr = startDate && startDate === endDate && datePreset === 'all' ? startDate : undefined;

  const resetAllFilters = useCallback(() => {
    setSelectedGudang(null);
    applyPreset('today');
    setSelectedShift(null);
    setCategoryFilter('ALL');
    setWorkCenterFilter('');
    setMoveTypeFilter('');
  }, [applyPreset]);

  const handleSelectChartDate = useCallback(
    (dateStr: string) => {
      if (startDate === dateStr && endDate === dateStr && datePreset === 'all') {
        applyPreset('7d');
      } else {
        setStartDate(dateStr);
        setEndDate(dateStr);
        setDatePreset('all');
      }
    },
    [startDate, endDate, datePreset, applyPreset]
  );

  const handleCopyDashboard = async () => {
    if (!contentRef.current || copyStatus === 'loading') return;
    setCopyStatus('loading');
    setCopyErrorMessage('');

    const dateRangeLabel =
      startDate || endDate
        ? `Periode: ${startDate || 'Awal'} s/d ${endDate || 'Akhir'}`
        : 'Data Pergerakan Terkini';

    const res = await copyDashboardToClipboard(contentRef.current, {
      headerTitle: `Repair & Packing Dashboard - ${gudangLabel}`,
      headerSubtitle: dateRangeLabel,
    });

    if (res.success) {
      setCopyStatus('success');
      setTimeout(() => setCopyStatus('idle'), 2500);
    } else if (res.dataUrl) {
      setCapturedImageUrl(res.dataUrl);
      setPreviewModalOpen(true);
      setCopyStatus('idle');
    } else {
      setCopyStatus('error');
      setCopyErrorMessage(res.error || 'Gagal menyalin');
      setTimeout(() => setCopyStatus('idle'), 3500);
    }
  };

  const handleCopyFromModal = async () => {
    if (!capturedImageUrl) return;
    try {
      const res = await fetch(capturedImageUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setModalCopied(true);
      setTimeout(() => {
        setModalCopied(false);
        setPreviewModalOpen(false);
        setCopyStatus('success');
        setTimeout(() => setCopyStatus('idle'), 2500);
      }, 1000);
    } catch {
      alert('Izin clipboard browser ditolak. Klik kanan gambar lalu pilih "Copy Image".');
    }
  };

  const handleDownloadFromModal = () => {
    if (!capturedImageUrl) return;
    const a = document.createElement('a');
    a.href = capturedImageUrl;
    a.download = `repair-packing-dashboard-${getTodayIso()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleExportExcel = () => {
    if (filteredItems.length === 0) {
      alert('Tidak ada data transaksi yang dapat diekspor');
      return;
    }
    setExporting(true);
    try {
      const rows = filteredItems.map((item, idx) => ({
        No: idx + 1,
        'Tanggal Operasional': item.operationalDate,
        'Tanggal Entry': item.entryDate || '',
        'Jam Entry': item.entryTime || '',
        Shift: item.shift ? `Shift ${item.shift}` : '',
        Kategori: item.category,
        'Work Center': item.workCenter,
        'Mvt Type': item.moveType,
        'Deskripsi Mutasi': item.description,
        Grup: item.group,
        Material: item.material,
        Batch: item.batch,
        SLoc: item.storageLocation,
        'Qty (PCS)': item.unitQuantity,
        'Berat (KG)': item.quantity,
        'Tonase (Ton)': parseFloat((Math.abs(item.quantity) / 1000).toFixed(3)),
        Operator: item.userName,
      }));

      const worksheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Repair & Packing');

      const dateTag = startDate && endDate ? `${startDate}_sd_${endDate}` : 'all';
      XLSX.writeFile(workbook, `Report_Repair_Packing_${dateTag}_${Date.now()}.xlsx`);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Terjadi kesalahan saat mengekspor Excel');
    } finally {
      setExporting(false);
    }
  };

  if (status === 'authenticated' && !hasAccess) {
    return null;
  }

  const periodSubtitle =
    datePreset === 'today'
      ? `Hari ini (${startDate.split('-').reverse().join('/')})`
      : datePreset === '7d'
      ? '7 Hari Terakhir'
      : datePreset === '30d'
      ? '30 Hari Terakhir'
      : startDate || endDate
      ? `Periode ${startDate || 'Awal'} s/d ${endDate || 'Akhir'}`
      : 'Semua Periode';

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)] font-sans transition-colors duration-200">
      <PageHeader
        icon={Wrench}
        title="Repair & Packing"
        subtitle="Dashboard lini repair & packing SPINDO"
        className="print:hidden"
      >
        {/* ─── Collapsible Neumorphic Filter Control ─── */}
        <div ref={filterRef} className="relative">
          <button
            type="button"
            onClick={() => setFilterOpen(!filterOpen)}
            className={cn(
              'h-9 px-3.5 inline-flex items-center gap-1.5 rounded-xl text-[12px] font-bold transition-neu cursor-pointer',
              activeFilterCount > 0 ? 'neu-btn-primary' : 'neu-btn text-[var(--neu-text-secondary)]'
            )}
            title="Filter Data"
          >
            <Filter size={13} strokeWidth={2.2} className="shrink-0" />
            <span className="hidden lg:inline">Filter</span>
            {activeFilterCount > 0 && (
              <span className="w-4 h-4 rounded-full bg-white/25 flex items-center justify-center font-mono text-[9.5px] font-bold">
                {activeFilterCount}
              </span>
            )}
          </button>

          {filterOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setFilterOpen(false)} />
              <div className="absolute right-0 top-full mt-2.5 z-50 neu-float p-4 min-w-[300px] max-w-[340px] space-y-3.5">
                <p className="font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                  Filter Parameter
                </p>

                {canFilterGudang && (
                  <div>
                    <label className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] mb-1.5 block">
                      Gudang
                    </label>
                    <select
                      value={selectedGudang || ''}
                      onChange={(e) => setSelectedGudang(e.target.value ? parseInt(e.target.value, 10) : null)}
                      className="neu-input w-full h-9 text-[12px] font-semibold rounded-xl px-3 cursor-pointer"
                    >
                      <option value="">{isMerger ? 'Semua Gudang Terhubung' : 'Semua Gudang'}</option>
                      {(isMerger
                        ? GUDANG_LIST.filter((g) => mergerGudangIds.includes(g.gudangId))
                        : GUDANG_LIST
                      ).map((g) => (
                        <option key={g.gudangId} value={g.gudangId}>
                          {g.name} ({g.prefix})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] mb-1.5 block">
                    Rentang Tanggal
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value);
                        setDatePreset('all');
                      }}
                      className="neu-input flex-1 h-9 text-[11px] font-mono font-medium rounded-xl px-2.5"
                    />
                    <span className="text-xs text-[var(--neu-text-muted)] font-bold">-</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => {
                        setEndDate(e.target.value);
                        setDatePreset('all');
                      }}
                      className="neu-input flex-1 h-9 text-[11px] font-mono font-medium rounded-xl px-2.5"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] block">
                      Shift Kerja
                    </label>
                    <span className="font-mono text-[9.5px] text-[var(--neu-text-muted)]">Entered at (SAP)</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 neu-inset-sm rounded-xl">
                    <button
                      type="button"
                      onClick={() => setSelectedShift(null)}
                      className={cn(
                        'h-7 rounded-lg text-[11px] font-bold transition-neu cursor-pointer',
                        selectedShift === null
                          ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                          : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                      )}
                    >
                      Semua
                    </button>
                    {[1, 2, 3].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSelectedShift(s)}
                        className={cn(
                          'h-7 rounded-lg text-[11px] font-bold transition-neu cursor-pointer',
                          selectedShift === s
                            ? 'neu-btn-primary'
                            : 'text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)]'
                        )}
                      >
                        S{s}
                      </button>
                    ))}
                  </div>
                </div>

                {availableWorkCenters.length > 0 && (
                  <div>
                    <label className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] mb-1.5 block">
                      Work Center
                    </label>
                    <select
                      value={workCenterFilter}
                      onChange={(e) => setWorkCenterFilter(e.target.value)}
                      className="neu-input w-full h-9 text-[12px] font-semibold rounded-xl px-3 cursor-pointer"
                    >
                      <option value="">Semua Work Center</option>
                      {availableWorkCenters.map((wc) => (
                        <option key={wc} value={wc}>
                          {wc}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      resetAllFilters();
                      setFilterOpen(false);
                    }}
                    className="w-full h-8.5 text-[11.5px] font-bold text-[var(--neu-red)] neu-btn rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <X size={12} strokeWidth={2.5} /> Reset Filter
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* ─── Header Action Buttons (Matches Main Dashboard) ─── */}
        <div className="flex items-center gap-2">
          {/* Inline Unit Switcher */}
          <div className="flex neu-inset-sm rounded-xl p-1 font-mono">
            {(['TON', 'PCS'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUnitMode(u)}
                className={cn(
                  'h-7 px-2.5 rounded-lg text-[11px] font-bold transition-neu cursor-pointer',
                  unitMode === u
                    ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                    : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                )}
                title={`Tampilkan metrik dalam satuan ${u}`}
              >
                {u}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="h-9 px-3 rounded-xl text-[12px] font-bold transition-neu flex items-center gap-1.5 neu-btn text-[var(--neu-green)] disabled:opacity-50 cursor-pointer"
            title="Download laporan Excel"
          >
            <Download size={13} strokeWidth={2.2} />
            <span className="hidden sm:inline">{exporting ? '...' : 'Excel'}</span>
          </button>

          <button
            type="button"
            onClick={fetchData}
            disabled={loading}
            className="h-9 w-9 rounded-xl text-[12px] font-bold transition-neu flex items-center justify-center neu-btn text-[var(--neu-text-secondary)] disabled:opacity-50 cursor-pointer"
            title="Muat ulang data"
            aria-label="Muat ulang data"
          >
            <RefreshCw size={13} strokeWidth={2.2} className={loading ? 'animate-spin' : ''} />
          </button>

          <button
            type="button"
            onClick={handleCopyDashboard}
            disabled={copyStatus === 'loading'}
            className={cn(
              'h-9 px-3.5 rounded-xl text-[12px] font-bold transition-neu flex items-center gap-1.5 cursor-pointer',
              copyStatus === 'success'
                ? 'neu-inset-sm text-[var(--neu-green)]'
                : copyStatus === 'error'
                ? 'neu-inset-sm text-[var(--neu-red)]'
                : 'neu-btn-primary'
            )}
            title="Salin grafik dashboard ke clipboard (Ctrl+V)"
          >
            {copyStatus === 'loading' ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span className="hidden md:inline">Mengambil...</span>
              </>
            ) : copyStatus === 'success' ? (
              <>
                <Check size={13} strokeWidth={2.5} />
                <span>Tersalin!</span>
              </>
            ) : copyStatus === 'error' ? (
              <>
                <AlertCircle size={13} />
                <span title={copyErrorMessage}>Gagal</span>
              </>
            ) : (
              <>
                <Copy size={13} strokeWidth={2.2} />
                <span className="hidden sm:inline">Salin Grafik</span>
              </>
            )}
          </button>
        </div>
      </PageHeader>

      {/* ─── Executive 4-Block Unified Layout ─── */}
      <div ref={contentRef} className="max-w-[1700px] mx-auto px-3 sm:px-5 lg:px-6 py-5 sm:py-7">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.2 }}
          className="flex flex-col gap-5 pb-10"
        >
          {/* ─── Block 1: Unified Executive Summary Panel ─── */}
          <section className="neu-card overflow-hidden" data-purpose="dashboard-hero-header">
            {/* Row A: Header Band */}
            <div className="px-5 py-4 sm:px-6 border-b border-[var(--neu-divider)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center font-mono font-extrabold text-xs shrink-0">
                  {selectedGudang
                    ? `G${selectedGudang}`
                    : isMerger
                    ? 'MG'
                    : sessionUser?.gudangId
                    ? `G${sessionUser.gudangId}`
                    : 'RP'}
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="text-[18px] sm:text-[20px] font-extrabold tracking-tight text-[var(--neu-text)] leading-tight">
                      Repair &amp; Packing Dashboard
                    </h1>
                    <span className="neu-chip">{gudangLabel.toUpperCase()}</span>
                  </div>
                  <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
                    {periodSubtitle}
                    {selectedShift !== null ? ` · Shift ${selectedShift}` : ''} · Monitoring GI (261) &amp; GR (101)
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Quick Period Presets */}
                <div className="flex neu-inset-sm rounded-xl p-1">
                  {(['today', '7d', '30d', 'all'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className={cn(
                        'h-7 px-2.5 rounded-lg text-[11px] font-bold transition-neu cursor-pointer',
                        datePreset === p && !focusedDateStr
                          ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                          : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                      )}
                    >
                      {p === 'today' ? 'Hari Ini' : p === '7d' ? '7H' : p === '30d' ? '30H' : 'Semua'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Row B: Primary KPI 4-Column Divided Band */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-[var(--neu-divider)]">
              <button
                type="button"
                onClick={() => setMoveTypeFilter(moveTypeFilter === '101' ? '' : '101')}
                className={cn(
                  'px-5 py-4 flex flex-col justify-between gap-1 text-left transition-colors cursor-pointer',
                  moveTypeFilter === '101'
                    ? 'bg-[var(--neu-accent-soft)]/45'
                    : 'hover:bg-[var(--neu-row-hover)]/60'
                )}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    <span className="w-2 h-2 rounded-full bg-[var(--neu-green-bar)] shrink-0" />
                    Inbound (GR Output)
                  </span>
                  <span className="text-[11px] font-bold text-[var(--neu-accent)]">
                    {moveTypeFilter === '101' ? 'Aktif' : 'Filter'} &rarr;
                  </span>
                </div>
                <div className="text-[24px] sm:text-[26px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight mt-0.5">
                  {formatRepairQty(metrics.totalTonIn, metrics.totalPcsIn, unitMode)}{' '}
                  <span className="font-mono text-[11px] font-medium text-[var(--neu-text-muted)]">{unitMode}</span>
                </div>
                <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                  {unitMode === 'TON'
                    ? `${metrics.totalPcsIn.toLocaleString('id-ID')} PCS hasil selesai`
                    : `${formatRepairQty(metrics.totalTonIn, metrics.totalPcsIn, 'TON')} TON hasil selesai`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMoveTypeFilter(moveTypeFilter === '261' ? '' : '261')}
                className={cn(
                  'px-5 py-4 flex flex-col justify-between gap-1 text-left transition-colors cursor-pointer',
                  moveTypeFilter === '261'
                    ? 'bg-[var(--neu-accent-soft)]/45'
                    : 'hover:bg-[var(--neu-row-hover)]/60'
                )}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    <span className="w-2 h-2 rounded-full bg-[var(--neu-red-bar)] shrink-0" />
                    Outbound (GI Input)
                  </span>
                  <span className="text-[11px] font-bold text-[var(--neu-accent)]">
                    {moveTypeFilter === '261' ? 'Aktif' : 'Filter'} &rarr;
                  </span>
                </div>
                <div className="text-[24px] sm:text-[26px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight mt-0.5">
                  {formatRepairQty(metrics.totalTonOut, metrics.totalPcsOut, unitMode)}{' '}
                  <span className="font-mono text-[11px] font-medium text-[var(--neu-text-muted)]">{unitMode}</span>
                </div>
                <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                  {unitMode === 'TON'
                    ? `${metrics.totalPcsOut.toLocaleString('id-ID')} PCS bahan ke lini`
                    : `${formatRepairQty(metrics.totalTonOut, metrics.totalPcsOut, 'TON')} TON bahan ke lini`}
                </span>
              </button>

              <div className="px-5 py-4 flex flex-col justify-between gap-1 text-left">
                <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-[var(--neu-accent)] shrink-0" />
                  Rasio GR / GI
                </span>
                <div className="text-[24px] sm:text-[26px] font-extrabold text-[var(--neu-accent)] tabular-nums leading-tight mt-0.5">
                  {metrics.ratioPct.toLocaleString('id-ID', {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}{' '}
                  <span className="font-mono text-[11px] font-medium text-[var(--neu-text-muted)]">%</span>
                </div>
                <span className="text-[11.5px] text-[var(--neu-text-muted)] tabular-nums">
                  Net {metrics.netTon >= 0 ? '+' : ''}
                  {formatRepairQty(metrics.netTon, metrics.netPcs, unitMode)} {unitMode}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMoveTypeFilter('');
                  setCategoryFilter('ALL');
                  setWorkCenterFilter('');
                }}
                className="px-5 py-4 flex flex-col justify-between gap-1 text-left hover:bg-[var(--neu-row-hover)]/60 transition-colors cursor-pointer"
                title="Klik untuk reset filter tipe/lini"
              >
                <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-[var(--neu-purple-bar)] shrink-0" />
                  Total Transaksi
                </span>
                <div className="text-[24px] sm:text-[26px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight mt-0.5">
                  {metrics.totalRecords.toLocaleString('id-ID')}{' '}
                  <span className="font-mono text-[11px] font-medium text-[var(--neu-text-muted)]">TRX</span>
                </div>
                <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                  {byWorkCenter.length} work center (MP* &amp; Rep*)
                </span>
              </button>
            </div>

            {/* Row C: Condensed 1-Line Interactive Lini & Mutasi Strip (Replaces 5 noisy cards) */}
            <div className="px-5 py-2.5 sm:px-6 border-t border-[var(--neu-divider)] bg-[var(--neu-row-hover)]/45 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mr-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-accent)]" />
                  RINGKASAN LINI
                </span>

                {[
                  {
                    label: 'Packing (MP*)',
                    val: formatRepairQty(secondaryStats.packingTon, secondaryStats.packingPcs, unitMode),
                    color: 'text-[var(--neu-accent)]',
                    active: categoryFilter === 'PACKING',
                    onClick: () => setCategoryFilter(categoryFilter === 'PACKING' ? 'ALL' : 'PACKING'),
                  },
                  {
                    label: 'Repair (REP*)',
                    val: formatRepairQty(secondaryStats.repairTon, secondaryStats.repairPcs, unitMode),
                    color: 'text-[var(--neu-purple)]',
                    active: categoryFilter === 'REPAIR',
                    onClick: () => setCategoryFilter(categoryFilter === 'REPAIR' ? 'ALL' : 'REPAIR'),
                  },
                  {
                    label: 'GR 101',
                    val: formatRepairQty(secondaryStats.gr101Ton, secondaryStats.gr101Pcs, unitMode),
                    color: 'text-[var(--neu-green)]',
                    active: moveTypeFilter === '101',
                    onClick: () => setMoveTypeFilter(moveTypeFilter === '101' ? '' : '101'),
                  },
                  {
                    label: 'GI 261',
                    val: formatRepairQty(secondaryStats.gi261Ton, secondaryStats.gi261Pcs, unitMode),
                    color: 'text-[var(--neu-red)]',
                    active: moveTypeFilter === '261',
                    onClick: () => setMoveTypeFilter(moveTypeFilter === '261' ? '' : '261'),
                  },
                  {
                    label: 'Retur',
                    val: formatRepairQty(secondaryStats.returnTon, secondaryStats.returnPcs, unitMode),
                    color: 'text-[var(--neu-amber)]',
                    active: moveTypeFilter === '262',
                    onClick: () => setMoveTypeFilter(moveTypeFilter === '262' ? '' : '262'),
                  },
                ].map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={chip.onClick}
                    className={cn(
                      'px-2 py-0.5 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1',
                      chip.active
                        ? 'neu-inset-sm text-[var(--neu-accent)]'
                        : 'hover:bg-[var(--neu-surface)]/70 text-[var(--neu-text-muted)]'
                    )}
                  >
                    <span>{chip.label}</span>
                    <strong className={cn('font-bold', chip.color)}>
                      {chip.val} {unitMode}
                    </strong>
                  </button>
                ))}
              </div>

              {activeFilterCount > 0 ? (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="text-[11.5px] font-bold text-[var(--neu-red)] hover:underline cursor-pointer shrink-0"
                >
                  Reset Filter ({activeFilterCount})
                </button>
              ) : (
                <span className="font-mono text-[10.5px] text-[var(--neu-text-muted)] shrink-0">
                  Klik metrik untuk menyaring
                </span>
              )}
            </div>
          </section>

          {/* ─── Active Filter Strip ─── */}
          {activeFilterCount > 0 && (
            <div className="flex items-center gap-2 flex-wrap text-xs px-1">
              <span className="font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                Filter Aktif:
              </span>
              {selectedGudang && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full neu-inset-sm text-[11.5px] font-bold text-[var(--neu-accent)]">
                  Gudang {selectedGudang}
                  <button
                    type="button"
                    onClick={() => setSelectedGudang(null)}
                    className="hover:text-[var(--neu-red)] cursor-pointer"
                    aria-label="Hapus filter gudang"
                  >
                    <X size={11} strokeWidth={2.6} />
                  </button>
                </span>
              )}
              {selectedShift !== null && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full neu-inset-sm text-[11.5px] font-bold text-[var(--neu-accent)]">
                  Shift {selectedShift}
                  <button
                    type="button"
                    onClick={() => setSelectedShift(null)}
                    className="hover:text-[var(--neu-red)] cursor-pointer"
                    aria-label="Hapus filter shift"
                  >
                    <X size={11} strokeWidth={2.6} />
                  </button>
                </span>
              )}
              {categoryFilter !== 'ALL' && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full neu-inset-sm text-[11.5px] font-bold text-[var(--neu-accent)]">
                  Lini: {categoryFilter === 'PACKING' ? 'Packing' : 'Repair'}
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('ALL')}
                    className="hover:text-[var(--neu-red)] cursor-pointer"
                    aria-label="Hapus filter lini"
                  >
                    <X size={11} strokeWidth={2.6} />
                  </button>
                </span>
              )}
              {workCenterFilter && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full neu-inset-sm text-[11.5px] font-bold text-[var(--neu-accent)]">
                  WC: {workCenterFilter}
                  <button
                    type="button"
                    onClick={() => setWorkCenterFilter('')}
                    className="hover:text-[var(--neu-red)] cursor-pointer"
                    aria-label="Hapus filter work center"
                  >
                    <X size={11} strokeWidth={2.6} />
                  </button>
                </span>
              )}
              {moveTypeFilter && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full neu-inset-sm text-[11.5px] font-bold text-[var(--neu-accent)]">
                  MvT: {moveTypeFilter}
                  <button
                    type="button"
                    onClick={() => setMoveTypeFilter('')}
                    className="hover:text-[var(--neu-red)] cursor-pointer"
                    aria-label="Hapus filter tipe mutasi"
                  >
                    <X size={11} strokeWidth={2.6} />
                  </button>
                </span>
              )}
              {!isDefaultDate && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full neu-inset-sm text-[11.5px] font-bold text-[var(--neu-accent)]">
                  {periodSubtitle}
                  <button
                    type="button"
                    onClick={() => applyPreset('today')}
                    className="hover:text-[var(--neu-red)] cursor-pointer"
                    aria-label="Reset periode"
                  >
                    <X size={11} strokeWidth={2.6} />
                  </button>
                </span>
              )}
            </div>
          )}

          {/* ─── Block 2: Daily Trend & SAP Move Types ─── */}
          <RepairPackingChartsPanel
            isDark={isDark}
            unitMode={unitMode}
            dailyTrend={dailyTrend}
            trendTotals={trendTotals}
            trendRangeStr={trendRangeStr}
            byMoveType={byMoveType}
            moveTypeFilter={moveTypeFilter}
            selectedDateFilter={focusedDateStr}
            loading={loading}
            onSelectDate={handleSelectChartDate}
            onToggleMoveType={setMoveTypeFilter}
          />

          {/* ─── Block 3: Work Center Breakdown & Interactive Activity / Material Log ─── */}
          <RepairPackingBreakdownSection
            unitMode={unitMode}
            byWorkCenter={byWorkCenter}
            filteredItems={filteredItems}
            totalRecords={metrics.totalRecords}
            categoryFilter={categoryFilter}
            workCenterFilter={workCenterFilter}
            datePreset={datePreset}
            loading={loading}
            onChangeCategory={setCategoryFilter}
            onToggleWorkCenter={setWorkCenterFilter}
            onSwitchTo30Days={() => applyPreset('30d')}
          />

          {/* ─── Block 4: Minimal Footer (Matches Main Dashboard) ─── */}
          <footer className="pt-2 px-1 flex flex-col sm:flex-row items-center justify-between text-[11px] text-[var(--neu-text-muted)] gap-2">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[var(--neu-green-bar)]" />
              <span className="font-mono">Operasional Repair &amp; Packing</span>
            </div>
            <div>
              <span>&copy; 2026 PT Steel Pipe Industry of Indonesia Tbk (SPINDO)</span>
            </div>
          </footer>
        </motion.div>
      </div>

      {/* ─── Fallback Preview / Manual Copy Modal ─── */}
      <AnimatePresence>
        {previewModalOpen && capturedImageUrl && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              className="neu-float max-w-3xl w-full overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">Pratinjau Gambar Dashboard</h3>
                  <p className="text-[11.5px] text-[var(--neu-text-muted)]">
                    Klik tombol di bawah atau klik kanan gambar lalu pilih &ldquo;Copy Image&rdquo;
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewModalOpen(false)}
                  className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
                  aria-label="Tutup pratinjau"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="p-4 overflow-y-auto max-h-[62vh] bg-[var(--neu-bg)] flex justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={capturedImageUrl}
                  alt="Dashboard Preview"
                  className="rounded-xl border border-[var(--neu-border)] max-w-full h-auto object-contain cursor-pointer"
                />
              </div>

              <div className="px-5 py-3.5 border-t border-[var(--neu-divider)] flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleDownloadFromModal}
                  className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
                >
                  <Download size={13} />
                  <span>Unduh PNG</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewModalOpen(false)}
                    className="h-9 px-3.5 rounded-xl text-xs font-bold text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyFromModal}
                    className={cn(
                      'h-9 px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer',
                      modalCopied ? 'neu-inset-sm text-[var(--neu-green)]' : 'neu-btn-primary'
                    )}
                  >
                    {modalCopied ? (
                      <>
                        <Check size={13} strokeWidth={2.5} />
                        <span>Tersalin!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={13} strokeWidth={2} />
                        <span>Salin ke Clipboard</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
