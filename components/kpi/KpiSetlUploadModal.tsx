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
import type { SetlParsedRow } from '@/lib/kpi-setl';
import {
  compressJsonPayload,
  formatBytesCompact,
  MAX_VERCEL_UPLOAD_BYTES,
} from '@/lib/upload-compress';
import { parseApiJson } from './kpi-ui-helpers';

interface SetlMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  validCount: number;
  invalidCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    validCount: number;
    invalidCount: number;
    achPct: number;
  }[];
}

interface SetlPreviewData {
  preview: boolean;
  fileName: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  datesCovered: string[];
  months: SetlMonthPreview[];
  warnings: string[];
}

interface KpiSetlUploadModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (firstYear?: number) => void;
}

export const KpiSetlUploadModal: React.FC<KpiSetlUploadModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const parsedCacheRef = useRef<{
    fileName: string;
    rows: SetlParsedRow[];
    warnings: string[];
  } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [replaceMode, setReplaceMode] = useState<'by_date' | 'by_month'>('by_date');
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<SetlPreviewData | null>(null);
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

  const runPreview = async (file: File) => {
    setLoadingPreview(true);
    setErrorMsg(null);
    setPreviewData(null);
    setCompressionInfo(null);
    parsedCacheRef.current = null;
    try {
      const { parseSetlWorkbook } = await import('@/lib/kpi-setl');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseSetlWorkbook(bytes);

      if (parsed.rows.length === 0) {
        throw new Error(
          parsed.warnings[0] ||
            'Tidak ditemukan data transaksi SETL (Post.Date & SETL) yang valid di file Excel.'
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
        replaceMode,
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

      const res = await fetch('/api/kpi/setl/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<SetlPreviewData & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal membaca file SETL');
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
    void runPreview(file);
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

      const res = await fetch('/api/kpi/setl/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<{
        error?: string;
        months?: { year: number }[];
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan data SETL');

      const yr = data.months?.[0]?.year;
      reset();
      onImported(yr);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data SETL');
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
                Upload Data SETL Transaction Timeliness
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Menghitung (SETL terisi ÷ Total baris transaksi) × 100% dan mapping SLOC ke Gudang 1–14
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
              Kolom wajib: <span className="font-mono font-bold">Post.Date (DD/MM/YYYY), Work Centre, Mvt, SLOC, Order, SETL</span>
            </div>
            <a
              href="/api/kpi/setl/template"
              download="Template_SETL_SPINDO.xlsx"
              className="px-3 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5 shrink-0"
            >
              <Download size={12} /> Template SETL
            </a>
          </div>

          {/* Mode Import */}
          <div>
            <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
              Mode Update Data
            </label>
            <select
              value={replaceMode}
              onChange={(e) => setReplaceMode(e.target.value === 'by_month' ? 'by_month' : 'by_date')}
              className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold"
            >
              <option value="by_date">
                Timpa Per Tanggal (Post.Date) di File — cocok untuk upload harian
              </option>
              <option value="by_month">
                Timpa Seluruh Bulan yang Ada di File — cocok untuk rekap 1 bulan penuh
              </option>
            </select>
          </div>

          {/* Dropzone */}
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
                {selectedFile ? selectedFile.name : 'Klik atau seret file Excel SETL ke sini'}
              </p>
              {compressionInfo ? (
                <p className="text-[11px] font-mono text-[var(--neu-green)] mt-0.5">
                  Auto-kompresi{compressionInfo.isGzipped ? ' (gzip)' : ''}:{' '}
                  {formatBytesCompact(compressionInfo.originalBytes)} →{' '}
                  {formatBytesCompact(compressionInfo.compressedBytes)} · 100% data utuh
                </p>
              ) : (
                <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Setiap baris dihitung 1 transaksi; baris dengan kolom SETL kosong otomatis ditandai tidak valid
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
                    Preview Parsing SETL
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                  <span className="neu-chip">Total: {previewData.totalRows.toLocaleString('id-ID')}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-green-soft)] text-[var(--neu-green)] font-bold">
                    Valid: {previewData.validRows.toLocaleString('id-ID')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-red-soft)] text-[var(--neu-red)] font-bold">
                    Kosong: {previewData.invalidRows.toLocaleString('id-ID')}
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
                          {m.validCount.toLocaleString('id-ID')} / {m.totalCount.toLocaleString('id-ID')} transaksi ({m.datesCovered.length} tgl)
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-sm font-extrabold font-mono',
                          m.achPct >= 100 ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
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
                          {g.gudangName}: {g.validCount}/{g.totalCount} ({g.achPct}%)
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
            Simpan Data SETL
          </button>
        </footer>
      </div>
    </div>
  );
};
