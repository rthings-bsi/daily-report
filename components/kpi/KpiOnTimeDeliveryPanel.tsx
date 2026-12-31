'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  OtdMonthComputed,
  OtdScopeMode,
  OtdYearSummary,
} from '@/lib/kpi-on-time-delivery';
import { KpiOnTimeDeliveryUploadModal } from './KpiOnTimeDeliveryUploadModal';
import { fmtPctId, fmtPtsId, parseApiJson, type KpiAssessmentDTO } from './kpi-ui-helpers';

interface OtdApiPayload {
  year: number;
  availableYears: number[];
  scopeMode: OtdScopeMode;
  monthlyMetrics: OtdMonthComputed[];
  summary: OtdYearSummary;
  linkedAssessmentId: string | null;
  sourceFileName: string | null;
  updatedAt: string | null;
  canManage: boolean;
  effectiveOwner?: string;
  error?: string;
}

interface KpiOnTimeDeliveryPanelProps {
  assessments: KpiAssessmentDTO[];
  canManage: boolean;
  ownerFilter?: string;
  currentUsername?: string;
  onAssessmentSynced: (assessmentId: string) => void;
}

export const KpiOnTimeDeliveryPanel: React.FC<KpiOnTimeDeliveryPanelProps> = ({
  assessments,
  canManage,
  ownerFilter,
  currentUsername,
  onAssessmentSynced,
}) => {
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [scopeMode, setScopeMode] = useState<OtdScopeMode>('all');

  const [data, setData] = useState<OtdApiPayload | null>(null);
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
      qs.set('scopeMode', scopeMode);
      if (ownerFilter) qs.set('owner', ownerFilter);

      const res = await fetch(`/api/kpi/on-time-delivery?${qs.toString()}`, {
        cache: 'no-store',
      });
      const json = await parseApiJson<OtdApiPayload>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal memuat On Time Delivery');
      setData(json);
      if (overrideYear && json.year !== year) setYear(json.year);
      if (json.linkedAssessmentId) {
        setTargetAssessmentId((prev) => prev || json.linkedAssessmentId || '');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat On Time Delivery');
    } finally {
      setLoading(false);
    }
  }, [year, scopeMode, ownerFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const eligibleAssessments = assessments.filter((a) =>
    a.indicators.some((i) => i.code === 'on_time_delivery')
  );

  const handleSync = async () => {
    const picked = targetAssessmentId || data?.linkedAssessmentId || eligibleAssessments[0]?.id;
    if (!picked) {
      setErrorMsg('Belum ada scorecard dengan template Operator Loading.');
      return;
    }
    setSyncing(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/kpi/on-time-delivery/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year: data?.year ?? year,
          scopeMode,
          assessmentId: picked,
          owner: ownerFilter || currentUsername,
        }),
      });
      const json = await parseApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal menyinkronkan ke scorecard');
      showToast(
        `On Time Delivery (${scopeMode === 'gate_13_1' ? 'Gate 13.1' : 'Semua Shipment'}) tersinkron ke scorecard.`
      );
      onAssessmentSynced(picked);
      void loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyinkronkan');
    } finally {
      setSyncing(false);
    }
  };

  const handleDelete = async () => {
    const targetYear = data?.year ?? year;
    if (!window.confirm(`Hapus semua data On Time Delivery tahun ${targetYear}?`)) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({ year: String(targetYear) });
      if (ownerFilter) qs.set('owner', ownerFilter);
      const res = await fetch(`/api/kpi/on-time-delivery?${qs.toString()}`, {
        method: 'DELETE',
      });
      const json = await parseApiJson<{ deletedCount?: number; error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus data');
      showToast(`Data berhasil dihapus (${json.deletedCount ?? 0} bulan).`);
      void loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus data');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="kpi-panel space-y-4">
      <div className="kpi-toolbar">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Tahun"
            value={data?.year ?? year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="neu-input h-9 px-3 rounded-xl text-xs font-bold cursor-pointer"
          >
            {(data?.availableYears?.length ? data.availableYears : [year]).map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <select
            aria-label="Cakupan pengiriman"
            value={scopeMode}
            onChange={(e) => setScopeMode(e.target.value as OtdScopeMode)}
            className="neu-input h-9 px-3 rounded-xl text-xs font-bold cursor-pointer"
            title="Pilih sumber angka untuk KPI On Time Delivery"
          >
            <option value="all">Semua Shipment</option>
            <option value="gate_13_1">Gate 13.1</option>
          </select>
          <p className="text-xs text-[var(--neu-text-muted)]">Judge kosong dihitung sebagai ONTIME.</p>

          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="neu-btn-primary sm:ml-auto h-9 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Upload size={13} /> Upload Data
              </button>
              <button
                type="button"
                disabled={deleting || !data?.summary.monthsWithData}
                onClick={handleDelete}
                title="Hapus data On Time Delivery"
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
          Memuat data On Time Delivery...
        </div>
      ) : data ? (
        <>
          <div className="kpi-summary">
            <div>
              <div className="kpi-label">
                Total Shipment ({scopeMode === 'gate_13_1' ? 'Gate 13.1' : 'Semua'})
              </div>
              <div className="text-xl font-extrabold font-mono mt-1">
                {data.summary.totalShipment.toLocaleString('id-ID')}
              </div>
            </div>
            <div>
              <div className="kpi-label">
                ONTIME (+ Judge Kosong)
              </div>
              <div className="text-xl font-extrabold font-mono text-[var(--neu-green)] mt-1">
                {data.summary.effectiveOntime.toLocaleString('id-ID')}
              </div>
              <div className="text-[10px] text-[var(--neu-text-muted)] font-mono mt-0.5">
                {data.summary.ontime.toLocaleString('id-ID')} + {data.summary.judgeKosong.toLocaleString('id-ID')} kosong
              </div>
            </div>
            <div>
              <div className="kpi-label">
                Delay
              </div>
              <div className="text-xl font-extrabold font-mono text-[var(--neu-red)] mt-1">
                {data.summary.delay.toLocaleString('id-ID')}
              </div>
            </div>
            <div>
              <div className="kpi-label">
                % ONTIME Keseluruhan
              </div>
              <div className="text-xl font-extrabold font-mono text-[var(--neu-accent)] mt-1">
                {data.summary.overallAchPct !== null ? fmtPctId(data.summary.overallAchPct) : '—'}
              </div>
              {data.summary.avgPoints !== null && (
                <div className="text-[10px] text-[var(--neu-text-muted)] font-mono mt-0.5">
                  Rata-rata poin: {fmtPtsId(data.summary.avgPoints)}
                </div>
              )}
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
                disabled={syncing || data.summary.monthsWithData === 0}
                onClick={handleSync}
                className="neu-btn h-8 px-3 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
                Sinkronkan ke Scorecard ({scopeMode === 'gate_13_1' ? 'Gate 13.1' : 'Semua'})
              </button>
            </div>
          )}

          <div className="neu-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--neu-divider)] text-[10px] uppercase text-[var(--neu-text-muted)]">
                  <th className="text-left px-4 py-2.5">Bulan</th>
                  <th className="text-right px-2.5 py-2.5">Total</th>
                  <th className="text-right px-2.5 py-2.5">ONTIME</th>
                  <th className="text-right px-2.5 py-2.5">Delay</th>
                  <th className="text-right px-2.5 py-2.5">Kosong</th>
                  <th className="text-right px-2.5 py-2.5 text-[var(--neu-green)]">Eff. ONTIME</th>
                  <th className="text-right px-2.5 py-2.5 text-[var(--neu-accent)]">% ONTIME</th>
                  <th className="text-right px-2.5 py-2.5 border-l border-[var(--neu-divider)]">G13.1 Tot</th>
                  <th className="text-right px-2.5 py-2.5">G13.1 OT</th>
                  <th className="text-right px-2.5 py-2.5">G13.1 Delay</th>
                  <th className="text-right px-2.5 py-2.5">G13.1 %</th>
                  <th className="text-right px-4 py-2.5 border-l border-[var(--neu-divider)]">Poin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--neu-divider)]">
                {data.monthlyMetrics.map((m) => (
                  <tr key={m.month} className="hover:bg-[var(--neu-accent-soft)]/30">
                    <td className="px-4 py-2 font-bold">{m.label}</td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      {m.totalShipment > 0 ? m.totalShipment.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      {m.totalShipment > 0 ? m.ontime.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-[var(--neu-red)]">
                      {m.totalShipment > 0 ? m.delay.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      {m.totalShipment > 0 ? m.judgeKosong.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono font-bold text-[var(--neu-green)]">
                      {m.totalShipment > 0 ? m.effectiveOntime.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono font-bold text-[var(--neu-accent)]">
                      {m.achievementPct !== null ? fmtPctId(m.achievementPct) : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono border-l border-[var(--neu-divider)]">
                      {m.gate131Total > 0 ? m.gate131Total.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      {m.gate131Total > 0 ? m.gate131EffectiveOntime.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-[var(--neu-red)]">
                      {m.gate131Total > 0 ? m.gate131Delay.toLocaleString('id-ID') : '—'}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono font-bold">
                      {m.gate131AchievementPct !== null ? fmtPctId(m.gate131AchievementPct) : '—'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono font-bold border-l border-[var(--neu-divider)]">
                      {m.points !== null ? fmtPtsId(m.points) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <KpiOnTimeDeliveryUploadModal
        open={uploadOpen}
        defaultYear={data?.year ?? year}
        onClose={() => setUploadOpen(false)}
        onImported={(yr) => {
          showToast(`Data On Time Delivery ${yr} berhasil disimpan.`);
          void loadData(yr);
        }}
      />
    </div>
  );
};
