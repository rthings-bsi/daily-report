'use client';

import React, { useMemo } from 'react';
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
import { computeAssessmentSummary } from '@/lib/kpi';
import { fmtPtsId, type KpiAssessmentDTO } from './kpi-ui-helpers';

interface KpiChartsProps {
  assessment: KpiAssessmentDTO;
  embedded?: boolean;
}

export const KpiCharts: React.FC<KpiChartsProps> = ({ assessment, embedded = false }) => {
  const computed = useMemo(
    () => computeAssessmentSummary(assessment.indicators, assessment.entries, assessment.gradeScale),
    [assessment]
  );

  const monthlyData = useMemo(
    () =>
      computed.monthlySummary.map((m) => ({
        name: m.shortLabel,
        fullName: m.label,
        skor: m.totalPoints ?? 0,
        hasData: m.totalPoints !== null,
        grade: m.grade ?? '—',
      })),
    [computed]
  );

  const indicatorData = useMemo(
    () =>
      assessment.indicators.map((ind) => {
        const agg = computed.indicatorAggregates[ind.code];
        const hasData = agg?.avgPoints !== null && agg?.avgPoints !== undefined;
        const avgPts = agg?.avgPoints ?? 0;
        const maxStandard = ind.weight; // Very good (100%) points
        return {
          code: ind.code,
          fullName: ind.name,
          poin: avgPts,
          targetPoin: maxStandard,
          avgAch: agg?.avgAchPct ?? 0,
          hasData,
        };
      }),
    [assessment.indicators, computed.indicatorAggregates]
  );

  return (
    <div
      className={
        embedded
          ? 'grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--neu-divider)]'
          : 'grid grid-cols-1 lg:grid-cols-2 gap-5 print:hidden'
      }
    >
      {/* Monthly Score Trend */}
      <div className={embedded ? 'lg:col-span-6 p-4 space-y-2.5' : 'neu-card p-5 space-y-3'}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--neu-text-muted)]">
            Tren Bulanan ({assessment.periode})
          </h3>
          <span className="text-[11px] font-semibold text-[var(--neu-text-muted)]">
            Target A (85)
          </span>
        </div>

        <div className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthlyData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--neu-grid)" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: 'var(--neu-tick)', fontSize: 10.5, fontWeight: 600 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={[0, 110]}
                tick={{ fill: 'var(--neu-tick)', fontSize: 10.5 }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine y={85} stroke="#16a34a" strokeDasharray="4 4" strokeWidth={1.2} />
              <Tooltip
                cursor={{ fill: 'var(--neu-accent-soft)' }}
                contentStyle={{
                  backgroundColor: 'var(--neu-surface)',
                  borderColor: 'var(--neu-border)',
                  borderRadius: '12px',
                  boxShadow: 'var(--neu-shadow-sm)',
                  fontSize: '12px',
                  color: 'var(--neu-text)',
                }}
                formatter={(value, _name, item) => {
                  const payload = item?.payload as { hasData?: boolean; grade?: string };
                  if (!payload?.hasData) return ['Belum ada data', 'Skor'];
                  return [`${value} poin (Grade ${payload.grade})`, 'Total Skor'];
                }}
                labelFormatter={(_label, items) => {
                  const first = items?.[0]?.payload as { fullName?: string } | undefined;
                  return first?.fullName ?? String(_label);
                }}
              />
              <Bar dataKey="skor" radius={[6, 6, 2, 2]} maxBarSize={22}>
                {monthlyData.map((entry, idx) => {
                  let fill = 'var(--neu-track)';
                  if (entry.hasData) {
                    if (entry.skor >= 85) fill = 'var(--neu-green-bar)';
                    else if (entry.skor >= 75) fill = 'var(--neu-accent)';
                    else if (entry.skor >= 65) fill = 'var(--neu-amber-bar)';
                    else fill = 'var(--neu-red-bar)';
                  }
                  return <Cell key={`m-${idx}`} fill={fill} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Indicator Contribution List */}
      <div className={embedded ? 'lg:col-span-6 p-4 space-y-2.5' : 'neu-card p-5 space-y-3'}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--neu-text-muted)]">
            Capaian Indikator
          </h3>
          <span className="text-[11px] font-semibold text-[var(--neu-text-muted)]">
            {assessment.indicators.length} indikator
          </span>
        </div>

        <div className="space-y-2.5">
          {indicatorData.map((ind) => {
            const ratio = ind.targetPoin > 0 ? ind.poin / ind.targetPoin : 0;
            let barFill = 'var(--neu-track)';
            if (ind.hasData) {
              if (ratio >= 1) barFill = 'var(--neu-green-bar)';
              else if (ratio >= 0.75) barFill = 'var(--neu-accent)';
              else if (ratio >= 0.55) barFill = 'var(--neu-amber-bar)';
              else barFill = 'var(--neu-red-bar)';
            }
            const pct = ind.hasData ? Math.min(100, Math.max(0, ratio * 100)) : 0;

            return (
              <div key={ind.code} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[11.5px] font-bold text-[var(--neu-text)] truncate"
                    title={ind.fullName}
                  >
                    {ind.fullName}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[var(--neu-text-secondary)] shrink-0">
                    {ind.hasData ? fmtPtsId(ind.poin, 1) : '—'} / {ind.targetPoin} pt
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--neu-track)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${pct}%`, backgroundColor: barFill }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
