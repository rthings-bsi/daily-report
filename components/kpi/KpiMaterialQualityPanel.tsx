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
  Download,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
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
import type {
  MaterialQualityMonthlyComputed,
  MaterialQualityYearSummary,
} from '@/lib/kpi-material-quality';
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
import { KpiMaterialQualityUploadModal } from './KpiMaterialQualityUploadModal';

interface MaterialQualityGudangRow {
  gudangId: number | null;
  gudangName: string;
  prefix: string;
  totalCount: number;
  closedCount: number;
  openCount: number;
  achPct: number;
}

interface MaterialQualityRecordRow {
  id: string;
  year: number;
  month: number;
  occDate: string;
  ncrSeqNo: string;
  ncrNo: string;
  customer: string;
  materialCode: string;
  area: string;
  gudangId: number | null;
  pic: string;
  createdByName: string;
  defectNote: string;
  defectOrigin: string;
  statusClosing: string;
  isClosed: boolean;
}

interface MaterialQualityApiPayload {
  year: number;
  availableYears: number[];
  gudangId: number;
  scopeLabel: string;
  monthlyMetrics: MaterialQualityMonthlyComputed[];
  summary: MaterialQualityYearSummary;
  linkedAssessmentId: string | null;
  gudangBreakdown: MaterialQualityGudangRow[];
  records: MaterialQualityRecordRow[];
  totalRecords: number;
  page: number;
  limit: number;
  canManage: boolean;
}

interface KpiMaterialQualityPanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  allowedGudangs?: number[] | null;
  ownerFilter?: string;
  currentUsername?: string;
  onOwnerResetToSelf?: () => void;
  onAssessmentSynced: (assessmentId: string) => void;
}

