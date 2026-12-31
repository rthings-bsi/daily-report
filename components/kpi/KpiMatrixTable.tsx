'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Loader2,
  Lock,
  PenLine,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeAchievementPct,
  computeAssessmentSummary,
  evaluateKpiEntry,
  formatSignOffLabel,
  getOrderedGradeScaleRows,
  KPI_MONTHS,
  KPI_MONTHS_SHORT,
  KPI_TIER_LIST,
  MANUAL_KPI_INDICATOR_CODES,
  normalizeKpiSignOff,
  type KpiComputedEntry,
  type KpiIndicatorRule,
} from '@/lib/kpi';
import { cn } from '@/lib/utils';
import {
  fmtPctId,
  fmtPtsId,
  gradeBadgeClass,
  gradeFillClass,
  parseApiJson,
  tierBadgeClass,
  tierCellClass,
  type KpiAssessmentDTO,
} from './kpi-ui-helpers';

type MonthScope = 'active' | 'all' | 'h1' | 'h2';

interface KpiMatrixTableProps {
  assessment: KpiAssessmentDTO;
  canManage: boolean;
  isAdmin?: boolean;
  onUpdated: (updated: KpiAssessmentDTO) => void;
  onDeleted: (id: string) => void;
}

interface MonthDraft {
  numerator: string;
  denominator: string;
  achievementPct: string;
  notes: string;
  inputMode: 'direct' | 'raw';
}

interface EditingCellState {
  indicator: KpiIndicatorRule;
  month: number;
  drafts: Record<number, MonthDraft>;
  initialDrafts: Record<number, MonthDraft>;
}

function buildEntryPayload(
  indicatorCode: string,
  month: number,
  draft: MonthDraft
) {
  const notes = draft.notes.trim() || null;
  if (draft.inputMode === 'raw') {
    const num = draft.numerator.trim() === '' ? null : Number(draft.numerator);
    const den = draft.denominator.trim() === '' ? null : Number(draft.denominator);
    if (num === null && den === null) {
      return {
        indicatorCode,
        month,
        numerator: null,
        denominator: null,
        achievementPct: null,
        notes: null,
      };
    }
    return {
      indicatorCode,
      month,
      numerator: num,
      denominator: den,
      notes,
    };
  }
  const ach = draft.achievementPct.trim() === '' ? null : Number(draft.achievementPct);
  if (ach === null) {
    return {
      indicatorCode,
      month,
      numerator: null,
      denominator: null,
      achievementPct: null,
      notes: null,
    };
  }
  return {
    indicatorCode,
    month,
    numerator: null,
    denominator: null,
    achievementPct: ach,
    notes,
  };
}

function isMonthDraftDirty(
  indicatorCode: string,
  month: number,
  draft: MonthDraft,
  initial: MonthDraft
): boolean {
  return (
    JSON.stringify(buildEntryPayload(indicatorCode, month, draft)) !==
    JSON.stringify(buildEntryPayload(indicatorCode, month, initial))
  );
}

function hasMonthDraftValue(draft: MonthDraft): boolean {
  return draft.inputMode === 'raw'
    ? draft.numerator.trim() !== '' || draft.denominator.trim() !== ''
    : draft.achievementPct.trim() !== '';
}

