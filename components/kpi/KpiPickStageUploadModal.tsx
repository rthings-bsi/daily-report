'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PickStageParsedRow } from '@/lib/kpi-pick-stage';
import {
  compressJsonPayload,
  formatBytesCompact,
  MAX_VERCEL_UPLOAD_BYTES,
} from '@/lib/upload-compress';
import { parseApiJson } from './kpi-ui-helpers';

interface PickStageMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  accurateCount: number;
  inaccurateCount: number;
  noLabelCount: number;
  wrongSlocCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    accurateCount: number;
    inaccurateCount: number;
    achPct: number;
  }[];
}

interface PickStageSampleError {
  postDate: string;
  sloc: string;
  labelId: string;
  deliveryNo: string;
  customer: string;
  material: string;
  failReason: 'ok' | 'no_label' | 'wrong_sloc';
}

interface PickStagePreviewData {
  preview: boolean;
  fileName: string;
  pickingSlocs: string[];
  totalRows: number;
  accurateRows: number;
  inaccurateRows: number;
  noLabelRows: number;
  wrongSlocRows: number;
  datesCovered: string[];
  months: PickStageMonthPreview[];
  sampleErrors: PickStageSampleError[];
  warnings: string[];
}

interface KpiPickStageUploadModalProps {
  open: boolean;
  pickingSlocs: string[];
  onClose: () => void;
  onImported: (firstYear?: number) => void;
}

