'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CopyPlus,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  KPI_TIER_LIST,
  slugifyIndicatorCode,
  type KpiIndicatorRule,
  type KpiThresholdRule,
} from '@/lib/kpi';
import { cn } from '@/lib/utils';
import { KpiKanbanBoard } from './KpiKanbanBoard';
import { tierCellClass, type KpiAssessmentDTO, type KpiTemplateDTO } from './kpi-ui-helpers';

interface KpiTemplateManagerProps {
  templates: KpiTemplateDTO[];
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  onRefresh: () => void;
}

export const KpiTemplateManager: React.FC<KpiTemplateManagerProps> = ({
  templates,
  assessments,
  canManage,
  onRefresh,
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    templates.find((t) => t.isDefault)?.id ?? templates[0]?.id ?? ''
  );
  const current = templates.find((t) => t.id === selectedId) ?? templates[0];

  const [name, setName] = useState('');
  const [formNo, setFormNo] = useState('');
  const [division, setDivision] = useState('');
  const [department, setDepartment] = useState('');
  const [jabatan, setJabatan] = useState('');
  const [indicators, setIndicators] = useState<KpiIndicatorRule[]>([]);

  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [recalculatingId, setRecalculatingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    if (current) {
      setSelectedId(current.id);
      setName(current.name);
      setFormNo(current.formNo);
      setDivision(current.division);
      setDepartment(current.department);
      setJabatan(current.jabatan);
      setIndicators(JSON.parse(JSON.stringify(current.indicators)) as KpiIndicatorRule[]);
      setEditingCode(null);
      setHasChanges(false);
    }
  }, [current?.id, current?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalWeight = indicators.reduce((s, i) => s + (Number(i.weight) || 0), 0);
  const categoryOptions = useMemo(
    () => Array.from(new Set(indicators.map((i) => i.category.trim()).filter(Boolean))),
    [indicators]
  );
  const editingIndex = editingCode ? indicators.findIndex((i) => i.code === editingCode) : -1;
  const editingIndicator = editingIndex >= 0 ? indicators[editingIndex] : null;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const updateIndicatorField = <K extends keyof KpiIndicatorRule>(
    idx: number,
    key: K,
    value: KpiIndicatorRule[K]
  ) => {
    setIndicators((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [key]: value } : item))
    );
    setHasChanges(true);
  };

  const updateThreshold = (
    indIdx: number,
    tier: KpiThresholdRule['tier'],
    patch: Partial<KpiThresholdRule>
  ) => {
    setIndicators((prev) =>
      prev.map((item, i) => {
        if (i !== indIdx) return item;
        return {
          ...item,
          thresholds: item.thresholds.map((t) =>
            t.tier === tier ? { ...t, ...patch } : t
          ),
        };
      })
    );
    setHasChanges(true);
  };

  const handleAddIndicator = (targetCategory?: string, targetNo?: string) => {
    const idx = indicators.length;
    const usedCodes = new Set(indicators.map((i) => i.code));
    let nextCode = slugifyIndicatorCode(`indikator_${idx + 1}`, idx);
    let suffix = 1;
    while (usedCodes.has(nextCode)) {
      nextCode = slugifyIndicatorCode(`indikator_${idx + 1}_${suffix}`, idx + suffix);
      suffix += 1;
    }

    const category =
      targetCategory?.trim() || indicators[indicators.length - 1]?.category || 'Operasional';
    const no =
      targetNo ||
      String(
        new Set(indicators.map((i) => i.category.trim()).filter(Boolean)).size +
          (categoryOptions.includes(category) ? 0 : 1)
      );

    const newItem: KpiIndicatorRule = {
      code: nextCode,
      no,
      category,
      name: `Indikator Baru ${idx + 1}`,
      unit: '%',
      formula: '(Aktual / Target) × 100%',
      numeratorLabel: 'Aktual',
      denominatorLabel: 'Target',
      weight: 0,
      target: 100,
      direction: 'higher_better',
      thresholds: [
        { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 90%', max: 90, maxInclusive: false },
        { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 95%', min: 90, minInclusive: true, max: 95, maxInclusive: true },
        { tier: 'Optimal', score: 80, enabled: true, displayLabel: '≤ 99%', min: 95, minInclusive: false, max: 99, maxInclusive: true },
        { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 99, minInclusive: false },
        { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
      ],
    };

    setIndicators((prev) => [...prev, newItem]);
    setHasChanges(true);
    setEditingCode(nextCode);
  };

  const handleDeleteIndicator = (code: string) => {
    if (indicators.length <= 1) return;
    setIndicators((prev) => prev.filter((item) => item.code !== code));
    if (editingCode === code) setEditingCode(null);
    setHasChanges(true);
  };

  const handleSaveTemplate = async () => {
    if (!current || !canManage) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/kpi/templates/${current.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          formNo,
          division,
          department,
          jabatan,
          indicators,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan template');
      setHasChanges(false);
      showToast('Template & aturan skor KPI berhasil disimpan.');
      onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan template');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicateTemplate = async () => {
    if (!current || !canManage) return;
    setCreating(true);
    try {
      const res = await fetch('/api/kpi/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${current.name} (Copy)`,
          formNo: current.formNo,
          division,
          department,
          jabatan: `${jabatan} Baru`,
          indicators,
          gradeScale: current.gradeScale,
          signOff: current.signOff,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menduplikasi template');
      setSelectedId(data.id);
      showToast('Template baru berhasil dibuat dari salinan.');
      onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menduplikasi template');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteTemplate = async () => {
    if (!current || current.isDefault || !canManage) return;
    if (!confirm(`Hapus template "${current.name}"?`)) return;
    try {
      const res = await fetch(`/api/kpi/templates/${current.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus template');
      showToast('Template dihapus.');
      onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus');
    }
  };

  const handleRecalculateAssessment = async (assessmentId: string) => {
    if (!current || !canManage) return;
    setRecalculatingId(assessmentId);
    try {
      const res = await fetch(`/api/kpi/${assessmentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recalculateWithTemplateId: current.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghitung ulang');
      showToast('Skor karyawan berhasil dihitung ulang dengan aturan template ini.');
      onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal hitung ulang');
    } finally {
      setRecalculatingId(null);
    }
  };

  if (!current) return null;

  return (
    <div className="space-y-5">
      {toast && (
        <div className="p-3 rounded-xl bg-[var(--neu-green-soft)] text-[var(--neu-green)] text-xs font-bold flex items-center gap-2">
          <Check size={14} /> {toast}
        </div>
      )}

      {/* Template Picker & Actions */}
      <div className="neu-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <select
              value={current.id}
              onChange={(e) => setSelectedId(e.target.value)}
              className="neu-input h-9 px-3 rounded-xl text-xs font-extrabold"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} {t.isDefault ? '(Default)' : ''}
                </option>
              ))}
            </select>
            <span
              className={cn(
                'px-2.5 py-1 rounded-full text-[11px] font-extrabold font-mono',
                Math.abs(totalWeight - 100) < 0.01
                  ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                  : 'bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]'
              )}
            >
              Total Bobot: {totalWeight}%
            </span>
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDuplicateTemplate}
                disabled={creating}
                className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
              >
                {creating ? <Loader2 size={13} className="animate-spin" /> : <CopyPlus size={13} />}
                Duplikat Template
              </button>
              {!current.isDefault && (
                <button
                  type="button"
                  onClick={handleDeleteTemplate}
                  className="h-9 px-3 rounded-xl text-xs font-bold neu-btn text-[var(--neu-red)] flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={13} /> Hapus
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveTemplate}
                disabled={saving}
                className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
              >
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                Simpan Aturan
                {hasChanges && (
                  <span className="ml-0.5 w-2 h-2 rounded-full bg-amber-300" title="Ada perubahan belum disimpan" />
                )}
              </button>
            </div>
          )}
        </div>

        {/* Metadata fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="lg:col-span-2">
            <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
              Nama Template
            </label>
            <input
              disabled={!canManage}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setHasChanges(true);
              }}
              className="neu-input w-full h-9 px-3 rounded-xl font-bold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
              No. Form
            </label>
            <input
              disabled={!canManage}
              value={formNo}
              onChange={(e) => {
                setFormNo(e.target.value);
                setHasChanges(true);
              }}
              className="neu-input w-full h-9 px-3 rounded-xl font-mono font-bold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
              Department
            </label>
            <input
              disabled={!canManage}
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setHasChanges(true);
              }}
              className="neu-input w-full h-9 px-3 rounded-xl font-bold"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
              Jabatan Target
            </label>
            <input
              disabled={!canManage}
              value={jabatan}
              onChange={(e) => {
                setJabatan(e.target.value);
                setHasChanges(true);
              }}
              className="neu-input w-full h-9 px-3 rounded-xl font-bold"
            />
          </div>
        </div>

        {/* Kanban Indicator Board */}
        <div className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--neu-text-secondary)]">
                Kanban Indikator & Rentang Skor Otomatis
              </h4>
              <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                {canManage
                  ? 'Seret kartu indikator atau kolom kategori untuk mengatur posisi & urutan, lalu klik kartu untuk edit rentang skor.'
                  : 'Klik kartu indikator untuk melihat detail formula & rentang skor.'}
              </p>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => handleAddIndicator()}
                className="h-8 px-3 rounded-xl text-[11px] font-bold neu-btn text-[var(--neu-accent)] flex items-center gap-1 cursor-pointer"
              >
                <Plus size={13} /> Tambah Indikator
              </button>
            )}
          </div>

          <KpiKanbanBoard
            key={current.id}
            indicators={indicators}
            canManage={canManage}
            onChangeIndicators={(next) => {
              setIndicators(next);
              setHasChanges(true);
            }}
            onEditIndicator={(code) => setEditingCode(code)}
            onAddIndicatorToCategory={(cat, no) => handleAddIndicator(cat, no)}
            onDeleteIndicator={handleDeleteIndicator}
          />
        </div>
      </div>

      {/* Indicator Detail & Tier Thresholds Editor Modal */}
      {editingIndicator && editingIndex >= 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
          <div className="absolute inset-0" onClick={() => setEditingCode(null)} />
          <div className="relative w-full max-w-3xl max-h-[90vh] overflow-y-auto neu-float p-5 space-y-4 z-10">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  {canManage ? 'Edit Indikator & Rentang Skor' : 'Detail Indikator KPI'}
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  No. {editingIndicator.no} · {editingIndicator.category}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCode(null)}
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
                title="Tutup"
              >
                <X size={14} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-bold text-[var(--neu-text-muted)] mb-1">No</label>
                <input
                  disabled={!canManage}
                  value={editingIndicator.no}
                  onChange={(e) => updateIndicatorField(editingIndex, 'no', e.target.value)}
                  className="neu-input w-full h-9 px-2.5 rounded-xl font-mono text-center font-bold"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[10px] font-bold text-[var(--neu-text-muted)] mb-1">Kategori</label>
                <input
                  disabled={!canManage}
                  list="kpi-kanban-categories"
                  value={editingIndicator.category}
                  onChange={(e) => updateIndicatorField(editingIndex, 'category', e.target.value)}
                  className="neu-input w-full h-9 px-3 rounded-xl font-semibold"
                />
                <datalist id="kpi-kanban-categories">
                  {categoryOptions.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>
              <div className="sm:col-span-6">
                <label className="block text-[10px] font-bold text-[var(--neu-text-muted)] mb-1">Nama Indikator</label>
                <input
                  disabled={!canManage}
                  value={editingIndicator.name}
                  onChange={(e) => updateIndicatorField(editingIndex, 'name', e.target.value)}
                  className="neu-input w-full h-9 px-3 rounded-xl font-extrabold"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[10px] font-bold text-[var(--neu-text-muted)] mb-1">Bobot (%)</label>
                <input
                  disabled={!canManage}
                  type="number"
                  value={editingIndicator.weight}
                  onChange={(e) =>
                    updateIndicatorField(editingIndex, 'weight', Number(e.target.value) || 0)
                  }
                  className="neu-input w-full h-9 px-3 rounded-xl font-mono font-bold"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[10px] font-bold text-[var(--neu-text-muted)] mb-1">Target (%)</label>
                <input
                  disabled={!canManage}
                  type="number"
                  value={editingIndicator.target}
                  onChange={(e) =>
                    updateIndicatorField(editingIndex, 'target', Number(e.target.value) || 0)
                  }
                  className="neu-input w-full h-9 px-3 rounded-xl font-mono font-bold"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[10px] font-bold text-[var(--neu-text-muted)] mb-1">Satuan</label>
                <input
                  disabled={!canManage}
                  value={editingIndicator.unit}
                  onChange={(e) => updateIndicatorField(editingIndex, 'unit', e.target.value)}
                  className="neu-input w-full h-9 px-3 rounded-xl font-mono font-bold"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block text-[10px] font-bold text-[var(--neu-text-muted)] mb-1">Formula</label>
              <input
                disabled={!canManage}
                value={editingIndicator.formula}
                onChange={(e) => updateIndicatorField(editingIndex, 'formula', e.target.value)}
                className="neu-input w-full h-9 px-3 rounded-xl text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                Rentang Skor Otomatis (5 Tier)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {KPI_TIER_LIST.map((t) => {
                  const rule = editingIndicator.thresholds.find((r) => r.tier === t.tier) ?? {
                    tier: t.tier,
                    score: t.score,
                    enabled: false,
                    displayLabel: '',
                  };
                  return (
                    <div
                      key={t.tier}
                      className="p-2.5 rounded-xl bg-[var(--neu-surface)] border border-[var(--neu-border-subtle)] space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={cn(
                            'text-[10px] font-extrabold px-1.5 py-0.5 rounded',
                            tierCellClass(t.tier)
                          )}
                        >
                          {t.tier} ({t.score})
                        </span>
                        <input
                          type="checkbox"
                          disabled={!canManage}
                          checked={rule.enabled}
                          onChange={(e) =>
                            updateThreshold(editingIndex, t.tier, { enabled: e.target.checked })
                          }
                          className="cursor-pointer"
                        />
                      </div>
                      {rule.enabled && (
                        <div className="space-y-1 text-[10px]">
                          <input
                            disabled={!canManage}
                            value={rule.displayLabel}
                            placeholder="Label (mis. ≤ 98%)"
                            onChange={(e) =>
                              updateThreshold(editingIndex, t.tier, {
                                displayLabel: e.target.value,
                              })
                            }
                            className="neu-input w-full h-7 px-1.5 rounded font-mono text-[10.5px]"
                          />
                          <div className="grid grid-cols-2 gap-1">
                            <input
                              disabled={!canManage}
                              type="number"
                              placeholder="Min"
                              value={rule.min ?? ''}
                              onChange={(e) =>
                                updateThreshold(editingIndex, t.tier, {
                                  min: e.target.value === '' ? null : Number(e.target.value),
                                  exact: null,
                                })
                              }
                              className="neu-input w-full h-7 px-1.5 rounded font-mono text-[10.5px]"
                            />
                            <input
                              disabled={!canManage}
                              type="number"
                              placeholder="Max"
                              value={rule.max ?? ''}
                              onChange={(e) =>
                                updateThreshold(editingIndex, t.tier, {
                                  max: e.target.value === '' ? null : Number(e.target.value),
                                  exact: null,
                                })
                              }
                              className="neu-input w-full h-7 px-1.5 rounded font-mono text-[10.5px]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--neu-divider)]">
              {canManage && indicators.length > 1 ? (
                <button
                  type="button"
                  onClick={() => handleDeleteIndicator(editingIndicator.code)}
                  className="h-9 px-3 rounded-xl text-xs font-bold neu-btn text-[var(--neu-red)] flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={13} /> Hapus Indikator
                </button>
              ) : (
                <div />
              )}
              <button
                type="button"
                onClick={() => setEditingCode(null)}
                className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Apply template to existing assessments */}
      {canManage && assessments.length > 0 && (
        <div className="neu-card p-5 space-y-3">
          <div>
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--neu-text-secondary)]">
              Terapkan Template Ini & Hitung Ulang Penilaian Existing
            </h4>
            <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
              Setelah menyimpan perubahan bobot/threshold pada template di atas, klik Hitung Ulang pada karyawan terkait.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {assessments.map((a) => (
              <button
                key={a.id}
                type="button"
                disabled={recalculatingId === a.id}
                onClick={() => handleRecalculateAssessment(a.id)}
                className="h-8 px-3 rounded-xl text-[11px] font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
              >
                {recalculatingId === a.id ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <RefreshCw size={12} />
                )}
                {a.employeeName} ({a.periode})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
