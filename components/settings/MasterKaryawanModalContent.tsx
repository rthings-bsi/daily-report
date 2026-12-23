'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Pen,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Warehouse,
  X,
} from 'lucide-react';
import { GUDANG_LIST } from '@/lib/gudang';
import {
  DEFAULT_SUPERVISOR_SIGN_TITLE,
  type AreaSupervisorMap,
} from '@/lib/kpi-area-supervisors';
import {
  ACTUAL_WAREHOUSE_AREAS,
  compareEmployeeAreas,
  EXTRA_SINGLE_GUDANG_AREAS,
} from '@/lib/warehouse-areas';
import { parseApiJson, type KpiEmployeeDTO } from '@/components/kpi/kpi-ui-helpers';

const GLOBAL_AREA_KEY = '__global__';

function getAreaBadgeClass(area: string, gudangIds: number[]) {
  if (gudangIds.length > 1) return 'bg-[var(--neu-purple-soft)] text-[var(--neu-purple)] border-[var(--neu-purple)]/25';
  if (gudangIds.length === 1) return 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] border-[var(--neu-accent-border)]';
  if (area) return 'bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] border-[var(--neu-amber)]/25';
  return 'neu-inset-sm text-[var(--neu-text-muted)] border-transparent';
}

interface TemplateSummary {
  id: string;
  name: string;
  jabatan: string;
  division: string;
  department: string;
  isDefault: boolean;
}

interface UploadPreviewRow {
  rowNumber: number;
  action: 'create' | 'update' | 'skip' | 'error';
  reason: string | null;
  name: string;
  absentNo: string;
  jabatan: string;
  department: string;
  division: string;
  area: string;
  gudangId: number | null;
  gudangIds: number[];
  defaultTemplateName: string;
  isActive: boolean;
}

interface UploadPreviewResponse {
  preview: boolean;
  fileName: string;
  sheetName: string;
  warnings: string[];
  summary: {
    totalRows: number;
    createCount: number;
    updateCount: number;
    skipCount: number;
    errorCount: number;
  };
  rows: UploadPreviewRow[];
  error?: string;
}

interface MasterKaryawanModalContentProps {
  isAdmin: boolean;
  userGudangId?: number | null;
}

