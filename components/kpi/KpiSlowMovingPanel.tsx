'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GUDANG_LIST } from '@/lib/gudang';
import { roundTo } from '@/lib/kpi';
import {
  computeSlowMovingMonthlyMetrics,
  type SlowMovingMonthlyComputed,
  type SlowMovingYearSummary,
} from '@/lib/kpi-slow-moving';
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
import { KpiSlowMovingUploadModal } from './KpiSlowMovingUploadModal';

interface GudangBreakdownRow {
  gudangId: number | null;
  gudangName: string;
  prefix: string;
  batchCount: number;
  totalBom: number;
  eomKg: number;
  prevEomKg: number | null;
  pengeluaranKg: number | null;
}

interface SlowMovingRecordRow {
  id: string;
  year: number;
  month: number;
  periodeLabel: string;
  sloc: string;
  gudangId: number | null;
  material: string;
  batch: string;
  pasm: string;
  unfifo: string;
  stokBom: number;
  stockEomKg: number;
}

interface SlowMovingApiPayload {
  year: number;
  availableYears: number[];
  gudangId: number;
  targetDetailMonth: number;
  targetDetailMonthLabel: string;
  monthlyMetrics: SlowMovingMonthlyComputed[];
  summary: SlowMovingYearSummary;
  prevYearDecEomKg: number | null;
  plan: {
    baselinePrevYearDecKg: number | null;
    monthlyPlanKg: Record<number, number>;
    linkedAssessmentId: string | null;
  };
  gudangBreakdown: GudangBreakdownRow[];
  records: SlowMovingRecordRow[];
  totalRecords: number;
  page: number;
  limit: number;
  canManage: boolean;
  canEditPlan?: boolean;
}

interface KpiSlowMovingPanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  canEditPlan?: boolean;
  allowedGudangs?: number[] | null;
  ownerFilter?: string;
  currentUsername?: string;
  defaultUnfifoOnly?: boolean;
  onOwnerResetToSelf?: () => void;
  onAssessmentSynced: (assessmentId: string) => void;
}

