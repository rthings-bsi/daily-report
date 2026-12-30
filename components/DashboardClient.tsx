'use client';

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { FileUp, LayoutDashboard, TrendingUp, Upload, Check, X, Filter, Copy, Loader2, AlertCircle, Download, ChevronRight } from 'lucide-react';
import './dashboard.css';
import { copyDashboardToClipboard } from '@/lib/clipboard-capture';
import { useRouter } from 'next/navigation';
import { parseSapExcel, ProcessedMovement, MovementStats, calculateStats, ProcessedStock, getShiftFromTime, getOperationalDateStr } from '@/lib/excel-parser';
import {
  preparePreSummarizedUpload,
  movementSummariesToProcessedMovements,
  PreSummarizedUploadPayload,
  StockSummaryRow,
} from '@/lib/aggregation';
import { getUserGudang, filterByGudang, filterByGudangList, getGudangPrefix, gudangFromSloc, reclassify311, removeInternalTfSloc, classifyBatch, isPenampunganSloc } from '@/lib/gudang';
import { filterEnabledMovements, filterEnabledWorkCenters, getMovementInfo } from '@/lib/sap-mapping';
import { MovementChart } from '@/components/MovementChart';
import { WorkCenterBreakdown } from '@/components/WorkCenterBreakdown';
import { StockReport, StockReportSummary } from '@/components/StockReport';
import { StockClassificationSection } from '@/components/StockClassificationSection';
import { PageHeader } from '@/components/PageHeader';
import { useFluxTopbarSlot } from '@/components/FluxTopNav';
import { useTheme } from '@/components/ThemeProvider';
import { motion, AnimatePresence } from 'framer-motion';
import { signOut, useSession } from 'next-auth/react';
import dynamic from 'next/dynamic';

const AnalyticsDashboard = dynamic(() => import('@/components/AnalyticsDashboard'), { ssr: false });

// ─── Types ───
interface HistorySession {
  reportSessionId: string;
  label: string;
  dateStr: string;
  fileName?: string;
  createdAt: string;
  totalCount: number;
  gudangId?: number | null;
}

interface MovementSummaryItem {
  movementSummaryId?: string;
  dateStr: string;
  shift?: number | null;
  moveType: string;
  description: string;
  workCenter: string | null;
  storageLocation?: string | null;
  userGudang?: number | null;
  group: string;
  color: string;
  totalQuantity: number;
  totalCount: number;
  totalUnitQuantity?: number;
  fastCount?: number;
  slowCount?: number;
  fastWeight?: number;
  slowWeight?: number;
}

const easeOut = [0.16, 1, 0.3, 1] as const;

import { adjustStockSummaryWithMovements } from '@/lib/stock-adjustment';

