'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Timer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GUDANG_LIST } from '@/lib/gudang';
import type {
  DowntimeSupplyMonthlyComputed,
  DowntimeSupplyYearSummary,
  MachineMasterItem,
} from '@/lib/kpi-downtime-supply';
import { cn } from '@/lib/utils';
import {
  filterAssessmentsByOwner,
  fmtPctId,
  fmtPtsId,
  getScopedGudangSelectorOptions,
  parseApiJson,
  tierBadgeClass,
  type KpiAssessmentDTO,
} from './kpi-ui-helpers';
import { KpiDowntimeSupplyUploadModal } from './KpiDowntimeSupplyUploadModal';

interface DowntimeGudangRow {
  gudangId: number | null;
  gudangName: string;
  prefix: string;
  totalCount: number;
  onTimeCount: number;
  downtimeCount: number;
  totalDowntimeMinutes: number;
  achPct: number;
}

interface DowntimeMachineBreakdownRow {
  machineCode: string;
  area: string;
  gudangId: number | null;
  gudangName: string;
  totalCount: number;
  onTimeCount: number;
  downtimeCount: number;
  totalDowntimeMinutes: number;
  achPct: number;
}

interface DowntimeRecordRow {
  id: string;
  year: number;
  month: number;
  tanggal: string;
  customer: string;
  materialCode: string;
  excelArea: string;
  area: string;
  gudangId: number | null;
  orderNo: string;
  machineCode: string;
  tungguBahan: number;
  isOnTime: boolean;
}

interface DowntimeApiPayload {
  year: number;
  availableYears: number[];
  gudangId: number;
  scopeLabel: string;
  monthlyMetrics: DowntimeSupplyMonthlyComputed[];
  summary: DowntimeSupplyYearSummary;
  linkedAssessmentId: string | null;
  gudangBreakdown: DowntimeGudangRow[];
  machineBreakdown: DowntimeMachineBreakdownRow[];
  machines: (MachineMasterItem & { id: string })[];
  records: DowntimeRecordRow[];
  totalRecords: number;
  page: number;
  limit: number;
  canManage: boolean;
}

interface KpiDowntimeSupplyPanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  canManageMachines?: boolean;
  allowedGudangs?: number[] | null;
  ownerFilter?: string;
  currentUsername?: string;
  onOwnerResetToSelf?: () => void;
  onAssessmentSynced: (assessmentId: string) => void;
}

type BreakdownTab = 'gudang' | 'mesin' | 'master';

