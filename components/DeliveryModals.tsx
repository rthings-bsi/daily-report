'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  FileSpreadsheet,
  Filter,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DP_GUDANG_OPTIONS,
  dpDerive,
  dpOperationalDate,
  dpValidateDelivery,
  type DeliveryFilterOptionItem,
  type DeliveryFilterOptions,
  type DeliveryFilters,
  type DeliveryRow,
  type DeliveryStatus,
} from '@/lib/delivery-performance';
import { GUDANG_LIST } from '@/lib/gudang';
import { cn } from '@/lib/utils';

export function statusChipClasses(status: DeliveryStatus | string): string {
  if (status === 'Fulfillment') {
    return 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]';
  }
  if (status === 'Over') {
    return 'bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]';
  }
  return 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]';
}

/* -------------------------------------------------------------------------- */
/* 1. Multi-Dimensional Filter Drawer Modal                                   */
/* -------------------------------------------------------------------------- */
interface FilterModalProps {
  open: boolean;
  onClose: () => void;
  filters: DeliveryFilters;
  setFilters: React.Dispatch<React.SetStateAction<DeliveryFilters>>;
  options: DeliveryFilterOptions;
  filteredCount: number;
  totalCount: number;
  onReset: () => void;
}

const FILTER_GROUPS: { key: keyof Omit<DeliveryFilters, 'from' | 'to'>; label: string; searchable?: boolean }[] = [
  { key: 'gudang', label: 'Gudang' },
  { key: 'tahun', label: 'Tahun' },
  { key: 'bulan', label: 'Bulan' },
  { key: 'week', label: 'Week' },
  { key: 'customer', label: 'Customer', searchable: true },
  { key: 'nomerDo', label: 'Nomer DO', searchable: true },
];

