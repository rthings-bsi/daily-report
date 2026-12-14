'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GUDANG_LIST } from '@/lib/gudang';
import type {
  ChangeBatchMonthlyComputed,
  ChangeBatchYearSummary,
} from '@/lib/kpi-change-batch';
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
import { KpiChangeBatchUploadModal } from './KpiChangeBatchUploadModal';

interface ChangeBatchGudangRow {
  gudangId: number | null;
  gudangName: string;
  prefix: string;
  totalCount: number;
  changeBatchCount: number;
  changeGradeCount: number;
  achPct: number;
}

interface ChangeBatchRecordRow {
  id: string;
  year: number;
  month: number;
  postDate: string;
  matDoc: string;
  material: string;
  sloc: string;
  gudangId: number | null;
  unlPoint: string;
  fromBatch: string;
  toBatch: string;
  qtyPcs: number;
  qtyKg: number;
  changeType: string;
  isChangeBatch: boolean;
  reasonText: string;
  userName: string;
  enteredAt: string;
}

interface ChangeBatchApiPayload {
  year: number;
  availableYears: number[];
  gudangId: number;
  scopeLabel: string;
  monthlyMetrics: ChangeBatchMonthlyComputed[];
  summary: ChangeBatchYearSummary;
  linkedAssessmentId: string | null;
  gudangBreakdown: ChangeBatchGudangRow[];
  records: ChangeBatchRecordRow[];
  totalRecords: number;
  page: number;
  limit: number;
  canManage: boolean;
}

interface KpiChangeBatchPanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  allowedGudangs?: number[] | null;
  ownerFilter?: string;
  currentUsername?: string;
  onOwnerResetToSelf?: () => void;
  onAssessmentSynced: (assessmentId: string) => void;
}

