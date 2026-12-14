'use client';

import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from 'recharts';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  formatRepairQty,
  type DailyTrendItem,
  type MoveTypeBreakdownItem,
  type RepairUnitMode,
} from '@/lib/repair-packing';

interface RepairPackingChartsPanelProps {
  isDark: boolean;
  unitMode: RepairUnitMode;
  dailyTrend: DailyTrendItem[];
  trendTotals: { totalMasuk: number; totalKeluar: number; net: number };
  trendRangeStr: string;
  byMoveType: MoveTypeBreakdownItem[];
  moveTypeFilter: string;
  selectedDateFilter?: string;
  loading: boolean;
  onSelectDate: (dateStr: string) => void;
  onToggleMoveType: (moveType: string) => void;
}

const easeOut: [number, number, number, number] = [0.23, 1, 0.32, 1];

export const RepairPackingChartsPanel: React.FC<RepairPackingChartsPanelProps> = ({
  isDark,
  unitMode,
  dailyTrend,
  trendTotals,
  trendRangeStr,
  byMoveType,
  moveTypeFilter,
  selectedDateFilter,
  loading,
  onSelectDate,
  onToggleMoveType,
}) => {
  const colors = useMemo(
    () =>
      isDark
        ? {
            inBar: '#34d399',
            outBar: '#fb7185',
            netLine: '#60a5fa',
            grid: 'rgba(255, 255, 255, 0.08)',
            axis: 'rgba(255, 255, 255, 0.14)',
            tick: '#8a99b2',
            dotFill: '#212630',
            cursor: 'rgba(96, 165, 250, 0.09)',
          }
        : {
            inBar: '#22c55e',
            outBar: '#ef4444',
            netLine: '#2563eb',
            grid: 'rgba(148, 163, 184, 0.25)',
            axis: 'rgba(148, 163, 184, 0.4)',
            tick: '#5a6982',
            dotFill: '#eaf0f7',
            cursor: 'rgba(37, 99, 235, 0.06)',
          },
    [isDark]
  );

  const mvtSummary = useMemo(() => {
    const getVal = (m: MoveTypeBreakdownItem) => (unitMode === 'TON' ? m.ton : m.pcs);
    const totalAbs = byMoveType.reduce((s, m) => s + getVal(m), 0);
    const totalTx = byMoveType.reduce((s, m) => s + m.records, 0);
    let masukVal = 0;
    let netSigned = 0;

    for (const m of byMoveType) {
      const val = getVal(m);
      const isMasuk = m.group === 'Masuk' || m.moveType === '101' || m.moveType === '262';
      if (isMasuk) {
        masukVal += val;
        netSigned += val;
      } else {
        netSigned -= val;
      }
    }

    const masukPct = totalAbs > 0 ? Math.round((masukVal / totalAbs) * 100) : 0;
    const maxRowVal = byMoveType[0] ? getVal(byMoveType[0]) : 1;

    return {
      totalAbs,
      totalTx,
      masukPct,
      netSigned,
      maxRowVal: maxRowVal > 0 ? maxRowVal : 1,
    };
  }, [byMoveType, unitMode]);

  const renderChartTooltip = ({ active, payload, label }: TooltipContentProps) => {
    if (!active || !payload || payload.length === 0) return null;
    const dateLabel = typeof label === 'string' ? label.split('-').reverse().join('/') : String(label ?? '');
    return (
      <div className="neu-float px-3.5 py-2.5 rounded-2xl text-xs min-w-[185px]">
        <p className="font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] mb-1.5 pb-1 border-b border-[var(--neu-divider)]">
          {dateLabel}
        </p>
        <div className="space-y-1">
          {payload.map((entry, idx) => {
            const isNet = entry.dataKey === 'net';
            const num = Number(entry.value ?? 0);
            const dotColor = isNet ? colors.netLine : entry.color || '#64748b';
            const formatted =
              unitMode === 'PCS'
                ? Math.round(num).toLocaleString('id-ID')
                : num.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
            return (
              <div key={`${String(entry.name)}-${idx}`} className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span className="font-medium text-[var(--neu-text-secondary)]">{String(entry.name ?? '')}</span>
                </div>
                <span
                  className={cn(
                    'font-mono font-bold tabular-nums',
                    isNet
                      ? num >= 0
                        ? 'text-[var(--neu-accent)]'
                        : 'text-[var(--neu-red)]'
                      : 'text-[var(--neu-text)]'
                  )}
                >
                  {isNet && num >= 0 ? '+' : ''}
                  {formatted} {unitMode}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <section aria-label="Analisis Pergerakan Material">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* ─── Daily Trend Chart (lg:col-span-7, matches MovementChart) ─── */}
        <motion.article
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: easeOut }}
          className="lg:col-span-7 neu-card p-5 flex flex-col justify-between"
        >
          <div>
            {/* Header & Inline Legend */}
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--neu-divider)]">
              <div>
                <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
                  Tren Pergerakan Harian
                </h2>
                <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
                  GR Masuk vs GI Keluar ({unitMode}) &middot; {trendRangeStr}
                </p>
              </div>
              <div className="flex items-center gap-3.5 text-[11.5px] font-semibold text-[var(--neu-text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors.inBar }} /> Masuk
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors.outBar }} /> Keluar
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors.netLine }} /> Net
                </span>
              </div>
            </div>

            {/* Slim 1-Line Period Totals Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                <span className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                  Total 7H:
                </span>
                <span className="font-bold text-[var(--neu-green)]">
                  +{formatRepairQty(trendTotals.totalMasuk, trendTotals.totalMasuk, unitMode)} {unitMode}
                </span>
                <span className="text-[var(--neu-text-muted)]">&middot;</span>
                <span className="font-bold text-[var(--neu-red)]">
                  -{formatRepairQty(trendTotals.totalKeluar, trendTotals.totalKeluar, unitMode)} {unitMode}
                </span>
                <span className="text-[var(--neu-text-muted)]">&middot;</span>
                <span
                  className={cn(
                    'font-bold',
                    trendTotals.net >= 0 ? 'text-[var(--neu-accent)]' : 'text-[var(--neu-red)]'
                  )}
                >
                  Net {trendTotals.net >= 0 ? '+' : ''}
                  {formatRepairQty(trendTotals.net, trendTotals.net, unitMode)} {unitMode}
                </span>
              </div>

              {selectedDateFilter && (
                <span className="font-mono text-[10px] font-bold text-[var(--neu-accent)]">
                  Fokus: {selectedDateFilter.split('-').reverse().join('/')}
                </span>
              )}
            </div>

            {/* Composed Chart */}
            <div className="relative w-full h-60 pt-1">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={dailyTrend}
                  margin={{ top: 8, right: 10, left: -12, bottom: 4 }}
                  barGap={5}
                  className="cursor-pointer"
                  onClick={(state) => {
                    const lbl = state?.activeLabel;
                    if (typeof lbl === 'string' && lbl) onSelectDate(lbl);
                  }}
                >
                  <CartesianGrid vertical={false} stroke={colors.grid} />
                  <XAxis
                    dataKey="date"
                    axisLine={{ stroke: colors.axis }}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: colors.tick, fontWeight: 600 }}
                    tickFormatter={(val: string) => val.split('-').slice(1).reverse().join('/')}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: colors.tick, fontWeight: 500 }}
                    tickFormatter={(v: number) =>
                      v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : String(Number(v.toFixed(1)))
                    }
                  />
                  <Tooltip content={renderChartTooltip} cursor={{ fill: colors.cursor, radius: 6 }} />
                  <Bar
                    dataKey="masuk"
                    name="Masuk (GR)"
                    fill={colors.inBar}
                    radius={[5, 5, 0, 0]}
                    barSize={19}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="keluar"
                    name="Keluar (GI)"
                    fill={colors.outBar}
                    radius={[5, 5, 0, 0]}
                    barSize={19}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="net"
                    fill={colors.netLine}
                    fillOpacity={0.09}
                    stroke="none"
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="net"
                    name="Net Flow"
                    stroke={colors.netLine}
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: colors.dotFill, strokeWidth: 2.3, stroke: colors.netLine }}
                    activeDot={{ r: 5.5, fill: colors.netLine, strokeWidth: 2, stroke: colors.dotFill }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[var(--neu-divider)] flex items-center justify-between text-[11px] text-[var(--neu-text-muted)]">
            <span>Klik batang grafik untuk fokus ke tanggal tertentu</span>
            <span className="font-mono font-semibold text-[var(--neu-text-secondary)]">{trendRangeStr}</span>
          </div>
        </motion.article>

        {/* ─── Flat Divided SAP Movement Type Summary (lg:col-span-5) ─── */}
        <motion.article
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05, duration: 0.24, ease: easeOut }}
          className="lg:col-span-5 neu-card p-5 flex flex-col justify-between"
          data-purpose="sap-analytics-card"
        >
          <div>
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--neu-divider)]">
              <div>
                <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
                  Ringkasan Pergerakan (SAP)
                </h2>
                <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
                  Klik tipe mutasi untuk menyaring data
                </p>
              </div>
              {moveTypeFilter ? (
                <button
                  type="button"
                  onClick={() => onToggleMoveType('')}
                  className="h-7 px-2.5 rounded-lg text-[11px] font-bold neu-btn text-[var(--neu-red)] inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <X size={11} /> Reset
                </button>
              ) : mvtSummary.totalAbs > 0 ? (
                <span className="neu-chip shrink-0">
                  {mvtSummary.masukPct}% IN / {100 - mvtSummary.masukPct}% OUT
                </span>
              ) : null}
            </div>

            {byMoveType.length === 0 ? (
              <p className="text-xs text-[var(--neu-text-muted)] text-center py-12">
                {loading ? 'Memuat data tipe mutasi...' : 'Tidak ada data pergerakan untuk filter ini.'}
              </p>
            ) : (
              <div className="divide-y divide-[var(--neu-divider)] mt-1">
                {byMoveType.map((mvt) => {
                  const isSelected = moveTypeFilter === mvt.moveType;
                  const isMasuk = mvt.group === 'Masuk' || mvt.moveType === '101' || mvt.moveType === '262';
                  const rowVal = unitMode === 'TON' ? mvt.ton : mvt.pcs;
                  const barPct = Math.min(100, Math.round((rowVal / mvtSummary.maxRowVal) * 100));
                  const sharePct = mvtSummary.totalAbs > 0 ? (rowVal / mvtSummary.totalAbs) * 100 : 0;

                  return (
                    <button
                      key={mvt.moveType}
                      type="button"
                      onClick={() => onToggleMoveType(isSelected ? '' : mvt.moveType)}
                      className={cn(
                        'w-full py-2.5 px-1.5 -mx-1.5 rounded-xl space-y-1.5 text-left transition-colors cursor-pointer',
                        isSelected
                          ? 'bg-[var(--neu-accent-soft)]/50'
                          : 'hover:bg-[var(--neu-row-hover)]/60'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono px-1.5 py-0.5 rounded-md neu-inset-sm font-bold text-[10.5px] text-[var(--neu-text)] shrink-0">
                            {mvt.moveType}
                          </span>
                          <span
                            className={cn(
                              'font-mono px-1.5 py-0.5 rounded-md text-[9.5px] font-bold shrink-0',
                              isMasuk
                                ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                                : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                            )}
                          >
                            {isMasuk ? 'IN' : 'OUT'}
                          </span>
                          <span className="font-semibold text-[var(--neu-text)] truncate">
                            {mvt.description}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="font-mono text-[10.5px] text-[var(--neu-text-muted)]">
                            {mvt.records.toLocaleString('id-ID')} tx
                          </span>
                          <span
                            className={cn(
                              'font-bold text-[12px]',
                              isMasuk ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
                            )}
                          >
                            {isMasuk ? '+' : '-'}
                            {formatRepairQty(mvt.ton, mvt.pcs, unitMode)}
                          </span>
                          <span className="font-mono text-[10.5px] text-[var(--neu-text-muted)] w-10 text-right">
                            {sharePct.toFixed(1)}%
                          </span>
                        </div>
                      </div>

                      <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${barPct}%`,
                            backgroundColor: isMasuk ? colors.inBar : colors.outBar,
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 mt-3 border-t border-[var(--neu-divider)] flex items-center justify-between text-xs">
            <span className="text-[var(--neu-text-muted)] font-mono text-[11px]">
              {byMoveType.length} tipe &middot; {mvtSummary.totalTx.toLocaleString('id-ID')} tx
            </span>
            <div className="flex items-baseline gap-1.5 tabular-nums">
              <span className="text-[11px] text-[var(--neu-text-muted)]">Net Output:</span>
              <span
                className={cn(
                  'font-extrabold text-[13.5px]',
                  mvtSummary.netSigned >= 0 ? 'text-[var(--neu-accent)]' : 'text-[var(--neu-red)]'
                )}
              >
                {mvtSummary.netSigned >= 0 ? '+' : ''}
                {formatRepairQty(mvtSummary.netSigned, mvtSummary.netSigned, unitMode)}{' '}
                <span className="font-mono text-[10.5px] font-medium text-[var(--neu-text-muted)]">
                  {unitMode}
                </span>
              </span>
            </div>
          </div>
        </motion.article>
      </div>
    </section>
  );
};