export const DeliveryFilterModal: React.FC<FilterModalProps> = ({
  open,
  onClose,
  filters,
  setFilters,
  options,
  filteredCount,
  totalCount,
  onReset,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({
    customer: true,
    nomerDo: true,
  });
  const [groupQuery, setGroupQuery] = useState<Record<string, string>>({});

  if (!open) return null;

  const toggleGroupItem = (group: keyof Omit<DeliveryFilters, 'from' | 'to'>, value: string) => {
    setFilters((prev) => {
      const current = prev[group];
      const exists = current.includes(value);
      return {
        ...prev,
        [group]: exists ? current.filter((v) => v !== value) : [...current, value],
      };
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={onClose} />
      <aside className="relative w-full max-w-md h-full bg-[var(--neu-surface)] border-l border-[var(--neu-border)] shadow-[var(--neu-shadow-float)] flex flex-col z-10">
        <header className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center">
              <Filter size={16} />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[var(--neu-text)]">Filter Delivery</h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Menampilkan {filteredCount.toLocaleString('id-ID')} dari {totalCount.toLocaleString('id-ID')} DO
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
            aria-label="Tutup filter"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Date Range */}
          <div className="p-4 rounded-2xl neu-inset-sm space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-secondary)] flex items-center gap-1.5">
                <Calendar size={12} /> Rentang Tanggal
              </span>
              <div className="flex items-center gap-2.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => {
                    const d = dpOperationalDate();
                    setFilters((p) => ({ ...p, from: d, to: d }));
                  }}
                  className="text-[var(--neu-accent)] hover:underline cursor-pointer"
                >
                  Hari Ini
                </button>
                {(filters.from || filters.to) && (
                  <button
                    type="button"
                    onClick={() => setFilters((p) => ({ ...p, from: '', to: '' }))}
                    className="text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] cursor-pointer"
                  >
                    Semua
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10.5px] font-semibold text-[var(--neu-text-muted)] mb-1">
                  Dari
                </label>
                <input
                  type="date"
                  value={filters.from}
                  min={options.dateMin || undefined}
                  max={filters.to || options.dateMax || undefined}
                  onChange={(e) => setFilters((p) => ({ ...p, from: e.target.value }))}
                  className="neu-input w-full h-9 px-2.5 rounded-xl text-xs font-medium"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-[var(--neu-text-muted)] mb-1">
                  Sampai
                </label>
                <input
                  type="date"
                  value={filters.to}
                  min={filters.from || options.dateMin || undefined}
                  max={options.dateMax || undefined}
                  onChange={(e) => setFilters((p) => ({ ...p, to: e.target.value }))}
                  className="neu-input w-full h-9 px-2.5 rounded-xl text-xs font-medium"
                />
              </div>
            </div>
          </div>

          {/* Checklist Groups */}
          {FILTER_GROUPS.map(({ key, label, searchable }) => {
            const groupOpts: DeliveryFilterOptionItem[] = options[key] || [];
            const selected = filters[key] || [];
            const isCollapsed = !!collapsed[key];
            const needle = (groupQuery[key] || '').trim().toLowerCase();
            const visibleOpts = needle
              ? groupOpts.filter((o) => o.value.toLowerCase().includes(needle))
              : groupOpts;

            return (
              <div key={key} className="rounded-2xl neu-card-sm overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCollapsed((p) => ({ ...p, [key]: !isCollapsed }))}
                  className="w-full px-4 py-3 flex items-center justify-between text-left cursor-pointer hover:bg-[var(--neu-row-hover)] transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-[var(--neu-text)]">{label}</span>
                    {selected.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] font-mono text-[10px] font-bold">
                        {selected.length}
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    size={14}
                    className={cn(
                      'text-[var(--neu-text-muted)] transition-transform',
                      !isCollapsed && 'rotate-180'
                    )}
                  />
                </button>

                {!isCollapsed && (
                  <div className="px-4 pb-3.5 pt-1 border-t border-[var(--neu-divider)] space-y-2.5">
                    {searchable && groupOpts.length > 5 && (
                      <div className="relative mt-1.5">
                        <Search
                          size={12}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] z-10"
                        />
                        <input
                          type="text"
                          value={groupQuery[key] || ''}
                          onChange={(e) => setGroupQuery((p) => ({ ...p, [key]: e.target.value }))}
                          placeholder={`Cari ${label.toLowerCase()}...`}
                          className="neu-input w-full h-8 pl-7 pr-2.5 rounded-lg text-[11.5px]"
                        />
                      </div>
                    )}
                    <div className="max-h-44 overflow-y-auto space-y-1 pr-1">
                      {visibleOpts.length === 0 ? (
                        <p className="text-[11px] text-[var(--neu-text-muted)] py-2 text-center">
                          Tidak ada opsi
                        </p>
                      ) : (
                        visibleOpts.map((opt) => {
                          const checked = selected.includes(opt.value);
                          return (
                            <label
                              key={opt.value}
                              className={cn(
                                'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors',
                                checked
                                  ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] font-bold'
                                  : 'text-[var(--neu-text-secondary)] hover:bg-[var(--neu-row-hover)]'
                              )}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleGroupItem(key, opt.value)}
                                  className="rounded accent-[var(--neu-accent)] shrink-0"
                                />
                                <span className="truncate">{opt.value}</span>
                              </span>
                              <span className="font-mono text-[10px] text-[var(--neu-text-muted)] shrink-0">
                                {opt.count}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <footer className="px-5 py-3.5 border-t border-[var(--neu-divider)] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onReset}
            className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw size={13} />
            Reset
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary cursor-pointer"
          >
            Tampilkan {filteredCount.toLocaleString('id-ID')} DO
          </button>
        </footer>
      </aside>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Add Single Delivery DO Modal (with live calculation preview)            */
/* -------------------------------------------------------------------------- */
interface AddModalProps {
  open: boolean;
  onClose: () => void;
  defaultGudangId: number;
  customerOptions: string[];
  onSaved: (row: DeliveryRow) => void;
  onSwitchToImport?: () => void;
}

export const AddDeliveryModal: React.FC<AddModalProps> = ({
  open,
  onClose,
  defaultGudangId,
  customerOptions,
  onSaved,
  onSwitchToImport,
}) => {
  const todayWib = useMemo(() => dpOperationalDate(), []);

  const [date, setDate] = useState(todayWib);
  const [nomerDo, setNomerDo] = useState('');
  const [customer, setCustomer] = useState('');
  const [gudangId, setGudangId] = useState<number>(defaultGudangId || 13);
  const [plan, setPlan] = useState('');
  const [aktual, setAktual] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => dpDerive(date, plan, aktual), [date, plan, aktual]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError('');
    const validation = dpValidateDelivery({
      date,
      nomerDo,
      customer,
      gudangId,
      plan,
      aktual,
    });
    if (!validation.ok) {
      setFieldErrors(validation.errors);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/delivery-performance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'single',
          date,
          nomerDo: nomerDo.trim(),
          customer: customer.trim(),
          gudangId,
          plan: Number(plan),
          aktual: Number(aktual),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.errors) setFieldErrors(json.errors);
        setServerError(json.error || 'Gagal menyimpan data DO.');
        return;
      }
      setNomerDo('');
      setPlan('');
      setAktual('');
      setFieldErrors({});
      onSaved(json.row);
    } catch {
      setServerError('Terjadi kesalahan jaringan saat menyimpan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="neu-float max-w-xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        <header className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
          <div>
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-accent)]">
              Input Pengiriman
            </p>
            <h2 className="text-base font-extrabold text-[var(--neu-text)]">Tambah Data DO</h2>
          </div>
          <div className="flex items-center gap-2">
            {onSwitchToImport && (
              <button
                type="button"
                onClick={onSwitchToImport}
                className="h-8 px-2.5 rounded-xl neu-btn text-[11px] font-bold text-[var(--neu-accent)] flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet size={13} />
                <span>Import Excel/CSV</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
              aria-label="Tutup form"
            >
              <X size={15} />
            </button>
          </div>
        </header>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {serverError && (
            <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-semibold flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{serverError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
                Tanggal <span className="text-[var(--neu-red)]">*</span>
              </label>
              <input
                type="date"
                value={date}
                min="2000-01-01"
                max="2100-12-31"
                onChange={(e) => {
                  setDate(e.target.value);
                  setFieldErrors((p) => ({ ...p, date: '' }));
                }}
                className="neu-input w-full h-10 px-3 rounded-xl text-xs font-semibold"
              />
              {fieldErrors.date && (
                <p className="text-[11px] text-[var(--neu-red)] mt-1">{fieldErrors.date}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
                Nomer DO <span className="text-[var(--neu-red)]">*</span>
              </label>
              <input
                type="text"
                value={nomerDo}
                maxLength={30}
                placeholder="Contoh: 8010713190"
                onChange={(e) => {
                  setNomerDo(e.target.value);
                  setFieldErrors((p) => ({ ...p, nomerDo: '' }));
                }}
                className="neu-input w-full h-10 px-3 rounded-xl text-xs font-semibold"
              />
              {fieldErrors.nomerDo && (
                <p className="text-[11px] text-[var(--neu-red)] mt-1">{fieldErrors.nomerDo}</p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
                Customer <span className="text-[var(--neu-red)]">*</span>
              </label>
              <input
                type="text"
                value={customer}
                maxLength={60}
                list="dp-customer-datalist"
                placeholder="Ketik atau pilih nama customer"
                onChange={(e) => {
                  setCustomer(e.target.value);
                  setFieldErrors((p) => ({ ...p, customer: '' }));
                }}
                className="neu-input w-full h-10 px-3 rounded-xl text-xs font-semibold"
              />
              <datalist id="dp-customer-datalist">
                {customerOptions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              {fieldErrors.customer && (
                <p className="text-[11px] text-[var(--neu-red)] mt-1">{fieldErrors.customer}</p>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
                Gudang <span className="text-[var(--neu-red)]">*</span>
              </label>
              <select
                value={gudangId}
                onChange={(e) => {
                  setGudangId(Number(e.target.value));
                  setFieldErrors((p) => ({ ...p, gudang: '' }));
                }}
                className="neu-input w-full h-10 px-3 rounded-xl text-xs font-semibold"
              >
                {DP_GUDANG_OPTIONS.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>
              {fieldErrors.gudang && (
                <p className="text-[11px] text-[var(--neu-red)] mt-1">{fieldErrors.gudang}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
                Plan (pcs) <span className="text-[var(--neu-red)]">*</span>
              </label>
              <input
                type="number"
                min={1}
                max={10000000}
                step={1}
                value={plan}
                placeholder="2000"
                onChange={(e) => {
                  setPlan(e.target.value);
                  setFieldErrors((p) => ({ ...p, plan: '' }));
                }}
                className="neu-input w-full h-10 px-3 rounded-xl text-xs font-semibold"
              />
              {fieldErrors.plan && (
                <p className="text-[11px] text-[var(--neu-red)] mt-1">{fieldErrors.plan}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
                Aktual (pcs) <span className="text-[var(--neu-red)]">*</span>
              </label>
              <input
                type="number"
                min={0}
                max={10000000}
                step={1}
                value={aktual}
                placeholder="2000"
                onChange={(e) => {
                  setAktual(e.target.value);
                  setFieldErrors((p) => ({ ...p, aktual: '' }));
                }}
                className="neu-input w-full h-10 px-3 rounded-xl text-xs font-semibold"
              />
              {fieldErrors.aktual && (
                <p className="text-[11px] text-[var(--neu-red)] mt-1">{fieldErrors.aktual}</p>
              )}
            </div>
          </div>

          {/* Live Calculation Preview */}
          <div className="p-4 rounded-2xl neu-inset-sm space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                Pratinjau Perhitungan
              </span>
              {preview ? (
                <span className={cn('px-2 py-0.5 rounded-lg text-[10.5px] font-bold', statusChipClasses(preview.status))}>
                  {preview.status}
                </span>
              ) : (
                <span className="text-xs text-[var(--neu-text-muted)]">—</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="p-2 rounded-xl neu-card-sm">
                <span className="block text-[10px] text-[var(--neu-text-muted)]">Bulan/Tahun</span>
                <strong className="text-xs text-[var(--neu-text)]">
                  {preview ? `${preview.bulan.slice(0, 3)} ${preview.tahun}` : '—'}
                </strong>
              </div>
              <div className="p-2 rounded-xl neu-card-sm">
                <span className="block text-[10px] text-[var(--neu-text-muted)]">Week</span>
                <strong className="text-xs text-[var(--neu-text)]">{preview ? preview.week : '—'}</strong>
              </div>
              <div className="p-2 rounded-xl neu-card-sm">
                <span className="block text-[10px] text-[var(--neu-text-muted)]">GAP</span>
                <strong className="text-xs text-[var(--neu-text)] tabular-nums">
                  {preview ? `${preview.gap.toLocaleString('id-ID')}` : '—'}
                </strong>
              </div>
              <div className="p-2 rounded-xl neu-card-sm">
                <span className="block text-[10px] text-[var(--neu-text-muted)]">Achievement</span>
                <strong className="text-xs text-[var(--neu-accent)] tabular-nums">
                  {preview ? `${preview.achievement.toFixed(2)}%` : '—'}
                </strong>
              </div>
            </div>
          </div>

          <footer className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
              <span>{saving ? 'Menyimpan...' : 'Simpan Data'}</span>
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Bulk Import Excel / CSV Modal                                           */
/* -------------------------------------------------------------------------- */
interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  defaultGudangId: number;
  onImported: (importedCount: number, skippedCount: number) => void;
}

export const ImportDeliveryModal: React.FC<ImportModalProps> = ({
  open,
  onClose,
  defaultGudangId,
  onImported,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  const [fallbackGudang, setFallbackGudang] = useState<number>(defaultGudangId || 13);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [rowErrors, setRowErrors] = useState<{ rowNumber: number; message: string }[]>([]);

  if (!open) return null;

  const handleImport = async () => {
    setErrorMsg('');
    setRowErrors([]);
    if (!file && !rawText.trim()) {
      setErrorMsg('Pilih file Excel/CSV atau tempel data tabel terlebih dahulu.');
      return;
    }

    setLoading(true);
    try {
      let res: Response;
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('defaultGudangId', String(fallbackGudang));
        res = await fetch('/api/delivery-performance', { method: 'POST', body: fd });
      } else {
        res = await fetch('/api/delivery-performance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'import-text',
            rawText,
            defaultGudangId: fallbackGudang,
          }),
        });
      }
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Gagal mengimpor data.');
        if (Array.isArray(json.rowErrors)) setRowErrors(json.rowErrors);
        return;
      }
      setFile(null);
      setRawText('');
      onImported(json.imported || 0, json.skippedCount || 0);
    } catch {
      setErrorMsg('Terjadi kesalahan jaringan saat mengimpor data.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="neu-float max-w-xl w-full overflow-hidden flex flex-col max-h-[90vh]">
        <header className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center">
              <FileSpreadsheet size={16} />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[var(--neu-text)]">
                Import Excel / CSV Delivery
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Kolom: Tanggal, Nomer DO, Customer, Gudang (opsional), Plan, Aktual
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
          >
            <X size={15} />
          </button>
        </header>

        <div className="p-5 overflow-y-auto space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-semibold space-y-1">
              <p>{errorMsg}</p>
              {rowErrors.slice(0, 5).map((e) => (
                <p key={e.rowNumber} className="font-mono text-[11px]">
                  Baris {e.rowNumber}: {e.message}
                </p>
              ))}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
              Default Gudang (jika kolom Gudang kosong di file)
            </label>
            <select
              value={fallbackGudang}
              onChange={(e) => setFallbackGudang(Number(e.target.value))}
              className="neu-input w-full h-9 px-3 rounded-xl text-xs font-semibold"
            >
              {GUDANG_LIST.map((g) => (
                <option key={g.gudangId} value={g.gudangId}>
                  {g.name} ({g.prefix})
                </option>
              ))}
            </select>
          </div>

          <div className="p-4 rounded-2xl neu-inset-sm border border-dashed border-[var(--neu-border-subtle)] text-center space-y-2">
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.txt"
              id="dp-import-file"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="hidden"
            />
            <label
              htmlFor="dp-import-file"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl neu-btn text-xs font-bold cursor-pointer"
            >
              <Upload size={14} />
              <span>{file ? file.name : 'Pilih File Excel / CSV'}</span>
            </label>
            <p className="text-[11px] text-[var(--neu-text-muted)]">
              Mendukung sheet bernama &ldquo;Delivery&rdquo; atau sheet pertama (.xlsx / .csv)
            </p>
          </div>

          <div>
            <label className="block text-xs font-bold text-[var(--neu-text-secondary)] mb-1">
              Atau Paste Langsung Baris CSV / Tab dari Excel
            </label>
            <textarea
              rows={4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`Tanggal\tNomer DO\tCustomer\tGudang\tPlan\tAktual\n2026-12-08\t8010713190\tPT. DHARMA POLIMETAL TBK.\tGudang 13\t5000\t5000`}
              className="neu-input w-full p-3 rounded-xl font-mono text-[11px]"
            />
          </div>
        </div>

        <footer className="px-5 py-3.5 border-t border-[var(--neu-divider)] flex items-center justify-end gap-2.5">
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer">
            Batal
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={handleImport}
            className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {loading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
            <span>{loading ? 'Mengimpor...' : 'Mulai Import'}</span>
          </button>
        </footer>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Delete Confirm Modal                                                    */
/* -------------------------------------------------------------------------- */
interface ConfirmDeleteProps {
  open: boolean;
  onClose: () => void;
  ids: string[];
  rows: DeliveryRow[];
  onDeleted: (deletedCount: number) => void;
}

export const ConfirmDeleteDeliveryModal: React.FC<ConfirmDeleteProps> = ({
  open,
  onClose,
  ids,
  rows,
  onDeleted,
}) => {
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState('');

  if (!open) return null;

  const targetRows = rows.filter((r) => ids.includes(r.id));
  const summaryText =
    ids.length === 1 && targetRows[0]
      ? `DO ${targetRows[0].nomerDo} (${targetRows[0].customer}, ${targetRows[0].date}) akan dihapus permanen.`
      : `${ids.length} data DO (${targetRows
          .slice(0, 3)
          .map((r) => r.nomerDo)
          .join(', ')}${ids.length > 3 ? `, dan ${ids.length - 3} lainnya` : ''}) akan dihapus permanen.`;

  const handleConfirm = async () => {
    setDeleting(true);
    setErr('');
    try {
      const res = await fetch('/api/delivery-performance', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error || 'Gagal menghapus data.');
        return;
      }
      onDeleted(json.deleted || ids.length);
    } catch {
      setErr('Kesalahan jaringan saat menghapus data.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="neu-float max-w-md w-full p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] flex items-center justify-center shrink-0">
            <Trash2 size={18} />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[var(--neu-text)]">Hapus Data DO?</h3>
            <p className="text-xs text-[var(--neu-text-secondary)] mt-1 leading-relaxed">
              {summaryText}
            </p>
          </div>
        </div>
        {err && <p className="text-xs font-semibold text-[var(--neu-red)]">{err}</p>}
        <p className="text-[11px] font-medium text-[var(--neu-text-muted)] bg-[var(--neu-inset-bg)] px-3 py-2 rounded-xl">
          Data yang dihapus tidak dapat dikembalikan.
        </p>
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={handleConfirm}
            className="h-9 px-4 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {deleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
            <span>Hapus {ids.length} DO</span>
          </button>
        </div>
      </div>
    </div>
  );
};
