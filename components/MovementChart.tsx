'use client';

import React from 'react';
import {
  Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Line, Area, ComposedChart,
} from 'recharts';
import { ProcessedMovement } from '@/lib/excel-parser';
import { motion } from 'framer-motion';
import { useTheme } from './ThemeProvider';

interface TrendItem {
  date: string;
  masuk: number;
  keluar: number;
}

interface MovementChartProps {
  data: ProcessedMovement[];
  condensed?: boolean;
  useAllData?: boolean;
  selectedGudang?: number | null;
  startDate?: string;
  endDate?: string;
  selectedShift?: number | null;
}

const easeOut: [number, number, number, number] = [0.23, 1, 0.32, 1];

export const MovementChart: React.FC<MovementChartProps> = ({
  data,
  condensed = false,
  useAllData = false,
  selectedGudang = null,
  startDate = '',
  endDate = '',
  selectedShift = null,
}) => {
  const { isDark, isFlux } = useTheme();
  const [trendData, setTrendData] = React.useState<TrendItem[] | null>(null);

  React.useEffect(() => {
    if (!useAllData) return;
    let cancelled = false;
    const params = new URLSearchParams();
    if (selectedGudang) params.set('gudang', String(selectedGudang));
    if (startDate) params.set('start', startDate);
    if (endDate) params.set('end', endDate);
    if (selectedShift !== null && selectedShift !== undefined) {
      params.set('shift', String(selectedShift));
    }
    fetch(`/api/reports/trend?${params}`)
      .then(r => r.json())
      .then(res => {
        if (cancelled) return;
        setTrendData(Array.isArray(res) && res.length > 0 ? res : null);
      })
      .catch(() => {
        if (!cancelled) setTrendData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [useAllData, selectedGudang, startDate, endDate, selectedShift]);

  const fullDailyData = React.useMemo(() => {
    if (useAllData && trendData) {
      if (!trendData.length) return [];
      const map = new Map(
        trendData.map(d => [
          d.date,
          {
            date: d.date,
            masuk: d.masuk / 1000,
            keluar: Math.abs(d.keluar) / 1000,
            net: (d.masuk - Math.abs(d.keluar)) / 1000,
          },
        ])
      );

      let minDateStr = '';
      let maxDateStr = '';
      trendData.forEach(d => {
        if (!minDateStr || d.date < minDateStr) minDateStr = d.date;
        if (!maxDateStr || d.date > maxDateStr) maxDateStr = d.date;
      });

      if (!minDateStr || !maxDateStr) return [];

      let sDate = new Date(`${minDateStr}T12:00:00Z`);
      let eDate = new Date(`${maxDateStr}T12:00:00Z`);

      if (minDateStr === maxDateStr) {
        const prev = new Date(sDate);
        prev.setDate(prev.getDate() - 1);
        sDate = prev;
        const next = new Date(eDate);
        next.setDate(next.getDate() + 1);
        eDate = next;
      }

      const result: { date: string; masuk: number; keluar: number; net: number }[] = [];
      for (let d = new Date(sDate); d <= eDate; d.setDate(d.getDate() + 1)) {
        const key = d.toISOString().split('T')[0];
        const existing = map.get(key);
        result.push(existing || { date: key, masuk: 0, keluar: 0, net: 0 });
      }
      return result;
    }

    const map = new Map<string, { date: string; masuk: number; keluar: number; net: number }>();
    let latestDate = '';
    data.forEach(item => {
      const date = item.dateStr;
      if (date > latestDate) latestDate = date;
      if (!map.has(date)) map.set(date, { date, masuk: 0, keluar: 0, net: 0 });
      const entry = map.get(date)!;
      if (item.group === 'Masuk') entry.masuk += item.quantity / 1000;
      if (item.group === 'Keluar') entry.keluar += Math.abs(item.quantity) / 1000;
      entry.net = entry.masuk - entry.keluar;
    });

    let minDateStr = '';
    let maxDateStr = '';
    data.forEach(item => {
      const date = item.dateStr;
      if (!minDateStr || date < minDateStr) minDateStr = date;
      if (!maxDateStr || date > maxDateStr) maxDateStr = date;
    });

    if (!minDateStr || !maxDateStr) return [];

    let sDate = new Date(`${minDateStr}T12:00:00Z`);
    let eDate = new Date(`${maxDateStr}T12:00:00Z`);

    if (minDateStr === maxDateStr) {
      const prev = new Date(sDate);
      prev.setDate(prev.getDate() - 1);
      sDate = prev;
      const next = new Date(eDate);
      next.setDate(next.getDate() + 1);
      eDate = next;
    }

    const result: { date: string; masuk: number; keluar: number; net: number }[] = [];
    for (let d = new Date(sDate); d <= eDate; d.setDate(d.getDate() + 1)) {
      const key = d.toISOString().split('T')[0];
      const existing = map.get(key);
      result.push(existing || { date: key, masuk: 0, keluar: 0, net: 0 });
    }
    return result;
  }, [data, useAllData, trendData]);

  const chartDailyData = React.useMemo(() => {
    if (fullDailyData.length <= 7) return fullDailyData;
    return fullDailyData.slice(-7);
  }, [fullDailyData]);

  const typeSummary = React.useMemo(() => {
    const labelFor = (moveType: string, group: string, fallback: string) => {
      if (moveType === '101') return 'GR Produksi';
      if (moveType === '261') return 'GI Pemakaian';
      if (moveType === '311' && group !== 'Masuk') return 'Transfer Sloc';
      if (moveType === '311' && group === 'Masuk') return 'Transfer Masuk';
      if (moveType === '601') return 'Delivery Note';
      if (moveType === '262') return 'Return Produksi';
      return fallback || (group === 'Masuk' ? 'Penerimaan' : 'Pengeluaran');
    };

    const map = new Map<
      string,
      {
        key: string;
        moveType: string;
        group: string;
        description: string;
        absTon: number;
        signedTon: number;
        txCount: number;
        isOthers?: boolean;
      }
    >();

    data.forEach(item => {
      const key = `${item.moveType}-${item.group}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          moveType: item.moveType,
          group: item.group,
          description: labelFor(item.moveType, item.group, item.description),
          absTon: 0,
          signedTon: 0,
          txCount: 0,
        });
      }
      const entry = map.get(key)!;
      entry.absTon += Math.abs(item.quantity) / 1000;
      entry.signedTon += item.quantity / 1000;
      entry.txCount += item.totalCount ?? (((item.fastCount || 0) + (item.slowCount || 0)) || 1);
    });

    const sorted = Array.from(map.values()).sort((a, b) => b.absTon - a.absTon);
    const totalAbs = sorted.reduce((s, d) => s + d.absTon, 0);
    const totalTx = sorted.reduce((s, d) => s + d.txCount, 0);
    const cumulativeNet = sorted.reduce((s, d) => s + d.signedTon, 0);
    const masukAbs = sorted.filter(d => d.group === 'Masuk').reduce((s, d) => s + d.absTon, 0);
    const masukPct = totalAbs > 0 ? Math.round((masukAbs / totalAbs) * 100) : 0;

    let displayRows = sorted;
    if (sorted.length > 6) {
      const top = sorted.slice(0, 6);
      const rest = sorted.slice(6);
      displayRows = [
        ...top,
        {
          key: 'others',
          moveType: '•••',
          group: 'Mixed',
          description: `Lainnya (${rest.length} tipe)`,
          absTon: rest.reduce((s, r) => s + r.absTon, 0),
          signedTon: rest.reduce((s, r) => s + r.signedTon, 0),
          txCount: rest.reduce((s, r) => s + r.txCount, 0),
          isOthers: true,
        },
      ];
    }

    return {
      allCount: sorted.length,
      displayRows,
      totalAbs,
      totalTx,
      cumulativeNet,
      masukPct,
    };
  }, [data]);

  const totals = React.useMemo(() => {
    const totalMasuk = chartDailyData.reduce((s, d) => s + d.masuk, 0);
    const totalKeluar = chartDailyData.reduce((s, d) => s + d.keluar, 0);
    const net = totalMasuk - totalKeluar;
    return { totalMasuk, totalKeluar, net };
  }, [chartDailyData]);

  const colors = isFlux
    ? isDark
      ? {
          inBar: '#8ee254',
          outBar: '#2d7a6b',
          netLine: '#b7f28a',
          grid: 'rgba(255, 255, 255, 0.06)',
          axis: 'rgba(255, 255, 255, 0.12)',
          tick: '#839a90',
          dotFill: '#141e1b',
          cursor: 'rgba(142, 226, 84, 0.10)',
        }
      : {
          inBar: '#8ae052',
          outBar: '#18443c',
          netLine: '#2c7466',
          grid: 'rgba(24, 68, 60, 0.08)',
          axis: 'rgba(24, 68, 60, 0.14)',
          tick: '#67766f',
          dotFill: '#ffffff',
          cursor: 'rgba(138, 224, 82, 0.14)',
        }
    : isDark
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
      };

  const customTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="neu-float px-3.5 py-2.5 rounded-2xl text-xs">
          <p className="font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] mb-1.5 pb-1 border-b border-[var(--neu-divider)]">
            {label}
          </p>
          <div className="space-y-1">
            {payload.map((entry: any, index: number) => {
              const isNet = entry.dataKey === 'net';
              const val = isNet ? entry.value : Math.abs(entry.value);
              return (
                <div key={index} className="flex items-center justify-between gap-5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: isNet ? colors.netLine : entry.color || entry.fill }}
                    />
                    <span className="font-medium text-[var(--neu-text-secondary)]">{entry.name}</span>
                  </div>
                  <span
                    className={`font-bold tabular-nums ${
                      isNet
                        ? entry.value >= 0
                          ? 'text-[var(--neu-accent)]'
                          : 'text-[var(--neu-red)]'
                        : 'text-[var(--neu-text)]'
                    }`}
                  >
                    {isNet && entry.value > 0 ? '+' : ''}
                    {val.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} TON
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      );
    }
    return null;
  };

  const calcRangeStr = React.useMemo(() => {
    if (!chartDailyData.length) return '';
    const dates = new Intl.DateTimeFormat('id-ID', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    });
    return dates.formatRange(new Date(chartDailyData[0].date), new Date(chartDailyData[chartDailyData.length - 1].date));
  }, [chartDailyData]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* ─── Daily Trend Chart (lg:col-span-7) ─── */}
      <motion.article
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: easeOut }}
        className="lg:col-span-7 neu-card p-5 flex flex-col justify-between"
      >
        <div>
          {/* Header & Inline Legend */}
          <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--neu-divider)]">
            <div>
              <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
                Tren pergerakan harian
              </h2>
              <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
                {calcRangeStr || '7 hari terakhir'} · Total dalam ton
              </p>
            </div>
            <div className="hidden sm:flex items-center gap-3.5 text-[11.5px] font-semibold text-[var(--neu-text-secondary)]">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors.inBar }} /> Masuk
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors.outBar }} /> Keluar
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors.netLine }} /> Selisih
              </span>
            </div>
          </div>

          <div className="trend-totals grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-4 py-2 sm:py-3 text-xs tabular-nums">
            <span className="hidden sm:block font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
              Total {chartDailyData.length || 7}H:
            </span>
            {[
              { label: 'Masuk', color: colors.inBar, value: totals.totalMasuk, text: 'text-[var(--neu-green)]' },
              { label: 'Keluar', color: colors.outBar, value: totals.totalKeluar, text: 'text-[var(--neu-red)]' },
              { label: 'Selisih', color: colors.netLine, value: totals.net, text: totals.net >= 0 ? 'text-[var(--neu-accent)]' : 'text-[var(--neu-red)]' },
            ].map(({ label, color, value, text }) => (
              <div key={label}>
                <span className="sm:hidden flex items-center gap-1.5 text-[var(--neu-text-secondary)] mb-1">
                  {label === 'Selisih' ? (
                    <svg width="18" height="10" aria-hidden="true" stroke={color} strokeWidth="2">
                      <path d="M0 5h18" />
                      <circle cx="9" cy="5" r="3" fill={colors.dotFill} />
                    </svg>
                  ) : <span className="size-2.5 rounded-xs" style={{ backgroundColor: color }} />}
                  {label}
                </span>
                <strong className={`text-base sm:text-xs ${text}`}>
                  {label === 'Selisih' && <span className="hidden sm:inline">Selisih </span>}
                  {value.toLocaleString('id-ID', { signDisplay: label === 'Selisih' ? 'exceptZero' : 'auto', minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                  <span className="hidden sm:inline"> TON</span>
                </strong>
              </div>
            ))}
          </div>

          {/* Composed Chart */}
          <div className="relative w-full h-44 sm:h-60 sm:pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartDailyData} margin={{ top: 8, right: 4, left: 0, bottom: 4 }} barGap={3}>
                <CartesianGrid vertical={false} stroke={colors.grid} />
                <XAxis
                  dataKey="date"
                  axisLine={{ stroke: colors.axis }}
                  tickLine={false}
                  tick={{ fontSize: 13, fill: colors.tick, fontWeight: 600 }}
                  interval="preserveStartEnd"
                  tickMargin={9}
                  tickFormatter={str => str.slice(-2)}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={40}
                  tick={{ fontSize: 13, fill: colors.tick, fontWeight: 500 }}
                  tickFormatter={v => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(Number(v.toFixed(1))))}
                />
                <Tooltip content={customTooltip} cursor={{ fill: colors.cursor, radius: 6 }} />
                <Bar
                  dataKey="masuk"
                  fill={colors.inBar}
                  radius={[5, 5, 0, 0]}
                  name="Masuk"
                  maxBarSize={condensed ? 15 : 20}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="keluar"
                  fill={colors.outBar}
                  radius={[5, 5, 0, 0]}
                  name="Keluar"
                  maxBarSize={condensed ? 15 : 20}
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
                  stroke={colors.netLine}
                  strokeWidth={2.6}
                  dot={{ r: 3.5, fill: colors.dotFill, strokeWidth: 2.4, stroke: colors.netLine }}
                  activeDot={{ r: 5.5, fill: colors.netLine, strokeWidth: 2, stroke: colors.dotFill }}
                  name="Selisih"
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </motion.article>

      {/* ─── Merged SAP Movement Summary Panel (lg:col-span-5) ─── */}
      <motion.article
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.06, duration: 0.25, ease: easeOut }}
        className="lg:col-span-5 neu-card p-5 flex flex-col justify-between"
        data-purpose="sap-analytics-card"
      >
        <div>
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--neu-divider)]">
            <div>
              <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
                Ringkasan mutasi SAP
              </h2>
              <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
                Volume mutasi: {typeSummary.totalAbs.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ton
              </p>
            </div>
            {typeSummary.totalAbs > 0 && (
              <span className="neu-chip shrink-0">
                {typeSummary.masukPct}% masuk · {100 - typeSummary.masukPct}% keluar
              </span>
            )}
          </div>

          {/* Flat Divided SAP MvT Rows */}
          {typeSummary.displayRows.length === 0 ? (
            <p className="text-xs text-[var(--neu-text-muted)] text-center py-10">
              Tidak ada data pergerakan untuk filter ini.
            </p>
          ) : (
            <div className="sm:divide-y divide-[var(--neu-divider)] mt-1">
              {typeSummary.displayRows.map((row) => {
                const isMasuk = row.isOthers ? row.signedTon >= 0 : row.group === 'Masuk';
                const sharePct = typeSummary.totalAbs > 0 ? (row.absTon / typeSummary.totalAbs) * 100 : 0;

                const hex = row.isOthers
                  ? '#94a3b8'
                  : row.moveType === '101'
                  ? colors.inBar
                  : row.moveType === '261'
                  ? colors.outBar
                  : row.moveType === '311' && row.group !== 'Masuk'
                  ? isDark
                    ? '#a78bfa'
                    : '#7c3aed'
                  : row.moveType === '601'
                  ? isDark
                    ? '#fbbf24'
                    : '#f59e0b'
                  : row.moveType === '311' && row.group === 'Masuk'
                  ? colors.netLine
                  : row.moveType === '262'
                  ? '#0ea5e9'
                  : isMasuk
                  ? colors.inBar
                  : colors.outBar;

                const signedStr = row.signedTon.toLocaleString('id-ID', {
                  signDisplay: 'exceptZero',
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                });

                return (
                  <div key={row.key} className="py-1.5 space-y-1 sm:py-2.5 sm:space-y-1.5">
                    <div className="flex max-sm:flex-col sm:items-center justify-between gap-1 sm:gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="sap-code font-mono px-1.5 py-0.5 rounded-md neu-inset-sm font-bold text-[10.5px] text-[var(--neu-text)] shrink-0">
                          {row.moveType}
                        </span>
                        {!row.isOthers && (
                          <span
                            className={`sap-direction w-10 text-center px-1 py-0.5 rounded-md text-[11px] font-bold shrink-0 ${
                              row.group === 'Masuk'
                                ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                                : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                            }`}
                          >
                            {row.group === 'Masuk' ? 'IN' : 'OUT'}
                          </span>
                        )}
                        <span className="font-semibold text-[var(--neu-text)] sm:truncate">{row.description}</span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 tabular-nums max-sm:[&>span:first-child]:mr-auto">
                        <span className="font-mono text-[10.5px] text-[var(--neu-text-muted)]">
                          {row.txCount.toLocaleString('id-ID')} transaksi
                        </span>
                        <span
                          className={`font-bold text-[12px] ${
                            row.signedTon >= 0 ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
                          }`}
                        >
                          {signedStr}<span className="sm:hidden"> ton</span>
                        </span>
                        <span className="font-mono text-[10.5px] text-[var(--neu-text-muted)] w-14 sm:w-10 text-right">
                          {sharePct.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                        </span>
                      </div>
                    </div>

                    <div hidden={sharePct === 0} className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${sharePct}%`, backgroundColor: hex }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Compact 1-Line Footer */}
        <div className="pt-3 mt-3 border-t border-[var(--neu-divider)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[var(--neu-text-muted)] font-mono text-[11px]">
            {typeSummary.allCount} tipe &middot; {typeSummary.totalTx.toLocaleString('id-ID')} transaksi
          </span>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[11px] text-[var(--neu-text-muted)]">Selisih</span>
            <span
              className={`font-extrabold text-[13.5px] ${
                typeSummary.cumulativeNet >= 0 ? 'text-[var(--neu-accent)]' : 'text-[var(--neu-red)]'
              }`}
            >
              {typeSummary.cumulativeNet >= 0 ? '+' : ''}
              {typeSummary.cumulativeNet.toLocaleString('id-ID', {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              })}{' '}
              <span className="text-[13px] font-medium text-[var(--neu-text-muted)]">ton</span>
            </span>
          </div>
        </div>
      </motion.article>
    </div>
  );
};
