'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Loader2, Search, Send, X } from 'lucide-react';
import {
  getComplaintModuleMeta,
  KPI_COMPLAINT_MODULES,
  KPI_COMPLAINT_MONTH_LABELS,
  type KpiComplaintModuleId,
  type KpiDataComplaintDTO,
} from '@/lib/kpi-complaints';
import { cn } from '@/lib/utils';
import { parseApiJson } from './kpi-ui-helpers';

interface SelectableItem {
  id: string;
  recordRef: string;
  title: string;
  subtitle: string;
  currentValue: string;
  suggestedField: string;
  gudangId: number | null;
}

interface ItemsResponse {
  items: SelectableItem[];
  totalMatched: number;
  truncated: boolean;
  error?: string;
}

interface KpiComplaintModalProps {
  initialModule?: KpiComplaintModuleId;
  allowedGudangs: number[] | null;
  targetOwner?: string | null;
  onClose: () => void;
  onCreated: (createdCount: number, first?: KpiDataComplaintDTO) => void;
}

const MAX_BULK = 500;

export const KpiComplaintModal: React.FC<KpiComplaintModalProps> = ({
  initialModule = 'change_batch',
  allowedGudangs,
  targetOwner,
  onClose,
  onCreated,
}) => {
  const currentYear = new Date().getFullYear();
  const [mode, setMode] = useState<'picker' | 'manual'>('picker');
  const [moduleId, setModuleId] = useState<KpiComplaintModuleId>(initialModule);
  const [year, setYear] = useState<number>(currentYear);
  const [month, setMonth] = useState<string>('all');
  const [gudangId, setGudangId] = useState<string>(
    allowedGudangs && allowedGudangs.length > 0 ? String(allowedGudangs[0]) : ''
  );

  // Picker state
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [items, setItems] = useState<SelectableItem[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Manual & shared fields
  const [recordRef, setRecordRef] = useState('');
  const [fieldName, setFieldName] = useState('');
  const [currentValue, setCurrentValue] = useState('');
  const [proposedValue, setProposedValue] = useState('');
  const [reason, setReason] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Clear selection when scope filters change
  useEffect(() => {
    setSelectedIds(new Set());
  }, [moduleId, year, month, gudangId]);

  const loadItems = useCallback(async () => {
    if (mode !== 'picker') return;
    setLoadingItems(true);
    setItemsError(null);
    try {
      const qs = new URLSearchParams({
        module: moduleId,
        year: String(year),
        month,
      });
      if (gudangId) qs.set('gudangId', gudangId);
      if (debouncedQ) qs.set('q', debouncedQ);
      if (targetOwner) qs.set('owner', targetOwner);

      const res = await fetch(`/api/kpi/complaints/items?${qs.toString()}`, {
        cache: 'no-store',
      });
      const json = await parseApiJson<ItemsResponse>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal memuat daftar item data.');

      const nextItems = json.items ?? [];
      setItems(nextItems);
      setTotalMatched(json.totalMatched ?? nextItems.length);
      setTruncated(Boolean(json.truncated));
      if (nextItems.length > 0 && !fieldName) {
        setFieldName(nextItems[0].suggestedField);
      }
    } catch (err) {
      setItemsError(err instanceof Error ? err.message : 'Gagal memuat daftar item data.');
      setItems([]);
    } finally {
      setLoadingItems(false);
    }
  }, [mode, moduleId, year, month, gudangId, debouncedQ, targetOwner, fieldName]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const selectedItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds]
  );

  const toggleItem = (id: string) => {
    setErrorMsg(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        if (next.size >= MAX_BULK) {
          setErrorMsg(`Maksimal ${MAX_BULK} item per sekali pengajuan.`);
          return prev;
        }
        next.add(id);
      }
      return next;
    });
  };

  const allVisibleSelected =
    items.length > 0 && items.slice(0, MAX_BULK).every((it) => selectedIds.has(it.id));

  const toggleSelectAllVisible = () => {
    setErrorMsg(null);
    if (allVisibleSelected) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(items.slice(0, MAX_BULK).map((it) => it.id)));
  };

  const moduleMeta = getComplaintModuleMeta(moduleId);
  const yearOptions = Array.from({ length: 5 }, (_, i) => currentYear - 2 + i);
  const gudangOptions =
    allowedGudangs && allowedGudangs.length > 0
      ? allowedGudangs
      : Array.from({ length: 14 }, (_, i) => i + 1);
  const gudangLocked = Boolean(allowedGudangs && allowedGudangs.length === 1);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (reason.trim().length < 5) {
      setErrorMsg('Alasan ketidaksesuaian wajib diisi minimal 5 karakter.');
      return;
    }

    let payload: Record<string, unknown>;
    if (mode === 'picker') {
      if (selectedItems.length === 0) {
        setErrorMsg('Pilih minimal 1 item yang akan diajukan revisi.');
        return;
      }
      payload = {
        module: moduleId,
        year,
        month: month === 'all' ? null : Number(month),
        gudangId: gudangId ? Number(gudangId) : null,
        targetOwner: targetOwner || null,
        fieldName: fieldName.trim(),
        proposedValue: proposedValue.trim(),
        reason: reason.trim(),
        items: selectedItems.map((it) => ({
          recordId: it.id,
          recordRef: it.recordRef,
          currentValue: it.currentValue,
          fieldName: fieldName.trim() || it.suggestedField,
          gudangId: it.gudangId,
        })),
      };
    } else {
      if (!recordRef.trim() && !fieldName.trim() && !currentValue.trim() && !proposedValue.trim()) {
        setErrorMsg('Isi minimal referensi dokumen, kolom, nilai saat ini, atau usulan perubahan.');
        return;
      }
      payload = {
        module: moduleId,
        year,
        month: month === 'all' ? null : Number(month),
        gudangId: gudangId ? Number(gudangId) : null,
        targetOwner: targetOwner || null,
        recordRef: recordRef.trim(),
        fieldName: fieldName.trim(),
        currentValue: currentValue.trim(),
        proposedValue: proposedValue.trim(),
        reason: reason.trim(),
      };
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/kpi/complaints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await parseApiJson<{
        complaint?: KpiDataComplaintDTO;
        createdCount?: number;
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(json.error || 'Gagal mengirim pengajuan perubahan.');
      }
      onCreated(json.createdCount ?? 1, json.complaint);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengirim pengajuan perubahan.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kpi-complaint-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="neu-card w-full max-w-2xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="kpi-complaint-modal-title"
              className="text-base font-extrabold text-[var(--neu-text)]"
            >
              Ajukan Perubahan Data Pendukung
            </h2>
            <p className="text-xs text-[var(--neu-text-muted)] mt-0.5">
              Hanya menampilkan item error / bermasalah. Centang satu atau banyak item untuk diajukan revisi.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Tutup form pengajuan"
            className="min-w-[40px] min-h-[40px] rounded-xl neu-btn flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Mode toggle */}
        <div className="inline-flex p-1 rounded-xl bg-[var(--neu-inset-bg)] gap-1 text-xs">
          <button
            type="button"
            onClick={() => setMode('picker')}
            className={cn(
              'min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-lg font-bold transition-colors cursor-pointer',
              mode === 'picker'
                ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)]'
                : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
            )}
          >
            Pilih dari Data
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={cn(
              'min-h-[38px] sm:min-h-0 px-3.5 py-1.5 rounded-lg font-bold transition-colors cursor-pointer',
              mode === 'manual'
                ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)]'
                : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
            )}
          >
            Input Manual
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/30 text-[var(--neu-red)] text-xs font-semibold flex items-start gap-2">
            <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          {/* Shared scope filters */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <label className="space-y-1 block col-span-2 sm:col-span-2">
              <span className="font-bold text-[var(--neu-text-secondary)]">Modul Data</span>
              <select
                value={moduleId}
                onChange={(e) => {
                  setModuleId(e.target.value as KpiComplaintModuleId);
                  setFieldName('');
                }}
                className="neu-input w-full h-11 sm:h-9 px-3 rounded-xl font-semibold"
              >
                {KPI_COMPLAINT_MODULES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="font-bold text-[var(--neu-text-secondary)]">Tahun</span>
              <select
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="neu-input w-full h-11 sm:h-9 px-3 rounded-xl font-semibold"
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="font-bold text-[var(--neu-text-secondary)]">Bulan</span>
              <select
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="neu-input w-full h-11 sm:h-9 px-3 rounded-xl font-semibold"
              >
                <option value="all">Semua</option>
                {KPI_COMPLAINT_MONTH_LABELS.map((lbl, idx) => (
                  <option key={lbl} value={idx + 1}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="font-bold text-[var(--neu-text-secondary)]">Gudang</span>
            <select
              value={gudangId}
              disabled={gudangLocked}
              onChange={(e) => setGudangId(e.target.value)}
              className="neu-input w-full sm:w-56 h-11 sm:h-9 px-3 rounded-xl font-semibold disabled:opacity-70"
            >
              {!allowedGudangs || allowedGudangs.length === 0 ? (
                <option value="">Semua Gudang / Dept</option>
              ) : null}
              {gudangOptions.map((gid) => (
                <option key={gid} value={gid}>
                  Gudang {gid}
                </option>
              ))}
            </select>
          </label>

          {mode === 'picker' ? (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="relative flex-1">
                  <Search
                    size={13}
                    aria-hidden="true"
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)]"
                  />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    aria-label="Cari item data pendukung"
                    placeholder={`Cari ${moduleMeta?.refHint ?? 'referensi / material'}...`}
                    className="neu-input w-full h-11 sm:h-9 pl-8 pr-3 rounded-xl font-medium"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-bold text-[var(--neu-accent)]">
                    {selectedIds.size} dipilih
                  </span>
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllVisible}
                      className="h-9 sm:h-8 px-2.5 rounded-lg font-bold neu-btn cursor-pointer"
                    >
                      {allVisibleSelected ? 'Kosongkan' : `Pilih Semua${items.length > MAX_BULK ? ` (${MAX_BULK})` : ''}`}
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--neu-border)] bg-[var(--neu-surface)] max-h-[240px] overflow-y-auto divide-y divide-[var(--neu-divider)]">
                {loadingItems ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-[var(--neu-text-muted)] font-semibold">
                    <Loader2 size={15} className="animate-spin text-[var(--neu-accent)]" aria-hidden="true" />
                    <span>Memuat data...</span>
                  </div>
                ) : itemsError ? (
                  <div className="py-8 px-4 text-center space-y-2 text-[var(--neu-red)]">
                    <p className="font-semibold">{itemsError}</p>
                    <button
                      type="button"
                      onClick={() => void loadItems()}
                      className="underline font-bold cursor-pointer"
                    >
                      Coba Lagi
                    </button>
                  </div>
                ) : items.length === 0 ? (
                  <div className="py-8 px-4 text-center space-y-1 text-[var(--neu-text-muted)]">
                    <p className="font-bold text-[var(--neu-text-secondary)]">
                      Tidak ada item error / bermasalah pada filter ini.
                    </p>
                    <p>
                      Semua data pada filter ini sudah akurat, atau coba ubah bulan/kata kunci dan gunakan tab{' '}
                      <button
                        type="button"
                        onClick={() => setMode('manual')}
                        className="underline font-bold text-[var(--neu-accent)] cursor-pointer"
                      >
                        Input Manual
                      </button>
                      .
                    </p>
                  </div>
                ) : (
                  items.map((item) => {
                    const checked = selectedIds.has(item.id);
                    return (
                      <label
                        key={item.id}
                        className={cn(
                          'flex items-start gap-3 px-3 py-2.5 min-h-[48px] cursor-pointer transition-colors',
                          checked ? 'bg-[var(--neu-accent-soft)]/50' : 'hover:bg-[var(--neu-row-hover)]'
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleItem(item.id)}
                          className="sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={cn(
                            'mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors',
                            checked
                              ? 'bg-[var(--neu-accent)] border-[var(--neu-accent)] text-white'
                              : 'border-[var(--neu-text-muted)]/50 bg-[var(--neu-surface)]'
                          )}
                        >
                          {checked && <Check size={11} strokeWidth={3} />}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-[var(--neu-text)] truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-[var(--neu-text-muted)] truncate">
                            {item.subtitle}
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] shrink-0 max-w-[160px] truncate">
                          {item.currentValue}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              {truncated && (
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Menampilkan {items.length} dari {totalMatched} baris. Gunakan kolom pencarian untuk menyaring lebih spesifik.
                </p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="font-bold text-[var(--neu-text-secondary)]">Referensi Data</span>
                <input
                  type="text"
                  value={recordRef}
                  onChange={(e) => setRecordRef(e.target.value)}
                  maxLength={160}
                  placeholder={moduleMeta?.refHint ?? 'No. dokumen / batch / tanggal'}
                  className="neu-input w-full h-11 sm:h-9 px-3 rounded-xl font-medium"
                />
              </label>

              <label className="space-y-1 block">
                <span className="font-bold text-[var(--neu-text-secondary)]">Nilai Saat Ini</span>
                <input
                  type="text"
                  value={currentValue}
                  onChange={(e) => setCurrentValue(e.target.value)}
                  maxLength={300}
                  placeholder="Nilai yang tampil di sistem"
                  className="neu-input w-full h-11 sm:h-9 px-3 rounded-xl font-medium"
                />
              </label>
            </div>
          )}

          {/* Shared proposed change */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <label className="space-y-1 block">
              <span className="font-bold text-[var(--neu-text-secondary)]">
                Bagian / Kolom
              </span>
              <input
                type="text"
                value={fieldName}
                onChange={(e) => setFieldName(e.target.value)}
                maxLength={120}
                placeholder="Mis. Status Closing, Qty, Tanggal"
                className="neu-input w-full h-11 sm:h-9 px-3 rounded-xl font-medium"
              />
            </label>

            <label className="space-y-1 block">
              <span className="font-bold text-[var(--neu-text-secondary)]">
                Usulan Perubahan
              </span>
              <input
                type="text"
                value={proposedValue}
                onChange={(e) => setProposedValue(e.target.value)}
                maxLength={300}
                placeholder={
                  moduleId === 'downtime_supply'
                    ? 'Angka menit baru, mis. 0 (On Time)'
                    : 'Nilai yang seharusnya'
                }
                className="neu-input w-full h-11 sm:h-9 px-3 rounded-xl font-medium"
              />
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="font-bold text-[var(--neu-text-secondary)]">
              Alasan Ketidaksesuaian <span className="text-[var(--neu-red)]">*</span>
            </span>
            <textarea
              required
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1500}
              placeholder="Jelaskan singkat kenapa item yang dipilih perlu diperbaiki..."
              className="neu-input w-full p-3 rounded-xl font-medium resize-y min-h-[72px]"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--neu-divider)]">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-11 sm:h-9 px-4 rounded-xl font-bold neu-btn cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || (mode === 'picker' && selectedItems.length === 0)}
              className="h-11 sm:h-9 px-4 rounded-xl font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <Send size={14} aria-hidden="true" />
              )}
              <span>
                {submitting
                  ? 'Mengirim...'
                  : mode === 'picker' && selectedItems.length > 0
                    ? `Kirim ${selectedItems.length} Pengajuan`
                    : 'Kirim Pengajuan'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
