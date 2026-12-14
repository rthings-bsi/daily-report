'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  Filter,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader } from '@/components/PageHeader';
import { useTheme } from '@/components/ThemeProvider';
import { copyDashboardToClipboard } from '@/lib/clipboard-capture';
import {
  buildDeliveryCsv,
  dpAddDaysIso,
  dpBuildCustomerOptions,
  dpBuildFilterOptions,
  dpDefaultGudangId,
  dpEmptyFilters,
  dpFilterRows,
  dpGroupByCustomer,
  dpGroupByDate,
  dpOperationalDate,
  dpSummarize,
  type DeliveryFilters,
  type DeliveryRow,
  type DeliveryStatus,
} from '@/lib/delivery-performance';
import { GUDANG_LIST } from '@/lib/gudang';
import { cn } from '@/lib/utils';
import {
  AddDeliveryModal,
  ConfirmDeleteDeliveryModal,
  DeliveryFilterModal,
  ImportDeliveryModal,
  statusChipClasses,
} from '@/components/DeliveryModals';

export const dynamic = 'force-dynamic';

type SortKey =
  | 'date'
  | 'nomerDo'
  | 'customer'
  | 'gudang'
  | 'week'
  | 'plan'
  | 'aktual'
  | 'gap'
  | 'achievement'
  | 'status';

function fmtInt(v: number): string {
  return Math.round(Number(v) || 0).toLocaleString('id-ID');
}