export const KpiSlowMovingPanel: React.FC<KpiSlowMovingPanelProps> = ({
  assessments,
  canManage,
  canEditPlan = false,
  allowedGudangs = null,
  ownerFilter,
  currentUsername,
  defaultUnfifoOnly = false,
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
  const [unit, setUnit] = useState<'ton' | 'kg'>('ton');
  const [unfifoOnly, setUnfifoOnly] = useState<boolean>(defaultUnfifoOnly);
  const [detailMonth, setDetailMonth] = useState<number>(0); // 0 = latest active month
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<SlowMovingApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);

  // Editable Plan & Baseline state (stored internally in Kg, displayed in selected unit)
  const [baselineInputKg, setBaselineInputKg] = useState<string>('');
  const [monthlyPlanDraftKg, setMonthlyPlanDraftKg] = useState<Record<number, string>>({});
  const [bulkPlanInput, setBulkPlanInput] = useState<string>('');
  const [linkedAssessmentId, setLinkedAssessmentId] = useState<string>('');
  const [savingSync, setSavingSync] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setLinkedAssessmentId('');
    setPage(1);
  }, [ownerFilter]);

  const fmtVal = useCallback(
    (kg: number | null | undefined): string => {
      if (kg === null || kg === undefined || !Number.isFinite(kg)) return '—';
      if (unit === 'ton') {
        return `${(kg / 1000).toLocaleString('id-ID', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} Ton`;
      }
      return `${kg.toLocaleString('id-ID', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })} Kg`;
    },
    [unit]
  );

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const qs = new URLSearchParams({
        year: String(year),
        gudangId: String(activeGudangId),
        page: String(page),
        limit: '50',
      });
      if (detailMonth >= 1 && detailMonth <= 12) qs.set('month', String(detailMonth));
      if (unfifoOnly) qs.set('unfifoOnly', '1');
      if (search.trim()) qs.set('search', search.trim());
      if (ownerFilter) qs.set('owner', ownerFilter);

      const res = await fetch(`/api/kpi/slow-moving?${qs.toString()}`, { cache: 'no-store' });
      const payload = await parseApiJson<SlowMovingApiPayload & { error?: string }>(res);
      if (!res.ok) throw new Error(payload.error || 'Gagal memuat data Slow Moving');
      const typed = payload as SlowMovingApiPayload;
      setData(typed);

      // Sync editable draft from server
      setBaselineInputKg(
        typed.plan.baselinePrevYearDecKg !== null && typed.plan.baselinePrevYearDecKg !== undefined
          ? String(typed.plan.baselinePrevYearDecKg)
          : ''
      );
      const planMap: Record<number, string> = {};
      for (let m = 1; m <= 12; m++) {
        const v = typed.plan.monthlyPlanKg[m];
        planMap[m] = v !== undefined && v !== null ? String(v) : '';
      }
      setMonthlyPlanDraftKg(planMap);

      const defaultAssess =
        typed.plan.linkedAssessmentId ||
        scopedAssessments.find((a) => a.periode === typed.year)?.id ||
        scopedAssessments[0]?.id ||
        '';
      setLinkedAssessmentId((prev) => {
        if (typed.plan.linkedAssessmentId) return typed.plan.linkedAssessmentId;
        if (prev && scopedAssessments.some((a) => a.id === prev)) return prev;
        return defaultAssess;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data');
    } finally {
      setLoading(false);
    }
  }, [year, activeGudangId, page, detailMonth, unfifoOnly, search, ownerFilter, scopedAssessments]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Live preview metrics when user edits Baseline or Plan inputs in UI
  const liveCalc = useMemo(() => {
    if (!data) return null;
    const monthlyTotals = data.monthlyMetrics.map((m) => ({
      month: m.month,
      hasData: m.hasData,
      batchCount: m.batchCount,
      totalBom: m.totalBom,
      totalEomKg: m.currentEomKg ?? 0,
      pengeluaranKg: m.pengeluaranKg,
      masukKg: m.masukKg,
    }));

    const parsedBaseline =
      baselineInputKg.trim() !== '' && Number.isFinite(Number(baselineInputKg))
        ? Number(baselineInputKg)
        : null;

    const planRecord: Record<number, number> = {};
    for (let m = 1; m <= 12; m++) {
      const val = Number(monthlyPlanDraftKg[m]);
      if (monthlyPlanDraftKg[m]?.trim() && Number.isFinite(val) && val > 0) {
        planRecord[m] = val;
      }
    }

    const linkedAssess = scopedAssessments.find((a) => a.id === linkedAssessmentId);
    const rule = linkedAssess?.indicators.find((i) => i.code === 'pemanfaatan_sm');

    return computeSlowMovingMonthlyMetrics({
      monthlyTotals,
      prevYearDecEomKg: data.prevYearDecEomKg,
      manualBaselineJanKg: parsedBaseline,
      monthlyPlanKg: planRecord,
      indicatorRule: rule,
    });
  }, [data, baselineInputKg, monthlyPlanDraftKg, scopedAssessments, linkedAssessmentId]);

  const activeMonths = useMemo(
    () => liveCalc?.months ?? data?.monthlyMetrics ?? [],
    [liveCalc?.months, data?.monthlyMetrics]
  );
  const summary = liveCalc?.summary ?? data?.summary;

  const latestActiveMonth = useMemo(() => {
    const filled = activeMonths.filter((m) => m.hasData);
    return filled[filled.length - 1] ?? null;
  }, [activeMonths]);

  const chartData = useMemo(
    () =>
      activeMonths.map((m) => ({
        name: m.shortLabel,
        label: m.label,
        stokEom: m.currentEomKg !== null ? roundTo(unit === 'ton' ? m.currentEomKg / 1000 : m.currentEomKg, 2) : 0,
        pengeluaran:
          m.pengeluaranKg !== null ? roundTo(unit === 'ton' ? m.pengeluaranKg / 1000 : m.pengeluaranKg, 2) : 0,
        rencana: m.planKg !== null ? roundTo(unit === 'ton' ? m.planKg / 1000 : m.planKg, 2) : 0,
        hasData: m.hasData,
      })),
    [activeMonths, unit]
  );

  const handleApplyBulkPlan = () => {
    const num = Number(bulkPlanInput);
    if (!Number.isFinite(num) || num <= 0) return;
    const kgVal = unit === 'ton' ? roundTo(num * 1000, 2) : roundTo(num, 2);
    const next: Record<number, string> = {};
    for (let m = 1; m <= 12; m++) next[m] = String(kgVal);
    setMonthlyPlanDraftKg(next);
  };

  const effectiveCanEditPlan = canManage || canEditPlan || Boolean(data?.canEditPlan);

  const handleSaveAndSync = async (syncToAssessment: boolean) => {
    if (!effectiveCanEditPlan) return;
    setSavingSync(true);
    try {
      const planKgObj: Record<string, number | null> = {};
      for (let m = 1; m <= 12; m++) {
        const raw = monthlyPlanDraftKg[m]?.trim() ?? '';
        const val = Number(raw);
        planKgObj[String(m)] = raw !== '' && Number.isFinite(val) && val > 0 ? val : null;
      }

      const baselineNum =
        baselineInputKg.trim() !== '' && Number.isFinite(Number(baselineInputKg))
          ? Number(baselineInputKg)
          : null;

      const res = await fetch('/api/kpi/slow-moving/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year,
          gudangId: activeGudangId,
          baselinePrevYearDecKg: baselineNum,
          monthlyPlanKg: planKgObj,
          linkedAssessmentId: linkedAssessmentId || null,
          syncToAssessment,
          owner: ownerFilter,
          unfifoOnly,
        }),
      });
      const out = await parseApiJson<{
        error?: string;
        syncedAssessment?: { id: string; employeeName: string; avgScore: number; finalGrade: string };
      }>(res);
      if (!res.ok) throw new Error(out.error || 'Gagal menyimpan rencana & sinkronisasi');

      setToast(
        syncToAssessment && out.syncedAssessment
          ? `Tersimpan & disinkronkan ke KPI ${out.syncedAssessment.employeeName} (Skor Baru: ${out.syncedAssessment.avgScore} / ${out.syncedAssessment.finalGrade}).`
          : unfifoOnly
            ? 'Baseline & rencana UNFIFO Rate berhasil disimpan.'
            : 'Baseline & rencana Pemanfaatan SM berhasil disimpan.'
      );
      setTimeout(() => setToast(null), 4500);
      await loadData();
      if (syncToAssessment && out.syncedAssessment?.id) {
        onAssessmentSynced(out.syncedAssessment.id);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menyimpan rencana');
    } finally {
      setSavingSync(false);
    }
  };

  const handleDeleteMonth = async (month: number, label: string) => {
    if (!canManage) return;
    if (!confirm(`Hapus semua data Slow Moving bulan ${label} ${year}?`)) return;
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
        gudangId: String(activeGudangId),
      });
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/slow-moving?${qs.toString()}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Gagal menghapus data bulan');
      await loadData();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menghapus');
    }
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.totalRecords / data.limit)) : 1;

  return (
    <div className="kpi-panel space-y-4">
      {toast && (
        <div className="p-3.5 rounded-2xl bg-[var(--neu-green-soft)] border border-emerald-500/30 text-[var(--neu-green)] text-xs font-bold flex items-center gap-2">
          <Check size={15} /> {toast}
        </div>
      )}

      {/* Top Controls Bar */}
      <div className="kpi-toolbar flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
              Tahun
            </span>
            <select
              aria-label="Tahun"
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
              aria-label="Gudang"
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

          <div className="neu-inset-sm p-1 rounded-xl flex items-center text-[11px] font-bold">
            <button
              type="button"
              aria-pressed={unit === 'ton'}
              onClick={() => setUnit('ton')}
              className={cn(
                'px-2.5 py-1 rounded-lg cursor-pointer',
                unit === 'ton'
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)]'
              )}
            >
              Ton
            </button>
            <button
              type="button"
              aria-pressed={unit === 'kg'}
              onClick={() => setUnit('kg')}
              className={cn(
                'px-2.5 py-1 rounded-lg cursor-pointer',
                unit === 'kg'
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)]'
              )}
            >
              Kg
            </button>
          </div>

          <div
            className="neu-inset-sm p-1 rounded-xl flex items-center text-[11px] font-bold"
            title="Filter semua baris Slow Moving atau khusus baris bertanda UNFIFO"
          >
            <button
              type="button"
              aria-pressed={!unfifoOnly}
              onClick={() => {
                setUnfifoOnly(false);
                setPage(1);
              }}
              className={cn(
                'px-2.5 py-1 rounded-lg cursor-pointer',
                !unfifoOnly
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)]'
              )}
            >
              Semua SM
            </button>
            <button
              type="button"
              aria-pressed={unfifoOnly}
              onClick={() => {
                setUnfifoOnly(true);
                setPage(1);
              }}
              className={cn(
                'px-2.5 py-1 rounded-lg cursor-pointer',
                unfifoOnly
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)]'
              )}
            >
              UNFIFO
            </button>
          </div>

        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/kpi/slow-moving/template"
            download="Template_Slow_Moving_SPINDO.xlsx"
            className="h-9 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5"
          >
            <Download size={13} /> Template SM
          </a>
          {canManage && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Upload size={13} /> Upload Excel Slow Moving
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
          <p className="text-xs text-[var(--neu-text-muted)]">Memuat data Slow Moving...</p>
        </div>
      ) : (
        <>
          {/* 4 Summary Cards */}
          <div className="kpi-summary">
            <div>
              <div>
                <div className="kpi-label">
                  Total SM Akhir ({latestActiveMonth?.label ?? '—'})
                </div>
                <div className="text-xl font-extrabold font-mono text-[var(--neu-text)] mt-1">
                  {fmtVal(latestActiveMonth?.currentEomKg)}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  {latestActiveMonth ? `${latestActiveMonth.batchCount.toLocaleString('id-ID')} batch unik (SLOW)` : 'Belum ada upload'}
                </div>
              </div>
              <div className="hidden xl:block text-[var(--neu-text-muted)]" aria-hidden="true">
                <Package size={20} />
              </div>
            </div>

            <div>
              <div>
                <div className="kpi-label">
                  Pengeluaran SM ({latestActiveMonth?.shortLabel ?? '—'})
                </div>
                <div
                  className={cn(
                    'text-xl font-extrabold font-mono mt-1',
                    latestActiveMonth?.pengeluaranKg !== null && latestActiveMonth?.pengeluaranKg !== undefined
                      ? latestActiveMonth.pengeluaranKg >= 0
                        ? 'text-[var(--neu-green)]'
                        : 'text-[var(--neu-red)]'
                      : 'text-[var(--neu-text)]'
                  )}
                >
                  {latestActiveMonth?.pengeluaranKg !== null && latestActiveMonth?.pengeluaranKg !== undefined
                    ? fmtVal(latestActiveMonth.pengeluaranKg)
                    : '—'}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Batch berkurang / habis saja (SM masuk diabaikan)
                </div>
              </div>
              <div className="hidden xl:block text-[var(--neu-text-muted)]" aria-hidden="true">
                {latestActiveMonth?.pengeluaranKg !== null && (latestActiveMonth?.pengeluaranKg ?? 0) < 0 ? (
                  <ArrowUpRight size={20} className="text-[var(--neu-red)]" />
                ) : (
                  <ArrowDownRight size={20} />
                )}
              </div>
            </div>

            <div>
              <div>
                <div className="kpi-label">
                  Total Pengeluaran SM (YTD)
                </div>
                <div
                  className={cn(
                    'text-xl font-extrabold font-mono mt-1',
                    summary?.totalPengeluaranMonthsKg !== undefined
                      ? 'text-[var(--neu-green)]'
                      : 'text-[var(--neu-text)]'
                  )}
                >
                  {fmtVal(summary?.totalPengeluaranMonthsKg)}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  Akumulasi pengeluaran Jan–{summary?.endMonthLabel ?? 'Des'}
                </div>
              </div>
              <div className="hidden xl:block text-[var(--neu-text-muted)]" aria-hidden="true">
                <Calculator size={20} />
              </div>
            </div>

            <div>
              <div>
                <div className="kpi-label">
                  Rata-rata KPI Pemanfaatan SM
                </div>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="text-xl font-extrabold font-mono text-[var(--neu-text)]">
                    {summary?.avgAchPct !== null && summary?.avgAchPct !== undefined
                      ? fmtPctId(summary.avgAchPct)
                      : '—'}
                  </span>
                  {summary?.avgPoints !== null && summary?.avgPoints !== undefined && (
                    <span className="text-xs font-extrabold font-mono text-[var(--neu-accent)]">
                      ({fmtPtsId(summary.avgPoints, 1)} / 15 pt)
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
                  {summary?.monthsEvaluated ?? 0} bulan terhitung ke KPI
                </div>
              </div>
              <div className="hidden xl:block text-[var(--neu-text-muted)]" aria-hidden="true">
                <RefreshCw size={18} />
              </div>
            </div>
          </div>

          {/* Chart */}
          <div className="neu-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  Grafik Stok Slow Moving (EOm) & Pengeluaran Bulanan ({year})
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Batang biru = Total SM Akhir Bulan · Batang hijau = Pengeluaran SM · Garis oranye = Rencana ({unit === 'ton' ? 'Ton' : 'Kg'})
                </p>
              </div>
              <span className="neu-chip">
                {gudangId === 0 ? 'Semua Gudang' : GUDANG_LIST.find((g) => g.gudangId === gudangId)?.name}
              </span>
            </div>

            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 10, right: 14, left: -8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--neu-grid)" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: 'var(--neu-tick)', fontSize: 11, fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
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
                    formatter={(val, name) => [
                      `${Number(val).toLocaleString('id-ID')} ${unit === 'ton' ? 'Ton' : 'Kg'}`,
                      name === 'stokEom'
                        ? 'Total SM Akhir (EOm)'
                        : name === 'pengeluaran'
                          ? 'Pengeluaran SM'
                          : 'Rencana Pemanfaatan',
                    ]}
                  />
                  <Bar dataKey="stokEom" fill="var(--neu-accent)" radius={[6, 6, 0, 0]} maxBarSize={24} />
                  <Bar dataKey="pengeluaran" fill="var(--neu-green-bar)" radius={[6, 6, 0, 0]} maxBarSize={24} />
                  <Line
                    type="monotone"
                    dataKey="rencana"
                    stroke="var(--neu-amber-bar)"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Plan & Sync Control Bar + Monthly Table */}
          <div className="neu-card p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[var(--neu-divider)]">
              <div className="space-y-1">
                <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                  Perhitungan Pengeluaran Bulanan & Sinkronisasi ke KPI Pemanfaatan SM
                </h3>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Rumus: <span className="font-mono font-semibold">Pengeluaran SM = Σ max(0, EOM Lalu − EOM Ini) per Material+Batch</span> (SM masuk diabaikan) ·{' '}
                  <span className="font-mono font-semibold">Ach% = (Pengeluaran ÷ Rencana) × 100%</span>
                </p>
              </div>

              {effectiveCanEditPlan && (
                <div className="flex flex-wrap items-end gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
                      Baseline Awal Jan / Des {year - 1} (Kg)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={baselineInputKg}
                      onChange={(e) => setBaselineInputKg(e.target.value)}
                      placeholder={
                        data?.prevYearDecEomKg !== null && data?.prevYearDecEomKg !== undefined
                          ? `Auto Des-${year - 1}: ${data.prevYearDecEomKg}`
                          : 'Mis. 500000'
                      }
                      className="neu-input h-9 px-3 rounded-xl text-xs font-mono font-bold w-44"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
                      Isi Rencana Massal ({unit === 'ton' ? 'Ton' : 'Kg'})
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        step="0.01"
                        value={bulkPlanInput}
                        onChange={(e) => setBulkPlanInput(e.target.value)}
                        placeholder={unit === 'ton' ? 'Mis. 20' : 'Mis. 20000'}
                        className="neu-input h-9 px-2.5 rounded-xl text-xs font-mono font-bold w-28"
                      />
                      <button
                        type="button"
                        onClick={handleApplyBulkPlan}
                        className="h-9 px-2.5 rounded-xl text-[11px] font-bold neu-btn cursor-pointer"
                      >
                        Set Semua
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[var(--neu-text-muted)] mb-1">
                      Target Karyawan KPI
                    </label>
                    <select
                      value={linkedAssessmentId}
                      onChange={(e) => setLinkedAssessmentId(e.target.value)}
                      className="neu-input h-9 px-3 rounded-xl text-xs font-bold min-w-[180px]"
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
                    disabled={savingSync}
                    onClick={() => handleSaveAndSync(Boolean(linkedAssessmentId))}
                    className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
                  >
                    {savingSync ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    {linkedAssessmentId ? 'Simpan & Sinkronkan KPI' : 'Simpan Rencana'}
                  </button>
                </div>
              )}
            </div>

            {/* Monthly table */}
            <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
              <table className="w-full text-xs">
                <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Bulan</th>
                    <th className="px-3 py-2.5 text-center">Batch Unik</th>
                    <th className="px-3 py-2.5 text-right">Qty (BOm)</th>
                    <th className="px-3 py-2.5 text-right">SM Akhir (EOm)</th>
                    <th className="px-3 py-2.5 text-right">SM Akhir Bln Lalu</th>
                    <th className="px-3 py-2.5 text-right">Selisih (Ini − Lalu)</th>
                    <th className="px-3 py-2.5 text-right">Pengeluaran SM</th>
                    <th className="px-3 py-2.5 text-right min-w-[140px]">Rencana (Kg)</th>
                    <th className="px-3 py-2.5 text-right">Ach%</th>
                    <th className="px-3 py-2.5 text-center">Tier & Poin KPI</th>
                    {canManage && <th className="px-2 py-2.5 text-center w-12">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--neu-divider)]">
                  {activeMonths.map((m) => (
                    <tr key={m.month} className="hover:bg-[var(--neu-row-hover)]">
                      <td className="px-3 py-2 font-extrabold text-[var(--neu-text)]">{m.label}</td>
                      <td className="px-3 py-2 text-center font-mono">
                        {m.hasData ? m.batchCount.toLocaleString('id-ID') : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[var(--neu-text-secondary)]">
                        {m.hasData ? m.totalBom.toLocaleString('id-ID') : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-[var(--neu-text)]">
                        {fmtVal(m.currentEomKg)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[var(--neu-text-muted)]">
                        {fmtVal(m.prevEomKg)}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-semibold',
                          m.deltaEomKg !== null
                            ? m.deltaEomKg <= 0
                              ? 'text-[var(--neu-green)]'
                              : 'text-[var(--neu-red)]'
                            : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        {m.deltaEomKg !== null
                          ? `${m.deltaEomKg > 0 ? '+' : ''}${fmtVal(m.deltaEomKg)}`
                          : '—'}
                      </td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-mono font-extrabold',
                          m.pengeluaranKg !== null
                            ? m.pengeluaranKg >= 0
                              ? 'text-[var(--neu-green)]'
                              : 'text-[var(--neu-red)]'
                            : 'text-[var(--neu-text-muted)]'
                        )}
                      >
                        <div>{fmtVal(m.pengeluaranKg)}</div>
                        {(m.masukKg ?? 0) > 0 && (
                          <div className="text-[9.5px] font-normal text-[var(--neu-text-muted)]">
                            +{fmtVal(m.masukKg)} masuk diabaikan
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {effectiveCanEditPlan ? (
                          <input
                            type="number"
                            step="0.01"
                            value={monthlyPlanDraftKg[m.month] ?? ''}
                            onChange={(e) =>
                              setMonthlyPlanDraftKg((prev) => ({
                                ...prev,
                                [m.month]: e.target.value,
                              }))
                            }
                            placeholder="Rencana Kg"
                            className="neu-input w-28 h-7 px-2 rounded-lg text-right font-mono text-[11px] font-bold"
                          />
                        ) : (
                          <span className="font-mono">{fmtVal(m.planKg)}</span>
                        )}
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
                        <td className="px-2 py-2 text-center">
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

          {/* Gudang Breakdown + Batch Detail */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Gudang 5A..5N Breakdown */}
            <div className="lg:col-span-5 neu-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 size={16} className="text-[var(--neu-accent)]" />
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Breakdown per Gudang ({data?.targetDetailMonthLabel ?? '—'})
                  </h3>
                </div>
                <span className="neu-chip">5A=G1 .. 5N=G14</span>
              </div>

              {(data?.gudangBreakdown.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-6 text-center">
                  Belum ada data gudang untuk periode ini.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
                  <table className="w-full text-[11px]">
                    <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                      <tr>
                        <th className="px-2.5 py-2 text-left">Gudang</th>
                        <th className="px-2 py-2 text-center">Prefix</th>
                        <th className="px-2 py-2 text-center">Batch</th>
                        <th className="px-2.5 py-2 text-right">SM Akhir</th>
                        <th className="px-2.5 py-2 text-right">Pengeluaran</th>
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
                            {g.gudangName}
                          </td>
                          <td className="px-2 py-2 text-center font-mono text-[var(--neu-accent)] font-bold">
                            {g.prefix}
                          </td>
                          <td className="px-2 py-2 text-center font-mono">{g.batchCount}</td>
                          <td className="px-2.5 py-2 text-right font-mono font-bold">
                            {fmtVal(g.eomKg)}
                          </td>
                          <td
                            className={cn(
                              'px-2.5 py-2 text-right font-mono font-bold',
                              g.pengeluaranKg !== null
                                ? g.pengeluaranKg >= 0
                                  ? 'text-[var(--neu-green)]'
                                  : 'text-[var(--neu-red)]'
                                : 'text-[var(--neu-text-muted)]'
                            )}
                          >
                            {fmtVal(g.pengeluaranKg)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Batch Detail Records */}
            <div className="lg:col-span-7 neu-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Detail Item Slow Moving (Sudah Deduplikasi)
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Menampilkan {data?.records.length ?? 0} dari {data?.totalRecords.toLocaleString('id-ID') ?? 0} batch unik
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={detailMonth}
                    onChange={(e) => {
                      setDetailMonth(Number(e.target.value));
                      setPage(1);
                    }}
                    className="neu-input h-8 px-2.5 rounded-xl text-[11px] font-bold"
                  >
                    <option value={0}>Bulan Terakhir</option>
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
                      placeholder="Cari SLoc / Material / Batch..."
                      className="neu-input h-8 pl-7 pr-2.5 rounded-xl text-[11px] w-48"
                    />
                  </div>
                </div>
              </div>

              {(data?.records.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                  Belum ada data batch Slow Moving. Klik <strong>Upload Excel Slow Moving</strong> untuk mengimpor.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)] max-h-[380px]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] sticky top-0">
                        <tr>
                          <th className="px-2.5 py-2 text-left">Periode</th>
                          <th className="px-2.5 py-2 text-left">SLoc</th>
                          <th className="px-2.5 py-2 text-left">Material</th>
                          <th className="px-2.5 py-2 text-left">Batch</th>
                          <th className="px-2 py-2 text-center">PASM</th>
                          <th className="px-2 py-2 text-center">UNFIFO</th>
                          <th className="px-2.5 py-2 text-right">BOm</th>
                          <th className="px-2.5 py-2 text-right">EOm (Kg)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {data?.records.map((r) => (
                          <tr key={r.id} className="hover:bg-[var(--neu-row-hover)]">
                            <td className="px-2.5 py-1.5 font-mono font-semibold">{r.periodeLabel}</td>
                            <td className="px-2.5 py-1.5 font-mono font-bold text-[var(--neu-accent)]">
                              {r.sloc}
                              {r.gudangId && (
                                <span className="ml-1 text-[9.5px] text-[var(--neu-text-muted)]">
                                  (G{r.gudangId})
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 font-mono">{r.material}</td>
                            <td className="px-2.5 py-1.5 font-mono">{r.batch || '—'}</td>
                            <td className="px-2 py-1.5 text-center">
                              <span className="px-1.5 py-0.5 rounded bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] font-bold text-[10px]">
                                {r.pasm}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-center text-[10px] font-mono text-[var(--neu-text-muted)]">
                              {r.unfifo || '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono">
                              {r.stokBom.toLocaleString('id-ID')}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-mono font-bold">
                              {r.stockEomKg.toLocaleString('id-ID', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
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
        <KpiSlowMovingUploadModal
          open={uploadOpen}
          onClose={() => setUploadOpen(false)}
          defaultYear={year}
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
