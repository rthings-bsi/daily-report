'use client';

import React, { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, Upload, X } from 'lucide-react';
import {
  parseTransactionAccuracyWorkbook,
  TX_ACC_INCLUDED_MVTS_LIST,
  type TxAccFailedRow,
  type TxAccMonthPayload,
  type TxAccMonthPreview,
} from '@/lib/kpi-transaction-accuracy';
import {
  compressJsonPayload,
  formatBytesCompact,
  MAX_VERCEL_UPLOAD_BYTES,
} from '@/lib/upload-compress';
import { parseApiJson } from './kpi-ui-helpers';

interface TxAccPreviewData {
  preview: boolean;
  fileName: string;
  totalRows: number;
  accurateCount: number;
  failedCount: number;
  ignoredOtherMvtRows: number;
  datesCovered: string[];
  months: TxAccMonthPreview[];
  sampleFailedRows: TxAccFailedRow[];
  warnings: string[];
}

interface KpiTransactionAccuracyUploadModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (firstYear?: number) => void;
}

export const KpiTransactionAccuracyUploadModal: React.FC<KpiTransactionAccuracyUploadModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const parsedCacheRef = useRef<{
    fileName: string;
    monthsPayload: TxAccMonthPayload[];
    warnings: string[];
    ignoredOtherMvtRows: number;
  } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [replaceMode, setReplaceMode] = useState<'by_date' | 'by_month'>('by_date');
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<TxAccPreviewData | null>(null);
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

  const sendPayload = async (
    fileName: string,
    monthsPayload: TxAccMonthPayload[],
    warnings: string[],
    ignoredOtherMvtRows: number,
    previewOnly: boolean
  ) => {
    const bodyObj = {
      fileName,
      previewOnly,
      replaceMode,
      monthsPayload,
      warnings,
      ignoredOtherMvtRows,
    };
    const compressed = await compressJsonPayload(bodyObj);
    setCompressionInfo({
      originalBytes: compressed.rawBytes,
      compressedBytes: compressed.compressedBytes,
      isGzipped: compressed.isGzipped,
    });
    if (compressed.compressedBytes > MAX_VERCEL_UPLOAD_BYTES) {
      throw new Error(
        `Ukuran payload (${formatBytesCompact(compressed.compressedBytes)}) melebihi batas upload server. Coba bagi file per bulan.`
      );
    }

    const res = await fetch('/api/kpi/transaction-accuracy/import', {
      method: 'POST',
      headers: compressed.headers,
      body: compressed.body,
    });
    return parseApiJson<TxAccPreviewData & { ok?: boolean; error?: string; syncedAssessments?: string[] }>(res).then(
      (data) => {
        if (!res.ok) throw new Error(data.error || 'Gagal memproses data Transaction Accuracy');
        return data;
      }
    );
  };

  const handleSelectFile = async (file: File) => {
    setSelectedFile(file);
    setErrorMsg(null);
    setPreviewData(null);
    setLoadingPreview(true);
    try {
      const ab = await file.arrayBuffer();
      const parsed = parseTransactionAccuracyWorkbook(ab);
      parsedCacheRef.current = {
        fileName: file.name,
        monthsPayload: parsed.monthsPayload,
        warnings: parsed.warnings,
        ignoredOtherMvtRows: parsed.ignoredOtherMvtRows,
      };
      const preview = await sendPayload(
        file.name,
        parsed.monthsPayload,
        parsed.warnings,
        parsed.ignoredOtherMvtRows,
        true
      );
      setPreviewData(preview);
    } catch (err) {
      parsedCacheRef.current = null;
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file MB51');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmImport = async () => {
    const cached = parsedCacheRef.current;
    if (!cached) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await sendPayload(
        cached.fileName,
        cached.monthsPayload,
        cached.warnings,
        cached.ignoredOtherMvtRows,
        false
      );
      const firstYear = res.months?.[0]?.year;
      reset();
      onImported(firstYear);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data Transaction Accuracy');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={handleClose} />
      <div className="relative w-full max-w-2xl neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] overflow-hidden flex flex-col max-h-[92vh] z-10">
        <header className="px-5 py-3.5 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center shrink-0">
              <ShieldAlert size={17} />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold tracking-tight">
                Upload Data Transaction Accuracy (MB51)
              </h3>
              <p className="text-[11px] text-[var(--neu-text-muted)] truncate">
                Mvt {TX_ACC_INCLUDED_MVTS_LIST.join('/')} · tanpa Unloading Point dihitung gagal
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup modal"
            className="p-1.5 rounded-lg text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
          >
            <X size={16} />
          </button>
        </header>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="px-3.5 py-2.5 rounded-xl neu-inset-sm text-[11px] text-[var(--neu-text-secondary)]">
            Kolom wajib: <span className="font-mono font-bold text-[var(--neu-text)]">Posting Date</span> (atau Entry Date),{' '}
            <span className="font-mono font-bold text-[var(--neu-text)]">Movement Type</span> ({TX_ACC_INCLUDED_MVTS_LIST.join(', ')}),{' '}
            <span className="font-mono font-bold text-[var(--neu-text)]">Unloading Point</span>,{' '}
            <span className="font-mono font-bold text-[var(--neu-text)]">Storage Location</span>.
          </div>

          <div>
            <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
              Mode Update Data
            </label>
            <select
              value={replaceMode}
              onChange={(e) => setReplaceMode(e.target.value as 'by_date' | 'by_month')}
              className="neu-input w-full h-9 px-3 rounded-xl font-bold cursor-pointer"
            >
              <option value="by_date">Timpa Per Tanggal (Posting Date) di File — cocok untuk upload harian</option>
              <option value="by_month">Timpa Per Bulan — cocok untuk upload rekap full bulan</option>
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
              const f = e.dataTransfer.files?.[0];
              if (f) void handleSelectFile(f);
            }}
            onClick={() => fileRef.current?.click()}
            className={`p-6 rounded-2xl border-2 border-dashed text-center cursor-pointer transition-all ${
              dragOver
                ? 'border-[var(--neu-accent)] bg-[var(--neu-accent-soft)]'
                : 'border-[var(--neu-border)] neu-inset-sm hover:border-[var(--neu-accent)]/60'
            }`}
          >
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleSelectFile(f);
              }}
            />
            <div className="w-10 h-10 mx-auto mb-2 rounded-xl bg-[var(--neu-surface)] shadow-[var(--neu-shadow-xs)] flex items-center justify-center text-[var(--neu-accent)]">
              {loadingPreview ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
            </div>
            <div className="font-bold text-[var(--neu-text)]">
              {selectedFile ? selectedFile.name : 'Klik atau tarik file MB51 (.xlsx / .csv)'}
            </div>
            <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
              Hanya rekap harian &amp; baris tanpa Unloading Point yang dikirim ke server
            </div>
          </div>

          {previewData && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">Total Transaksi</div>
                  <div className="text-base font-extrabold font-mono mt-0.5">
                    {previewData.totalRows.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-green)]">Benar</div>
                  <div className="text-base font-extrabold font-mono text-[var(--neu-green)] mt-0.5">
                    {previewData.accurateCount.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-red)]">Gagal (Kosong)</div>
                  <div className="text-base font-extrabold font-mono text-[var(--neu-red)] mt-0.5">
                    {previewData.failedCount.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-accent)]">Akurasi</div>
                  <div className="text-base font-extrabold font-mono text-[var(--neu-accent)] mt-0.5">
                    {previewData.months[0]?.achPct ?? 0}%
                  </div>
                </div>
              </div>

              {previewData.months.map((m) => (
                <div key={`${m.year}-${m.month}`} className="p-3 rounded-xl border border-[var(--neu-divider)] space-y-1.5">
                  <div className="flex items-center justify-between font-bold">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 size={13} className="text-[var(--neu-green)]" />
                      {m.label} · {m.datesCovered.length} hari
                    </span>
                    <span className="font-mono text-[var(--neu-accent)]">{m.achPct}%</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10.5px]">
                    {m.gudangBreakdown.map((g) => (
                      <span
                        key={String(g.gudangId)}
                        className="px-2 py-0.5 rounded-lg neu-inset-sm font-mono font-semibold"
                      >
                        {g.gudangName}: {g.accurateCount}/{g.totalCount} ({g.failedCount} gagal)
                      </span>
                    ))}
                  </div>
                </div>
              ))}

              {previewData.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] text-[11px] space-y-1">
                  {previewData.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {compressionInfo && (
                <div className="text-[10.5px] font-mono text-[var(--neu-text-muted)] text-right">
                  Payload ke server: {formatBytesCompact(compressionInfo.compressedBytes)}
                  {compressionInfo.isGzipped ? ` (dari ${formatBytesCompact(compressionInfo.originalBytes)})` : ''}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] font-bold flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        <footer className="px-5 py-3.5 border-t border-[var(--neu-divider)] flex items-center justify-end gap-2 shrink-0">
          <button type="button" onClick={handleClose} className="neu-btn h-9 px-4 rounded-xl text-xs font-bold cursor-pointer">
            Batal
          </button>
          <button
            type="button"
            disabled={!previewData || submitting || loadingPreview}
            onClick={handleConfirmImport}
            className="neu-btn-primary h-9 px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {submitting && <Loader2 size={13} className="animate-spin" />}
            Simpan Data Transaction Accuracy
          </button>
        </footer>
      </div>
    </div>
  );
};