export const KpiPickStageUploadModal: React.FC<KpiPickStageUploadModalProps> = ({
  open,
  pickingSlocs,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const parsedCacheRef = useRef<{
    fileName: string;
    rows: PickStageParsedRow[];
    warnings: string[];
  } | null>(null);
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [replaceMode, setReplaceMode] = useState<'by_date' | 'by_month'>('by_date');
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<PickStagePreviewData | null>(null);
  const [compressionInfo, setCompressionInfo] = useState<{
    originalBytes: number;
    compressedBytes: number;
    isGzipped: boolean;
  } | null>(null);

  if (!open) return null;

  const reset = () => {
    parsedCacheRef.current = null;
    setSelectedFile(null);
    setPasteText('');
    setPreviewData(null);
    setCompressionInfo(null);
    setErrorMsg(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const getActiveFile = (): File | null => {
    if (inputMode === 'paste') {
      if (!pasteText.trim()) return null;
      return new File([pasteText], 'paste-picking.tsv', {
        type: 'text/tab-separated-values',
      });
    }
    return selectedFile;
  };

  const runPreview = async (file: File) => {
    setLoadingPreview(true);
    setErrorMsg(null);
    setPreviewData(null);
    setCompressionInfo(null);
    parsedCacheRef.current = null;
    try {
      const { parsePickStageWorkbook } = await import('@/lib/kpi-pick-stage');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parsePickStageWorkbook(bytes, pickingSlocs);

      if (parsed.totalRows === 0) {
        throw new Error(
          parsed.warnings[0] ||
            'Tidak ditemukan baris data Picking (Actual GI date / Delivery) yang valid pada file atau paste Anda.'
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

      const res = await fetch('/api/kpi/pick-stage/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<PickStagePreviewData & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal membaca data Picking');
      setPreviewData(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca data Picking');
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
    const cached = parsedCacheRef.current;
    if (!cached) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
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

      const res = await fetch('/api/kpi/pick-stage/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<{
        error?: string;
        months?: { year: number }[];
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan data Pick & Stage');

      const yr = data.months?.[0]?.year;
      reset();
      onImported(yr);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data Pick & Stage');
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
              <ClipboardCheck size={18} />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[var(--neu-text)]">
                Upload / Paste Data Picking SAP (Pick &amp; Stage)
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Akurat (100%): Label ID terisi &amp; SLoc sesuai SLoc Picking · Gagal: Label ID kosong (Desktop) atau SLoc tidak sesuai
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
            <div className="text-[11px] text-[var(--neu-text-secondary)] space-y-1">
              <div>
                <span className="font-bold text-[var(--neu-green)]">Akurat:</span> Label ID terisi + SLoc sesuai ·{' '}
                <span className="font-bold text-[var(--neu-red)]">Gagal:</span> Label ID kosong (Desktop) / salah SLoc
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span>SLoc Picking Aktif:</span>
                {pickingSlocs.map((s) => (
                  <span
                    key={s}
                    className="px-2 py-0.5 rounded-lg bg-[var(--neu-green-soft)] text-[var(--neu-green)] font-mono font-extrabold"
                  >
                    {s}
                  </span>
                ))}
              </div>
            </div>
            <a
              href="/api/kpi/pick-stage/template"
              download="Template_Pick_Stage_SPINDO.xlsx"
              className="px-3 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5 shrink-0"
            >
              <Download size={12} /> Template Picking
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                Sumber Input
              </label>
              <div className="neu-inset-sm p-1 rounded-xl grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    parsedCacheRef.current = null;
                    setInputMode('file');
                    setPreviewData(null);
                    setCompressionInfo(null);
                    setErrorMsg(null);
                  }}
                  className={cn(
                    'h-7 rounded-lg text-[11px] font-bold cursor-pointer transition-all',
                    inputMode === 'file'
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-muted)]'
                  )}
                >
                  File Excel / TSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    parsedCacheRef.current = null;
                    setInputMode('paste');
                    setPreviewData(null);
                    setCompressionInfo(null);
                    setErrorMsg(null);
                  }}
                  className={cn(
                    'h-7 rounded-lg text-[11px] font-bold cursor-pointer transition-all',
                    inputMode === 'paste'
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-muted)]'
                  )}
                >
                  Paste Data SAP
                </button>
              </div>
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
                <option value="by_date">Timpa Per Actual GI Date di File (harian)</option>
                <option value="by_month">Timpa Seluruh Bulan di File (rekap bulanan)</option>
              </select>
            </div>
          </div>

          {inputMode === 'file' ? (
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
                accept=".xlsx,.xls,.csv,.tsv,.txt"
                className="hidden"
                onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
              />
              <div className="w-11 h-11 mx-auto rounded-2xl neu-icon-well flex items-center justify-center text-[var(--neu-accent)]">
                {loadingPreview ? <Loader2 size={20} className="animate-spin" /> : <Upload size={20} />}
              </div>
              <div>
                <p className="text-xs font-extrabold text-[var(--neu-text)]">
                  {selectedFile ? selectedFile.name : 'Klik atau seret file Excel / TSV Picking SAP ke sini'}
                </p>
                {compressionInfo ? (
                  <p className="text-[11px] font-mono text-[var(--neu-green)] mt-0.5">
                    Auto-kompresi{compressionInfo.isGzipped ? ' (gzip)' : ''}:{' '}
                    {formatBytesCompact(compressionInfo.originalBytes)} →{' '}
                    {formatBytesCompact(compressionInfo.compressedBytes)} · 100% data utuh
                  </p>
                ) : (
                  <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                    Kolom: Actual GI date, Plant, SLoc, Label ID, Label Type, Picking By, Delivery, Material, Picking Qty
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <textarea
                value={pasteText}
                onChange={(e) => {
                  parsedCacheRef.current = null;
                  setPasteText(e.target.value);
                  setPreviewData(null);
                  setCompressionInfo(null);
                  setErrorMsg(null);
                }}
                rows={6}
                placeholder="Paste baris data Picking SAP (Actual GI date, Plant, SLoc, Label ID, ...) di sini..."
                className="neu-input w-full p-3 rounded-2xl text-[11px] font-mono resize-y"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] text-[var(--neu-text-muted)]">
                  Baris Label ID kosong otomatis ditandai Desktop (Gagal)
                </span>
                <button
                  type="button"
                  disabled={!pasteText.trim() || loadingPreview}
                  onClick={() => {
                    const f = getActiveFile();
                    if (f) void runPreview(f);
                  }}
                  className={cn(
                    'h-8 px-3.5 rounded-xl text-xs font-bold neu-btn text-[var(--neu-accent)] flex items-center gap-1.5 cursor-pointer',
                    (!pasteText.trim() || loadingPreview) && 'opacity-50 cursor-not-allowed'
                  )}
                >
                  {loadingPreview && <Loader2 size={13} className="animate-spin" />}
                  Preview Data Paste
                </button>
              </div>
            </div>
          )}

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
                    Preview Parsing Picking
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                  <span className="neu-chip">
                    Total: {previewData.totalRows.toLocaleString('id-ID')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-green-soft)] text-[var(--neu-green)] font-bold">
                    OK (Label + SLoc): {previewData.accurateRows.toLocaleString('id-ID')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-red-soft)] text-[var(--neu-red)] font-bold">
                    Desktop (No Label): {previewData.noLabelRows.toLocaleString('id-ID')}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] font-bold">
                    Salah SLoc: {previewData.wrongSlocRows.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {previewData.sampleErrors.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 text-[11px] space-y-1">
                  <div className="font-extrabold text-[var(--neu-red)]">
                    Contoh Transaksi Gagal:
                  </div>
                  {previewData.sampleErrors.map((e, i) => (
                    <div key={i} className="font-mono text-[var(--neu-text)]">
                      {e.postDate} · DO {e.deliveryNo || '-'} ·{' '}
                      {e.failReason === 'no_label' ? (
                        <span className="font-bold text-[var(--neu-red)]">
                          Label ID: (kosong / Desktop)
                        </span>
                      ) : (
                        <span className="font-bold text-[var(--neu-amber)]">
                          SLoc: {e.sloc || '(kosong)'} (Non-Picking)
                        </span>
                      )}{' '}
                      · {e.customer}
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
                          {m.accurateCount} OK · {m.noLabelCount} desktop · {m.wrongSlocCount} salah SLoc /{' '}
                          {m.totalCount.toLocaleString('id-ID')} ({m.datesCovered.length} tgl)
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-sm font-extrabold font-mono',
                          m.achPct >= 100
                            ? 'text-[var(--neu-green)]'
                            : m.achPct > 96
                              ? 'text-[var(--neu-amber)]'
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
                          {g.gudangName}: {g.accurateCount}/{g.totalCount} ({g.achPct}%)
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
            Simpan Data Pick &amp; Stage
          </button>
        </footer>
      </div>
    </div>
  );
};
