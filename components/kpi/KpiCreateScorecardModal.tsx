'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Award, CheckCircle2, Loader2, Search, UserPlus, Users, X } from 'lucide-react';
import { GUDANG_LIST } from '@/lib/gudang';
import {
  resolveAreaSupervisor,
  type AreaSupervisorMap,
} from '@/lib/kpi-area-supervisors';
import { compareEmployeeAreas } from '@/lib/warehouse-areas';
import { cn } from '@/lib/utils';
import { parseApiJson, type KpiEmployeeDTO, type KpiTemplateDTO } from './kpi-ui-helpers';

interface ExistingAssessmentLite {
  employeeName: string;
  absentNo: string;
  periode: number;
}

interface KpiCreateScorecardModalProps {
  open: boolean;
  onClose: () => void;
  templates: KpiTemplateDTO[];
  allowedGudangs?: number[] | null;
  existingAssessments?: ExistingAssessmentLite[];
  onCreated: (newId?: string) => void;
}

export const KpiCreateScorecardModal: React.FC<KpiCreateScorecardModalProps> = ({
  open,
  onClose,
  templates,
  allowedGudangs = null,
  existingAssessments = [],
  onCreated,
}) => {
  const defaultTpl = templates.find((t) => t.isDefault) ?? templates[0];
  const isScoped = Array.isArray(allowedGudangs);
  const isMergerScope = isScoped && allowedGudangs.length > 1;
  const scopedGudangList = useMemo(
    () =>
      isScoped
        ? GUDANG_LIST.filter((g) => allowedGudangs.includes(g.gudangId))
        : GUDANG_LIST,
    [isScoped, allowedGudangs]
  );

  const [createMode, setCreateMode] = useState<'single' | 'bulk'>('single');
  const [employeeName, setEmployeeName] = useState('');
  const [absentNo, setAbsentNo] = useState('');
  const [periode, setPeriode] = useState<number>(new Date().getFullYear());
  const [jabatan, setJabatan] = useState(defaultTpl?.jabatan ?? 'Sub Sect. Head');
  const [division, setDivision] = useState(defaultTpl?.division ?? 'SKF - Operation');
  const [department, setDepartment] = useState(defaultTpl?.department ?? 'Warehouse');
  const [templateId, setTemplateId] = useState(defaultTpl?.id ?? '');
  const [gudangId, setGudangId] = useState<number>(
    isScoped && allowedGudangs.length === 1 ? allowedGudangs[0] : 0
  );
  const [autoPullModules, setAutoPullModules] = useState(true);

  // Bulk creation state
  const [bulkAreaFilter, setBulkAreaFilter] = useState<string>('all');
  const [bulkJabatanFilter, setBulkJabatanFilter] = useState<string>('all');
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [bulkTemplateMode, setBulkTemplateMode] = useState<string>(defaultTpl?.id ?? '');
  const [bulkGudangOverride, setBulkGudangOverride] = useState<number>(-1); // -1 = auto per employee area
  const [bulkSkipExisting, setBulkSkipExisting] = useState(true);
  const [bulkResultMsg, setBulkResultMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !isScoped) return;
    if (allowedGudangs.length === 1 && gudangId !== allowedGudangs[0]) {
      setGudangId(allowedGudangs[0]);
    } else if (allowedGudangs.length > 1 && gudangId !== 0 && !allowedGudangs.includes(gudangId)) {
      setGudangId(0);
    }
  }, [open, isScoped, allowedGudangs, gudangId]);

  const [masterEmployees, setMasterEmployees] = useState<KpiEmployeeDTO[]>([]);
  const [areaSupervisors, setAreaSupervisors] = useState<AreaSupervisorMap>({});
  const [selectedArea, setSelectedArea] = useState<string>('');
  const [masterGudangFilter, setMasterGudangFilter] = useState<string>('all');
  const [selectedMasterId, setSelectedMasterId] = useState<string>('');
  const [loadingMaster, setLoadingMaster] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingMaster(true);
    Promise.all([
      fetch('/api/kpi/employees?activeOnly=true', { cache: 'no-store' })
        .then((res) => parseApiJson<{ employees?: KpiEmployeeDTO[] }>(res))
        .then((data) => {
          if (active) setMasterEmployees(data.employees ?? []);
        })
        .catch(() => {
          /* ignore optional master list fetch error */
        }),
      fetch('/api/kpi/area-supervisors', { cache: 'no-store' })
        .then((res) => parseApiJson<{ supervisors?: AreaSupervisorMap }>(res))
        .then((data) => {
          if (active && data.supervisors) setAreaSupervisors(data.supervisors);
        })
        .catch(() => {
          /* ignore optional supervisor mapping error */
        }),
    ]).finally(() => {
      if (active) setLoadingMaster(false);
    });
    return () => {
      active = false;
    };
  }, [open]);

  const masterGudangOptions = useMemo(() => {
    const keys = new Set<string>();
    for (const e of masterEmployees) {
      keys.add(e.area || '');
    }
    return Array.from(keys).sort(compareEmployeeAreas);
  }, [masterEmployees]);

  const filteredMasterEmployees = useMemo(() => {
    if (masterGudangFilter === 'all') return masterEmployees;
    return masterEmployees.filter((e) => (e.area || '') === masterGudangFilter);
  }, [masterEmployees, masterGudangFilter]);

  const bulkJabatanOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of masterEmployees) {
      if (e.jabatan?.trim()) set.add(e.jabatan.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [masterEmployees]);

  const existingInPeriode = useMemo(() => {
    const names = new Set<string>();
    const absents = new Set<string>();
    for (const a of existingAssessments) {
      if (a.periode !== periode) continue;
      if (a.employeeName?.trim()) names.add(a.employeeName.trim().toLowerCase());
      if (a.absentNo?.trim()) absents.add(a.absentNo.trim().toLowerCase());
    }
    return { names, absents };
  }, [existingAssessments, periode]);

  const isEmployeeExisting = (emp: KpiEmployeeDTO) =>
    existingInPeriode.names.has(emp.name.trim().toLowerCase()) ||
    Boolean(emp.absentNo?.trim() && existingInPeriode.absents.has(emp.absentNo.trim().toLowerCase()));

  const filteredBulkEmployees = useMemo(() => {
    const q = bulkSearch.trim().toLowerCase();
    return masterEmployees.filter((e) => {
      if (bulkAreaFilter !== 'all' && (e.area || '') !== bulkAreaFilter) return false;
      if (bulkJabatanFilter !== 'all' && (e.jabatan || '').trim() !== bulkJabatanFilter) return false;
      if (q) {
        const hay = `${e.name} ${e.absentNo} ${e.jabatan} ${e.area}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [masterEmployees, bulkAreaFilter, bulkJabatanFilter, bulkSearch]);

  const bulkSelectedSet = useMemo(() => new Set(bulkSelectedIds), [bulkSelectedIds]);

  const toggleBulkEmployee = (empId: string) => {
    setBulkSelectedIds((prev) =>
      prev.includes(empId) ? prev.filter((id) => id !== empId) : [...prev, empId]
    );
  };

  const resolveEmployeeGudangId = (emp: KpiEmployeeDTO): number => {
    if (bulkGudangOverride >= 0) return bulkGudangOverride;
    if (isMergerScope) return 0;
    return (
      emp.gudangIds.find((id) => !isScoped || allowedGudangs.includes(id)) ??
      (isScoped && allowedGudangs.length === 1 ? allowedGudangs[0] : 0)
    );
  };

  const handleSelectMasterEmployee = (empId: string) => {
    setSelectedMasterId(empId);
    const emp = masterEmployees.find((e) => e.id === empId);
    if (!emp) {
      setSelectedArea('');
      return;
    }
    setEmployeeName(emp.name);
    setAbsentNo(emp.absentNo);
    setJabatan(emp.jabatan);
    setDivision(emp.division);
    setDepartment(emp.department);
    setSelectedArea(emp.area || '');
    const matchedGudang = isMergerScope
      ? 0
      : (emp.gudangIds.find((id) => !isScoped || allowedGudangs.includes(id)) ??
        (isScoped && allowedGudangs.length === 1 ? allowedGudangs[0] : 0));
    setGudangId(matchedGudang);
    if (emp.defaultTemplateId && templates.some((t) => t.id === emp.defaultTemplateId)) {
      setTemplateId(emp.defaultTemplateId);
    }
  };

  const resolvedTemplate = templates.find((t) => t.id === templateId) ?? defaultTpl;
  const previewSupervisor = useMemo(
    () =>
      resolveAreaSupervisor(areaSupervisors, {
        area: selectedArea,
        gudangId: gudangId > 0 ? gudangId : null,
        gudangIds: isMergerScope && gudangId === 0 ? allowedGudangs : null,
      }),
    [areaSupervisors, selectedArea, gudangId, isMergerScope, allowedGudangs]
  );

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBulkResultMsg(null);

    if (createMode === 'bulk') {
      const pickedEmployees = masterEmployees.filter((emp) => bulkSelectedSet.has(emp.id));
      if (pickedEmployees.length === 0) {
        setErrorMsg('Pilih minimal 1 karyawan dari daftar Master Karyawan.');
        return;
      }
      setSaving(true);
      try {
        const useAutoTpl = bulkTemplateMode === '__auto__';
        const fallbackTplId = useAutoTpl ? (defaultTpl?.id ?? '') : (bulkTemplateMode || defaultTpl?.id || '');
        const items = pickedEmployees.map((emp) => {
          const resolvedG = resolveEmployeeGudangId(emp);
          const empTplId =
            useAutoTpl && emp.defaultTemplateId && templates.some((t) => t.id === emp.defaultTemplateId)
              ? emp.defaultTemplateId
              : fallbackTplId;
          return {
            employeeName: emp.name,
            absentNo: emp.absentNo,
            jabatan: emp.jabatan,
            division: emp.division,
            department: emp.department,
            area: emp.area || undefined,
            gudangId: resolvedG > 0 ? resolvedG : null,
            templateId: empTplId,
          };
        });

        const res = await fetch('/api/kpi/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            periode,
            templateId: fallbackTplId,
            gudangId: bulkGudangOverride > 0 ? bulkGudangOverride : null,
            autoPullModules,
            skipExisting: bulkSkipExisting,
            items,
          }),
        });
        const data = await parseApiJson<{
          ok?: boolean;
          createdCount?: number;
          skippedCount?: number;
          firstId?: string | null;
          error?: string;
        }>(res);
        if (!res.ok) throw new Error(data.error || 'Gagal membuat scorecard massal');

        const createdCount = data.createdCount ?? 0;
        const skippedCount = data.skippedCount ?? 0;
        if (createdCount === 0 && skippedCount > 0) {
          setBulkResultMsg(
            `Semua ${skippedCount} karyawan yang dipilih sudah memiliki scorecard untuk periode ${periode}.`
          );
          return;
        }
        setBulkSelectedIds([]);
        onCreated(data.firstId ?? undefined);
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat scorecard massal');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!employeeName.trim()) {
      setErrorMsg('Nama Karyawan / Scorecard wajib diisi');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/kpi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeName: employeeName.trim(),
          absentNo: absentNo.trim(),
          periode,
          jabatan: jabatan.trim(),
          division: division.trim(),
          department: department.trim(),
          area: selectedArea || undefined,
          gudangId: gudangId > 0 ? gudangId : null,
          templateId: templateId || defaultTpl?.id,
          autoPullModules,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal membuat scorecard');
      setEmployeeName('');
      setAbsentNo('');
      setSelectedArea('');
      setSelectedMasterId('');
      onCreated(data.id as string);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat scorecard');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-xl neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] overflow-hidden flex flex-col max-h-[92vh] z-10"
      >
        {/* Header */}
        <header className="px-5 py-3.5 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center shrink-0">
              <Award size={17} />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[var(--neu-text)] tracking-tight">
                Buat Scorecard KPI Baru
              </h3>
              <p className="text-[11px] text-[var(--neu-text-muted)] truncate">
                Tambahkan scorecard tahunan dan hubungkan ke modul otomatis
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] shrink-0 cursor-pointer"
          >
            <X size={15} />
          </button>
        </header>

        {/* Scrollable Form Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Mode Switcher: Satu Karyawan vs Buat Massal */}
          <div className="neu-inset-sm p-1 rounded-xl flex text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setCreateMode('single');
                setErrorMsg(null);
                setBulkResultMsg(null);
              }}
              className={cn(
                'flex-1 py-1.5 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition-all',
                createMode === 'single'
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
              )}
            >
              <UserPlus size={13} />
              Satu Karyawan
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateMode('bulk');
                setErrorMsg(null);
                setBulkResultMsg(null);
              }}
              className={cn(
                'flex-1 py-1.5 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition-all',
                createMode === 'bulk'
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
              )}
            >
              <Users size={13} />
              Buat Massal
              {bulkSelectedIds.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]">
                  {bulkSelectedIds.length}
                </span>
              )}
            </button>
          </div>

          {createMode === 'bulk' ? (
            <div className="space-y-3 text-xs">
              {/* Filter Bar */}
              <div className="p-3 rounded-xl neu-inset-sm space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] flex items-center gap-1.5">
                    <Users size={12} className="text-[var(--neu-accent)]" />
                    Pilih Karyawan ({bulkSelectedIds.length} dipilih)
                  </span>
                  <Link
                    href="/settings"
                    className="text-[10.5px] font-bold text-[var(--neu-accent)] hover:underline shrink-0"
                  >
                    Master Karyawan →
                  </Link>
                </div>

                {loadingMaster ? (
                  <div className="text-[11px] text-[var(--neu-text-muted)] flex items-center gap-1.5 py-2">
                    <Loader2 size={12} className="animate-spin" /> Memuat daftar karyawan...
                  </div>
                ) : masterEmployees.length === 0 ? (
                  <div className="text-[11px] text-[var(--neu-text-muted)] py-2">
                    Belum ada data di Master Karyawan. Tambahkan terlebih dahulu di menu Pengaturan.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={bulkAreaFilter}
                        onChange={(e) => setBulkAreaFilter(e.target.value)}
                        aria-label="Filter area massal"
                        className="neu-input w-full h-8 px-2.5 rounded-lg text-[11px] font-bold truncate cursor-pointer"
                      >
                        <option value="all">Semua Area / Gudang</option>
                        {masterGudangOptions.map((areaKey) => (
                          <option key={areaKey || '__global__'} value={areaKey}>
                            {areaKey || 'Dept / Global'}
                          </option>
                        ))}
                      </select>

                      <select
                        value={bulkJabatanFilter}
                        onChange={(e) => setBulkJabatanFilter(e.target.value)}
                        aria-label="Filter jabatan massal"
                        className="neu-input w-full h-8 px-2.5 rounded-lg text-[11px] font-bold truncate cursor-pointer"
                      >
                        <option value="all">Semua Jabatan</option>
                        {bulkJabatanOptions.map((jab) => (
                          <option key={jab} value={jab}>
                            {jab}
                          </option>
                        ))}
                      </select>

                      <div className="relative">
                        <Search
                          size={12}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] pointer-events-none"
                        />
                        <input
                          type="text"
                          value={bulkSearch}
                          onChange={(e) => setBulkSearch(e.target.value)}
                          placeholder="Cari nama / absen..."
                          className="neu-input w-full h-8 pl-7 pr-2.5 rounded-lg text-[11px]"
                        />
                      </div>
                    </div>

                    {/* Quick Select Buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            setBulkSelectedIds((prev) =>
                              Array.from(new Set([...prev, ...filteredBulkEmployees.map((e) => e.id)]))
                            )
                          }
                          className="px-2.5 py-1 rounded-lg neu-btn font-bold cursor-pointer"
                        >
                          Pilih Semua ({filteredBulkEmployees.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const notExisting = filteredBulkEmployees
                              .filter((e) => !isEmployeeExisting(e))
                              .map((e) => e.id);
                            setBulkSelectedIds((prev) => Array.from(new Set([...prev, ...notExisting])));
                          }}
                          className="px-2.5 py-1 rounded-lg neu-btn font-bold text-[var(--neu-accent)] cursor-pointer"
                        >
                          Pilih Belum Ada ({filteredBulkEmployees.filter((e) => !isEmployeeExisting(e)).length})
                        </button>
                        {bulkSelectedIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setBulkSelectedIds([])}
                            className="px-2 py-1 rounded-lg text-[var(--neu-red)] font-bold hover:underline cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <span className="text-[var(--neu-text-muted)] font-mono">
                        Tampil {filteredBulkEmployees.length}/{masterEmployees.length}
                      </span>
                    </div>

                    {/* Scrollable Employee Checklist */}
                    <div className="max-h-[200px] overflow-y-auto rounded-xl border border-[var(--neu-divider)] bg-[var(--neu-surface)] divide-y divide-[var(--neu-divider)]">
                      {filteredBulkEmployees.length === 0 ? (
                        <div className="p-4 text-center text-[11px] text-[var(--neu-text-muted)]">
                          Tidak ada karyawan cocok dengan filter.
                        </div>
                      ) : (
                        filteredBulkEmployees.map((emp) => {
                          const checked = bulkSelectedSet.has(emp.id);
                          const exists = isEmployeeExisting(emp);
                          return (
                            <label
                              key={emp.id}
                              className={cn(
                                'px-3 py-2 flex items-center gap-2.5 cursor-pointer select-none transition-colors',
                                checked ? 'bg-[var(--neu-accent-soft)]/50' : 'hover:bg-[var(--neu-row-hover)]'
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleBulkEmployee(emp.id)}
                                className="accent-[var(--neu-accent)] cursor-pointer shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-[var(--neu-text)] truncate">
                                    {emp.name}
                                  </span>
                                  {emp.absentNo && (
                                    <span className="font-mono text-[10px] text-[var(--neu-text-muted)]">
                                      ({emp.absentNo})
                                    </span>
                                  )}
                                  {exists && (
                                    <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-bold bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]">
                                      Sudah ada {periode}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10.5px] text-[var(--neu-text-muted)] truncate">
                                  {emp.jabatan} · {emp.area || 'Dept / Global'}
                                </div>
                              </div>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Bulk Shared Settings */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3">
                  <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                    Periode
                  </label>
                  <input
                    type="number"
                    min={2020}
                    max={2040}
                    value={periode}
                    onChange={(e) => setPeriode(parseInt(e.target.value, 10) || new Date().getFullYear())}
                    className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-mono font-bold [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                    Cakupan Gudang
                  </label>
                  <select
                    value={bulkGudangOverride}
                    disabled={isScoped && scopedGudangList.length <= 1}
                    onChange={(e) => setBulkGudangOverride(Number(e.target.value))}
                    className="neu-input w-full min-w-0 h-9 px-2.5 rounded-xl font-bold truncate cursor-pointer disabled:opacity-80"
                  >
                    <option value={-1}>Otomatis per Area Karyawan</option>
                    {!isScoped && <option value={0}>Semua Gudang (Total Dept)</option>}
                    {isMergerScope && (
                      <option value={0}>
                        Gabungan ({scopedGudangList.map((g) => `Gd ${g.gudangId}`).join(' + ')})
                      </option>
                    )}
                    {scopedGudangList.map((g) => (
                      <option key={g.gudangId} value={g.gudangId}>
                        {g.name} ({g.prefix})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-5">
                  <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                    Template Indikator &amp; Bobot
                  </label>
                  <select
                    value={bulkTemplateMode || defaultTpl?.id || ''}
                    onChange={(e) => setBulkTemplateMode(e.target.value)}
                    className="neu-input w-full min-w-0 h-9 px-2.5 rounded-xl font-bold truncate cursor-pointer"
                  >
                    <option value="__auto__">Otomatis sesuai Master Karyawan</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="px-3.5 py-2 rounded-xl neu-inset-sm flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={bulkSkipExisting}
                  onChange={(e) => setBulkSkipExisting(e.target.checked)}
                  className="accent-[var(--neu-accent)] cursor-pointer shrink-0"
                />
                <span className="text-[11px] font-bold text-[var(--neu-text-secondary)]">
                  Lewati karyawan yang sudah memiliki scorecard di periode {periode}
                </span>
              </label>
            </div>
          ) : (
            <>
          {/* Quick Pick from Master Karyawan */}
          <div className="p-3 rounded-xl neu-inset-sm space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] flex items-center gap-1.5">
                <Users size={12} className="text-[var(--neu-accent)]" />
                Pilih dari Master Karyawan
              </span>
              <Link
                href="/settings"
                className="text-[10.5px] font-bold text-[var(--neu-accent)] hover:underline shrink-0"
              >
                Atur di Pengaturan →
              </Link>
            </div>

            {loadingMaster ? (
              <div className="text-[11px] text-[var(--neu-text-muted)] flex items-center gap-1.5 py-0.5">
                <Loader2 size={12} className="animate-spin" /> Memuat daftar karyawan...
              </div>
            ) : masterEmployees.length === 0 ? (
              <div className="text-[11px] text-[var(--neu-text-muted)]">
                Belum ada data di Master Karyawan. Isi manual di bawah atau tambahkan di Pengaturan.
              </div>
            ) : (
              <div
                className={
                  masterGudangOptions.length > 1
                    ? 'grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)] gap-2'
                    : 'grid grid-cols-1'
                }
              >
                {masterGudangOptions.length > 1 && (
                  <select
                    value={masterGudangFilter}
                    onChange={(e) => {
                      setMasterGudangFilter(e.target.value);
                      setSelectedMasterId('');
                    }}
                    aria-label="Filter area karyawan"
                    className="neu-input w-full min-w-0 h-8.5 px-2.5 rounded-lg text-[11px] font-bold truncate cursor-pointer"
                  >
                    <option value="all">Semua Area / Gudang</option>
                    {masterGudangOptions.map((areaKey) => (
                      <option key={areaKey || '__global__'} value={areaKey}>
                        {areaKey || 'Dept / Global'}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={selectedMasterId}
                  onChange={(e) => handleSelectMasterEmployee(e.target.value)}
                  aria-label="Pilih karyawan dari master"
                  className="neu-input w-full min-w-0 h-8.5 px-2.5 rounded-lg text-[11.5px] font-bold truncate cursor-pointer"
                >
                  <option value="">-- Pilih karyawan (atau ketik manual) --</option>
                  {filteredMasterEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name}
                      {emp.absentNo ? ` (${emp.absentNo})` : ''} · {emp.jabatan}
                      {emp.area ? ` · ${emp.area}` : ' · Dept'}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Balanced 3-Row Identity & Scope Grid */}
          <div className="space-y-3 text-xs">
            {/* Row 1: Nama, No. Absen, Periode */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-6">
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Nama Karyawan / PIC <span className="text-[var(--neu-red)]">*</span>
                </label>
                <input
                  required
                  value={employeeName}
                  onChange={(e) => setEmployeeName(e.target.value)}
                  placeholder="Mis. MULYONO"
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-bold"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  No. Absen
                </label>
                <input
                  value={absentNo}
                  onChange={(e) => setAbsentNo(e.target.value)}
                  placeholder="BA498"
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-mono font-bold"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Periode
                </label>
                <input
                  type="number"
                  min={2020}
                  max={2040}
                  value={periode}
                  onChange={(e) => setPeriode(parseInt(e.target.value, 10) || new Date().getFullYear())}
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-mono font-bold [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
              </div>
            </div>

            {/* Row 2: Jabatan, Department, Divisi */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Jabatan
                </label>
                <input
                  value={jabatan}
                  onChange={(e) => setJabatan(e.target.value)}
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-bold"
                />
              </div>

              <div>
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Department
                </label>
                <input
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-bold"
                />
              </div>

              <div>
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Divisi
                </label>
                <input
                  value={division}
                  onChange={(e) => setDivision(e.target.value)}
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-bold"
                />
              </div>
            </div>

            {/* Row 3: Cakupan Gudang & Template */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-5">
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Cakupan Gudang
                </label>
                <select
                  value={gudangId}
                  disabled={isScoped && scopedGudangList.length <= 1}
                  onChange={(e) => {
                    setGudangId(Number(e.target.value));
                    if (!selectedMasterId) setSelectedArea('');
                  }}
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-bold truncate cursor-pointer disabled:opacity-80"
                >
                  {!isScoped && <option value={0}>Semua Gudang (Total Dept)</option>}
                  {isMergerScope && (
                    <option value={0}>
                      Gabungan ({scopedGudangList.map((g) => `Gd ${g.gudangId}`).join(' + ')})
                    </option>
                  )}
                  {scopedGudangList.length === 0 && isScoped && (
                    <option value={0}>Belum Ada Gudang</option>
                  )}
                  {scopedGudangList.map((g) => (
                    <option key={g.gudangId} value={g.gudangId}>
                      {g.name} ({g.prefix})
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-7">
                <label className="block text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mb-1">
                  Template Indikator &amp; Bobot
                </label>
                <select
                  value={templateId || defaultTpl?.id || ''}
                  onChange={(e) => setTemplateId(e.target.value)}
                  className="neu-input w-full min-w-0 h-9 px-3 rounded-xl font-bold truncate cursor-pointer"
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="px-3 py-2 rounded-xl neu-inset-sm flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-[var(--neu-text-muted)]">
                {previewSupervisor?.title || resolvedTemplate?.signOff?.dibuat?.title || 'WAREHOUSE SECT. HEAD'} (Dibuat Oleh)
              </span>
              <span className="font-extrabold text-[var(--neu-text)]">
                {previewSupervisor?.name || resolvedTemplate?.signOff?.dibuat?.name || '—'}
                {!previewSupervisor && (
                  <span className="ml-1.5 text-[10px] font-semibold text-[var(--neu-text-muted)]">(default template)</span>
                )}
              </span>
            </div>
          </div>
            </>
          )}

          {/* Auto-pull Switch Card */}
          <label className="px-3.5 py-2.5 rounded-xl neu-inset-sm flex items-start gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoPullModules}
              onChange={(e) => setAutoPullModules(e.target.checked)}
              className="mt-0.5 accent-[var(--neu-accent)] cursor-pointer shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-[var(--neu-text)] flex items-center gap-1.5">
                <CheckCircle2 size={13} className="text-[var(--neu-green)] shrink-0" />
                <span>Tarik otomatis data modul pendukung</span>
              </div>
              <p className="text-[10.5px] text-[var(--neu-text-muted)] mt-0.5 leading-relaxed">
                Menghubungkan Change Batch, Slow Moving, UNFIFO, SETL, Downtime, Pick &amp; Stage, Tx Accuracy &amp; OTD otomatis.
              </p>
            </div>
          </label>

          {bulkResultMsg && (
            <div className="p-3 rounded-xl bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] text-xs font-bold">
              {bulkResultMsg}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-bold">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="px-5 py-3.5 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/30 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving || (createMode === 'bulk' && bulkSelectedIds.length === 0)}
            className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {saving && <Loader2 size={13} className="animate-spin" />}
            {createMode === 'bulk'
              ? `Buat Massal (${bulkSelectedIds.length})`
              : 'Buat Scorecard'}
          </button>
        </footer>
      </form>
    </div>
  );
};