export default function Home() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const userRole = session?.user?.role?.toLowerCase() || '';
  const isAdmin = session?.user?.role === 'admin';
  const isMerger = (session?.user as any)?.roleScope === 'merger';
  const mergerGudangIds: number[] = ((session?.user as any)?.mergerGudangIds as number[] | undefined) || [];
  const canFilterGudang = isAdmin || (session?.user as any)?.roleScope === 'global' || isMerger;
  const userPerms = session?.user?.permissions || [];
  const hasDashboardAccess = isAdmin || userPerms.includes('dashboard');
  const isRepairRole =
    userRole === 'repair' ||
    userRole === 'rep' ||
    userRole.includes('repair') ||
    (!hasDashboardAccess && userPerms.includes('repair-packing'));

  const [movements, setMovements] = useState<ProcessedMovement[]>([]);
  const [movementSummaries, setMovementSummaries] = useState<MovementSummaryItem[] | null>(null);
  const [stocks, setStocks] = useState<ProcessedStock[]>([]);
  const [stockCards, setStockCards] = useState<any[]>([]);
  const [stockSummariesState, setStockSummariesState] = useState<StockSummaryRow[] | null>(null);
  const [stockSummary, setStockSummary] = useState<StockReportSummary | undefined>(undefined);
  const [stats, setStats] = useState<MovementStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [viewMode, setViewMode] = useState<'dashboard' | 'analytics'>('dashboard');
  const [filterOpen, setFilterOpen] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [selectedGudang, setSelectedGudang] = useState<number | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const { isFlux } = useTheme();
  const fluxTopbarSlot = useFluxTopbarSlot();
  const filterRef = useRef<HTMLDivElement>(null);
  const [selectedShift, setSelectedShift] = useState<number | null>(null);

  useEffect(() => {
    if (!filterOpen) return;
    const onDown = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [filterOpen]);
  const [history, setHistory] = useState<HistorySession[]>([]);
  const sessionGudang = useMemo(() => getUserGudang(session?.user?.name), [session]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [copyErrorMessage, setCopyErrorMessage] = useState('');
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [capturedImageUrl, setCapturedImageUrl] = useState<string | null>(null);
  const [modalCopied, setModalCopied] = useState(false);

  // ─── Load history list ───
  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/reports');
      if (res.ok) setHistory(await res.json());
    } catch { /* silent */ }
  }, []);

  const filteredMovements = useMemo(() => {
    const isUsingSummaries = (!movements || movements.length === 0) && !!movementSummaries && movementSummaries.length > 0;
    let base: ProcessedMovement[] = [];
    if (movements && movements.length > 0) {
      base = movements;
    } else if (isUsingSummaries && movementSummaries) {
      base = movementSummariesToProcessedMovements(
        movementSummaries.map((s) => ({
          dateStr: s.dateStr,
          shift: s.shift ?? null,
          moveType: s.moveType,
          description: s.description,
          workCenter: s.workCenter ?? null,
          storageLocation: s.storageLocation ?? null,
          userGudang: s.userGudang ?? null,
          group: s.group,
          color: s.color,
          totalQuantity: s.totalQuantity,
          totalUnitQuantity: s.totalUnitQuantity || 0,
          totalCount: s.totalCount || 0,
          fastCount: s.fastCount || 0,
          slowCount: s.slowCount || 0,
          fastWeight: s.fastWeight || 0,
          slowWeight: s.slowWeight || 0,
        }))
      );
    }

    if (base.length === 0) return [];

    let result = filterEnabledMovements(filterEnabledWorkCenters(base));
    if (selectedGudang) {
       const deduped = isUsingSummaries ? result : removeInternalTfSloc(result);
       const afterGudang = filterByGudang(deduped, selectedGudang);
       result = reclassify311(afterGudang, selectedGudang);
    } else if (isMerger && mergerGudangIds.length > 0) {
       const deduped = isUsingSummaries ? result : removeInternalTfSloc(result);
       const afterFilter = filterByGudangList(deduped, mergerGudangIds);
       result = afterFilter.map(m => {
         if (m.moveType !== '311' || m.group !== 'Transfer') return m;
         return m.quantity < 0
           ? { ...m, description: 'TF Sloc Out', group: 'Keluar' }
           : { ...m, description: 'TF Sloc In', group: 'Masuk' };
       });
    }
    if (startDate) result = result.filter(m => {
        const opDate = m.entryTime ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime) : m.dateStr;
        const mDate = opDate?.split('T')[0];
        return mDate ? mDate >= startDate : true;
    });
    if (endDate) result = result.filter(m => {
        const opDate = m.entryTime ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime) : m.dateStr;
        const mDate = opDate?.split('T')[0];
        return mDate ? mDate <= endDate : true;
    });
    if (selectedShift !== null) {
      result = result.filter(m => {
        const mShift = m.shift || (m.entryTime ? getShiftFromTime(m.entryTime) : undefined);
        return mShift === selectedShift;
      });
    }
    return result;
  }, [movements, movementSummaries, selectedGudang, isMerger, mergerGudangIds, startDate, endDate, selectedShift]);

  const filteredStocks = useMemo(() => {
    if (!stocks.length) return stocks;
    if (selectedGudang) {
      const prefix = getGudangPrefix(selectedGudang);
      if (!prefix) return stocks;
      return stocks.filter(s => {
        const sloc = (s.sloc || '').toUpperCase();
        return sloc.startsWith(prefix) || s.status === 'Sloc Penampungan';
      });
    }
    if (isMerger && mergerGudangIds.length > 0) {
      const prefixes = mergerGudangIds.map(getGudangPrefix).filter(Boolean);
      return stocks.filter(s => {
        const sloc = (s.sloc || '').toUpperCase();
        return prefixes.some(p => sloc.startsWith(p)) || s.status === 'Sloc Penampungan';
      });
    }
    return stocks;
  }, [stocks, selectedGudang, isMerger, mergerGudangIds]);

  const filteredStockSummary = useMemo(() => {
    if (stockSummariesState && stockSummariesState.length > 0) {
      const prefixes = selectedGudang
        ? [getGudangPrefix(selectedGudang)].filter(Boolean)
        : isMerger && mergerGudangIds.length > 0
        ? mergerGudangIds.map(getGudangPrefix).filter(Boolean)
        : [];
      const bucket = (): { count: number; totalTon: number } => ({ count: 0, totalTon: 0 });
      const next: StockReportSummary = { fast: bucket(), slow: bucket(), penampungan: bucket() };
      for (const r of stockSummariesState) {
        const slocUpper = (r.sloc || '').toUpperCase();
        if (prefixes.length > 0 && !prefixes.some((p) => slocUpper.startsWith(p)) && r.status !== 'Sloc Penampungan') {
          continue;
        }
        const ton = (r.totalWeight || 0) / 1000;
        const isPenampungan = isPenampunganSloc(r.sloc) || r.status === 'Sloc Penampungan';
        if (isPenampungan) {
          next.penampungan.count += r.itemCount || 0;
          next.penampungan.totalTon += ton;
        } else if (r.status === 'Fast Moving') {
          next.fast.count += r.itemCount || 0;
          next.fast.totalTon += ton;
        } else if (r.status === 'Slow Moving') {
          next.slow.count += r.itemCount || 0;
          next.slow.totalTon += ton;
        }
      }
      return next;
    }
    return stockSummary;
  }, [stockSummariesState, stockSummary, selectedGudang, isMerger, mergerGudangIds]);

  const adjustedStockSummary = useMemo(() => {
    return adjustStockSummaryWithMovements(filteredStockSummary, filteredStocks, filteredMovements);
  }, [filteredStockSummary, filteredStocks, filteredMovements]);

  const reportPeriod = useMemo(() => {
    let first = startDate;
    let last = endDate;
    if (!first || !last) {
      for (const { dateStr } of filteredMovements) {
        if (!startDate && (!first || dateStr < first)) first = dateStr;
        if (!endDate && (!last || dateStr > last)) last = dateStr;
      }
    }
    if (!first || !last || first > last) return 'Tidak ada data pada periode ini';
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    }).formatRange(new Date(first), new Date(last));
  }, [filteredMovements, startDate, endDate]);

  const filteredStats = useMemo(() => {
    if ((movements && movements.length > 0) || (movementSummaries && movementSummaries.length > 0)) {
      return calculateStats(filteredMovements);
    }

    if (stats) return stats;
    return null;
  }, [movements, filteredMovements, movementSummaries, stats]);

  const otherCount = filteredStats
    ? (filteredStats.totalCount ?? filteredMovements.length) - filteredStats.incomingCount - filteredStats.outgoingCount
    : 0;

  // ─── Pipa NC stats ───
  const pipaNCStats = useMemo(() => {
    const isPipaNC = (batch: string) => {
      const t = batch.trim().toUpperCase();
      return t.endsWith('C') || t.endsWith('E');
    };
    const filtered = stockCards.filter((sc: any) => isPipaNC(sc.batch || '') && (sc.ttlStokBom || 0) > 0);
    return {
      gradeC: filtered.filter((sc: any) => (sc.batch || '').trim().toUpperCase().endsWith('C')).length,
      gradeE: filtered.filter((sc: any) => (sc.batch || '').trim().toUpperCase().endsWith('E')).length,
      totalItem: filtered.length,
      totalQty: filtered.reduce((s: number, sc: any) => s + (sc.ttlStokBom || 0), 0),
      totalTonase: filtered.reduce((s: number, sc: any) => s + (sc.ttlStokEom || 0), 0) / 1000,
    };
  }, [stockCards]);

  // ─── Navigate to outbound destination breakdown ───
  const handleOutboundClick = useCallback(() => {
    const params = new URLSearchParams();
    // Jangan kirim reportSessionId kalo aggregate — biar destination page pake API aggregate
    if (activeSessionId && !activeSessionId.startsWith('aggregate')) params.set('reportSessionId', activeSessionId);
    if (selectedGudang) params.set('gudang', String(selectedGudang));
    if (startDate) params.set('start', startDate);
    if (endDate) params.set('end', endDate);
    router.push(`/outbound-destination?${params.toString()}`);
  }, [activeSessionId, selectedGudang, startDate, endDate, router]);

  // ─── Navigate to inbound destination breakdown ───
  const handleInboundClick = useCallback(() => {
    const params = new URLSearchParams();
    // Jangan kirim reportSessionId kalo aggregate — biar destination page pake API aggregate
    if (activeSessionId && !activeSessionId.startsWith('aggregate')) params.set('reportSessionId', activeSessionId);
    if (selectedGudang) params.set('gudang', String(selectedGudang));
    if (startDate) params.set('start', startDate);
    if (endDate) params.set('end', endDate);
    router.push(`/inbound-destination?${params.toString()}`);
  }, [activeSessionId, selectedGudang, startDate, endDate, router]);

  const chartMovements = useMemo((): ProcessedMovement[] => {
    // Hanya pakai movementSummaries sebagai fallback kalau filteredMovements benar-benar kosong.
    // Summary tidak punya batch → movementStatus selalu 'Unknown', jadi jangan dipaksa
    // menggantikan filteredMovements (yang punya klasifikasi Fast/Slow dari classifyBatch).
    if (filteredMovements.length === 0 && movementSummaries && movementSummaries.length > 0) {
      return movementSummaries.map((s, idx) => ({
        movementId: s.movementSummaryId || `ms-${idx}`,
        postingDate: s.dateStr as any,
        dateStr: s.dateStr,
        moveType: s.moveType,
        description: s.description,
        group: s.group as ProcessedMovement['group'],
        workCenter: s.workCenter || '',
        batch: '',
        quantity: s.totalQuantity,
        unitQuantity: s.totalUnitQuantity || 0,
        userName: '',
        storageLocation: '',
        color: s.color,
        movementStatus:
          s.fastCount && s.fastCount > 0 && !s.slowCount
            ? ('Fast' as const)
            : s.slowCount && s.slowCount > 0 && !s.fastCount
            ? ('Slow' as const)
            : ('Unknown' as const),
        fastCount: s.fastCount || 0,
        slowCount: s.slowCount || 0,
        fastWeight: s.fastWeight || 0,
        slowWeight: s.slowWeight || 0,
        totalCount: s.totalCount,
      }));
    }
    return filteredMovements;
  }, [filteredMovements, movementSummaries, selectedGudang, startDate, endDate]);

  // ─── Data untuk chart Fast & Slow Moving ───
  // Status Fast/Slow hanya bisa dihitung dari batch pada raw movements
  // (movementSummaries tidak menyimpan batch → semuanya 'Unknown').
  // Kalau movements tersedia (mis. aggregate default view), pakai movements
  // agar Fast & Slow Moving muncul. Kalau kosong (session legacy), fallback
  // ke chartMovements (summaries → ditampilkan sebagai Total Transaksi).
  const statusMovements = useMemo(
    () => (filteredMovements.length > 0 ? filteredMovements : chartMovements),
    [filteredMovements, chartMovements]
  );

  useEffect(() => {
    if (status === 'authenticated' && hasDashboardAccess && !isRepairRole) {
      loadHistory();
    }
  }, [status, hasDashboardAccess, isRepairRole, loadHistory]);

  const loadGen = useRef(0);

  // ─── Load a saved session ───
  const loadSession = async (id: string) => {
    const gen = ++loadGen.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/reports/${id}`);
      if (!res.ok) {
        if (res.status === 401) {
            router.push('/login');
        }
        return;
      }
      if (gen !== loadGen.current) return; // superseded by newer operation
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        throw new Error('Unauthorized or session expired');
      }

      if (data.stats) {
        setStats(data.stats);
        setMovementSummaries(data.movementSummaries || null);
      } else if (data.movementSummaries && data.movementSummaries.length > 0) {
        let incoming = 0, outgoing = 0, incCount = 0, outCount = 0, totalCount = 0;
        data.movementSummaries.forEach((m: any) => {
          if (m.group === 'Masuk') {
              incoming += m.totalQuantity;
              incCount += m.totalCount;
          } else if (m.group === 'Keluar') {
              outgoing += Math.abs(m.totalQuantity);
              outCount += m.totalCount;
          }
          totalCount += m.totalCount;
        });
        setStats({
            totalIncoming: incoming,
            totalOutgoing: outgoing,
            netMovement: incoming - outgoing,
            incomingCount: incCount,
            outgoingCount: outCount,
            totalCount: totalCount
        });
        setMovementSummaries(data.movementSummaries);
      } else {
        setStats(null);
        setMovementSummaries(null);
      }

      const movs: ProcessedMovement[] = data.movements && data.movements.length > 0 ? data.movements.map((m: any) => {
        const info = getMovementInfo(m.moveType);
        const is311 = m.moveType === '311';
        const opDate = m.entryTime ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime) : m.dateStr;
        const mShift = m.shift || (m.entryTime ? getShiftFromTime(m.entryTime) : undefined);
        return {
          movementId: m.movementId || `move-${Math.random()}`,
          postingDate: opDate,
          dateStr: opDate,
          moveType: m.moveType,
          description: is311 ? m.description : info.description,
          material: m.material || undefined,
          workCenter: m.workCenter || '',
          batch: m.batch || '',
          quantity: m.quantity,
          unitQuantity: m.unitQuantity || 0,
          userName: m.userName || '',
          storageLocation: m.storageLocation || '',
          group: is311 ? (m.group || 'Transfer') : info.group,
          color: info.color,
          movementStatus: classifyBatch(m.batch || ''),
          entryTime: m.entryTime || undefined,
          entryDate: m.entryDate || undefined,
          shift: mShift,
        };
      }) : [];

      if (!data.stats) {
        setStats(calculateStats(movs));
        setMovementSummaries(null);
      }

      let stks: ProcessedStock[] = data.stocks || [];
      if (stks.length === 0 && data.stockCards?.length > 0) {
        stks = data.stockCards.map((sc: any) => ({
          status: (sc.pasm || '').toUpperCase() === 'FAST' ? 'Fast Moving'
                : (sc.pasm || '').toUpperCase() === 'SLOW' ? 'Slow Moving'
                : 'Unknown',
          sloc: sc.sloc || '',
          quantity: sc.ttlStokEom || 0,
          tonnage: sc.ttlStokEom || 0,
        }));
      }

      setMovements(movs);
      setStockCards(data.stockCards || []);
      setStocks(stks);
      setStockSummariesState(Array.isArray(data.stockSummaries) ? data.stockSummaries : null);
      setStockSummary(undefined);

      setActiveSessionId(id);
    } finally {
      if (gen === loadGen.current) {
        setLoading(false);
      }
    }
  };

  // ─── Load aggregated data across multiple sessions ───
  const lastAggregateQs = useRef<string | null>(null);

  const loadAggregate = useCallback(async (params: URLSearchParams) => {
    const gen = ++loadGen.current;
    setLoading(true);
    try {
      const qs = params.toString();
      const res = await fetch(`/api/reports/aggregate${qs ? `?${qs}` : ''}`);
      if (!res.ok) {
        if (res.status === 401) {
            router.push('/login');
        }
        return;
      }
      if (gen !== loadGen.current) return;
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error("JSON parse error from /api/reports/aggregate", e, text.substring(0, 100));
        throw new Error('Unauthorized or session expired');
      }

      if (data.stats) {
        setStats(data.stats);
        setMovementSummaries(data.movementSummaries || null);
      } else if (data.movementSummaries && data.movementSummaries.length > 0) {
        let incoming = 0, outgoing = 0, incCount = 0, outCount = 0, totalCount = 0;
        data.movementSummaries.forEach((m: any) => {
          if (m.group === 'Masuk') {
              incoming += m.totalQuantity;
              incCount += m.totalCount;
          } else if (m.group === 'Keluar') {
              outgoing += Math.abs(m.totalQuantity);
              outCount += m.totalCount;
          }
          totalCount += m.totalCount;
        });
        setStats({
            totalIncoming: incoming,
            totalOutgoing: outgoing,
            netMovement: incoming - outgoing,
            incomingCount: incCount,
            outgoingCount: outCount,
            totalCount: totalCount
        });
        setMovementSummaries(data.movementSummaries);
      } else {
        setStats(null);
        setMovementSummaries(null);
      }

      const movs: ProcessedMovement[] = data.movements && data.movements.length > 0 ? data.movements.map((m: any) => {
        const info = getMovementInfo(m.moveType);
        const is311 = m.moveType === '311';
        const opDate = m.entryTime ? getOperationalDateStr(m.entryDate || m.dateStr, m.entryTime) : m.dateStr;
        const mShift = m.shift || (m.entryTime ? getShiftFromTime(m.entryTime) : undefined);
        return {
          movementId: m.movementId || `agg-${Math.random()}`,
          postingDate: opDate,
          dateStr: opDate,
          moveType: m.moveType,
          description: is311 ? m.description : info.description,
          material: m.material || undefined,
          workCenter: m.workCenter || '',
          batch: m.batch || '',
          quantity: m.quantity,
          unitQuantity: m.unitQuantity || 0,
          userName: m.userName || '',
          storageLocation: m.storageLocation || '',
          group: is311 ? (m.group || 'Transfer') : info.group,
          color: info.color,
          movementStatus: classifyBatch(m.batch || ''),
          entryTime: m.entryTime || undefined,
          entryDate: m.entryDate || undefined,
          shift: mShift,
        };
      }) : [];

      if (!data.stats) {
        setStats(calculateStats(movs));
        setMovementSummaries(null);
      }

      let stks: ProcessedStock[] = data.stocks || [];
      if (stks.length === 0 && data.stockCards?.length > 0) {
        stks = data.stockCards.map((sc: any) => ({
          status: (sc.pasm || '').toUpperCase() === 'FAST' ? 'Fast Moving'
                : (sc.pasm || '').toUpperCase() === 'SLOW' ? 'Slow Moving'
                : 'Unknown',
          sloc: sc.sloc || '',
          quantity: sc.ttlStokEom || 0,
          tonnage: sc.ttlStokEom || 0,
        }));
      }

      // DEBUG batch
      const _dbg = { total: movs.length, fast: 0, slow: 0, unknown: 0, sampleBatches: [] as string[] };
      for (const m of movs) { if (m.movementStatus === 'Fast') _dbg.fast++; else if (m.movementStatus === 'Slow') _dbg.slow++; else _dbg.unknown++; }
      const _wb = movs.filter(m => m.batch && m.batch.trim()).slice(0, 5);
      _dbg.sampleBatches = _wb.map(m => m.batch);
      console.log('[FastSlow] movements:', JSON.stringify(_dbg));

      // ── Selalu update state dengan hasil server.
      setMovements(movs);
      setStockCards(data.stockCards || []);
      setStocks(stks);
      setStockSummariesState(Array.isArray(data.stockSummaries) ? data.stockSummaries : null);
      setStockSummary(undefined);

      setActiveSessionId(`aggregate-${qs || 'all'}`);
    } finally {
      if (gen === loadGen.current) {
        setLoading(false);
      }
    }
  }, []);

  // Load aggregated data whenever filters change
  useEffect(() => {
    if (!hasDashboardAccess || isRepairRole) return;

    const params = new URLSearchParams();
    if (selectedGudang) params.set('gudangId', String(selectedGudang));
    if (startDate) params.set('start', startDate);
    if (endDate) params.set('end', endDate);
    if (selectedShift !== null) params.set('shift', String(selectedShift));

    const qs = params.toString();
    if (qs === lastAggregateQs.current) return;

    // Debounce: tunggu user selesai mengubah rentang tanggal sebelum fetch.
    // Set start lalu end (2x perubahan input) hanya memicu SATU request aggregate
    // → mengurangi burst request berat yang bisa menghabiskan pool koneksi DB.
    const t = setTimeout(() => {
      lastAggregateQs.current = qs;
      loadAggregate(params);
    }, 400);
    return () => clearTimeout(t);
  }, [hasDashboardAccess, isRepairRole, startDate, endDate, selectedGudang, selectedShift, loadAggregate]);

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
    } else if (status === 'authenticated') {
      if (isRepairRole) {
        router.replace('/repair-packing');
      } else if (!hasDashboardAccess) {
        const firstModule = userPerms.find((p: string) =>
          ['repair-packing', 'pipa-nc', 'delivery-performance', 'audit-sloc', 'upload'].includes(p)
        );
        router.replace(firstModule ? `/${firstModule}` : '/login');
      } else if (session?.user?.role !== 'admin' && !isMerger && session?.user?.gudangId) {
        setSelectedGudang(session.user.gudangId);
      }
    }
  }, [status, session, isRepairRole, hasDashboardAccess, userPerms, router]);

  // ─── Protected Routes Handling ───
  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-indigo-600/20 border-t-indigo-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (status === 'unauthenticated' || isRepairRole || !hasDashboardAccess) return null;

  // ─── Save to DB (auto-summarized before upload) ───
  const saveToDb = async (pre: PreSummarizedUploadPayload, fileName: string) => {
    setSaving(true);
    try {
      // Robust date extraction from operational dates
      const dateCounts: Record<string, number> = {};
      pre.movementSummaries.forEach(m => { dateCounts[m.dateStr] = (dateCounts[m.dateStr] || 0) + (m.totalCount || 1); });
      const sortedDates = Object.entries(dateCounts).sort((a, b) => b[1] - a[1]);

      let dateStr = '';
      if (sortedDates.length > 0) {
        dateStr = sortedDates[0][0];
      } else {
        const now = new Date();
        dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      }

      let label = dateStr;
      if (dateStr) {
        const parts = dateStr.split('-');
        if (parts.length === 3) {
          const y = parts[0];
          const m = parseInt(parts[1]);
          const d = parts[2];
          const monthsNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
          label = `${d.padStart(2, '0')} ${monthsNames[m - 1]} ${y}`;
        }
      }

      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          dateStr,
          fileName,
          ...pre,
        }),
      });

      if (res.ok) {
        const { reportSessionId } = await res.json();
        setActiveSessionId(reportSessionId);
        setSaved(true);
        setTimeout(() => setSaved(false), 3000);
        await loadHistory();
      }
    } finally {
      setSaving(false);
    }
  };

  // ─── Upload handler ───
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    loadGen.current++; // bump to cancel any in-flight loadSession

    setLoading(true);
    setActiveSessionId(null);
    setSaved(false);
    try {
      const result = await parseSapExcel(file);
      const pre = preparePreSummarizedUpload({
        movements: result.movements,
        stocks: result.stocks,
        stockCards: result.stockCards || [],
      });
      setMovements([]);
      setMovementSummaries(pre.movementSummaries);
      setStockSummariesState(pre.stockSummaries);
      setStocks(result.stocks);
      setStockCards(pre.pipaNcCards);
      setStats(pre.stats);
      // Upload already auto-summarized payload to DB
      await saveToDb(pre, file.name);
    } catch (error) {
      console.error('Error processing file:', error);
      alert('Gagal memproses file. Pastikan format file SAP Excel benar.');
    } finally {
      setLoading(false);
      if (e.target) e.target.value = '';
    }
  };

  const resetData = () => {
    setMovements([]);
    setStocks([]);
    setStats(null);
    setActiveSessionId(null);
    setSaved(false);
  };

  const handleCopyDashboard = async () => {
    if (!contentRef.current || copyStatus === 'loading') return;
    setCopyStatus('loading');
    setCopyErrorMessage('');

    const gudangLabel = selectedGudang
      ? `Gudang ${selectedGudang}`
      : (sessionGudang ? `Gudang ${sessionGudang}` : 'Semua Gudang');

    const dateRangeLabel = startDate || endDate
      ? `Periode: ${startDate || 'Awal'} s/d ${endDate || 'Akhir'}`
      : 'Data Pergerakan Terkini';

    const res = await copyDashboardToClipboard(contentRef.current, {
      headerTitle: `Warehouse Dashboard - ${gudangLabel}`,
      headerSubtitle: dateRangeLabel,
    });

    if (res.success) {
      setCopyStatus('success');
      setTimeout(() => {
        setCopyStatus('idle');
      }, 2500);
    } else {
      if (res.dataUrl) {
        setCapturedImageUrl(res.dataUrl);
        setPreviewModalOpen(true);
        setCopyStatus('idle');
      } else {
        setCopyStatus('error');
        setCopyErrorMessage(res.error || 'Gagal menyalin');
        setTimeout(() => {
          setCopyStatus('idle');
        }, 3500);
      }
    }
  };

  const handleCopyFromModal = async () => {
    if (!capturedImageUrl) return;
    try {
      const res = await fetch(capturedImageUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setModalCopied(true);
      setTimeout(() => {
        setModalCopied(false);
        setPreviewModalOpen(false);
        setCopyStatus('success');
        setTimeout(() => setCopyStatus('idle'), 2500);
      }, 1000);
    } catch {
      alert('Izin clipboard browser ditolak. Silakan klik kanan pada gambar lalu pilih "Salin Gambar" (Copy Image).');
    }
  };

  const handleDownloadFromModal = () => {
    if (!capturedImageUrl) return;
    const a = document.createElement('a');
    a.href = capturedImageUrl;
    const dateStr = new Date().toISOString().split('T')[0];
    a.download = `dashboard-spindo-${dateStr}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  // ─── Loading state (auto-load in progress) ───
  if (!movements.length && !stocks.length && loading) {
    return (
      <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-14 h-14 rounded-2xl neu-card-sm flex items-center justify-center">
            <div className="w-7 h-7 border-[3px] border-[var(--neu-divider)] border-t-[var(--neu-accent)] rounded-full animate-spin" />
          </div>
          <p className="font-mono text-xs font-medium text-[var(--neu-text-muted)]">Memuat data terbaru...</p>
        </div>
      </div>
    );
  }

  // ─── First-time: no data & no history → show upload prompt inline ───
  if (!movements.length && !stocks.length && history.length === 0) {
    return (
      <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-5 max-w-sm text-center neu-card p-8">
          <div className="w-16 h-16 rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
            <Upload size={26} strokeWidth={2} />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-[var(--neu-text)] mb-1">Warehouse Intelligence</h1>
            <p className="text-[13px] text-[var(--neu-text-muted)]">
              Unggah laporan SAP Excel untuk mulai memvisualisasikan data gudang.
            </p>
          </div>
          <input type="file" ref={fileInputRef} onChange={handleFileUpload} accept=".xlsx, .xls" className="hidden" />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-5 py-2.5 neu-btn-primary rounded-xl text-[13px] font-bold cursor-pointer"
          >
            Pilih File SAP Excel
          </button>
        </div>
      </div>
    );
  }

  const copyButton = (
    <button
      type="button"
      data-capture-ignore="true"
      onClick={handleCopyDashboard}
      aria-label="Salin grafik"
      disabled={copyStatus === 'loading'}
      className={`dashboard-copy h-9 ${isFlux ? 'px-2.5 xl:px-3.5 rounded-full whitespace-nowrap' : 'px-3.5 rounded-xl'} text-[12px] font-bold transition-neu flex items-center gap-1.5 cursor-pointer ${
        copyStatus === 'success'
          ? 'neu-inset-sm text-[var(--neu-green)]'
          : copyStatus === 'error'
          ? 'neu-inset-sm text-[var(--neu-red)]'
          : 'neu-btn-primary'
      }`}
      title="Salin grafik dashboard ke clipboard (bisa langsung di-paste dengan Ctrl+V)"
    >
      {copyStatus === 'loading' ? (
        <>
          <Loader2 size={13} className="animate-spin" />
          <span className={isFlux ? 'hidden xl:inline' : 'hidden md:inline'}>Mengambil...</span>
        </>
      ) : copyStatus === 'success' ? (
        <>
          <Check size={13} strokeWidth={2.5} />
          <span>Tersalin!</span>
        </>
      ) : copyStatus === 'error' ? (
        <>
          <AlertCircle size={13} />
          <span title={copyErrorMessage}>Gagal</span>
        </>
      ) : (
        <>
          <Copy size={13} strokeWidth={2.2} />
          <span className={isFlux ? 'hidden xl:inline' : 'hidden sm:inline'}>Salin Grafik</span>
          {isFlux && <span className="sm:hidden">Salin<span className="max-[360px]:hidden"> grafik</span></span>}
        </>
      )}
    </button>
  );

  const dashboardActions = (
    <>
      {/* ─── Collapsible Neumorphic / Flux Filter Control ─── */}
      <div ref={filterRef} className="dashboard-filter relative">
        <button
          type="button"
          onClick={() => setFilterOpen(!filterOpen)}
          aria-expanded={filterOpen}
          className={`h-9 ${isFlux ? 'px-2.5 xl:px-3.5 rounded-full whitespace-nowrap' : 'px-3.5 rounded-xl'} inline-flex items-center gap-1.5 text-[12px] font-bold transition-neu cursor-pointer ${
            selectedGudang || startDate || endDate || selectedShift !== null
              ? 'neu-btn-primary'
              : 'neu-btn text-[var(--neu-text-secondary)]'
          }`}
          title="Filter"
        >
          <Filter size={13} strokeWidth={2.2} className="shrink-0" />
          <span className={isFlux ? 'hidden xl:inline' : 'hidden lg:inline'}>Filter</span>
          {(selectedGudang || startDate || endDate || selectedShift !== null) && (
            <span className="w-4 h-4 rounded-full bg-white/25 flex items-center justify-center font-mono text-[9.5px] font-bold">
              {(selectedGudang ? 1 : 0) + ((startDate || endDate) ? 1 : 0) + (selectedShift !== null ? 1 : 0)}
            </span>
          )}
        </button>

        {filterOpen && (
            <div className="absolute right-0 top-full mt-2.5 z-50 neu-float p-4 min-w-[295px] space-y-4">
              <p className="font-mono text-[10px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                Filter Parameter
              </p>

              {canFilterGudang && (
                <div>
                  <label className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] mb-1.5 block">Gudang</label>
                  <select
                    aria-label="Gudang"
                    value={selectedGudang ?? ''}
                    onChange={e => setSelectedGudang(e.target.value ? Number(e.target.value) : null)}
                    className="neu-input w-full h-9.5 text-[12px] font-semibold rounded-xl px-3 cursor-pointer"
                  >
                    <option value="">{isMerger ? 'Semua Gudang Terhubung' : 'Semua Gudang'}</option>
                    {(isMerger ? mergerGudangIds : Array.from({ length: 14 }, (_, i) => i + 1)).map(n => (
                      <option key={n} value={n}>Gudang {n}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] mb-1.5 block">Rentang Tanggal</label>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    aria-label="Tanggal awal"
                    value={startDate}
                    onChange={e => setStartDate(e.target.value)}
                    className="neu-input flex-1 h-9.5 text-[11px] font-mono font-medium rounded-xl px-2.5"
                  />
                  <span className="text-xs text-[var(--neu-text-muted)] font-bold">-</span>
                  <input
                    type="date"
                    aria-label="Tanggal akhir"
                    value={endDate}
                    onChange={e => setEndDate(e.target.value)}
                    className="neu-input flex-1 h-9.5 text-[11px] font-mono font-medium rounded-xl px-2.5"
                  />
                </div>
              </div>

              {/* ─── Shift Kerja Filter ─── */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] block">Shift Kerja</label>
                  <span className="font-mono text-[9.5px] text-[var(--neu-text-muted)]">Entered at (SAP)</span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 neu-inset-sm rounded-xl">
                  <button
                    type="button"
                    onClick={() => setSelectedShift(null)}
                    className={`h-7.5 rounded-lg text-[11px] font-bold transition-neu cursor-pointer ${
                      selectedShift === null
                        ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                        : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                    }`}
                  >
                    Semua
                  </button>
                  {[
                    { num: 1, label: 'Shift 1', title: '07:00 - 15:00' },
                    { num: 2, label: 'Shift 2', title: '15:00 - 23:00' },
                    { num: 3, label: 'Shift 3', title: '23:00 - 07:00' },
                  ].map(s => (
                    <button
                      key={s.num}
                      type="button"
                      onClick={() => setSelectedShift(s.num)}
                      className={`h-7.5 rounded-lg text-[11px] font-bold transition-neu flex items-center justify-center cursor-pointer ${
                        selectedShift === s.num
                          ? 'neu-btn-primary'
                          : 'text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)]'
                      }`}
                      title={s.title}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                <div className="flex justify-between font-mono text-[9px] text-[var(--neu-text-muted)] mt-1.5 px-0.5">
                  <span>S1: 07.00-15.00</span>
                  <span>S2: 15.00-23.00</span>
                  <span>S3: 23.00-07.00</span>
                </div>
              </div>

              {(selectedGudang || startDate || endDate || selectedShift !== null) && (
                <button
                  type="button"
                  onClick={() => { setSelectedGudang(null); setStartDate(''); setEndDate(''); setSelectedShift(null); setFilterOpen(false); }}
                  className="w-full h-8.5 text-[11.5px] font-bold text-[var(--neu-red)] neu-btn rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <X size={12} strokeWidth={2.5} /> Reset Filter
                </button>
              )}
            </div>
        )}
      </div>

      {/* ─── Tactile View Mode Segmented Switcher & Copy Action ─── */}
      <div className="flex items-center gap-2">
        {!isFlux && (
          <div className="inline-flex items-center h-9 neu-inset-sm p-0.5 rounded-xl">
            {[
              { id: 'dashboard' as const, label: 'Dashboard', icon: LayoutDashboard },
              { id: 'analytics' as const, label: 'Analytics', icon: TrendingUp },
            ].map((tab) => {
              const activeTab = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={`h-full px-3 rounded-lg text-[12px] font-bold transition-neu flex items-center gap-1.5 cursor-pointer ${
                    activeTab
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                  }`}
                >
                  <tab.icon size={13} strokeWidth={activeTab ? 2.4 : 2} />
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {copyButton}
      </div>
    </>
  );

  // ─── Dashboard / Report ───
  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)] font-sans transition-colors duration-200">
      {isFlux && fluxTopbarSlot && createPortal(dashboardActions, fluxTopbarSlot)}

      {!isFlux && (
        <PageHeader icon={LayoutDashboard} title="Warehouse" className="print:hidden">
          {dashboardActions}
        </PageHeader>
      )}

      {/* ─── Page Content ─── */}
      <div
        ref={contentRef}
        className={`max-w-[1700px] mx-auto px-3 sm:px-5 lg:px-6 ${
          isFlux ? 'pt-2 sm:pt-6 pb-6' : 'py-5 sm:py-7'
        }`}
      >
        <AnimatePresence mode="wait">

          {/* ═══════════ ANALYTICS MODE ═══════════ */}
          {!isFlux && viewMode === 'analytics' ? (
            <motion.div
              key="analytics"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: easeOut }}
            >
              <AnalyticsDashboard />
            </motion.div>
          ) : (
            /* ═══════════ EXECUTIVE DASHBOARD (4-Block Unified Layout) ═══════════ */
            <motion.div
              key="dashboard"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="warehouse-dashboard flex flex-col gap-4 sm:gap-5 pb-10"
            >
              {/* ─── Block 1: Unified Executive Summary Panel ─── */}
              <section className="neu-card overflow-hidden" data-purpose="dashboard-hero-header">
                {/* Row A: Header Band */}
                <div data-flux-band="header" className="px-5 py-4 sm:px-6 border-b border-[var(--neu-divider)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-xl neu-icon-inset text-[var(--neu-accent)] hidden sm:flex items-center justify-center font-mono font-extrabold text-xs shrink-0">
                      {selectedGudang ? `G${selectedGudang}` : (isMerger ? 'MG' : sessionGudang ? `G${sessionGudang}` : 'ALL')}
                    </div>
                    <div>
                      <div className="flex items-center gap-x-2.5 gap-y-2 flex-wrap">
                        <div className="flex items-center justify-between max-sm:w-full gap-2">
                          <h1 className="text-[clamp(19px,5.8vw,23px)] sm:text-[20px] font-extrabold tracking-tight text-[var(--neu-text)] leading-tight">
                            Dashboard Gudang
                          </h1>
                          {isFlux && <div className="sm:hidden">{copyButton}</div>}
                        </div>
                        <span className="neu-chip">
                          {selectedGudang
                            ? `GUDANG ${selectedGudang}`
                            : isMerger
                            ? `MERGER (${mergerGudangIds.join(', ')})`
                            : sessionGudang
                            ? `GUDANG ${sessionGudang}`
                            : 'Semua gudang'}
                        </span>
                        <span className="text-sm text-[var(--neu-text-muted)]">
                          {reportPeriod}{selectedShift !== null && ' · Shift ' + selectedShift}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Row B: Primary KPI 4-Column Band */}
                <div data-flux-band="kpis" className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-[var(--neu-divider)]">
                  <button
                    type="button"
                    data-flux-hero="primary"
                    onClick={handleInboundClick}
                    className="px-5 py-4 flex flex-col justify-between gap-1 text-left hover:bg-[var(--neu-row-hover)]/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                        <span className="w-2 h-2 rounded-full bg-[var(--neu-green-bar)] shrink-0" />
                        Masuk bersih
                      </span>
                      <span className="hidden sm:inline whitespace-nowrap text-[11px] font-bold text-[var(--neu-accent)]">Detail &rarr;</span>
                      <ChevronRight size={17} className="sm:hidden" aria-hidden="true" />
                    </div>
                    <div className="text-[24px] sm:text-[26px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight mt-0.5">
                      {(filteredStats ? filteredStats.totalIncoming / 1000 : 0).toLocaleString('id-ID', {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}{' '}
                      <span className="text-[13px] font-medium text-[var(--neu-text-muted)]">ton</span>
                    </div>
                    <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                      {filteredStats?.incomingCount.toLocaleString('id-ID') || '0'} transaksi<span className="hidden sm:inline"> masuk</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleOutboundClick}
                    className="px-5 py-4 flex flex-col justify-between gap-1 text-left hover:bg-[var(--neu-row-hover)]/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                        <span className="w-2 h-2 rounded-full bg-[var(--neu-red-bar)] shrink-0" />
                        Keluar bersih
                      </span>
                      <span className="hidden sm:inline whitespace-nowrap text-[11px] font-bold text-[var(--neu-accent)]">Detail &rarr;</span>
                      <ChevronRight size={17} className="sm:hidden" aria-hidden="true" />
                    </div>
                    <div className="text-[24px] sm:text-[26px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight mt-0.5">
                      {(filteredStats ? filteredStats.totalOutgoing / 1000 : 0).toLocaleString('id-ID', {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}{' '}
                      <span className="text-[13px] font-medium text-[var(--neu-text-muted)]">ton</span>
                    </div>
                    <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                      {filteredStats?.outgoingCount.toLocaleString('id-ID') || '0'} transaksi<span className="hidden sm:inline"> keluar</span>
                    </span>
                  </button>

                  <div className="px-5 py-4 flex flex-col justify-between gap-1 text-left">
                    <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                      <span className="w-2 h-2 rounded-full bg-[var(--neu-accent)] shrink-0" />
                      <span className="sm:hidden">Selisih</span>
                      <span className="hidden sm:inline">Net Flow</span>
                    </span>
                    <div
                      className={`text-[24px] sm:text-[26px] font-extrabold tabular-nums leading-tight mt-0.5 ${
                        (filteredStats?.netMovement || 0) >= 0 ? 'text-[var(--neu-accent)]' : 'text-[var(--neu-red)]'
                      }`}
                    >
                      {(filteredStats?.netMovement || 0) >= 0 ? '+' : ''}
                      {((filteredStats?.netMovement || 0) / 1000).toLocaleString('id-ID', {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}{' '}
                      <span className="text-[13px] font-medium text-[var(--neu-text-muted)]">ton</span>
                    </div>
                    <span className="text-[11.5px] text-[var(--neu-text-muted)]">Masuk − keluar</span>
                  </div>

                  <div className="px-5 py-4 flex flex-col justify-between gap-1 text-left">
                    <span className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--neu-text-muted)] uppercase tracking-wider">
                      <span className="w-2 h-2 rounded-full bg-[var(--neu-purple-bar)] shrink-0" />
                      Transaksi
                    </span>
                    <div className="text-[24px] sm:text-[26px] font-extrabold text-[var(--neu-text)] tabular-nums leading-tight mt-0.5">
                      {(filteredStats?.totalCount ?? filteredMovements.length).toLocaleString('id-ID')}{' '}
                      <span className="hidden sm:inline text-[13px] font-medium text-[var(--neu-text-muted)]">transaksi</span>
                    </div>
                    <span className="text-[11.5px] text-[var(--neu-text-muted)]">
                      {otherCount > 0 ? (
                        <><span className="max-[365px]:hidden">Termasuk </span>{otherCount.toLocaleString('id-ID')} lainnya</>
                      ) : 'Total baris SAP'}
                    </span>
                  </div>
                </div>

                {/* Row C: Condensed 1-Line Pipa NC Strip */}
                <div data-flux-band="strip" className="px-5 py-3 sm:px-6 border-t border-[var(--neu-divider)] bg-[var(--neu-row-hover)]/45 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 tabular-nums">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--neu-accent)]" />
                      Pipa NC
                    </span>
                    <span className="nc-left text-[var(--neu-text-muted)]">
                      Grade C <strong className="text-[var(--neu-amber)] font-bold">{pipaNCStats.gradeC.toLocaleString('id-ID')}</strong>
                    </span>
                    <span className="nc-right text-[var(--neu-text-muted)]">
                      Grade E <strong className="text-[var(--neu-red)] font-bold">{pipaNCStats.gradeE.toLocaleString('id-ID')}</strong>
                    </span>
                    <span className="nc-total text-[var(--neu-text-muted)]">
                      <span className="hidden sm:inline">Total </span>{pipaNCStats.totalItem.toLocaleString('id-ID')} item
                    </span>
                    <span className="nc-left text-[var(--neu-text-muted)]">
                      Jumlah <strong className="text-[var(--neu-text)] font-bold">{pipaNCStats.totalQty.toLocaleString('id-ID')} pc</strong>
                    </span>
                    <span className="nc-right text-[var(--neu-text-muted)]">
                      Tonase{' '}
                      <strong className="text-[var(--neu-green)] font-bold">
                        {pipaNCStats.totalTonase.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ton
                      </strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => router.push('/pipa-nc')}
                    aria-label="Buka detail Pipa NC"
                    className="text-[11.5px] font-bold text-[var(--neu-accent)] hover:underline cursor-pointer shrink-0"
                  >
                    <span className="hidden sm:inline">Buka Detail Pipa NC &rarr;</span>
                    <span className="sm:hidden inline-flex items-center gap-1">Detail <ChevronRight size={15} aria-hidden="true" /></span>
                  </button>
                </div>
              </section>

              {/* ─── Block 2: Daily Movement & SAP Movement Summary ─── */}
              <section className="movement-analysis" aria-label="Analisis Pergerakan Material">
                <MovementChart
                  data={statusMovements}
                  useAllData={true}
                  selectedGudang={selectedGudang}
                  startDate={startDate}
                  endDate={endDate}
                  selectedShift={selectedShift}
                />
              </section>

              {/* ─── Block 3 & 4: Stock Classification & Work Center Breakdown ─── */}
              <section
                aria-label="Klasifikasi Stok & Work Center"
                className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch"
              >
                <div className="lg:col-span-6 flex flex-col">
                  <StockClassificationSection
                    stocks={filteredStocks}
                    stockSummary={adjustedStockSummary}
                    movements={statusMovements}
                  />
                </div>
                <div className="lg:col-span-6 flex flex-col">
                  <WorkCenterBreakdown data={chartMovements} />
                </div>
              </section>

              {/* ─── Minimal Footer ─── */}
              <footer className="pt-2 px-1 flex flex-col sm:flex-row items-center justify-between text-[13px] sm:text-[11px] text-center text-[var(--neu-text-muted)] gap-2">
                <span>Dibuat oleh Ricky</span>
                <div>
                  <span>&copy; 2026 PT Steel Pipe Industry of Indonesia Tbk (SPINDO)</span>
                </div>
              </footer>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ─── Fallback Preview / Manual Copy Modal ─── */}
      <AnimatePresence>
        {previewModalOpen && capturedImageUrl && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[2px]">
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              className="neu-float max-w-3xl w-full overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">Pratinjau Gambar Dashboard</h3>
                  <p className="text-[11.5px] text-[var(--neu-text-muted)]">
                    Klik tombol di bawah atau klik kanan gambar lalu pilih &ldquo;Copy Image&rdquo;
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewModalOpen(false)}
                  className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] cursor-pointer"
                  aria-label="Tutup pratinjau"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="p-4 overflow-y-auto max-h-[62vh] bg-[var(--neu-bg)] flex justify-center">
                <img
                  src={capturedImageUrl}
                  alt="Dashboard Preview"
                  className="rounded-xl border border-[var(--neu-border)] max-w-full h-auto object-contain cursor-pointer"
                  title="Klik kanan lalu pilih 'Salin Gambar' (Copy Image)"
                />
              </div>

              <div className="px-5 py-3.5 border-t border-[var(--neu-divider)] flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleDownloadFromModal}
                  className="h-9 px-3.5 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
                >
                  <Download size={13} />
                  <span>Unduh PNG</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewModalOpen(false)}
                    className="h-9 px-3.5 rounded-xl text-xs font-bold text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyFromModal}
                    className={`h-9 px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      modalCopied ? 'neu-inset-sm text-[var(--neu-green)]' : 'neu-btn-primary'
                    }`}
                  >
                    {modalCopied ? (
                      <>
                        <Check size={13} strokeWidth={2.5} />
                        <span>Tersalin!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={13} strokeWidth={2} />
                        <span>Salin ke Clipboard</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
