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
import type { SlowMovingParsedRow } from '@/lib/kpi-slow-moving';
import {
  compressJsonPayload,
  formatBytesCompact,
  MAX_VERCEL_UPLOAD_BYTES,
} from '@/lib/upload-compress';
import { parseApiJson } from './kpi-ui-helpers';

interface MonthPreview {
  year: number;
  month: number;
  label: string;
  uniqueRows: number;
  totalBom: number;
  totalEomKg: number;
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    uniqueRows: number;
    totalBom: number;
    totalEomKg: number;
  }[];
}

interface SlowMovingPreviewData {
  preview: boolean;
  fileName: string;
  totalDataRows: number;
  slowRowsRaw: number;
  nonSlowSkipped: number;
  duplicateSkipped: number;
  uniqueRows: number;
  deduplicated: boolean;
  months: MonthPreview[];
  warnings: string[];
}

interface KpiSlowMovingUploadModalProps {
  open: boolean;
  onClose: () => void;
  defaultYear: number;
  onImported: (firstYear?: number) => void;
}

export const KpiSlowMovingUploadModal: React.FC<KpiSlowMovingUploadModalProps> = ({
  open,
  onClose,
  defaultYear,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const parsedCacheRef = useRef<{
    fileName: string;
    deduplicate: boolean;
    totalDataRows: number;
    slowRowsRaw: number;
    nonSlowSkipped: number;
    duplicateSkipped: number;
    rows: SlowMovingParsedRow[];
    warnings: string[];
  } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [deduplicate, setDeduplicate] = useState(true);
  const [fallbackYear, setFallbackYear] = useState(defaultYear);
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<SlowMovingPreviewData | null>(null);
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

  const runPreview = async (file: File, dedup: boolean, yr: number) => {
    setLoadingPreview(true);
    setErrorMsg(null);
    setPreviewData(null);
    setCompressionInfo(null);
    parsedCacheRef.current = null;
    try {
      const { parseSlowMovingWorkbook } = await import('@/lib/kpi-slow-moving');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseSlowMovingWorkbook(bytes, { deduplicate: dedup, fallbackYear: yr });

      if (parsed.rows.length === 0) {
        throw new Error(
          parsed.warnings[0] ||
            'Tidak ditemukan data PASM = SLOW yang valid di dalam file Excel.'
        );
      }

      parsedCacheRef.current = {
        fileName: file.name,
        deduplicate: parsed.deduplicated,
        totalDataRows: parsed.totalDataRows,
        slowRowsRaw: parsed.slowRowsRaw,
        nonSlowSkipped: parsed.nonSlowSkipped,
        duplicateSkipped: parsed.duplicateSkipped,
        rows: parsed.rows,
        warnings: parsed.warnings,
      };

      const compressed = await compressJsonPayload({
        ...parsedCacheRef.current,
        previewOnly: true,
      });

      if (compressed.compressedBytes > MAX_VERCEL_UPLOAD_BYTES) {
        throw new Error(
          `Ukuran data setelah kompresi masih ${formatBytesCompact(compressed.compressedBytes)} (batas upload ${formatBytesCompact(MAX_VERCEL_UPLOAD_BYTES)}). Silakan pecah file per bulan.`
        );
      }

      setCompressionInfo({
        originalBytes: file.size,
        compressedBytes: compressed.compressedBytes,
        isGzipped: compressed.isGzipped,
      });

      const res = await fetch('/api/kpi/slow-moving/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<SlowMovingPreviewData & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal membaca file Slow Moving');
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
    void runPreview(file, deduplicate, fallbackYear);
  };

  const handleCommit = async () => {
    if (!selectedFile || !parsedCacheRef.current) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const compressed = await compressJsonPayload({
        ...parsedCacheRef.current,
        previewOnly: false,
      });

      if (compressed.compressedBytes > MAX_VERCEL_UPLOAD_BYTES) {
        throw new Error(
          `Ukuran data setelah kompresi masih ${formatBytesCompact(compressed.compressedBytes)} (batas upload ${formatBytesCompact(MAX_VERCEL_UPLOAD_BYTES)}). Silakan pecah file per bulan.`
        );
      }

      const res = await fetch('/api/kpi/slow-moving/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<{
        error?: string;
        months?: { year: number }[];
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan data Slow Moving');

      const yr = data.months?.[0]?.year ?? fallbackYear;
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
                Upload Data Slow Moving (Pemanfaatan SM)
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Filter otomatis PASM = SLOW, mapping SLoc 5A→Gudang 1 s/d 5N→Gudang 14, & deduplikasi baris ganda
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
              Kolom wajib: <span className="font-mono font-bold">Periode, Storage Location, Material, Batch, PASM, UNFIFO, TTL STOK BOm, TTL STOCK EOm</span>
            </div>
            <a
              href="/api/kpi/slow-moving/template"
              download="Template_Slow_Moving_SPINDO.xlsx"
              className="px-3 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5 shrink-0"
            >
              <Download size={12} /> Template SM
            </a>
          </div>

          {/* Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <label className="p-3 rounded-xl neu-inset-sm flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={deduplicate}
                onChange={(e) => {
                  const next = e.target.checked;
                  setDeduplicate(next);
                  if (selectedFile) void runPreview(selectedFile, next, fallbackYear);
                }}
                className="cursor-pointer"
              />
              <div>
                <div className="text-xs font-extrabold text-[var(--neu-text)]">
                  Hapus Baris Duplikat (Double)
                </div>
                <div className="text-[10px] text-[var(--neu-text-muted)]">
                  Unik per Periode + SLoc + Material + Batch
                </div>
              </div>
            </label>

            <div>
              <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                Tahun Default (jika Periode tanpa tahun)
              </label>
              <input
                type="number"
                value={fallbackYear}
                min={2020}
                max={2040}
                onChange={(e) => {
                  const yr = parseInt(e.target.value, 10) || defaultYear;
                  setFallbackYear(yr);
                  if (selectedFile) void runPreview(selectedFile, deduplicate, yr);
                }}
                className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold font-mono"
              />
            </div>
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
                {selectedFile ? selectedFile.name : 'Klik atau seret file Excel Slow Moving ke sini'}
              </p>
              {compressionInfo ? (
                <p className="text-[11px] font-mono text-[var(--neu-green)] mt-0.5">
                  Auto-kompresi{compressionInfo.isGzipped ? ' (gzip)' : ''}:{' '}
                  {formatBytesCompact(compressionInfo.originalBytes)} →{' '}
                  {formatBytesCompact(compressionInfo.compressedBytes)} · 100% data SLOW utuh
                </p>
              ) : (
                <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Bisa 1 bulan atau multi-bulan sekaligus; bulan yang di-upload akan memperbarui bulan tersebut saja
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
                    Preview Parsing Slow Moving
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                  <span className="neu-chip">Total Baris: {previewData.totalDataRows.toLocaleString('id-ID')}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-green-soft)] text-[var(--neu-green)] font-bold">
                    SLOW Unik: {previewData.uniqueRows.toLocaleString('id-ID')}
                  </span>
                  {previewData.duplicateSkipped > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] font-bold">
                      Duplikat Dibuang: {previewData.duplicateSkipped.toLocaleString('id-ID')}
                    </span>
                  )}
                  {previewData.nonSlowSkipped > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-inset-bg)] text-[var(--neu-text-muted)] font-bold">
                      Non-SLOW Dilewati: {previewData.nonSlowSkipped.toLocaleString('id-ID')}
                    </span>
                  )}
                </div>
              </div>

              {previewData.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] text-[11px] space-y-1 max-h-24 overflow-y-auto">
                  {previewData.warnings.slice(0, 10).map((w, idx) => (
                    <p key={idx}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {previewData.months.map((m) => (
                  <div key={`${m.year}-${m.month}`} className="p-3.5 rounded-2xl neu-card-sm space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-extrabold text-[var(--neu-text)]">{m.label}</span>
                        <span className="ml-2 text-[11px] font-mono text-[var(--neu-text-muted)]">
                          {m.uniqueRows.toLocaleString('id-ID')} batch unik
                        </span>
                      </div>
                      <div className="text-right font-mono">
                        <span className="text-xs font-extrabold text-[var(--neu-accent)]">
                          {m.totalEomKg.toLocaleString('id-ID', { maximumFractionDigits: 2 })} Kg
                        </span>
                        <span className="ml-1.5 text-[11px] text-[var(--neu-text-muted)]">
                          ({(m.totalEomKg / 1000).toLocaleString('id-ID', { maximumFractionDigits: 2 })} Ton) · BOm{' '}
                          {m.totalBom.toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {m.gudangBreakdown.map((g) => (
                        <span
                          key={g.gudangName}
                          className="px-2 py-0.5 rounded-lg text-[10px] font-mono font-semibold neu-inset-sm text-[var(--neu-text-secondary)]"
                        >
                          {g.gudangName}: {g.totalEomKg.toLocaleString('id-ID', { maximumFractionDigits: 1 })} Kg ({g.uniqueRows})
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
            Simpan Data Slow Moving
          </button>
        </footer>
      </div>
    </div>
  );
};
