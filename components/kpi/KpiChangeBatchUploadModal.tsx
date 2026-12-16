'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Download,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ChangeBatchParsedRow } from '@/lib/kpi-change-batch';
import {
  compressJsonPayload,
  formatBytesCompact,
  MAX_VERCEL_UPLOAD_BYTES,
} from '@/lib/upload-compress';
import { parseApiJson } from './kpi-ui-helpers';

interface ChangeBatchMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  changeBatchCount: number;
  changeGradeCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    changeBatchCount: number;
    changeGradeCount: number;
    achPct: number;
  }[];
}

interface ChangeBatchSampleError {
  postDate: string;
  matDoc: string;
  sloc: string;
  material: string;
  fromBatch: string;
  toBatch: string;
}

interface ChangeBatchPreviewData {
  preview: boolean;
  fileName: string;
  totalPairs: number;
  changeBatchCount: number;
  changeGradeCount: number;
  ignoredOtherMvtRows: number;
  datesCovered: string[];
  months: ChangeBatchMonthPreview[];
  sampleErrors: ChangeBatchSampleError[];
  warnings: string[];
}

interface KpiChangeBatchUploadModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (firstYear?: number) => void;
}

export const KpiChangeBatchUploadModal: React.FC<KpiChangeBatchUploadModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const parsedCacheRef = useRef<{
    fileName: string;
    rows: ChangeBatchParsedRow[];
    ignoredOtherMvtRows: number;
    warnings: string[];
  } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [replaceMode, setReplaceMode] = useState<'by_date' | 'by_month'>('by_date');
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<ChangeBatchPreviewData | null>(null);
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
      const { parseChangeBatchWorkbook } = await import('@/lib/kpi-change-batch');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseChangeBatchWorkbook(bytes);

      if (parsed.totalPairs === 0) {
        const ignoredNote =
          parsed.ignoredOtherMvtRows > 0
            ? ` (${parsed.ignoredOtherMvtRows} baris non-309 seperti MvT 311 diabaikan).`
            : '';
        throw new Error(
          parsed.warnings[0] ||
            `Tidak ditemukan pasangan transaksi Change Batch (MvT 309) yang valid di file Excel${ignoredNote}`
        );
      }

      parsedCacheRef.current = {
        fileName: file.name,
        rows: parsed.rows,
        ignoredOtherMvtRows: parsed.ignoredOtherMvtRows,
        warnings: parsed.warnings,
      };

      const compressed = await compressJsonPayload({
        fileName: file.name,
        previewOnly: true,
        replaceMode,
        rows: parsed.rows,
        ignoredOtherMvtRows: parsed.ignoredOtherMvtRows,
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

      const res = await fetch('/api/kpi/change-batch/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<ChangeBatchPreviewData & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal membaca file Change Batch (MB51)');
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
        ignoredOtherMvtRows: cached.ignoredOtherMvtRows,
        warnings: cached.warnings,
      });

      if (compressed.compressedBytes > MAX_VERCEL_UPLOAD_BYTES) {
        throw new Error(
          `Ukuran data setelah kompresi masih ${formatBytesCompact(compressed.compressedBytes)} (batas upload ${formatBytesCompact(MAX_VERCEL_UPLOAD_BYTES)}). Silakan pecah file per minggu atau setengah bulan.`
        );
      }

      const res = await fetch('/api/kpi/change-batch/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<{
        error?: string;
        months?: { year: number }[];
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan data Change Batch');

      const yr = data.months?.[0]?.year;
      reset();
      onImported(yr);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data Change Batch');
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
              <ArrowLeftRight size={18} />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[var(--neu-text)]">
                Upload Data SAP MB51 Change Batch (MvT 309)
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Pairing otomatis (-) → (+) per Mat. Doc. &amp; memisahkan Change Grade vs Full Change Batch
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
            <div className="text-[11px] text-[var(--neu-text-secondary)] space-y-0.5">
              <div>
                <span className="font-bold text-[var(--neu-red)]">Change Batch (Error):</span>{' '}
                <span className="font-mono font-bold">5264231HGA → 5264232HGA</span>
              </div>
              <div>
                <span className="font-bold text-[var(--neu-green)]">Change Grade (Bukan Error):</span>{' '}
                <span className="font-mono font-bold">5264231HGA → 5264231HGC</span>
              </div>
            </div>
            <a
              href="/api/kpi/change-batch/template"
              download="Template_Change_Batch_SPINDO.xlsx"
              className="px-3 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5 shrink-0"
            >
              <Download size={12} /> Template MB51 309
            </a>
          </div>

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
                Timpa Per Tanggal (Posting Date) di File — cocok untuk upload harian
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
                {selectedFile ? selectedFile.name : 'Klik atau seret file Excel/CSV SAP MB51 ke sini'}
              </p>
              {compressionInfo ? (
                <p className="text-[11px] font-mono text-[var(--neu-green)] mt-0.5">
                  Auto-kompresi{compressionInfo.isGzipped ? ' (gzip)' : ''}:{' '}
                  {formatBytesCompact(compressionInfo.originalBytes)} →{' '}
                  {formatBytesCompact(compressionInfo.compressedBytes)} · data MvT 309 utuh
                </p>
              ) : (
                <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Hanya MvT 309 yang diproses; baris subtotal SAP dan MvT lain (mis. 311) otomatis dilewati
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
                    Preview Parsing MB51 309
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                  <span className="neu-chip">
                    Total 309: {previewData.totalPairs.toLocaleString('id-ID')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-red-soft)] text-[var(--neu-red)] font-bold">
                    Change Batch (Error): {previewData.changeBatchCount.toLocaleString('id-ID')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-green-soft)] text-[var(--neu-green)] font-bold">
                    Change Grade (OK): {previewData.changeGradeCount.toLocaleString('id-ID')}
                  </span>
                  {previewData.ignoredOtherMvtRows > 0 && (
                    <span className="neu-chip opacity-80">
                      Non-309 Diabaikan: {previewData.ignoredOtherMvtRows.toLocaleString('id-ID')}
                    </span>
                  )}
                </div>
              </div>

              {previewData.sampleErrors.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 text-[11px] space-y-1">
                  <div className="font-extrabold text-[var(--neu-red)]">
                    Temuan Change Batch (Error KPI):
                  </div>
                  {previewData.sampleErrors.map((e, i) => (
                    <div key={i} className="font-mono text-[var(--neu-text)]">
                      {e.postDate} · Doc {e.matDoc || '-'} ({e.sloc || '-'}):{' '}
                      <span className="font-bold text-[var(--neu-red)]">
                        {e.fromBatch} → {e.toBatch}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {previewData.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] text-[11px] space-y-1 max-h-24 overflow-y-auto">
                  {previewData.warnings.slice(0, 10).map((w, idx) => (
                    <p key={idx}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                {previewData.months.map((m) => (
                  <div key={`${m.year}-${m.month}`} className="p-3.5 rounded-2xl neu-card-sm space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-extrabold text-[var(--neu-text)]">{m.label}</span>
                        <span className="ml-2 text-[11px] font-mono text-[var(--neu-text-muted)]">
                          {m.changeBatchCount} Change Batch · {m.changeGradeCount} Change Grade /{' '}
                          {m.totalCount.toLocaleString('id-ID')} ({m.datesCovered.length} tgl)
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-sm font-extrabold font-mono',
                          m.achPct === 0 ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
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
                          {g.gudangName}: {g.changeBatchCount} err / {g.totalCount} ({g.achPct}%)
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
            Simpan Data Change Batch
          </button>
        </footer>
      </div>
    </div>
  );
};
