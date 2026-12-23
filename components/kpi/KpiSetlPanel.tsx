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
  Clock,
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
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GUDANG_LIST } from '@/lib/gudang';
import type { SetlMonthlyComputed, SetlYearSummary } from '@/lib/kpi-setl';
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
import { KpiSetlUploadModal } from './KpiSetlUploadModal';

interface SetlGudangRow {
  gudangId: number | null;
  gudangName: string;
  prefix: string;
  totalCount: number;
  validCount: number;
  invalidCount: number;
  achPct: number;
}

interface SetlRecordRow {
  id: string;
  year: number;
  month: number;
  postDate: string;
  workCentre: string;
  mvt: string;
  sloc: string;
  gudangId: number | null;
  orderNo: string;
  setlUser: string;
  isValid: boolean;
}

interface SetlApiPayload {
  year: number;
  availableYears: number[];
  gudangId: number;
  scopeLabel: string;
  monthlyMetrics: SetlMonthlyComputed[];
  summary: SetlYearSummary;
  linkedAssessmentId: string | null;
  gudangBreakdown: SetlGudangRow[];
  records: SetlRecordRow[];
  totalRecords: number;
  page: number;
  limit: number;
  canManage: boolean;
}

interface KpiSetlPanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  isAdmin?: boolean;
  allowedGudangs?: number[] | null;
  ownerFilter?: string;
  currentUsername?: string;
  onOwnerResetToSelf?: () => void;
  onAssessmentSynced: (assessmentId: string) => void;
}

