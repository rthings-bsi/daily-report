'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { gudangFromSloc, GUDANG_LIST } from '@/lib/gudang';
import type {
  PickStageFailReason,
  PickStageMonthlyComputed,
  PickStageSlocBreakdown,
  PickStageYearSummary,
} from '@/lib/kpi-pick-stage';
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
import { KpiPickStageUploadModal } from './KpiPickStageUploadModal';

interface PickStageGudangRow {
  gudangId: number | null;
  gudangName: string;
  prefix: string;
  totalCount: number;
  accurateCount: number;
  inaccurateCount: number;
  achPct: number;
}

interface PickStageRecordRow {
  id: string;
  year: number;
  month: number;
  postDate: string;
  plant: string;
  sloc: string;
  gudangId: number | null;
  labelId: string;
  labelType: string;
  pickingBy: string;
  pickingDate: string;
  deliveryNo: string;
  customer: string;
  material: string;
  lengthVal: number;
  pickingQty: number;
  platNo: string;
  shipmentNo: string;
  hasLabelId: boolean;
  isSlocValid: boolean;
  isAccurate: boolean;
  failReason: PickStageFailReason;
}

interface PickStageApiPayload {
  year: number;
  availableYears: number[];
  gudangId: number;
  scopeLabel: string;
  pickingSlocs: string[];
  detectedSlocs: string[];
  monthlyMetrics: PickStageMonthlyComputed[];
  summary: PickStageYearSummary;
  linkedAssessmentId: string | null;
  gudangBreakdown: PickStageGudangRow[];
  slocBreakdown: PickStageSlocBreakdown[];
  records: PickStageRecordRow[];
  totalRecords: number;
  page: number;
  limit: number;
  canManage: boolean;
}

interface KpiPickStagePanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  canManageSettings?: boolean;
  allowedGudangs?: number[] | null;
  ownerFilter?: string;
  currentUsername?: string;
  onOwnerResetToSelf?: () => void;
  onAssessmentSynced: (assessmentId: string) => void;
}

type StatusFilter = 'all' | 'accurate' | 'inaccurate' | 'no_label' | 'wrong_sloc';