export const KpiChangeBatchPanel: React.FC<KpiChangeBatchPanelProps> = ({
  assessments,
  canManage,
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
  const [statusFilter, setStatusFilter] = useState<'all' | 'change_batch' | 'change_grade'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<ChangeBatchApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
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
      if (search.trim()) qs.set('search', search.trim());
      if (ownerFilter) qs.set('owner', ownerFilter);

      const res = await fetch(`/api/kpi/change-batch?${qs.toString()}`, { cache: 'no-store' });
      const payload = await parseApiJson<ChangeBatchApiPayload & { error?: string }>(res);
      if (!res.ok) throw new Error(payload.error || 'Gagal memuat data Change Batch');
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
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data Change Batch');
    } finally {
      setLoading(false);
    }
  }, [year, activeGudangId, detailMonth, statusFilter, search, page, ownerFilter, scopedAssessments]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeMonths = useMemo(() => data?.monthlyMetrics ?? [], [data?.monthlyMetrics]);

  const chartData = useMemo(
    () =>
      activeMonths.map((m) => ({
        name: m.shortLabel,
        label: m.label,
        changeGradeCount: m.changeGradeCount,
        changeBatchCount: m.changeBatchCount,
        totalCount: m.totalCount,
        achPct: m.achievementPct ?? 0,
        points: m.points,
        hasData: m.hasData,
      })),
    [activeMonths]
  );

  const handleSyncToKpi = async () => {
    if (!canManage || !linkedAssessmentId) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/kpi/change-batch/sync', {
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
      if (!res.ok) throw new Error(out.error || 'Gagal menyinkronkan KPI Change Batch');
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
    if (!confirm(`Hapus semua data Change Batch bulan ${label} ${year}?`)) return;
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
        gudangId: String(activeGudangId),
      });
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/change-batch?${qs.toString()}`, {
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
          <a
            href="/api/kpi/change-batch/template"
            download="Template_Change_Batch_SPINDO.xlsx"
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5"
          >
            <Download size={13} /> Template MB51 309
          </a>
          {canManage && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Upload size={13} /> Upload Excel MB51 (309)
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
          <p className="text-xs text-[var(--neu-text-muted)]">Memuat data Change Batch (309)...</p>
        </div>
      ) : (
        <>
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Total Pasangan 309 ({year})
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-text)] mt-1">
                  {(data?.summary.totalTransactions ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  {data?.summary.monthsWithData ?? 0} bulan terisi
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                <ArrowLeftRight size={20} />
              </div>
            </div>

            <div
              onClick={() => {
                setStatusFilter('change_batch');
                setPage(1);
              }}
              className="neu-card neu-card-interactive p-4 flex items-center justify-between gap-3 cursor-pointer"
              title="Klik untuk memfilter temuan Full Change Batch (Error)"
            >
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Change Batch (Error)
                </div>
                <div
                  className={cn(
                    'text-2xl font-extrabold font-mono mt-1',
                    (data?.summary.totalChangeBatch ?? 0) > 0
                      ? 'text-[var(--neu-red)]'
                      : 'text-[var(--neu-green)]'
                  )}
                >
                  {(data?.summary.totalChangeBatch ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5 font-mono">
                  Rate: {fmtPctId(data?.summary.overallErrorRatePct)} · klik filter →
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-red)]">
                <AlertTriangle size={20} />
              </div>
            </div>

            <div
              onClick={() => {
                setStatusFilter('change_grade');
                setPage(1);
              }}
              className="neu-card neu-card-interactive p-4 flex items-center justify-between gap-3 cursor-pointer"
              title="Klik untuk memfilter transaksi Change Grade (bukan error)"
            >
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Change Grade (Bukan Error)
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-green)] mt-1">
                  {(data?.summary.totalChangeGrade ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Hanya ubah huruf grade akhir · klik →
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-green)]">
                <CheckCircle2 size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Rata2 KPI Change Batch
                </div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-extrabold font-mono text-[var(--neu-text)]">
                    {fmtPctId(data?.summary.avgAchPct)}
                  </span>
                  {data?.summary.avgPoints !== null && data?.summary.avgPoints !== undefined && (
                    <span className="text-xs font-extrabold font-mono text-[var(--neu-accent)]">
                      ({fmtPtsId(data.summary.avgPoints, 1)} / 20 pt)
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Target: 0% = 20 pt · &gt;0% = 8 pt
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
                  Tren Transaksi 309: Change Grade (OK) vs Change Batch (Error) ({year})
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Target KPI = 0 Change Batch (0% error → 20 poin); perubahan huruf grade saja tidak dihitung error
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
                    allowDecimals={false}
                    tick={{ fill: 'var(--neu-tick)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--neu-surface)',
                      borderColor: 'var(--neu-border)',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: 'var(--neu-text)',
                    }}
                    labelFormatter={(_lbl, items) => {
                      const p = items?.[0]?.payload as
                        | {
                            label?: string;
                            hasData?: boolean;
                            achPct?: number;
                            points?: number | null;
                          }
                        | undefined;
                      if (!p) return '';
                      if (!p.hasData) return `${p.label} — Belum ada data`;
                      return `${p.label} · Ach ${p.achPct}% (${p.points ?? 0} pt)`;
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="changeGradeCount"
                    name="Change Grade (OK)"
                    fill="var(--neu-green-bar)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={24}
                  />
                  <Bar
                    dataKey="changeBatchCount"
                    name="Change Batch (Error)"
                    fill="var(--neu-red-bar)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={24}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Monthly Table + Sync Bar */}
          <div className="neu-card p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[var(--neu-divider)]">
              <div className="space-y-1">
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  Rekap Bulanan &amp; Sinkronisasi ke KPI Change Batch Accuracy Rate
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Aturan: <span className="font-mono font-semibold">Full Batch berubah = Error · Huruf Grade saja berubah = Bukan Error</span>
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
                    Sinkronkan ke Scorecard KPI
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
              <table className="w-full text-xs">
                <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Bulan</th>
                    <th className="px-3 py-2.5 text-right">Total 309</th>
                    <th className="px-3 py-2.5 text-right">Change Batch (Error)</th>
                    <th className="px-3 py-2.5 text-right">Change Grade (OK)</th>
                    <th className="px-3 py-2.5 text-right">Ach%</th>
                    <th className="px-3 py-2.5 text-center">Tier &amp; Poin KPI (20%)</th>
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
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-bold',
                          m.changeBatchCount > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-green)]'
                        )}
                      >
                        {m.hasData ? m.changeBatchCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-[var(--neu-green)]">
                        {m.hasData ? m.changeGradeCount.toLocaleString('id-ID') : '—'}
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

          {/* Gudang Breakdown + Detail Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {gudangId === 0 && (
              <div className="lg:col-span-4 neu-card p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Building2 size={16} className="text-[var(--neu-accent)]" />
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Breakdown per Gudang ({data?.scopeLabel ?? year})
                  </h3>
                </div>

                {(data?.gudangBreakdown.length ?? 0) === 0 ? (
                  <p className="text-xs text-[var(--neu-text-muted)] py-6 text-center">
                    Belum ada data gudang.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Gudang</th>
                          <th className="px-2 py-2 text-right">309</th>
                          <th className="px-2 py-2 text-right">Error</th>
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
                              {g.totalCount.toLocaleString('id-ID')}
                            </td>
                            <td
                              className={cn(
                                'px-2 py-2 text-right font-mono font-bold',
                                g.changeBatchCount > 0
                                  ? 'text-[var(--neu-red)]'
                                  : 'text-[var(--neu-green)]'
                              )}
                            >
                              {g.changeBatchCount}
                            </td>
                            <td
                              className={cn(
                                'px-2.5 py-2 text-right font-mono font-extrabold',
                                g.achPct === 0 ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
                              )}
                            >
                              {fmtPctId(g.achPct)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            <div className={cn(gudangId === 0 ? 'lg:col-span-8' : 'lg:col-span-12', 'neu-card p-5 space-y-3')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Detail Pasangan Transaksi 309
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Menampilkan {data?.records.length ?? 0} dari{' '}
                    {data?.totalRecords.toLocaleString('id-ID') ?? 0} transaksi berpasangan
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value as 'all' | 'change_batch' | 'change_grade');
                      setPage(1);
                    }}
                    className="neu-input h-8 px-2.5 rounded-xl text-[11px] font-bold"
                  >
                    <option value="all">Semua Status</option>
                    <option value="change_batch">Hanya Change Batch (Error)</option>
                    <option value="change_grade">Hanya Change Grade (OK)</option>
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
                      placeholder="Cari Doc / Batch / Material..."
                      className="neu-input h-8 pl-7 pr-2.5 rounded-xl text-[11px] w-48"
                    />
                  </div>
                </div>
              </div>

              {(data?.records.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                  Belum ada data Change Batch (MvT 309). Klik <strong>Upload Excel MB51 (309)</strong> untuk mengimpor.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[380px]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Tanggal</th>
                          <th className="px-2.5 py-2 text-left">Mat. Doc.</th>
                          <th className="px-2.5 py-2 text-left">SLoc</th>
                          <th className="px-2.5 py-2 text-left">Material</th>
                          <th className="px-2.5 py-2 text-left">Batch Asal → Tujuan</th>
                          <th className="px-2.5 py-2 text-right">Qty</th>
                          <th className="px-2.5 py-2 text-center">Status</th>
                          <th className="px-2.5 py-2 text-left">Text</th>
                          <th className="px-2.5 py-2 text-left">User</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {data?.records.map((r) => (
                          <tr
                            key={r.id}
                            className={cn(
                              'hover:bg-[var(--neu-row-hover)]',
                              r.isChangeBatch && 'bg-rose-500/5'
                            )}
                          >
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">{r.postDate}</td>
                            <td className="px-2.5 py-1.5 font-mono">{r.matDoc || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono font-bold text-[var(--neu-accent)] whitespace-nowrap">
                              {r.sloc || '—'}
                              {r.gudangId && (
                                <span className="ml-1 text-[9.5px] text-[var(--neu-text-muted)]">
                                  (G{r.gudangId})
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono">{r.material || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                              <span className="text-[var(--neu-text-secondary)]">{r.fromBatch}</span>
                              <span className="mx-1 text-[var(--neu-text-muted)]">→</span>
                              <span
                                className={cn(
                                  'font-bold',
                                  r.isChangeBatch ? 'text-[var(--neu-red)]' : 'text-[var(--neu-green)]'
                                )}
                              >
                                {r.toBatch}
                              </span>
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono whitespace-nowrap">
                              {r.qtyPcs > 0 ? `${r.qtyPcs.toLocaleString('id-ID')} PC` : ''}
                              {r.qtyKg > 0
                                ? `${r.qtyPcs > 0 ? ' · ' : ''}${r.qtyKg.toLocaleString('id-ID', {
                                    maximumFractionDigits: 2,
                                  })} KG`
                                : ''}
                            </td>
                            <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                              <span
                                className={cn(
                                  'px-2 py-0.5 rounded text-[10px] font-extrabold',
                                  r.isChangeBatch
                                    ? 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                                    : 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                                )}
                              >
                                {r.isChangeBatch ? 'Change Batch (Error)' : 'Change Grade (OK)'}
                              </span>
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--neu-text-secondary)] max-w-[200px] truncate">
                              {r.reasonText || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                              {r.userName || '—'}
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

      {canManage && (
        <KpiChangeBatchUploadModal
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
    </div>
  );
};