export const KpiDowntimeSupplyPanel: React.FC<KpiDowntimeSupplyPanelProps> = ({
  assessments,
  canManage,
  canManageMachines = false,
  allowedGudangs = null,
  ownerFilter,
  currentUsername,
  onOwnerResetToSelf,
  onAssessmentSynced,
}) => {
  const gudangScope = useMemo(
    () => getScopedGudangSelectorOptions(allowedGudangs),
    [allowedGudangs]
  );
  const scopedAssessments = useMemo(
    () => filterAssessmentsByOwner(assessments, ownerFilter),
    [assessments, ownerFilter]
  );
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [gudangId, setGudangId] = useState<number>(gudangScope.lockedSingleGudang ?? 0);
  const activeGudangId = gudangScope.lockedSingleGudang ?? gudangId;

  useEffect(() => {
    if (gudangScope.lockedSingleGudang && gudangId !== gudangScope.lockedSingleGudang) {
      setGudangId(gudangScope.lockedSingleGudang);
    }
  }, [gudangScope.lockedSingleGudang, gudangId]);
  const [detailMonth, setDetailMonth] = useState<number>(0);
  const [statusFilter, setStatusFilter] = useState<'all' | 'downtime' | 'ontime'>('all');
  const [areaFilter, setAreaFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<DowntimeApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('gudang');
  const [linkedAssessmentId, setLinkedAssessmentId] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Machine master editor state
  const [machineSearch, setMachineSearch] = useState('');
  const [machineModalOpen, setMachineModalOpen] = useState(false);
  const [editingMachineId, setEditingMachineId] = useState<string | null>(null);
  const [machineCodeInput, setMachineCodeInput] = useState('');
  const [machineAreaInput, setMachineAreaInput] = useState('Existing');
  const [machineGudangInput, setMachineGudangInput] = useState<number>(4);
  const [savingMachine, setSavingMachine] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  useEffect(() => {
    setLinkedAssessmentId('');
    setPage(1);
  }, [ownerFilter]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const qs = new URLSearchParams({
        year: String(year),
        gudangId: String(activeGudangId),
        status: statusFilter,
        page: String(page),
        limit: '50',
      });
      if (detailMonth >= 1 && detailMonth <= 12) qs.set('month', String(detailMonth));
      if (areaFilter) qs.set('area', areaFilter);
      if (search.trim()) qs.set('search', search.trim());
      if (ownerFilter) qs.set('owner', ownerFilter);

      const res = await fetch(`/api/kpi/downtime-supply?${qs.toString()}`, { cache: 'no-store' });
      const payload = await parseApiJson<DowntimeApiPayload & { error?: string }>(res);
      if (!res.ok) throw new Error(payload.error || 'Gagal memuat data Downtime Supply');
      const typed = payload as DowntimeApiPayload;
      setData(typed);

      const defaultAssess =
        typed.linkedAssessmentId ||
        scopedAssessments.find((a) => a.periode === typed.year)?.id ||
        scopedAssessments[0]?.id ||
        '';
      setLinkedAssessmentId((prev) => {
        if (typed.linkedAssessmentId) return typed.linkedAssessmentId;
        if (prev && scopedAssessments.some((a) => a.id === prev)) return prev;
        return defaultAssess;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data Downtime Supply');
    } finally {
      setLoading(false);
    }
  }, [year, activeGudangId, detailMonth, statusFilter, areaFilter, search, page, ownerFilter, scopedAssessments]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeMonths = useMemo(() => data?.monthlyMetrics ?? [], [data?.monthlyMetrics]);

  const chartData = useMemo(
    () =>
      activeMonths.map((m) => ({
        name: m.shortLabel,
        label: m.label,
        achPct: m.achievementPct ?? 0,
        downtimeMinutes: m.totalDowntimeMinutes,
        onTimeCount: m.onTimeCount,
        totalCount: m.totalCount,
        hasData: m.hasData,
      })),
    [activeMonths]
  );

  const availableAreas = useMemo(() => {
    const set = new Set<string>();
    for (const m of data?.machines ?? []) {
      if (m.area) set.add(m.area);
    }
    return Array.from(set).sort();
  }, [data?.machines]);

  const filteredMachines = useMemo(() => {
    const q = machineSearch.trim().toLowerCase();
    const list = data?.machines ?? [];
    if (!q) return list;
    return list.filter(
      (m) =>
        m.machineCode.toLowerCase().includes(q) ||
        m.area.toLowerCase().includes(q) ||
        `gudang ${m.gudangId}`.includes(q)
    );
  }, [data?.machines, machineSearch]);

  const handleSyncToKpi = async () => {
    if (!canManage || !linkedAssessmentId) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/kpi/downtime-supply/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year,
          gudangId: activeGudangId,
          linkedAssessmentId,
          owner: ownerFilter,
        }),
      });
      const out = await parseApiJson<{
        error?: string;
        syncedAssessment?: { id: string; employeeName: string; avgScore: number; finalGrade: string };
      }>(res);
      if (!res.ok) throw new Error(out.error || 'Gagal menyinkronkan KPI WIP Supply Rate');
      if (out.syncedAssessment) {
        showToast(
          `Disinkronkan ke KPI ${out.syncedAssessment.employeeName} (Skor Baru: ${out.syncedAssessment.avgScore} / ${out.syncedAssessment.finalGrade}).`
        );
        onAssessmentSynced(out.syncedAssessment.id);
      }
      await loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal sinkronisasi');
    } finally {
      setSyncing(false);
    }
  };

  const handleDeleteMonth = async (month: number, label: string) => {
    if (!canManage) return;
    if (!confirm(`Hapus semua data Downtime Supply bulan ${label} ${year}?`)) return;
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
        gudangId: String(activeGudangId),
      });
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/downtime-supply?${qs.toString()}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Gagal menghapus bulan');
      await loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus');
    }
  };

  const openNewMachineModal = () => {
    setEditingMachineId(null);
    setMachineCodeInput('');
    setMachineAreaInput('Existing');
    setMachineGudangInput(4);
    setMachineModalOpen(true);
  };

  const openEditMachineModal = (m: MachineMasterItem & { id: string }) => {
    setEditingMachineId(m.id);
    setMachineCodeInput(m.machineCode);
    setMachineAreaInput(m.area);
    setMachineGudangInput(m.gudangId);
    setMachineModalOpen(true);
  };

  const handleSaveMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageMachines) return;
    setSavingMachine(true);
    try {
      const res = await fetch('/api/kpi/downtime-supply/machines', {
        method: editingMachineId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingMachineId ?? undefined,
          machineCode: machineCodeInput.trim().toUpperCase(),
          area: machineAreaInput.trim(),
          gudangId: machineGudangInput,
        }),
      });
      const out = await parseApiJson<{
        error?: string;
        machine?: { machineCode?: string };
      }>(res);
      if (!res.ok) throw new Error(out.error || 'Gagal menyimpan master mesin');
      setMachineModalOpen(false);
      showToast(`Master mesin ${out.machine?.machineCode} disimpan & record terkait diperbarui.`);
      await loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan mesin');
    } finally {
      setSavingMachine(false);
    }
  };

  const handleDeleteMachine = async (m: MachineMasterItem & { id: string }) => {
    if (!canManageMachines) return;
    if (!confirm(`Hapus mesin ${m.machineCode} dari Master?`)) return;
    try {
      const res = await fetch(`/api/kpi/downtime-supply/machines?id=${m.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Gagal menghapus mesin');
      showToast(`Mesin ${m.machineCode} dihapus dari master.`);
      await loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus mesin');
    }
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.totalRecords / data.limit)) : 1;

  return (
    <div className="space-y-5">
      {toast && (
        <div className="p-3.5 rounded-2xl bg-[var(--neu-green-soft)] border border-emerald-500/30 text-[var(--neu-green)] text-xs font-bold flex items-center gap-2">
          <Check size={15} /> {toast}
        </div>
      )}

      {/* Top Controls */}
      <div className="neu-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
              Tahun
            </span>
            <select
              value={year}
              onChange={(e) => {
                setYear(Number(e.target.value));
                setPage(1);
                setDetailMonth(0);
              }}
              className="neu-input h-9 px-3 rounded-xl text-xs font-mono font-bold"
            >
              {(data?.availableYears ?? [year]).map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
              Gudang
            </span>
            <select
              value={activeGudangId}
              disabled={gudangScope.lockedSingleGudang !== null}
              onChange={(e) => {
                setGudangId(Number(e.target.value));
                setPage(1);
              }}
              className="neu-input h-9 px-3 rounded-xl text-xs font-bold disabled:opacity-80"
            >
              {gudangScope.allowAll && <option value={0}>{gudangScope.allLabel}</option>}
              {!gudangScope.allowAll && gudangScope.gudangs.length === 0 && (
                <option value={0}>{gudangScope.allLabel}</option>
              )}
              {gudangScope.gudangs.map((g) => (
                <option key={g.gudangId} value={g.gudangId}>
                  {g.name} ({g.prefix})
                </option>
              ))}
            </select>
          </div>

          {ownerFilter && currentUsername && ownerFilter !== currentUsername && (
            <span className="px-2.5 py-1 rounded-xl bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] text-[11px] font-bold">
              Data milik user: {ownerFilter}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBreakdownTab('master')}
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
          >
            <Cpu size={13} className="text-[var(--neu-accent)]" />
            Master Mesin ({data?.machines.length ?? 0})
          </button>
          <a
            href="/api/kpi/downtime-supply/template"
            download="Template_Downtime_Supply_SPINDO.xlsx"
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5"
          >
            <Download size={13} /> Template Supply
          </a>
          {canManage && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Upload size={13} /> Upload Excel Downtime Supply
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-bold flex items-center gap-2">
          <AlertCircle size={15} /> {errorMsg}
        </div>
      )}

      {loading && !data ? (
        <div className="neu-card p-12 flex flex-col items-center justify-center gap-3">
          <Loader2 size={26} className="animate-spin text-[var(--neu-accent)]" />
          <p className="text-xs text-[var(--neu-text-muted)]">Memuat data Downtime Supply...</p>
        </div>
      ) : (
        <>
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Total Transaksi Supply ({year})
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-text)] mt-1">
                  {(data?.summary.totalTransactions ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  {data?.summary.monthsWithData ?? 0} bulan terisi
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                <Timer size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  WIP Supply Rate (% On-Time)
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-green)] mt-1">
                  {fmtPctId(data?.summary.overallAchPct)}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5 font-mono">
                  {(data?.summary.totalOnTime ?? 0).toLocaleString('id-ID')} tepat waktu (0 mnt)
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-green)]">
                <CheckCircle2 size={20} />
              </div>
            </div>

            <div
              onClick={() => {
                setStatusFilter('downtime');
                setPage(1);
              }}
              className="neu-card neu-card-interactive p-4 flex items-center justify-between gap-3 cursor-pointer"
              title="Klik untuk memfilter kejadian downtime (> 0 menit)"
            >
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Total Downtime Supply
                </div>
                <div
                  className={cn(
                    'text-2xl font-extrabold font-mono mt-1',
                    (data?.summary.totalDowntimeCount ?? 0) > 0
                      ? 'text-[var(--neu-red)]'
                      : 'text-[var(--neu-green)]'
                  )}
                >
                  {(data?.summary.totalDowntimeCount ?? 0).toLocaleString('id-ID')}{' '}
                  <span className="text-xs font-bold">
                    ({(data?.summary.totalDowntimeMinutes ?? 0).toLocaleString('id-ID')} mnt)
                  </span>
                </div>
                <div className="text-[11px] text-[var(--neu-accent)] font-semibold mt-0.5">
                  Klik untuk lihat baris downtime →
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-red)]">
                <AlertTriangle size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Rata2 KPI WIP Supply Rate
                </div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-extrabold font-mono text-[var(--neu-text)]">
                    {fmtPctId(data?.summary.avgAchPct)}
                  </span>
                  {data?.summary.avgPoints !== null && data?.summary.avgPoints !== undefined && (
                    <span className="text-xs font-extrabold font-mono text-[var(--neu-accent)]">
                      ({fmtPtsId(data.summary.avgPoints, 1)} / 10 pt)
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  100%=10pt · &gt;98%=8pt · &gt;96%=6pt · ≤96%=4pt
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-amber)]">
                <RefreshCw size={18} />
              </div>
            </div>
          </div>

          {/* Chart */}
          <div className="neu-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  Grafik WIP Supply Rate (%) &amp; Menit Downtime Bulanan ({year})
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Batang biru = % Supply Tepat Waktu (Target 100%) · Garis oranye = Total Menit Tunggu Bahan
                </p>
              </div>
              <span className="neu-chip">
                {gudangId === 0 ? 'Semua Gudang' : GUDANG_LIST.find((g) => g.gudangId === gudangId)?.name}
              </span>
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 10, right: 14, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--neu-grid)" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: 'var(--neu-tick)', fontSize: 11, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    domain={[0, 105]}
                    tick={{ fill: 'var(--neu-tick)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fill: 'var(--neu-tick)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine
                    yAxisId="left"
                    y={100}
                    stroke="#16a34a"
                    strokeDasharray="4 4"
                    strokeWidth={1.4}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--neu-surface)',
                      borderColor: 'var(--neu-border)',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: 'var(--neu-text)',
                    }}
                    formatter={(val, name, item) => {
                      const p = item?.payload as {
                        hasData?: boolean;
                        onTimeCount?: number;
                        totalCount?: number;
                      };
                      if (!p?.hasData) return ['Belum ada data', String(name)];
                      if (name === 'achPct') {
                        return [`${val}% (${p.onTimeCount}/${p.totalCount} tepat waktu)`, 'WIP Supply Rate'];
                      }
                      return [`${Number(val).toLocaleString('id-ID')} menit`, 'Total Tunggu Bahan'];
                    }}
                  />
                  <Bar
                    yAxisId="left"
                    dataKey="achPct"
                    fill="var(--neu-accent)"
                    radius={[8, 8, 4, 4]}
                    maxBarSize={28}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="downtimeMinutes"
                    stroke="var(--neu-amber-bar)"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Monthly Table + Sync Bar */}
          <div className="neu-card p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[var(--neu-divider)]">
              <div className="space-y-1">
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  Rekap Bulanan &amp; Sinkronisasi ke KPI WIP Supply Rate
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Rumus:{' '}
                  <span className="font-mono font-semibold">
                    (Baris Tunggu Bahan = 0 ÷ Total Baris Supply) × 100%
                  </span>
                </p>
              </div>

              {canManage && (
                <div className="flex flex-wrap items-end gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
                      Target Karyawan KPI
                    </label>
                    <select
                      value={linkedAssessmentId}
                      onChange={(e) => setLinkedAssessmentId(e.target.value)}
                      className="neu-input h-9 px-3 rounded-xl text-xs font-bold min-w-[200px]"
                    >
                      <option value="">— Pilih Karyawan —</option>
                      {scopedAssessments.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.employeeName} ({a.periode})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={syncing || !linkedAssessmentId}
                    onClick={handleSyncToKpi}
                    className={cn(
                      'h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer',
                      (!linkedAssessmentId || syncing) && 'opacity-50 cursor-not-allowed'
                    )}
                  >
                    {syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    Sinkronkan ke KPI WIP Supply
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
              <table className="w-full text-xs">
                <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Bulan</th>
                    <th className="px-3 py-2.5 text-right">Total Supply</th>
                    <th className="px-3 py-2.5 text-right">Tepat Waktu (0 mnt)</th>
                    <th className="px-3 py-2.5 text-right">Downtime (&gt;0 mnt)</th>
                    <th className="px-3 py-2.5 text-right">Total Menit</th>
                    <th className="px-3 py-2.5 text-right">Ach%</th>
                    <th className="px-3 py-2.5 text-center">Tier &amp; Poin KPI (10%)</th>
                    {canManage && <th className="px-2 py-2.5 text-center w-12">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--neu-divider)]">
                  {activeMonths.map((m) => (
                    <tr
                      key={m.month}
                      onClick={() => {
                        if (m.hasData) {
                          setDetailMonth(m.month);
                          setPage(1);
                        }
                      }}
                      className={cn('hover:bg-[var(--neu-row-hover)]', m.hasData && 'cursor-pointer')}
                    >
                      <td className="px-3 py-2 font-extrabold text-[var(--neu-text)]">{m.label}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {m.hasData ? m.totalCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-[var(--neu-green)]">
                        {m.hasData ? m.onTimeCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-bold',
                          m.downtimeCount > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        {m.hasData ? m.downtimeCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[var(--neu-amber)] font-bold">
                        {m.hasData ? `${m.totalDowntimeMinutes.toLocaleString('id-ID')} mnt` : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-extrabold">
                        {fmtPctId(m.achievementPct)}
                      </td>
                      <td className="px-3 py-2 text-center">
                        {m.tier ? (
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-extrabold',
                              tierBadgeClass(m.tier)
                            )}
                          >
                            {m.tier} · {fmtPtsId(m.points, 1)} pt
                          </span>
                        ) : (
                          <span className="text-[var(--neu-text-muted)]">—</span>
                        )}
                      </td>
                      {canManage && (
                        <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                          {m.hasData && (
                            <button
                              type="button"
                              onClick={() => handleDeleteMonth(m.month, m.label)}
                              className="p-1.5 rounded-lg neu-btn text-[var(--neu-red)] cursor-pointer"
                              title={`Hapus data ${m.label}`}
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Breakdown + Detail Section */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Switchable Breakdown (Gudang / Top Mesin / Master Mesin CRUD) */}
            <div className="lg:col-span-5 neu-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="neu-inset-sm p-1 rounded-xl inline-flex items-center gap-1 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setBreakdownTab('gudang')}
                    className={cn(
                      'px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer',
                      breakdownTab === 'gudang'
                        ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                        : 'text-[var(--neu-text-muted)]'
                    )}
                  >
                    <Building2 size={12} /> Per Gudang
                  </button>
                  <button
                    type="button"
                    onClick={() => setBreakdownTab('mesin')}
                    className={cn(
                      'px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer',
                      breakdownTab === 'mesin'
                        ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                        : 'text-[var(--neu-text-muted)]'
                    )}
                  >
                    <Timer size={12} /> Top Mesin
                  </button>
                  <button
                    type="button"
                    onClick={() => setBreakdownTab('master')}
                    className={cn(
                      'px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer',
                      breakdownTab === 'master'
                        ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                        : 'text-[var(--neu-text-muted)]'
                    )}
                  >
                    <Cpu size={12} /> Master ({data?.machines.length ?? 0})
                  </button>
                </div>

                {breakdownTab === 'master' && canManageMachines && (
                  <button
                    type="button"
                    onClick={openNewMachineModal}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-bold neu-btn-primary flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={12} /> Tambah Mesin
                  </button>
                )}
              </div>

              {breakdownTab === 'gudang' && (
                <>
                  {(data?.gudangBreakdown.length ?? 0) === 0 ? (
                    <p className="text-xs text-[var(--neu-text-muted)] py-6 text-center">
                      Belum ada data gudang ({data?.scopeLabel}).
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
                      <table className="w-full text-[11px]">
                        <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                          <tr>
                            <th className="px-2.5 py-2 text-left">Gudang</th>
                            <th className="px-2 py-2 text-right">On-Time</th>
                            <th className="px-2 py-2 text-right">Menit</th>
                            <th className="px-2.5 py-2 text-right">Ach%</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--neu-divider)]">
                          {data?.gudangBreakdown.map((g) => (
                            <tr
                              key={g.gudangName}
                              onClick={() => g.gudangId && setGudangId(g.gudangId)}
                              className="hover:bg-[var(--neu-row-hover)] cursor-pointer"
                            >
                              <td className="px-2.5 py-2 font-bold text-[var(--neu-text)]">
                                {g.gudangName}{' '}
                                <span className="font-mono text-[10px] text-[var(--neu-text-muted)]">
                                  ({g.prefix})
                                </span>
                              </td>
                              <td className="px-2 py-2 text-right font-mono">
                                {g.onTimeCount}/{g.totalCount}
                              </td>
                              <td className="px-2 py-2 text-right font-mono text-[var(--neu-red)] font-bold">
                                {g.totalDowntimeMinutes.toLocaleString('id-ID')}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono font-extrabold">
                                {fmtPctId(g.achPct)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {breakdownTab === 'mesin' && (
                <>
                  {(data?.machineBreakdown.length ?? 0) === 0 ? (
                    <p className="text-xs text-[var(--neu-text-muted)] py-6 text-center">
                      Belum ada data downtime mesin ({data?.scopeLabel}).
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[380px]">
                      <table className="w-full text-[11px]">
                        <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                          <tr>
                            <th className="px-2.5 py-2 text-left">Mesin</th>
                            <th className="px-2 py-2 text-left">Area / Gd</th>
                            <th className="px-2 py-2 text-right">Downtime</th>
                            <th className="px-2.5 py-2 text-right">Menit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--neu-divider)]">
                          {data?.machineBreakdown.map((m) => (
                            <tr
                              key={`${m.machineCode}-${m.area}`}
                              onClick={() => {
                                setSearch(m.machineCode);
                                setPage(1);
                              }}
                              className="hover:bg-[var(--neu-row-hover)] cursor-pointer"
                            >
                              <td className="px-2.5 py-1.5 font-mono font-extrabold text-[var(--neu-accent)]">
                                {m.machineCode}
                              </td>
                              <td className="px-2 py-1.5 text-[var(--neu-text-secondary)]">
                                {m.area} · {m.gudangName}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">
                                {m.downtimeCount}/{m.totalCount}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono font-extrabold text-[var(--neu-red)]">
                                {m.totalDowntimeMinutes.toLocaleString('id-ID')} mnt
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {breakdownTab === 'master' && (
                <div className="space-y-2.5">
                  <div className="relative">
                    <Search
                      size={12}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)]"
                    />
                    <input
                      value={machineSearch}
                      onChange={(e) => setMachineSearch(e.target.value)}
                      placeholder="Cari Kode Mesin / Area / Gudang..."
                      className="neu-input h-8 w-full pl-7 pr-2.5 rounded-xl text-[11px]"
                    />
                  </div>

                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[340px]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Kode Mesin</th>
                          <th className="px-2 py-2 text-left">Area</th>
                          <th className="px-2 py-2 text-left">Gudang</th>
                          {canManageMachines && <th className="px-2 py-2 text-center w-16">Aksi</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {filteredMachines.map((m) => (
                          <tr key={m.id} className="hover:bg-[var(--neu-row-hover)]">
                            <td className="px-2.5 py-1.5 font-mono font-extrabold text-[var(--neu-accent)]">
                              {m.machineCode}
                            </td>
                            <td className="px-2 py-1.5 font-semibold">{m.area}</td>
                            <td className="px-2 py-1.5 font-mono">Gudang {m.gudangId}</td>
                            {canManageMachines && (
                              <td className="px-2 py-1.5 text-center">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditMachineModal(m)}
                                    className="p-1 rounded-md neu-btn text-[var(--neu-text-secondary)] hover:text-[var(--neu-accent)] cursor-pointer"
                                    title="Edit mesin"
                                  >
                                    <Edit3 size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMachine(m)}
                                    className="p-1 rounded-md neu-btn text-[var(--neu-red)] cursor-pointer"
                                    title="Hapus mesin"
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Right: Detail Records Table */}
            <div className="lg:col-span-7 neu-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Detail Transaksi Downtime Supply
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Menampilkan {data?.records.length ?? 0} dari {data?.totalRecords.toLocaleString('id-ID') ?? 0} baris
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value as 'all' | 'downtime' | 'ontime');
                      setPage(1);
                    }}
                    className="neu-input h-8 px-2.5 rounded-xl text-[11px] font-bold"
                  >
                    <option value="all">Semua Status</option>
                    <option value="downtime">Hanya Downtime (&gt;0 mnt)</option>
                    <option value="ontime">Hanya Tepat Waktu (0 mnt)</option>
                  </select>

                  <select
                    value={areaFilter}
                    onChange={(e) => {
                      setAreaFilter(e.target.value);
                      setPage(1);
                    }}
                    className="neu-input h-8 px-2.5 rounded-xl text-[11px] font-bold"
                  >
                    <option value="">Semua Area</option>
                    {availableAreas.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>

                  <select
                    value={detailMonth}
                    onChange={(e) => {
                      setDetailMonth(Number(e.target.value));
                      setPage(1);
                    }}
                    className="neu-input h-8 px-2.5 rounded-xl text-[11px] font-bold"
                  >
                    <option value={0}>Semua Bulan</option>
                    {activeMonths
                      .filter((m) => m.hasData)
                      .map((m) => (
                        <option key={m.month} value={m.month}>
                          {m.label}
                        </option>
                      ))}
                  </select>

                  <div className="relative">
                    <Search
                      size={12}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)]"
                    />
                    <input
                      value={search}
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Cari Customer / Order / Mesin..."
                      className="neu-input h-8 pl-7 pr-2.5 rounded-xl text-[11px] w-44"
                    />
                  </div>
                </div>
              </div>

              {(data?.records.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                  Belum ada data Downtime Supply. Klik <strong>Upload Excel Downtime Supply</strong> untuk mengimpor.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[380px]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Tanggal</th>
                          <th className="px-2.5 py-2 text-left">Customer</th>
                          <th className="px-2.5 py-2 text-left">Kode Material</th>
                          <th className="px-2.5 py-2 text-left">Order</th>
                          <th className="px-2.5 py-2 text-left">Mesin</th>
                          <th className="px-2.5 py-2 text-left">Area / Gudang</th>
                          <th className="px-2.5 py-2 text-right">Tunggu</th>
                          <th className="px-2.5 py-2 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {data?.records.map((r) => (
                          <tr
                            key={r.id}
                            className={cn(
                              'hover:bg-[var(--neu-row-hover)]',
                              !r.isOnTime && 'bg-rose-500/5'
                            )}
                          >
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{r.tanggal}</td>
                            <td className="px-2.5 py-1.5 font-semibold max-w-[140px] truncate" title={r.customer}>
                              {r.customer || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono">{r.materialCode || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono">{r.orderNo || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono font-bold text-[var(--neu-accent)]">
                              {r.machineCode || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 whitespace-nowrap">
                              <span className="font-semibold">{r.area || '—'}</span>
                              {r.gudangId && (
                                <span className="ml-1 text-[10px] font-mono text-[var(--neu-text-muted)]">
                                  (G{r.gudangId})
                                </span>
                              )}
                            </td>
                            <td
                              className={cn(
                                'px-2.5 py-1.5 text-right font-mono font-extrabold whitespace-nowrap',
                                r.isOnTime ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
                              )}
                            >
                              {r.tungguBahan} mnt
                            </td>
                            <td className="px-2.5 py-1.5 text-center">
                              <span
                                className={cn(
                                  'px-2 py-0.5 rounded text-[10px] font-extrabold whitespace-nowrap',
                                  r.isOnTime
                                    ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                                    : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                                )}
                              >
                                {r.isOnTime ? 'Tepat Waktu' : 'Downtime'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {totalPages > 1 && (
                    <div className="flex items-center justify-between text-[11px] pt-1">
                      <span className="text-[var(--neu-text-muted)]">
                        Halaman {page} dari {totalPages}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="p-1.5 rounded-lg neu-btn disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronLeft size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={page >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          className="p-1.5 rounded-lg neu-btn disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronRight size={13} />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}

      {/* Upload Modal */}
      {canManage && (
        <KpiDowntimeSupplyUploadModal
          open={uploadOpen}
          onClose={() => setUploadOpen(false)}
          onImported={(importedYear) => {
            if (importedYear && importedYear !== year) setYear(importedYear);
            if (ownerFilter && currentUsername && ownerFilter !== currentUsername) {
              onOwnerResetToSelf?.();
            } else {
              void loadData();
            }
          }}
        />
      )}

      {/* Add/Edit Master Machine Modal */}
      {canManageMachines && machineModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
          <div className="absolute inset-0" onClick={() => setMachineModalOpen(false)} />
          <form
            onSubmit={handleSaveMachine}
            className="relative w-full max-w-sm neu-float p-5 space-y-4 z-10"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-[var(--neu-text)]">
                {editingMachineId ? 'Edit Master Mesin' : 'Tambah Master Mesin'}
              </h4>
              <button
                type="button"
                onClick={() => setMachineModalOpen(false)}
                className="p-1.5 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[10.5px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
                  Kode Mesin *
                </label>
                <input
                  required
                  value={machineCodeInput}
                  onChange={(e) => setMachineCodeInput(e.target.value.toUpperCase())}
                  placeholder="Mis. CUTP-506"
                  className="neu-input w-full h-9 px-3 rounded-xl font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
                  Area *
                </label>
                <input
                  required
                  value={machineAreaInput}
                  onChange={(e) => setMachineAreaInput(e.target.value)}
                  placeholder="Mis. Exspansi"
                  className="neu-input w-full h-9 px-3 rounded-xl font-bold"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
                  Gudang *
                </label>
                <select
                  value={machineGudangInput}
                  onChange={(e) => setMachineGudangInput(Number(e.target.value))}
                  className="neu-input w-full h-9 px-3 rounded-xl font-bold"
                >
                  {GUDANG_LIST.map((g) => (
                    <option key={g.gudangId} value={g.gudangId}>
                      {g.name} ({g.prefix})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMachineModalOpen(false)}
                className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingMachine}
                className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
              >
                {savingMachine && <Loader2 size={13} className="animate-spin" />}
                Simpan Mesin
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
