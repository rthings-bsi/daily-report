'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatComplaintPeriod,
  getComplaintModuleMeta,
  getComplaintStatusBadgeClass,
  getComplaintStatusLabel,
  KPI_COMPLAINT_MODULES,
  type KpiComplaintCounts,
  type KpiComplaintModuleId,
  type KpiComplaintStatus,
  type KpiDataComplaintDTO,
} from '@/lib/kpi-complaints';
import { cn } from '@/lib/utils';
import { parseApiJson } from './kpi-ui-helpers';
import { KpiComplaintApproversModal } from './KpiComplaintApproversModal';

interface ComplaintsPayload {
  complaints: KpiDataComplaintDTO[];
  counts: KpiComplaintCounts;
  canReview: boolean;
  isGlobal: boolean;
  allowedGudangs: number[] | null;
  error?: string;
}

interface KpiComplaintsPanelProps {
  canReview: boolean;
  isAdmin: boolean;
  currentUsername: string;
  onOpenNewComplaint: (moduleId?: KpiComplaintModuleId) => void;
  onCountsChanged: (counts: KpiComplaintCounts) => void;
  refreshToken: number;
}

function formatDateTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const KpiComplaintsPanel: React.FC<KpiComplaintsPanelProps> = ({
  canReview,
  isAdmin,
  currentUsername,
  onOpenNewComplaint,
  onCountsChanged,
  refreshToken,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | KpiComplaintStatus>('all');
  const [moduleFilter, setModuleFilter] = useState<'all' | KpiComplaintModuleId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<KpiDataComplaintDTO[]>([]);
  const [isGlobalScope, setIsGlobalScope] = useState<boolean | null>(null);
  const [allowedGudangs, setAllowedGudangs] = useState<number[] | null>(null);
  const [counts, setCounts] = useState<KpiComplaintCounts>({
    all: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject' | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkAction, setBulkAction] = useState<'approve' | 'reject' | null>(null);
  const [bulkNote, setBulkNote] = useState('');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [approversOpen, setApproversOpen] = useState(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4500);
  };

  const loadComplaints = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (moduleFilter !== 'all') qs.set('module', moduleFilter);
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());

      const res = await fetch(`/api/kpi/complaints?${qs.toString()}`, { cache: 'no-store' });
      const json = await parseApiJson<ComplaintsPayload>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal memuat pengajuan perubahan.');

      setItems(json.complaints ?? []);
      setIsGlobalScope(Boolean(json.isGlobal));
      setAllowedGudangs(json.allowedGudangs ?? null);
      if (json.counts) {
        setCounts(json.counts);
        onCountsChanged(json.counts);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat pengajuan perubahan.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, moduleFilter, searchQuery, onCountsChanged]);

  useEffect(() => {
    void loadComplaints();
  }, [loadComplaints, refreshToken]);

  useEffect(() => {
    setSelectedIds(new Set());
    setBulkAction(null);
    setBulkNote('');
    setBulkError(null);
  }, [statusFilter, moduleFilter, searchQuery, refreshToken]);

  useEffect(() => {
    if (!reviewingId && !bulkAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submittingId && !bulkSubmitting) {
        setReviewingId(null);
        setReviewAction(null);
        setReviewNote('');
        setActionError(null);
        setBulkAction(null);
        setBulkNote('');
        setBulkError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reviewingId, submittingId, bulkAction, bulkSubmitting]);

  const canApproveItem = (item: KpiDataComplaintDTO) =>
    canReview && item.canApprove === true;
  const pendingItems = items.filter((it) => it.status === 'pending' && canApproveItem(it));
  const selectedPendingIds = pendingItems
    .filter((it) => selectedIds.has(it.id))
    .map((it) => it.id);
  const allPendingSelected =
    pendingItems.length > 0 && selectedPendingIds.length === pendingItems.length;

  const toggleRowSelection = (id: string) => {
    setBulkError(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllPending = () => {
    setBulkError(null);
    if (allPendingSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(pendingItems.map((it) => it.id)));
    }
  };

  const handleConfirmBulkReview = async (action: 'approve' | 'reject') => {
    setBulkError(null);
    if (selectedPendingIds.length === 0) return;
    if (action === 'reject' && bulkNote.trim().length < 3) {
      setBulkError('Alasan penolakan wajib diisi minimal 3 karakter.');
      return;
    }

    setBulkSubmitting(true);
    try {
      const res = await fetch('/api/kpi/complaints/bulk-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: selectedPendingIds,
          action,
          reviewNote: bulkNote.trim(),
        }),
      });
      const json = await parseApiJson<{ message?: string; error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal memproses approval masal.');

      setSelectedIds(new Set());
      setBulkAction(null);
      setBulkNote('');
      showToast(
        json.message ||
          `${selectedPendingIds.length} pengajuan berhasil ${
            action === 'approve' ? 'disetujui' : 'ditolak'
          }.`
      );
      await loadComplaints();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Gagal memproses approval masal.');
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleOpenReview = (id: string, action: 'approve' | 'reject') => {
    setReviewingId(id);
    setReviewAction(action);
    setReviewNote('');
    setActionError(null);
  };

  const handleConfirmReview = async (id: string, action: 'approve' | 'reject') => {
    setActionError(null);
    if (action === 'reject' && reviewNote.trim().length < 3) {
      setActionError('Alasan penolakan wajib diisi minimal 3 karakter.');
      return;
    }

    setSubmittingId(id);
    try {
      const res = await fetch(`/api/kpi/complaints/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reviewNote: reviewNote.trim() }),
      });
      const json = await parseApiJson<{
        complaint?: KpiDataComplaintDTO;
        applied?: boolean;
        applyMessage?: string;
        error?: string;
      }>(res);
      if (!res.ok || !json.complaint) {
        throw new Error(json.error || 'Gagal memproses pengajuan.');
      }

      setReviewingId(null);
      setReviewAction(null);
      setReviewNote('');
      showToast(
        action === 'approve'
          ? json.applyMessage ||
              'Pengajuan disetujui dan perubahan telah diterapkan ke data modul terkait.'
          : 'Pengajuan ditolak dan catatan dikirim ke pengaju.'
      );
      await loadComplaints();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Gagal memproses pengajuan.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleCancelComplaint = async (id: string) => {
    if (!window.confirm('Batalkan pengajuan perubahan ini?')) return;
    setSubmittingId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/kpi/complaints/${id}`, { method: 'DELETE' });
      const json = await parseApiJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal membatalkan pengajuan.');
      showToast('Pengajuan berhasil dibatalkan.');
      await loadComplaints();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membatalkan pengajuan.');
    } finally {
      setSubmittingId(null);
    }
  };

  const statusTabs: Array<{ id: 'all' | KpiComplaintStatus; label: string; count: number }> = [
    { id: 'all', label: 'Semua', count: counts.all },
    { id: 'pending', label: 'Menunggu', count: counts.pending },
    { id: 'approved', label: 'Disetujui', count: counts.approved },
    { id: 'rejected', label: 'Ditolak', count: counts.rejected },
  ];

  return (
    <div className="kpi-panel kpi-requests overflow-hidden">
      <div className="p-4 sm:p-5 space-y-4 border-b border-[var(--neu-divider)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight text-[var(--neu-text)]">
              Pengajuan Perubahan
            </h2>
            <p className="mt-1 text-xs text-[var(--neu-text-muted)]">
              {canReview
                ? isGlobalScope === null
                  ? 'Setujui atau tolak usulan koreksi sesuai gudang Anda.'
                  : isGlobalScope
                    ? 'Approval pengajuan semua gudang (Admin).'
                    : allowedGudangs && allowedGudangs.length > 0
                      ? `Approval khusus SPV Gudang ${allowedGudangs.join(', ')}.`
                      : 'Gudang approval akun Anda belum diatur oleh Admin.'
                : 'Pantau status usulan koreksi data pendukung Anda.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setApproversOpen(true)}
                aria-label="Atur gudang approval per SPV"
                title="Atur gudang SPV"
                className="h-10 sm:h-8 px-2.5 rounded-lg text-xs font-semibold neu-btn flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Settings2 size={13} aria-hidden="true" />
                <span className="hidden sm:inline">Atur SPV</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadComplaints()}
              disabled={loading}
              aria-label="Muat ulang daftar pengajuan"
              title="Muat ulang"
              className="h-10 w-10 sm:h-8 sm:w-8 rounded-lg neu-btn flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                size={13}
                aria-hidden="true"
                className={cn(loading && 'animate-spin')}
              />
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenNewComplaint(moduleFilter === 'all' ? undefined : moduleFilter)
              }
              className="h-10 sm:h-8 px-3 rounded-lg text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus size={13} aria-hidden="true" />
              <span>Ajukan</span>
            </button>
          </div>
        </div>

        {/* Inline Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="grid grid-cols-2 w-full sm:w-auto sm:flex gap-1"
            role="group"
            aria-label="Filter status pengajuan"
          >
            {statusTabs.map((t) => {
              const active = statusFilter === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(t.id)}
                  className={cn(
                    'min-h-11 sm:min-h-9 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center justify-between gap-2',
                    active
                      ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] font-bold'
                      : 'text-[var(--neu-text-secondary)] hover:bg-[var(--neu-row-hover)]'
                  )}
                >
                  <span>{t.label}</span>
                  <span className="tabular-nums">{t.count}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 min-[440px]:grid-cols-2 gap-2 w-full sm:w-auto">
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value as 'all' | KpiComplaintModuleId)}
              aria-label="Filter modul data pendukung"
              className="neu-input min-w-0 h-11 sm:h-9 px-2.5 rounded-lg text-xs font-medium"
            >
              <option value="all">Semua Modul</option>
              {KPI_COMPLAINT_MODULES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search
                size={12}
                aria-hidden="true"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Cari referensi atau alasan pengajuan"
                placeholder="Cari referensi atau alasan"
                className="neu-input h-11 sm:h-9 pl-7 pr-2.5 rounded-lg text-xs font-medium w-full"
              />
            </div>
          </div>
        </div>

        {/* Toast & Error */}
        {toastMsg && (
          <div className="px-3 py-2 rounded-lg bg-[var(--neu-green-soft)] text-[var(--neu-green)] text-xs font-semibold">
            {toastMsg}
          </div>
        )}
        {errorMsg && (
          <div className="px-3 py-2 rounded-lg bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-semibold flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              {errorMsg}
            </span>
            <button
              type="button"
              onClick={() => void loadComplaints()}
              className="underline font-bold cursor-pointer shrink-0"
            >
              Coba Lagi
            </button>
          </div>
        )}
        {canReview && selectedPendingIds.length > 0 && (
          <div className="rounded-lg bg-[var(--neu-inset-bg)] px-3 py-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[var(--neu-text)]">
                  {selectedPendingIds.length} dipilih
                </span>
                <button
                  type="button"
                  disabled={bulkSubmitting}
                  onClick={() => {
                    setSelectedIds(new Set());
                    setBulkAction(null);
                    setBulkNote('');
                    setBulkError(null);
                  }}
                  className="text-[11px] font-semibold text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] underline cursor-pointer disabled:opacity-50"
                >
                  Kosongkan
                </button>
              </div>
              {!bulkAction && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={bulkSubmitting}
                    onClick={() => {
                      setBulkAction('approve');
                      setBulkNote('');
                      setBulkError(null);
                    }}
                    className="h-9 sm:h-7 px-3 rounded-md text-[11px] font-bold bg-[var(--neu-green-soft)] text-[var(--neu-green)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Check size={12} aria-hidden="true" />
                    <span>Setujui ({selectedPendingIds.length})</span>
                  </button>
                  <button
                    type="button"
                    disabled={bulkSubmitting}
                    onClick={() => {
                      setBulkAction('reject');
                      setBulkNote('');
                      setBulkError(null);
                    }}
                    className="h-9 sm:h-7 px-3 rounded-md text-[11px] font-bold bg-[var(--neu-red-soft)] text-[var(--neu-red)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <X size={12} aria-hidden="true" />
                    <span>Tolak ({selectedPendingIds.length})</span>
                  </button>
                </div>
              )}
            </div>

            {bulkAction && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  type="text"
                  value={bulkNote}
                  onChange={(e) => setBulkNote(e.target.value)}
                  maxLength={1000}
                  autoFocus
                  aria-label={
                    bulkAction === 'approve'
                      ? 'Catatan persetujuan masal (opsional)'
                      : 'Alasan penolakan masal (wajib)'
                  }
                  placeholder={
                    bulkAction === 'approve'
                      ? 'Catatan persetujuan masal (opsional)...'
                      : 'Alasan penolakan masal (wajib)...'
                  }
                  className="neu-input flex-1 h-10 sm:h-8 px-3 rounded-lg text-xs font-medium"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={bulkSubmitting}
                    onClick={() => {
                      setBulkAction(null);
                      setBulkNote('');
                      setBulkError(null);
                    }}
                    className="h-9 sm:h-8 px-2.5 rounded-lg text-xs font-semibold neu-btn cursor-pointer disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={bulkSubmitting}
                    onClick={() => void handleConfirmBulkReview(bulkAction)}
                    className={cn(
                      'h-9 sm:h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60',
                      bulkAction === 'approve'
                        ? 'neu-btn-primary'
                        : 'bg-[var(--neu-red)] text-white hover:opacity-90'
                    )}
                  >
                    {bulkSubmitting && (
                      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    )}
                    <span>
                      {bulkAction === 'approve'
                        ? `Konfirmasi Setujui (${selectedPendingIds.length})`
                        : `Konfirmasi Tolak (${selectedPendingIds.length})`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {bulkError && (
              <p className="text-[11px] font-semibold text-[var(--neu-red)]">{bulkError}</p>
            )}
          </div>
        )}
      </div>

      {/* Content */}
      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--neu-text-muted)]">
          <Loader2 size={15} className="animate-spin text-[var(--neu-accent)]" aria-hidden="true" />
          <span>Memuat pengajuan...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="py-10 px-4 text-center space-y-1 text-xs text-[var(--neu-text-muted)]">
          <p className="font-semibold text-[var(--neu-text-secondary)]">
            Belum ada pengajuan pada filter ini.
          </p>
          <p>
            {canReview
              ? 'Usulan revisi dari gudang akan muncul di sini.'
              : 'Klik Ajukan bila ada data yang perlu dikoreksi.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/60 text-[11px] font-semibold text-[var(--neu-text-muted)]">
                {canReview && (
                  <th className="py-2.5 pl-4 sm:pl-5 pr-1 w-9">
                    <label className="inline-flex items-center cursor-pointer" title="Pilih semua menunggu">
                      <input
                        type="checkbox"
                        checked={allPendingSelected}
                        disabled={pendingItems.length === 0}
                        onChange={toggleSelectAllPending}
                        aria-label="Pilih semua pengajuan menunggu"
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          'w-4 h-4 rounded border flex items-center justify-center transition-colors',
                          allPendingSelected
                            ? 'bg-[var(--neu-accent)] border-[var(--neu-accent)] text-white'
                            : 'border-[var(--neu-text-muted)]/50 bg-[var(--neu-surface)]',
                          pendingItems.length === 0 && 'opacity-40'
                        )}
                      >
                        {allPendingSelected && <Check size={11} strokeWidth={3} />}
                      </span>
                    </label>
                  </th>
                )}
                <th className={cn('py-2.5 pr-3 whitespace-nowrap', canReview ? 'pl-2' : 'pl-4 sm:pl-5')}>
                  Modul & Ref
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap">Perubahan</th>
                <th className="py-2.5 px-3 hidden md:table-cell">Alasan</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                <th className="py-2.5 pl-3 pr-4 sm:pr-5 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--neu-divider)]">
              {items.map((item) => {
                const modMeta = getComplaintModuleMeta(item.module);
                const isReviewOpen = reviewingId === item.id && reviewAction !== null;
                const isBusy = submittingId === item.id;
                const canCancel =
                  item.status === 'pending' && (isAdmin || item.createdBy === currentUsername);
                const hasDiff = Boolean(item.currentValue || item.proposedValue);
                const canActOnRow = item.status === 'pending' && canApproveItem(item);
                const isSelected = canActOnRow && selectedIds.has(item.id);

                return (
                  <React.Fragment key={item.id}>
                    <tr
                      className={cn(
                        'transition-colors align-middle',
                        isSelected
                          ? 'bg-[var(--neu-accent-soft)]/35'
                          : 'hover:bg-[var(--neu-row-hover)]'
                      )}
                    >
                      {canReview && (
                        <td className="py-2.5 pl-4 sm:pl-5 pr-1 w-9">
                          {canActOnRow ? (
                            <label className="inline-flex items-center cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleRowSelection(item.id)}
                                aria-label={`Pilih pengajuan ${item.recordRef || item.id}`}
                                className="sr-only"
                              />
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'w-4 h-4 rounded border flex items-center justify-center transition-colors',
                                  isSelected
                                    ? 'bg-[var(--neu-accent)] border-[var(--neu-accent)] text-white'
                                    : 'border-[var(--neu-text-muted)]/50 bg-[var(--neu-surface)]'
                                )}
                              >
                                {isSelected && <Check size={11} strokeWidth={3} />}
                              </span>
                            </label>
                          ) : null}
                        </td>
                      )}
                      {/* Modul & Ref */}
                      <td className={cn('py-2.5 pr-3', canReview ? 'pl-2' : 'pl-4 sm:pl-5')}>
                        <div className="font-bold text-[var(--neu-text)] whitespace-nowrap">
                          {modMeta?.label ?? item.module}
                          {item.recordRef ? (
                            <span className="ml-1.5 font-mono text-[11px] font-medium text-[var(--neu-text-secondary)]">
                              #{item.recordRef}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-[var(--neu-text-muted)] whitespace-nowrap">
                          {formatComplaintPeriod(item.year, item.month)}
                          {item.gudangId ? ` · G${item.gudangId}` : ' · Dept'}
                          {` · ${item.createdBy}`}
                        </div>
                      </td>

                      {/* Perubahan */}
                      <td className="py-2.5 px-3">
                        {hasDiff ? (
                          <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
                            <span className="text-[var(--neu-text-muted)]">
                              {item.currentValue || '-'}
                            </span>
                            <span className="text-[var(--neu-text-muted)]" aria-hidden="true">
                              →
                            </span>
                            <span className="font-bold text-[var(--neu-accent)]">
                              {item.proposedValue || '-'}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[var(--neu-text-muted)]">-</span>
                        )}
                        {item.fieldName && (
                          <div className="text-[11px] text-[var(--neu-text-muted)] truncate max-w-[200px]">
                            {item.fieldName}
                          </div>
                        )}
                      </td>

                      {/* Alasan */}
                      <td className="py-2.5 px-3 hidden md:table-cell max-w-[260px]">
                        <div
                          className="text-[var(--neu-text-secondary)] truncate"
                          title={item.reason}
                        >
                          {item.reason}
                        </div>
                        {item.reviewNote && (
                          <div
                            className="text-[11px] text-[var(--neu-text-muted)] truncate mt-0.5"
                            title={item.reviewNote}
                          >
                            Catatan: {item.reviewNote}
                          </div>
                        )}
                      </td>

                      {/* Status */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-block px-2 py-0.5 rounded-md text-[11px] font-bold',
                            getComplaintStatusBadgeClass(item.status)
                          )}
                        >
                          {getComplaintStatusLabel(item.status)}
                        </span>
                        <div className="text-[10.5px] text-[var(--neu-text-muted)] mt-0.5">
                          {item.status !== 'pending' && item.reviewedBy
                            ? `${item.reviewedBy} · ${formatDateTimeShort(item.reviewedAt ?? item.updatedAt)}`
                            : formatDateTimeShort(item.createdAt)}
                        </div>
                      </td>

                      {/* Aksi */}
                      <td className="py-2.5 pl-3 pr-4 sm:pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canActOnRow && !isReviewOpen && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleOpenReview(item.id, 'approve')}
                                aria-label="Setujui pengajuan"
                                title="Setujui"
                                className="h-9 sm:h-7 px-2.5 rounded-md text-[11px] font-bold bg-[var(--neu-green-soft)] text-[var(--neu-green)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Check size={12} aria-hidden="true" />
                                <span>Setujui</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleOpenReview(item.id, 'reject')}
                                aria-label="Tolak pengajuan"
                                title="Tolak"
                                className="h-9 sm:h-7 px-2.5 rounded-md text-[11px] font-bold bg-[var(--neu-red-soft)] text-[var(--neu-red)] hover:opacity-90 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <X size={12} aria-hidden="true" />
                                <span>Tolak</span>
                              </button>
                            </>
                          )}
                          {canCancel && !isReviewOpen && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleCancelComplaint(item.id)}
                              aria-label="Batalkan pengajuan"
                              title="Batalkan"
                              className="h-9 w-9 sm:h-7 sm:w-7 rounded-md text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)]/50 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          )}
                          {!isReviewOpen && !canActOnRow && !canCancel && (
                            <span className="text-[11px] text-[var(--neu-text-muted)]">—</span>
                          )}
                        </div>
                      </td>
                    </tr>

                    {isReviewOpen && reviewAction && (
                      <tr className="bg-[var(--neu-inset-bg)]/40">
                        <td colSpan={canReview ? 6 : 5} className="px-4 sm:px-5 py-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <input
                              type="text"
                              value={reviewNote}
                              onChange={(e) => setReviewNote(e.target.value)}
                              maxLength={1000}
                              autoFocus
                              aria-label={
                                reviewAction === 'approve'
                                  ? 'Catatan persetujuan (opsional)'
                                  : 'Alasan penolakan (wajib)'
                              }
                              placeholder={
                                reviewAction === 'approve'
                                  ? 'Catatan persetujuan (opsional)...'
                                  : 'Alasan penolakan (wajib)...'
                              }
                              className="neu-input flex-1 h-10 sm:h-8 px-3 rounded-lg text-xs font-medium"
                            />
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setReviewingId(null);
                                  setReviewAction(null);
                                  setReviewNote('');
                                  setActionError(null);
                                }}
                                className="h-9 sm:h-8 px-2.5 rounded-lg text-xs font-semibold neu-btn cursor-pointer disabled:opacity-50"
                              >
                                Batal
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleConfirmReview(item.id, reviewAction)}
                                className={cn(
                                  'h-9 sm:h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60',
                                  reviewAction === 'approve'
                                    ? 'neu-btn-primary'
                                    : 'bg-[var(--neu-red)] text-white hover:opacity-90'
                                )}
                              >
                                {isBusy && (
                                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                                )}
                                <span>
                                  {reviewAction === 'approve' ? 'Setujui' : 'Tolak'}
                                </span>
                              </button>
                            </div>
                          </div>
                          {actionError && (
                            <p className="text-[11px] font-semibold text-[var(--neu-red)] mt-1.5">
                              {actionError}
                            </p>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {isAdmin && approversOpen && (
        <KpiComplaintApproversModal
          onClose={() => setApproversOpen(false)}
          onSaved={() => {
            showToast('Gudang approval SPV berhasil diperbarui.');
            void loadComplaints();
          }}
        />
      )}
    </div>
  );
};
