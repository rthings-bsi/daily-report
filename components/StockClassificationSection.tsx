'use client';

import React, { useState, useMemo } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { ProcessedStock, ProcessedMovement } from '@/lib/excel-parser';
import { StockReportSummary } from '@/components/StockReport';
import { loadPenampunganSlocs, isPenampunganSloc, classifyBatch } from '@/lib/gudang';
import { useTheme } from './ThemeProvider';

interface StockClassificationSectionProps {
  stocks: ProcessedStock[];
  stockSummary?: StockReportSummary;
  movements: ProcessedMovement[];
}

const fmt1 = (n: number) =>
  n.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const StockClassificationSection: React.FC<StockClassificationSectionProps> = ({
  stocks,
  stockSummary: summaryProp,
  movements,
}) => {
  const { isDark, isFlux } = useTheme();
  const [metricMode, setMetricMode] = useState<'tonnage' | 'tx'>('tonnage');
  const penampunganList = useMemo(() => loadPenampunganSlocs(), []);

  const greenColor = isFlux ? '#8ae052' : isDark ? '#34d399' : '#22c55e';
  const amberColor = isFlux ? (isDark ? '#38bdf8' : '#18443c') : isDark ? '#fbbf24' : '#f59e0b';
  const redColor = isDark ? '#fb7185' : '#ef4444';
  const trackColor = isFlux
    ? isDark
      ? 'rgba(255, 255, 255, 0.07)'
      : '#edf0ea'
    : isDark
      ? 'rgba(255, 255, 255, 0.08)'
      : 'rgba(148, 163, 184, 0.24)';

  const stockMetrics = useMemo(() => {
    const build = (fastCount: number, fastTon: number, slowCount: number, slowTon: number) => {
      const totalItems = fastCount + slowCount;
      const fastPct = totalItems > 0 ? Math.round((fastCount / totalItems) * 100) : 0;
      const slowPct = totalItems > 0 ? 100 - fastPct : 0;
      const totalTon = fastTon + slowTon;
      const fastTonPct = totalTon > 0 ? (fastTon / totalTon) * 100 : 0;
      const slowTonPct = totalTon > 0 ? 100 - fastTonPct : 0;
      return {
        fastCount,
        fastTon,
        slowCount,
        slowTon,
        totalItems,
        fastPct,
        slowPct,
        totalTon,
        fastTonPct,
        slowTonPct,
      };
    };

    if (stocks.length > 0) {
      const nonPenampungan = stocks.filter(
        s => !(s.status === 'Sloc Penampungan' || (penampunganList.length > 0 && isPenampunganSloc(s.sloc)))
      );
      const fast = nonPenampungan.filter(s => s.status === 'Fast Moving');
      const slow = nonPenampungan.filter(s => s.status === 'Slow Moving');
      return build(
        fast.reduce((sum, s) => sum + (s.itemCount ?? 1), 0),
        fast.reduce((sum, s) => sum + (s.tonnage || 0) / 1000, 0),
        slow.reduce((sum, s) => sum + (s.itemCount ?? 1), 0),
        slow.reduce((sum, s) => sum + (s.tonnage || 0) / 1000, 0)
      );
    }

    if (summaryProp) {
      return build(
        summaryProp.fast.count,
        summaryProp.fast.totalTon,
        summaryProp.slow.count,
        summaryProp.slow.totalTon
      );
    }

    return build(0, 0, 0, 0);
  }, [stocks, summaryProp, penampunganList]);

  const txMetrics = useMemo(() => {
    const bucket = {
      Fast: { mi: 0, ki: 0, mt: 0, kt: 0 },
      Slow: { mi: 0, ki: 0, mt: 0, kt: 0 },
    };

    for (const m of movements) {
      const hasPrecomputed = m.fastWeight !== undefined || m.fastCount !== undefined;
      if (hasPrecomputed) {
        const fTon = (m.fastWeight || 0) / 1000;
        const sTon = (m.slowWeight || 0) / 1000;
        const fCount = m.fastCount || 0;
        const sCount = m.slowCount || 0;
        if (m.group === 'Masuk') {
          bucket.Fast.mi += fCount;
          bucket.Fast.mt += fTon;
          bucket.Slow.mi += sCount;
          bucket.Slow.mt += sTon;
        } else if (m.group === 'Keluar') {
          bucket.Fast.ki += fCount;
          bucket.Fast.kt += fTon;
          bucket.Slow.ki += sCount;
          bucket.Slow.kt += sTon;
        }
      } else {
        const status =
          m.movementStatus === 'Slow' || (!m.movementStatus && classifyBatch(m.batch || '') === 'Slow')
            ? 'Slow'
            : 'Fast';
        const weightTon = Math.abs(m.quantity) / 1000;
        if (m.group === 'Masuk') {
          bucket[status].mi += 1;
          bucket[status].mt += weightTon;
        } else if (m.group === 'Keluar') {
          bucket[status].ki += 1;
          bucket[status].kt += weightTon;
        }
      }
    }

    const fastTotalTon = bucket.Fast.mt + bucket.Fast.kt;
    const fastTotalTx = bucket.Fast.mi + bucket.Fast.ki;
    const slowTotalTon = bucket.Slow.mt + bucket.Slow.kt;
    const slowTotalTx = bucket.Slow.mi + bucket.Slow.ki;

    const totalThroughputTon = fastTotalTon + slowTotalTon;
    const totalThroughputTx = fastTotalTx + slowTotalTx;

    const isTx = metricMode === 'tx';
    const fastVal = isTx ? fastTotalTx : fastTotalTon;
    const slowVal = isTx ? slowTotalTx : slowTotalTon;
    const totalVal = isTx ? totalThroughputTx : totalThroughputTon;

    const fastSharePct = totalVal > 0 ? (fastVal / totalVal) * 100 : 0;
    const slowSharePct = totalVal > 0 ? (slowVal / totalVal) * 100 : 0;

    const maxSingleFlow = isTx
      ? Math.max(bucket.Fast.mi, bucket.Fast.ki, bucket.Slow.mi, bucket.Slow.ki)
      : Math.max(bucket.Fast.mt, bucket.Fast.kt, bucket.Slow.mt, bucket.Slow.kt);
    const flowBarPct = (val: number) =>
      val > 0 && maxSingleFlow > 0 ? Math.max(4, Math.round((val / maxSingleFlow) * 100)) : 0;

    return {
      fast: {
        totalTon: fastTotalTon,
        totalTx: fastTotalTx,
        masukTon: bucket.Fast.mt,
        masukTx: bucket.Fast.mi,
        keluarTon: bucket.Fast.kt,
        keluarTx: bucket.Fast.ki,
        masukBarPct: flowBarPct(isTx ? bucket.Fast.mi : bucket.Fast.mt),
        keluarBarPct: flowBarPct(isTx ? bucket.Fast.ki : bucket.Fast.kt),
        sharePct: fastSharePct,
      },
      slow: {
        totalTon: slowTotalTon,
        totalTx: slowTotalTx,
        masukTon: bucket.Slow.mt,
        masukTx: bucket.Slow.mi,
        keluarTon: bucket.Slow.kt,
        keluarTx: bucket.Slow.ki,
        masukBarPct: flowBarPct(isTx ? bucket.Slow.mi : bucket.Slow.mt),
        keluarBarPct: flowBarPct(isTx ? bucket.Slow.ki : bucket.Slow.kt),
        sharePct: slowSharePct,
      },
      totalThroughputTon,
      totalThroughputTx,
    };
  }, [movements, metricMode]);

  const activeFastStockPct = metricMode === 'tonnage' ? stockMetrics.fastTonPct : stockMetrics.fastPct;
  const activeSlowStockPct = metricMode === 'tonnage' ? stockMetrics.slowTonPct : stockMetrics.slowPct;
  const totalBasis = metricMode === 'tonnage' ? stockMetrics.totalTon : stockMetrics.totalItems;

  const CIRC = 2 * Math.PI * 38;
  const fastArc = totalBasis > 0 ? (activeFastStockPct / 100) * CIRC : 0;
  const slowArc = totalBasis > 0 ? (activeSlowStockPct / 100) * CIRC : 0;

  const stockCallouts = [
    {
      key: 'fast',
      label: 'FAST MOVING',
      borderColor: greenColor,
      textCls: 'text-[var(--neu-green)]',
      badgeCls: 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]',
      pct: activeFastStockPct,
      ton: stockMetrics.fastTon,
      count: stockMetrics.fastCount,
    },
    {
      key: 'slow',
      label: 'SLOW MOVING',
      borderColor: amberColor,
      textCls: 'text-[var(--neu-amber)]',
      badgeCls: 'bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]',
      pct: activeSlowStockPct,
      ton: stockMetrics.slowTon,
      count: stockMetrics.slowCount,
    },
  ];

  const flowRows = [
    { key: 'fast', label: 'Fast Moving', dotColor: greenColor, m: txMetrics.fast },
    { key: 'slow', label: 'Slow Moving', dotColor: amberColor, m: txMetrics.slow },
  ];

  return (
    <section
      aria-label="Distribusi Stok & Transaksi per Klasifikasi"
      className="neu-card p-5 flex flex-col justify-between gap-4 h-full"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--neu-divider)]">
        <div>
          <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
            Klasifikasi Fast vs Slow
          </h2>
          <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
            Komposisi stok gudang &amp; arus throughput
          </p>
        </div>

        <div className="neu-inset-sm p-0.5 rounded-xl inline-flex items-center text-[11px] font-bold shrink-0">
          <button
            type="button"
            onClick={() => setMetricMode('tonnage')}
            className={`px-2.5 py-1 rounded-lg transition-neu cursor-pointer ${
              metricMode === 'tonnage'
                ? 'bg-[var(--neu-surface)] shadow-[var(--neu-shadow-xs)] text-[var(--neu-accent)]'
                : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
            }`}
          >
            TON
          </button>
          <button
            type="button"
            onClick={() => setMetricMode('tx')}
            className={`px-2.5 py-1 rounded-lg transition-neu cursor-pointer ${
              metricMode === 'tx'
                ? 'bg-[var(--neu-surface)] shadow-[var(--neu-shadow-xs)] text-[var(--neu-accent)]'
                : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
            }`}
          >
            TX
          </button>
        </div>
      </div>

      {/* Zone 1: Split Donut Gauge + Vertical Accent Stock Callouts */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center py-1">
        <div className="sm:col-span-5 flex flex-col items-center justify-center">
          <div className="relative w-[124px] h-[124px] rounded-full neu-inset-sm p-2 flex items-center justify-center">
            <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="38" fill="transparent" stroke={trackColor} strokeWidth="10" />
              {totalBasis > 0 && (
                <>
                  <circle
                    cx="50"
                    cy="50"
                    r="38"
                    fill="transparent"
                    stroke={greenColor}
                    strokeWidth="10"
                    strokeDasharray={`${fastArc} ${CIRC}`}
                    strokeDashoffset={0}
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="38"
                    fill="transparent"
                    stroke={amberColor}
                    strokeWidth="10"
                    strokeDasharray={`${slowArc} ${CIRC}`}
                    strokeDashoffset={-fastArc}
                  />
                </>
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
              <span className="text-[17px] font-extrabold text-[var(--neu-text)] tabular-nums leading-none">
                {metricMode === 'tonnage'
                  ? fmt1(stockMetrics.totalTon)
                  : stockMetrics.totalItems.toLocaleString('id-ID')}
              </span>
              <span className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] mt-1">
                {metricMode === 'tonnage' ? 'TON STOK' : 'ITEM STOK'}
              </span>
            </div>
          </div>
        </div>

        <div className="sm:col-span-7 space-y-2.5">
          {stockCallouts.map((c) => (
            <div
              key={c.key}
              className="pl-3 py-1 border-l-[3px] rounded-r-lg"
              style={{ borderLeftColor: c.borderColor }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`font-mono text-[10.5px] font-bold uppercase tracking-wider ${c.textCls}`}>
                  {c.label}
                </span>
                <span className={`px-2 py-0.5 rounded-md font-mono text-[10.5px] font-bold tabular-nums ${c.badgeCls}`}>
                  {c.pct.toFixed(0)}%
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-0.5 tabular-nums">
                <span className="text-[18px] font-extrabold text-[var(--neu-text)]">
                  {metricMode === 'tonnage'
                    ? `${fmt1(c.ton)} TON`
                    : `${c.count.toLocaleString('id-ID')} item`}
                </span>
                <span className="font-mono text-[11px] text-[var(--neu-text-muted)]">
                  {metricMode === 'tonnage'
                    ? `${c.count.toLocaleString('id-ID')} item`
                    : `${fmt1(c.ton)} TON`}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Zone 2: Recessed Throughput Instrument Tray */}
      <div className="rounded-2xl neu-inset-sm p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--neu-divider)] text-xs tabular-nums">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
              ARUS THROUGHPUT
            </span>
            <strong className="text-[13px] font-extrabold text-[var(--neu-text)]">
              {metricMode === 'tonnage'
                ? `${fmt1(txMetrics.totalThroughputTon)} TON`
                : `${txMetrics.totalThroughputTx.toLocaleString('id-ID')} TRX`}
            </strong>
          </div>
          <span className="font-mono text-[10.5px] font-bold text-[var(--neu-text-muted)]">
            Fast {txMetrics.fast.sharePct.toFixed(1)}% &middot; Slow {txMetrics.slow.sharePct.toFixed(1)}%
          </span>
        </div>

        {flowRows.map((row, idx) => (
          <div
            key={row.key}
            className={idx > 0 ? 'pt-2.5 border-t border-[var(--neu-divider)]' : undefined}
          >
            <div className="flex items-center justify-between text-xs tabular-nums mb-1.5">
              <span className="font-bold text-[var(--neu-text)] flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: row.dotColor }} />
                {row.label}
              </span>
              <span className="font-bold text-[var(--neu-text)]">
                {metricMode === 'tonnage'
                  ? `${fmt1(row.m.totalTon)} TON `
                  : `${row.m.totalTx.toLocaleString('id-ID')} tx `}
                <span className="font-mono text-[10.5px] font-normal text-[var(--neu-text-muted)]">
                  (
                  {metricMode === 'tonnage'
                    ? `${row.m.totalTx.toLocaleString('id-ID')} tx`
                    : `${fmt1(row.m.totalTon)} TON`}
                  )
                </span>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums mb-1">
                  <span className="inline-flex items-center gap-1 text-[var(--neu-text-muted)]">
                    <ArrowDownLeft size={11} className="text-[var(--neu-green)] shrink-0" />
                    Masuk
                  </span>
                  <strong className="text-[var(--neu-green)] truncate">
                    {metricMode === 'tonnage' ? (
                      <>
                        +{fmt1(row.m.masukTon)} TON{' '}
                        <span className="font-mono text-[10px] text-[var(--neu-text-muted)] font-normal">
                          ({row.m.masukTx})
                        </span>
                      </>
                    ) : (
                      <>
                        +{row.m.masukTx.toLocaleString('id-ID')} tx{' '}
                        <span className="font-mono text-[10px] text-[var(--neu-text-muted)] font-normal">
                          ({fmt1(row.m.masukTon)})
                        </span>
                      </>
                    )}
                  </strong>
                </div>
                <div
                  className="w-full h-1.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: trackColor }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${row.m.masukBarPct}%`, backgroundColor: greenColor }}
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums mb-1">
                  <span className="inline-flex items-center gap-1 text-[var(--neu-text-muted)]">
                    <ArrowUpRight size={11} className="text-[var(--neu-red)] shrink-0" />
                    Keluar
                  </span>
                  <strong className="text-[var(--neu-red)] truncate">
                    {metricMode === 'tonnage' ? (
                      <>
                        -{fmt1(row.m.keluarTon)} TON{' '}
                        <span className="font-mono text-[10px] text-[var(--neu-text-muted)] font-normal">
                          ({row.m.keluarTx})
                        </span>
                      </>
                    ) : (
                      <>
                        -{row.m.keluarTx.toLocaleString('id-ID')} tx{' '}
                        <span className="font-mono text-[10px] text-[var(--neu-text-muted)] font-normal">
                          ({fmt1(row.m.keluarTon)})
                        </span>
                      </>
                    )}
                  </strong>
                </div>
                <div
                  className="w-full h-1.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: trackColor }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${row.m.keluarBarPct}%`, backgroundColor: redColor }}
                  />
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