export const KpiMaterialQualityPanel: React.FC<KpiMaterialQualityPanelProps> = ({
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
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<MaterialQualityApiPayload | null>(null);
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

      const res = await fetch(`/api/kpi/material-quality?${qs.toString()}`, {
        cache: 'no-store',
      });
      const payload = await parseApiJson<MaterialQualityApiPayload & { error?: string }>(res);
      if (!res.ok) throw new Error(payload.error || 'Gagal memuat data Material Quality');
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
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data Material Quality');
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
        closedCount: m.closedCount,
        totalCount: m.totalCount,
        hasData: m.hasData,
      })),
    [activeMonths]
  );

  const handleSyncToKpi = async () => {
    if (!canManage || !linkedAssessmentId) return;
    setSyncing(true);
    try {
      const res = await fetch('/api/kpi/material-quality/sync', {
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
      if (!res.ok) throw new Error(out.error || 'Gagal menyinkronkan KPI Material Quality');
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
    if (!confirm(`Hapus semua data NCR Material Quality bulan ${label} ${year}?`)) return;
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
        gudangId: String(activeGudangId),
      });
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/material-quality?${qs.toString()}`, {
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
            href="/api/kpi/material-quality/template"
            download="Template_Material_Quality_NCR_SPINDO.xlsx"
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5"
          >
            <Download size={13} /> Template NCR
          </a>
          {canManage && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Upload size={13} /> Upload / Paste NCR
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
          <p className="text-xs text-[var(--neu-text-muted)]">
            Memuat data Material Quality (NCR)...
          </p>
        </div>
      ) : (
        <>
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Total NCR ({year})
                </div>
                <div className="text-2xl font-extrabold font-mono text-[var(--neu-text)] mt-1">
                  {(data?.summary.totalNcr ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  {data?.summary.monthsWithData ?? 0} bulan terisi
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                <ShieldCheck size={20} />
              </div>
            </div>

            <div
              onClick={() => {
                setStatusFilter('closed');
                setPage(1);
              }}
              className="neu-card neu-card-interactive p-4 flex items-center justify-between gap-3 cursor-pointer"
              title="Klik untuk memfilter NCR berstatus CLOSED"
            >
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Status CLOSED
                </div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-extrabold font-mono text-[var(--neu-green)]">
                    {fmtPctId(data?.summary.overallAchPct)}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5 font-mono">
                  {(data?.summary.totalClosed ?? 0).toLocaleString('id-ID')} NCR selesai close
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-green)]">
                <CheckCircle2 size={20} />
              </div>
            </div>

            <div
              onClick={() => {
                setStatusFilter('open');
                setPage(1);
              }}
              className="neu-card neu-card-interactive p-4 flex items-center justify-between gap-3 cursor-pointer"
              title="Klik untuk memfilter NCR berstatus OPEN"
            >
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Status OPEN (Pending)
                </div>
                <div
                  className={cn(
                    'text-2xl font-extrabold font-mono mt-1',
                    (data?.summary.totalOpen ?? 0) > 0
                      ? 'text-[var(--neu-red)]'
                      : 'text-[var(--neu-green)]'
                  )}
                >
                  {(data?.summary.totalOpen ?? 0).toLocaleString('id-ID')}
                </div>
                <div className="text-[11px] text-[var(--neu-accent)] font-semibold mt-0.5">
                  Klik untuk lihat NCR OPEN →
                </div>
              </div>
              <div className="w-11 h-11 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-red)]">
                <AlertTriangle size={20} />
              </div>
            </div>

            <div className="neu-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Rata2 Closing Rate &amp; Poin KPI
                </div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-2xl font-extrabold font-mono text-[var(--neu-text)]">
                    {fmtPctId(data?.summary.avgAchPct)}
                  </span>
                  {data?.summary.avgPoints !== null && data?.summary.avgPoints !== undefined && (
                    <span className="text-xs font-extrabold font-mono text-[var(--neu-accent)]">
                      ({fmtPtsId(data.summary.avgPoints, 1)} / 15 pt)
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  100%=15pt · ≤99%=12pt · ≤95%=9pt · &lt;90%=6pt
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
                  Persentase Closing NCR (Material Quality) Bulanan ({year})
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Acuan persentase: (Status CLOSED &divide; Total NCR) &times; 100% — Target Very Good = 100% (15 poin)
                </p>
              </div>
              <span className="neu-chip">
                {activeGudangId === 0
                  ? 'Semua Gudang'
                  : GUDANG_LIST.find((g) => g.gudangId === activeGudangId)?.name}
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
                        closedCount?: number;
                        totalCount?: number;
                      };
                      if (!p?.hasData) return ['Belum ada data', 'Material Quality'];
                      return [`${val}% (${p.closedCount}/${p.totalCount} closed)`, 'Closing NCR'];
                    }}
                  />
                  <Bar dataKey="achPct" radius={[8, 8, 4, 4]} maxBarSize={32}>
                    {chartData.map((entry, idx) => {
                      let fill = 'var(--neu-track)';
                      if (entry.hasData) {
                        fill =
                          entry.achPct >= 100
                            ? 'var(--neu-green-bar)'
                            : entry.achPct >= 90
                              ? 'var(--neu-amber-bar)'
                              : 'var(--neu-red-bar)';
                      }
                      return <Cell key={`mq-${idx}`} fill={fill} />;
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
                  Rekap Bulanan &amp; Sinkronisasi ke KPI Material Quality and Utilization Rate
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Rumus:{' '}
                  <span className="font-mono font-semibold">
                    (Status CLOSED &divide; Total NCR) &times; 100%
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
                    Sinkronkan ke KPI Material Quality
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
              <table className="w-full text-xs">
                <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Bulan</th>
                    <th className="px-3 py-2.5 text-right">Total NCR</th>
                    <th className="px-3 py-2.5 text-right">Closed</th>
                    <th className="px-3 py-2.5 text-right">Open</th>
                    <th className="px-3 py-2.5 text-right">Ach%</th>
                    <th className="px-3 py-2.5 text-center">Tier &amp; Poin KPI (15%)</th>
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
                        {m.hasData ? m.closedCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-bold',
                          m.openCount > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        {m.hasData ? m.openCount.toLocaleString('id-ID') : '—'}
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

          {/* Gudang Breakdown + NCR Detail Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Gudang Breakdown */}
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
                        <th className="px-2 py-2 text-right">Closed / Total</th>
                        <th className="px-2 py-2 text-right">Open</th>
                        <th className="px-2.5 py-2 text-right">Ach%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--neu-divider)]">
                      {data?.gudangBreakdown.map((g) => (
                        <tr
                          key={g.gudangName}
                          onClick={() =>
                            gudangScope.lockedSingleGudang === null &&
                            g.gudangId &&
                            setGudangId(g.gudangId)
                          }
                          className={cn(
                            'hover:bg-[var(--neu-row-hover)]',
                            gudangScope.lockedSingleGudang === null && g.gudangId && 'cursor-pointer'
                          )}
                        >
                          <td className="px-2.5 py-2 font-bold text-[var(--neu-text)]">
                            {g.gudangName}{' '}
                            <span className="font-mono text-[10px] text-[var(--neu-text-muted)]">
                              ({g.prefix})
                            </span>
                          </td>
                          <td className="px-2 py-2 text-right font-mono">
                            {g.closedCount.toLocaleString('id-ID')} / {g.totalCount.toLocaleString('id-ID')}
                          </td>
                          <td
                            className={cn(
                              'px-2 py-2 text-right font-mono font-bold',
                              g.openCount > 0 ? 'text-[var(--neu-red)]' : 'text-[var(--neu-text-muted)]'
                            )}
                          >
                            {g.openCount}
                          </td>
                          <td
                            className={cn(
                              'px-2.5 py-2 text-right font-mono font-extrabold',
                              g.achPct >= 100
                                ? 'text-[var(--neu-green)]'
                                : g.achPct >= 90
                                  ? 'text-[var(--neu-amber)]'
                                  : 'text-[var(--neu-red)]'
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

            {/* Detail Daftar NCR Table */}
            <div className="lg:col-span-8 neu-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Detail Daftar NCR ({data?.scopeLabel ?? year})
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Menampilkan {data?.records.length ?? 0} dari{' '}
                    {data?.totalRecords.toLocaleString('id-ID') ?? 0} dokumen NCR
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="neu-inset-sm p-1 rounded-xl flex items-center text-[11px] font-bold">
                    {(
                      [
                        { id: 'all', label: 'Semua' },
                        { id: 'open', label: 'OPEN' },
                        { id: 'closed', label: 'CLOSED' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setStatusFilter(opt.id);
                          setPage(1);
                        }}
                        className={cn(
                          'px-2.5 py-1 rounded-lg cursor-pointer transition-all',
                          statusFilter === opt.id
                            ? opt.id === 'open'
                              ? 'bg-[var(--neu-red-soft)] text-[var(--neu-red)] shadow-[var(--neu-shadow-xs)]'
                              : opt.id === 'closed'
                                ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)] shadow-[var(--neu-shadow-xs)]'
                                : 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                            : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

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
                      placeholder="Cari NCR / Customer / Material..."
                      className="neu-input h-8 pl-7 pr-2.5 rounded-xl text-[11px] w-48"
                    />
                  </div>
                </div>
              </div>

              {(data?.records.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                  Belum ada data NCR Material Quality. Klik <strong>Upload / Paste NCR</strong> untuk mengimpor.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[400px]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Occ. Date</th>
                          <th className="px-2.5 py-2 text-left">No. NCR</th>
                          <th className="px-2.5 py-2 text-left">Customer &amp; Material</th>
                          <th className="px-2.5 py-2 text-left">Area / PIC</th>
                          <th className="px-2.5 py-2 text-left">Defect Note &amp; Origin</th>
                          <th className="px-2.5 py-2 text-center">Status Closing</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {data?.records.map((r) => (
                          <tr
                            key={r.id}
                            className={cn(
                              'hover:bg-[var(--neu-row-hover)]',
                              !r.isClosed && 'bg-rose-500/5'
                            )}
                          >
                            <td className="px-2.5 py-2 font-mono whitespace-nowrap align-top">
                              {r.occDate}
                            </td>
                            <td className="px-2.5 py-2 align-top">
                              <div className="font-mono font-bold text-[var(--neu-text)] whitespace-nowrap">
                                {r.ncrNo || '—'}
                              </div>
                              {r.ncrSeqNo && (
                                <div className="text-[10px] font-mono text-[var(--neu-text-muted)]">
                                  No. {r.ncrSeqNo}
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-2 align-top max-w-[230px]">
                              <div className="font-bold text-[var(--neu-text)] truncate" title={r.customer}>
                                {r.customer || '—'}
                              </div>
                              {r.materialCode && (
                                <div
                                  className="text-[10px] font-mono text-[var(--neu-text-muted)] truncate"
                                  title={r.materialCode}
                                >
                                  {r.materialCode}
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-2 align-top whitespace-nowrap">
                              <div className="font-mono font-bold text-[var(--neu-accent)]">
                                {r.area || '—'}
                                {r.gudangId && (
                                  <span className="ml-1 text-[9.5px] text-[var(--neu-text-muted)]">
                                    (G{r.gudangId})
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-[var(--neu-text-muted)]">
                                {[r.pic, r.createdByName].filter(Boolean).join(' · ') || '—'}
                              </div>
                            </td>
                            <td className="px-2.5 py-2 align-top max-w-[200px]">
                              {r.defectNote ? (
                                <div className="text-[var(--neu-text)] font-medium truncate" title={r.defectNote}>
                                  {r.defectNote}
                                </div>
                              ) : null}
                              <div className="text-[10px] font-mono text-[var(--neu-text-muted)]">
                                {r.defectOrigin || '—'}
                              </div>
                            </td>
                            <td className="px-2.5 py-2 text-center align-top whitespace-nowrap">
                              <span
                                className={cn(
                                  'px-2 py-0.5 rounded text-[10px] font-extrabold',
                                  r.isClosed
                                    ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                                    : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                                )}
                              >
                                {r.statusClosing}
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
        <KpiMaterialQualityUploadModal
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
