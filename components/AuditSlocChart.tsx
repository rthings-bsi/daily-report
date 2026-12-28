'use client';

import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChevronDown,
  MapPin,
  Maximize2,
  PieChart as PieChartIcon,
  X,
} from 'lucide-react';
import { useTheme } from '@/components/ThemeProvider';
import { GUDANG_LIST } from '@/lib/gudang';
import { cn } from '@/lib/utils';

export interface SlocStatItem {
  sloc: string;
  totalItems: number;
  matchCount: number;
  deficitCount: number;
  surplusCount: number;
  accuracyPct: number;
  sapQty: number;
  qtyAudit: number;
  diffQty: number;
  sapKg: number;
  kgAudit: number;
  diffKg: number;
  tonAudit: number;
  tonSap: number;
  tonDiff: number;
}

export interface OverallBreakdownData {
  totalItems: number;
  matchCount: number;
  deficitCount: number;
  surplusCount: number;
  accuracyPct: number;
}

interface AuditSlocChartProps {
  slocStats: SlocStatItem[];
  overall: OverallBreakdownData;
  gudangId?: number | null;
  onSelectGudang?: (gudangId: number | null) => void;
  selectedSloc?: string;
  onSelectSloc?: (sloc: string) => void;
  selectedStatus?: string;
  onSelectStatus?: (status: string) => void;
  gudangNameDisplay?: string;
}

type MetricViewType = 'tonnage' | 'qty' | 'accuracy';

function getAccuracyColor(pct: number): string {
  if (pct >= 95) return '#22c55e';
  if (pct >= 85) return '#f59e0b';
  return '#ef4444';
}

