'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { GUDANG_LIST } from '@/lib/gudang';
import {
  TX_ACC_INCLUDED_MVTS_LIST,
  type TxAccFailedRow,
  type TxAccMonthlyComputed,
  type TxAccYearSummary,
} from '@/lib/kpi-transaction-accuracy';
import { KpiTransactionAccuracyUploadModal } from './KpiTransactionAccuracyUploadModal';
import { fmtPctId, fmtPtsId, parseApiJson, type KpiAssessmentDTO } from './kpi-ui-helpers';

interface TxAccGudangRow {
  gudangId: number | null;
  gudangName: string;
  prefix: string;
  totalCount: number;
  accurateCount: number;
  failedCount: number;
  achPct: number;
}

interface TxAccApiPayload {
  year: number;
  availableYears: number[];
  gudangId: number;
  scopeLabel: string;
  monthlyMetrics: TxAccMonthlyComputed[];
  summary: TxAccYearSummary;
  linkedAssessmentId: string | null;
  gudangBreakdown: TxAccGudangRow[];
  records: TxAccFailedRow[];
  totalRecords: number;
  page: number;
  limit: number;
  canManage: boolean;
  effectiveOwner?: string;
  allowedGudangs?: number[] | null;
  lockedGudangId?: number | null;
  error?: string;
}

interface KpiTransactionAccuracyPanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  allowedGudangs?: number[] | null;
  ownerFilter?: string;
  currentUsername?: string;
  onOwnerResetToSelf?: () => void;
  onAssessmentSynced: (assessmentId: string) => void;
}

