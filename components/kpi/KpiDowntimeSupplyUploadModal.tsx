'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DowntimeSupplyParsedRow } from '@/lib/kpi-downtime-supply';
import {
  compressJsonPayload,
  formatBytesCompact,
  MAX_VERCEL_UPLOAD_BYTES,
} from '@/lib/upload-compress';
import { parseApiJson } from './kpi-ui-helpers';

interface DowntimeMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  onTimeCount: number;
  downtimeCount: number;
  totalDowntimeMinutes: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    onTimeCount: number;
    downtimeCount: number;
    totalDowntimeMinutes: number;
    achPct: number;
  }[];
}

interface DowntimePreviewData {
  preview: boolean;
  fileName: string;
  totalRows: number;
  onTimeRows: number;
  downtimeRows: number;
  totalDowntimeMinutes: number;
  datesCovered: string[];
  months: DowntimeMonthPreview[];
  unmappedMachines: string[];
  warnings: string[];
}

interface KpiDowntimeSupplyUploadModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (firstYear?: number) => void;
}

export const KpiDowntimeSupplyUploadModal: React.FC<KpiDowntimeSupplyUploadModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const parsedCacheRef = useRef<{
    fileName: string;
    rows: DowntimeSupplyParsedRow[];
    warnings: string[];
  } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [replaceMode, setReplaceMode] = useState<'by_date' | 'by_month'>('by_date');
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<DowntimePreviewData | null>(null);
  const [compressionInfo, setCompressionInfo] = useState<{
    originalBytes: number;
    compressedBytes: number;
    isGzipped: boolean;
  } | null>(null);

  if (!open) return null;

  const reset = () => {
    parsedCacheRef.current = null;
    setSelectedFile(null);
    setPreviewData(null);
    setCompressionInfo(null);
    setErrorMsg(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const runPreview = async (file: File, nextMode: 'by_date' | 'by_month') => {
    setLoadingPreview(true);
    setErrorMsg(null);
    setPreviewData(null);
    setCompressionInfo(null);
    parsedCacheRef.current = null;
    try {
      const { parseDowntimeSupplyWorkbook } = await import('@/lib/kpi-downtime-supply');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseDowntimeSupplyWorkbook(bytes);

      if (parsed.rows.length === 0) {
        throw new Error(
          parsed.warnings[0] ||
            'Tidak ditemukan data Downtime Supply (Tanggal, Kode Mesin, Tunggu Bahan) yang valid di file Excel.'
        );
      }

      parsedCacheRef.current = {
        fileName: file.name,
        rows: parsed.rows,
        warnings: parsed.warnings,
      };

      const compressed = await compressJsonPayload({
        fileName: file.name,
        previewOnly: true,
        replaceMode: nextMode,
        rows: parsed.rows,
        warnings: parsed.warnings,
      });

      if (compressed.compressedBytes > MAX_VERCEL_UPLOAD_BYTES) {
        throw new Error(
          `Ukuran data setelah kompresi masih ${formatBytesCompact(compressed.compressedBytes)} (batas upload ${formatBytesCompact(MAX_VERCEL_UPLOAD_BYTES)}). Silakan pecah file per minggu atau setengah bulan.`
        );
      }

      setCompressionInfo({
        originalBytes: file.size,
        compressedBytes: compressed.compressedBytes,
        isGzipped: compressed.isGzipped,
      });

      const res = await fetch('/api/kpi/downtime-supply/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<DowntimePreviewData & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal membaca file Downtime Supply');
      setPreviewData(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
    void runPreview(file, replaceMode);
  };

  const handleCommit = async () => {
    if (!selectedFile || !parsedCacheRef.current) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const cached = parsedCacheRef.current;
      const compressed = await compressJsonPayload({
        fileName: cached.fileName,
        previewOnly: false,
        replaceMode,
        rows: cached.rows,
        warnings: cached.warnings,
      });

      if (compressed.compressedBytes > MAX_VERCEL_UPLOAD_BYTES) {
        throw new Error(
          `Ukuran data setelah kompresi masih ${formatBytesCompact(compressed.compressedBytes)} (batas upload ${formatBytesCompact(MAX_VERCEL_UPLOAD_BYTES)}). Silakan pecah file per minggu atau setengah bulan.`
        );
      }

      const res = await fetch('/api/kpi/downtime-supply/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<{
        error?: string;
        months?: { year: number }[];
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan data Downtime Supply');

      const yr = data.months?.[0]?.year;
      reset();
      onImported(yr);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={handleClose} />
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col neu-float overflow-hidden z-10">
        <header className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center">
              <FileSpreadsheet size={18} />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[var(--neu-text)]">
                Upload Data Downtime Supply (WIP Supply Rate)
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Tunggu Bahan = 0 mnt → Tepat Waktu · &gt; 0 mnt → Downtime · Mapping otomatis Kode Mesin ke Area &amp; Gudang
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
            aria-label="Tutup"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="p-3.5 rounded-2xl neu-inset-sm flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-[var(--neu-text-secondary)]">
              Kolom:{' '}
              <span className="font-mono font-bold">
                Customer, Kode Material, Tanggal, Order, Kode Mesin, Tunggu Bahan
              </span>
              <span className="block text-[10px] text-[var(--neu-text-muted)] mt-0.5">
                Area &amp; Gudang otomatis diisi berdasarkan Kode Mesin
              </span>
            </div>
            <a
              href="/api/kpi/downtime-supply/template"
              download="Template_Downtime_Supply_SPINDO.xlsx"
              className="px-3 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5 shrink-0"
            >
              <Download size={12} /> Template Downtime Supply
            </a>
          </div>

          <div>
            <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
              Mode Update Data
            </label>
            <select
              value={replaceMode}
              onChange={(e) => {
                const next = e.target.value === 'by_month' ? 'by_month' : 'by_date';
                setReplaceMode(next);
                if (selectedFile) void runPreview(selectedFile, next);
              }}
              className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold"
            >
              <option value="by_date">
                Timpa Per Tanggal di File — cocok untuk upload harian
              </option>
              <option value="by_month">
                Timpa Seluruh Bulan yang Ada di File — cocok untuk rekap 1 bulan penuh
              </option>
            </select>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              handleFilePicked(e.dataTransfer.files?.[0] ?? null);
            }}
            onClick={() => fileRef.current?.click()}
            className={cn(
              'p-6 rounded-2xl border-2 border-dashed transition-all cursor-pointer text-center space-y-2',
              dragOver
                ? 'border-[var(--neu-accent)] bg-[var(--neu-accent-soft)]'
                : 'border-[var(--neu-border-subtle)] neu-inset-sm hover:border-[var(--neu-accent-border)]'
            )}
          >
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
            />
            <div className="w-11 h-11 mx-auto rounded-2xl neu-icon-well flex items-center justify-center text-[var(--neu-accent)]">
              {loadingPreview ? <Loader2 size={20} className="animate-spin" /> : <Upload size={20} />}
            </div>
            <div>
              <p className="text-xs font-extrabold text-[var(--neu-text)]">
                {selectedFile ? selectedFile.name : 'Klik atau seret file Excel Downtime Supply ke sini'}
              </p>
              {compressionInfo ? (
                <p className="text-[11px] font-mono text-[var(--neu-green)] mt-0.5">
                  Auto-kompresi{compressionInfo.isGzipped ? ' (gzip)' : ''}:{' '}
                  {formatBytesCompact(compressionInfo.originalBytes)} →{' '}
                  {formatBytesCompact(compressionInfo.compressedBytes)} · 100% data utuh
                </p>
              ) : (
                <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Semua baris dihitung apa adanya; Kode Mesin dipetakan prioritas dari Master Mesin
                </p>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/30 text-[var(--neu-red)] text-xs font-semibold flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {previewData && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={15} className="text-[var(--neu-green)]" />
                  <span className="text-xs font-extrabold text-[var(--neu-text)]">
                    Preview Parsing Downtime Supply
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                  <span className="neu-chip">Total: {previewData.totalRows.toLocaleString('id-ID')}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-green-soft)] text-[var(--neu-green)] font-bold">
                    Tepat Waktu (0 mnt): {previewData.onTimeRows.toLocaleString('id-ID')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-red-soft)] text-[var(--neu-red)] font-bold">
                    Downtime (&gt;0): {previewData.downtimeRows.toLocaleString('id-ID')} ({previewData.totalDowntimeMinutes.toLocaleString('id-ID')} mnt)
                  </span>
                </div>
              </div>

              {previewData.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] text-[11px] space-y-1 max-h-24 overflow-y-auto">
                  {previewData.warnings.slice(0, 10).map((w, idx) => (
                    <p key={idx}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {previewData.months.map((m) => (
                  <div key={`${m.year}-${m.month}`} className="p-3.5 rounded-2xl neu-card-sm space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-extrabold text-[var(--neu-text)]">{m.label}</span>
                        <span className="ml-2 text-[11px] font-mono text-[var(--neu-text-muted)]">
                          {m.onTimeCount.toLocaleString('id-ID')} / {m.totalCount.toLocaleString('id-ID')} on-time · {m.totalDowntimeMinutes.toLocaleString('id-ID')} mnt ({m.datesCovered.length} tgl)
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-sm font-extrabold font-mono',
                          m.achPct >= 100
                            ? 'text-[var(--neu-green)]'
                            : m.achPct > 98
                              ? 'text-[var(--neu-accent)]'
                              : 'text-[var(--neu-red)]'
                        )}
                      >
                        {m.achPct.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {m.gudangBreakdown.map((g) => (
                        <span
                          key={g.gudangName}
                          className="px-2 py-0.5 rounded-lg text-[10px] font-mono font-semibold neu-inset-sm text-[var(--neu-text-secondary)]"
                        >
                          {g.gudangName}: {g.onTimeCount}/{g.totalCount} ({g.achPct}%, {g.totalDowntimeMinutes} mnt)
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <footer className="px-5 py-3.5 border-t border-[var(--neu-divider)] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleClose}
            className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!previewData || submitting || loadingPreview}
            onClick={handleCommit}
            className={cn(
              'h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-2 cursor-pointer',
              (!previewData || submitting || loadingPreview) && 'opacity-50 cursor-not-allowed'
            )}
          >
            {submitting && <Loader2 size={14} className="animate-spin" />}
            Simpan Data Downtime Supply
          </button>
        </footer>
      </div>
    </div>
  );
};
