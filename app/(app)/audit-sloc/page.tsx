'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  FileSpreadsheet,
  Upload,
  Download,
  Search,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  X,
  ClipboardCheck,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { GUDANG_LIST } from '@/lib/gudang';
import { PageHeader } from '@/components/PageHeader';
import {
  AuditSlocChart,
  SlocStatItem,
  OverallBreakdownData,
} from '@/components/AuditSlocChart';
import { cn } from '@/lib/utils';

interface AuditItem {
  id: string;
  plant: string;
  sloc: string;
  material: string;
  batch: string | null;
  sapQty: number;
  eomKg: number;
  qtyAudit: number;
  kgAudit: number;
  diffKgAudit: number;
  diffQty: number;
  sapRef: number | null;
  actual: number | null;
  diffAudit: number | null;
  status: 'MATCH' | 'DEFICIT' | 'SURPLUS';
}

interface AuditSession {
  id: string;
  title: string;
  dateStr: string;
  plant: string | null;
  gudangId: number | null;
  fileName: string | null;
  totalItems: number;
  totalQtySap: number;
  totalKgSap: number;
  totalQtyAudit: number;
  totalKgAudit: number;
  totalDiffQty: number;
  totalDiffKg: number;
  matchCount: number;
  diffCount: number;
  createdAt: string;
}

const EASE = [0.23, 1, 0.32, 1] as const;

