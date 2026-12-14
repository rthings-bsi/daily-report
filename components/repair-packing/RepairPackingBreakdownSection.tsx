'use client';

import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  formatRepairQty,
  type RepairPackingItem,
  type RepairUnitMode,
  type WorkCenterBreakdownItem,
} from '@/lib/repair-packing';

interface RepairPackingBreakdownSectionProps {
  unitMode: RepairUnitMode;
  byWorkCenter: WorkCenterBreakdownItem[];
  filteredItems: RepairPackingItem[];
  totalRecords: number;
  categoryFilter: 'ALL' | 'PACKING' | 'REPAIR';
  workCenterFilter: string;
  datePreset: 'today' | '7d' | '30d' | 'all';
  loading: boolean;
  onChangeCategory: (cat: 'ALL' | 'PACKING' | 'REPAIR') => void;
  onToggleWorkCenter: (wc: string) => void;
  onSwitchTo30Days: () => void;
}

interface MaterialAggregate {
  material: string;
  categories: Set<string>;
  records: number;
  tonIn: number;
  pcsIn: number;
  tonOut: number;
  pcsOut: number;
}

const RANK_TEXT_COLORS = [
  'text-[var(--neu-accent)]',
  'text-[var(--neu-purple)]',
  'text-[var(--neu-green)]',
  'text-[var(--neu-amber)]',
  'text-[var(--neu-red)]',
];