export const AuditSlocChart: React.FC<AuditSlocChartProps> = ({
  slocStats = [],
  overall = {
    totalItems: 0,
    matchCount: 0,
    deficitCount: 0,
    surplusCount: 0,
    accuracyPct: 0,
  },
  gudangId = null,
  onSelectGudang,
  selectedSloc = '',
  onSelectSloc,
  selectedStatus = 'ALL',
  onSelectStatus,
  gudangNameDisplay,
}) => {
  const { isDark, isFlux } = useTheme();
  const [metricView, setMetricView] = useState<MetricViewType>('accuracy');
  const [expandedCard, setExpandedCard] = useState<'sloc' | 'all' | null>(null);

  const palette = useMemo(
    () =>
      isFlux
        ? isDark
          ? {
              grid: 'rgba(255, 255, 255, 0.06)',
              axis: '#839a90',
              track: 'rgba(255, 255, 255, 0.05)',
              strokeActive: '#eef5f1',
              tonnage: '#8ee254',
              qty: '#2dd4bf',
              labelMuted: '#b9ccc3',
            }
          : {
              grid: 'rgba(24, 68, 60, 0.08)',
              axis: '#67766f',
              track: '#f1f4ee',
              strokeActive: '#18443c',
              tonnage: '#8ae052',
              qty: '#18443c',
              labelMuted: '#3f4f48',
            }
        : isDark
          ? {
              grid: 'rgba(255, 255, 255, 0.08)',
              axis: '#93a2bc',
              track: 'rgba(255, 255, 255, 0.06)',
              strokeActive: '#e2e8f0',
              tonnage: '#60a5fa',
              qty: '#818cf8',
              labelMuted: '#cbd5e1',
            }
          : {
              grid: 'rgba(148, 163, 184, 0.25)',
              axis: '#64748b',
              track: '#f1f5f9',
              strokeActive: '#0f172a',
              tonnage: '#2563eb',
              qty: '#6366f1',
              labelMuted: '#475569',
            },
    [isDark, isFlux]
  );

  const activeGudangLabel = useMemo(() => {
    if (gudangNameDisplay) return gudangNameDisplay;
    if (gudangId) return `Gudang ${gudangId}`;
    if (slocStats.length > 0) {
      const match = slocStats[0].sloc.toUpperCase().match(/^5([A-Z])/);
      if (match) {
        const charCode = match[1].charCodeAt(0) - 64;
        if (charCode >= 1 && charCode <= 14) return `Gudang ${charCode}`;
      }
    }
    return 'Semua Gudang';
  }, [gudangNameDisplay, gudangId, slocStats]);

  const barChartData = useMemo(
    () =>
      slocStats.map((s) => {
        const value =
          metricView === 'accuracy'
            ? Number(s.accuracyPct.toFixed(1))
            : metricView === 'tonnage'
              ? Number(s.tonAudit.toFixed(1))
              : Math.round(s.qtyAudit);

        const color =
          metricView === 'accuracy'
            ? getAccuracyColor(s.accuracyPct)
            : metricView === 'tonnage'
              ? palette.tonnage
              : palette.qty;

        return {
          sloc: s.sloc,
          value,
          color,
          isSelected: selectedSloc ? s.sloc === selectedSloc : true,
          raw: s,
        };
      }),
    [slocStats, metricView, selectedSloc, palette]
  );

  const donutChartData = useMemo(
    () => [
      { name: 'Match', value: overall.matchCount, color: '#22c55e', statusKey: 'MATCH' },
      { name: 'Minus (-)', value: overall.deficitCount, color: '#ef4444', statusKey: 'DEFICIT' },
      { name: 'Plus (+)', value: overall.surplusCount, color: '#f59e0b', statusKey: 'SURPLUS' },
    ],
    [overall]
  );

  const renderCustomBarLabel = (props: {
    x?: string | number;
    y?: string | number;
    width?: string | number;
    value?: string | number | boolean | null;
  }) => {
    const x = Number(props.x ?? 0);
    const y = Number(props.y ?? 0);
    const width = Number(props.width ?? 0);
    if (props.value === undefined || props.value === null) return null;

    const numVal = typeof props.value === 'number' ? props.value : Number(props.value) || 0;
    const displayLabel =
      metricView === 'accuracy'
        ? `${numVal.toFixed(1)}%`
        : metricView === 'tonnage'
          ? `${numVal.toLocaleString('id-ID', { maximumFractionDigits: 1 })} T`
          : Math.round(numVal).toLocaleString('id-ID');

    const labelColor =
      metricView === 'accuracy'
        ? numVal >= 95
          ? 'var(--neu-green)'
          : numVal >= 85
            ? 'var(--neu-amber)'
            : 'var(--neu-red)'
        : palette.labelMuted;

    const posY = numVal === 0 ? y - 6 : Math.max(14, y - 8);

    return (
      <text
        x={x + width / 2}
        y={posY}
        fill={labelColor}
        textAnchor="middle"
        fontSize={11}
        fontWeight={700}
        className="font-mono tabular-nums select-none"
      >
        {displayLabel}
      </text>
    );
  };

  const renderSlocTooltip = ({
    active,
    payload,
  }: {
    active?: boolean;
    payload?: readonly { payload?: { raw?: SlocStatItem } }[];
  }) => {
    if (!active || !payload?.length) return null;
    const s = payload[0]?.payload?.raw;
    if (!s) return null;

    return (
      <div className="neu-float px-3.5 py-3 rounded-2xl text-xs space-y-2 min-w-[205px]">
        <div className="flex items-center justify-between gap-3 pb-1.5 border-b border-[var(--neu-divider)]">
          <div className="flex items-center gap-1.5 font-extrabold text-[var(--neu-text)]">
            <MapPin size={13} className="text-[var(--neu-accent)]" />
            <span>SLoc {s.sloc}</span>
          </div>
          <span
            className="px-2 py-0.5 rounded-full text-[9.5px] font-bold text-white uppercase"
            style={{ backgroundColor: getAccuracyColor(s.accuracyPct) }}
          >
            {s.accuracyPct >= 95 ? 'Tinggi' : s.accuracyPct >= 85 ? 'Sedang' : 'Kritis'}
          </span>
        </div>

        <div className="space-y-1 text-[11px] text-[var(--neu-text-secondary)]">
          <div className="flex justify-between gap-4">
            <span>Akurasi Fisik</span>
            <strong className="font-mono tabular-nums" style={{ color: getAccuracyColor(s.accuracyPct) }}>
              {s.accuracyPct.toFixed(1)}%
            </strong>
          </div>
          <div className="flex justify-between gap-4">
            <span>Total Baris</span>
            <strong className="font-mono tabular-nums text-[var(--neu-text)]">
              {s.totalItems.toLocaleString('id-ID')}
            </strong>
          </div>
          <div className="flex justify-between gap-4 text-[var(--neu-green)]">
            <span>Match</span>
            <strong className="font-mono tabular-nums">{s.matchCount.toLocaleString('id-ID')}</strong>
          </div>
          <div className="flex justify-between gap-4 text-[var(--neu-red)]">
            <span>Minus (-)</span>
            <strong className="font-mono tabular-nums">{s.deficitCount.toLocaleString('id-ID')}</strong>
          </div>
          <div className="flex justify-between gap-4 text-[var(--neu-amber)]">
            <span>Plus (+)</span>
            <strong className="font-mono tabular-nums">{s.surplusCount.toLocaleString('id-ID')}</strong>
          </div>
          <div className="pt-1.5 border-t border-[var(--neu-divider)] flex justify-between gap-4">
            <span>Fisik Audit</span>
            <strong className="font-mono tabular-nums text-[var(--neu-text)]">
              {s.tonAudit.toFixed(2)} T
            </strong>
          </div>
        </div>

        <div className="text-[10px] text-[var(--neu-text-muted)] text-center pt-0.5">
          Klik bar untuk memfilter tabel ke SLoc ini
        </div>
      </div>
    );
  };

  const renderDonutTooltip = ({
    active,
    payload,
  }: {
    active?: boolean;
    payload?: readonly { payload?: { name: string; value: number; color: string } }[];
  }) => {
    if (!active || !payload?.length) return null;
    const item = payload[0]?.payload;
    if (!item) return null;
    const pct = overall.totalItems > 0 ? (item.value / overall.totalItems) * 100 : 0;

    return (
      <div className="neu-float px-3 py-2.5 rounded-2xl text-xs space-y-1 min-w-[155px]">
        <div className="flex items-center gap-2 font-bold text-[var(--neu-text)]">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
          <span>{item.name}</span>
        </div>
        <div className="flex justify-between gap-3 text-[11px] text-[var(--neu-text-secondary)]">
          <span>Jumlah</span>
          <strong className="font-mono text-[var(--neu-text)]">{item.value.toLocaleString('id-ID')} baris</strong>
        </div>
        <div className="flex justify-between gap-3 text-[11px] text-[var(--neu-text-muted)]">
          <span>Proporsi</span>
          <strong className="font-mono text-[var(--neu-text)]">{pct.toFixed(1)}%</strong>
        </div>
      </div>
    );
  };

  const metricSwitcher = (
    <div className="neu-inset-sm p-0.5 rounded-xl inline-flex items-center text-[11px] font-bold">
      {(
        [
          { k: 'accuracy', l: 'Akurasi' },
          { k: 'tonnage', l: 'Tonase' },
          { k: 'qty', l: 'Qty' },
        ] as const
      ).map((m) => (
        <button
          key={m.k}
          type="button"
          onClick={() => setMetricView(m.k)}
          className={cn(
            'px-2.5 py-1 rounded-lg transition-neu cursor-pointer',
            metricView === m.k
              ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
              : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
          )}
        >
          {m.l}
        </button>
      ))}
    </div>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* ─── Left: Bar Chart Per SLoc ─── */}
      <article className="lg:col-span-8 neu-card p-5 flex flex-col justify-between min-w-0">
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[var(--neu-divider)]">
            <div>
              <h3 className="text-[14.5px] font-extrabold text-[var(--neu-text)] tracking-tight">
                Audit Per SLoc
              </h3>
              <p className="text-[11.5px] text-[var(--neu-text-muted)] mt-0.5">
                {activeGudangLabel} · {slocStats.length} SLoc · Klik bar untuk rincian
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {onSelectGudang && (
                <div className="relative">
                  <select
                    value={gudangId ?? ''}
                    onChange={(e) => {
                      const val = e.target.value ? parseInt(e.target.value, 10) : null;
                      onSelectGudang(val);
                    }}
                    className="neu-input h-8 pl-2.5 pr-6 rounded-xl text-[11px] font-bold cursor-pointer appearance-none"
                  >
                    <option value="">Semua Gudang</option>
                    {GUDANG_LIST.map((g) => (
                      <option key={g.gudangId} value={g.gudangId}>
                        Gd.{g.gudangId} ({g.prefix})
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={11} className="text-[var(--neu-text-muted)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              )}

              {metricSwitcher}

              <button
                type="button"
                onClick={() => setExpandedCard(expandedCard === 'sloc' ? null : 'sloc')}
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
                title="Perbesar Grafik"
              >
                <Maximize2 size={13} />
              </button>
            </div>
          </div>

          {/* Sub-header: Threshold Legend + Selected SLoc Pill */}
          <div className="flex items-center justify-between gap-3 mt-3 mb-1 flex-wrap">
            {metricView === 'accuracy' ? (
              <div className="flex items-center gap-3 text-[11px] text-[var(--neu-text-muted)] font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-green-bar)]" /> Tinggi (≥95%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-amber-bar)]" /> Sedang (85–94%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-red-bar)]" /> Kritis (&lt;85%)
                </span>
              </div>
            ) : (
              <span className="text-[11px] text-[var(--neu-text-muted)]">
                {metricView === 'tonnage' ? 'Total tonase fisik per SLoc' : 'Total kuantitas (pcs) fisik per SLoc'}
              </span>
            )}

            {selectedSloc ? (
              <button
                type="button"
                onClick={() => onSelectSloc?.('')}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full neu-inset-sm text-[11px] font-bold text-[var(--neu-accent)] cursor-pointer hover:opacity-80"
              >
                <span>SLoc: {selectedSloc}</span>
                <X size={11} />
              </button>
            ) : (
              <span className="text-[11px] font-mono text-[var(--neu-text-muted)]">
                {slocStats.length} SLoc
              </span>
            )}
          </div>

          {/* Bar Chart */}
          <div className="w-full mt-2 h-[265px] sm:h-[290px] min-w-0">
            {barChartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--neu-text-muted)]">
                Tidak ada data SLoc untuk sesi audit ini
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart
                  data={barChartData}
                  margin={{ top: 22, right: 8, left: -16, bottom: 4 }}
                  onClick={(state) => {
                    const clickedSloc = state?.activeLabel;
                    if (typeof clickedSloc === 'string' && clickedSloc && onSelectSloc) {
                      onSelectSloc(selectedSloc === clickedSloc ? '' : clickedSloc);
                    }
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={palette.grid} />
                  <XAxis
                    dataKey="sloc"
                    tickLine={false}
                    axisLine={{ stroke: palette.grid }}
                    tick={{ fontSize: 11, fontWeight: 700, fill: palette.axis }}
                  />
                  <YAxis
                    domain={metricView === 'accuracy' ? [0, 100] : [0, 'auto']}
                    ticks={metricView === 'accuracy' ? [0, 25, 50, 75, 100] : undefined}
                    tickFormatter={(v) => (metricView === 'accuracy' ? `${v}%` : `${v}`)}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 10.5, fontWeight: 500, fill: palette.axis }}
                  />
                  <Tooltip content={renderSlocTooltip} cursor={{ fill: 'rgba(37, 99, 235, 0.06)', radius: 8 }} />
                  <Bar
                    dataKey="value"
                    radius={[8, 8, 0, 0]}
                    maxBarSize={barChartData.length <= 3 ? 46 : 34}
                    animationDuration={280}
                  >
                    {barChartData.map((entry, idx) => (
                      <Cell
                        key={`cell-${idx}`}
                        fill={entry.color}
                        fillOpacity={entry.isSelected ? 1 : 0.28}
                        stroke={selectedSloc === entry.sloc ? palette.strokeActive : 'transparent'}
                        strokeWidth={selectedSloc === entry.sloc ? 2 : 0}
                      />
                    ))}
                    <LabelList dataKey="value" position="top" content={renderCustomBarLabel} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </article>

      {/* ─── Right: Donut Accuracy Breakdown ─── */}
      <article className="lg:col-span-4 neu-card p-5 flex flex-col justify-between min-w-0">
        <div>
          <div className="flex items-center justify-between pb-3.5 border-b border-[var(--neu-divider)]">
            <div>
              <h3 className="text-[14.5px] font-extrabold text-[var(--neu-text)] tracking-tight">
                Distribusi Akurasi
              </h3>
              <p className="text-[11.5px] text-[var(--neu-text-muted)] mt-0.5">
                Klik status untuk filter tabel
              </p>
            </div>
            <button
              type="button"
              onClick={() => setExpandedCard(expandedCard === 'all' ? null : 'all')}
              className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
              title="Perbesar Diagram"
            >
              <Maximize2 size={13} />
            </button>
          </div>

          <div className="relative w-full h-[215px] flex items-center justify-center mt-2 min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <PieChart>
                <Pie
                  data={[{ value: 1 }]}
                  dataKey="value"
                  cx="50%"
                  cy="50%"
                  innerRadius={64}
                  outerRadius={86}
                  fill={palette.track}
                  isAnimationActive={false}
                  stroke="none"
                />
                <Pie
                  data={donutChartData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={64}
                  outerRadius={86}
                  startAngle={90}
                  endAngle={-270}
                  paddingAngle={donutChartData.filter((d) => d.value > 0).length > 1 ? 2.5 : 0}
                  cornerRadius={6}
                  className="cursor-pointer"
                  animationDuration={280}
                  onClick={(entry: { statusKey?: string; payload?: { statusKey?: string } }) => {
                    const statusKey = entry?.statusKey || entry?.payload?.statusKey;
                    if (statusKey && onSelectStatus) {
                      onSelectStatus(selectedStatus === statusKey ? 'ALL' : statusKey);
                    }
                  }}
                >
                  {donutChartData.map((entry, idx) => (
                    <Cell
                      key={`donut-${idx}`}
                      fill={entry.color}
                      stroke={selectedStatus === entry.statusKey ? palette.strokeActive : 'transparent'}
                      strokeWidth={selectedStatus === entry.statusKey ? 2 : 0}
                    />
                  ))}
                </Pie>
                <Tooltip content={renderDonutTooltip} />
              </PieChart>
            </ResponsiveContainer>

            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none">
              <span className="text-3xl font-extrabold text-[var(--neu-text)] tracking-tight tabular-nums">
                {overall.accuracyPct.toFixed(1)}%
              </span>
              <span className="text-[11px] font-semibold text-[var(--neu-text-muted)] mt-0.5">
                Akurasi Fisik
              </span>
            </div>
          </div>
        </div>

        {/* Bottom 3 Interactive Status Filter Buttons */}
        <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[var(--neu-divider)] mt-1">
          {(
            [
              { key: 'MATCH', label: 'Match', val: overall.matchCount, dot: 'bg-[var(--neu-green-bar)]', text: 'text-[var(--neu-green)]' },
              { key: 'DEFICIT', label: 'Minus (-)', val: overall.deficitCount, dot: 'bg-[var(--neu-red-bar)]', text: 'text-[var(--neu-red)]' },
              { key: 'SURPLUS', label: 'Plus (+)', val: overall.surplusCount, dot: 'bg-[var(--neu-amber-bar)]', text: 'text-[var(--neu-amber)]' },
            ] as const
          ).map((item) => {
            const active = selectedStatus === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectStatus?.(active ? 'ALL' : item.key)}
                className={cn(
                  'p-2 rounded-xl text-center transition-all cursor-pointer',
                  active
                    ? 'bg-[var(--neu-surface)] shadow-[var(--neu-shadow-xs)] ring-1 ring-[var(--neu-accent)]/45'
                    : 'neu-inset-sm hover:opacity-85'
                )}
              >
                <div className="flex items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--neu-text-muted)]">
                  <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', item.dot)} />
                  <span>{item.label}</span>
                </div>
                <div className={cn('text-sm font-extrabold mt-0.5 tabular-nums', item.text)}>
                  {item.val.toLocaleString('id-ID')}
                </div>
              </button>
            );
          })}
        </div>
      </article>

      {/* ─── Expanded Modal ─── */}
      {expandedCard && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
          onClick={() => setExpandedCard(null)}
        >
          <div
            className="neu-float p-6 max-w-5xl w-full max-h-[90vh] overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--neu-divider)] pb-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                  {expandedCard === 'sloc' ? <MapPin size={17} /> : <PieChartIcon size={17} />}
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)] uppercase">
                    {expandedCard === 'sloc' ? 'Audit Per SLoc (Detail)' : 'Distribusi Akurasi (Detail)'}
                  </h3>
                  <p className="text-xs text-[var(--neu-text-muted)]">
                    {expandedCard === 'sloc'
                      ? `Grafik deviasi per storage location di ${activeGudangLabel}`
                      : 'Proporsi status kecocokan fisik vs SAP'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExpandedCard(null)}
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            {expandedCard === 'sloc' ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-3 text-xs text-[var(--neu-text-muted)]">
                    <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[var(--neu-green-bar)]" /> Tinggi (≥95%)</span>
                    <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[var(--neu-amber-bar)]" /> Sedang (85–94%)</span>
                    <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[var(--neu-red-bar)]" /> Kritis (&lt;85%)</span>
                  </div>
                  {metricSwitcher}
                </div>

                <div className="w-full h-[420px] min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={barChartData} margin={{ top: 24, right: 12, left: -12, bottom: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={palette.grid} />
                      <XAxis dataKey="sloc" tickLine={false} tick={{ fontSize: 12, fontWeight: 700, fill: palette.axis }} />
                      <YAxis
                        domain={metricView === 'accuracy' ? [0, 100] : [0, 'auto']}
                        ticks={metricView === 'accuracy' ? [0, 25, 50, 75, 100] : undefined}
                        tickFormatter={(v) => (metricView === 'accuracy' ? `${v}%` : `${v}`)}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 11, fill: palette.axis }}
                      />
                      <Tooltip content={renderSlocTooltip} />
                      <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={48}>
                        {barChartData.map((entry, idx) => (
                          <Cell key={`modal-cell-${idx}`} fill={entry.color} />
                        ))}
                        <LabelList dataKey="value" position="top" content={renderCustomBarLabel} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center p-4 space-y-5">
                <div className="relative w-[300px] h-[300px] min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <PieChart>
                      <Pie
                        data={donutChartData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={86}
                        outerRadius={128}
                        startAngle={90}
                        endAngle={-270}
                        paddingAngle={3}
                        cornerRadius={6}
                      >
                        {donutChartData.map((entry, idx) => (
                          <Cell key={`modal-donut-${idx}`} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip content={renderDonutTooltip} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none">
                    <span className="text-4xl font-extrabold text-[var(--neu-text)] tracking-tight tabular-nums">
                      {overall.accuracyPct.toFixed(1)}%
                    </span>
                    <span className="text-xs font-semibold text-[var(--neu-text-muted)] mt-0.5">
                      Akurasi Fisik
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 w-full max-w-md">
                  <div className="neu-inset-sm rounded-2xl p-3 text-center">
                    <div className="text-xs font-semibold text-[var(--neu-text-muted)]">Match</div>
                    <div className="text-xl font-extrabold text-[var(--neu-green)] mt-1 font-mono">
                      {overall.matchCount.toLocaleString('id-ID')}
                    </div>
                  </div>
                  <div className="neu-inset-sm rounded-2xl p-3 text-center">
                    <div className="text-xs font-semibold text-[var(--neu-text-muted)]">Minus (-)</div>
                    <div className="text-xl font-extrabold text-[var(--neu-red)] mt-1 font-mono">
                      {overall.deficitCount.toLocaleString('id-ID')}
                    </div>
                  </div>
                  <div className="neu-inset-sm rounded-2xl p-3 text-center">
                    <div className="text-xs font-semibold text-[var(--neu-text-muted)]">Plus (+)</div>
                    <div className="text-xl font-extrabold text-[var(--neu-amber)] mt-1 font-mono">
                      {overall.surplusCount.toLocaleString('id-ID')}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
