'use client';

import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { GUDANG_LIST } from '@/lib/gudang';
import { cn } from '@/lib/utils';
import { gradeBadgeClass, parseApiJson, type KpiTemplateDTO } from './kpi-ui-helpers';

interface PreviewEmployee {
  employeeName: string;
  absentNo: string;
  periode: number;
  division: string;
  department: string;
  jabatan: string;
  sheetName?: string;
  willUpdate: boolean;
  indicatorsCount: number;
  entriesCount: number;
  avgScore: number;
  rawAvgScore: number;
  finalGrade: string;
  activeMonths: number;
  warnings: string[];
}

interface PreviewResponse {
  preview: boolean;
  format: 'spindo_form' | 'raw_data';
  fileName: string;
  warnings: string[];
  employees: PreviewEmployee[];
}

interface KpiImportModalProps {
  open: boolean;
  onClose: () => void;
  templates: KpiTemplateDTO[];
  allowedGudangs?: number[] | null;
  onImported: (firstId?: string) => void;
}

export const KpiImportModal: React.FC<KpiImportModalProps> = ({
  open,
  onClose,
  templates,
  allowedGudangs = null,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const defaultTpl = templates.find((t) => t.isDefault) ?? templates[0];
  const isScoped = Array.isArray(allowedGudangs);
  const defaultScopedGudang =
    isScoped && allowedGudangs.length > 0 ? allowedGudangs[0] : 0;

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [templateId, setTemplateId] = useState<string>(defaultTpl?.id ?? '');
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [fallbackPeriode, setFallbackPeriode] = useState<number>(new Date().getFullYear());
  const [fallbackGudangId, setFallbackGudangId] = useState<number>(defaultScopedGudang);
  const [dragOver, setDragOver] = useState(false);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);

  if (!open) return null;

  const resetModalState = () => {
    setSelectedFile(null);
    setPreviewData(null);
    setErrorMsg(null);
  };

  const handleClose = () => {
    resetModalState();
    onClose();
  };

  const activeFallbackGudang =
    isScoped && allowedGudangs.length > 0
      ? allowedGudangs.includes(fallbackGudangId)
        ? fallbackGudangId
        : allowedGudangs[0]
      : fallbackGudangId;

  const runPreview = async (
    file: File,
    tplId: string,
    importMode: 'merge' | 'replace',
    yr: number,
    gId = activeFallbackGudang
  ) => {
    setLoadingPreview(true);
    setErrorMsg(null);
    setPreviewData(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('mode', importMode);
      fd.append('previewOnly', 'true');
      fd.append('fallbackPeriode', String(yr));
      if (gId > 0) fd.append('fallbackGudangId', String(gId));
      if (tplId) fd.append('templateId', tplId);

      const res = await fetch('/api/kpi/import', { method: 'POST', body: fd });
      const data = await parseApiJson<PreviewResponse & { error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Gagal membaca file Excel');
      }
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
    void runPreview(file, templateId || defaultTpl?.id || '', mode, fallbackPeriode);
  };

  const handleCommitUpload = async () => {
    if (!selectedFile) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('mode', mode);
      fd.append('previewOnly', 'false');
      fd.append('fallbackPeriode', String(fallbackPeriode));
      if (activeFallbackGudang > 0) {
        fd.append('fallbackGudangId', String(activeFallbackGudang));
      }
      if (templateId || defaultTpl?.id) {
        fd.append('templateId', templateId || defaultTpl?.id || '');
      }

      const res = await fetch('/api/kpi/import', { method: 'POST', body: fd });
      const data = await parseApiJson<{ error?: string; assessments?: { id: string }[] }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyimpan data KPI');
      }
      const firstId = data.assessments?.[0]?.id;
      resetModalState();
      onImported(firstId);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan KPI');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoadSample = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/kpi/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'load_sample',
          mode: 'replace',
          templateId: templateId || defaultTpl?.id,
          gudangId: activeFallbackGudang > 0 ? activeFallbackGudang : null,
        }),
      });
      const data = await parseApiJson<{ error?: string; assessments?: { id: string }[] }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal memuat contoh data');
      const firstId = data.assessments?.[0]?.id;
      resetModalState();
      onImported(firstId);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat contoh');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={handleClose} />
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col neu-float overflow-hidden z-10">
        {/* Header */}
        <header className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center">
              <FileSpreadsheet size={18} />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[var(--neu-text)]">
                Upload Data KPI Otomatis
              </h2>
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Mendukung Format Form SPINDO (SKF/MR/WHT/X/02) maupun Data Mentah (Pembilang/Penyebut)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
            aria-label="Tutup modal"
          >
            <X size={16} />
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Quick Template Downloads & Sample */}
          <div className="p-3.5 rounded-2xl neu-inset-sm flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-[var(--neu-text-secondary)] font-semibold">
              Belum punya formatnya? Unduh template atau muat data contoh:
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`/api/kpi/template-download?type=spindo_template${templateId ? `&templateId=${templateId}` : ''}`}
                className="px-2.5 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5"
              >
                <Download size={12} /> Form SPINDO
              </a>
              <a
                href={`/api/kpi/template-download?type=raw_template${templateId ? `&templateId=${templateId}` : ''}`}
                className="px-2.5 py-1.5 rounded-xl neu-btn text-[11px] font-bold flex items-center gap-1.5"
              >
                <Download size={12} /> Data Mentah
              </a>
              <button
                type="button"
                onClick={handleLoadSample}
                disabled={submitting}
                className="px-2.5 py-1.5 rounded-xl neu-btn text-[11px] font-bold text-[var(--neu-accent)] flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles size={12} /> Muat Contoh MULYONO 2026
              </button>
            </div>
          </div>

          {/* Options row */}
          <div className={cn('grid grid-cols-1 gap-3', (!isScoped || allowedGudangs.length > 1) ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3')}>
            <div>
              <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                Master Aturan KPI
              </label>
              <select
                value={templateId || defaultTpl?.id || ''}
                onChange={(e) => {
                  const nextTpl = e.target.value;
                  setTemplateId(nextTpl);
                  if (selectedFile) void runPreview(selectedFile, nextTpl, mode, fallbackPeriode);
                }}
                className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                Mode Import
              </label>
              <select
                value={mode}
                onChange={(e) => {
                  const nextMode = e.target.value === 'replace' ? 'replace' : 'merge';
                  setMode(nextMode);
                  if (selectedFile) void runPreview(selectedFile, templateId, nextMode, fallbackPeriode);
                }}
                className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold"
              >
                <option value="merge">Gabung / Update Bulan</option>
                <option value="replace">Timpa 1 Periode Penuh</option>
              </select>
            </div>

            <div>
              <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                Tahun Default (Fallback)
              </label>
              <input
                type="number"
                value={fallbackPeriode}
                min={2020}
                max={2040}
                onChange={(e) => {
                  const yr = parseInt(e.target.value, 10) || new Date().getFullYear();
                  setFallbackPeriode(yr);
                  if (selectedFile) void runPreview(selectedFile, templateId, mode, yr);
                }}
                className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold font-mono"
              />
            </div>

            {(!isScoped || allowedGudangs.length > 1) && (
              <div>
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Cakupan Gudang Default
                </label>
                <select
                  value={activeFallbackGudang}
                  onChange={(e) => {
                    const nextG = Number(e.target.value);
                    setFallbackGudangId(nextG);
                    if (selectedFile) {
                      void runPreview(selectedFile, templateId, mode, fallbackPeriode, nextG);
                    }
                  }}
                  className="neu-input w-full h-9 px-3 rounded-xl text-xs font-bold"
                >
                  {!isScoped && <option value={0}>Sesuai File / Semua (Dept)</option>}
                  {(isScoped
                    ? GUDANG_LIST.filter((g) => allowedGudangs.includes(g.gudangId))
                    : GUDANG_LIST
                  ).map((g) => (
                    <option key={g.gudangId} value={g.gudangId}>
                      {g.name} ({g.prefix})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0] ?? null;
              handleFilePicked(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              'p-6 rounded-2xl border-2 border-dashed transition-all cursor-pointer text-center space-y-2',
              dragOver
                ? 'border-[var(--neu-accent)] bg-[var(--neu-accent-soft)]'
                : 'border-[var(--neu-border-subtle)] neu-inset-sm hover:border-[var(--neu-accent-border)]'
            )}
          >
            <input
              ref={fileInputRef}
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
                {selectedFile ? selectedFile.name : 'Klik atau seret file Excel / CSV ke sini'}
              </p>
              <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                Sistem otomatis mendeteksi Form KPI SPINDO (multi-sheet) atau Data Mentah lalu menghitung Poin & Grade
              </p>
            </div>
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/30 text-[var(--neu-red)] text-xs font-semibold flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Live Preview */}
          {previewData && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={15} className="text-[var(--neu-green)]" />
                  <span className="text-xs font-extrabold text-[var(--neu-text)]">
                    Preview Hasil Perhitungan Sistem
                  </span>
                </div>
                <span className="neu-chip">
                  Format: {previewData.format === 'spindo_form' ? 'Form SPINDO' : 'Data Mentah'}
                </span>
              </div>

              {previewData.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] text-[11px] space-y-1">
                  {previewData.warnings.map((w, idx) => (
                    <p key={idx}>• {w}</p>
                  ))}
                </div>
              )}

              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {previewData.employees.map((emp, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-2xl neu-card-sm flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-extrabold text-[var(--neu-text)]">
                          {emp.employeeName}
                        </span>
                        {emp.absentNo && (
                          <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-md neu-inset-sm text-[var(--neu-text-secondary)]">
                            {emp.absentNo}
                          </span>
                        )}
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]">
                          {emp.willUpdate ? 'Update Data Lama' : 'Karyawan Baru'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--neu-text-muted)] mt-1">
                        {emp.department} · {emp.jabatan} · Periode {emp.periode} ·{' '}
                        {emp.activeMonths} bulan ({emp.entriesCount} entri dinilai)
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="text-right">
                        <div className="text-[10px] font-semibold text-[var(--neu-text-muted)]">
                          Rata2 Skor
                        </div>
                        <div className="text-base font-extrabold font-mono text-[var(--neu-text)]">
                          {emp.avgScore}
                        </div>
                      </div>
                      <span
                        className={cn(
                          'w-10 h-10 rounded-xl flex items-center justify-center text-sm font-extrabold',
                          gradeBadgeClass(emp.finalGrade)
                        )}
                      >
                        {emp.finalGrade}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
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
            onClick={handleCommitUpload}
            className={cn(
              'h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-2 cursor-pointer',
              (!previewData || submitting || loadingPreview) && 'opacity-50 cursor-not-allowed'
            )}
          >
            {submitting && <Loader2 size={14} className="animate-spin" />}
            Simpan & Hitung KPI ({previewData?.employees.length ?? 0})
          </button>
        </footer>
      </div>
    </div>
  );
};