function fmtPct(v: number): string {
  return (Number(v) || 0).toLocaleString('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDateShort(iso: string): string {
  if (!iso || iso.length < 10) return '—';
  const [, m, d] = iso.split('-');
  const idx = Number(m) - 1;
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'][idx] || m;
  return `${d} ${mon}`;
}

function fmtDateId(iso: string): string {
  if (!iso || iso.length < 10) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function fmtCompactAxis(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`;
  if (v >= 1_000) return `${(v / 1_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} rb`;
  return String(Math.round(v));
}

function statusSortRank(s: string): number {
  if (s === 'Shortage') return 0;
  if (s === 'Over') return 1;
  return 2;
}

function achColorClass(ach: number): string {
  if (ach >= 99.995) return 'text-[var(--neu-green)]';
  if (ach >= 90) return 'text-[var(--neu-amber)]';
  return 'text-[var(--neu-red)]';
}

function DeliveryPerformanceContent() {
  const { data: session, status } = useSession();
  const { isDark } = useTheme();
  const router = useRouter();
  const contentRef = useRef<HTMLDivElement>(null);

  const isAdmin = session?.user?.role === 'admin';
  const roleScope = (session?.user as { roleScope?: string } | undefined)?.roleScope;
  const mergerGudangIds =
    ((session?.user as { mergerGudangIds?: number[] } | undefined)?.mergerGudangIds) || [];
  const canFilterGudang = isAdmin || roleScope === 'global' || roleScope === 'merger';
  const userPerms = session?.user?.permissions ?? [];
  const hasAccess = isAdmin || userPerms.includes('delivery-performance');

  const [rows, setRows] = useState<DeliveryRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  const [viewMode, setViewMode] = useState<'dashboard' | 'data'>('dashboard');
  const [selectedGudang, setSelectedGudang] = useState<number | null>(null);
  const [filters, setFilters] = useState<DeliveryFilters>(() => dpEmptyFilters(dpOperationalDate()));
  const [chartExpanded, setChartExpanded] = useState(false);
  const [showPlanSeries, setShowPlanSeries] = useState(true);
  const [showActualSeries, setShowActualSeries] = useState(true);

  // Table states
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | DeliveryStatus>('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});

  // Modals
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const [seedingDemo, setSeedingDemo] = useState(false);

  // Copy image states
  const [copyStatus, setCopyStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [capturedImageUrl, setCapturedImageUrl] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToastMsg({ text, tone });
    setTimeout(() => setToastMsg(null), 4000);
  }, []);

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login');
    else if (status === 'authenticated' && !hasAccess) router.push('/');
  }, [status, hasAccess, router]);

  useEffect(() => {
    if (status === 'authenticated' && session?.user) {
      if (!canFilterGudang && session.user.gudangId && selectedGudang === null) {
        setSelectedGudang(session.user.gudangId);
      }
    }
  }, [status, session, canFilterGudang, selectedGudang]);

  const fetchDeliveries = useCallback(async () => {
    if (status !== 'authenticated' || !hasAccess) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const qs = selectedGudang ? `?gudangId=${selectedGudang}` : '';
      const res = await fetch(`/api/delivery-performance${qs}`);
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Gagal memuat data Delivery Performance.');
        return;
      }
      setRows(Array.isArray(json.rows) ? json.rows : []);
      setCanManage(Boolean(json.canManage));
    } catch {
      setErrorMsg('Kesalahan jaringan saat memuat data Delivery Performance.');
    } finally {
      setLoading(false);
    }
  }, [status, hasAccess, selectedGudang]);

  useEffect(() => {
    fetchDeliveries();
  }, [fetchDeliveries]);

  // Derived data & filters
  const filterOptions = useMemo(() => dpBuildFilterOptions(rows), [rows]);
  const customerOptions = useMemo(() => dpBuildCustomerOptions(rows), [rows]);
  const filteredRows = useMemo(() => dpFilterRows(rows, filters), [rows, filters]);

  const opToday = dpOperationalDate();
  const isSingleDay = Boolean(filters.from && filters.from === filters.to);
  const isDefaultDay = filters.from === opToday && filters.to === opToday;
  const shiftWindowLabel = isSingleDay
    ? `${fmtDateId(filters.from)} 07:00 – ${fmtDateId(dpAddDaysIso(filters.from, 1))} 07:00`
    : filters.from || filters.to
      ? `${filters.from ? fmtDateId(filters.from) : 'Awal'} – ${filters.to ? fmtDateId(filters.to) : 'Akhir'}`
      : 'Semua periode';

  const activeFilterCount = useMemo(() => {
    let c = 0;
    (['gudang', 'tahun', 'bulan', 'week', 'customer', 'nomerDo'] as const).forEach((k) => {
      if (filters[k].length > 0) c += 1;
    });
    if (!isDefaultDay) c += 1;
    if (statusFilter) c += 1;
    return c;
  }, [filters, isDefaultDay, statusFilter]);

  const activePeriodPreset = useMemo(() => {
    if (!filters.from && !filters.to) return 'all' as const;
    if (isSingleDay) return '1d' as const;
    const endRef = filters.to || opToday;
    if (filters.from === dpAddDaysIso(endRef, -6) && filters.to === endRef) return '7d' as const;
    if (filters.from === dpAddDaysIso(endRef, -29) && filters.to === endRef) return '30d' as const;
    return 'custom' as const;
  }, [filters.from, filters.to, isSingleDay, opToday]);

  // Dashboard rows further narrowed by interactive Status pill click
  const dashboardRows = useMemo(
    () => (statusFilter ? filteredRows.filter((r) => r.status === statusFilter) : filteredRows),
    [filteredRows, statusFilter]
  );

  // Customer panel ignores filters.customer so user can click to compare & switch customers smoothly
  const customerBaseRows = useMemo(() => {
    const base = dpFilterRows(rows, { ...filters, customer: [] });
    return statusFilter ? base.filter((r) => r.status === statusFilter) : base;
  }, [rows, filters, statusFilter]);

  const summary = useMemo(() => dpSummarize(dashboardRows), [dashboardRows]);
  const allFilteredSummary = useMemo(() => dpSummarize(filteredRows), [filteredRows]);
  const chartGroups = useMemo(() => dpGroupByDate(dashboardRows), [dashboardRows]);

  const customerGroups = useMemo(() => dpGroupByCustomer(customerBaseRows), [customerBaseRows]);
  const topCustomers = useMemo(() => customerGroups.slice(0, 5), [customerGroups]);
  const customerMaxScale = useMemo(
    () => Math.max(1, ...topCustomers.map((c) => Math.max(c.plan, c.aktual))),
    [topCustomers]
  );

  const recentRows = useMemo(
    () =>
      [...dashboardRows]
        .sort((a, b) => {
          if (a.date !== b.date) return a.date < b.date ? 1 : -1;
          return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
        })
        .slice(0, 6),
    [dashboardRows]
  );

  // Data tab table filtering & sorting
  const statusCounts = useMemo(() => {
    const counts = { all: filteredRows.length, Shortage: 0, Over: 0, Fulfillment: 0 };
    filteredRows.forEach((r) => {
      if (r.status in counts) counts[r.status] += 1;
    });
    return counts;
  }, [filteredRows]);

  const tableRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    let list = filteredRows.filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (q) {
        return (
          r.nomerDo.toLowerCase().includes(q) ||
          r.customer.toLowerCase().includes(q) ||
          r.gudang.toLowerCase().includes(q)
        );
      }
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    list = [...list].sort((a, b) => {
      if (sortKey === 'plan' || sortKey === 'aktual' || sortKey === 'gap' || sortKey === 'achievement') {
        if (a[sortKey] !== b[sortKey]) return (a[sortKey] - b[sortKey]) * dir;
      } else if (sortKey === 'status') {
        const diff = statusSortRank(a.status) - statusSortRank(b.status);
        if (diff !== 0) return diff * dir;
      } else {
        const va = String(a[sortKey] || '').toLowerCase();
        const vb = String(b[sortKey] || '').toLowerCase();
        if (va !== vb) return (va < vb ? -1 : 1) * dir;
      }
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    return list;
  }, [filteredRows, searchText, statusFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(tableRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return tableRows.slice(start, start + pageSize);
  }, [tableRows, safePage, pageSize]);

  const selectedIdList = useMemo(
    () => Object.keys(selectedIds).filter((id) => selectedIds[id]),
    [selectedIds]
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'plan' || key === 'aktual' || key === 'gap' || key === 'achievement' || key === 'date' ? 'desc' : 'asc');
    }
    setPage(1);
    setSelectedIds({});
  };

  const handleSelectDay = (day: string) => {
    setFilters((p) => ({ ...p, from: day, to: day }));
    setPage(1);
    setSelectedIds({});
  };

  const handleShowAllDates = () => {
    setFilters((p) => ({ ...p, from: '', to: '' }));
    setPage(1);
    setSelectedIds({});
  };

  const applyPeriodPreset = (preset: '1d' | '7d' | '30d' | 'all') => {
    const anchor = isSingleDay && filters.to ? filters.to : (filters.to || opToday);
    if (preset === '1d') {
      handleSelectDay(anchor);
      return;
    }
    if (preset === 'all') {
      handleShowAllDates();
      return;
    }
    const offset = preset === '7d' ? -6 : -29;
    setFilters((p) => ({ ...p, from: dpAddDaysIso(anchor, offset), to: anchor }));
    setPage(1);
    setSelectedIds({});
  };

  const stepDay = (deltaDays: number) => {
    const base = isSingleDay ? filters.from : filters.to || filterOptions.dateMax || opToday;
    handleSelectDay(dpAddDaysIso(base, deltaDays));
  };

  const toggleCustomerFilter = (customerName: string) => {
    setFilters((p) => {
      const exists = p.customer.length === 1 && p.customer[0] === customerName;
      return { ...p, customer: exists ? [] : [customerName] };
    });
    setPage(1);
    setSelectedIds({});
  };

  const resetAllFilters = () => {
    setFilters(dpEmptyFilters(dpOperationalDate()));
    setStatusFilter('');
    setPage(1);
    setSelectedIds({});
  };

  const handleSeedDemo = async () => {
    setSeedingDemo(true);
    try {
      const targetIds = selectedGudang
        ? [selectedGudang]
        : roleScope === 'merger' && mergerGudangIds.length > 0
          ? mergerGudangIds
          : [13, 14];
      const res = await fetch('/api/delivery-performance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'seed-demo', gudangIds: targetIds }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error || 'Gagal mengisi data contoh.', 'err');
        return;
      }
      await fetchDeliveries();
      showToast(`${json.imported} data DO contoh berhasil ditambahkan.`);
    } catch {
      showToast('Gagal mengisi data contoh.', 'err');
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleExportCsv = () => {
    const target = viewMode === 'data' ? tableRows : filteredRows;
    if (!target.length) return;
    const csv = buildDeliveryCsv(target);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `delivery-performance-${isSingleDay ? filters.from : opToday}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyDashboard = async () => {
    if (!contentRef.current) return;
    setCopyStatus('loading');
    const gudangLabel = selectedGudang
      ? `Gudang ${selectedGudang}`
      : roleScope === 'merger'
        ? `Merger (${mergerGudangIds.join(', ')})`
        : 'Semua Gudang';
    const periodText = isSingleDay
      ? `${fmtDateId(filters.from)} (07:00–07:00)`
      : shiftWindowLabel;
    const res = await copyDashboardToClipboard(contentRef.current, {
      headerTitle: `Delivery Performance - ${gudangLabel}`,
      headerSubtitle: `${periodText} · ${summary.doCount.toLocaleString('id-ID')} DO · ${summary.customerCount} Customer · Achievement ${fmtPct(summary.achievement)}%`,
    });
    if (res.success) {
      setCopyStatus('success');
      setTimeout(() => setCopyStatus('idle'), 2500);
    } else if (res.dataUrl) {
      setCapturedImageUrl(res.dataUrl);
      setPreviewOpen(true);
      setCopyStatus('idle');
    } else {
      setCopyStatus('error');
      showToast(res.error || 'Gagal menyalin gambar', 'err');
      setTimeout(() => setCopyStatus('idle'), 3000);
    }
  };

  const handleCopyFromModal = async () => {
    if (!capturedImageUrl) return;
    try {
      const r = await fetch(capturedImageUrl);
      const blob = await r.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setPreviewOpen(false);
      setCopyStatus('success');
      setTimeout(() => setCopyStatus('idle'), 2500);
    } catch {
      alert('Izin clipboard ditolak. Klik kanan gambar lalu pilih Copy Image.');
    }
  };

  const handleDownloadFromModal = () => {
    if (!capturedImageUrl) return;
    const a = document.createElement('a');
    a.href = capturedImageUrl;
    a.download = `delivery-performance-${new Date().toISOString().slice(0, 10)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const defaultGudangId = selectedGudang ?? session?.user?.gudangId ?? dpDefaultGudangId();

  const scopeBadgeText = selectedGudang
    ? `GUDANG ${selectedGudang}`
    : roleScope === 'merger'
      ? `MERGER (${mergerGudangIds.join(', ')})`
      : session?.user?.gudangId && !canFilterGudang
        ? `GUDANG ${session.user.gudangId}`
        : 'SEMUA GUDANG';

  const chartColors = isDark
    ? {
        plan: '#60a5fa',
        actual: '#fb923c',
        grid: 'rgba(255, 255, 255, 0.08)',
        tick: '#93a2bc',
      }
    : {
        plan: '#2563eb',
        actual: '#f97316',
        grid: 'rgba(148, 163, 184, 0.25)',
        tick: '#5a6982',
      };

  const chartTooltip = ({
    active,
    payload,
    label,
  }: {
    active?: boolean;
    payload?: readonly { payload?: { plan: number; aktual: number; gap: number; achievement: number } }[];
    label?: string | number;
  }) => {
    if (!active || !payload || !payload.length) return null;
    const item = payload[0]?.payload;
    if (!item) return null;
    const statusLabel = item.gap > 0 ? 'Shortage' : item.gap < 0 ? 'Over' : 'Fulfillment';
    return (
      <div className="neu-float px-3.5 py-2.5 rounded-2xl text-xs space-y-1.5 min-w-[180px]">
        <div className="font-mono text-[10.5px] font-bold text-[var(--neu-text-muted)] pb-1 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3">
          <span>{fmtDateId(String(label || ''))}</span>
          <span className={cn('px-1.5 py-0.5 rounded-md text-[9.5px] font-bold', statusChipClasses(statusLabel))}>
            {statusLabel}
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[var(--neu-text-secondary)]">Plan</span>
          <strong className="tabular-nums text-[var(--neu-text)]">{fmtInt(item.plan)} pcs</strong>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[var(--neu-text-secondary)]">Aktual</span>
          <strong className="tabular-nums text-[var(--neu-text)]">{fmtInt(item.aktual)} pcs</strong>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[var(--neu-text-secondary)]">GAP</span>
          <strong className={cn('tabular-nums', item.gap > 0 ? 'text-[var(--neu-red)]' : item.gap < 0 ? 'text-[var(--neu-amber)]' : 'text-[var(--neu-green)]')}>
            {fmtInt(item.gap)} pcs
          </strong>
        </div>
        <div className="flex justify-between gap-4 pt-1 border-t border-[var(--neu-divider)]">
          <span className="text-[var(--neu-text-secondary)]">Achievement</span>
          <strong className={cn('tabular-nums', achColorClass(item.achievement))}>
            {fmtPct(item.achievement)}%
          </strong>
        </div>
      </div>
    );
  };

  if (status === 'loading' || !session || !hasAccess) {
    return (
      <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-[var(--neu-accent)]" />
      </div>
    );
  }

  const gapSubText =
    summary.gap > 0
      ? `${fmtInt(summary.gap)} pcs kurang`
      : summary.gap < 0
        ? `${fmtInt(Math.abs(summary.gap))} pcs lebih`
        : 'Sesuai plan';

  const achProgress = Math.max(0, Math.min(100, summary.achievement));

  const availableGudangSelectorList =
    roleScope === 'merger' && mergerGudangIds.length > 0
      ? GUDANG_LIST.filter((g) => mergerGudangIds.includes(g.gudangId))
      : GUDANG_LIST;

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)]">
      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={cn(
            'fixed bottom-5 right-5 z-50 px-4 py-3 rounded-2xl shadow-[var(--neu-shadow-float)] border text-xs font-bold flex items-center gap-2',
            toastMsg.tone === 'err'
              ? 'bg-[var(--neu-red-soft)] border-[var(--neu-red)]/30 text-[var(--neu-red)]'
              : 'bg-[var(--neu-surface)] border-[var(--neu-border)] text-[var(--neu-green)]'
          )}
        >
          {toastMsg.tone === 'err' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toastMsg.text}</span>
        </div>
      )}

      <PageHeader
        icon={Truck}
        title="Delivery Performance"
        subtitle="Monitoring plan vs aktual DO, gap, achievement & kontribusi customer"
      >
        <div className="flex items-center gap-2">
          {/* Segmented View Toggle */}
          <div className="neu-inset-sm p-1 rounded-xl hidden sm:inline-flex items-center text-[11.5px] font-bold">
            <button
              type="button"
              onClick={() => setViewMode('dashboard')}
              className={cn(
                'px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-neu cursor-pointer',
                viewMode === 'dashboard'
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
              )}
            >
              <LayoutGrid size={13} />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('data')}
              className={cn(
                'px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-neu cursor-pointer',
                viewMode === 'data'
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
              )}
            >
              <Table2 size={13} />
              <span>Data Pengiriman</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setFilterModalOpen(true)}
            className="h-9 px-3 rounded-xl text-[12px] font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
          >
            <Filter size={13} />
            <span className="hidden md:inline">Filter</span>
            {activeFilterCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[var(--neu-accent)] text-white text-[10px] font-mono">
                {activeFilterCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={handleCopyDashboard}
            disabled={copyStatus === 'loading' || !filteredRows.length}
            className={cn(
              'h-9 px-3.5 rounded-xl text-[12px] font-bold transition-neu flex items-center gap-1.5 cursor-pointer disabled:opacity-50',
              copyStatus === 'success' ? 'neu-inset-sm text-[var(--neu-green)]' : 'neu-btn'
            )}
            title="Salin grafik Delivery Performance ke clipboard"
          >
            {copyStatus === 'loading' ? (
              <Loader2 size={13} className="animate-spin" />
            ) : copyStatus === 'success' ? (
              <Check size={13} />
            ) : (
              <Copy size={13} />
            )}
            <span className="hidden lg:inline">
              {copyStatus === 'success' ? 'Tersalin!' : 'Salin Grafik'}
            </span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="h-9 px-3.5 rounded-xl text-[12px] font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span className="hidden sm:inline">Tambah DO</span>
            </button>
          )}
        </div>
      </PageHeader>

      <div ref={contentRef} className="max-w-[1700px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6 space-y-4">
        {/* Mobile Tab Switcher */}
        <div className="sm:hidden neu-inset-sm p-1 rounded-xl flex items-center text-xs font-bold">
          <button
            type="button"
            onClick={() => setViewMode('dashboard')}
            className={cn(
              'flex-1 py-2 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer',
              viewMode === 'dashboard'
                ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                : 'text-[var(--neu-text-muted)]'
            )}
          >
            <LayoutGrid size={13} /> Dashboard
          </button>
          <button
            type="button"
            onClick={() => setViewMode('data')}
            className={cn(
              'flex-1 py-2 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer',
              viewMode === 'data'
                ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                : 'text-[var(--neu-text-muted)]'
            )}
          >
            <Table2 size={13} /> Data Pengiriman
          </button>
        </div>

        {/* Top Control & Unified Executive KPI Panel */}
        {!(loading && !rows.length) && rows.length > 0 && (
          <section data-purpose="dashboard-hero-header" className="neu-card overflow-hidden">
            {/* Row A: Minimalist Scope, Cut-off & Interactive Period Controls */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-[var(--neu-divider)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="neu-chip">{scopeBadgeText}</span>
                <span className="font-mono text-[11px] font-semibold text-[var(--neu-text-secondary)]">
                  {isSingleDay ? `Cut-off ${shiftWindowLabel}` : shiftWindowLabel}
                </span>
                <span className="text-[11px] text-[var(--neu-text-muted)]">
                  · {summary.gudangCount} gudang · {summary.customerCount} customer · {fmtInt(summary.doCount)} DO
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Quick Period Presets */}
                <div className="neu-inset-sm p-0.5 rounded-xl inline-flex items-center text-[11px] font-bold">
                  {([
                    { k: '1d', l: '1H' },
                    { k: '7d', l: '7H' },
                    { k: '30d', l: '30H' },
                    { k: 'all', l: 'Semua' },
                  ] as const).map((p) => (
                    <button
                      key={p.k}
                      type="button"
                      onClick={() => applyPeriodPreset(p.k)}
                      className={cn(
                        'px-2.5 py-1 rounded-lg transition-neu cursor-pointer',
                        activePeriodPreset === p.k
                          ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                          : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                      )}
                    >
                      {p.l}
                    </button>
                  ))}
                </div>

                {/* Day Stepper (< [date] >) */}
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => stepDay(-1)}
                    title="Hari sebelumnya"
                    aria-label="Hari sebelumnya"
                    className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <input
                    type="date"
                    value={isSingleDay ? filters.from : ''}
                    onChange={(e) => {
                      if (e.target.value) handleSelectDay(e.target.value);
                      else handleShowAllDates();
                    }}
                    aria-label="Filter tanggal operasional (cut-off 07:00–07:00)"
                    className="neu-input h-8 px-2.5 rounded-xl text-[11.5px] font-bold font-mono cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => stepDay(1)}
                    title="Hari berikutnya"
                    aria-label="Hari berikutnya"
                    className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>

                {canFilterGudang && (
                  <select
                    value={selectedGudang ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedGudang(val ? Number(val) : null);
                      setPage(1);
                    }}
                    aria-label="Filter gudang"
                    className="neu-input h-8 px-2.5 rounded-xl text-[11.5px] font-bold cursor-pointer"
                  >
                    <option value="">Semua Gudang</option>
                    {availableGudangSelectorList.map((g) => (
                      <option key={g.gudangId} value={g.gudangId}>
                        {g.name} ({g.prefix})
                      </option>
                    ))}
                  </select>
                )}

                {!isDefaultDay && (
                  <button
                    type="button"
                    onClick={() => handleSelectDay(opToday)}
                    className="h-8 px-2.5 rounded-xl text-[11px] font-bold neu-btn text-[var(--neu-accent)] cursor-pointer"
                  >
                    Hari Ini
                  </button>
                )}
              </div>
            </div>

            {/* Row B: Unified 4-Column Divided KPI Strip (visible on Dashboard when rows match) */}
            {viewMode === 'dashboard' && filteredRows.length > 0 && (
              <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-[var(--neu-divider)]">
                {/* 1. Total Plan */}
                <div className="px-5 py-4 flex flex-col justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-accent)]" />
                    Total Plan
                  </span>
                  <div className="text-[22px] sm:text-[24px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight">
                    {fmtInt(summary.plan)}{' '}
                    <span className="font-mono text-xs font-medium text-[var(--neu-text-muted)]">pcs</span>
                  </div>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    {fmtInt(summary.doCount)} DO · {fmtInt(summary.customerCount)} customer
                  </p>
                </div>

                {/* 2. Total Aktual */}
                <div className="px-5 py-4 flex flex-col justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: chartColors.actual }} />
                    Total Aktual
                  </span>
                  <div className="text-[22px] sm:text-[24px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight">
                    {fmtInt(summary.aktual)}{' '}
                    <span className="font-mono text-xs font-medium text-[var(--neu-text-muted)]">pcs</span>
                  </div>
                  <p
                    className={cn(
                      'text-[11px] font-semibold',
                      summary.gap > 0
                        ? 'text-[var(--neu-red)]'
                        : summary.gap < 0
                          ? 'text-[var(--neu-amber)]'
                          : 'text-[var(--neu-green)]'
                    )}
                  >
                    {gapSubText}
                  </p>
                </div>

                {/* 3. Achievement */}
                <div className="px-5 py-4 flex flex-col justify-between gap-1.5">
                  <div className="flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span>Achievement</span>
                    <span>Target 100%</span>
                  </div>
                  <div className={cn('text-[22px] sm:text-[24px] font-extrabold tabular-nums leading-tight', achColorClass(summary.achievement))}>
                    {fmtPct(summary.achievement)}
                    <span className="font-mono text-xs font-semibold ml-0.5">%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${achProgress}%`,
                        backgroundColor:
                          summary.achievement >= 99.995
                            ? 'var(--neu-green-bar)'
                            : summary.achievement >= 90
                              ? 'var(--neu-amber-bar)'
                              : 'var(--neu-red-bar)',
                      }}
                    />
                  </div>
                </div>

                {/* 4. Interactive Status DO Breakdown */}
                <div className="px-5 py-4 flex flex-col justify-between gap-1.5">
                  <div className="flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span>Status DO</span>
                    <span>{fmtInt(allFilteredSummary.doCount)} total</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      { k: 'Fulfillment' as const, l: 'Fulfill', c: allFilteredSummary.fulfillmentCount, cls: 'text-[var(--neu-green)]' },
                      { k: 'Shortage' as const, l: 'Short', c: allFilteredSummary.shortageCount, cls: 'text-[var(--neu-red)]' },
                      { k: 'Over' as const, l: 'Over', c: allFilteredSummary.overCount, cls: 'text-[var(--neu-amber)]' },
                    ]).map((s) => {
                      const active = statusFilter === s.k;
                      return (
                        <button
                          key={s.k}
                          type="button"
                          onClick={() => {
                            setStatusFilter((prev) => (prev === s.k ? '' : s.k));
                            setPage(1);
                          }}
                          title={`Klik untuk filter ${s.k}`}
                          className={cn(
                            'px-2 py-1.5 rounded-xl text-left cursor-pointer transition-all',
                            active
                              ? 'bg-[var(--neu-surface)] shadow-[var(--neu-shadow-xs)] ring-1 ring-[var(--neu-accent)]/40'
                              : 'neu-inset-sm hover:opacity-85'
                          )}
                        >
                          <span className="block text-[9.5px] font-mono text-[var(--neu-text-muted)]">{s.l}</span>
                          <strong className={cn('text-sm font-extrabold tabular-nums', s.cls)}>
                            {fmtInt(s.c)}
                          </strong>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Active Interactive Cross-Filter Chips */}
        {(filters.customer.length > 0 || statusFilter || filters.nomerDo.length > 0 || filters.week.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-mono uppercase tracking-wider text-[10px] font-bold text-[var(--neu-text-muted)]">
              Filter Aktif:
            </span>
            {filters.customer.map((cust) => (
              <button
                key={cust}
                type="button"
                onClick={() => toggleCustomerFilter(cust)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full neu-inset-sm font-semibold text-[var(--neu-accent)] cursor-pointer hover:opacity-80"
              >
                <span>Customer: {cust}</span>
                <X size={11} />
              </button>
            ))}
            {statusFilter && (
              <button
                type="button"
                onClick={() => setStatusFilter('')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full neu-inset-sm font-semibold text-[var(--neu-text)] cursor-pointer hover:opacity-80"
              >
                <span>Status: {statusFilter}</span>
                <X size={11} />
              </button>
            )}
            {filters.week.length > 0 && (
              <span className="px-2.5 py-1 rounded-full neu-inset-sm font-mono font-semibold text-[var(--neu-text-secondary)]">
                Week: {filters.week.join(', ')}
              </span>
            )}
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-[11px] font-bold text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] underline underline-offset-2 cursor-pointer ml-1"
            >
              Reset Semua
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="neu-card p-5 border border-[var(--neu-red)]/30 bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-semibold flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button type="button" onClick={fetchDeliveries} className="px-3 py-1.5 rounded-lg neu-btn text-xs cursor-pointer">
              Coba Lagi
            </button>
          </div>
        )}

        {/* Loading State */}
        {loading && !rows.length ? (
          <div className="neu-card p-12 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-[var(--neu-accent)]" />
            <p className="font-mono text-xs text-[var(--neu-text-muted)]">
              Memuat data Delivery Performance...
            </p>
          </div>
        ) : rows.length === 0 ? (
          /* Empty Database State */
          <div className="neu-card p-10 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl neu-icon-inset mx-auto flex items-center justify-center text-[var(--neu-accent)]">
              <Truck size={26} />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h3 className="text-base font-extrabold text-[var(--neu-text)]">
                Belum ada data Delivery Performance
              </h3>
              <p className="text-xs text-[var(--neu-text-muted)] leading-relaxed">
                {canManage
                  ? 'Mulai tambahkan data DO pengiriman satu per satu, impor dari Excel/CSV, atau muat data contoh untuk pratinjau dashboard.'
                  : 'Belum ada catatan pengiriman DO pada scope gudang Anda. Hubungi Admin untuk mengunggah data.'}
              </p>
            </div>
            {canManage && (
              <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={14} /> Tambah Data DO
                </button>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="h-9 px-4 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet size={14} /> Import Excel/CSV
                </button>
                <button
                  type="button"
                  disabled={seedingDemo}
                  onClick={handleSeedDemo}
                  className="h-9 px-4 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {seedingDemo ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} className="text-[var(--neu-amber)]" />}
                  <span>Isi Data Contoh</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {viewMode === 'dashboard' ? (
              /* ═════════════════════════════════════════════════════════════════════ */
              /* DASHBOARD TAB                                                         */
              /* ═════════════════════════════════════════════════════════════════════ */
              <motion.div
                key="dashboard"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="space-y-4 pb-8"
              >
                {dashboardRows.length === 0 ? (
                  <div className="neu-card p-10 text-center space-y-3">
                    <h3 className="text-base font-extrabold text-[var(--neu-text)]">
                      {statusFilter
                        ? `Tidak ada DO berstatus ${statusFilter} pada filter ini`
                        : isSingleDay
                          ? `Belum ada DO pada ${fmtDateId(filters.from)}`
                          : 'Tidak ada DO yang cocok dengan filter'}
                    </h3>
                    <p className="text-xs text-[var(--neu-text-muted)]">
                      {statusFilter
                        ? 'Klik status DO lain di panel atas atau reset status.'
                        : isSingleDay
                          ? `Jam kerja operasional: ${shiftWindowLabel}.`
                          : 'Longgarkan kombinasi filter aktif atau tampilkan semua data.'}
                    </p>
                    <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
                      {statusFilter && (
                        <button
                          type="button"
                          onClick={() => setStatusFilter('')}
                          className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary cursor-pointer"
                        >
                          Semua Status
                        </button>
                      )}
                      {filterOptions.dateMax && filterOptions.dateMax !== filters.from && (
                        <button
                          type="button"
                          onClick={() => handleSelectDay(filterOptions.dateMax)}
                          className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary cursor-pointer"
                        >
                          Data Terakhir ({fmtDateId(filterOptions.dateMax)})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setFilters(dpEmptyFilters());
                          setStatusFilter('');
                          setPage(1);
                          setSelectedIds({});
                        }}
                        className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer"
                      >
                        Tampilkan Semua
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Chart + Customer Contribution */}
                    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                      {/* Plan vs Aktual per Tanggal */}
                      <article
                        className={cn(
                          'neu-card p-5 flex flex-col justify-between',
                          chartExpanded ? 'fixed inset-4 z-50 overflow-auto' : 'lg:col-span-7'
                        )}
                      >
                        <div>
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3.5 border-b border-[var(--neu-divider)]">
                            <div>
                              <h3 className="text-[14.5px] font-extrabold text-[var(--neu-text)] tracking-tight">
                                Plan vs Aktual
                              </h3>
                              <p className="text-[11.5px] text-[var(--neu-text-muted)] mt-0.5">
                                {chartGroups.length} hari ·{' '}
                                {chartGroups.length > 0
                                  ? `${fmtDateShort(chartGroups[0].date)} – ${fmtDateShort(chartGroups[chartGroups.length - 1].date)}`
                                  : '—'}
                                {chartGroups.length > 1 && ' · Klik batang untuk fokus tanggal'}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                              {/* Interactive Series Toggles */}
                              <div className="flex items-center gap-1.5 text-[11px] font-bold">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (showPlanSeries && !showActualSeries) return;
                                    setShowPlanSeries((v) => !v);
                                  }}
                                  className={cn(
                                    'px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer',
                                    showPlanSeries
                                      ? 'neu-inset-sm text-[var(--neu-text)]'
                                      : 'opacity-45 text-[var(--neu-text-muted)]'
                                  )}
                                  title="Tampilkan / sembunyikan seri Plan"
                                >
                                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: chartColors.plan }} />
                                  <span>Plan</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (showActualSeries && !showPlanSeries) return;
                                    setShowActualSeries((v) => !v);
                                  }}
                                  className={cn(
                                    'px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer',
                                    showActualSeries
                                      ? 'neu-inset-sm text-[var(--neu-text)]'
                                      : 'opacity-45 text-[var(--neu-text-muted)]'
                                  )}
                                  title="Tampilkan / sembunyikan seri Aktual"
                                >
                                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: chartColors.actual }} />
                                  <span>Aktual</span>
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => setChartExpanded((v) => !v)}
                                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
                                title={chartExpanded ? 'Keluar layar penuh' : 'Perbesar grafik'}
                              >
                                {chartExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                              </button>
                            </div>
                          </div>

                          <div className={cn('w-full pt-4', chartExpanded ? 'h-[68vh]' : 'h-[290px]')}>
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart
                                data={chartGroups}
                                margin={{ top: 10, right: 12, left: -8, bottom: 4 }}
                                barGap={8}
                                onClick={(state) => {
                                  const clickedDate = state?.activeLabel;
                                  if (typeof clickedDate === 'string' && clickedDate) {
                                    if (isSingleDay && filters.from === clickedDate) {
                                      applyPeriodPreset('7d');
                                    } else {
                                      handleSelectDay(clickedDate);
                                    }
                                  }
                                }}
                                style={{ cursor: 'pointer' }}
                              >
                                <CartesianGrid vertical={false} stroke={chartColors.grid} strokeDasharray="3 3" />
                                <XAxis
                                  dataKey="date"
                                  axisLine={{ stroke: chartColors.grid }}
                                  tickLine={false}
                                  tick={{ fontSize: 11, fill: chartColors.tick, fontWeight: 600 }}
                                  tickFormatter={fmtDateShort}
                                />
                                <YAxis
                                  axisLine={false}
                                  tickLine={false}
                                  tick={{ fontSize: 10.5, fill: chartColors.tick, fontWeight: 500 }}
                                  tickFormatter={fmtCompactAxis}
                                />
                                <Tooltip content={chartTooltip} cursor={{ fill: 'rgba(37, 99, 235, 0.06)', radius: 8 }} />
                                {showPlanSeries && (
                                  <Bar
                                    dataKey="plan"
                                    fill={chartColors.plan}
                                    radius={[7, 7, 0, 0]}
                                    maxBarSize={chartGroups.length <= 2 ? 44 : chartGroups.length <= 7 ? 30 : 22}
                                    animationDuration={300}
                                  />
                                )}
                                {showActualSeries && (
                                  <Bar
                                    dataKey="aktual"
                                    fill={chartColors.actual}
                                    radius={[7, 7, 0, 0]}
                                    maxBarSize={chartGroups.length <= 2 ? 44 : chartGroups.length <= 7 ? 30 : 22}
                                    animationDuration={300}
                                  />
                                )}
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        </div>
                      </article>

                      {/* Top 5 Interactive Customer Contribution */}
                      <article className="lg:col-span-5 neu-card p-5 flex flex-col justify-between">
                        <div>
                          <div className="flex items-start justify-between gap-2 pb-3.5 border-b border-[var(--neu-divider)] mb-3">
                            <div>
                              <h3 className="text-[14.5px] font-extrabold text-[var(--neu-text)] tracking-tight">
                                Kontribusi Customer
                              </h3>
                              <p className="text-[11.5px] text-[var(--neu-text-muted)] mt-0.5">
                                Top {topCustomers.length} dari {customerGroups.length} · klik baris untuk filter
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setViewMode('data')}
                              className="text-xs font-bold text-[var(--neu-accent)] hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <span>Semua</span>
                              <ArrowRight size={13} />
                            </button>
                          </div>

                          <div className="space-y-2">
                            {topCustomers.map((c) => {
                              const pPct = Math.max(2, (c.plan / customerMaxScale) * 100);
                              const aPct = Math.max(2, (c.aktual / customerMaxScale) * 100);
                              const isSelectedCust =
                                filters.customer.length === 1 && filters.customer[0] === c.customer;
                              const isDimmed = filters.customer.length > 0 && !isSelectedCust;

                              return (
                                <button
                                  key={c.customer}
                                  type="button"
                                  onClick={() => toggleCustomerFilter(c.customer)}
                                  className={cn(
                                    'w-full text-left p-2.5 rounded-2xl transition-all cursor-pointer space-y-1.5',
                                    isSelectedCust
                                      ? 'bg-[var(--neu-accent-soft)]/55 ring-1 ring-[var(--neu-accent)]/40'
                                      : 'hover:bg-[var(--neu-row-hover)]',
                                    isDimmed && 'opacity-55 hover:opacity-100'
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-bold text-[var(--neu-text)] truncate">
                                      {c.customer}
                                    </span>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <span className="font-mono text-[10px] text-[var(--neu-text-muted)]">
                                        {fmtInt(c.count)} DO
                                      </span>
                                      <span
                                        className={cn(
                                          'px-2 py-0.5 rounded-lg font-mono text-[10.5px] font-bold neu-inset-sm',
                                          achColorClass(c.achievement)
                                        )}
                                      >
                                        {fmtPct(c.achievement)}%
                                      </span>
                                    </div>
                                  </div>

                                  {/* Slim Paired Comparison Track */}
                                  <div className="space-y-1">
                                    <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                                      <div
                                        className="h-full rounded-full transition-all duration-300"
                                        style={{ width: `${pPct}%`, backgroundColor: chartColors.plan }}
                                      />
                                    </div>
                                    <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                                      <div
                                        className="h-full rounded-full transition-all duration-300"
                                        style={{ width: `${aPct}%`, backgroundColor: chartColors.actual }}
                                      />
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-3 text-[10.5px] text-[var(--neu-text-muted)] tabular-nums">
                                    <span>
                                      Plan <strong className="text-[var(--neu-text-secondary)]">{fmtInt(c.plan)}</strong>
                                    </span>
                                    <span>
                                      Aktual <strong className="text-[var(--neu-text-secondary)]">{fmtInt(c.aktual)}</strong>
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-[var(--neu-divider)] flex items-center justify-between text-[10.5px] text-[var(--neu-text-muted)]">
                          <span>Skala 0 – {fmtInt(customerMaxScale)} pcs</span>
                          <span className="font-mono font-semibold text-[var(--neu-text-secondary)]">
                            {customerGroups.length} customer
                          </span>
                        </div>
                      </article>
                    </section>

                    {/* Recent 6 DO */}
                    <section className="neu-card overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3">
                        <div className="flex items-baseline gap-2.5 flex-wrap">
                          <h3 className="text-[14.5px] font-extrabold text-[var(--neu-text)] tracking-tight">
                            DO Terbaru
                          </h3>
                          <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                            {recentRows.length} transaksi terakhir sesuai filter
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setViewMode('data')}
                          className="text-xs font-bold text-[var(--neu-accent)] hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <span>Tabel Lengkap</span>
                          <ArrowRight size={13} />
                        </button>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="text-[var(--neu-text-muted)] border-b border-[var(--neu-divider)] font-mono uppercase tracking-wider text-[10px]">
                              <th className="py-2.5 px-4">Tanggal</th>
                              <th className="py-2.5 px-3">Nomer DO</th>
                              <th className="py-2.5 px-3">Customer</th>
                              <th className="py-2.5 px-3">Gudang</th>
                              <th className="py-2.5 px-3 text-right">Plan</th>
                              <th className="py-2.5 px-3 text-right">Aktual</th>
                              <th className="py-2.5 px-3">Achievement</th>
                              <th className="py-2.5 px-4 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--neu-divider)] text-[var(--neu-text-secondary)]">
                            {recentRows.map((r) => (
                              <tr
                                key={r.id}
                                onClick={() => {
                                  setSearchText(r.nomerDo);
                                  setViewMode('data');
                                  setPage(1);
                                }}
                                title="Klik untuk detail di Data Pengiriman"
                                className="hover:bg-[var(--neu-row-hover)] transition-colors cursor-pointer"
                              >
                                <td className="py-2.5 px-4 whitespace-nowrap font-mono">{fmtDateShort(r.date)}</td>
                                <td className="py-2.5 px-3 font-bold text-[var(--neu-text)] font-mono">{r.nomerDo}</td>
                                <td className="py-2.5 px-3">{r.customer}</td>
                                <td className="py-2.5 px-3 whitespace-nowrap">{r.gudang}</td>
                                <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(r.plan)}</td>
                                <td className="py-2.5 px-3 text-right tabular-nums">{fmtInt(r.aktual)}</td>
                                <td className={cn('py-2.5 px-3 font-bold tabular-nums', achColorClass(r.achievement))}>
                                  {fmtPct(r.achievement)}%
                                </td>
                                <td className="py-2.5 px-4 text-right">
                                  <span className={cn('px-2 py-0.5 rounded-lg text-[10.5px] font-bold', statusChipClasses(r.status))}>
                                    {r.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </>
                )}
              </motion.div>
            ) : (
              /* ═════════════════════════════════════════════════════════════════════ */
              /* DATA PENGIRIMAN TAB                                                   */
              /* ═════════════════════════════════════════════════════════════════════ */
              <motion.div
                key="data"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="space-y-4 pb-10"
              >
            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { label: 'DO', val: fmtInt(summary.doCount) },
                { label: 'Gudang', val: fmtInt(summary.gudangCount) },
                { label: 'Plan', val: `${fmtInt(summary.plan)} pcs` },
                { label: 'Aktual', val: `${fmtInt(summary.aktual)} pcs` },
                { label: 'Achievement', val: `${fmtPct(summary.achievement)}%`, cls: achColorClass(summary.achievement) },
              ].map((s) => (
                <div key={s.label} className="neu-card-sm px-4 py-3">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] block">
                    {s.label}
                  </span>
                  <strong className={cn('text-sm sm:text-base font-extrabold tabular-nums', s.cls || 'text-[var(--neu-text)]')}>
                    {s.val}
                  </strong>
                </div>
              ))}
            </div>

            <section className="neu-card p-4 sm:p-6 space-y-4">
              {/* Toolbar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-wrap flex-1">
                  <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] z-10"
                    />
                    <input
                      type="search"
                      value={searchText}
                      onChange={(e) => {
                        setSearchText(e.target.value);
                        setPage(1);
                        setSelectedIds({});
                      }}
                      placeholder="Cari Nomer DO, Customer, Gudang..."
                      className="neu-input w-full h-9 pl-9 pr-3 rounded-xl text-xs font-medium"
                    />
                  </div>

                  <div className="neu-inset-sm p-0.5 rounded-xl flex items-center text-[11px] font-bold flex-wrap">
                    {([
                      { key: '', label: 'Semua', count: statusCounts.all },
                      { key: 'Shortage', label: 'Shortage', count: statusCounts.Shortage },
                      { key: 'Over', label: 'Over', count: statusCounts.Over },
                      { key: 'Fulfillment', label: 'Fulfillment', count: statusCounts.Fulfillment },
                    ] as const).map((tab) => (
                      <button
                        key={tab.key || 'all'}
                        type="button"
                        onClick={() => {
                          setStatusFilter(tab.key);
                          setPage(1);
                          setSelectedIds({});
                        }}
                        className={cn(
                          'px-2.5 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer transition-neu',
                          statusFilter === tab.key
                            ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                            : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        <span>{tab.label}</span>
                        <span className="font-mono text-[10px] opacity-75">{tab.count}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {canManage && selectedIdList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDeleteIds(selectedIdList)}
                      className="h-9 px-3 rounded-xl text-xs font-bold bg-[var(--neu-red-soft)] text-[var(--neu-red)] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 size={13} />
                      <span>Hapus ({selectedIdList.length})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleExportCsv}
                    disabled={!tableRows.length}
                    className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Download size={13} />
                    <span>CSV</span>
                  </button>

                  <label className="flex items-center gap-2 text-xs text-[var(--neu-text-muted)] font-semibold">
                    <span>Baris</span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                        setSelectedIds({});
                      }}
                      className="neu-input h-9 px-2.5 rounded-xl text-xs font-bold"
                    >
                      {[10, 15, 25, 50].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {pagedRows.length === 0 ? (
                <div className="py-12 text-center space-y-3">
                  <p className="text-sm font-bold text-[var(--neu-text)]">
                    {filteredRows.length === 0 && isSingleDay
                      ? `Belum ada data DO pada ${fmtDateId(filters.from)}`
                      : 'Tidak ada data DO'}
                  </p>
                  <p className="text-xs text-[var(--neu-text-muted)]">
                    {filteredRows.length === 0 && isSingleDay
                      ? `Jam kerja operasional: ${shiftWindowLabel}.`
                      : 'Ubah kata kunci pencarian atau filter status.'}
                  </p>
                  {filteredRows.length === 0 && (
                    <div className="flex items-center justify-center gap-2 flex-wrap">
                      {filterOptions.dateMax && filterOptions.dateMax !== filters.from && (
                        <button
                          type="button"
                          onClick={() => handleSelectDay(filterOptions.dateMax)}
                          className="h-8 px-3.5 rounded-xl text-xs font-bold neu-btn-primary cursor-pointer"
                        >
                          Data Terakhir ({fmtDateId(filterOptions.dateMax)})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleShowAllDates}
                        className="h-8 px-3.5 rounded-xl text-xs font-bold neu-btn cursor-pointer"
                      >
                        Tampilkan Semua
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-[var(--neu-text-muted)] border-b border-[var(--neu-divider)] font-mono uppercase tracking-wider text-[10px]">
                          {canManage && (
                            <th className="py-2.5 px-2.5 w-8">
                              <input
                                type="checkbox"
                                checked={pagedRows.length > 0 && pagedRows.every((r) => selectedIds[r.id])}
                                onChange={(e) => {
                                  const next: Record<string, boolean> = {};
                                  if (e.target.checked) pagedRows.forEach((r) => (next[r.id] = true));
                                  setSelectedIds(next);
                                }}
                                aria-label="Pilih semua baris di halaman"
                                className="rounded accent-[var(--neu-accent)]"
                              />
                            </th>
                          )}
                          {(
                            [
                              { k: 'date', l: 'Tanggal' },
                              { k: 'nomerDo', l: 'Nomer DO' },
                              { k: 'customer', l: 'Customer' },
                              { k: 'gudang', l: 'Gudang' },
                              { k: 'week', l: 'Week' },
                              { k: 'plan', l: 'Plan', right: true },
                              { k: 'aktual', l: 'Aktual', right: true },
                              { k: 'gap', l: 'GAP', right: true },
                              { k: 'achievement', l: 'Ach' },
                              { k: 'status', l: 'Status' },
                            ] as { k: SortKey; l: string; right?: boolean }[]
                          ).map((col) => (
                            <th key={col.k} className={cn('py-2.5 px-2.5', col.right && 'text-right')}>
                              <button
                                type="button"
                                onClick={() => toggleSort(col.k)}
                                className={cn(
                                  'inline-flex items-center gap-1 cursor-pointer hover:text-[var(--neu-text)]',
                                  sortKey === col.k && 'text-[var(--neu-accent)] font-bold'
                                )}
                              >
                                <span>{col.l}</span>
                                <ArrowUpDown size={11} className="opacity-60" />
                              </button>
                            </th>
                          ))}
                          {canManage && <th className="py-2.5 px-2 w-10" />}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)] text-[var(--neu-text-secondary)]">
                        {pagedRows.map((r) => (
                          <tr key={r.id} className="hover:bg-[var(--neu-row-hover)] transition-colors">
                            {canManage && (
                              <td className="py-2.5 px-2.5">
                                <input
                                  type="checkbox"
                                  checked={!!selectedIds[r.id]}
                                  onChange={(e) =>
                                    setSelectedIds((p) => ({ ...p, [r.id]: e.target.checked }))
                                  }
                                  className="rounded accent-[var(--neu-accent)]"
                                />
                              </td>
                            )}
                            <td className="py-2.5 px-2.5 whitespace-nowrap font-mono">{fmtDateId(r.date)}</td>
                            <td className="py-2.5 px-2.5 font-bold text-[var(--neu-text)] font-mono">{r.nomerDo}</td>
                            <td className="py-2.5 px-2.5">{r.customer}</td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap">{r.gudang}</td>
                            <td className="py-2.5 px-2.5 font-mono text-[var(--neu-text-muted)]">{r.week}</td>
                            <td className="py-2.5 px-2.5 text-right tabular-nums">{fmtInt(r.plan)}</td>
                            <td className="py-2.5 px-2.5 text-right tabular-nums">{fmtInt(r.aktual)}</td>
                            <td
                              className={cn(
                                'py-2.5 px-2.5 text-right font-bold tabular-nums',
                                r.gap > 0
                                  ? 'text-[var(--neu-red)]'
                                  : r.gap < 0
                                    ? 'text-[var(--neu-amber)]'
                                    : 'text-[var(--neu-text-muted)]'
                              )}
                            >
                              {fmtInt(r.gap)}
                            </td>
                            <td className={cn('py-2.5 px-2.5 font-bold tabular-nums', achColorClass(r.achievement))}>
                              {fmtPct(r.achievement)}%
                            </td>
                            <td className="py-2.5 px-2.5">
                              <span className={cn('px-2 py-0.5 rounded-lg text-[10.5px] font-bold', statusChipClasses(r.status))}>
                                {r.status}
                              </span>
                            </td>
                            {canManage && (
                              <td className="py-2.5 px-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => setDeleteIds([r.id])}
                                  className="p-1.5 rounded-lg text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)] cursor-pointer"
                                  title={`Hapus DO ${r.nomerDo}`}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card List */}
                  <div className="md:hidden space-y-3">
                    {pagedRows.map((r) => (
                      <article key={r.id} className="neu-inset-sm p-3.5 rounded-2xl space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono text-xs font-extrabold text-[var(--neu-text)]">
                              {r.nomerDo}
                            </div>
                            <div className="text-xs font-semibold text-[var(--neu-text-secondary)]">
                              {r.customer}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className={cn('px-2 py-0.5 rounded-lg text-[10px] font-bold', statusChipClasses(r.status))}>
                              {r.status}
                            </span>
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => setDeleteIds([r.id])}
                                className="p-1.5 rounded-lg text-[var(--neu-red)] bg-[var(--neu-red-soft)]"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--neu-text-muted)]">
                          <span>{fmtDateId(r.date)}</span>
                          <span>·</span>
                          <span>{r.gudang}</span>
                          <span>·</span>
                          <span>{r.week}</span>
                        </div>
                        <div className="grid grid-cols-4 gap-2 pt-2 border-t border-[var(--neu-divider)] text-[11px] tabular-nums">
                          <div>
                            <span className="block text-[10px] text-[var(--neu-text-muted)]">Plan</span>
                            <strong>{fmtInt(r.plan)}</strong>
                          </div>
                          <div>
                            <span className="block text-[10px] text-[var(--neu-text-muted)]">Aktual</span>
                            <strong>{fmtInt(r.aktual)}</strong>
                          </div>
                          <div>
                            <span className="block text-[10px] text-[var(--neu-text-muted)]">GAP</span>
                            <strong>{fmtInt(r.gap)}</strong>
                          </div>
                          <div>
                            <span className="block text-[10px] text-[var(--neu-text-muted)]">Ach</span>
                            <strong className={achColorClass(r.achievement)}>{fmtPct(r.achievement)}%</strong>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>

                  {/* Pagination Footer */}
                  <div className="pt-3 border-t border-[var(--neu-divider)] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[var(--neu-text-muted)]">
                    <span>
                      {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, tableRows.length)} dari{' '}
                      {fmtInt(tableRows.length)} DO
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer disabled:opacity-40"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <span className="px-3 py-1 rounded-xl neu-inset-sm font-mono text-xs font-bold text-[var(--neu-text)]">
                        {safePage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer disabled:opacity-40"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          </motion.div>
        )}
          </AnimatePresence>
        )}
      </div>

      {/* Modals */}
      {filterModalOpen && (
        <DeliveryFilterModal
          open={filterModalOpen}
          onClose={() => setFilterModalOpen(false)}
          filters={filters}
          setFilters={(next) => {
            setFilters(next);
            setPage(1);
            setSelectedIds({});
          }}
          options={filterOptions}
          filteredCount={filteredRows.length}
          totalCount={rows.length}
          onReset={() => {
            setFilters(dpEmptyFilters());
            setStatusFilter('');
            setPage(1);
            setSelectedIds({});
          }}
        />
      )}

      {addModalOpen && (
        <AddDeliveryModal
          open={addModalOpen}
          onClose={() => setAddModalOpen(false)}
          defaultGudangId={defaultGudangId}
          customerOptions={customerOptions}
          onSaved={(newRow) => {
            setAddModalOpen(false);
            fetchDeliveries();
            showToast(`DO ${newRow.nomerDo} berhasil disimpan.`);
          }}
          onSwitchToImport={() => {
            setAddModalOpen(false);
            setImportModalOpen(true);
          }}
        />
      )}

      {importModalOpen && (
        <ImportDeliveryModal
          open={importModalOpen}
          onClose={() => setImportModalOpen(false)}
          defaultGudangId={defaultGudangId}
          onImported={(importedCount, skippedCount) => {
            setImportModalOpen(false);
            fetchDeliveries();
            showToast(
              `${importedCount} DO berhasil diimpor${skippedCount ? ` (${skippedCount} dilewati)` : ''}.`
            );
          }}
        />
      )}

      {deleteIds && deleteIds.length > 0 && (
        <ConfirmDeleteDeliveryModal
          open={true}
          onClose={() => setDeleteIds(null)}
          ids={deleteIds}
          rows={rows}
          onDeleted={(deletedCount) => {
            setDeleteIds(null);
            setSelectedIds({});
            fetchDeliveries();
            showToast(`${deletedCount} DO berhasil dihapus.`);
          }}
        />
      )}

      {/* Salin Grafik Preview Modal */}
      {previewOpen && capturedImageUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
          <div className="neu-float max-w-3xl w-full overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  Pratinjau Gambar Delivery Performance
                </h3>
                <p className="text-[11.5px] text-[var(--neu-text-muted)]">
                  Klik tombol di bawah atau klik kanan gambar lalu pilih &ldquo;Copy Image&rdquo;
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="p-4 overflow-y-auto max-h-[62vh] bg-[var(--neu-bg)] flex justify-center">
              <img
                src={capturedImageUrl}
                alt="Delivery Performance Preview"
                className="rounded-xl border border-[var(--neu-border)] max-w-full h-auto object-contain"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-[var(--neu-divider)] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleDownloadFromModal}
                className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={13} /> Unduh PNG
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="h-9 px-3.5 rounded-xl text-xs font-bold text-[var(--neu-text-muted)] cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={handleCopyFromModal}
                  className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy size={13} /> Salin ke Clipboard
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DeliveryPerformancePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center">
          <Loader2 className="w-7 h-7 animate-spin text-[var(--neu-accent)]" />
        </div>
      }
    >
      <DeliveryPerformanceContent />
    </Suspense>
  );
}