function AuditSlocContent() {
  const { data: session, status } = useSession();
  const isAdmin = session?.user?.role === 'admin';
  const userPerms = session?.user?.permissions ?? [];
  const hasAccess = isAdmin || userPerms.includes('audit-sloc');
  const canDeleteAudit = isAdmin || userPerms.includes('audit-sloc:delete');
  const router = useRouter();
  const searchParams = useSearchParams();

  const [sessions, setSessions] = useState<AuditSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [currentSession, setCurrentSession] = useState<AuditSession | null>(null);
  const [items, setItems] = useState<AuditItem[]>([]);
  const [availableSlocs, setAvailableSlocs] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [page, setPage] = useState<number>(1);
  const [limit, setLimit] = useState<number>(50);
  const [totalItems, setTotalItems] = useState<number>(0);

  // Dates with audit sessions (newest -> oldest)
  const availableDates = useMemo(() => {
    const set = new Set<string>();
    sessions.forEach(s => {
      if (s.dateStr) set.add(s.dateStr);
    });
    return Array.from(set).sort().reverse();
  }, [sessions]);

  // Sessions for currently selected date
  const sessionsOnSelectedDate = useMemo(() => {
    if (!selectedDate) return [];
    return sessions.filter(s => s.dateStr === selectedDate);
  }, [sessions, selectedDate]);

  // Filters & interactive chart drill-down
  const [search, setSearch] = useState<string>('');
  const [selectedSloc, setSelectedSloc] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedGudang, setSelectedGudang] = useState<number | null>(null);
  const [slocStats, setSlocStats] = useState<SlocStatItem[]>([]);
  const [overallBreakdown, setOverallBreakdown] = useState<OverallBreakdownData | null>(null);
  const [showTable, setShowTable] = useState<boolean>(false);

  const tableRef = useRef<HTMLDivElement>(null);

  // Change date and auto-select matching session
  const handleDateChange = useCallback(
    (newDate: string) => {
      setSelectedDate(newDate);
      setPage(1);
      const matching = sessions.filter(s => s.dateStr === newDate);
      if (matching.length > 0) {
        setSelectedSessionId(matching[0].id);
      } else {
        setSelectedSessionId('');
        setCurrentSession(null);
        setItems([]);
        setTotalItems(0);
        setSlocStats([]);
        setOverallBreakdown(null);
      }
    },
    [sessions]
  );

  // Step across available audit dates (-1 older, +1 newer)
  const activeDateIdx = useMemo(
    () => (selectedDate ? availableDates.indexOf(selectedDate) : -1),
    [availableDates, selectedDate]
  );

  const stepAuditDate = useCallback(
    (direction: -1 | 1) => {
      if (availableDates.length === 0) return;
      if (activeDateIdx !== -1) {
        const nextIdx = activeDateIdx - direction;
        if (nextIdx >= 0 && nextIdx < availableDates.length) {
          handleDateChange(availableDates[nextIdx]);
        }
        return;
      }
      // Selected date has no session: jump to nearest older or newer session date
      if (direction === -1) {
        const older = availableDates.find(d => d < selectedDate);
        handleDateChange(older ?? availableDates[availableDates.length - 1]);
      } else {
        const newer = [...availableDates].reverse().find(d => d > selectedDate);
        handleDateChange(newer ?? availableDates[0]);
      }
    },
    [availableDates, activeDateIdx, selectedDate, handleDateChange]
  );

  const canStepPrev =
    availableDates.length > 0 &&
    (activeDateIdx === -1
      ? availableDates.some(d => d < selectedDate)
      : activeDateIdx < availableDates.length - 1);

  const canStepNext =
    availableDates.length > 0 &&
    (activeDateIdx === -1
      ? availableDates.some(d => d > selectedDate)
      : activeDateIdx > 0);

  const scrollToTable = useCallback(() => {
    setTimeout(() => {
      tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 90);
  }, []);

  const handleClearFilters = useCallback(() => {
    setSelectedSloc('');
    setSelectedStatus('ALL');
    setSearch('');
    setPage(1);
  }, []);

  const handleCloseTable = useCallback(() => {
    setShowTable(false);
    handleClearFilters();
  }, [handleClearFilters]);

  const handleOpenTableWithSloc = useCallback(
    (sloc: string) => {
      setSelectedSloc(sloc);
      setPage(1);
      if (sloc) {
        setShowTable(true);
        scrollToTable();
      }
    },
    [scrollToTable]
  );

  const handleOpenTableWithStatus = useCallback(
    (st: string) => {
      setSelectedStatus(st);
      setPage(1);
      if (st && st !== 'ALL') {
        setShowTable(true);
        scrollToTable();
      }
    },
    [scrollToTable]
  );

  const handleToggleKpiStatus = useCallback(
    (st: 'MATCH' | 'DIFF') => {
      setSelectedStatus(prev => {
        const next = prev === st ? 'ALL' : st;
        if (next !== 'ALL') {
          setShowTable(true);
          scrollToTable();
        }
        return next;
      });
      setPage(1);
    },
    [scrollToTable]
  );

  // Upload Modal State
  const [isUploadOpen, setIsUploadOpen] = useState<boolean>(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState<string>('');
  const [uploadDate, setUploadDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string>('');
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Initialize gudang from user session or search params
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
      return;
    }
    if (status === 'authenticated' && !hasAccess) {
      router.push('/');
      return;
    }

    if (status === 'authenticated' && session?.user) {
      if (session.user.role !== 'admin' && session.user.gudangId) {
        setSelectedGudang(session.user.gudangId);
      } else {
        const paramGudang = searchParams.get('gudangId');
        if (paramGudang) setSelectedGudang(parseInt(paramGudang, 10));
      }
    }
  }, [status, hasAccess, session, router, searchParams]);

  // Load audit sessions list
  const fetchSessions = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (selectedGudang) params.set('gudangId', String(selectedGudang));

      const res = await fetch(`/api/audit-sloc?${params.toString()}`);
      if (!res.ok) throw new Error('Gagal mengambil daftar sesi audit');
      const data = await res.json();
      const list: AuditSession[] = data.sessions || [];
      setSessions(list);

      if (list.length > 0) {
        setSelectedDate(prevDate => {
          const targetDate =
            prevDate && list.some(s => s.dateStr === prevDate) ? prevDate : list[0].dateStr;

          const matching = list.filter(s => s.dateStr === targetDate);
          if (matching.length > 0) {
            setSelectedSessionId(prevId => {
              const stillValid = matching.some(s => s.id === prevId);
              return stillValid ? prevId : matching[0].id;
            });
          } else {
            setSelectedSessionId('');
            setCurrentSession(null);
            setItems([]);
            setTotalItems(0);
            setSlocStats([]);
            setOverallBreakdown(null);
          }

          return targetDate;
        });
      } else {
        setSelectedSessionId('');
        setCurrentSession(null);
        setItems([]);
        setTotalItems(0);
        setSlocStats([]);
        setOverallBreakdown(null);
      }
    } catch (err) {
      console.error('Error fetching sessions:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedGudang]);

  useEffect(() => {
    if (status === 'authenticated' && hasAccess) {
      fetchSessions();
    }
  }, [status, hasAccess, fetchSessions]);

  // Load items for the selected session
  const fetchSessionItems = useCallback(async () => {
    if (!selectedSessionId) return;

    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set('sessionId', selectedSessionId);
      params.set('page', String(page));
      params.set('limit', String(limit));
      if (search) params.set('search', search);
      if (selectedSloc) params.set('sloc', selectedSloc);
      if (selectedStatus && selectedStatus !== 'ALL') params.set('status', selectedStatus);

      const res = await fetch(`/api/audit-sloc?${params.toString()}`);
      if (!res.ok) throw new Error('Gagal mengambil data item audit');
      const data = await res.json();

      setCurrentSession(data.session);
      setItems(data.items || []);
      setTotalItems(data.total || 0);
      setAvailableSlocs(data.availableSlocs || []);
      if (data.slocStats) setSlocStats(data.slocStats);
      if (data.overallBreakdown) setOverallBreakdown(data.overallBreakdown);
    } catch (err) {
      console.error('Error fetching items:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedSessionId, page, limit, search, selectedSloc, selectedStatus]);

  useEffect(() => {
    if (selectedSessionId) {
      fetchSessionItems();
    }
  }, [selectedSessionId, fetchSessionItems]);

  // Handle file select / drop
  const applySelectedFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      setUploadFile(file);
      setUploadError('');
      if (!uploadTitle) {
        const nameWithoutExt = file.name.replace(/\.[^/.]+$/, '');
        setUploadTitle(`Audit SLoc - ${nameWithoutExt}`);
      }
    },
    [uploadTitle]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    applySelectedFile(e.target.files?.[0]);
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    applySelectedFile(e.dataTransfer.files?.[0]);
  };

  // Submit file upload
  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    setIsSubmitting(true);

    try {
      if (!uploadFile) {
        throw new Error('Pilih file Excel atau CSV terlebih dahulu');
      }
      const formData = new FormData();
      formData.append('file', uploadFile);
      formData.append('title', uploadTitle || `Audit SLoc - ${uploadDate}`);
      formData.append('dateStr', uploadDate);
      if (selectedGudang) {
        formData.append('gudangId', String(selectedGudang));
      }

      const res = await fetch('/api/audit-sloc', {
        method: 'POST',
        body: formData,
      });

      const result = await res.json();
      if (!res.ok) {
        throw new Error(result.error || 'Terjadi kesalahan saat menyimpan data audit');
      }

      setIsUploadOpen(false);
      setUploadFile(null);
      setUploadTitle('');
      if (result.session?.dateStr) {
        setSelectedDate(result.session.dateStr);
      }
      setSelectedSessionId(result.session.id);
      await fetchSessions();
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Gagal memproses file audit');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete current session
  const handleDeleteSession = async () => {
    if (!canDeleteAudit) {
      alert('Role Anda tidak memiliki izin untuk menghapus sesi audit.');
      return;
    }
    if (!selectedSessionId || !currentSession) return;
    const confirmDelete = window.confirm(
      `Hapus sesi audit "${currentSession.title}" beserta seluruh baris datanya? Tindakan ini tidak dapat dibatalkan.`
    );
    if (!confirmDelete) return;

    try {
      setLoading(true);
      const res = await fetch(`/api/audit-sloc?sessionId=${selectedSessionId}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Gagal menghapus sesi');
      setSelectedSessionId('');
      await fetchSessions();
    } catch (err) {
      console.error('Error deleting session:', err);
      alert('Gagal menghapus sesi audit.');
    } finally {
      setLoading(false);
    }
  };

  // Export current table to Excel
  const handleExportExcel = () => {
    if (!isAdmin) {
      alert('Hanya admin yang memiliki izin untuk mengekspor data.');
      return;
    }
    if (items.length === 0) {
      alert('Tidak ada data yang dapat diekspor');
      return;
    }

    const exportRows = items.map(item => ({
      Plant: item.plant,
      SLoc: item.sloc,
      Material: item.material,
      Batch: item.batch || '',
      SAP: item.sapQty,
      Eom: item.eomKg,
      'Qty Audit': item.qtyAudit,
      'KG Audit': item.kgAudit,
      'Diff KG Audit': item.diffKgAudit,
      Diff: item.diffQty,
      'SAP Ref': item.sapRef ?? '',
      Actual: item.actual ?? '',
      'Diff Audit': item.diffAudit ?? '',
      Status:
        item.status === 'MATCH'
          ? 'Match'
          : item.status === 'DEFICIT'
            ? 'Mismatch (-)'
            : 'Mismatch (+)',
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Audit SLoc');

    const fileName = `Audit_SLoc_${currentSession?.dateStr || 'export'}_${Date.now()}.xlsx`;
    XLSX.writeFile(workbook, fileName);
  };

  // Metrics & presentation derivations
  const accuracyPct = useMemo(() => {
    if (!currentSession || currentSession.totalItems === 0) return 0;
    return (currentSession.matchCount / currentSession.totalItems) * 100;
  }, [currentSession]);

  const accuracyColorClass =
    accuracyPct >= 95
      ? 'text-[var(--neu-green)]'
      : accuracyPct >= 85
        ? 'text-[var(--neu-amber)]'
        : 'text-[var(--neu-red)]';

  const accuracyBarColor =
    accuracyPct >= 95
      ? 'var(--neu-green-bar)'
      : accuracyPct >= 85
        ? 'var(--neu-amber-bar)'
        : 'var(--neu-red-bar)';

  const scopeBadgeText = useMemo(() => {
    if (currentSession) {
      if (currentSession.gudangId) {
        return GUDANG_LIST.find(g => g.gudangId === currentSession.gudangId)?.name.toUpperCase() || `GD. ${currentSession.gudangId}`;
      }
      return 'TANPA GUDANG';
    }
    if (selectedGudang) {
      return GUDANG_LIST.find(g => g.gudangId === selectedGudang)?.name.toUpperCase() || `GD. ${selectedGudang}`;
    }
    return 'SEMUA GUDANG';
  }, [selectedGudang, currentSession]);

  const statusLabel = useMemo(() => {
    switch (selectedStatus) {
      case 'MATCH':
        return 'Match';
      case 'DEFICIT':
        return 'Mismatch (-)';
      case 'SURPLUS':
        return 'Mismatch (+)';
      case 'DIFF':
        return 'Mismatch';
      default:
        return '';
    }
  }, [selectedStatus]);

  const hasActiveFilters = Boolean(selectedSloc || (selectedStatus && selectedStatus !== 'ALL') || search);
  const totalPages = Math.ceil(totalItems / limit) || 1;

  if (status === 'authenticated' && !hasAccess) {
    return null;
  }

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)] pb-14 transition-colors">
      {/* ─── Streamlined Page Header ─── */}
      <PageHeader
        icon={ClipboardCheck}
        title="Audit SLoc"
        subtitle="Rekonsiliasi stok fisik per storage location vs SAP"
      >
        <button
          type="button"
          onClick={() => {
            if (selectedDate) setUploadDate(selectedDate);
            setUploadError('');
            setIsUploadOpen(true);
          }}
          className="neu-btn-primary h-8 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Upload size={13} strokeWidth={2.4} />
          <span className="hidden sm:inline">Upload</span>
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={items.length === 0}
            className="neu-btn h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
            title="Export Excel"
          >
            <Download size={13} strokeWidth={2.3} />
            <span className="hidden sm:inline">Export</span>
          </button>
        )}

        {canDeleteAudit && currentSession && (
          <button
            type="button"
            onClick={handleDeleteSession}
            className="neu-btn h-8 w-8 rounded-xl inline-flex items-center justify-center text-[var(--neu-red)] cursor-pointer"
            title="Hapus sesi audit"
            aria-label="Hapus sesi audit"
          >
            <Trash2 size={13} strokeWidth={2.2} />
          </button>
        )}
      </PageHeader>

      {/* ─── Main Content Container ─── */}
      <main className="max-w-[1600px] mx-auto px-3 sm:px-6 pt-5 space-y-5">
        {/* ─── Unified Control & Executive KPI Panel ─── */}
        {(sessions.length > 0 || selectedGudang !== null || !loading) && (
          <section className="neu-card overflow-hidden">
            {/* Row A: Scope, Metadata & Period/Session Switchers */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-[var(--neu-divider)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                <span className="neu-chip">{scopeBadgeText}</span>
                {currentSession ? (
                  <>
                    <span className="font-mono text-[11px] font-semibold text-[var(--neu-text-secondary)]">
                      Plant {currentSession.plant || '1105'} · {availableSlocs.length} SLoc ·{' '}
                      {currentSession.totalItems.toLocaleString('id-ID')} item
                    </span>
                    {sessionsOnSelectedDate.length <= 1 && currentSession.title && (
                      <span className="text-[11px] text-[var(--neu-text-muted)] truncate max-w-[260px]">
                        · {currentSession.title}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="font-mono text-[11px] text-[var(--neu-text-muted)]">
                    {selectedDate ? `STO ${selectedDate}` : 'Belum ada sesi terpilih'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Multiple Sessions Switcher (only when >1 session on selected date) */}
                {sessionsOnSelectedDate.length > 1 && (
                  <select
                    value={selectedSessionId || ''}
                    onChange={e => {
                      setSelectedSessionId(e.target.value);
                      setPage(1);
                    }}
                    aria-label="Pilih sesi audit"
                    className="neu-input h-8 px-2.5 rounded-xl text-[11.5px] font-bold cursor-pointer max-w-[190px] truncate"
                  >
                    {sessionsOnSelectedDate.map((s, idx) => (
                      <option key={s.id} value={s.id}>
                        Sesi {idx + 1}: {s.title} ({s.totalItems})
                      </option>
                    ))}
                  </select>
                )}

                {/* Audit Date Stepper (< [date] >) */}
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => stepAuditDate(-1)}
                    disabled={!canStepPrev}
                    title="Tanggal audit sebelumnya"
                    aria-label="Tanggal audit sebelumnya"
                    className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={e => handleDateChange(e.target.value)}
                    aria-label="Filter tanggal audit"
                    className="neu-input h-8 px-2.5 rounded-xl text-[11.5px] font-bold font-mono cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => stepAuditDate(1)}
                    disabled={!canStepNext}
                    title="Tanggal audit berikutnya"
                    aria-label="Tanggal audit berikutnya"
                    className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>

                {/* Warehouse switcher (admin only) */}
                {isAdmin && (
                  <select
                    value={selectedGudang ?? ''}
                    onChange={e => {
                      const val = e.target.value ? parseInt(e.target.value, 10) : null;
                      setSelectedGudang(val);
                      setPage(1);
                    }}
                    aria-label="Filter gudang"
                    className="neu-input h-8 px-2.5 rounded-xl text-[11.5px] font-bold cursor-pointer max-w-[175px]"
                  >
                    <option value="">Semua Gudang</option>
                    {GUDANG_LIST.map(g => (
                      <option key={g.gudangId} value={g.gudangId}>
                        {g.name} ({g.prefix})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Row B: Unified 4-Column Divided KPI Strip */}
            {currentSession && (
              <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-[var(--neu-divider)]">
                {/* 1. Total Item Baris */}
                <div className="px-5 py-4 flex flex-col justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-accent)]" />
                    Total Item Baris
                  </span>
                  <div className="text-[22px] sm:text-[24px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight">
                    {currentSession.totalItems.toLocaleString('id-ID')}{' '}
                    <span className="font-mono text-xs font-medium text-[var(--neu-text-muted)]">
                      baris
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Plant {currentSession.plant || '1105'} · {availableSlocs.length} SLoc terdata
                  </p>
                </div>

                {/* 2. Total Fisik Audit */}
                <div className="px-5 py-4 flex flex-col justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-green-bar)]" />
                    Total Fisik Audit
                  </span>
                  <div className="text-[22px] sm:text-[24px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight">
                    {currentSession.totalQtyAudit.toLocaleString('id-ID')}{' '}
                    <span className="font-mono text-xs font-medium text-[var(--neu-text-muted)]">
                      pcs
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--neu-text-muted)] tabular-nums">
                    {(currentSession.totalKgAudit / 1000).toLocaleString('id-ID', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    ton ({currentSession.totalKgAudit.toLocaleString('id-ID')} kg)
                  </p>
                </div>

                {/* 3. Selisih Net (Audit - SAP) — interactive drilldown to Mismatch */}
                <button
                  type="button"
                  onClick={() => handleToggleKpiStatus('DIFF')}
                  disabled={currentSession.diffCount === 0}
                  className={cn(
                    'px-5 py-4 flex flex-col justify-between gap-1 text-left transition-colors',
                    currentSession.diffCount > 0 && 'hover:bg-[var(--neu-row-hover)] cursor-pointer',
                    selectedStatus === 'DIFF' && 'bg-[var(--neu-accent-soft)]/50'
                  )}
                  title={
                    currentSession.diffCount > 0
                      ? 'Klik untuk filter baris selisih pada tabel'
                      : 'Tidak ada selisih'
                  }
                >
                  <div className="flex items-center justify-between w-full font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{
                          backgroundColor:
                            currentSession.totalDiffQty < 0
                              ? 'var(--neu-red-bar)'
                              : currentSession.totalDiffQty > 0
                                ? 'var(--neu-amber-bar)'
                                : 'var(--neu-green-bar)',
                        }}
                      />
                      Selisih Net
                    </span>
                    <span>Audit - SAP</span>
                  </div>
                  <div
                    className={cn(
                      'text-[22px] sm:text-[24px] font-extrabold tabular-nums leading-tight',
                      currentSession.totalDiffQty < 0
                        ? 'text-[var(--neu-red)]'
                        : currentSession.totalDiffQty > 0
                          ? 'text-[var(--neu-amber)]'
                          : 'text-[var(--neu-green)]'
                    )}
                  >
                    {currentSession.totalDiffQty > 0 ? '+' : ''}
                    {currentSession.totalDiffQty.toLocaleString('id-ID')}{' '}
                    <span className="font-mono text-xs font-medium text-[var(--neu-text-muted)]">
                      pcs
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--neu-text-muted)] tabular-nums">
                    {currentSession.totalDiffKg === 0 ? (
                      <span className="text-[var(--neu-green)] font-semibold">Sesuai SAP (0 kg)</span>
                    ) : (
                      <span>
                        Selisih berat:{' '}
                        <strong
                          className={
                            currentSession.totalDiffKg < 0
                              ? 'text-[var(--neu-red)]'
                              : 'text-[var(--neu-amber)]'
                          }
                        >
                          {currentSession.totalDiffKg > 0 ? '+' : ''}
                          {(currentSession.totalDiffKg / 1000).toLocaleString('id-ID', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          ton
                        </strong>
                      </span>
                    )}
                  </p>
                </button>

                {/* 4. Akurasi Kesesuaian — interactive match / mismatch quick filter */}
                <div className="px-5 py-4 flex flex-col justify-between gap-1.5">
                  <div className="flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    <span>Akurasi STO</span>
                    <span>Target ≥95%</span>
                  </div>
                  <div className={cn('text-[22px] sm:text-[24px] font-extrabold tabular-nums leading-tight', accuracyColorClass)}>
                    {accuracyPct.toFixed(1)}
                    <span className="font-mono text-xs font-semibold ml-0.5">%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.min(100, Math.max(0, accuracyPct))}%`,
                        backgroundColor: accuracyBarColor,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-semibold pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleToggleKpiStatus('MATCH')}
                      className={cn(
                        'cursor-pointer transition-opacity hover:opacity-80',
                        selectedStatus === 'MATCH'
                          ? 'text-[var(--neu-green)] underline underline-offset-2'
                          : 'text-[var(--neu-green)]'
                      )}
                    >
                      {currentSession.matchCount.toLocaleString('id-ID')} match
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleKpiStatus('DIFF')}
                      className={cn(
                        'cursor-pointer transition-opacity hover:opacity-80',
                        currentSession.diffCount > 0
                          ? selectedStatus === 'DIFF'
                            ? 'text-[var(--neu-red)] underline underline-offset-2'
                            : 'text-[var(--neu-red)]'
                          : 'text-[var(--neu-text-muted)]'
                      )}
                    >
                      {currentSession.diffCount.toLocaleString('id-ID')} mismatch
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* ─── Loading Skeleton (initial load) ─── */}
        {loading && !currentSession && (
          <div className="space-y-5 animate-pulse">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8 h-[370px] neu-card" />
              <div className="lg:col-span-4 h-[370px] neu-card" />
            </div>
          </div>
        )}

        {/* ─── Empty State (no sessions or no session on date) ─── */}
        {!loading && !currentSession && (
          <div className="neu-card p-10 sm:p-12 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center mx-auto">
              <FileSpreadsheet size={26} strokeWidth={2} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[var(--neu-text)] tracking-tight">
                {selectedDate ? `Tidak Ada Data Audit pada ${selectedDate}` : 'Belum Ada Data Audit SLoc'}
              </h2>
              <p className="text-xs text-[var(--neu-text-muted)] max-w-md mx-auto mt-1 font-medium">
                {sessions.length > 0
                  ? 'Belum ada data audit fisik SLoc untuk tanggal yang dipilih. Pilih tanggal yang tersedia atau upload file baru.'
                  : 'Upload file Excel/CSV hasil export SAP untuk memulai analisis rekonsiliasi stok fisik per SLoc.'}
              </p>
            </div>

            {availableDates.length > 0 && (
              <div className="flex items-center justify-center gap-1.5 flex-wrap text-xs pt-1">
                <span className="text-[11px] font-mono text-[var(--neu-text-muted)] mr-1">
                  Tanggal tersedia:
                </span>
                {availableDates.slice(0, 8).map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleDateChange(d)}
                    className="neu-btn px-2.5 py-1 rounded-lg font-mono text-[11px] font-bold text-[var(--neu-accent)] cursor-pointer"
                  >
                    {d}
                  </button>
                ))}
              </div>
            )}

            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  if (selectedDate) setUploadDate(selectedDate);
                  setUploadError('');
                  setIsUploadOpen(true);
                }}
                className="neu-btn-primary inline-flex items-center gap-2 h-9 px-4 rounded-xl text-xs font-bold cursor-pointer"
              >
                <Upload size={14} strokeWidth={2.4} />
                <span>{selectedDate ? `Upload Audit ${selectedDate}` : 'Upload Data Sekarang'}</span>
              </button>
            </div>
          </div>
        )}

        {/* ─── Interactive Cross-Filter Strip ─── */}
        {currentSession && hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-mono uppercase tracking-wider text-[10px] font-bold text-[var(--neu-text-muted)]">
              Filter aktif:
            </span>

            {selectedSloc && (
              <button
                type="button"
                onClick={() => {
                  setSelectedSloc('');
                  setPage(1);
                }}
                className="neu-inset-sm px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5 font-mono font-bold text-[var(--neu-accent)] cursor-pointer hover:opacity-80"
              >
                SLoc: {selectedSloc}
                <X size={11} />
              </button>
            )}

            {statusLabel && (
              <button
                type="button"
                onClick={() => {
                  setSelectedStatus('ALL');
                  setPage(1);
                }}
                className="neu-inset-sm px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5 font-semibold text-[var(--neu-text)] cursor-pointer hover:opacity-80"
              >
                Status: {statusLabel}
                <X size={11} />
              </button>
            )}

            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPage(1);
                }}
                className="neu-inset-sm px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5 font-semibold text-[var(--neu-text)] cursor-pointer hover:opacity-80"
              >
                Cari: &ldquo;{search}&rdquo;
                <X size={11} />
              </button>
            )}

            <button
              type="button"
              onClick={handleClearFilters}
              className="text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] font-semibold px-1.5 py-0.5 cursor-pointer transition-colors"
            >
              Reset
            </button>
          </div>
        )}

        {/* ─── STO Analytics Charts ─── */}
        {currentSession && slocStats.length > 0 && (
          <AuditSlocChart
            slocStats={slocStats}
            overall={
              overallBreakdown || {
                totalItems: currentSession.totalItems,
                matchCount: currentSession.matchCount,
                deficitCount: 0,
                surplusCount: 0,
                accuracyPct,
              }
            }
            gudangId={selectedGudang ?? currentSession.gudangId}
            selectedSloc={selectedSloc}
            onSelectSloc={sloc => {
              if (sloc) {
                handleOpenTableWithSloc(sloc);
              } else {
                setSelectedSloc('');
                setPage(1);
              }
            }}
            selectedStatus={selectedStatus}
            onSelectStatus={st => {
              if (st && st !== 'ALL') {
                handleOpenTableWithStatus(st);
              } else {
                setSelectedStatus('ALL');
                setPage(1);
              }
            }}
            gudangNameDisplay={
              currentSession.gudangId ? `Gd.${currentSession.gudangId}` : undefined
            }
          />
        )}

        {/* ─── Unified Collapsible Audit Detail Table Card ─── */}
        {currentSession && (
          <section ref={tableRef} className="neu-card overflow-hidden">
            {/* Interactive Header Bar */}
            <div
              className={cn(
                'px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3',
                showTable && 'border-b border-[var(--neu-divider)]'
              )}
            >
              <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                <h2 className="text-[13.5px] font-bold text-[var(--neu-text)] tracking-tight">
                  Rincian Item Audit
                </h2>
                <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-md neu-inset-sm text-[var(--neu-text-secondary)]">
                  {totalItems.toLocaleString('id-ID')} baris
                </span>
                {!showTable && (
                  <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                    Klik bar SLoc/status pada grafik di atas atau buka tabel lengkap
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (showTable) {
                    handleCloseTable();
                  } else {
                    setShowTable(true);
                    scrollToTable();
                  }
                }}
                className={cn(
                  'neu-btn h-8 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 self-end sm:self-auto shrink-0 cursor-pointer',
                  showTable && 'text-[var(--neu-text-secondary)]'
                )}
              >
                {showTable ? (
                  <>
                    <span>Sembunyikan Tabel</span>
                    <ChevronUp size={14} strokeWidth={2.3} />
                  </>
                ) : (
                  <>
                    <span>Buka Tabel Lengkap</span>
                    <ChevronDown size={14} strokeWidth={2.3} />
                  </>
                )}
              </button>
            </div>

            {/* Expanded Toolbar, 14-Column Table & Pagination */}
            <AnimatePresence initial={false}>
              {showTable && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: EASE }}
                  className="overflow-hidden"
                >
                  {/* Toolbar */}
                  <div className="px-4 sm:px-5 py-3 border-b border-[var(--neu-divider)] space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                      {/* Search input */}
                      <div className="relative flex-1">
                        <Search
                          size={14}
                          strokeWidth={2.3}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] pointer-events-none"
                        />
                        <input
                          type="text"
                          value={search}
                          onChange={e => {
                            setSearch(e.target.value);
                            setPage(1);
                          }}
                          placeholder="Cari Material, Batch, SLoc..."
                          className="neu-input w-full h-8.5 pl-8.5 pr-8 rounded-xl text-xs font-semibold"
                        />
                        {search && (
                          <button
                            type="button"
                            onClick={() => {
                              setSearch('');
                              setPage(1);
                            }}
                            aria-label="Hapus pencarian"
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>

                      {/* SLoc + Limit selectors */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <select
                          value={selectedSloc}
                          onChange={e => {
                            setSelectedSloc(e.target.value);
                            setPage(1);
                          }}
                          aria-label="Filter SLoc"
                          className="neu-input h-8.5 px-2.5 rounded-xl text-xs font-bold cursor-pointer"
                        >
                          <option value="">Semua SLoc ({availableSlocs.length})</option>
                          {availableSlocs.map(sloc => (
                            <option key={sloc} value={sloc}>
                              {sloc}
                            </option>
                          ))}
                        </select>

                        <select
                          value={limit}
                          onChange={e => {
                            setLimit(parseInt(e.target.value, 10));
                            setPage(1);
                          }}
                          aria-label="Jumlah baris per halaman"
                          className="neu-input h-8.5 px-2.5 rounded-xl text-xs font-bold cursor-pointer"
                        >
                          <option value={25}>25 baris</option>
                          <option value={50}>50 baris</option>
                          <option value={100}>100 baris</option>
                          <option value={250}>250 baris</option>
                        </select>
                      </div>
                    </div>

                    {/* Segmented Status Tabs */}
                    <div className="neu-inset-sm p-1 rounded-xl inline-flex items-center gap-1 overflow-x-auto max-w-full">
                      {(
                        [
                          { key: 'ALL', label: 'Semua', activeCls: 'bg-[var(--neu-surface)] text-[var(--neu-text)] shadow-[var(--neu-shadow-xs)]' },
                          { key: 'DIFF', label: `Mismatch (${currentSession.diffCount})`, activeCls: 'bg-[var(--neu-red-bar)] text-white shadow-sm' },
                          { key: 'DEFICIT', label: 'Mismatch (-)', activeCls: 'bg-[var(--neu-red-bar)] text-white shadow-sm' },
                          { key: 'SURPLUS', label: 'Mismatch (+)', activeCls: 'bg-[var(--neu-amber-bar)] text-white shadow-sm' },
                          { key: 'MATCH', label: `Match (${currentSession.matchCount})`, activeCls: 'bg-[var(--neu-green-bar)] text-white shadow-sm' },
                        ] as const
                      ).map(tab => {
                        const active = selectedStatus === tab.key;
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => {
                              setSelectedStatus(tab.key);
                              setPage(1);
                            }}
                            className={cn(
                              'px-3 py-1 rounded-lg text-[11.5px] font-bold transition-all whitespace-nowrap cursor-pointer',
                              active
                                ? tab.activeCls
                                : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                            )}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 14-Column Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-[var(--neu-inset-bg)]/70 text-[var(--neu-text-muted)] font-extrabold uppercase text-[10px] tracking-wider border-b border-[var(--neu-divider)]">
                          <th className="py-2.5 px-3 w-16">Plant</th>
                          <th className="py-2.5 px-3 w-20">SLoc</th>
                          <th className="py-2.5 px-3 min-w-[170px]">Material</th>
                          <th className="py-2.5 px-3 min-w-[120px]">Batch</th>
                          <th className="py-2.5 px-3 text-right">SAP</th>
                          <th className="py-2.5 px-3 text-right">Eom (KG)</th>
                          <th className="py-2.5 px-3 text-right bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]">
                            Qty Audit
                          </th>
                          <th className="py-2.5 px-3 text-right bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]">
                            KG Audit
                          </th>
                          <th className="py-2.5 px-3 text-right bg-[var(--neu-inset-bg)]">Diff KG</th>
                          <th className="py-2.5 px-3 text-right bg-[var(--neu-inset-bg)]">Diff</th>
                          <th className="py-2.5 px-3 text-right">SAP</th>
                          <th className="py-2.5 px-3 text-right">Actual</th>
                          <th className="py-2.5 px-3 text-right">Diff Audit</th>
                          <th className="py-2.5 px-3 text-center w-24">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)] text-[var(--neu-text)]">
                        {loading && items.length === 0 ? (
                          <tr>
                            <td colSpan={14} className="py-10 text-center text-xs text-[var(--neu-text-muted)]">
                              <span className="inline-flex items-center gap-2 font-semibold">
                                <RefreshCw size={14} className="animate-spin text-[var(--neu-accent)]" />
                                Memuat data baris audit...
                              </span>
                            </td>
                          </tr>
                        ) : items.length === 0 ? (
                          <tr>
                            <td colSpan={14} className="py-10 text-center text-xs text-[var(--neu-text-muted)] font-medium">
                              Tidak ada baris data yang cocok dengan kriteria filter saat ini.
                            </td>
                          </tr>
                        ) : (
                          items.map((item, idx) => {
                            const isMatch = item.status === 'MATCH';
                            const isDeficit = item.status === 'DEFICIT';

                            return (
                              <tr
                                key={item.id || idx}
                                className={cn(
                                  'hover:bg-[var(--neu-row-hover)] transition-colors',
                                  !isMatch &&
                                    (isDeficit
                                      ? 'bg-[var(--neu-red-soft)]/30'
                                      : 'bg-[var(--neu-amber-soft)]/30')
                                )}
                              >
                                <td className="py-2.5 px-3 font-semibold text-[var(--neu-text-secondary)]">
                                  {item.plant}
                                </td>
                                <td className="py-2.5 px-3">
                                  <span className="px-2 py-0.5 rounded-md font-mono font-bold text-[11px] neu-inset-sm text-[var(--neu-text)]">
                                    {item.sloc}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-mono font-bold text-[var(--neu-text)]">
                                  {item.material}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[var(--neu-text-secondary)]">
                                  {item.batch || '-'}
                                </td>

                                {/* SAP Qty */}
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--neu-text-secondary)]">
                                  {item.sapQty.toLocaleString('id-ID')}
                                </td>

                                {/* Eom KG */}
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--neu-text-secondary)]">
                                  {item.eomKg.toLocaleString('id-ID', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 3,
                                  })}
                                </td>

                                {/* Qty Audit */}
                                <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums bg-[var(--neu-accent-soft)]/45 text-[var(--neu-text)]">
                                  {item.qtyAudit.toLocaleString('id-ID')}
                                </td>

                                {/* KG Audit */}
                                <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums bg-[var(--neu-accent-soft)]/45 text-[var(--neu-text)]">
                                  {item.kgAudit.toLocaleString('id-ID', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 3,
                                  })}
                                </td>

                                {/* Diff KG Audit */}
                                <td
                                  className={cn(
                                    'py-2.5 px-3 text-right font-mono font-bold tabular-nums bg-[var(--neu-inset-bg)]/35',
                                    item.diffKgAudit < -0.001
                                      ? 'text-[var(--neu-red)]'
                                      : item.diffKgAudit > 0.001
                                        ? 'text-[var(--neu-amber)]'
                                        : 'text-[var(--neu-green)]'
                                  )}
                                >
                                  {item.diffKgAudit > 0.001 ? '+' : ''}
                                  {item.diffKgAudit.toLocaleString('id-ID', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 3,
                                  })}
                                </td>

                                {/* Diff Qty */}
                                <td
                                  className={cn(
                                    'py-2.5 px-3 text-right font-mono font-bold tabular-nums bg-[var(--neu-inset-bg)]/35',
                                    item.diffQty < 0
                                      ? 'text-[var(--neu-red)]'
                                      : item.diffQty > 0
                                        ? 'text-[var(--neu-amber)]'
                                        : 'text-[var(--neu-green)]'
                                  )}
                                >
                                  {item.diffQty > 0 ? '+' : ''}
                                  {item.diffQty.toLocaleString('id-ID')}
                                </td>

                                {/* Secondary SAP Ref */}
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--neu-text-muted)]">
                                  {item.sapRef !== null && item.sapRef !== undefined
                                    ? item.sapRef.toLocaleString('id-ID')
                                    : '-'}
                                </td>

                                {/* Actual */}
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--neu-text-muted)]">
                                  {item.actual !== null && item.actual !== undefined
                                    ? item.actual.toLocaleString('id-ID')
                                    : '-'}
                                </td>

                                {/* Diff Audit */}
                                <td
                                  className={cn(
                                    'py-2.5 px-3 text-right font-mono tabular-nums',
                                    item.diffAudit !== null && item.diffAudit !== undefined && item.diffAudit < 0
                                      ? 'text-[var(--neu-red)]'
                                      : item.diffAudit !== null && item.diffAudit !== undefined && item.diffAudit > 0
                                        ? 'text-[var(--neu-amber)]'
                                        : 'text-[var(--neu-text-muted)]'
                                  )}
                                >
                                  {item.diffAudit !== null && item.diffAudit !== undefined
                                    ? `${item.diffAudit > 0 ? '+' : ''}${item.diffAudit.toLocaleString('id-ID')}`
                                    : '-'}
                                </td>

                                {/* Status Badge */}
                                <td className="py-2.5 px-3 text-center">
                                  {isMatch ? (
                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[var(--neu-green-soft)] text-[var(--neu-green)]">
                                      Match
                                    </span>
                                  ) : isDeficit ? (
                                    <span
                                      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[var(--neu-red-soft)] text-[var(--neu-red)] whitespace-nowrap"
                                      title="Selisih kurang (-)"
                                    >
                                      Mismatch (-)
                                    </span>
                                  ) : (
                                    <span
                                      className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] whitespace-nowrap"
                                      title="Selisih lebih (+)"
                                    >
                                      Mismatch (+)
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination Footer */}
                  <div className="px-4 sm:px-5 py-3 border-t border-[var(--neu-divider)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[var(--neu-text-secondary)]">
                    <div className="font-medium">
                      Menampilkan{' '}
                      <strong className="text-[var(--neu-text)] font-bold tabular-nums">
                        {items.length === 0 ? 0 : (page - 1) * limit + 1}
                      </strong>{' '}
                      –{' '}
                      <strong className="text-[var(--neu-text)] font-bold tabular-nums">
                        {Math.min(page * limit, totalItems)}
                      </strong>{' '}
                      dari{' '}
                      <strong className="text-[var(--neu-text)] font-bold tabular-nums">
                        {totalItems.toLocaleString('id-ID')}
                      </strong>{' '}
                      baris
                    </div>

                    <div className="flex items-center gap-1.5 self-end sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        disabled={page <= 1}
                        className="neu-btn h-8 px-3 rounded-xl font-bold text-xs inline-flex items-center gap-1 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                      >
                        <ChevronLeft size={13} />
                        <span>Sebelumnya</span>
                      </button>
                      <span className="px-2.5 font-mono font-bold text-[11px] text-[var(--neu-text)] tabular-nums">
                        {page} / {totalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                        disabled={page >= totalPages}
                        className="neu-btn h-8 px-3 rounded-xl font-bold text-xs inline-flex items-center gap-1 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                      >
                        <span>Selanjutnya</span>
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        )}
      </main>

      {/* ─── Upload Audit Modal ─── */}
      <AnimatePresence>
        {isUploadOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!isSubmitting) setIsUploadOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: EASE }}
              onClick={e => e.stopPropagation()}
              className="neu-float w-full max-w-lg rounded-2xl overflow-hidden flex flex-col"
            >
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-[var(--neu-text)] tracking-tight">
                    Upload Data Audit SLoc
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)] font-medium mt-0.5">
                    Pilih file Excel (.xlsx, .xls) atau .csv hasil export SAP
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsUploadOpen(false)}
                  disabled={isSubmitting}
                  className="neu-btn w-7 h-7 rounded-xl flex items-center justify-center text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                  title="Tutup"
                  aria-label="Tutup modal upload"
                >
                  <X size={14} strokeWidth={2.4} />
                </button>
              </div>

              {/* Modal Body */}
              <form onSubmit={handleUploadSubmit} className="p-5 space-y-4">
                {uploadError && (
                  <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-semibold flex items-center gap-2">
                    <AlertTriangle size={15} className="shrink-0" />
                    <span>{uploadError}</span>
                  </div>
                )}

                {/* Title & Date */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider font-mono text-[var(--neu-text-muted)] mb-1.5">
                      Judul Sesi
                    </label>
                    <input
                      type="text"
                      value={uploadTitle}
                      onChange={e => setUploadTitle(e.target.value)}
                      placeholder="Contoh: Audit Fisik SLoc 5M"
                      className="neu-input w-full h-9 px-3 rounded-xl text-xs font-medium"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider font-mono text-[var(--neu-text-muted)] mb-1.5">
                      Tanggal Audit
                    </label>
                    <input
                      type="date"
                      value={uploadDate}
                      onChange={e => setUploadDate(e.target.value)}
                      className="neu-input w-full h-9 px-3 rounded-xl text-xs font-semibold font-mono cursor-pointer"
                    />
                  </div>
                </div>

                {/* File Dropzone / Selected File Card */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider font-mono text-[var(--neu-text-muted)] mb-1.5">
                    File Laporan SAP
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv,.txt"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {uploadFile ? (
                    <div className="neu-inset-sm flex items-center justify-between p-3.5 rounded-2xl">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl neu-icon-well text-[var(--neu-accent)] flex items-center justify-center shrink-0">
                          <FileSpreadsheet size={18} strokeWidth={2.2} />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--neu-text)] truncate">
                            {uploadFile.name}
                          </p>
                          <p className="text-[11px] font-mono text-[var(--neu-accent)] font-semibold">
                            {(uploadFile.size / 1024).toFixed(1)} KB · Siap diproses
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setUploadFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="w-7 h-7 rounded-lg text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                        title="Ganti file"
                      >
                        <X size={14} strokeWidth={2.4} />
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={e => {
                        e.preventDefault();
                        setIsDraggingFile(true);
                      }}
                      onDragLeave={() => setIsDraggingFile(false)}
                      onDrop={handleDropFile}
                      className={cn(
                        'group neu-inset-sm border border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all',
                        isDraggingFile
                          ? 'border-[var(--neu-accent)] ring-2 ring-[var(--neu-accent)]/25'
                          : 'border-[var(--neu-divider)] hover:border-[var(--neu-accent)]'
                      )}
                    >
                      <div className="w-10 h-10 rounded-xl neu-icon-well text-[var(--neu-text-muted)] group-hover:text-[var(--neu-accent)] flex items-center justify-center mx-auto mb-2.5 transition-colors">
                        <Upload size={18} strokeWidth={2.2} />
                      </div>
                      <p className="text-xs font-semibold text-[var(--neu-text)] group-hover:text-[var(--neu-accent)] transition-colors">
                        Klik atau seret file Excel / CSV ke sini
                      </p>
                      <p className="text-[11px] text-[var(--neu-text-muted)] font-medium mt-0.5">
                        Mendukung format .xlsx, .xls, .csv, .txt hasil export SAP
                      </p>
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsUploadOpen(false)}
                    disabled={isSubmitting}
                    className="neu-btn h-9 px-4 rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || !uploadFile}
                    className="neu-btn-primary h-9 px-4 rounded-xl text-xs font-semibold disabled:opacity-50 disabled:pointer-events-none flex items-center gap-1.5 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <RefreshCw size={13} className="animate-spin" />
                        <span>Memproses...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={13} strokeWidth={2.4} />
                        <span>Simpan Data Audit</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function AuditSlocPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center text-xs font-semibold text-[var(--neu-text-muted)]">
          Memuat Audit SLoc...
        </div>
      }
    >
      <AuditSlocContent />
    </Suspense>
  );
}