export const MasterKaryawanModalContent: React.FC<MasterKaryawanModalContentProps> = ({
  isAdmin,
  userGudangId,
}) => {
  const [employees, setEmployees] = useState<KpiEmployeeDTO[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [lockedGudangId, setLockedGudangId] = useState<number | null>(null);
  const [allowedGudangs, setAllowedGudangs] = useState<number[] | null>(null);
  const [canManage, setCanManage] = useState(false);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Per-area/gudang filter & search
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Add / edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fName, setFName] = useState('');
  const [fAbsentNo, setFAbsentNo] = useState('');
  const [fJabatan, setFJabatan] = useState('Sub Sect. Head');
  const [fDivision, setFDivision] = useState('SKF - Operation');
  const [fDepartment, setFDepartment] = useState('Warehouse');
  const [fArea, setFArea] = useState<string>(
    !isAdmin && userGudangId ? `Gudang ${userGudangId}` : ''
  );
  const [fTemplateId, setFTemplateId] = useState<string>('');
  const [fIsActive, setFIsActive] = useState(true);

  // Bulk Excel/CSV upload state
  const uploadFileRef = useRef<HTMLInputElement>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadMode, setUploadMode] = useState<'upsert' | 'skip'>('upsert');
  const [uploadFallbackArea, setUploadFallbackArea] = useState<string>(
    !isAdmin && userGudangId ? `Gudang ${userGudangId}` : ''
  );
  const [uploadDragOver, setUploadDragOver] = useState(false);
  const [uploadPreviewLoading, setUploadPreviewLoading] = useState(false);
  const [uploadSubmitting, setUploadSubmitting] = useState(false);
  const [uploadPreview, setUploadPreview] = useState<UploadPreviewResponse | null>(null);

  // Per-area Supervisor (WAREHOUSE SECT. HEAD) mapping state
  const [supervisorOpen, setSupervisorOpen] = useState(false);
  const [supervisorDraft, setSupervisorDraft] = useState<AreaSupervisorMap>({});
  const [supervisorLoading, setSupervisorLoading] = useState(false);
  const [supervisorSaving, setSupervisorSaving] = useState(false);

  const defaultTemplate = useMemo(
    () => templates.find((t) => t.isDefault) ?? templates[0] ?? null,
    [templates]
  );

  const fetchEmployees = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/kpi/employees', { cache: 'no-store' });
      const data = await parseApiJson<{
        employees?: KpiEmployeeDTO[];
        templates?: TemplateSummary[];
        canManage?: boolean;
        lockedGudangId?: number | null;
        allowedGudangs?: number[] | null;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal memuat Master Karyawan');
      const nextRows = data.employees ?? [];
      setEmployees(nextRows);
      const validIds = new Set(nextRows.map((e) => e.id));
      setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
      setTemplates(data.templates ?? []);
      setCanManage(Boolean(data.canManage));
      setLockedGudangId(data.lockedGudangId ?? null);
      setAllowedGudangs(data.allowedGudangs ?? null);
      if (data.lockedGudangId) {
        setAreaFilter(`Gudang ${data.lockedGudangId}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat Master Karyawan');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchEmployees();
  }, [fetchEmployees]);

  const toggleSupervisorPanel = async () => {
    const next = !supervisorOpen;
    setSupervisorOpen(next);
    if (!next) return;
    setUploadOpen(false);
    setFormOpen(false);
    setSupervisorLoading(true);
    try {
      const res = await fetch('/api/kpi/area-supervisors', { cache: 'no-store' });
      const data = await parseApiJson<{ supervisors?: AreaSupervisorMap; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal memuat Supervisor Area');
      setSupervisorDraft(data.supervisors ?? {});
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat Supervisor Area');
    } finally {
      setSupervisorLoading(false);
    }
  };

  const handleSaveSupervisors = async () => {
    setSupervisorSaving(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/kpi/area-supervisors', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supervisors: supervisorDraft }),
      });
      const data = await parseApiJson<{ supervisors?: AreaSupervisorMap; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan Supervisor Area');
      setSupervisorDraft(data.supervisors ?? {});
      setSupervisorOpen(false);
      showToast('Supervisor per area berhasil disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan Supervisor Area');
    } finally {
      setSupervisorSaving(false);
    }
  };

  const updateSupervisorField = (area: string, field: 'name' | 'title', value: string) => {
    setSupervisorDraft((prev) => {
      const cur = prev[area] ?? { name: '', title: DEFAULT_SUPERVISOR_SIGN_TITLE };
      return {
        ...prev,
        [area]: {
          ...cur,
          [field]: value,
        },
      };
    });
  };

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3500);
  };

  const availableAreaGroups = useMemo(() => {
    const canPickOption = (gudangIds: number[]) => {
      if (!allowedGudangs || allowedGudangs.length === 0) return true;
      return gudangIds.length > 0 && gudangIds.every((id) => allowedGudangs.includes(id));
    };

    const units = ACTUAL_WAREHOUSE_AREAS.filter((a) => a.kind === 'unit' && canPickOption(a.gudangIds));
    const mainGudangs = ACTUAL_WAREHOUSE_AREAS.filter(
      (a) => a.kind !== 'unit' && canPickOption(a.gudangIds)
    );
    const extraGudangs = EXTRA_SINGLE_GUDANG_AREAS.filter((a) => canPickOption(a.gudangIds));
    const allKnown = new Set([...units, ...mainGudangs, ...extraGudangs].map((a) => a.value));

    return { units, mainGudangs, extraGudangs, allKnown };
  }, [allowedGudangs]);

  const countByArea = useMemo(() => {
    const counts = new Map<string, number>();
    for (const emp of employees) {
      const key = emp.area || GLOBAL_AREA_KEY;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [employees]);

  const sortedAreaSummary = useMemo(
    () =>
      Array.from(countByArea.entries()).sort(([a], [b]) =>
        compareEmployeeAreas(a === GLOBAL_AREA_KEY ? '' : a, b === GLOBAL_AREA_KEY ? '' : b)
      ),
    [countByArea]
  );

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      if (areaFilter !== 'all') {
        const key = emp.area || GLOBAL_AREA_KEY;
        if (key !== areaFilter) return false;
      }
      if (q) {
        const match =
          emp.name.toLowerCase().includes(q) ||
          emp.absentNo.toLowerCase().includes(q) ||
          emp.jabatan.toLowerCase().includes(q) ||
          emp.area.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [employees, areaFilter, searchQuery]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedFilteredCount = useMemo(
    () => filteredEmployees.filter((e) => selectedSet.has(e.id)).length,
    [filteredEmployees, selectedSet]
  );
  const allFilteredSelected =
    filteredEmployees.length > 0 && selectedFilteredCount === filteredEmployees.length;
  const someFilteredSelected = selectedFilteredCount > 0 && !allFilteredSelected;

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    const visibleIds = filteredEmployees.map((e) => e.id);
    if (visibleIds.length === 0) return;
    if (allFilteredSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const resolvePreferredArea = (preferredArea?: string) => {
    if (lockedGudangId !== null) return `Gudang ${lockedGudangId}`;
    if (preferredArea && preferredArea !== 'all') {
      return preferredArea === GLOBAL_AREA_KEY ? '' : preferredArea;
    }
    if (availableAreaGroups.mainGudangs.length === 1 && availableAreaGroups.units.length === 0) {
      return availableAreaGroups.mainGudangs[0].value;
    }
    return '';
  };

  const resetForm = (preferredArea?: string) => {
    setEditingId(null);
    setFName('');
    setFAbsentNo('');
    setFJabatan(defaultTemplate?.jabatan ?? 'Sub Sect. Head');
    setFDivision(defaultTemplate?.division ?? 'SKF - Operation');
    setFDepartment(defaultTemplate?.department ?? 'Warehouse');
    setFArea(resolvePreferredArea(preferredArea));
    setFTemplateId(defaultTemplate?.id ?? '');
    setFIsActive(true);
    setErrorMsg('');
  };

  const resetUpload = () => {
    setUploadFile(null);
    setUploadPreview(null);
    setErrorMsg('');
  };

  const openAddForm = () => {
    setUploadOpen(false);
    resetForm(areaFilter);
    setFormOpen(true);
  };

  const openEditForm = (emp: KpiEmployeeDTO) => {
    setUploadOpen(false);
    setEditingId(emp.id);
    setFName(emp.name);
    setFAbsentNo(emp.absentNo);
    setFJabatan(emp.jabatan);
    setFDivision(emp.division);
    setFDepartment(emp.department);
    setFArea(emp.area || '');
    setFTemplateId(emp.defaultTemplateId ?? '');
    setFIsActive(emp.isActive);
    setErrorMsg('');
    setFormOpen(true);
  };

  const toggleUploadPanel = () => {
    if (uploadOpen) {
      setUploadOpen(false);
      resetUpload();
      return;
    }
    setFormOpen(false);
    setErrorMsg('');
    setUploadFallbackArea(resolvePreferredArea(areaFilter));
    setUploadOpen(true);
  };

  const runUploadPreview = async (
    file: File,
    mode: 'upsert' | 'skip',
    fallbackArea: string
  ) => {
    setUploadPreviewLoading(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('previewOnly', 'true');
      fd.append('mode', mode);
      fd.append('fallbackArea', fallbackArea);

      const res = await fetch('/api/kpi/employees/import', { method: 'POST', body: fd });
      const data = await parseApiJson<UploadPreviewResponse>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal membaca file data karyawan');
      setUploadPreview(data);
    } catch (err) {
      setUploadPreview(null);
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca file data karyawan');
    } finally {
      setUploadPreviewLoading(false);
    }
  };

  const handleUploadFilePicked = (file: File | null) => {
    if (!file) return;
    setUploadFile(file);
    void runUploadPreview(file, uploadMode, uploadFallbackArea);
  };

  const handleCommitUpload = async () => {
    if (!uploadFile) return;
    setUploadSubmitting(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      fd.append('previewOnly', 'false');
      fd.append('mode', uploadMode);
      fd.append('fallbackArea', uploadFallbackArea);

      const res = await fetch('/api/kpi/employees/import', { method: 'POST', body: fd });
      const data = await parseApiJson<{
        createdCount?: number;
        updatedCount?: number;
        skippedCount?: number;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan upload data karyawan');

      const parts: string[] = [];
      if (data.createdCount) parts.push(`${data.createdCount} ditambahkan`);
      if (data.updatedCount) parts.push(`${data.updatedCount} diperbarui`);
      if (data.skippedCount) parts.push(`${data.skippedCount} dilewati`);

      showToast(
        parts.length > 0
          ? `Import karyawan selesai: ${parts.join(', ')}.`
          : 'Import karyawan selesai.'
      );
      setUploadOpen(false);
      resetUpload();
      await fetchEmployees();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan upload data karyawan');
    } finally {
      setUploadSubmitting(false);
    }
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) {
      setErrorMsg('Nama Karyawan wajib diisi');
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const payload = {
        name: fName.trim(),
        absentNo: fAbsentNo.trim(),
        jabatan: fJabatan.trim() || 'Sub Sect. Head',
        division: fDivision.trim() || 'SKF - Operation',
        department: fDepartment.trim() || 'Warehouse',
        area: fArea,
        defaultTemplateId: fTemplateId || null,
        isActive: fIsActive,
      };

      const url = editingId ? `/api/kpi/employees/${editingId}` : '/api/kpi/employees';
      const method = editingId ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseApiJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan data karyawan');

      showToast(editingId ? 'Data karyawan berhasil diperbarui.' : 'Karyawan baru ditambahkan.');
      setFormOpen(false);
      resetForm();
      await fetchEmployees();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data karyawan');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (emp: KpiEmployeeDTO) => {
    setTogglingId(emp.id);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/kpi/employees/${emp.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !emp.isActive }),
      });
      const data = await parseApiJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal mengubah status karyawan');
      setEmployees((prev) =>
        prev.map((item) => (item.id === emp.id ? { ...item, isActive: !emp.isActive } : item))
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengubah status');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteEmployee = async (emp: KpiEmployeeDTO) => {
    if (!confirm(`Hapus "${emp.name}" dari Master Karyawan? Scorecard KPI yang sudah ada tetap aman.`)) {
      return;
    }
    setErrorMsg('');
    try {
      const res = await fetch(`/api/kpi/employees/${emp.id}`, { method: 'DELETE' });
      const data = await parseApiJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus karyawan');
      setSelectedIds((prev) => prev.filter((id) => id !== emp.id));
      showToast(`"${emp.name}" dihapus dari Master Karyawan.`);
      await fetchEmployees();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus karyawan');
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    if (
      !confirm(
        `Hapus ${selectedIds.length} karyawan terpilih dari Master Karyawan? Scorecard KPI yang sudah ada tetap aman.`
      )
    ) {
      return;
    }

    setDeletingBulk(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/kpi/employees', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const data = await parseApiJson<{ deletedCount?: number; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus karyawan terpilih');
      const count = data.deletedCount ?? selectedIds.length;
      setSelectedIds([]);
      showToast(`${count} karyawan dihapus dari Master Karyawan.`);
      await fetchEmployees();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus karyawan terpilih');
    } finally {
      setDeletingBulk(false);
    }
  };

  const handleSyncFromAssessments = async () => {
    setSyncing(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/kpi/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_from_assessments' }),
      });
      const data = await parseApiJson<{
        importedCount?: number;
        skippedCount?: number;
        error?: string;
      }>(res);
      if (!res.ok) throw new Error(data.error || 'Gagal menarik karyawan dari data KPI');
      const added = data.importedCount ?? 0;
      showToast(
        added > 0
          ? `Berhasil menarik ${added} karyawan dari scorecard KPI.`
          : 'Semua karyawan di scorecard KPI sudah terdaftar.'
      );
      await fetchEmployees();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal sinkronisasi dari KPI');
    } finally {
      setSyncing(false);
    }
  };

  const formatGudangLabel = (gId: number | null) => {
    if (!gId) return 'Semua Area / Dept';
    const found = GUDANG_LIST.find((g) => g.gudangId === gId);
    return found ? `${found.name} (${found.prefix})` : `Gudang ${gId}`;
  };

  const renderAreaSelectOptions = (currentValue: string) => (
    <>
      {!allowedGudangs && <option value="">Semua Area / Dept</option>}
      {availableAreaGroups.units.length > 0 && (
        <optgroup label="Area Operasional">
          {availableAreaGroups.units.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </optgroup>
      )}
      {availableAreaGroups.mainGudangs.length > 0 && (
        <optgroup label="Area Gudang & Merger">
          {availableAreaGroups.mainGudangs.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </optgroup>
      )}
      {availableAreaGroups.extraGudangs.length > 0 && (
        <optgroup label="Gudang Satuan Lainnya">
          {availableAreaGroups.extraGudangs.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </optgroup>
      )}
      {currentValue && !availableAreaGroups.allKnown.has(currentValue) && (
        <option value={currentValue}>{currentValue}</option>
      )}
    </>
  );

  return (
    <div className="divide-y divide-[var(--neu-divider)] text-[var(--neu-text)]">
      {/* Top Controls: Minimalist Filter & Actions */}
      <div className="px-5 py-3.5 bg-[var(--neu-inset-bg)]/30 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
            {lockedGudangId ? (
              <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] border border-[var(--neu-accent-border)] text-xs font-bold">
                <Warehouse size={13} />
                {formatGudangLabel(lockedGudangId)}
              </span>
            ) : (
              <select
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                aria-label="Filter area karyawan"
                className="neu-input h-8 text-xs font-bold rounded-xl px-2.5 cursor-pointer"
              >
                <option value="all">
                  {allowedGudangs ? `Semua Cakupan (${employees.length})` : `Semua Area (${employees.length})`}
                </option>
                {sortedAreaSummary.map(([key, count]) => (
                  <option key={key} value={key}>
                    {key === GLOBAL_AREA_KEY ? 'Semua / Dept' : key} · {count}
                  </option>
                ))}
              </select>
            )}

            <div className="relative flex-1 sm:flex-initial">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama / absen..."
                className="neu-input h-8 text-xs rounded-xl pl-8 pr-7 w-full sm:w-52 font-medium"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {filteredEmployees.length !== employees.length && (
              <span className="font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)]">
                {filteredEmployees.length}/{employees.length}
              </span>
            )}
          </div>

          {canManage && (
            <div className="flex items-center gap-2 shrink-0">
              <div className="neu-inset-sm p-0.5 rounded-xl inline-flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={handleSyncFromAssessments}
                  disabled={syncing}
                  title="Tarik nama karyawan yang sudah ada di Penilaian KPI"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={11.5} className={syncing ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline">Tarik KPI</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={toggleSupervisorPanel}
                    title="Atur Supervisor (WAREHOUSE SECT. HEAD) per area/gudang"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                      supervisorOpen
                        ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                        : 'text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)]'
                    }`}
                  >
                    <UserCheck size={11.5} />
                    <span className="hidden sm:inline">Supervisor</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleUploadPanel}
                  title="Upload massal dari file Excel atau CSV"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                    uploadOpen
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)]'
                  }`}
                >
                  <Upload size={11.5} />
                  <span>Upload</span>
                </button>
              </div>
              <button
                type="button"
                onClick={openAddForm}
                className="neu-btn-primary h-8 inline-flex items-center gap-1.5 px-3 text-xs font-bold rounded-xl cursor-pointer"
              >
                <Plus size={13} />
                <span>Tambah</span>
              </button>
            </div>
          )}
        </div>

        {/* Contextual Supervisor per Area Panel (Admin only) */}
        {isAdmin && supervisorOpen && (
          <div className="p-4 rounded-2xl bg-[var(--neu-surface)] border border-[var(--neu-divider)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold text-[var(--neu-text)]">
                  Supervisor / Section Head per Area
                </h4>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Otomatis mengisi kolom TTD &ldquo;Dibuat Oleh&rdquo; (WAREHOUSE SECT. HEAD) saat membuat scorecard KPI baru.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSupervisorOpen(false)}
                aria-label="Tutup panel Supervisor"
                className="p-1.5 rounded-lg text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            {supervisorLoading ? (
              <div className="py-4 flex items-center justify-center gap-2 text-xs text-[var(--neu-text-muted)]">
                <Loader2 size={14} className="animate-spin text-[var(--neu-accent)]" />
                Memuat daftar supervisor...
              </div>
            ) : (
              <>
                <datalist id="kpi-supervisor-employee-options">
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.name} />
                  ))}
                </datalist>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                  {ACTUAL_WAREHOUSE_AREAS.map((opt) => {
                    const entry = supervisorDraft[opt.value] ?? {
                      name: '',
                      title: DEFAULT_SUPERVISOR_SIGN_TITLE,
                    };
                    return (
                      <div
                        key={opt.value}
                        className="p-2.5 rounded-xl neu-inset-sm space-y-1.5"
                      >
                        <div className="text-[11px] font-extrabold text-[var(--neu-text)]">
                          {opt.label}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                          <input
                            type="text"
                            list="kpi-supervisor-employee-options"
                            value={entry.name}
                            onChange={(e) => updateSupervisorField(opt.value, 'name', e.target.value)}
                            placeholder="Nama Supervisor (kosong = default template)"
                            className="sm:col-span-7 neu-input h-8 px-2.5 rounded-lg text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={entry.title}
                            onChange={(e) => updateSupervisorField(opt.value, 'title', e.target.value)}
                            placeholder={DEFAULT_SUPERVISOR_SIGN_TITLE}
                            className="sm:col-span-5 neu-input h-8 px-2.5 rounded-lg text-[10.5px] font-semibold uppercase"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSupervisorOpen(false)}
                    className="neu-btn h-8 px-3 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={supervisorSaving}
                    onClick={handleSaveSupervisors}
                    className="neu-btn-primary h-8 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {supervisorSaving && <Loader2 size={12} className="animate-spin" />}
                    Simpan Supervisor
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Contextual Bulk Action Bar (appears only when rows are checked) */}
        {canManage && selectedIds.length > 0 && (
          <div className="px-3.5 py-2.5 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[var(--neu-text)] font-semibold">
              <span>{selectedIds.length} karyawan dipilih</span>
              {selectedFilteredCount !== selectedIds.length && (
                <span className="text-[11px] text-[var(--neu-text-muted)] font-normal">
                  ({selectedFilteredCount} tampil di filter ini)
                </span>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                disabled={deletingBulk}
                className="text-[11px] font-semibold text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] underline underline-offset-2 cursor-pointer disabled:opacity-50"
              >
                Batal pilih
              </button>
            </div>
            <button
              type="button"
              onClick={handleBulkDelete}
              disabled={deletingBulk}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[var(--neu-red-bar)] rounded-xl hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
            >
              {deletingBulk ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
              <span>Hapus Terpilih ({selectedIds.length})</span>
            </button>
          </div>
        )}

        {toastMsg && (
          <div className="p-2.5 rounded-xl bg-[var(--neu-green-soft)] text-[var(--neu-green)] text-xs font-semibold flex items-center gap-1.5">
            <CheckCircle2 size={14} /> {toastMsg}
          </div>
        )}

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-semibold">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Inline Add / Edit Form */}
      {formOpen && canManage && (
        <form onSubmit={handleSaveEmployee} className="p-5 bg-[var(--neu-accent-soft)]/35 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-[var(--neu-text)] flex items-center gap-1.5">
              <UserPlus size={14} className="text-[var(--neu-accent)]" />
              {editingId ? 'Edit Data Karyawan' : 'Tambah Karyawan Baru'}
            </h4>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="neu-btn p-1 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] rounded-lg cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Nama Karyawan *
              </label>
              <input
                required
                value={fName}
                onChange={(e) => setFName(e.target.value)}
                placeholder="Mis. Ricky Satria"
                className="neu-input w-full h-9 px-3 rounded-xl font-bold"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                No. Absen
              </label>
              <input
                value={fAbsentNo}
                onChange={(e) => setFAbsentNo(e.target.value)}
                placeholder="Mis. KA 017"
                className="neu-input w-full h-9 px-3 rounded-xl font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Area / Gudang Penempatan
              </label>
              <select
                value={fArea}
                disabled={lockedGudangId !== null}
                onChange={(e) => setFArea(e.target.value)}
                className="neu-input w-full h-9 px-2.5 rounded-xl font-semibold disabled:opacity-60"
              >
                {renderAreaSelectOptions(fArea)}
              </select>
            </div>

            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Jabatan
              </label>
              <input
                value={fJabatan}
                onChange={(e) => setFJabatan(e.target.value)}
                placeholder="Mis. Foreman / Sub Sect. Head"
                className="neu-input w-full h-9 px-3 rounded-xl font-semibold"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Department
              </label>
              <input
                value={fDepartment}
                onChange={(e) => setFDepartment(e.target.value)}
                className="neu-input w-full h-9 px-3 rounded-xl font-semibold"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Divisi
              </label>
              <input
                value={fDivision}
                onChange={(e) => setFDivision(e.target.value)}
                className="neu-input w-full h-9 px-3 rounded-xl font-semibold"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Template KPI Default
              </label>
              <select
                value={fTemplateId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setFTemplateId(nextId);
                  const tpl = templates.find((t) => t.id === nextId);
                  if (tpl && !editingId) {
                    setFJabatan(tpl.jabatan);
                    setFDepartment(tpl.department);
                    setFDivision(tpl.division);
                  }
                }}
                className="neu-input w-full h-9 px-2.5 rounded-xl font-semibold"
              >
                <option value="">Ikuti Template Default</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.isDefault ? '(Default)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end pb-1.5">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={fIsActive}
                  onChange={(e) => setFIsActive(e.target.checked)}
                  className="rounded border-[var(--neu-divider)] accent-[var(--neu-accent)] cursor-pointer"
                />
                <span className="text-xs font-semibold text-[var(--neu-text-secondary)]">Karyawan Aktif</span>
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="neu-btn px-3 py-1.5 text-xs font-semibold rounded-xl cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
            >
              {saving && <Loader2 size={12} className="animate-spin" />}
              {editingId ? 'Simpan Perubahan' : 'Simpan Karyawan'}
            </button>
          </div>
        </form>
      )}

      {/* Inline Bulk Upload Excel/CSV Panel */}
      {uploadOpen && canManage && (
        <div className="p-5 bg-[var(--neu-inset-bg)]/35 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-[var(--neu-text)] flex items-center gap-1.5">
              <FileSpreadsheet size={14} className="text-[var(--neu-accent)]" />
              Upload Data Karyawan (Excel / CSV)
            </h4>
            <div className="flex items-center gap-2">
              <a
                href="/api/kpi/employees/template"
                download="Template_Master_Karyawan_SPINDO.xlsx"
                className="neu-btn inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-xl"
              >
                <Download size={12} />
                <span>Template Excel</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  setUploadOpen(false);
                  resetUpload();
                }}
                className="neu-btn p-1 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] rounded-lg cursor-pointer"
                aria-label="Tutup panel upload"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Area / Gudang Default (jika kolom kosong)
              </label>
              <select
                value={uploadFallbackArea}
                disabled={lockedGudangId !== null}
                onChange={(e) => {
                  const next = e.target.value;
                  setUploadFallbackArea(next);
                  if (uploadFile) {
                    void runUploadPreview(uploadFile, uploadMode, next);
                  }
                }}
                className="neu-input w-full h-9 px-2.5 rounded-xl font-semibold disabled:opacity-60"
              >
                {renderAreaSelectOptions(uploadFallbackArea)}
              </select>
            </div>

            <div>
              <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase mb-1">
                Jika Karyawan Sudah Ada
              </label>
              <select
                value={uploadMode}
                onChange={(e) => {
                  const next = e.target.value === 'skip' ? 'skip' : 'upsert';
                  setUploadMode(next);
                  if (uploadFile) {
                    void runUploadPreview(uploadFile, next, uploadFallbackArea);
                  }
                }}
                className="neu-input w-full h-9 px-2.5 rounded-xl font-semibold"
              >
                <option value="upsert">Perbarui data (cocokkan No. Absen / Nama)</option>
                <option value="skip">Lewati (hanya tambah karyawan baru)</option>
              </select>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setUploadDragOver(true);
            }}
            onDragLeave={() => setUploadDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setUploadDragOver(false);
              handleUploadFilePicked(e.dataTransfer.files?.[0] ?? null);
            }}
            onClick={() => uploadFileRef.current?.click()}
            className={`neu-inset-sm px-4 py-4 rounded-2xl border border-dashed text-center cursor-pointer transition-all ${
              uploadDragOver
                ? 'border-[var(--neu-accent)] ring-2 ring-[var(--neu-accent-soft)]'
                : 'border-[var(--neu-divider)] hover:border-[var(--neu-accent)]'
            }`}
          >
            <input
              ref={uploadFileRef}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0] ?? null;
                e.target.value = '';
                handleUploadFilePicked(picked);
              }}
            />
            <div className="flex flex-col items-center gap-1">
              {uploadPreviewLoading ? (
                <Loader2 size={18} className="animate-spin text-[var(--neu-accent)]" />
              ) : (
                <Upload size={18} className="text-[var(--neu-accent)]" />
              )}
              <p className="text-xs font-bold text-[var(--neu-text)]">
                {uploadFile
                  ? uploadFile.name
                  : 'Klik atau seret file Excel / CSV (.xlsx, .xls, .csv) ke sini'}
              </p>
              <p className="text-[10.5px] text-[var(--neu-text-muted)]">
                Kolom: <span className="font-semibold text-[var(--neu-text-secondary)]">Nama Karyawan</span> (wajib), No. Absen, Jabatan, Department, Divisi, Area / Gudang (mendukung Office Warehouse, Gudang 3-4, Gudang 10-12, dll.), Template Default, Status
              </p>
            </div>
          </div>

          {uploadPreview && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-[var(--neu-text)]">
                  Preview ({uploadPreview.sheetName})
                </span>
                <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                  <span className="neu-inset-sm px-2 py-0.5 rounded-md text-[var(--neu-text-secondary)]">
                    Total {uploadPreview.summary.totalRows}
                  </span>
                  {uploadPreview.summary.createCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--neu-green-soft)] text-[var(--neu-green)]">
                      +{uploadPreview.summary.createCount} Baru
                    </span>
                  )}
                  {uploadPreview.summary.updateCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]">
                      {uploadPreview.summary.updateCount} Update
                    </span>
                  )}
                  {uploadPreview.summary.skipCount > 0 && (
                    <span className="neu-inset-sm px-2 py-0.5 rounded-md text-[var(--neu-text-muted)]">
                      {uploadPreview.summary.skipCount} Lewati
                    </span>
                  )}
                  {uploadPreview.summary.errorCount > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--neu-red-soft)] text-[var(--neu-red)] flex items-center gap-1">
                      <AlertTriangle size={11} />
                      {uploadPreview.summary.errorCount} Error
                    </span>
                  )}
                </div>
              </div>

              <div className="max-h-52 overflow-y-auto neu-inset-sm rounded-xl">
                <table className="w-full text-[11px] text-left">
                  <thead className="sticky top-0 bg-[var(--neu-surface)] border-b border-[var(--neu-divider)] text-[10px] font-bold uppercase text-[var(--neu-text-muted)]">
                    <tr>
                      <th className="px-2.5 py-2 w-10">#</th>
                      <th className="px-2.5 py-2">Karyawan</th>
                      <th className="px-2.5 py-2">Jabatan / Dept</th>
                      <th className="px-2.5 py-2">Area / Gudang</th>
                      <th className="px-2.5 py-2 text-right">Status Baris</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--neu-divider)]">
                    {uploadPreview.rows.map((row) => {
                      const badgeCls =
                        row.action === 'create'
                          ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)] border-[var(--neu-green)]/25'
                          : row.action === 'update'
                            ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] border-[var(--neu-accent-border)]'
                            : row.action === 'skip'
                              ? 'neu-inset-sm text-[var(--neu-text-muted)] border-transparent'
                              : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)] border-[var(--neu-red)]/25';
                      const actionLabel =
                        row.action === 'create'
                          ? 'Baru'
                          : row.action === 'update'
                            ? 'Update'
                            : row.action === 'skip'
                              ? 'Lewati'
                              : 'Error';
                      return (
                        <tr key={`${row.rowNumber}-${row.name}`} className="hover:bg-[var(--neu-row-hover)]">
                          <td className="px-2.5 py-1.5 font-mono text-[var(--neu-text-muted)]">{row.rowNumber}</td>
                          <td className="px-2.5 py-1.5">
                            <div className="font-bold text-[var(--neu-text)]">{row.name}</div>
                            {row.absentNo && (
                              <div className="text-[10px] font-mono text-[var(--neu-text-muted)]">{row.absentNo}</div>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 text-[var(--neu-text-secondary)]">
                            <div>{row.jabatan}</div>
                            <div className="text-[10px] text-[var(--neu-text-muted)]">{row.department}</div>
                          </td>
                          <td className="px-2.5 py-1.5 text-[var(--neu-text-secondary)]">
                            {row.area || 'Semua / Dept'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-bold ${badgeCls}`}>
                              {actionLabel}
                            </span>
                            {row.reason && row.action !== 'create' && row.action !== 'update' && (
                              <div className="text-[10px] text-[var(--neu-text-muted)] mt-0.5 max-w-[200px] ml-auto">
                                {row.reason}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setUploadOpen(false);
                resetUpload();
              }}
              className="neu-btn px-3 py-1.5 text-xs font-semibold rounded-xl cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleCommitUpload}
              disabled={
                !uploadFile ||
                uploadPreviewLoading ||
                uploadSubmitting ||
                !uploadPreview ||
                uploadPreview.summary.createCount + uploadPreview.summary.updateCount === 0
              }
              className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
            >
              {uploadSubmitting && <Loader2 size={12} className="animate-spin" />}
              Import{' '}
              {uploadPreview
                ? uploadPreview.summary.createCount + uploadPreview.summary.updateCount
                : 0}{' '}
              Karyawan
            </button>
          </div>
        </div>
      )}

      {/* Employee Table */}
      <div className="overflow-x-auto">
        {loading ? (
          <div className="py-12 flex items-center justify-center text-xs text-[var(--neu-text-muted)] gap-2">
            <Loader2 size={15} className="animate-spin text-[var(--neu-accent)]" />
            Memuat Master Karyawan...
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="py-10 px-6 text-center space-y-2">
            <p className="text-xs font-semibold text-[var(--neu-text-secondary)]">
              {employees.length === 0
                ? 'Belum ada data karyawan di Master Karyawan.'
                : 'Tidak ada karyawan sesuai filter gudang / pencarian.'}
            </p>
            {employees.length === 0 && canManage && (
              <p className="text-[11px] text-[var(--neu-text-muted)]">
                Klik <strong className="text-[var(--neu-text)]">Upload</strong> untuk impor massal Excel/CSV, <strong className="text-[var(--neu-text)]">Tarik dari KPI</strong>, atau <strong className="text-[var(--neu-text)]">+ Tambah Karyawan</strong>.
              </p>
            )}
          </div>
        ) : (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="bg-[var(--neu-inset-bg)]/70 text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] border-b border-[var(--neu-divider)]">
                {canManage && (
                  <th className="pl-4 pr-1 py-2.5 w-8">
                    <input
                      type="checkbox"
                      ref={(el) => {
                        if (el) el.indeterminate = someFilteredSelected;
                      }}
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      disabled={deletingBulk}
                      aria-label="Pilih semua karyawan yang tampil"
                      className="rounded border-[var(--neu-divider)] accent-[var(--neu-accent)] cursor-pointer align-middle"
                    />
                  </th>
                )}
                <th className={canManage ? 'px-3 py-2.5' : 'px-4 py-2.5'}>Karyawan</th>
                <th className="px-3 py-2.5">No. Absen</th>
                <th className="px-3 py-2.5">Jabatan</th>
                <th className="px-3 py-2.5">Area / Gudang</th>
                <th className="px-3 py-2.5">Template Default</th>
                <th className="px-3 py-2.5 text-center">Status</th>
                {canManage && <th className="px-4 py-2.5 text-right">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--neu-divider)]">
              {filteredEmployees.map((emp) => {
                const isSelected = selectedSet.has(emp.id);
                const tplName = emp.defaultTemplateId
                  ? templates.find((t) => t.id === emp.defaultTemplateId)?.name ?? 'Custom'
                  : 'Default Template';
                return (
                  <tr
                    key={emp.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-[var(--neu-accent-soft)]/50 hover:bg-[var(--neu-accent-soft)]/70' : 'hover:bg-[var(--neu-row-hover)]'
                    }`}
                  >
                    {canManage && (
                      <td className="pl-4 pr-1 py-2.5 w-8">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectOne(emp.id)}
                          disabled={deletingBulk}
                          aria-label={`Pilih ${emp.name}`}
                          className="rounded border-[var(--neu-divider)] accent-[var(--neu-accent)] cursor-pointer align-middle"
                        />
                      </td>
                    )}
                    <td className={`${canManage ? 'px-3' : 'px-4'} py-2.5 font-bold text-[var(--neu-text)]`}>
                      {emp.name}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[var(--neu-text-secondary)]">
                      {emp.absentNo || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-[var(--neu-text-secondary)]">
                      <div>{emp.jabatan}</div>
                      <div className="text-[10px] text-[var(--neu-text-muted)]">
                        {emp.department} · {emp.division}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-bold border ${getAreaBadgeClass(
                          emp.area,
                          emp.gudangIds
                        )}`}
                      >
                        {emp.area || 'Semua / Dept'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-[var(--neu-text-secondary)] max-w-[180px] truncate" title={tplName}>
                      {tplName}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        disabled={!canManage || togglingId === emp.id}
                        onClick={() => handleToggleActive(emp)}
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border transition-colors ${
                          emp.isActive
                            ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)] border-[var(--neu-green)]/25'
                            : 'neu-inset-sm text-[var(--neu-text-muted)] border-transparent'
                        } ${canManage ? 'cursor-pointer hover:opacity-80' : ''}`}
                      >
                        {togglingId === emp.id ? '...' : emp.isActive ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </td>
                    {canManage && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => openEditForm(emp)}
                          className="p-1.5 text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] hover:bg-[var(--neu-accent-soft)] rounded-lg transition-colors cursor-pointer"
                          title="Edit karyawan"
                        >
                          <Pen size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEmployee(emp)}
                          className="p-1.5 text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)] rounded-lg transition-colors cursor-pointer"
                          title="Hapus karyawan"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
