'use client';

import React, { useState, useEffect, useMemo, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ChevronDown,
  ClipboardList,
  Download,
  FileSearch,
  Package,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { cn } from '@/lib/utils';
import type { StockCardItem } from '@/lib/excel-parser';

export const dynamic = 'force-dynamic';

// Filter: batch ending with C or E
function isPipaNC(batch: string): boolean {
  const trimmed = batch.trim().toUpperCase();
  return trimmed.endsWith('C') || trimmed.endsWith('E');
}

// Split No NC -> No NC (angka/kode/romawi/tahun) + Keterangan NC (sisanya)
function splitNoNC(custRemark: string): { noNC: string; keterangan: string } {
  const trimmed = (custRemark || '').trim();
  const match =
    trimmed.match(/^(\d+\s*\/\s*[A-Za-z0-9\-\s.]+\s*\/\s*[IVXLCDM\d]+\s*(?:[\/-]\s*\d{4}|$))\s*(.*)$/i) ||
    trimmed.match(/^(\d+\s*\/\s*[IVXLCDM\d]+\s*(?:[\/-]\s*\d{4}|$))\s*(.*)$/i);
  if (match) {
    let noNC = match[1].replace(/\s*\/\s*/g, '/').replace(/\./g, '-');
    if (/^\d+\/(?:[IVXLCDM\d]+)/.test(noNC)) {
      noNC = noNC.replace(/^(\d+)\//, '$1/NCR-SKF/');
    }
    return { noNC, keterangan: (match[2] || '').trim().replace(/^[\/\-_]\s*/, '') };
  }
  return { noNC: '', keterangan: trimmed };
}

function PipaNCContent() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialGudang = searchParams.get('gudangId') || searchParams.get('gudang');

  const [stockCards, setStockCards] = useState<StockCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedGudang, setSelectedGudang] = useState<number | null>(
    initialGudang ? Number(initialGudang) : null
  );
  const [gradeFilter, setGradeFilter] = useState<'ALL' | 'C' | 'E'>('ALL');
  const [slocFilter, setSlocFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedSlocs, setCollapsedSlocs] = useState<Set<string>>(() => new Set());

  const isAdmin = session?.user?.role === 'admin';
  const isMerger = session?.user?.roleScope === 'merger';
  const mergerGudangIds = useMemo(
    () => session?.user?.mergerGudangIds ?? [],
    [session?.user?.mergerGudangIds]
  );
  const canFilterGudang = isAdmin || session?.user?.roleScope === 'global' || isMerger;
  const userPerms = session?.user?.permissions ?? [];
  const hasAccess = isAdmin || userPerms.includes('pipa-nc');

  const sessionGudang = useMemo(() => {
    if (session?.user?.gudangId) return session.user.gudangId;
    if (!session?.user?.name) return null;
    const g = session.user.name.match(/GUDANG\s*(\d+)/i);
    return g ? parseInt(g[1], 10) : null;
  }, [session]);

  useEffect(() => {
    if (status === 'authenticated' && session?.user) {
      if (!canFilterGudang && session.user.gudangId && selectedGudang === null) {
        setSelectedGudang(session.user.gudangId);
      }
    }
  }, [status, session, canFilterGudang, selectedGudang]);

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login');
    else if (status === 'authenticated' && !hasAccess) router.push('/');
  }, [status, hasAccess, router]);

  const fetchPipaNC = useCallback(async () => {
    if (status !== 'authenticated' || !hasAccess) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedGudang) params.set('gudangId', String(selectedGudang));
      const res = await fetch(`/api/reports/aggregate?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to fetch data');
      const text = await res.text();
      const data = JSON.parse(text);
      setStockCards(data.stockCards || []);
    } catch (err) {
      console.error('Fetch Pipa NC error:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedGudang, status, hasAccess]);

  useEffect(() => {
    if (status === 'authenticated' && hasAccess) {
      fetchPipaNC();
    }
  }, [status, hasAccess, fetchPipaNC]);

  // All Pipa NC (batch ending with C or E, BOM > 0)
  const pipaNCData = useMemo(() => {
    return stockCards
      .filter((sc) => isPipaNC(sc.batch || '') && (sc.ttlStokBom || 0) > 0)
      .sort((a, b) => {
        if (a.sloc !== b.sloc) return a.sloc.localeCompare(b.sloc);
        return a.batch.localeCompare(b.batch);
      });
  }, [stockCards]);

  // Available SLOCs from unfiltered dataset for active gudang
  const allSlocs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of pipaNCData) {
      const key = item.sloc || 'Unknown SLOC';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [pipaNCData]);

  // Filtered by SLOC, Grade & Search
  const filteredData = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pipaNCData.filter((item) => {
      const itemSloc = item.sloc || 'Unknown SLOC';
      if (slocFilter !== 'ALL' && itemSloc !== slocFilter) return false;
      const upperBatch = (item.batch || '').trim().toUpperCase();
      if (gradeFilter === 'C' && !upperBatch.endsWith('C')) return false;
      if (gradeFilter === 'E' && !upperBatch.endsWith('E')) return false;
      if (q) {
        const { noNC, keterangan } = splitNoNC(item.custRemark);
        const hay = [
          item.materialNumber,
          item.batch,
          item.sloc,
          item.description,
          noNC,
          keterangan,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [pipaNCData, slocFilter, gradeFilter, searchQuery]);

  // KPI Metrics (overall for active gudang)
  const totalItems = pipaNCData.length;
  const gradeCCount = useMemo(
    () => pipaNCData.filter((d) => d.batch.trim().toUpperCase().endsWith('C')).length,
    [pipaNCData]
  );
  const gradeECount = useMemo(
    () => pipaNCData.filter((d) => d.batch.trim().toUpperCase().endsWith('E')).length,
    [pipaNCData]
  );
  const totalQty = useMemo(
    () => pipaNCData.reduce((sum, d) => sum + (d.ttlStokBom || 0), 0),
    [pipaNCData]
  );
  const totalTonase = useMemo(
    () => pipaNCData.reduce((sum, d) => sum + (d.ttlStokEom || 0), 0) / 1000,
    [pipaNCData]
  );

  // Filtered subtotal
  const filteredBom = useMemo(
    () => filteredData.reduce((sum, d) => sum + (d.ttlStokBom || 0), 0),
    [filteredData]
  );
  const filteredTon = useMemo(
    () => filteredData.reduce((sum, d) => sum + (d.ttlStokEom || 0), 0) / 1000,
    [filteredData]
  );

  // Group filtered items by SLOC
  const groups = useMemo(() => {
    const map = new Map<string, StockCardItem[]>();
    for (const item of filteredData) {
      const key = item.sloc || 'Unknown SLOC';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredData]);

  const gudangLabel = selectedGudang
    ? `Gudang ${selectedGudang}`
    : isMerger
    ? `Merger (${mergerGudangIds.join(', ')})`
    : sessionGudang
    ? `Gudang ${sessionGudang}`
    : 'Semua Gudang';

  const toggleSlocCollapse = (sloc: string) => {
    setCollapsedSlocs((prev) => {
      const next = new Set(prev);
      if (next.has(sloc)) next.delete(sloc);
      else next.add(sloc);
      return next;
    });
  };

  const resetFilters = () => {
    setGradeFilter('ALL');
    setSlocFilter('ALL');
    setSearchQuery('');
  };

  const handleExportCsv = useCallback(() => {
    if (filteredData.length === 0) return;
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'SLOC',
      'Material',
      'Batch',
      'Grade',
      'No NC',
      'Ket. NC',
      'Deskripsi',
      'Stok BOM (PC)',
      'Stok EOM (KG)',
    ];
    const rows = filteredData.map((item) => {
      const { noNC, keterangan } = splitNoNC(item.custRemark);
      const grade = item.batch.trim().toUpperCase().endsWith('C') ? 'C' : 'E';
      return [
        item.sloc,
        item.materialNumber || '',
        item.batch,
        grade,
        noNC,
        keterangan,
        item.description || '',
        item.ttlStokBom,
        item.ttlStokEom,
      ]
        .map(escapeCsv)
        .join(',');
    });
    const csv = [headers.map(escapeCsv).join(','), ...rows].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `data-pipa-nc-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [filteredData]);

  if (status === 'unauthenticated' || (status === 'authenticated' && !hasAccess)) {
    return null;
  }

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)] font-sans transition-colors duration-200">
      <PageHeader
        icon={ClipboardList}
        title="Data Pipa NC"
        subtitle={`${gudangLabel} · Batch C & E`}
        className="print:hidden"
      >
        {canFilterGudang && (
          <select
            value={selectedGudang ?? ''}
            onChange={(e) => {
              setSelectedGudang(e.target.value ? Number(e.target.value) : null);
              setSlocFilter('ALL');
              setCollapsedSlocs(new Set());
            }}
            aria-label="Filter gudang"
            className="neu-input h-9 text-[12px] font-bold rounded-xl px-3 cursor-pointer"
          >
            <option value="">{isMerger ? 'Semua Gudang Terhubung' : 'Semua Gudang'}</option>
            {(isMerger ? mergerGudangIds : Array.from({ length: 14 }, (_, i) => i + 1)).map((n) => (
              <option key={n} value={n}>
                Gudang {n}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filteredData.length === 0}
          className="h-9 px-3 rounded-xl text-[12px] font-bold transition-neu flex items-center gap-1.5 neu-btn text-[var(--neu-green)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          title="Unduh CSV Data Pipa NC"
        >
          <Download size={13} strokeWidth={2.2} />
          <span className="hidden sm:inline">CSV</span>
        </button>

        <button
          type="button"
          onClick={fetchPipaNC}
          disabled={loading}
          className="h-9 w-9 rounded-xl text-[12px] font-bold transition-neu flex items-center justify-center neu-btn text-[var(--neu-text-secondary)] disabled:opacity-50 cursor-pointer"
          title="Muat ulang data"
          aria-label="Muat ulang data"
        >
          <RefreshCw size={13} strokeWidth={2.2} className={loading ? 'animate-spin' : ''} />
        </button>
      </PageHeader>

      <div className="max-w-[1700px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6">
        {status === 'loading' || loading ? (
          <div className="min-h-[60vh] flex items-center justify-center">
            <div className="flex flex-col items-center gap-3">
              <div className="w-12 h-12 rounded-2xl neu-card-sm flex items-center justify-center">
                <div className="w-6 h-6 border-[3px] border-[var(--neu-divider)] border-t-[var(--neu-accent)] rounded-full animate-spin" />
              </div>
              <p className="font-mono text-xs font-medium text-[var(--neu-text-muted)]">
                Memuat data Pipa NC...
              </p>
            </div>
          </div>
        ) : pipaNCData.length === 0 ? (
          <div className="min-h-[60vh] flex items-center justify-center p-4">
            <div className="neu-card p-8 max-w-md w-full text-center flex flex-col items-center gap-4">
              <div className="w-14 h-14 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                <Package size={24} strokeWidth={1.9} />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-[var(--neu-text)]">
                  Tidak Ada Data Pipa NC
                </h2>
                <p className="text-xs text-[var(--neu-text-muted)] mt-1 leading-relaxed">
                  Belum ada stok aktif dengan batch berakhiran C atau E pada {gudangLabel}.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {selectedGudang && canFilterGudang && (
                  <button
                    type="button"
                    onClick={() => setSelectedGudang(null)}
                    className="h-9 px-4 rounded-xl text-xs font-bold neu-btn text-[var(--neu-text-secondary)] cursor-pointer"
                  >
                    Lihat Semua Gudang
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => router.push('/')}
                  className="h-9 px-4 rounded-xl text-xs font-bold neu-btn-primary cursor-pointer"
                >
                  Kembali ke Dashboard
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4 pb-10">
            {/* 1. Unified 5-Cell KPI Strip */}
            <div className="neu-card overflow-hidden">
              <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--neu-divider)]">
                <button
                  type="button"
                  onClick={resetFilters}
                  title="Tampilkan seluruh Pipa NC"
                  className="px-4 py-3 text-left hover:bg-[var(--neu-row-hover)] transition-colors cursor-pointer"
                >
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    Total Item
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-xl font-extrabold font-mono tabular-nums text-[var(--neu-text)]">
                      {totalItems.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--neu-text-muted)]">
                      · {allSlocs.length} SLOC
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setGradeFilter(gradeFilter === 'C' ? 'ALL' : 'C')}
                  title="Klik untuk filter Grade C"
                  className={cn(
                    'px-4 py-3 text-left transition-colors cursor-pointer',
                    gradeFilter === 'C'
                      ? 'bg-[var(--neu-amber-soft)]/50'
                      : 'hover:bg-[var(--neu-row-hover)]'
                  )}
                >
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-amber-bar)]" />
                    Grade C
                    {gradeFilter === 'C' && (
                      <span className="text-[9px] text-[var(--neu-amber)]">· Aktif</span>
                    )}
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-xl font-extrabold font-mono tabular-nums text-[var(--neu-text)]">
                      {gradeCCount.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--neu-text-muted)]">item</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setGradeFilter(gradeFilter === 'E' ? 'ALL' : 'E')}
                  title="Klik untuk filter Grade E"
                  className={cn(
                    'px-4 py-3 text-left transition-colors cursor-pointer',
                    gradeFilter === 'E'
                      ? 'bg-[var(--neu-red-soft)]/50'
                      : 'hover:bg-[var(--neu-row-hover)]'
                  )}
                >
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)] flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-red-bar)]" />
                    Grade E
                    {gradeFilter === 'E' && (
                      <span className="text-[9px] text-[var(--neu-red)]">· Aktif</span>
                    )}
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-xl font-extrabold font-mono tabular-nums text-[var(--neu-text)]">
                      {gradeECount.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--neu-text-muted)]">item</span>
                  </div>
                </button>

                <div className="px-4 py-3">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    Total Qty
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-xl font-extrabold font-mono tabular-nums text-[var(--neu-text)]">
                      {totalQty.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--neu-text-muted)]">PC</span>
                  </div>
                </div>

                <div className="px-4 py-3 col-span-2 sm:col-span-1">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    Total Tonase
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="text-xl font-extrabold font-mono tabular-nums text-[var(--neu-text)]">
                      {totalTonase.toLocaleString('id-ID', {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--neu-text-muted)]">TON</span>
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Unified SLOC Table Card */}
            <div className="neu-card overflow-hidden">
              {/* Integrated Single-Row Filter Toolbar */}
              <div className="px-4 py-3 border-b border-[var(--neu-divider)] flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={slocFilter}
                    onChange={(e) => setSlocFilter(e.target.value)}
                    aria-label="Filter SLOC"
                    className="neu-input h-8 px-2.5 rounded-xl text-xs font-bold font-mono cursor-pointer"
                  >
                    <option value="ALL">Semua SLOC ({allSlocs.length})</option>
                    {allSlocs.map(([sloc, count]) => (
                      <option key={sloc} value={sloc}>
                        {sloc} ({count})
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center p-0.5 neu-inset-sm rounded-xl text-[11px] font-bold">
                    {(['ALL', 'C', 'E'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGradeFilter(g)}
                        className={cn(
                          'h-7 px-2.5 rounded-lg transition-neu cursor-pointer',
                          gradeFilter === g
                            ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                            : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                        )}
                      >
                        {g === 'ALL' ? 'Semua' : `Grade ${g}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 ml-auto w-full sm:w-auto">
                  <div className="relative flex-1 sm:flex-none sm:w-60">
                    <Search
                      size={13}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] pointer-events-none"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari material, batch, No NC..."
                      className="neu-input w-full h-8 pl-8 pr-7 rounded-xl text-xs font-medium"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                        aria-label="Hapus pencarian"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-[var(--neu-text-muted)] shrink-0">
                    {filteredData.length} item
                  </span>
                </div>
              </div>

              {/* Table Body */}
              {groups.length === 0 ? (
                <div className="py-12 px-4 text-center flex flex-col items-center gap-2.5">
                  <FileSearch size={22} className="text-[var(--neu-text-muted)]" />
                  <p className="text-xs font-bold text-[var(--neu-text)]">
                    Tidak ada item yang cocok dengan filter
                  </p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="h-8 px-3.5 rounded-xl text-xs font-bold neu-btn text-[var(--neu-accent)] cursor-pointer"
                  >
                    Reset Filter
                  </button>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/45">
                          <th className="px-4 py-2.5 font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Material
                          </th>
                          <th className="px-3 py-2.5 font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Batch
                          </th>
                          <th className="px-3 py-2.5 font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            No NC
                          </th>
                          <th className="px-3 py-2.5 font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Ket. NC
                          </th>
                          <th className="px-3 py-2.5 font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Deskripsi
                          </th>
                          <th className="px-3 py-2.5 text-right font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Stok BOM
                          </th>
                          <th className="px-4 py-2.5 text-right font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Stok EOM
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {groups.map(([sloc, items]) => {
                          const slocBom = items.reduce((s, it) => s + (it.ttlStokBom || 0), 0);
                          const slocTon =
                            items.reduce((s, it) => s + (it.ttlStokEom || 0), 0) / 1000;
                          const slocC = items.filter((it) =>
                            it.batch.trim().toUpperCase().endsWith('C')
                          ).length;
                          const slocE = items.filter((it) =>
                            it.batch.trim().toUpperCase().endsWith('E')
                          ).length;
                          const isCollapsed = collapsedSlocs.has(sloc);

                          return (
                            <React.Fragment key={sloc}>
                              {/* SLOC Group Divider Row */}
                              <tr
                                onClick={() => toggleSlocCollapse(sloc)}
                                className="bg-[var(--neu-inset-bg)]/55 border-y border-[var(--neu-divider)] cursor-pointer hover:bg-[var(--neu-inset-bg)]/80 transition-colors select-none"
                              >
                                <td colSpan={7} className="px-4 py-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <div className="flex items-center gap-2">
                                      <ChevronDown
                                        size={13}
                                        className={cn(
                                          'text-[var(--neu-text-muted)] transition-transform',
                                          isCollapsed && '-rotate-90'
                                        )}
                                      />
                                      <span className="font-mono font-extrabold text-[var(--neu-text)]">
                                        {sloc}
                                      </span>
                                      <span className="font-mono text-[11px] text-[var(--neu-text-muted)]">
                                        {items.length} item
                                      </span>
                                      {slocC > 0 && (
                                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]">
                                          {slocC} C
                                        </span>
                                      )}
                                      {slocE > 0 && (
                                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[var(--neu-red-soft)] text-[var(--neu-red)]">
                                          {slocE} E
                                        </span>
                                      )}
                                    </div>
                                    <div className="font-mono text-[11px] text-[var(--neu-text-secondary)] tabular-nums">
                                      {slocBom.toLocaleString('id-ID')} PC ·{' '}
                                      {slocTon.toLocaleString('id-ID', {
                                        minimumFractionDigits: 1,
                                        maximumFractionDigits: 1,
                                      })}{' '}
                                      TON
                                    </div>
                                  </div>
                                </td>
                              </tr>

                              {!isCollapsed &&
                                items.map((item, idx) => {
                                  const { noNC, keterangan } = splitNoNC(item.custRemark);
                                  const isGradeC = item.batch.trim().toUpperCase().endsWith('C');

                                  return (
                                    <tr
                                      key={`${sloc}-${item.batch}-${item.materialNumber}-${idx}`}
                                      className="border-b border-[var(--neu-divider)]/50 last:border-b-0 hover:bg-[var(--neu-row-hover)] transition-colors"
                                    >
                                      <td className="px-4 py-2.5 whitespace-nowrap font-mono font-bold text-xs text-[var(--neu-text)]">
                                        {item.materialNumber || '—'}
                                      </td>
                                      <td className="px-3 py-2.5 whitespace-nowrap">
                                        <span className="inline-flex items-center gap-1.5 font-mono font-bold text-xs text-[var(--neu-text)]">
                                          {item.batch}
                                          <span
                                            className={cn(
                                              'text-[9.5px] font-extrabold px-1.5 py-0.25 rounded',
                                              isGradeC
                                                ? 'bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]'
                                                : 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                                            )}
                                          >
                                            {isGradeC ? 'C' : 'E'}
                                          </span>
                                        </span>
                                      </td>
                                      <td className="px-3 py-2.5 whitespace-nowrap">
                                        {noNC ? (
                                          <span className="font-mono font-semibold text-[11px] bg-[var(--neu-purple-soft)] text-[var(--neu-purple)] px-2 py-0.5 rounded">
                                            {noNC}
                                          </span>
                                        ) : (
                                          <span className="text-xs text-[var(--neu-text-muted)]">—</span>
                                        )}
                                      </td>
                                      <td
                                        className="px-3 py-2.5 max-w-[200px] text-xs text-[var(--neu-text-secondary)] truncate"
                                        title={keterangan || undefined}
                                      >
                                        {keterangan || '—'}
                                      </td>
                                      <td
                                        className="px-3 py-2.5 max-w-[260px] text-xs text-[var(--neu-text-muted)] truncate"
                                        title={item.description || undefined}
                                      >
                                        {item.description || '—'}
                                      </td>
                                      <td className="px-3 py-2.5 text-right whitespace-nowrap font-mono font-bold text-xs text-[var(--neu-text)] tabular-nums">
                                        {item.ttlStokBom.toLocaleString('id-ID')}{' '}
                                        <span className="text-[10px] font-normal text-[var(--neu-text-muted)]">
                                          PC
                                        </span>
                                      </td>
                                      <td className="px-4 py-2.5 text-right whitespace-nowrap font-mono font-bold text-xs text-[var(--neu-text)] tabular-nums">
                                        {item.ttlStokEom.toLocaleString('id-ID')}{' '}
                                        <span className="text-[10px] font-normal text-[var(--neu-text-muted)]">
                                          KG
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Card Footer Subtotal Strip */}
                  <div className="px-4 py-2.5 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/30 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[var(--neu-text-secondary)]">
                    <span>
                      {groups.length} SLOC · {filteredData.length} item
                    </span>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span>
                        BOM:{' '}
                        <strong className="text-[var(--neu-text)] font-extrabold">
                          {filteredBom.toLocaleString('id-ID')} PC
                        </strong>
                      </span>
                      <span>
                        EOM:{' '}
                        <strong className="text-[var(--neu-green)] font-extrabold">
                          {filteredTon.toLocaleString('id-ID', {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                          })}{' '}
                          TON
                        </strong>
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PipaNCPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center">
          <div className="w-12 h-12 rounded-2xl neu-card-sm flex items-center justify-center">
            <div className="w-6 h-6 border-[3px] border-[var(--neu-divider)] border-t-[var(--neu-accent)] rounded-full animate-spin" />
          </div>
        </div>
      }
    >
      <PipaNCContent />
    </Suspense>
  );
}
