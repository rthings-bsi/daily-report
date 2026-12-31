'use client';

import React, { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Truck, Upload, X } from 'lucide-react';
import { KPI_MONTHS } from '@/lib/kpi';
import {
  calcOtdEffectiveOntime,
  calcOtdPct,
  parseOnTimeDeliveryWorkbook,
  type OtdMonthPayload,
} from '@/lib/kpi-on-time-delivery';
import { fmtPctId, parseApiJson } from './kpi-ui-helpers';

interface OtdPreviewData {
  preview: boolean;
  fileName: string;
  year: number;
  months: OtdMonthPayload[];
  hasGate131Columns: boolean;
  totalShipment: number;
  totalEffectiveOntime: number;
  totalDelay: number;
  totalJudgeKosong: number;
  overallAchPct: number | null;
  warnings: string[];
}

interface KpiOnTimeDeliveryUploadModalProps {
  open: boolean;
  defaultYear?: number;
  onClose: () => void;
  onImported: (year: number) => void;
}

export const KpiOnTimeDeliveryUploadModal: React.FC<KpiOnTimeDeliveryUploadModalProps> = ({
  open,
  defaultYear,
  onClose,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(defaultYear ?? currentYear);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<OtdPreviewData | null>(null);

  if (!open) return null;

  const yearOptions = Array.from(
    new Set([currentYear - 2, currentYear - 1, currentYear, currentYear + 1, selectedYear])
  ).sort((a, b) => b - a);

  const reset = () => {
    setSelectedFile(null);
    setPreviewData(null);
    setErrorMsg(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const sendPayload = async (
    fileName: string,
    year: number,
    months: OtdMonthPayload[],
    hasGate131Columns: boolean,
    warnings: string[],
    previewOnly: boolean
  ) => {
    const res = await fetch('/api/kpi/on-time-delivery/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName,
        year,
        months,
        hasGate131Columns,
        warnings,
        previewOnly,
      }),
    });
    const data = await parseApiJson<OtdPreviewData & { ok?: boolean; error?: string }>(res);
    if (!res.ok) throw new Error(data.error || 'Gagal memproses data On Time Delivery');
    return data;
  };

  const handleSelectFile = async (file: File) => {
    setSelectedFile(file);
    setErrorMsg(null);
    setPreviewData(null);
    setLoadingPreview(true);
    try {
      const ab = await file.arrayBuffer();
      const parsed = parseOnTimeDeliveryWorkbook(ab, selectedYear);
      const preview = await sendPayload(
        file.name,
        parsed.year,
        parsed.months,
        parsed.hasGate131Columns,
        parsed.warnings,
        true
      );
      setSelectedYear(preview.year);
      setPreviewData(preview);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file On Time Delivery');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleYearChange = (nextYear: number) => {
    setSelectedYear(nextYear);
    if (previewData) {
      setPreviewData({
        ...previewData,
        year: nextYear,
        months: previewData.months.map((m) => ({ ...m, year: nextYear })),
      });
    }
  };

  const handleConfirmImport = async () => {
    if (!previewData) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await sendPayload(
        previewData.fileName,
        selectedYear,
        previewData.months,
        previewData.hasGate131Columns,
        previewData.warnings,
        false
      );
      const importedYear = res.year ?? selectedYear;
      reset();
      onImported(importedYear);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data On Time Delivery');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={handleClose} />
      <div className="relative w-full max-w-3xl neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] overflow-hidden flex flex-col max-h-[92vh] z-10">
        <header className="px-5 py-3.5 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center shrink-0">
              <Truck size={17} />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold tracking-tight">
                Upload Data On Time Delivery
              </h3>
              <p className="text-[11px] text-[var(--neu-text-muted)] truncate">
                Judge Kosong otomatis dihitung ONTIME · opsional kolom Gate 13.1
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
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="w-full sm:w-40 shrink-0">
              <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                Tahun Data
              </label>
              <select
                value={selectedYear}
                onChange={(e) => handleYearChange(Number(e.target.value))}
                className="neu-input w-full h-9 px-3 rounded-xl font-bold cursor-pointer"
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 px-3.5 py-2.5 rounded-xl neu-inset-sm text-[11px] text-[var(--neu-text-secondary)]">
              Kolom: <span className="font-mono font-bold text-[var(--neu-text)]">Bulan</span>,{' '}
              <span className="font-mono font-bold text-[var(--neu-text)]">Total Shipment</span>,{' '}
              <span className="font-mono font-bold text-[var(--neu-text)]">ONTIME</span>,{' '}
              <span className="font-mono font-bold text-[var(--neu-text)]">DELAY</span>,{' '}
              <span className="font-mono font-bold text-[var(--neu-text)]">Judge Kosong</span>, serta opsional{' '}
              <span className="font-mono font-bold text-[var(--neu-text)]">Gate 13.1 Total/ONTIME/DELAY</span>.
            </div>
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
              {selectedFile ? selectedFile.name : 'Klik atau tarik file rekap On Time Delivery (.xlsx / .csv)'}
            </div>
            <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
              Bulan yang ada di file akan menimpa data bulan yang sama pada tahun {selectedYear}
            </div>
          </div>

          {previewData && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">Total Shipment</div>
                  <div className="text-base font-extrabold font-mono mt-0.5">
                    {previewData.totalShipment.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-green)]">ONTIME (+ Kosong)</div>
                  <div className="text-base font-extrabold font-mono text-[var(--neu-green)] mt-0.5">
                    {previewData.totalEffectiveOntime.toLocaleString('id-ID')}
                  </div>
                  <div className="text-[10px] text-[var(--neu-text-muted)] font-mono">
                    Kosong: {previewData.totalJudgeKosong.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-red)]">Delay</div>
                  <div className="text-base font-extrabold font-mono text-[var(--neu-red)] mt-0.5">
                    {previewData.totalDelay.toLocaleString('id-ID')}
                  </div>
                </div>
                <div className="p-3 rounded-xl neu-inset-sm">
                  <div className="text-[10px] font-bold uppercase text-[var(--neu-accent)]">% ONTIME</div>
                  <div className="text-base font-extrabold font-mono text-[var(--neu-accent)] mt-0.5">
                    {previewData.overallAchPct !== null ? fmtPctId(previewData.overallAchPct) : '—'}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[var(--neu-divider)]">
                <table className="w-full text-[11px]">
                  <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-muted)] uppercase text-[10px]">
                    <tr>
                      <th className="text-left px-3 py-2">Bulan</th>
                      <th className="text-right px-2 py-2">Total</th>
                      <th className="text-right px-2 py-2">ONTIME</th>
                      <th className="text-right px-2 py-2">Delay</th>
                      <th className="text-right px-2 py-2">Kosong</th>
                      <th className="text-right px-2 py-2 text-[var(--neu-green)]">Eff.</th>
                      <th className="text-right px-2 py-2 text-[var(--neu-accent)]">%</th>
                      {previewData.hasGate131Columns && (
                        <>
                          <th className="text-right px-2 py-2 border-l border-[var(--neu-divider)]">G13.1 Tot</th>
                          <th className="text-right px-2 py-2">G13.1 %</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--neu-divider)]">
                    {previewData.months.map((m) => {
                      const eff = calcOtdEffectiveOntime(m.totalShipment, m.ontime, m.judgeKosong);
                      const pct = calcOtdPct(eff, m.totalShipment);
                      const gEff = calcOtdEffectiveOntime(m.gate131Total, m.gate131Ontime, m.gate131JudgeKosong);
                      const gPct = m.gate131Total > 0 ? calcOtdPct(gEff, m.gate131Total) : null;
                      return (
                        <tr key={m.month}>
                          <td className="px-3 py-1.5 font-bold">
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 size={11} className="text-[var(--neu-green)]" />
                              {KPI_MONTHS[m.month - 1]}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono">{m.totalShipment.toLocaleString('id-ID')}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{m.ontime.toLocaleString('id-ID')}</td>
                          <td className="px-2 py-1.5 text-right font-mono text-[var(--neu-red)]">{m.delay.toLocaleString('id-ID')}</td>
                          <td className="px-2 py-1.5 text-right font-mono">{m.judgeKosong.toLocaleString('id-ID')}</td>
                          <td className="px-2 py-1.5 text-right font-mono font-bold text-[var(--neu-green)]">{eff.toLocaleString('id-ID')}</td>
                          <td className="px-2 py-1.5 text-right font-mono font-bold text-[var(--neu-accent)]">{fmtPctId(pct)}</td>
                          {previewData.hasGate131Columns && (
                            <>
                              <td className="px-2 py-1.5 text-right font-mono border-l border-[var(--neu-divider)]">
                                {m.gate131Total > 0 ? m.gate131Total.toLocaleString('id-ID') : '—'}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono font-bold">
                                {gPct !== null ? fmtPctId(gPct) : '—'}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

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
            Simpan Data On Time Delivery
          </button>
        </footer>
      </div>
    </div>
  );
};