export const KpiSetlPanel: React.FC<KpiSetlPanelProps> = ({
  assessments,
  canManage,
  isAdmin = false,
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
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'invalid'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [exportingCsv, setExportingCsv] = useState(false);

  const handleExportCsv = () => {
    if (!isAdmin) return;
    setExportingCsv(true);
    try {
      const qs = new URLSearchParams({
        year: String(year),
        gudangId: String(activeGudangId),
        status: statusFilter,
      });
      if (detailMonth >= 1 && detailMonth <= 12) qs.set('month', String(detailMonth));
      if (search.trim()) qs.set('search', search.trim());
      if (ownerFilter && ownerFilter !== '__all__') qs.set('owner', ownerFilter);
      const a = document.createElement('a');
      a.href = `/api/kpi/setl/export?${qs.toString()}`;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => setExportingCsv(false), 1200);
    }
  };

  const [data, setData] = useState<SetlApiPayload | null>(null);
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

      const res = await fetch(`/api/kpi/setl?${qs.toString()}`, { cache: 'no-store' });
      const payload = await parseApiJson<SetlApiPayload & { error?: string }>(res);
      if (!res.ok) throw new Error(payload.error || 'Gagal memuat data SETL');
      const typed = payload as SetlApiPayload;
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
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data SETL');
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
        achPct: m.achievementPct ?? 0,
        validCount: m.validCount,
        totalCount: m.totalCount,
        hasData: m.hasData,
      })),
    [activeMonths]
  );

  const handleSyncToKpi = async () => {
    if (!canManage || !linkedAssessmentId) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/kpi/setl/sync', {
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
      if (!res.ok) throw new Error(out.error || 'Gagal menyinkronkan KPI SETL');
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
    if (!confirm(`Hapus semua transaksi SETL bulan ${label} ${year}?`)) return;
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
        gudangId: String(activeGudangId),
      });
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/setl?${qs.toString()}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Gagal menghapus bulan');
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
            href="/api/kpi/setl/template"
            download="Template_SETL_SPINDO.xlsx"
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5"
          >
            <Download size={13} /> Template SETL
          </a>
          {canManage && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Upload size={13} /> Upload Excel SETL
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
          <p className="text-xs text-[var(--neu-text-muted)]">Memuat data SETL Timeliness...</p>
        </div>
      ) : (
        <>
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Total Transaksi SETL ({year})
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-text)] mt-1">
                  {(data?.summary.totalTransactions ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  {data?.summary.monthsWithData ?? 0} bulan terisi
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                <Clock size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  SETL Valid (Terisi)
                </div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-extrabold font-mono text-[var(--neu-green)]">
                    {fmtPctId(data?.summary.overallAchPct)}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5 font-mono">
                  {(data?.summary.totalValid ?? 0).toLocaleString('id-ID')} transaksi valid
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-green)]">
                <CheckCircle2 size={20} />
              </div>
            </div>

            <div
              onClick={() => {
                setStatusFilter('invalid');
                setPage(1);
              }}
              className="neu-card neu-card-interactive p-4 flex items-center justify-between gap-3 cursor-pointer"
              title="Klik untuk memfilter transaksi yang SETL-nya kosong"
            >
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  SETL Kosong (Invalid)
                </div>
                <div
                  className={cn(
                    'text-2xl font-extrabold font-mono mt-1',
                    (data?.summary.totalInvalid ?? 0) > 0
                      ? 'text-[var(--neu-red)]'
                      : 'text-[var(--neu-green)]'
                  )}
                >
                  {(data?.summary.totalInvalid ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-accent)] font-semibold mt-0.5">
                  Klik untuk lihat baris kosong →
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-red)]">
                <AlertTriangle size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Rata2 KPI SETL Timeliness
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
                  Target: 100% = 20 pt · &lt;100% = 8 pt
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
                  Persentase SETL Transaction Timeliness Bulanan ({year})
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Target Very Good = 100% (20 poin); di bawah 100% masuk Poor (8 poin)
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
                      const p = item?.payload as { hasData?: boolean; validCount?: number; totalCount?: number };
                      if (!p?.hasData) return ['Belum ada data', 'SETL'];
                      return [`${val}% (${p.validCount}/${p.totalCount} transaksi)`, 'Valid SETL'];
                    }}
                  />
                  <Bar dataKey="achPct" radius={[8, 8, 4, 4]} maxBarSize={32}>
                    {chartData.map((entry, idx) => {
                      let fill = 'var(--neu-track)';
                      if (entry.hasData) {
                        fill = entry.achPct >= 100 ? 'var(--neu-green-bar)' : 'var(--neu-red-bar)';
                      }
                      return <Cell key={`setl-${idx}`} fill={fill} />;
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
                  Rekap Bulanan & Sinkronisasi ke KPI SETL Transaction Timeliness
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Rumus: <span className="font-mono font-semibold">(SETL terisi ÷ Total transaksi) × 100%</span>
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
                    Sinkronkan ke KPI SETL
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
              <table className="w-full text-xs">
                <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Bulan</th>
                    <th className="px-3 py-2.5 text-right">Total Transaksi</th>
                    <th className="px-3 py-2.5 text-right">SETL Valid</th>
                    <th className="px-3 py-2.5 text-right">SETL Kosong</th>
                    <th className="px-3 py-2.5 text-right">Ach%</th>
                    <th className="px-3 py-2.5 text-center">Tier & Poin KPI (20%)</th>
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
                        {m.hasData ? m.validCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-bold',
                          m.invalidCount > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        {m.hasData ? m.invalidCount.toLocaleString('id-ID') : '—'}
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

          {/* Gudang Breakdown + Transaction Audit Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Gudang Breakdown */}
            <div className="lg:col-span-4 neu-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 size={16} className="text-[var(--neu-accent)]" />
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Breakdown per Gudang ({data?.scopeLabel ?? year})
                  </h3>
                </div>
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
                        <th className="px-2 py-2 text-right">Valid / Total</th>
                        <th className="px-2 py-2 text-right">Kosong</th>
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
                            {g.validCount.toLocaleString('id-ID')} / {g.totalCount.toLocaleString('id-ID')}
                          </td>
                          <td
                            className={cn(
                              'px-2 py-2 text-right font-mono font-bold',
                              g.invalidCount > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-text-muted)]'
                            )}
                          >
                            {g.invalidCount}
                          </td>
                          <td
                            className={cn(
                              'px-2.5 py-2 text-right font-mono font-extrabold',
                              g.achPct >= 100 ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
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

            {/* Transaction Audit Table */}
            <div className="lg:col-span-8 neu-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Detail Transaksi SETL
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Menampilkan {data?.records.length ?? 0} dari {data?.totalRecords.toLocaleString('id-ID') ?? 0} transaksi
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value as 'all' | 'valid' | 'invalid');
                      setPage(1);
                    }}
                    className="neu-input h-8 px-2.5 rounded-xl text-[11px] font-bold"
                  >
                    <option value="all">Semua Status</option>
                    <option value="invalid">Hanya SETL Kosong</option>
                    <option value="valid">Hanya Valid</option>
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
                      placeholder="Cari Order / SLOC / SETL..."
                      className="neu-input h-8 pl-7 pr-2.5 rounded-xl text-[11px] w-44"
                    />
                  </div>

                  {isAdmin && (data?.totalRecords ?? 0) > 0 && (
                    <button
                      type="button"
                      disabled={exportingCsv}
                      onClick={handleExportCsv}
                      title="Export seluruh data SETL sesuai filter aktif (Khusus Admin)"
                      className="h-8 px-3 rounded-xl text-[11px] font-bold neu-btn text-[var(--neu-accent)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {exportingCsv ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Download size={12} />
                      )}
                      Export CSV
                    </button>
                  )}
                </div>
              </div>

              {(data?.records.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                  Belum ada data transaksi SETL. Klik <strong>Upload Excel SETL</strong> untuk mengimpor.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[380px]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Post.Date</th>
                          <th className="px-2.5 py-2 text-left">Work Centre</th>
                          <th className="px-2 py-2 text-center">Mvt</th>
                          <th className="px-2.5 py-2 text-left">SLOC</th>
                          <th className="px-2.5 py-2 text-left">Order</th>
                          <th className="px-2.5 py-2 text-left">SETL</th>
                          <th className="px-2.5 py-2 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {data?.records.map((r) => (
                          <tr
                            key={r.id}
                            className={cn(
                              'hover:bg-[var(--neu-row-hover)]',
                              !r.isValid && 'bg-rose-500/5'
                            )}
                          >
                            <td className="px-2.5 py-1.5 font-mono">{r.postDate}</td>
                            <td className="px-2.5 py-1.5 font-mono">{r.workCentre || '—'}</td>
                            <td className="px-2 py-1.5 text-center font-mono font-bold">{r.mvt || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono font-bold text-[var(--neu-accent)]">
                              {r.sloc || '—'}
                              {r.gudangId && (
                                <span className="ml-1 text-[9.5px] text-[var(--neu-text-muted)]">
                                  (G{r.gudangId})
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono">{r.orderNo || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono font-semibold">
                              {r.setlUser || <span className="text-[var(--neu-red)] italic">(kosong)</span>}
                            </td>
                            <td className="px-2.5 py-1.5 text-center">
                              <span
                                className={cn(
                                  'px-2 py-0.5 rounded text-[10px] font-extrabold',
                                  r.isValid
                                    ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                                    : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                                )}
                              >
                                {r.isValid ? 'Valid' : 'Kosong'}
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

      {canManage && (
        <KpiSetlUploadModal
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
