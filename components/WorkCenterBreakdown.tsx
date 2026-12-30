'use client';

import React from 'react';
import { ProcessedMovement } from '@/lib/excel-parser';

interface WorkCenterBreakdownProps {
  data: ProcessedMovement[];
  condensed?: boolean;
}

interface WorkCenterItem {
  name: string;
  value: number;
  count: number;
  isOthers?: boolean;
}

const RANK_THEMES = [
  { text: 'text-[var(--neu-accent)]', bar: 'var(--neu-accent)' },
  { text: 'text-[var(--neu-purple)]', bar: 'var(--neu-purple-bar)' },
  { text: 'text-[var(--neu-green)]', bar: 'var(--neu-green-bar)' },
  { text: 'text-[var(--neu-amber)]', bar: 'var(--neu-amber-bar)' },
  { text: 'text-[var(--neu-red)]', bar: 'var(--neu-red-bar)' },
  { text: 'text-[var(--neu-text-secondary)]', bar: 'var(--neu-text-muted)' },
];

const DEFAULT_THEME = {
  text: 'text-[var(--neu-text-muted)]',
  bar: 'var(--neu-text-muted)',
};

export const WorkCenterBreakdown: React.FC<WorkCenterBreakdownProps> = ({ data }) => {
  const { items, totalValue, totalCount, topTwoPct } = React.useMemo(() => {
    const map = new Map<string, { name: string; value: number; count: number }>();

    data.forEach(item => {
      const key = item.workCenter || item.description || 'UNASSIGNED';
      if (!map.has(key)) {
        map.set(key, { name: key, value: 0, count: 0 });
      }
      const entry = map.get(key)!;
      entry.value += Math.abs(item.quantity) / 1000;
      entry.count += item.totalCount ?? 1;
    });

    const sorted = Array.from(map.values())
      .map(item => ({ ...item, value: Math.abs(item.value) }))
      .sort((a, b) => b.value - a.value);

    const total = sorted.reduce((acc, curr) => acc + curr.value, 0);
    const countTotal = sorted.reduce((acc, curr) => acc + curr.count, 0);

    const topLimit = 5;

    let finalItems: WorkCenterItem[] = [];
    if (sorted.length <= topLimit) {
      finalItems = sorted;
    } else {
      const topN = sorted.slice(0, topLimit);
      const othersVal = sorted.slice(topLimit).reduce((acc, curr) => acc + curr.value, 0);
      const othersCnt = sorted.slice(topLimit).reduce((acc, curr) => acc + curr.count, 0);
      finalItems = [
        ...topN,
        {
          name: 'Mesin lainnya',
          value: othersVal,
          count: othersCnt,
          isOthers: true,
        },
      ];
    }

    const topTwoVal = sorted.slice(0, 2).reduce((acc, c) => acc + c.value, 0);
    const topTwoShare = total > 0 ? (topTwoVal / total) * 100 : 0;

    return {
      items: finalItems,
      totalValue: total,
      totalCount: countTotal,
      topTwoPct: topTwoShare,
    };
  }, [data]);

  return (
    <article
      className="neu-card p-5 flex flex-col justify-between h-full"
      data-purpose="work-center-card"
    >
      <div>
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--neu-divider)] pb-3">
          <div>
            <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
              Work Center
            </h2>
            <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
              Peringkat pergerakan material tonase tertinggi
            </p>
          </div>

          <div className="max-sm:flex max-sm:items-baseline max-sm:justify-between max-sm:w-full text-right shrink-0">
            <span className="font-mono text-[10px] text-[var(--neu-text-muted)] uppercase font-semibold tracking-wider block">
              Total Throughput
            </span>
            <div className="text-[17px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight mt-0.5">
              {totalValue.toLocaleString('id-ID', {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              })}{' '}
              <span className="font-mono text-[11px] font-medium text-[var(--neu-text-muted)]">TON</span>
            </div>
          </div>
        </div>

        {/* Flat Divided Ranking List */}
        {items.length === 0 ? (
          <p className="text-xs text-[var(--neu-text-muted)] text-center py-12">
            Tidak ada data Work Center untuk filter ini.
          </p>
        ) : (
          <div className="divide-y divide-[var(--neu-divider)] mt-1">
            {items.map((item, idx) => {
              const theme = idx < RANK_THEMES.length && !item.isOthers ? RANK_THEMES[idx] : DEFAULT_THEME;
              const sharePct = totalValue > 0 ? (item.value / totalValue) * 100 : 0;

              return (
                <div key={item.name} className="py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`font-mono font-bold text-[11.5px] w-4 shrink-0 ${theme.text}`}>
                        {item.isOthers ? '•' : idx + 1}
                      </span>
                      <span
                        className={`sm:truncate break-words min-w-0 text-[12.5px] ${
                          item.isOthers ? 'font-semibold text-[var(--neu-text-muted)]' : 'font-bold text-[var(--neu-text)]'
                        }`}
                      >
                        {item.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                      <span className="font-bold text-[var(--neu-text)] text-[12.5px]">
                        {item.value.toLocaleString('id-ID', {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        })}{' '}
                        <span className="font-mono text-[10px] font-medium text-[var(--neu-text-muted)]">TON</span>
                      </span>
                      <span className={`font-mono font-bold text-[11px] w-11 text-right ${theme.text}`}>
                        {sharePct.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                      </span>
                    </div>
                  </div>

                  <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.min(100, sharePct)}%`, backgroundColor: theme.bar }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="mt-3 pt-3 border-t border-[var(--neu-divider)] flex flex-wrap gap-2 items-center justify-between text-xs text-[var(--neu-text-muted)]">
        <span>
          Dua teratas:{' '}
          <strong className="text-[var(--neu-text)] font-bold">{topTwoPct.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</strong>
        </span>
        <span className="font-mono font-semibold text-[var(--neu-text-secondary)] tabular-nums">
          {totalCount.toLocaleString('id-ID')} Transaksi
        </span>
      </div>
    </article>
  );
};