export const KpiPickStagePanel: React.FC<KpiPickStagePanelProps> = ({
  assessments,
  canManage,
  canManageSettings = false,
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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [slocFilter, setSlocFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PickStageApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftSlocs, setDraftSlocs] = useState<string[]>([]);
  const [slocInput, setSlocInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsErr, setSettingsErr] = useState<string | null>(null);

  const [linkedAssessmentId, setLinkedAssessmentId] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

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
      if (slocFilter) qs.set('sloc', slocFilter);
      if (search.trim()) qs.set('search', search.trim());
      if (ownerFilter) qs.set('owner', ownerFilter);

      const res = await fetch(`/api/kpi/pick-stage?${qs.toString()}`, { cache: 'no-store' });
      const payload = await parseApiJson<PickStageApiPayload & { error?: string }>(res);
      if (!res.ok) throw new Error(payload.error || 'Gagal memuat data Pick & Stage');
      setData(payload);

      const defaultAssess =
        payload.linkedAssessmentId ||
        scopedAssessments.find((a) => a.periode === payload.year)?.id ||
        scopedAssessments[0]?.id ||
        '';
      setLinkedAssessmentId((prev) => {
        if (payload.linkedAssessmentId) return payload.linkedAssessmentId;
        if (prev && scopedAssessments.some((a) => a.id === prev)) return prev;
        return defaultAssess;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data Pick & Stage');
    } finally {
      setLoading(false);
    }
  }, [year, activeGudangId, detailMonth, statusFilter, slocFilter, search, page, ownerFilter, scopedAssessments]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeMonths = useMemo(() => data?.monthlyMetrics ?? [], [data?.monthlyMetrics]);
  const pickingSlocs = useMemo(() => data?.pickingSlocs ?? ['5M18'], [data?.pickingSlocs]);

  const chartData = useMemo(
    () =>
      activeMonths.map((m) => ({
        name: m.shortLabel,
        label: m.label,
        achPct: m.achievementPct ?? 0,
        accurateCount: m.accurateCount,
        totalCount: m.totalCount,
        hasData: m.hasData,
      })),
    [activeMonths]
  );

  const openSettingsModal = () => {
    setDraftSlocs([...pickingSlocs]);
    setSlocInput('');
    setSettingsErr(null);
    setSettingsOpen(true);
  };

  const addDraftSlocs = (raw: string) => {
    const tokens = raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (tokens.length === 0) return;
    setDraftSlocs((prev) => Array.from(new Set([...prev, ...tokens])).sort());
  };

  const handleSaveSettings = async () => {
    if (!canManageSettings) return;
    if (draftSlocs.length === 0) {
      setSettingsErr('Minimal 1 SLoc Picking harus diisi.');
      return;
    }
    setSavingSettings(true);
    setSettingsErr(null);
    try {
      const res = await fetch('/api/kpi/pick-stage/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slocs: draftSlocs }),
      });
      const out = await parseApiJson<{
        error?: string;
        slocs?: string[];
        recalculatedAccurate?: number;
        recalculatedNoLabel?: number;
        recalculatedWrongSloc?: number;
        syncedAssessments?: string[];
      }>(res);
      if (!res.ok) throw new Error(out.error || 'Gagal menyimpan pengaturan SLoc Picking');

      setSettingsOpen(false);
      setToast(
        `SLoc Picking diperbarui (${(out.slocs ?? draftSlocs).join(', ')}). Hitung ulang: ${
          out.recalculatedAccurate ?? 0
        } OK · ${out.recalculatedNoLabel ?? 0} Desktop · ${out.recalculatedWrongSloc ?? 0} Salah SLoc.`
      );
      setTimeout(() => setToast(null), 5000);
      if (out.syncedAssessments && out.syncedAssessments.length > 0 && linkedAssessmentId) {
        onAssessmentSynced(linkedAssessmentId);
      }
      await loadData();
    } catch (err) {
      setSettingsErr(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSyncToKpi = async () => {
    if (!canManage || !linkedAssessmentId) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/kpi/pick-stage/sync', {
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
      if (!res.ok) throw new Error(out.error || 'Gagal menyinkronkan KPI Pick & Stage');
      if (out.syncedAssessment) {
        setToast(
          `Disinkronkan ke KPI ${out.syncedAssessment.employeeName} (Skor Baru: ${out.syncedAssessment.avgScore} / ${out.syncedAssessment.finalGrade}).`
        );
        setTimeout(() => setToast(null), 4500);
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
    if (!confirm(`Hapus semua data Pick & Stage bulan ${label} ${year}?`)) return;
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
        gudangId: String(activeGudangId),
      });
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/pick-stage?${qs.toString()}`, {
        method: 'DELETE',
      });
      const out = await parseApiJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(out.error || 'Gagal menghapus bulan');
      await loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus');
    }
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.totalRecords / data.limit)) : 1;
  const undetectedConfiguredSuggestions = (data?.detectedSlocs ?? []).filter(
    (s) => s && !draftSlocs.includes(s)
  );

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
            onClick={openSettingsModal}
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
            title="Atur daftar SLoc Picking untuk validasi Label ID + SLoc"
          >
            <Settings2 size={13} className="text-[var(--neu-accent)]" />
            SLoc Picking ({pickingSlocs.length})
          </button>
          <a
            href="/api/kpi/pick-stage/template"
            download="Template_Pick_Stage_SPINDO.xlsx"
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5"
          >
            <Download size={13} /> Template Picking
          </a>
          {canManage && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Upload size={13} /> Upload / Paste Picking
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
          <p className="text-xs text-[var(--neu-text-muted)]">Memuat data Pick &amp; Stage...</p>
        </div>
      ) : (
        <>
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Total Picking ({year})
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-text)] mt-1">
                  {(data?.summary.totalTransactions ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  {data?.summary.monthsWithData ?? 0} bulan terisi · Picking: {pickingSlocs.join(', ')}
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                <ClipboardCheck size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Akurasi Pick &amp; Stage
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-green)] mt-1">
                  {fmtPctId(data?.summary.overallAchPct)}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5 font-mono">
                  {(data?.summary.totalAccurate ?? 0).toLocaleString('id-ID')} ada Label ID &amp; SLoc sesuai
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-green)]">
                <CheckCircle2 size={20} />
              </div>
            </div>

            <div
              onClick={() => {
                setStatusFilter('inaccurate');
                setPage(1);
              }}
              className="neu-card neu-card-interactive p-4 flex items-center justify-between gap-3 cursor-pointer"
              title="Klik untuk memfilter transaksi gagal (Desktop / Salah SLoc)"
            >
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Gagal Picking (Error)
                </div>
                <div
                  className={cn(
                    'text-2xl font-extrabold font-mono mt-1',
                    (data?.summary.totalInaccurate ?? 0) > 0
                      ? 'text-[var(--neu-red)]'
                      : 'text-[var(--neu-green)]'
                  )}
                >
                  {(data?.summary.totalInaccurate ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5 font-mono">
                  {(data?.summary.totalNoLabel ?? 0).toLocaleString('id-ID')} Desktop ·{' '}
                  {(data?.summary.totalWrongSloc ?? 0).toLocaleString('id-ID')} Salah SLoc
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-red)]">
                <AlertTriangle size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Rata2 KPI Pick &amp; Stage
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
                  Persentase Akurasi Pick &amp; Stage Bulanan ({year})
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Target Very Good = 100% (10 poin) — seluruh transaksi wajib punya Label ID (bukan desktop) &amp; SLoc Picking ({pickingSlocs.join(', ')})
                </p>
              </div>
              <span className="neu-chip">
                {gudangId === 0 ? 'Semua Gudang' : GUDANG_LIST.find((g) => g.gudangId === gudangId)?.name}
              </span>
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 14, left: -14, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--neu-grid)" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: 'var(--neu-tick)', fontSize: 11, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 105]}
                    tick={{ fill: 'var(--neu-tick)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <ReferenceLine y={100} stroke="#16a34a" strokeDasharray="4 4" strokeWidth={1.4} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--neu-surface)',
                      borderColor: 'var(--neu-border)',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: 'var(--neu-text)',
                    }}
                    formatter={(val, _name, item) => {
                      const p = item?.payload as {
                        hasData?: boolean;
                        accurateCount?: number;
                        totalCount?: number;
                      };
                      if (!p?.hasData) return ['Belum ada data', 'Pick & Stage'];
                      return [`${val}% (${p.accurateCount}/${p.totalCount} OK)`, 'Akurasi Picking'];
                    }}
                  />
                  <Bar dataKey="achPct" radius={[8, 8, 4, 4]} maxBarSize={32}>
                    {chartData.map((entry, idx) => {
                      let fill = 'var(--neu-track)';
                      if (entry.hasData) {
                        fill =
                          entry.achPct >= 100
                            ? 'var(--neu-green-bar)'
                            : entry.achPct > 96
                              ? 'var(--neu-amber)'
                              : 'var(--neu-red-bar)';
                      }
                      return <Cell key={`ps-${idx}`} fill={fill} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Monthly Table + Sync Bar */}
          <div className="neu-card p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[var(--neu-divider)]">
              <div className="space-y-1">
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  Rekap Bulanan &amp; Sinkronisasi ke KPI Pick and Stage Accuracy Rate
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Rumus: <span className="font-mono font-semibold">(Label ID terisi &amp; SLoc Picking sesuai ÷ Total Picking) × 100%</span>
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
                    Sinkronkan ke KPI Pick &amp; Stage
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
              <table className="w-full text-xs">
                <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Bulan</th>
                    <th className="px-3 py-2.5 text-right">Total Picking</th>
                    <th className="px-3 py-2.5 text-right">Sesuai (OK)</th>
                    <th className="px-3 py-2.5 text-right">Desktop (No Label)</th>
                    <th className="px-3 py-2.5 text-right">Salah SLoc</th>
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
                        {m.hasData ? m.accurateCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-bold',
                          m.noLabelCount > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        {m.hasData ? m.noLabelCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-bold',
                          m.wrongSlocCount > 0 ? 'text-[var(--neu-amber)]' : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        {m.hasData ? m.wrongSlocCount.toLocaleString('id-ID') : '—'}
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
                        <td
                          className="px-2 py-2 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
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

          {/* SLoc Breakdown + Detail Picking Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 neu-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin size={16} className="text-[var(--neu-accent)]" />
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Breakdown per SLoc ({data?.scopeLabel ?? year})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={openSettingsModal}
                  className="p-1.5 rounded-lg neu-btn text-[var(--neu-accent)] cursor-pointer"
                  title="Atur SLoc Picking"
                >
                  <Settings2 size={13} />
                </button>
              </div>

              {(data?.slocBreakdown.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-6 text-center">
                  Belum ada data SLoc Picking.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[380px]">
                  <table className="w-full text-[11px]">
                    <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                      <tr>
                        <th className="px-2.5 py-2 text-left">SLoc / Gudang</th>
                        <th className="px-2 py-2 text-right">OK / Total</th>
                        <th className="px-2.5 py-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--neu-divider)]">
                      {data?.slocBreakdown.map((s) => {
                        const filterVal = s.sloc || '__EMPTY__';
                        return (
                          <tr
                            key={s.sloc || '__EMPTY__'}
                            onClick={() => {
                              setSlocFilter((prev) => (prev === filterVal ? '' : filterVal));
                              setPage(1);
                            }}
                            className={cn(
                              'hover:bg-[var(--neu-row-hover)] cursor-pointer',
                              slocFilter === filterVal && 'bg-[var(--neu-accent-soft)]'
                            )}
                          >
                            <td className="px-2.5 py-2 font-bold text-[var(--neu-text)]">
                              <span className="font-mono">{s.sloc || '(SLoc Kosong)'}</span>{' '}
                              <span className="text-[10px] text-[var(--neu-text-muted)]">
                                ({s.gudangName})
                              </span>
                            </td>
                            <td className="px-2 py-2 text-right font-mono font-bold whitespace-nowrap">
                              <span className="text-[var(--neu-green)]">
                                {s.accurateCount.toLocaleString('id-ID')}
                              </span>
                              {' / '}
                              {s.totalCount.toLocaleString('id-ID')}
                            </td>
                            <td className="px-2.5 py-2 text-center">
                              <span
                                className={cn(
                                  'px-2 py-0.5 rounded text-[10px] font-extrabold',
                                  s.isConfiguredPicking
                                    ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                                    : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                                )}
                              >
                                {s.isConfiguredPicking ? 'Picking' : 'Non-Picking'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="lg:col-span-8 neu-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Detail Transaksi Picking
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Menampilkan {data?.records.length ?? 0} dari{' '}
                    {data?.totalRecords.toLocaleString('id-ID') ?? 0} transaksi
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {slocFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setSlocFilter('');
                        setPage(1);
                      }}
                      className="h-8 px-2.5 rounded-xl neu-btn text-[11px] font-mono font-bold text-[var(--neu-accent)] flex items-center gap-1 cursor-pointer"
                    >
                      SLoc: {slocFilter === '__EMPTY__' ? '(Kosong)' : slocFilter} <X size={11} />
                    </button>
                  )}

                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value as StatusFilter);
                      setPage(1);
                    }}
                    className="neu-input h-8 px-2.5 rounded-xl text-[11px] font-bold"
                  >
                    <option value="all">Semua Status</option>
                    <option value="inaccurate">Semua Gagal (Desktop + Salah SLoc)</option>
                    <option value="no_label">Desktop (Label ID Kosong)</option>
                    <option value="wrong_sloc">Salah SLoc</option>
                    <option value="accurate">Sesuai (OK)</option>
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
                      placeholder="Cari Label ID / DO / Customer..."
                      className="neu-input h-8 pl-7 pr-2.5 rounded-xl text-[11px] w-48"
                    />
                  </div>
                </div>
              </div>

              {(data?.records.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                  Belum ada data Picking. Klik <strong>Upload / Paste Picking</strong> untuk mengimpor.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[380px]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Actual GI Date</th>
                          <th className="px-2.5 py-2 text-left">SLoc</th>
                          <th className="px-2.5 py-2 text-left">Label ID / Type</th>
                          <th className="px-2.5 py-2 text-left">Picking By / Date</th>
                          <th className="px-2.5 py-2 text-left">Delivery</th>
                          <th className="px-2.5 py-2 text-left">Customer</th>
                          <th className="px-2.5 py-2 text-left">Material</th>
                          <th className="px-2.5 py-2 text-right">Length / Qty</th>
                          <th className="px-2.5 py-2 text-left">Plat No / Shipment</th>
                          <th className="px-2.5 py-2 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {data?.records.map((r) => (
                          <tr
                            key={r.id}
                            className={cn(
                              'hover:bg-[var(--neu-row-hover)]',
                              r.failReason === 'no_label' && 'bg-rose-500/5',
                              r.failReason === 'wrong_sloc' && 'bg-amber-500/5'
                            )}
                          >
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{r.postDate}</td>
                            <td className="px-2.5 py-1.5 font-mono font-bold text-[var(--neu-accent)] whitespace-nowrap">
                              {r.sloc || <span className="text-[var(--neu-text-muted)]">(kosong)</span>}
                              {r.gudangId && (
                                <span className="ml-1 text-[9.5px] text-[var(--neu-text-muted)]">
                                  (G{r.gudangId})
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                              {r.labelId ? (
                                <div>
                                  <span className="font-bold text-[var(--neu-text)]">{r.labelId}</span>
                                  {r.labelType && (
                                    <span className="ml-1 text-[10px] text-[var(--neu-text-muted)]">
                                      ({r.labelType})
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[var(--neu-red)] italic font-semibold">
                                  (kosong · Desktop)
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                              <div>{r.pickingBy || '—'}</div>
                              {r.pickingDate && (
                                <div className="text-[10px] text-[var(--neu-text-muted)]">
                                  {r.pickingDate}
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                              {r.deliveryNo || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 max-w-[160px] truncate text-[var(--neu-text)]">
                              {r.customer || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                              {r.material || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono whitespace-nowrap">
                              <div>{r.pickingQty.toLocaleString('id-ID')}</div>
                              <div className="text-[10px] text-[var(--neu-text-muted)]">
                                L: {r.lengthVal.toLocaleString('id-ID')}
                              </div>
                            </td>
                            <td className="px-2.5 py-1.5 max-w-[140px] truncate text-[var(--neu-text-secondary)]">
                              <div>{r.platNo || '—'}</div>
                              {r.shipmentNo && (
                                <div className="text-[10px] font-mono text-[var(--neu-text-muted)]">
                                  {r.shipmentNo}
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                              {r.failReason === 'ok' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-[var(--neu-green-soft)] text-[var(--neu-green)]">
                                  OK
                                </span>
                              ) : r.failReason === 'no_label' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-[var(--neu-red-soft)] text-[var(--neu-red)]">
                                  Desktop
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]">
                                  Salah SLoc
                                </span>
                              )}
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
        <KpiPickStageUploadModal
          open={uploadOpen}
          pickingSlocs={pickingSlocs}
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

      {/* Picking SLoc Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]">
          <div className="absolute inset-0" onClick={() => setSettingsOpen(false)} />
          <div className="relative w-full max-w-md neu-float p-5 space-y-4 z-10">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center">
                  <Settings2 size={17} />
                </span>
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Pengaturan SLoc Picking
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    SLoc di bawah dianggap sah jika transaksi juga memiliki Label ID
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1.5 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                SLoc Picking Terdaftar ({draftSlocs.length})
              </div>
              {draftSlocs.length === 0 ? (
                <p className="text-xs text-[var(--neu-red)] font-semibold">
                  Belum ada SLoc dipilih.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {draftSlocs.map((code) => {
                    const gid = gudangFromSloc(code);
                    return (
                      <span
                        key={code}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[var(--neu-green-soft)] text-[var(--neu-green)] text-xs font-mono font-extrabold"
                      >
                        {code}
                        {gid && <span className="opacity-75 text-[10px]">· G{gid}</span>}
                        {canManageSettings && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftSlocs((prev) => prev.filter((item) => item !== code))
                            }
                            className="hover:opacity-75 cursor-pointer"
                            aria-label={`Hapus ${code}`}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {canManageSettings && (
              <>
                <div className="flex items-center gap-2">
                  <input
                    value={slocInput}
                    onChange={(e) => setSlocInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addDraftSlocs(slocInput);
                        setSlocInput('');
                      }
                    }}
                    placeholder="Tambah SLoc (mis. 5E09, 5M18)..."
                    className="neu-input flex-1 h-9 px-3 rounded-xl text-xs font-mono font-bold uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      addDraftSlocs(slocInput);
                      setSlocInput('');
                    }}
                    className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={13} /> Tambah
                  </button>
                </div>

                {undetectedConfiguredSuggestions.length > 0 && (
                  <div className="p-3 rounded-xl neu-inset-sm space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                      SLoc Terdeteksi di Data (Klik untuk Tambah):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {undetectedConfiguredSuggestions.map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => addDraftSlocs(code)}
                          className="px-2 py-0.5 rounded-lg neu-btn text-[11px] font-mono font-bold cursor-pointer"
                        >
                          + {code}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {settingsErr && (
              <div className="p-2.5 rounded-xl bg-[var(--neu-red-soft)] text-[var(--neu-red)] text-xs font-bold">
                {settingsErr}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="h-9 px-4 rounded-xl text-xs font-bold neu-btn cursor-pointer"
              >
                Tutup
              </button>
              {canManageSettings && (
                <button
                  type="button"
                  disabled={savingSettings || draftSlocs.length === 0}
                  onClick={handleSaveSettings}
                  className={cn(
                    'h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer',
                    (savingSettings || draftSlocs.length === 0) && 'opacity-50 cursor-not-allowed'
                  )}
                >
                  {savingSettings && <Loader2 size={13} className="animate-spin" />}
                  Simpan &amp; Hitung Ulang
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
