'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { MaterialQualityParsedRow } from '@/lib/kpi-material-quality';
import {
  compressJsonPayload,
  formatBytesCompact,
  MAX_VERCEL_UPLOAD_BYTES,
} from '@/lib/upload-compress';
import { parseApiJson } from './kpi-ui-helpers';

interface MaterialQualityMonthPreview {
  year: number;
  month: number;
  label: string;
  totalCount: number;
  closedCount: number;
  openCount: number;
  achPct: number;
  datesCovered: string[];
  gudangBreakdown: {
    gudangId: number | null;
    gudangName: string;
    totalCount: number;
    closedCount: number;
    openCount: number;
    achPct: number;
  }[];
}

interface MaterialQualityOpenSample {
  occDate: string;
  ncrNo: string;
  customer: string;
  materialCode: string;
  area: string;
  defectNote: string;
  statusClosing: string;
}

interface MaterialQualityPreviewData {
  preview: boolean;
  fileName: string;
  totalRows: number;
  closedRows: number;
  openRows: number;
  datesCovered: string[];
  months: MaterialQualityMonthPreview[];
  sampleOpenRows: MaterialQualityOpenSample[];
  warnings: string[];
}

interface KpiMaterialQualityUploadModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (firstYear?: number) => void;
}

export const KpiMaterialQualityUploadModal: React.FC<KpiMaterialQualityUploadModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const parsedCacheRef = useRef<{
    fileName: string;
    rows: MaterialQualityParsedRow[];
    warnings: string[];
  } | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [replaceMode, setReplaceMode] = useState<'by_month' | 'by_date'>('by_month');
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<MaterialQualityPreviewData | null>(null);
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
      return new File([pasteText], 'paste-ncr.tsv', {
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
      const { parseMaterialQualityWorkbook } = await import('@/lib/kpi-material-quality');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseMaterialQualityWorkbook(bytes);

      if (parsed.totalRows === 0) {
        throw new Error(
          parsed.warnings[0] ||
            'Tidak ditemukan baris data NCR (Occ. Date / NCR / Status Closing) yang valid pada file atau paste Anda.'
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
          `Ukuran data setelah kompresi masih ${formatBytesCompact(compressed.compressedBytes)} (batas upload ${formatBytesCompact(MAX_VERCEL_UPLOAD_BYTES)}). Silakan pecah file per bulan.`
        );
      }

      setCompressionInfo({
        originalBytes: file.size,
        compressedBytes: compressed.compressedBytes,
        isGzipped: compressed.isGzipped,
      });

      const res = await fetch('/api/kpi/material-quality/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<MaterialQualityPreviewData & { error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal membaca data NCR');
      setPreviewData(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca data NCR');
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
          `Ukuran data setelah kompresi masih ${formatBytesCompact(compressed.compressedBytes)} (batas upload ${formatBytesCompact(MAX_VERCEL_UPLOAD_BYTES)}). Silakan pecah file per bulan.`
        );
      }

      const res = await fetch('/api/kpi/material-quality/import', {
        method: 'POST',
        headers: compressed.headers,
        body: compressed.body,
      });
      const data = await parseApiJson<{
        error?: string;
        months?: { year: number }[];
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan data Material Quality');

      const yr = data.months?.[0]?.year;
      reset();
      onImported(yr);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data Material Quality');
    } finally {
      setSubmitting(false);
    }
  };

  const closingPct =
    previewData && previewData.totalRows > 0
      ? Math.round((previewData.closedRows / previewData.totalRows) * 10000) / 100
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={handleClose} />
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col neu-float overflow-hidden z-10">
        <header className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center">
              <ShieldCheck size={18} />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[var(--neu-text)]">
                Upload / Paste Data NCR (Material Quality)
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Persentase dihitung dari status closing NCR: (CLOSED &divide; Total NCR) &times; 100%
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
                <span className="font-bold text-[var(--neu-green)]">CLOSED:</span> Selesai / memenuhi closing ·{' '}
                <span className="font-bold text-[var(--neu-red)]">OPEN:</span> Belum close (menurunkan persentase)
              </div>
              <div className="text-[10.5px] text-[var(--neu-text-muted)]">
                Mendukung paste langsung tabel NCR dari Excel lengkap atau tanpa header.
              </div>
            </div>
            <a
              href="/api/kpi/material-quality/template"
              download="Template_Material_Quality_NCR_SPINDO.xlsx"
              className="px-3 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5 shrink-0"
            >
              <Download size={12} /> Template NCR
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
                  Paste dari Excel
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                Mode Update Data
              </label>
              <select
                value={replaceMode}
                onChange={(e) => setReplaceMode(e.target.value === 'by_date' ? 'by_date' : 'by_month')}
                className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold"
              >
                <option value="by_month">Ganti Per Bulan (rekomendasi update OPEN/CLOSED)</option>
                <option value="by_date">Ganti Per Tanggal Occ. Date di file</option>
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
                  {selectedFile ? selectedFile.name : 'Klik atau seret file Excel / CSV / TSV NCR ke sini'}
                </p>
                {compressionInfo ? (
                  <p className="text-[11px] font-mono text-[var(--neu-green)] mt-0.5">
                    Auto-kompresi{compressionInfo.isGzipped ? ' (gzip)' : ''}:{' '}
                    {formatBytesCompact(compressionInfo.originalBytes)} →{' '}
                    {formatBytesCompact(compressionInfo.compressedBytes)} · 100% data utuh
                  </p>
                ) : (
                  <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                    Kolom: No., Occ. Date, No., NCR, Customer, Kode Material, Area, PIC, DIBUAT, Defect Note, Defect Origin, Status Closing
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
                placeholder="Paste baris data NCR (dari Excel termasuk header atau hanya baris data) di sini..."
                className="neu-input w-full p-3 rounded-2xl text-[11px] font-mono resize-y"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] text-[var(--neu-text-muted)]">
                  Tanggal format &quot;07 . Jan . 26&quot; dan area &quot;GD.13&quot; otomatis dikenali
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
              <div className="flex items-center gap-2">
                <CheckCircle2 size={15} className="text-[var(--neu-green)]" />
                <span className="text-xs font-extrabold text-[var(--neu-text)]">
                  Preview Parsing Data NCR
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl neu-card-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">Total NCR</div>
                  <div className="text-lg font-extrabold font-mono text-[var(--neu-text)]">
                    {previewData.totalRows.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-card-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">Status CLOSED</div>
                  <div className="text-lg font-extrabold font-mono text-[var(--neu-green)]">
                    {previewData.closedRows.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-card-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">Status OPEN</div>
                  <div
                    className={cn(
                      'text-lg font-extrabold font-mono',
                      previewData.openRows > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-green)]'
                    )}
                  >
                    {previewData.openRows.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-card-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">Closing Rate</div>
                  <div
                    className={cn(
                      'text-lg font-extrabold font-mono',
                      closingPct >= 100
                        ? 'text-[var(--neu-green)]'
                        : closingPct >= 90
                          ? 'text-[var(--neu-amber)]'
                          : 'text-[var(--neu-red)]'
                    )}
                  >
                    {closingPct.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%
                  </div>
                </div>
              </div>

              {previewData.sampleOpenRows.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 text-[11px] space-y-2">
                  <div className="font-extrabold text-[var(--neu-red)]">
                    Sampel NCR Berstatus OPEN ({previewData.openRows} item):
                  </div>
                  <div className="overflow-x-auto max-h-36">
                    <table className="w-full text-[10.5px]">
                      <thead>
                        <tr className="text-left text-[var(--neu-text-muted)] border-b border-[var(--neu-divider)]">
                          <th className="py-1 pr-2">Tanggal</th>
                          <th className="py-1 pr-2">No. NCR</th>
                          <th className="py-1 pr-2">Customer</th>
                          <th className="py-1 pr-2">Area</th>
                          <th className="py-1">Catatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {previewData.sampleOpenRows.slice(0, 8).map((r, i) => (
                          <tr key={i}>
                            <td className="py-1 pr-2 font-mono whitespace-nowrap">{r.occDate}</td>
                            <td className="py-1 pr-2 font-mono font-bold whitespace-nowrap">{r.ncrNo || '—'}</td>
                            <td className="py-1 pr-2 truncate max-w-[160px]">{r.customer || '—'}</td>
                            <td className="py-1 pr-2 font-mono">{r.area || '—'}</td>
                            <td className="py-1 text-[var(--neu-text-secondary)] truncate max-w-[180px]">
                              {r.defectNote || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {previewData.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] text-[11px] space-y-1 max-h-24 overflow-y-auto">
                  {previewData.warnings.slice(0, 10).map((w, idx) => (
                    <p key={idx}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
                {previewData.months.map((m) => (
                  <div key={`${m.year}-${m.month}`} className="p-3.5 rounded-2xl neu-card-sm space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-extrabold text-[var(--neu-text)]">{m.label}</span>
                        <span className="ml-2 text-[11px] font-mono text-[var(--neu-text-muted)]">
                          {m.closedCount} CLOSED · {m.openCount} OPEN / {m.totalCount} NCR ({m.datesCovered.length} tgl)
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-sm font-extrabold font-mono',
                          m.achPct >= 100
                            ? 'text-[var(--neu-green)]'
                            : m.achPct >= 90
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
                          {g.gudangName}: {g.closedCount}/{g.totalCount} ({g.achPct}%)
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
            Simpan Data Material Quality
          </button>
        </footer>
      </div>
    </div>
  );
};