export const KpiMatrixTable: React.FC<KpiMatrixTableProps> = ({
  assessment,
  canManage,
  isAdmin = false,
  onUpdated,
  onDeleted,
}) => {
  const canFullEdit = isAdmin;
  const canEditIndicator = (code: string) =>
    canFullEdit || (canManage && MANUAL_KPI_INDICATOR_CODES.has(code));
  const [monthScope, setMonthScope] = useState<MonthScope>('active');
  const [editingCell, setEditingCell] = useState<EditingCellState | null>(null);
  const [savingCell, setSavingCell] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [metaDraft, setMetaDraft] = useState({
    employeeName: assessment.employeeName,
    absentNo: assessment.absentNo,
    jabatan: assessment.jabatan,
    division: assessment.division,
    department: assessment.department,
    periode: assessment.periode,
    formNo: assessment.formNo,
    revision: assessment.revision,
    signOff: normalizeKpiSignOff(assessment.signOff),
  });
  const normalizedSignOff = useMemo(
    () => normalizeKpiSignOff(assessment.signOff),
    [assessment.signOff]
  );
  const [savingMeta, setSavingMeta] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const computed = useMemo(
    () =>
      computeAssessmentSummary(
        assessment.indicators,
        assessment.entries,
        assessment.gradeScale
      ),
    [assessment]
  );

  const entryMap = useMemo(() => {
    const map = new Map<string, KpiComputedEntry>();
    for (const e of assessment.entries) {
      map.set(`${e.indicatorCode}:${e.month}`, e);
    }
    return map;
  }, [assessment.entries]);

  const visibleMonths = useMemo(() => {
    if (monthScope === 'all') return Array.from({ length: 12 }, (_, i) => i + 1);
    if (monthScope === 'h1') return [1, 2, 3, 4, 5, 6];
    if (monthScope === 'h2') return [7, 8, 9, 10, 11, 12];
    const active = computed.monthlySummary.filter((m) => m.filledCount > 0).map((m) => m.month);
    return active.length > 0 ? active : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  }, [monthScope, computed.monthlySummary]);

  const totalWeight = useMemo(
    () => assessment.indicators.reduce((sum, i) => sum + i.weight, 0),
    [assessment.indicators]
  );

  // Compute rowSpan for grouped categories (e.g. Stock Accuracy, Material Quality, Productivity Outbound)
  const categorySpans = useMemo(() => {
    const spans: number[] = new Array(assessment.indicators.length).fill(1);
    let i = 0;
    while (i < assessment.indicators.length) {
      const cat = assessment.indicators[i].category;
      let j = i + 1;
      while (j < assessment.indicators.length && assessment.indicators[j].category === cat) {
        spans[j] = 0;
        j++;
      }
      spans[i] = j - i;
      i = j;
    }
    return spans;
  }, [assessment.indicators]);

  const openCellEditor = (ind: KpiIndicatorRule, month: number) => {
    if (!canEditIndicator(ind.code)) return;
    const drafts: Record<number, MonthDraft> = {};
    const initialDrafts: Record<number, MonthDraft> = {};
    for (let m = 1; m <= 12; m++) {
      const existing = entryMap.get(`${ind.code}:${m}`);
      const hasRaw =
        existing &&
        (existing.numerator !== null || existing.denominator !== null);
      const defaultToRaw = Boolean(hasRaw || (!existing && MANUAL_KPI_INDICATOR_CODES.has(ind.code)));
      const d: MonthDraft = {
        numerator:
          existing?.numerator !== null && existing?.numerator !== undefined
            ? String(existing.numerator)
            : '',
        denominator:
          existing?.denominator !== null && existing?.denominator !== undefined
            ? String(existing.denominator)
            : '',
        achievementPct:
          existing?.achievementPct !== null && existing?.achievementPct !== undefined
            ? String(existing.achievementPct)
            : '',
        notes: existing?.notes ?? '',
        inputMode: defaultToRaw ? 'raw' : 'direct',
      };
      drafts[m] = d;
      initialDrafts[m] = { ...d };
    }
    setEditingCell({
      indicator: ind,
      month,
      drafts,
      initialDrafts,
    });
  };

  const activeDraft: MonthDraft | null = editingCell
    ? editingCell.drafts[editingCell.month] ?? null
    : null;

  const dirtyMonths = useMemo(() => {
    if (!editingCell) return [] as number[];
    const list: number[] = [];
    for (let m = 1; m <= 12; m++) {
      if (
        isMonthDraftDirty(
          editingCell.indicator.code,
          m,
          editingCell.drafts[m],
          editingCell.initialDrafts[m]
        )
      ) {
        list.push(m);
      }
    }
    return list;
  }, [editingCell]);

  const updateActiveDraft = (patch: Partial<MonthDraft>) => {
    setEditingCell((prev) => {
      if (!prev) return prev;
      const current = prev.drafts[prev.month];
      return {
        ...prev,
        drafts: {
          ...prev.drafts,
          [prev.month]: { ...current, ...patch },
        },
      };
    });
  };

  const switchEditorMonth = (nextMonth: number) => {
    if (!editingCell || nextMonth < 1 || nextMonth > 12) return;
    setEditingCell((prev) => (prev ? { ...prev, month: nextMonth } : prev));
  };

  const liveCellEvaluation = useMemo(() => {
    if (!editingCell || !activeDraft) return null;
    if (activeDraft.inputMode === 'raw') {
      const num = activeDraft.numerator.trim() === '' ? null : Number(activeDraft.numerator);
      const den = activeDraft.denominator.trim() === '' ? null : Number(activeDraft.denominator);
      if (num === null || Number.isNaN(num)) return null;
      if (den !== null && Number.isNaN(den)) return null;
      return evaluateKpiEntry(
        {
          indicatorCode: editingCell.indicator.code,
          month: editingCell.month,
          numerator: num,
          denominator: den,
        },
        editingCell.indicator
      );
    } else {
      const ach = activeDraft.achievementPct.trim() === '' ? null : Number(activeDraft.achievementPct);
      if (ach === null || Number.isNaN(ach)) return null;
      return evaluateKpiEntry(
        {
          indicatorCode: editingCell.indicator.code,
          month: editingCell.month,
          achievementPct: ach,
        },
        editingCell.indicator
      );
    }
  }, [editingCell, activeDraft]);

  const handleSaveCell = async () => {
    if (!editingCell) return;
    const entriesToSave = dirtyMonths.map((m) =>
      buildEntryPayload(editingCell.indicator.code, m, editingCell.drafts[m])
    );
    if (entriesToSave.length === 0) {
      setEditingCell(null);
      return;
    }
    setSavingCell(true);
    try {
      const res = await fetch(`/api/kpi/${assessment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: entriesToSave }),
      });
      const updated = await parseApiJson<KpiAssessmentDTO & { error?: string }>(res);
      if (!res.ok) throw new Error(updated.error || 'Gagal menyimpan nilai');
      onUpdated(updated);
      setEditingCell(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan');
    } finally {
      setSavingCell(false);
    }
  };

  const handleSaveMeta = async () => {
    setSavingMeta(true);
    try {
      const res = await fetch(`/api/kpi/${assessment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(metaDraft),
      });
      const updated = await parseApiJson<KpiAssessmentDTO & { error?: string }>(res);
      if (!res.ok) throw new Error(updated.error || 'Gagal memperbarui metadata');
      onUpdated(updated);
      setEditingMeta(false);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal memperbarui metadata');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await fetch(`/api/kpi/${assessment.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Gagal menghapus penilaian');
      setConfirmDelete(false);
      onDeleted(assessment.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="neu-card p-4 sm:p-6 space-y-5 print:shadow-none print:border print:border-slate-300 print:bg-white">
      {/* Official Form Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-[var(--neu-divider)] pb-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--neu-accent)]">
              PT STEEL PIPE INDUSTRY OF INDONESIA, Tbk (SPINDO)
            </span>
            <span className="neu-chip">{assessment.formNo} · Rev {assessment.revision}</span>
          </div>
          <h3 className="text-lg font-extrabold text-[var(--neu-text)] tracking-tight">
            KPI — {assessment.department.toUpperCase()} DEPT {assessment.periode}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-6 gap-y-1.5 text-xs pt-1">
            <div>
              <span className="text-[var(--neu-text-muted)] block text-[10px] font-bold uppercase">Nama</span>
              <span className="font-extrabold text-[var(--neu-text)]">{assessment.employeeName}</span>
            </div>
            <div>
              <span className="text-[var(--neu-text-muted)] block text-[10px] font-bold uppercase">No. Absen</span>
              <span className="font-mono font-bold text-[var(--neu-text)]">{assessment.absentNo || '—'}</span>
            </div>
            <div>
              <span className="text-[var(--neu-text-muted)] block text-[10px] font-bold uppercase">Jabatan</span>
              <span className="font-bold text-[var(--neu-text)]">{assessment.jabatan}</span>
            </div>
            <div>
              <span className="text-[var(--neu-text-muted)] block text-[10px] font-bold uppercase">Divisi</span>
              <span className="font-bold text-[var(--neu-text)]">{assessment.division}</span>
            </div>
            <div>
              <span className="text-[var(--neu-text-muted)] block text-[10px] font-bold uppercase">Periode</span>
              <span className="font-mono font-bold text-[var(--neu-text)]">{assessment.periode}</span>
            </div>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2 print:hidden shrink-0">
          <div className="neu-inset-sm p-1 rounded-xl flex items-center text-[11px] font-bold">
            {(
              [
                { id: 'active', label: 'Bulan Terisi' },
                { id: 'all', label: '12 Bln' },
                { id: 'h1', label: 'Jan–Jun' },
                { id: 'h2', label: 'Jul–Des' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMonthScope(opt.id)}
                className={cn(
                  'px-2.5 py-1 rounded-lg cursor-pointer transition-all',
                  monthScope === opt.id
                    ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                    : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {canFullEdit ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setMetaDraft({
                    employeeName: assessment.employeeName,
                    absentNo: assessment.absentNo,
                    jabatan: assessment.jabatan,
                    division: assessment.division,
                    department: assessment.department,
                    periode: assessment.periode,
                    formNo: assessment.formNo,
                    revision: assessment.revision,
                    signOff: normalizeKpiSignOff(assessment.signOff),
                  });
                  setEditingMeta(true);
                }}
                className="h-8 px-3 rounded-xl text-[11px] font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 size={12} /> Info & TTD
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="h-8 px-2.5 rounded-xl text-[11px] font-bold neu-btn text-[var(--neu-red)] flex items-center gap-1 cursor-pointer"
                title="Hapus data KPI ini"
              >
                <Trash2 size={12} />
              </button>
            </>
          ) : canManage ? (
            <span
              className="neu-chip inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--neu-accent)]"
              title="Anda hanya dapat mengedit indikator bertanda pensil (Input Manual); edit penuh khusus Admin"
            >
              <PenLine size={11} /> Input Manual Saja
            </span>
          ) : (
            <span
              className="neu-chip inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--neu-text-muted)]"
              title="Hanya Admin yang dapat mengedit penuh tabel ini"
            >
              <Lock size={11} /> Hanya Admin
            </span>
          )}
        </div>
      </div>

      {(canFullEdit || canManage) && (
        <p className="text-[11px] text-[var(--neu-text-muted)] flex items-center gap-1.5 print:hidden">
          <PenLine size={12} className="text-[var(--neu-accent)]" />
          {canFullEdit
            ? 'Tip: Klik sel bulan mana saja pada tabel di bawah untuk input/ubah data mentah (Pembilang/Penyebut) atau Ach% langsung — Poin & Grade otomatis terhitung.'
            : 'Tip: Role Anda hanya dapat mengedit indikator bertanda pensil (Input Manual).'}
        </p>
      )}

      {/* Main KPI Matrix Table */}
      <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
        <table className="w-full text-[11px] border-collapse min-w-[1050px]">
          <thead>
            <tr className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
              <th rowSpan={3} className="px-2 py-2 border-b border-r border-[var(--neu-divider)] text-center font-bold w-9">
                No
              </th>
              <th rowSpan={3} className="px-3 py-2 border-b border-r border-[var(--neu-divider)] text-left font-bold min-w-[200px]">
                TASK - KPI DEPARTEMEN
              </th>
              <th rowSpan={3} className="px-2 py-2 border-b border-r border-[var(--neu-divider)] text-center font-bold w-12">
                Satuan
              </th>
              <th rowSpan={3} className="px-3 py-2 border-b border-r border-[var(--neu-divider)] text-left font-bold min-w-[210px]">
                Formula
              </th>
              <th rowSpan={3} className="px-2 py-2 border-b border-r border-[var(--neu-divider)] text-center font-bold w-14">
                Bobot
              </th>
              <th rowSpan={3} className="px-2 py-2 border-b border-r border-[var(--neu-divider)] text-center font-bold w-14">
                Target
              </th>
              <th colSpan={5} className="px-2 py-1.5 border-b border-r border-[var(--neu-divider)] text-center font-extrabold uppercase tracking-wider text-[10px]">
                Performance Indicator
              </th>
              {visibleMonths.map((m) => (
                <th
                  key={`mh-${m}`}
                  colSpan={2}
                  className="px-2 py-1.5 border-b border-r border-[var(--neu-divider)] text-center font-extrabold text-[11px]"
                >
                  {KPI_MONTHS_SHORT[m - 1]}
                </th>
              ))}
              <th rowSpan={3} className="px-2 py-2 border-b border-r border-[var(--neu-divider)] text-center font-extrabold w-20 bg-amber-500/10">
                Rata2 Ach%
              </th>
              <th rowSpan={3} className="px-2 py-2 border-b border-[var(--neu-divider)] text-center font-extrabold w-16 bg-amber-500/10">
                Poin
              </th>
            </tr>
            <tr className="bg-[var(--neu-inset-bg)] text-[10px]">
              {KPI_TIER_LIST.map((t) => (
                <th
                  key={t.tier}
                  className={cn(
                    'px-1.5 py-1 border-b border-r border-[var(--neu-divider)] text-center font-bold whitespace-nowrap',
                    tierCellClass(t.tier)
                  )}
                >
                  {t.tier}
                </th>
              ))}
              {visibleMonths.map((m) => (
                <React.Fragment key={`sub-${m}`}>
                  <th rowSpan={2} className="px-1.5 py-1 border-b border-r border-[var(--neu-divider)] text-center font-bold text-[10px] w-14">
                    Ach%
                  </th>
                  <th rowSpan={2} className="px-1.5 py-1 border-b border-r border-[var(--neu-divider)] text-center font-bold text-[10px] w-11">
                    Poin
                  </th>
                </React.Fragment>
              ))}
            </tr>
            <tr className="bg-[var(--neu-inset-bg)] text-[10px] font-mono">
              {KPI_TIER_LIST.map((t) => (
                <th
                  key={`sc-${t.score}`}
                  className="px-1.5 py-0.5 border-b border-r border-[var(--neu-divider)] text-center font-bold text-[var(--neu-text-muted)]"
                >
                  {t.score}
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="divide-y divide-[var(--neu-divider)]">
            {assessment.indicators.map((ind, idx) => {
              const span = categorySpans[idx];
              const agg = computed.indicatorAggregates[ind.code];
              return (
                <tr
                  key={ind.code}
                  className="hover:bg-[var(--neu-row-hover)] transition-colors"
                >
                  {span > 0 && (
                    <td
                      rowSpan={span}
                      className="px-2 py-2.5 border-r border-[var(--neu-divider)] text-center font-mono font-bold text-[var(--neu-text-secondary)] align-top"
                    >
                      {ind.no}
                    </td>
                  )}
                  <td className="px-3 py-2 border-r border-[var(--neu-divider)] align-top">
                    {ind.category !== ind.name && span > 0 && (
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--neu-accent)] mb-0.5">
                        {ind.category}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-bold text-[var(--neu-text)] leading-snug">
                        {ind.name}
                      </span>
                      {MANUAL_KPI_INDICATOR_CODES.has(ind.code) && (
                        canEditIndicator(ind.code) ? (
                          <button
                            type="button"
                            onClick={() => {
                              const latestActiveMonth =
                                computed.monthlySummary.filter((m) => m.filledCount > 0).at(-1)
                                  ?.month ?? new Date().getMonth() + 1;
                              openCellEditor(ind, latestActiveMonth);
                            }}
                            className="print:hidden px-2 py-0.5 rounded-lg text-[10px] font-bold neu-btn text-[var(--neu-accent)] inline-flex items-center gap-1 cursor-pointer shrink-0"
                            title={`Input manual ${ind.name}`}
                          >
                            <PenLine size={10} /> Input Manual
                          </button>
                        ) : (
                          <span className="print:hidden neu-chip text-[9.5px]">Manual</span>
                        )
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-2 border-r border-[var(--neu-divider)] text-center font-mono text-[var(--neu-text-secondary)]">
                    {ind.unit}
                  </td>
                  <td className="px-3 py-2 border-r border-[var(--neu-divider)] text-[10.5px] text-[var(--neu-text-secondary)] leading-snug">
                    {ind.formula}
                  </td>
                  <td className="px-2 py-2 border-r border-[var(--neu-divider)] text-center font-mono font-extrabold text-rose-600 dark:text-rose-400">
                    {ind.weight}%
                  </td>
                  <td className="px-2 py-2 border-r border-[var(--neu-divider)] text-center font-mono font-bold text-[var(--neu-text)]">
                    {ind.target}%
                  </td>

                  {/* 5 Thresholds */}
                  {KPI_TIER_LIST.map((t) => {
                    const rule = ind.thresholds.find((r) => r.tier === t.tier);
                    return (
                      <td
                        key={t.tier}
                        className="px-1.5 py-2 border-r border-[var(--neu-divider)] text-center font-mono text-[10px] text-[var(--neu-text-secondary)] whitespace-nowrap"
                      >
                        {rule?.enabled ? rule.displayLabel : ''}
                      </td>
                    );
                  })}

                  {/* Monthly Ach% & Poin cells */}
                  {visibleMonths.map((m) => {
                    const e = entryMap.get(`${ind.code}:${m}`);
                    const cellEditable = canEditIndicator(ind.code);
                    return (
                      <React.Fragment key={`${ind.code}-${m}`}>
                        <td
                          onClick={cellEditable ? () => openCellEditor(ind, m) : undefined}
                          title={
                            cellEditable
                              ? `Klik untuk edit ${KPI_MONTHS[m - 1]} (${ind.name})`
                              : e?.tier ?? undefined
                          }
                          className={cn(
                            'px-1.5 py-2 border-r border-[var(--neu-divider)] text-right font-mono font-semibold whitespace-nowrap',
                            cellEditable && 'cursor-pointer hover:ring-1 hover:ring-[var(--neu-accent)] hover:bg-[var(--neu-accent-soft)]',
                            e ? tierCellClass(e.tier) : 'text-[var(--neu-text-muted)]'
                          )}
                        >
                          {e ? fmtPctId(e.achievementPct) : '—'}
                        </td>
                        <td
                          onClick={cellEditable ? () => openCellEditor(ind, m) : undefined}
                          title={e?.tier ? `${e.tier} (${e.tierScore})` : undefined}
                          className={cn(
                            'px-1.5 py-2 border-r border-[var(--neu-divider)] text-center font-mono font-extrabold',
                            cellEditable && 'cursor-pointer hover:ring-1 hover:ring-[var(--neu-accent)]',
                            e ? tierCellClass(e.tier) : 'text-[var(--neu-text-muted)]'
                          )}
                        >
                          {e ? fmtPtsId(e.points, 1) : '—'}
                        </td>
                      </React.Fragment>
                    );
                  })}

                  {/* Row Averages */}
                  <td className="px-2 py-2 border-r border-[var(--neu-divider)] text-right font-mono font-bold bg-amber-500/5 text-[var(--neu-text)]">
                    {agg?.avgAchPct !== null && agg?.avgAchPct !== undefined
                      ? fmtPctId(agg.avgAchPct)
                      : '—'}
                  </td>
                  <td className="px-2 py-2 text-center font-mono font-extrabold bg-amber-500/5 text-[var(--neu-text)]">
                    {agg?.avgPoints !== null && agg?.avgPoints !== undefined
                      ? fmtPtsId(agg.avgPoints, 1)
                      : '—'}
                  </td>
                </tr>
              );
            })}

            {/* Bottom Summary Row */}
            <tr className="bg-[var(--neu-inset-bg)] font-extrabold border-t-2 border-[var(--neu-divider)]">
              <td colSpan={4} className="px-3 py-2.5 border-r border-[var(--neu-divider)] text-right uppercase tracking-wider text-[10.5px] text-[var(--neu-text-secondary)]">
                Total Bobot & Nilai KPI
              </td>
              <td className="px-2 py-2.5 border-r border-[var(--neu-divider)] text-center font-mono text-[var(--neu-text)]">
                {totalWeight}%
              </td>
              <td colSpan={6} className="px-3 py-2.5 border-r border-[var(--neu-divider)] text-[10.5px] text-[var(--neu-text-muted)]">
                Jabatan: {assessment.jabatan}
              </td>
              {visibleMonths.map((m) => {
                const ms = computed.monthlySummary[m - 1];
                return (
                  <React.Fragment key={`tot-${m}`}>
                    <td className="px-1 py-2 border-r border-[var(--neu-divider)] text-center">
                      {ms?.grade ? (
                        <span
                          className={cn(
                            'inline-block px-1.5 py-0.5 rounded text-[10px] font-extrabold',
                            gradeBadgeClass(ms.grade)
                          )}
                        >
                          {ms.grade}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-1.5 py-2 border-r border-[var(--neu-divider)] text-center font-mono text-[var(--neu-text)]">
                      {ms?.totalPoints !== null && ms?.totalPoints !== undefined
                        ? fmtPtsId(ms.totalPoints, 0)
                        : '—'}
                    </td>
                  </React.Fragment>
                );
              })}
              <td className="px-2 py-2 border-r border-[var(--neu-divider)] text-center bg-amber-500/10">
                <span
                  className={cn(
                    'inline-block px-2 py-0.5 rounded-md text-xs font-extrabold',
                    gradeBadgeClass(computed.activeMonths > 0 ? computed.finalGrade : null)
                  )}
                >
                  {computed.activeMonths > 0 ? computed.finalGrade : '—'}
                </span>
              </td>
              <td className="px-2 py-2 text-center font-mono text-sm font-extrabold bg-amber-500/10 text-[var(--neu-text)]">
                {computed.activeMonths > 0 ? computed.avgScore : '—'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Bottom Footer: Grade Legend + Official Sign-Off */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 items-start">
        {/* Grade Scale */}
        <div className="lg:col-span-3 p-3.5 rounded-2xl neu-inset-sm">
          <div className="overflow-hidden rounded-xl border border-[var(--neu-divider)] bg-[var(--neu-surface)] text-[11px]">
            <div className="py-1 text-center font-extrabold text-[var(--neu-text)] border-b border-[var(--neu-divider)]">
              Point
            </div>
            {getOrderedGradeScaleRows(assessment.gradeScale).map((g) => {
              const isActive = computed.activeMonths > 0 && computed.finalGrade === g.grade;
              return (
                <div
                  key={g.grade}
                  className={cn(
                    'grid grid-cols-12 items-stretch border-b border-[var(--neu-divider)] last:border-b-0',
                    isActive && 'ring-2 ring-inset ring-[var(--neu-accent)] relative z-10'
                  )}
                >
                  <div
                    className={cn(
                      'col-span-4 px-2 py-1 font-mono text-[10.5px] text-center border-r border-[var(--neu-divider)] flex items-center justify-center',
                      isActive ? 'font-extrabold text-[var(--neu-text)]' : 'font-semibold text-[var(--neu-text-secondary)]'
                    )}
                  >
                    {g.conditionLabel}
                  </div>
                  <div
                    className={cn(
                      'col-span-8 px-2 py-1 text-center font-extrabold text-[11px] flex items-center justify-center',
                      gradeFillClass(g.grade)
                    )}
                  >
                    {g.grade}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sign-off Block (6-slot SPINDO layout) */}
        <div className="lg:col-span-9 p-3.5 rounded-2xl neu-inset-sm overflow-x-auto">
          <table className="w-full min-w-[660px] border-collapse rounded-xl overflow-hidden bg-[var(--neu-surface)] text-center text-[11px]">
            <thead>
              <tr className="border-b border-[var(--neu-divider)] font-bold text-[10.5px] text-[var(--neu-text)]">
                <th className="w-1/6 px-2 py-1.5 border-r border-[var(--neu-divider)]">
                  {formatSignOffLabel(normalizedSignOff.dibuat.label)}
                </th>
                <th colSpan={2} className="w-2/6 px-2 py-1.5 border-r border-[var(--neu-divider)]">
                  {formatSignOffLabel(normalizedSignOff.diperiksa.label)}
                </th>
                <th className="w-1/6 px-2 py-1.5 border-r border-[var(--neu-divider)]">
                  {formatSignOffLabel(normalizedSignOff.disetujui.label)}
                </th>
                <th className="w-1/6 px-2 py-1.5 border-r border-[var(--neu-divider)]">
                  {formatSignOffLabel(normalizedSignOff.diketahui.label)}
                </th>
                <th className="w-1/6 px-2 py-1.5">
                  {formatSignOffLabel(normalizedSignOff.diterima.label)}
                </th>
              </tr>
            </thead>
            <tbody>
              {/* Blank signature compartments */}
              <tr className="border-b border-[var(--neu-divider)]">
                {(
                  ['dibuat', 'diperiksa', 'diperiksa2', 'disetujui', 'diketahui', 'diterima'] as const
                ).map((key, idx) => (
                  <td
                    key={`sig-${key}`}
                    className={cn(
                      'h-16 align-bottom',
                      idx < 5 && 'border-r border-[var(--neu-divider)]'
                    )}
                  />
                ))}
              </tr>
              {/* Names row */}
              <tr className="border-b border-[var(--neu-divider)]">
                {(
                  ['dibuat', 'diperiksa', 'diperiksa2', 'disetujui', 'diketahui', 'diterima'] as const
                ).map((key, idx) => (
                  <td
                    key={`name-${key}`}
                    className={cn(
                      'px-2 py-1.5 text-[10.5px] font-extrabold text-[var(--neu-text)]',
                      idx < 5 && 'border-r border-[var(--neu-divider)]'
                    )}
                  >
                    {normalizedSignOff[key].name || '—'}
                  </td>
                ))}
              </tr>
              {/* Titles row */}
              <tr>
                {(
                  ['dibuat', 'diperiksa', 'diperiksa2', 'disetujui', 'diketahui', 'diterima'] as const
                ).map((key, idx) => (
                  <td
                    key={`title-${key}`}
                    className={cn(
                      'px-2 py-1.5 text-[9.5px] font-bold text-[var(--neu-text-secondary)] leading-tight',
                      idx < 5 && 'border-r border-[var(--neu-divider)]'
                    )}
                  >
                    {normalizedSignOff[key].title}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Cell Editor Modal (Multi-Month Draft Batch Save) */}
      {editingCell && activeDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px] print:hidden">
          <div className="absolute inset-0" onClick={() => setEditingCell(null)} />
          <div className="relative w-full max-w-md neu-float p-5 space-y-4 z-10">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="neu-chip font-mono">{assessment.periode}</span>
                  {dirtyMonths.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]">
                      {dirtyMonths.length} bulan belum disimpan
                    </span>
                  )}
                </div>
                <h4 className="text-sm font-extrabold text-[var(--neu-text)] mt-2">
                  {editingCell.indicator.name}
                </h4>
                <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Bobot: {editingCell.indicator.weight}% · Target: {editingCell.indicator.target}%
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="p-1.5 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer shrink-0"
              >
                <X size={15} />
              </button>
            </div>

            {/* Quick Month Switcher (Jan–Des) — edits stay in draft until Simpan */}
            <div className="grid grid-cols-6 gap-1.5">
              {KPI_MONTHS_SHORT.map((shortLabel, idx) => {
                const m = idx + 1;
                const isSelected = editingCell.month === m;
                const isDirty = dirtyMonths.includes(m);
                const hasVal = hasMonthDraftValue(editingCell.drafts[m]);
                return (
                  <button
                    key={shortLabel}
                    type="button"
                    onClick={() => switchEditorMonth(m)}
                    title={`${KPI_MONTHS[idx]}${isDirty ? ' (diubah)' : hasVal ? ' (terisi)' : ''}`}
                    className={cn(
                      'relative h-8 rounded-lg text-[11px] font-bold cursor-pointer transition-all',
                      isSelected
                        ? 'neu-btn-primary'
                        : isDirty
                          ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] border border-[var(--neu-accent-border)]'
                          : hasVal
                            ? 'bg-[var(--neu-surface)] text-[var(--neu-text)] border border-[var(--neu-border)]'
                            : 'neu-inset-sm text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                    )}
                  >
                    {shortLabel}
                    {(isDirty || hasVal) && !isSelected && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute top-1 right-1 w-1.5 h-1.5 rounded-full',
                          isDirty ? 'bg-[var(--neu-accent)]' : 'bg-[var(--neu-green-bar)]'
                        )}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Input Mode Switcher */}
            <div className="neu-inset-sm p-1 rounded-xl flex text-xs font-bold">
              <button
                type="button"
                onClick={() => updateActiveDraft({ inputMode: 'direct' })}
                className={cn(
                  'flex-1 py-1.5 rounded-lg cursor-pointer',
                  activeDraft.inputMode === 'direct'
                    ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                    : 'text-[var(--neu-text-muted)]'
                )}
              >
                Nilai Ach% Langsung
              </button>
              <button
                type="button"
                onClick={() => updateActiveDraft({ inputMode: 'raw' })}
                className={cn(
                  'flex-1 py-1.5 rounded-lg cursor-pointer',
                  activeDraft.inputMode === 'raw'
                    ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                    : 'text-[var(--neu-text-muted)]'
                )}
              >
                Hitung dari Data Mentah
              </button>
            </div>

            {activeDraft.inputMode === 'direct' ? (
              <div>
                <label className="block text-[11px] font-bold text-[var(--neu-text-secondary)] mb-1">
                  Achievement (%) — {KPI_MONTHS[editingCell.month - 1]}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={activeDraft.achievementPct}
                  onChange={(e) => updateActiveDraft({ achievementPct: e.target.value })}
                  placeholder="Contoh: 99.5"
                  className="neu-input w-full h-10 px-3 rounded-xl text-sm font-mono font-bold"
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10.5px] font-bold text-[var(--neu-text-secondary)] mb-1">
                    {editingCell.indicator.numeratorLabel}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeDraft.numerator}
                    onChange={(e) => updateActiveDraft({ numerator: e.target.value })}
                    className="neu-input w-full h-10 px-3 rounded-xl text-sm font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[var(--neu-text-secondary)] mb-1">
                    {editingCell.indicator.denominatorLabel}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeDraft.denominator}
                    onChange={(e) => updateActiveDraft({ denominator: e.target.value })}
                    className="neu-input w-full h-10 px-3 rounded-xl text-sm font-mono font-bold"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-[var(--neu-text-secondary)] mb-1">
                Catatan (Opsional)
              </label>
              <input
                type="text"
                value={activeDraft.notes}
                onChange={(e) => updateActiveDraft({ notes: e.target.value })}
                placeholder="Keterangan kendala atau detail..."
                className="neu-input w-full h-9 px-3 rounded-xl text-xs"
              />
            </div>

            {/* Live Calculation Preview */}
            <div className="p-3.5 rounded-2xl neu-inset-sm flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">
                  Preview {KPI_MONTHS[editingCell.month - 1]}
                </div>
                <div className="text-xs font-mono font-bold text-[var(--neu-text)] mt-0.5">
                  Ach:{' '}
                  {liveCellEvaluation?.achievementPct !== null &&
                  liveCellEvaluation?.achievementPct !== undefined
                    ? fmtPctId(liveCellEvaluation.achievementPct)
                    : activeDraft.inputMode === 'raw' && activeDraft.numerator
                      ? fmtPctId(
                          computeAchievementPct(
                            Number(activeDraft.numerator),
                            activeDraft.denominator ? Number(activeDraft.denominator) : null,
                            null
                          )
                        )
                      : '—'}
                </div>
              </div>
              {liveCellEvaluation?.tier ? (
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-[11px] font-extrabold',
                      tierBadgeClass(liveCellEvaluation.tier)
                    )}
                  >
                    {liveCellEvaluation.tier} ({liveCellEvaluation.tierScore})
                  </span>
                  <span className="text-base font-extrabold font-mono text-[var(--neu-text)]">
                    {fmtPtsId(liveCellEvaluation.points, 1)} pt
                  </span>
                </div>
              ) : (
                <span className="text-xs text-[var(--neu-text-muted)]">Kosong (hapus nilai)</span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={savingCell}
                onClick={() =>
                  updateActiveDraft({
                    numerator: '',
                    denominator: '',
                    achievementPct: '',
                    notes: '',
                  })
                }
                title={`Kosongkan draft bulan ${KPI_MONTHS[editingCell.month - 1]}`}
                className="h-9 px-3 rounded-xl text-xs font-bold neu-btn text-[var(--neu-red)] cursor-pointer"
              >
                Kosongkan
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCell(null)}
                  className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={savingCell}
                  onClick={() => void handleSaveCell()}
                  className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
                >
                  {savingCell ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  {dirtyMonths.length > 1 ? `Simpan (${dirtyMonths.length} Bulan)` : 'Simpan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Metadata & Sign-Off Modal */}
      {editingMeta && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px] print:hidden">
          <div className="absolute inset-0" onClick={() => setEditingMeta(false)} />
          <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto neu-float p-5 space-y-4 z-10">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-[var(--neu-text)]">
                Edit Identitas Form & Penandatangan
              </h4>
              <button
                type="button"
                onClick={() => setEditingMeta(false)}
                className="p-1.5 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">Nama Karyawan</label>
                <input
                  value={metaDraft.employeeName}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, employeeName: e.target.value }))}
                  className="neu-input w-full h-9 px-3 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">No. Absen</label>
                <input
                  value={metaDraft.absentNo}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, absentNo: e.target.value }))}
                  className="neu-input w-full h-9 px-3 rounded-xl font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">Jabatan</label>
                <input
                  value={metaDraft.jabatan}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, jabatan: e.target.value }))}
                  className="neu-input w-full h-9 px-3 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">Department</label>
                <input
                  value={metaDraft.department}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, department: e.target.value }))}
                  className="neu-input w-full h-9 px-3 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">Divisi</label>
                <input
                  value={metaDraft.division}
                  onChange={(e) => setMetaDraft((p) => ({ ...p, division: e.target.value }))}
                  className="neu-input w-full h-9 px-3 rounded-xl font-bold"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">Periode</label>
                  <input
                    type="number"
                    value={metaDraft.periode}
                    onChange={(e) =>
                      setMetaDraft((p) => ({ ...p, periode: parseInt(e.target.value, 10) || p.periode }))
                    }
                    className="neu-input w-full h-9 px-2.5 rounded-xl font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">No Form</label>
                  <input
                    value={metaDraft.formNo}
                    onChange={(e) => setMetaDraft((p) => ({ ...p, formNo: e.target.value }))}
                    className="neu-input w-full h-9 px-2.5 rounded-xl font-mono text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] mb-1">Revisi</label>
                  <input
                    value={metaDraft.revision}
                    onChange={(e) => setMetaDraft((p) => ({ ...p, revision: e.target.value }))}
                    className="neu-input w-full h-9 px-2.5 rounded-xl font-mono text-[11px]"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-[var(--neu-divider)]">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--neu-text-muted)]">
                Blok Pengesahan
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    { key: 'dibuat', caption: 'Dibuat Oleh' },
                    { key: 'diperiksa', caption: 'Diperiksa Oleh (1)' },
                    { key: 'diperiksa2', caption: 'Diperiksa Oleh (2)' },
                    { key: 'disetujui', caption: 'Disetujui Oleh' },
                    { key: 'diketahui', caption: 'Diketahui Oleh' },
                    { key: 'diterima', caption: 'Diterima Oleh' },
                  ] as const
                ).map(({ key, caption }) => (
                  <div key={key} className="p-2.5 rounded-xl neu-inset-sm space-y-1.5">
                    <div className="text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">
                      {caption}
                    </div>
                    <input
                      placeholder="Nama Pejabat"
                      value={metaDraft.signOff[key].name}
                      onChange={(e) =>
                        setMetaDraft((p) => ({
                          ...p,
                          signOff: {
                            ...p.signOff,
                            [key]: { ...p.signOff[key], name: e.target.value },
                          },
                        }))
                      }
                      className="neu-input w-full h-8 px-2.5 rounded-lg text-xs font-bold"
                    />
                    <input
                      placeholder="Jabatan"
                      value={metaDraft.signOff[key].title}
                      onChange={(e) =>
                        setMetaDraft((p) => ({
                          ...p,
                          signOff: {
                            ...p.signOff,
                            [key]: { ...p.signOff[key], title: e.target.value },
                          },
                        }))
                      }
                      className="neu-input w-full h-8 px-2.5 rounded-lg text-[11px]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMeta(false)}
                className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingMeta}
                onClick={handleSaveMeta}
                className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
              >
                {savingMeta && <Loader2 size={13} className="animate-spin" />}
                Simpan Perubahan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px] print:hidden">
          <div className="absolute inset-0" onClick={() => setConfirmDelete(false)} />
          <div className="relative w-full max-w-sm neu-float p-5 space-y-4 z-10">
            <h4 className="text-sm font-extrabold text-[var(--neu-text)]">
              Hapus Data KPI?
            </h4>
            <p className="text-xs text-[var(--neu-text-secondary)]">
              Data KPI untuk <strong>{assessment.employeeName}</strong> periode{' '}
              <strong>{assessment.periode}</strong> akan dihapus permanen.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="h-9 px-4 rounded-xl text-xs font-bold bg-rose-600 text-white hover:bg-rose-700 flex items-center gap-1.5 cursor-pointer"
              >
                {deleting && <Loader2 size={13} className="animate-spin" />}
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