export const KpiTransactionAccuracyPanel: React.FC<KpiTransactionAccuracyPanelProps> = ({
  assessments,
  canManage,
  allowedGudangs = null,
  ownerFilter,
  currentUsername,
  onOwnerResetToSelf,
  onAssessmentSynced,
}) => {
  const isScoped = Array.isArray(allowedGudangs);
  const scopedGudangs = isScoped
    ? GUDANG_LIST.filter((g) => allowedGudangs.includes(g.gudangId))
    : GUDANG_LIST;

  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [gudangId, setGudangId] = useState<number>(
    isScoped && allowedGudangs.length === 1 ? allowedGudangs[0] : 0
  );
  const [monthFilter, setMonthFilter] = useState<number>(0);
  const [mvtFilter, setMvtFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<TxAccApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [targetAssessmentId, setTargetAssessmentId] = useState('');

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  const loadData = useCallback(async (overrideYear?: number) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      const targetYear = overrideYear ?? year;
      if (targetYear) qs.set('year', String(targetYear));
      qs.set('gudangId', String(gudangId));
      if (monthFilter > 0) qs.set('month', String(monthFilter));
      if (mvtFilter !== 'all') qs.set('mvt', mvtFilter);
      if (search.trim()) qs.set('search', search.trim());
      qs.set('page', String(page));
      qs.set('limit', '50');
      if (ownerFilter) qs.set('owner', ownerFilter);

      const res = await fetch(`/api/kpi/transaction-accuracy?${qs.toString()}`, {
        cache: 'no-store',
      });
      const json = await parseApiJson<TxAccApiPayload>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal memuat Transaction Accuracy');
      setData(json);
      if (overrideYear && json.year !== year) setYear(json.year);
      if (json.linkedAssessmentId) {
        setTargetAssessmentId((prev) => prev || json.linkedAssessmentId || '');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat Transaction Accuracy');
    } finally {
      setLoading(false);
    }
  }, [year, gudangId, monthFilter, mvtFilter, search, page, ownerFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const eligibleAssessments = assessments.filter((a) =>
    a.indicators.some((i) => i.code === 'transaction_accuracy')
  );

  const handleSync = async () => {
    const picked = targetAssessmentId || data?.linkedAssessmentId || eligibleAssessments[0]?.id;
    if (!picked) {
      setErrorMsg('Belum ada scorecard dengan template Operator / Operator Loading.');
      return;
    }
    setSyncing(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/kpi/transaction-accuracy/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year: data?.year ?? year,
          gudangId,
          assessmentId: picked,
          owner: ownerFilter || currentUsername,
        }),
      });
      const json = await parseApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal menyinkronkan ke scorecard');
      showToast('Transaction Accuracy berhasil disinkronkan ke scorecard.');
      onAssessmentSynced(picked);
      void loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyinkronkan');
    } finally {
      setSyncing(false);
    }
  };

  const handleDelete = async () => {
    const label = monthFilter > 0 ? `bulan ${monthFilter}/${year}` : `tahun ${year}`;
    if (!window.confirm(`Hapus data Transaction Accuracy ${label}?`)) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({ year: String(data?.year ?? year), gudangId: String(gudangId) });
      if (monthFilter > 0) qs.set('month', String(monthFilter));
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/transaction-accuracy?${qs.toString()}`, {
        method: 'DELETE',
      });
      const json = await parseApiJson<{ deletedCount?: number; error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus data');
      showToast(`Data berhasil dihapus (${(json.deletedCount ?? 0).toLocaleString('id-ID')} baris).`);
      void loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus data');
    } finally {
      setDeleting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil((data?.totalRecords ?? 0) / (data?.limit ?? 50)));

  return (
    <div className="space-y-4">
      <div className="neu-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center shrink-0">
            <ShieldAlert size={18} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
              Transaction Accuracy (MB51)
            </h3>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={data?.year ?? year}
            onChange={(e) => {
              setYear(Number(e.target.value));
              setPage(1);
            }}
            className="neu-input h-9 px-3 rounded-xl text-xs font-bold cursor-pointer"
          >
            {(data?.availableYears?.length ? data.availableYears : [year]).map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <select
            value={gudangId}
            disabled={isScoped && scopedGudangs.length <= 1}
            onChange={(e) => {
              setGudangId(Number(e.target.value));
              setPage(1);
            }}
            className="neu-input h-9 px-3 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-80"
          >
            {(!isScoped || scopedGudangs.length > 1) && <option value={0}>Semua Gudang</option>}
            {scopedGudangs.map((g) => (
              <option key={g.gudangId} value={g.gudangId}>
                {g.name} ({g.prefix})
              </option>
            ))}
          </select>

          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="neu-btn-primary h-9 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Upload size={13} /> Upload MB51
              </button>
              <button
                type="button"
                disabled={deleting || !data?.summary.totalTransactions}
                onClick={handleDelete}
                title="Hapus data Transaction Accuracy"
                className="neu-btn h-9 px-3 rounded-xl text-xs font-bold text-[var(--neu-red)] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>
      </div>

      {toastMsg && (
        <div className="neu-card px-4 py-2.5 text-xs font-bold text-[var(--neu-green)] bg-[var(--neu-green-soft)]">
          {toastMsg}
        </div>
      )}
      {errorMsg && (
        <div className="neu-card px-4 py-2.5 text-xs font-bold text-[var(--neu-red)] bg-[var(--neu-red-soft)] flex items-center gap-2">
          <AlertCircle size={14} /> {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="neu-card p-10 flex items-center justify-center gap-2 text-xs text-[var(--neu-text-muted)]">
          <Loader2 size={18} className="animate-spin text-[var(--neu-accent)]" />
          Memuat data Transaction Accuracy...
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="neu-card p-4">
              <div className="text-[10.5px] font-bold uppercase text-[var(--neu-text-muted)]">Total Transaksi</div>
              <div className="text-xl font-extrabold font-mono mt-1">
                {data.summary.totalTransactions.toLocaleString('id-ID')}
              </div>
            </div>
            <div className="neu-card p-4">
              <div className="text-[10.5px] font-bold uppercase text-[var(--neu-green)]">Transaksi Benar</div>
              <div className="text-xl font-extrabold font-mono text-[var(--neu-green)] mt-1">
                {data.summary.totalAccurate.toLocaleString('id-ID')}
              </div>
            </div>
            <div className="neu-card p-4">
              <div className="text-[10.5px] font-bold uppercase text-[var(--neu-red)]">Gagal (Tanpa Unloading Point)</div>
              <div className="text-xl font-extrabold font-mono text-[var(--neu-red)] mt-1">
                {data.summary.totalFailed.toLocaleString('id-ID')}
              </div>
              <div className="text-[10.5px] text-[var(--neu-text-muted)] font-mono mt-0.5">
                Filter Mvt: {TX_ACC_INCLUDED_MVTS_LIST.join(', ')}
              </div>
            </div>
            <div className="neu-card p-4">
              <div className="text-[10.5px] font-bold uppercase text-[var(--neu-accent)]">Akurasi Keseluruhan</div>
              <div className="text-xl font-extrabold font-mono text-[var(--neu-accent)] mt-1">
                {data.summary.overallAchPct !== null ? fmtPctId(data.summary.overallAchPct) : '—'}
              </div>
            </div>
          </div>

          {canManage && eligibleAssessments.length > 0 && (
            <div className="neu-card p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <select
                value={targetAssessmentId || data.linkedAssessmentId || eligibleAssessments[0]?.id || ''}
                onChange={(e) => setTargetAssessmentId(e.target.value)}
                className="neu-input h-8 px-2.5 rounded-xl font-bold flex-1 min-w-[200px] cursor-pointer"
              >
                {eligibleAssessments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.employeeName} ({a.jabatan} · {a.periode})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={syncing || data.summary.totalTransactions === 0}
                onClick={handleSync}
                className="neu-btn h-8 px-3 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
                Sinkronkan ke Scorecard
              </button>
            </div>
          )}

          <div className="neu-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--neu-divider)] text-[10.5px] uppercase text-[var(--neu-text-muted)]">
                  <th className="text-left px-4 py-2.5">Bulan</th>
                  <th className="text-right px-3 py-2.5">Total</th>
                  <th className="text-right px-3 py-2.5">Benar</th>
                  <th className="text-right px-3 py-2.5">Gagal (Unl. Kosong)</th>
                  <th className="text-right px-3 py-2.5">Akurasi %</th>
                  <th className="text-right px-4 py-2.5">Poin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--neu-divider)]">
                {data.monthlyMetrics.map((m) => (
                  <tr
                    key={m.month}
                    onClick={() => {
                      setMonthFilter((prev) => (prev === m.month ? 0 : m.month));
                      setPage(1);
                    }}
                    className={`cursor-pointer hover:bg-[var(--neu-accent-soft)]/40 ${
                      monthFilter === m.month ? 'bg-[var(--neu-accent-soft)]' : ''
                    }`}
                  >
                    <td className="px-4 py-2 font-bold">{m.label}</td>
                    <td className="px-3 py-2 text-right font-mono">{m.hasData ? m.totalCount.toLocaleString('id-ID') : '—'}</td>
                    <td className="px-3 py-2 text-right font-mono text-[var(--neu-green)]">{m.hasData ? m.accurateCount.toLocaleString('id-ID') : '—'}</td>
                    <td className="px-3 py-2 text-right font-mono text-[var(--neu-red)]">{m.hasData ? m.failedCount.toLocaleString('id-ID') : '—'}</td>
                    <td className="px-3 py-2 text-right font-mono font-bold">{m.achievementPct !== null ? fmtPctId(m.achievementPct) : '—'}</td>
                    <td className="px-4 py-2 text-right font-mono font-bold">{m.points !== null ? fmtPtsId(m.points) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.gudangBreakdown.length > 0 && (
            <div className="neu-card p-4 space-y-2.5">
              <div className="text-xs font-extrabold">Breakdown per Gudang ({data.scopeLabel})</div>
              <div className="flex flex-wrap gap-2">
                {data.gudangBreakdown.map((g) => (
                  <button
                    key={String(g.gudangId)}
                    type="button"
                    onClick={() => {
                      if (!isScoped && g.gudangId) {
                        setGudangId((prev) => (prev === g.gudangId ? 0 : g.gudangId!));
                        setPage(1);
                      }
                    }}
                    className="px-3 py-2 rounded-xl neu-inset-sm text-left text-[11px] cursor-pointer hover:opacity-90"
                  >
                    <div className="font-extrabold">{g.gudangName}</div>
                    <div className="font-mono text-[var(--neu-text-muted)]">
                      {g.accurateCount.toLocaleString('id-ID')}/{g.totalCount.toLocaleString('id-ID')} ·{' '}
                      <span className={g.failedCount > 0 ? 'text-[var(--neu-red)] font-bold' : 'text-[var(--neu-green)] font-bold'}>
                        {fmtPctId(g.achPct)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="neu-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold">Detail Transaksi Gagal (Unloading Point Kosong)</h4>
                <p className="text-[11px] text-[var(--neu-text-muted)]">
                  Menampilkan {data.records.length} dari {data.totalRecords.toLocaleString('id-ID')} transaksi gagal
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={mvtFilter}
                  onChange={(e) => {
                    setMvtFilter(e.target.value);
                    setPage(1);
                  }}
                  className="neu-input h-8 px-2.5 rounded-xl text-xs font-bold cursor-pointer"
                >
                  <option value="all">Semua Mvt</option>
                  {TX_ACC_INCLUDED_MVTS_LIST.map((m) => (
                    <option key={m} value={m}>
                      Mvt {m}
                    </option>
                  ))}
                </select>
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)]" />
                  <input
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Cari Order / SLoc / User..."
                    className="neu-input h-8 pl-7 pr-3 rounded-xl text-xs w-48"
                  />
                </div>
              </div>
            </div>

            {data.records.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--neu-text-muted)]">
                Tidak ada transaksi gagal (Unloading Point kosong) pada filter ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px]">
                  <thead>
                    <tr className="border-b border-[var(--neu-divider)] text-[10.5px] uppercase text-[var(--neu-text-muted)]">
                      <th className="text-left px-2.5 py-2">Posting Date</th>
                      <th className="text-left px-2.5 py-2">SLoc</th>
                      <th className="text-center px-2.5 py-2">Mvt</th>
                      <th className="text-left px-2.5 py-2">Mat. Doc</th>
                      <th className="text-left px-2.5 py-2">Order</th>
                      <th className="text-left px-2.5 py-2">Material</th>
                      <th className="text-left px-2.5 py-2">Batch</th>
                      <th className="text-right px-2.5 py-2">Qty</th>
                      <th className="text-left px-2.5 py-2">User</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--neu-divider)] font-mono">
                    {data.records.map((r, idx) => (
                      <tr key={`${r.matDoc}-${r.matDocItem}-${idx}`}>
                        <td className="px-2.5 py-2 whitespace-nowrap">{r.postDate}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap font-bold text-[var(--neu-accent)]">
                          {r.sloc} {r.gudangId ? `(G${r.gudangId})` : ''}
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <span className="px-2 py-0.5 rounded-md bg-[var(--neu-red-soft)] text-[var(--neu-red)] font-bold">
                            {r.mvt}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap">{r.matDoc}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap">{r.orderNo || '—'}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap">{r.material || '—'}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap">{r.batch || '—'}</td>
                        <td className="px-2.5 py-2 text-right whitespace-nowrap">{r.qty.toLocaleString('id-ID')}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap font-semibold">{r.userName || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 text-[11px] text-[var(--neu-text-muted)]">
                <span>
                  Halaman {page} dari {totalPages}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="neu-btn p-1.5 rounded-lg disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="neu-btn p-1.5 rounded-lg disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}

      <KpiTransactionAccuracyUploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onImported={(firstYear) => {
          onOwnerResetToSelf?.();
          showToast('Data Transaction Accuracy MB51 berhasil disimpan.');
          void loadData(firstYear);
        }}
      />
    </div>
  );
};