export const RepairPackingBreakdownSection: React.FC<RepairPackingBreakdownSectionProps> = ({
  unitMode,
  byWorkCenter,
  filteredItems,
  totalRecords,
  categoryFilter,
  workCenterFilter,
  datePreset,
  loading,
  onChangeCategory,
  onToggleWorkCenter,
  onSwitchTo30Days,
}) => {
  const [activityTab, setActivityTab] = useState<'materials' | 'logs'>('materials');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMaterial, setSelectedMaterial] = useState('');

  const wcSummary = useMemo(() => {
    const getTotal = (wc: WorkCenterBreakdownItem) =>
      unitMode === 'TON' ? wc.tonIn + wc.tonOut : wc.pcsIn + wc.pcsOut;
    const totalAll = byWorkCenter.reduce((acc, wc) => acc + getTotal(wc), 0);
    const topTwo = byWorkCenter.slice(0, 2).reduce((acc, wc) => acc + getTotal(wc), 0);
    const topTwoPct = totalAll > 0 ? (topTwo / totalAll) * 100 : 0;
    return { totalAll, topTwoPct };
  }, [byWorkCenter, unitMode]);

  const searchedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filteredItems.filter((item) => {
      if (selectedMaterial && item.material !== selectedMaterial) return false;
      if (!q) return true;
      return (
        item.material.toLowerCase().includes(q) ||
        item.batch.toLowerCase().includes(q) ||
        item.workCenter.toLowerCase().includes(q) ||
        item.storageLocation.toLowerCase().includes(q) ||
        item.userName.toLowerCase().includes(q)
      );
    });
  }, [filteredItems, searchQuery, selectedMaterial]);

  const topMaterials = useMemo(() => {
    const map = new Map<string, MaterialAggregate>();
    for (const item of searchedItems) {
      const key = item.material || 'Tanpa Kode Material';
      if (!map.has(key)) {
        map.set(key, {
          material: key,
          categories: new Set(),
          records: 0,
          tonIn: 0,
          pcsIn: 0,
          tonOut: 0,
          pcsOut: 0,
        });
      }
      const bucket = map.get(key)!;
      const isMasuk = item.group === 'Masuk' || item.moveType === '101' || item.moveType === '262';
      bucket.categories.add(item.category);
      bucket.records += item.count ?? 1;
      const ton = Math.abs(item.quantity) / 1000;
      const pcs = Math.abs(item.unitQuantity);
      if (isMasuk) {
        bucket.tonIn += ton;
        bucket.pcsIn += pcs;
      } else {
        bucket.tonOut += ton;
        bucket.pcsOut += pcs;
      }
    }

    const list = Array.from(map.values()).sort((a, b) => {
      const valA = unitMode === 'TON' ? a.tonIn + a.tonOut : a.pcsIn + a.pcsOut;
      const valB = unitMode === 'TON' ? b.tonIn + b.tonOut : b.pcsIn + b.pcsOut;
      return valB - valA;
    });
    const maxVal = list[0]
      ? unitMode === 'TON'
        ? list[0].tonIn + list[0].tonOut
        : list[0].pcsIn + list[0].pcsOut
      : 1;

    return {
      rows: list.slice(0, 15),
      totalUnique: list.length,
      maxVal: maxVal > 0 ? maxVal : 1,
    };
  }, [searchedItems, unitMode]);

  const displayedLogs = useMemo(() => searchedItems.slice(0, 50), [searchedItems]);

  return (
    <section aria-label="Work Center & Aktivitas Transaksi">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* ─── Left: Work Center Breakdown (lg:col-span-6, matches WorkCenterBreakdown) ─── */}
        <article className="lg:col-span-6 neu-card p-5 flex flex-col justify-between" data-purpose="work-center-card">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-[var(--neu-divider)] pb-3">
              <div>
                <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
                  Work Center Breakdown
                </h2>
                <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
                  Klik work center untuk menyaring semua metrik
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {workCenterFilter && (
                  <button
                    type="button"
                    onClick={() => onToggleWorkCenter('')}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-bold neu-btn text-[var(--neu-red)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X size={11} /> Reset
                  </button>
                )}
                <div className="flex neu-inset-sm rounded-xl p-0.5">
                  {(['ALL', 'PACKING', 'REPAIR'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => onChangeCategory(cat)}
                      className={cn(
                        'h-6.5 px-2.5 rounded-lg text-[11px] font-bold transition-neu cursor-pointer',
                        categoryFilter === cat
                          ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                          : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                      )}
                    >
                      {cat === 'ALL' ? 'Semua' : cat === 'PACKING' ? 'Packing' : 'Repair'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {byWorkCenter.length === 0 ? (
              <div className="py-12 text-center space-y-2.5">
                <p className="text-xs text-[var(--neu-text-muted)]">
                  {loading ? 'Memuat data Work Center...' : 'Belum ada data Work Center pada filter ini.'}
                </p>
                {!loading && datePreset === 'today' && (
                  <button
                    type="button"
                    onClick={onSwitchTo30Days}
                    className="h-8 px-3.5 rounded-xl text-[11.5px] font-bold neu-btn text-[var(--neu-accent)] cursor-pointer"
                  >
                    Lihat 30 Hari Terakhir
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[var(--neu-divider)] mt-1 max-h-[380px] overflow-y-auto pr-0.5">
                {byWorkCenter.map((wc, idx) => {
                  const inVal = unitMode === 'TON' ? wc.tonIn : wc.pcsIn;
                  const outVal = unitMode === 'TON' ? wc.tonOut : wc.pcsOut;
                  const totalWc = inVal + outVal;
                  const sharePct = wcSummary.totalAll > 0 ? (totalWc / wcSummary.totalAll) * 100 : 0;
                  const inWidthPct = totalWc > 0 ? (inVal / totalWc) * 100 : 0;
                  const outWidthPct = totalWc > 0 ? (outVal / totalWc) * 100 : 0;
                  const isSelected = workCenterFilter === wc.workCenter;
                  const rankClass = RANK_TEXT_COLORS[idx] || 'text-[var(--neu-text-muted)]';

                  return (
                    <button
                      key={wc.workCenter}
                      type="button"
                      onClick={() => onToggleWorkCenter(isSelected ? '' : wc.workCenter)}
                      className={cn(
                        'w-full py-2.5 px-1.5 -mx-1.5 rounded-xl space-y-1.5 text-left transition-colors cursor-pointer',
                        isSelected
                          ? 'bg-[var(--neu-accent-soft)]/50'
                          : 'hover:bg-[var(--neu-row-hover)]/60'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={cn('font-mono font-bold text-[11.5px] w-4 shrink-0', rankClass)}>
                            {idx + 1}
                          </span>
                          <span className="font-mono font-bold text-[12.5px] text-[var(--neu-text)] truncate">
                            {wc.workCenter}
                          </span>
                          <span
                            className={cn(
                              'font-mono px-1.5 py-0.5 rounded-md text-[9.5px] font-bold shrink-0',
                              wc.category === 'REPAIR'
                                ? 'bg-[var(--neu-purple-soft)] text-[var(--neu-purple)]'
                                : 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]'
                            )}
                          >
                            {wc.category}
                          </span>
                          {isSelected && <span className="neu-chip !py-0 !px-2 text-[9.5px]">Aktif</span>}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="font-bold text-[12.5px] text-[var(--neu-text)]">
                            {formatRepairQty(wc.tonIn + wc.tonOut, wc.pcsIn + wc.pcsOut, unitMode)}{' '}
                            <span className="font-mono text-[10px] font-medium text-[var(--neu-text-muted)]">
                              {unitMode}
                            </span>
                          </span>
                          <span className={cn('font-mono font-bold text-[11px] w-10 text-right', rankClass)}>
                            {sharePct.toFixed(1)}%
                          </span>
                        </div>
                      </div>

                      <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden flex">
                        <div
                          className="h-full transition-all duration-300"
                          style={{ width: `${inWidthPct}%`, backgroundColor: 'var(--neu-green-bar)' }}
                          title={`GR Masuk: ${formatRepairQty(wc.tonIn, wc.pcsIn, unitMode)} ${unitMode}`}
                        />
                        <div
                          className="h-full transition-all duration-300"
                          style={{ width: `${outWidthPct}%`, backgroundColor: 'var(--neu-red-bar)' }}
                          title={`GI Keluar: ${formatRepairQty(wc.tonOut, wc.pcsOut, unitMode)} ${unitMode}`}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[10.5px] text-[var(--neu-text-muted)]">
                        <span>
                          GR{' '}
                          <strong className="font-mono text-[var(--neu-green)]">
                            +{formatRepairQty(wc.tonIn, wc.pcsIn, unitMode)}
                          </strong>{' '}
                          &middot; GI{' '}
                          <strong className="font-mono text-[var(--neu-red)]">
                            -{formatRepairQty(wc.tonOut, wc.pcsOut, unitMode)}
                          </strong>
                        </span>
                        <span className="font-mono font-semibold text-[var(--neu-text-secondary)]">
                          {wc.records.toLocaleString('id-ID')} trx
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-3 pt-3 border-t border-[var(--neu-divider)] flex items-center justify-between text-xs text-[var(--neu-text-muted)]">
            <span>
              Top 2 menyumbang{' '}
              <strong className="text-[var(--neu-text)] font-bold">{wcSummary.topTwoPct.toFixed(1)}%</strong> arus
            </span>
            <span className="font-mono font-semibold text-[var(--neu-text-secondary)] tabular-nums">
              {byWorkCenter.length} WC &middot; {totalRecords.toLocaleString('id-ID')} Transaksi
            </span>
          </div>
        </article>

        {/* ─── Right: Aktivitas & Top Material (lg:col-span-6, interactive drilldown) ─── */}
        <article className="lg:col-span-6 neu-card p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-[var(--neu-divider)] pb-3">
              <div>
                <h2 className="text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
                  Aktivitas &amp; Top Material
                </h2>
                <p className="text-[12px] text-[var(--neu-text-muted)] mt-0.5">
                  {activityTab === 'materials'
                    ? 'Klik material untuk melihat riwayat transaksinya'
                    : 'Daftar transaksi SAP sesuai filter aktif'}
                </p>
              </div>

              <div className="flex neu-inset-sm rounded-xl p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActivityTab('materials')}
                  className={cn(
                    'h-6.5 px-2.5 rounded-lg text-[11px] font-bold transition-neu cursor-pointer',
                    activityTab === 'materials'
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                  )}
                >
                  Top Material
                </button>
                <button
                  type="button"
                  onClick={() => setActivityTab('logs')}
                  className={cn(
                    'h-6.5 px-2.5 rounded-lg text-[11px] font-bold transition-neu cursor-pointer',
                    activityTab === 'logs'
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                  )}
                >
                  Log ({searchedItems.length})
                </button>
              </div>
            </div>

            {/* Minimal Search & Active Material Filter */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search
                  size={13}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)]"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari material, batch, sloc, operator..."
                  className="neu-input w-full h-8.5 pl-8 pr-7 rounded-xl text-xs font-medium"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] cursor-pointer"
                    aria-label="Hapus pencarian"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {selectedMaterial && (
                <button
                  type="button"
                  onClick={() => setSelectedMaterial('')}
                  className="h-8 px-2.5 rounded-xl neu-inset-sm text-[11px] font-mono font-bold text-[var(--neu-accent)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{selectedMaterial}</span>
                  <X size={11} className="text-[var(--neu-red)]" />
                </button>
              )}
            </div>

            {/* Panel Body */}
            {searchedItems.length === 0 ? (
              <p className="text-xs text-[var(--neu-text-muted)] text-center py-12">
                {loading
                  ? 'Memuat data aktivitas...'
                  : searchQuery || selectedMaterial
                  ? 'Tidak ada transaksi yang cocok dengan pencarian.'
                  : 'Belum ada transaksi untuk filter ini.'}
              </p>
            ) : activityTab === 'materials' ? (
              <div className="divide-y divide-[var(--neu-divider)] mt-2 max-h-[330px] overflow-y-auto pr-0.5">
                {topMaterials.rows.map((mat, idx) => {
                  const totalVal = unitMode === 'TON' ? mat.tonIn + mat.tonOut : mat.pcsIn + mat.pcsOut;
                  const barPct = Math.min(100, (totalVal / topMaterials.maxVal) * 100);
                  const isActive = selectedMaterial === mat.material;
                  const rankClass = RANK_TEXT_COLORS[idx] || 'text-[var(--neu-text-muted)]';

                  return (
                    <button
                      key={mat.material}
                      type="button"
                      onClick={() => {
                        setSelectedMaterial(isActive ? '' : mat.material);
                        setActivityTab('logs');
                      }}
                      className={cn(
                        'w-full py-2.5 px-1.5 -mx-1.5 rounded-xl space-y-1.5 text-left transition-colors cursor-pointer',
                        isActive ? 'bg-[var(--neu-accent-soft)]/50' : 'hover:bg-[var(--neu-row-hover)]/60'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={cn('font-mono font-bold text-[11px] w-4 shrink-0', rankClass)}>
                            {idx + 1}
                          </span>
                          <span className="font-mono font-bold text-[12px] text-[var(--neu-text)] truncate">
                            {mat.material}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          <span className="font-mono text-[10.5px] text-[var(--neu-text-muted)]">
                            {mat.records.toLocaleString('id-ID')} trx
                          </span>
                          <span className="font-bold text-[12px] text-[var(--neu-text)]">
                            {formatRepairQty(mat.tonIn + mat.tonOut, mat.pcsIn + mat.pcsOut, unitMode)}{' '}
                            <span className="font-mono text-[10px] font-medium text-[var(--neu-text-muted)]">
                              {unitMode}
                            </span>
                          </span>
                        </div>
                      </div>

                      <div className="w-full h-1.5 rounded-full neu-inset-sm overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${barPct}%`, backgroundColor: 'var(--neu-accent)' }}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[10.5px] text-[var(--neu-text-muted)]">
                        <span>
                          GR <strong className="font-mono text-[var(--neu-green)]">+{formatRepairQty(mat.tonIn, mat.pcsIn, unitMode)}</strong>{' '}
                          &middot; GI <strong className="font-mono text-[var(--neu-red)]">-{formatRepairQty(mat.tonOut, mat.pcsOut, unitMode)}</strong>
                        </span>
                        <span className="font-mono text-[10px] text-[var(--neu-accent)]">Lihat log &rarr;</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="divide-y divide-[var(--neu-divider)] mt-2 max-h-[330px] overflow-y-auto pr-0.5">
                {displayedLogs.map((item) => {
                  const isMasuk = item.group === 'Masuk' || item.moveType === '101' || item.moveType === '262';
                  const ton = Math.abs(item.quantity) / 1000;
                  const pcs = Math.abs(item.unitQuantity);
                  return (
                    <div key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono px-1.5 py-0.5 rounded-md neu-inset-sm font-bold text-[10px] text-[var(--neu-text)]">
                            {item.moveType}
                          </span>
                          <span className="font-mono font-bold text-[11.5px] text-[var(--neu-text)]">
                            {item.workCenter}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--neu-text-secondary)] truncate">
                            {item.material || '-'}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-[var(--neu-text-muted)] font-mono flex items-center gap-2 flex-wrap">
                          <span>{item.operationalDate.split('-').reverse().join('/')}</span>
                          {item.entryTime && <span>{item.entryTime.slice(0, 5)}</span>}
                          {item.shift && <span>S{item.shift}</span>}
                          {item.batch && <span>Batch: {item.batch}</span>}
                          {item.storageLocation && <span>SLoc: {item.storageLocation}</span>}
                          {item.userName && <span>Op: {item.userName}</span>}
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <div
                          className={cn(
                            'font-mono font-bold text-[12px]',
                            isMasuk ? 'text-[var(--neu-green)]' : 'text-[var(--neu-red)]'
                          )}
                        >
                          {isMasuk ? '+' : '-'}
                          {formatRepairQty(ton, pcs, unitMode, 2)} {unitMode}
                        </div>
                        <div className="font-mono text-[10px] text-[var(--neu-text-muted)]">
                          {unitMode === 'TON'
                            ? `${Math.round(pcs).toLocaleString('id-ID')} PCS`
                            : `${ton.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TON`}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-3 pt-3 border-t border-[var(--neu-divider)] flex items-center justify-between text-xs text-[var(--neu-text-muted)]">
            <span>
              {activityTab === 'materials'
                ? `${topMaterials.rows.length} dari ${topMaterials.totalUnique} material`
                : `Menampilkan ${displayedLogs.length} dari ${searchedItems.length} log`}
            </span>
            <span className="font-mono font-semibold text-[var(--neu-text-secondary)] tabular-nums">
              {searchedItems.length.toLocaleString('id-ID')} item aktif
            </span>
          </div>
        </article>
      </div>
    </section>
  );
};
