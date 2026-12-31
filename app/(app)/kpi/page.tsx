'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import nextDynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  AlertCircle,
  ArrowLeftRight,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  LayoutGrid,
  Loader2,
  MessageSquareWarning,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Timer,
  TrendingDown,
  TrendingUp,
  Trophy,
  Truck,
  Upload,
} from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { computeAssessmentSummary } from '@/lib/kpi';
import { cn } from '@/lib/utils';
import { KpiMatrixTable } from '@/components/kpi/KpiMatrixTable';
import {
  fmtPctId,
  fmtPtsId,
  gradeBadgeClass,
  KPI_OWNER_ALL,
  type KpiAssessmentDTO,
  type KpiTemplateDTO,
  type KpiUploadLogDTO,
} from '@/components/kpi/kpi-ui-helpers';
import {
  isValidComplaintModule,
  KPI_COMPLAINT_MODULES,
  type KpiComplaintCounts,
  type KpiComplaintModuleId,
} from '@/lib/kpi-complaints';

const PanelLoadingFallback = () => (
  <div className="neu-card p-10 flex items-center justify-center gap-2.5 text-xs font-semibold text-[var(--neu-text-muted)]">
    <Loader2 size={18} className="animate-spin text-[var(--neu-accent)]" />
    <span>Memuat modul...</span>
  </div>
);

const KpiCharts = nextDynamic(
  () => import('@/components/kpi/KpiCharts').then((m) => m.KpiCharts),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiChangeBatchPanel = nextDynamic(
  () => import('@/components/kpi/KpiChangeBatchPanel').then((m) => m.KpiChangeBatchPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiDowntimeSupplyPanel = nextDynamic(
  () => import('@/components/kpi/KpiDowntimeSupplyPanel').then((m) => m.KpiDowntimeSupplyPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiMaterialQualityPanel = nextDynamic(
  () => import('@/components/kpi/KpiMaterialQualityPanel').then((m) => m.KpiMaterialQualityPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiTransactionAccuracyPanel = nextDynamic(
  () => import('@/components/kpi/KpiTransactionAccuracyPanel').then((m) => m.KpiTransactionAccuracyPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiOnTimeDeliveryPanel = nextDynamic(
  () => import('@/components/kpi/KpiOnTimeDeliveryPanel').then((m) => m.KpiOnTimeDeliveryPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiPickStagePanel = nextDynamic(
  () => import('@/components/kpi/KpiPickStagePanel').then((m) => m.KpiPickStagePanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiSetlPanel = nextDynamic(
  () => import('@/components/kpi/KpiSetlPanel').then((m) => m.KpiSetlPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiSlowMovingPanel = nextDynamic(
  () => import('@/components/kpi/KpiSlowMovingPanel').then((m) => m.KpiSlowMovingPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiTemplateManager = nextDynamic(
  () => import('@/components/kpi/KpiTemplateManager').then((m) => m.KpiTemplateManager),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiCreateScorecardModal = nextDynamic(
  () => import('@/components/kpi/KpiCreateScorecardModal').then((m) => m.KpiCreateScorecardModal),
  { ssr: false }
);
const KpiImportModal = nextDynamic(
  () => import('@/components/kpi/KpiImportModal').then((m) => m.KpiImportModal),
  { ssr: false }
);
const KpiPdfPreviewModal = nextDynamic(
  () => import('@/components/kpi/KpiPdfPreviewModal').then((m) => m.KpiPdfPreviewModal),
  { ssr: false }
);
const KpiComplaintsPanel = nextDynamic(
  () => import('@/components/kpi/KpiComplaintsPanel').then((m) => m.KpiComplaintsPanel),
  { ssr: false, loading: PanelLoadingFallback }
);
const KpiComplaintModal = nextDynamic(
  () => import('@/components/kpi/KpiComplaintModal').then((m) => m.KpiComplaintModal),
  { ssr: false }
);

const KPI_SWR_TTL_MS = 5 * 60_000;
const EMPTY_MODULE_AVAILABILITY = {
  slowMoving: {} as Record<number, { monthsCount: number; totalRows: number }>,
  setl: {} as Record<number, { monthsCount: number; totalRows: number; validRows: number }>,
  downtimeSupply: {} as Record<
    number,
    { monthsCount: number; totalRows: number; onTimeRows: number; totalMinutes: number }
  >,
  changeBatch: {} as Record<
    number,
    { monthsCount: number; totalRows: number; changeBatchRows: number; changeGradeRows: number }
  >,
  pickStage: {} as Record<
    number,
    { monthsCount: number; totalRows: number; accurateRows: number; inaccurateRows: number }
  >,
  materialQuality: {} as Record<
    number,
    { monthsCount: number; totalRows: number; closedRows: number; openRows: number }
  >,
};

interface KpiApiPayload {
  assessments?: KpiAssessmentDTO[];
  templates?: KpiTemplateDTO[];
  uploadLogs?: KpiUploadLogDTO[];
  moduleAvailability?: typeof EMPTY_MODULE_AVAILABILITY | null;
  canEditMatrix?: boolean;
  canManageScorecard?: boolean;
  canPullScorecard?: boolean;
  canEditTabs?: boolean;
  canManageTemplates?: boolean;
  allowedGudangs?: number[] | null;
  isGlobalScope?: boolean;
  currentUsername?: string;
  effectiveOwner?: string;
  availableOwners?: string[];
}

function getKpiSwrKey(userId: string, owner: string): string {
  return `spindo_kpi_swr_v1:${userId}:${owner || '__default__'}`;
}

function readKpiSwrCache(userId: string, owner: string): KpiApiPayload | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const raw = window.sessionStorage.getItem(getKpiSwrKey(userId, owner));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: KpiApiPayload };
    if (!parsed?.data || typeof parsed.ts !== 'number') return null;
    if (Date.now() - parsed.ts > KPI_SWR_TTL_MS) {
      window.sessionStorage.removeItem(getKpiSwrKey(userId, owner));
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function writeKpiSwrCache(userId: string, owner: string, data: KpiApiPayload): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.sessionStorage.setItem(
      getKpiSwrKey(userId, owner),
      JSON.stringify({ ts: Date.now(), data })
    );
  } catch {
    /* ignore storage quota / private mode errors */
  }
}

export const dynamic = 'force-dynamic';

const moduleIcons = {
  change_batch: ArrowLeftRight,
  slow_moving: Package,
  unfifo_rate: Filter,
  setl: Clock,
  downtime_supply: Timer,
  pick_stage: ClipboardCheck,
  material_quality: ShieldCheck,
  transaction_accuracy: ShieldAlert,
  on_time_delivery: Truck,
  complaints: MessageSquareWarning,
};

const dataTabs = [
  ...KPI_COMPLAINT_MODULES,
  { id: 'complaints', label: 'Pengajuan Perubahan' },
] as const;

type KpiTab = (typeof dataTabs)[number]['id'] | 'scorecard' | 'ranking' | 'templates' | 'logs';

function KpiPageContent() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const isAdmin = session?.user?.role === 'admin';
  const userPerms = session?.user?.permissions ?? [];
  const hasAccess = isAdmin || userPerms.includes('kpi');

  const [assessments, setAssessments] = useState<KpiAssessmentDTO[]>([]);
  const [templates, setTemplates] = useState<KpiTemplateDTO[]>([]);
  const [uploadLogs, setUploadLogs] = useState<KpiUploadLogDTO[]>([]);
  const [moduleAvailability, setModuleAvailability] = useState(EMPTY_MODULE_AVAILABILITY);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityLoadedKey, setAvailabilityLoadedKey] = useState<string>('');
  const [canEditMatrix, setCanEditMatrix] = useState(false);
  const [canManageScorecard, setCanManageScorecard] = useState(false);
  const [canPullScorecard, setCanPullScorecard] = useState(false);
  const [canEditTabs, setCanEditTabs] = useState(false);
  const [canManageTemplates, setCanManageTemplates] = useState(false);
  const [allowedGudangs, setAllowedGudangs] = useState<number[] | null>(null);
  const [isGlobalScope, setIsGlobalScope] = useState(false);
  const [currentUsername, setCurrentUsername] = useState('');
  const [availableOwners, setAvailableOwners] = useState<string[]>([]);
  const [selectedOwner, setSelectedOwner] = useState<string>('');
  const selectedOwnerRef = useRef<string>('');
  const fetchSeqRef = useRef(0);
  const sessionUserId = session?.user?.id ?? '';
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<KpiTab>('scorecard');
  const [selectedPeriode, setSelectedPeriode] = useState<number | 'all'>('all');
  const [selectedGudang, setSelectedGudang] = useState<'all' | number>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [showTemplatesInMenu, setShowTemplatesInMenu] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [dataMenuOpen, setDataMenuOpen] = useState(false);
  const dataTrigger = useRef<HTMLButtonElement>(null);
  const dataTab = dataTabs.find((tab) => tab.id === activeTab);
  const DataIcon = dataTab ? moduleIcons[dataTab.id] : Package;
  const [employeeMenuOpen, setEmployeeMenuOpen] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [pullingModules, setPullingModules] = useState(false);
  const [pullToast, setPullToast] = useState<string | null>(null);
  const [pendingComplaintsCount, setPendingComplaintsCount] = useState(0);
  const [complaintModalOpen, setComplaintModalOpen] = useState(false);
  const [complaintModalModule, setComplaintModalModule] = useState<KpiComplaintModuleId>('change_batch');
  const [complaintsRefreshToken, setComplaintsRefreshToken] = useState(0);
  const [complaintToast, setComplaintToast] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<{
    url: string;
    fileName: string;
    employeeName: string;
    periode: number | string;
    assessment?: KpiAssessmentDTO;
    bulkAssessments?: KpiAssessmentDTO[];
  } | null>(null);

  useEffect(() => {
    const currentUrl = pdfPreview?.url;
    return () => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [pdfPreview?.url]);

  const loadComplaintSummary = useCallback(async () => {
    if (!hasAccess) return;
    try {
      const res = await fetch('/api/kpi/complaints?summary=1', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as { counts?: KpiComplaintCounts };
      if (json.counts && typeof json.counts.pending === 'number') {
        setPendingComplaintsCount(json.counts.pending);
      }
    } catch {
      /* non-fatal badge fetch */
    }
  }, [hasAccess]);

  useEffect(() => {
    void loadComplaintSummary();
  }, [loadComplaintSummary]);

  const openComplaintModal = (moduleId?: KpiComplaintModuleId) => {
    setComplaintModalModule(
      moduleId ?? (isValidComplaintModule(activeTab) ? activeTab : 'change_batch')
    );
    setComplaintModalOpen(true);
  };

  useEffect(() => {
    if (!exportMenuOpen && !addMenuOpen && !dataMenuOpen && !employeeMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (dataMenuOpen) dataTrigger.current?.focus();
      setExportMenuOpen(false);
      setShowTemplatesInMenu(false);
      setAddMenuOpen(false);
      setDataMenuOpen(false);
      setEmployeeMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportMenuOpen, addMenuOpen, dataMenuOpen, employeeMenuOpen]);

  const handleOpenPdfPreview = async (assessment: KpiAssessmentDTO) => {
    try {
      setExportingPdf(true);
      const { createKpiSpindoPdfPreview } = await import('@/lib/kpi-pdf');
      const preview = await createKpiSpindoPdfPreview(assessment);
      setPdfPreview({
        url: preview.blobUrl,
        fileName: preview.fileName,
        employeeName: assessment.employeeName,
        periode: assessment.periode,
        assessment,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat preview PDF KPI');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleOpenBulkPdfPreview = async (list: KpiAssessmentDTO[]) => {
    if (list.length === 0) return;
    try {
      setExportingPdf(true);
      const { createBulkKpiSpindoPdfPreview } = await import('@/lib/kpi-pdf');
      const preview = await createBulkKpiSpindoPdfPreview(list);
      const periods = Array.from(new Set(list.map((a) => a.periode)));
      setPdfPreview({
        url: preview.blobUrl,
        fileName: preview.fileName,
        employeeName: `Semua Scorecard (${list.length} Karyawan)`,
        periode: periods.length === 1 ? periods[0] : 'Multi-Periode',
        bulkAssessments: list,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat preview PDF gabungan');
    } finally {
      setExportingPdf(false);
    }
  };

  const closePdfPreview = useCallback(() => {
    setPdfPreview(null);
  }, []);

  const handlePrintPdf = async (assessment: KpiAssessmentDTO) => {
    try {
      setExportingPdf(true);
      const { printKpiSpindoPdf } = await import('@/lib/kpi-pdf');
      await printKpiSpindoPdf(assessment);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mencetak PDF KPI');
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrintBulkPdf = async (list: KpiAssessmentDTO[]) => {
    if (list.length === 0) return;
    try {
      setExportingPdf(true);
      const { printBulkKpiSpindoPdf } = await import('@/lib/kpi-pdf');
      await printBulkKpiSpindoPdf(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mencetak PDF gabungan');
    } finally {
      setExportingPdf(false);
    }
  };

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
    } else if (status === 'authenticated' && !hasAccess) {
      router.push('/');
    }
  }, [status, hasAccess, router]);

  const applyKpiPayload = useCallback(
    (data: KpiApiPayload, preferId?: string, ownerOverride?: string) => {
      const list = (data.assessments ?? []) as KpiAssessmentDTO[];
      setAssessments(list);
      setTemplates((data.templates ?? []) as KpiTemplateDTO[]);
      setUploadLogs((data.uploadLogs ?? []) as KpiUploadLogDTO[]);
      if (data.moduleAvailability) {
        setModuleAvailability(data.moduleAvailability);
      }
      setCanEditMatrix(Boolean(data.canEditMatrix));
      setCanManageScorecard(Boolean(data.canManageScorecard));
      setCanPullScorecard(Boolean(data.canPullScorecard ?? data.canManageScorecard));
      setCanEditTabs(Boolean(data.canEditTabs));
      setCanManageTemplates(Boolean(data.canManageTemplates));
      setAllowedGudangs(Array.isArray(data.allowedGudangs) ? (data.allowedGudangs as number[]) : null);

      const nextIsGlobal = Boolean(data.isGlobalScope);
      const nextCurrentUser =
        typeof data.currentUsername === 'string' ? data.currentUsername : '';
      const nextEffectiveOwner =
        typeof data.effectiveOwner === 'string' ? data.effectiveOwner : nextCurrentUser;
      const nextOwners = Array.isArray(data.availableOwners)
        ? (data.availableOwners as string[])
        : [];
      setIsGlobalScope(nextIsGlobal);
      setCurrentUsername(nextCurrentUser);
      setAvailableOwners(nextOwners);
      const resolvedSelected =
        ownerOverride !== undefined
          ? ownerOverride || nextEffectiveOwner
          : selectedOwnerRef.current || nextEffectiveOwner;
      const normalizedSelected =
        !nextIsGlobal && resolvedSelected === KPI_OWNER_ALL
          ? nextCurrentUser
          : resolvedSelected;
      selectedOwnerRef.current = normalizedSelected;
      setSelectedOwner(normalizedSelected);

      if (preferId && list.some((a) => a.id === preferId)) {
        setSelectedId(preferId);
      } else {
        setSelectedId((prev) => (prev && list.some((a) => a.id === prev) ? prev : list[0]?.id ?? ''));
      }
    },
    []
  );

  const loadKpiData = useCallback(
    async (preferId?: string, ownerOverride?: string) => {
      const seq = ++fetchSeqRef.current;
      const ownerToQuery = ownerOverride !== undefined ? ownerOverride : selectedOwnerRef.current;
      if (ownerOverride !== undefined) {
        setModuleAvailability(EMPTY_MODULE_AVAILABILITY);
        setAvailabilityLoadedKey('');
      }

      // Instant Stale-While-Revalidate paint from sessionStorage while revalidating fresh data
      const cached = readKpiSwrCache(sessionUserId, ownerToQuery);
      if (cached) {
        applyKpiPayload(cached, preferId, ownerOverride);
        setLoading(false);
      } else {
        setLoading(true);
      }

      try {
        setErrorMsg(null);
        const qs = ownerToQuery ? `?owner=${encodeURIComponent(ownerToQuery)}` : '';
        const res = await fetch(`/api/kpi${qs}`, { cache: 'no-store' });
        const data = (await res.json()) as KpiApiPayload & { error?: string };
        if (seq !== fetchSeqRef.current) return;
        if (!res.ok) {
          throw new Error(data.error || 'Gagal memuat data KPI');
        }
        applyKpiPayload(data, preferId, ownerOverride);
        writeKpiSwrCache(sessionUserId, ownerToQuery, data);
        if (data.effectiveOwner && data.effectiveOwner !== ownerToQuery) {
          writeKpiSwrCache(sessionUserId, data.effectiveOwner, data);
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data KPI');
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [applyKpiPayload, sessionUserId]
  );

  useEffect(() => {
    if (status === 'authenticated' && hasAccess) {
      void loadKpiData();
    }
  }, [status, hasAccess, loadKpiData]);

  // Fetch heavy module availability lazily only when empty state needs to show available tab pills
  useEffect(() => {
    if (status !== 'authenticated' || !hasAccess || loading || assessments.length > 0) return;
    const ownerKey = selectedOwner || currentUsername || '__default__';
    if (availabilityLoadedKey === ownerKey) return;

    const controller = new AbortController();
    setAvailabilityLoading(true);
    const qs = selectedOwner ? `?owner=${encodeURIComponent(selectedOwner)}` : '';
    fetch(`/api/kpi/availability${qs}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (!controller.signal.aborted && payload?.moduleAvailability) {
          setModuleAvailability(payload.moduleAvailability);
          setAvailabilityLoadedKey(ownerKey);
        }
      })
      .catch(() => {
        /* non-blocking background indicator */
      })
      .finally(() => {
        if (!controller.signal.aborted) setAvailabilityLoading(false);
      });

    return () => controller.abort();
  }, [status, hasAccess, loading, assessments.length, selectedOwner, currentUsername, availabilityLoadedKey]);

  const handleSelectOwner = useCallback(
    (nextOwner: string) => {
      selectedOwnerRef.current = nextOwner;
      setSelectedOwner(nextOwner);
      setEmployeeMenuOpen(false);
      void loadKpiData(undefined, nextOwner);
    },
    [loadKpiData]
  );

  const handleResetOwnerToSelf = useCallback(() => {
    const selfOwner = currentUsername || selectedOwnerRef.current;
    if (!selfOwner || selfOwner === KPI_OWNER_ALL) {
      void loadKpiData();
      return;
    }
    selectedOwnerRef.current = selfOwner;
    setSelectedOwner(selfOwner);
    void loadKpiData(undefined, selfOwner);
  }, [currentUsername, loadKpiData]);

  const reloadAfterSelfMutation = useCallback(
    async (preferId?: string) => {
      if (
        isGlobalScope &&
        currentUsername &&
        selectedOwnerRef.current &&
        selectedOwnerRef.current !== currentUsername &&
        selectedOwnerRef.current !== KPI_OWNER_ALL
      ) {
        selectedOwnerRef.current = currentUsername;
        setSelectedOwner(currentUsername);
        await loadKpiData(preferId, currentUsername);
        return;
      }
      await loadKpiData(preferId);
    },
    [isGlobalScope, currentUsername, loadKpiData]
  );

  const ownerSelectOptions = useMemo(() => {
    const set = new Set<string>();
    if (currentUsername) set.add(currentUsername);
    for (const o of availableOwners) {
      if (o) set.add(o);
    }
    return Array.from(set).sort((a, b) => {
      if (a === currentUsername) return -1;
      if (b === currentUsername) return 1;
      return a.localeCompare(b);
    });
  }, [availableOwners, currentUsername]);

  const panelOwner = useMemo(() => {
    if (!isGlobalScope) return undefined;
    if (selectedOwner && selectedOwner !== KPI_OWNER_ALL) return selectedOwner;
    return currentUsername || undefined;
  }, [isGlobalScope, selectedOwner, currentUsername]);

  const availablePeriods = useMemo(() => {
    const set = new Set<number>();
    for (const a of assessments) set.add(a.periode);
    return Array.from(set).sort((a, b) => b - a);
  }, [assessments]);

  const availableGudangs = useMemo(() => {
    const set = new Set<number>();
    for (const a of assessments) set.add(a.gudangId ?? 0);
    return Array.from(set).sort((a, b) => a - b);
  }, [assessments]);

  const filteredAssessments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assessments.filter((a) => {
      if (selectedPeriode !== 'all' && a.periode !== selectedPeriode) return false;
      if (selectedGudang !== 'all' && (a.gudangId ?? 0) !== selectedGudang) return false;
      if (!q) return true;
      return (
        a.employeeName.toLowerCase().includes(q) ||
        a.absentNo.toLowerCase().includes(q) ||
        a.department.toLowerCase().includes(q) ||
        a.jabatan.toLowerCase().includes(q)
      );
    });
  }, [assessments, selectedPeriode, selectedGudang, searchQuery]);

  const selectedAssessment = useMemo(() => {
    return (
      filteredAssessments.find((a) => a.id === selectedId) ??
      filteredAssessments[0] ??
      null
    );
  }, [filteredAssessments, selectedId]);

  const selectedInsights = useMemo(() => {
    if (!selectedAssessment) return null;
    const summary = computeAssessmentSummary(
      selectedAssessment.indicators,
      selectedAssessment.entries,
      selectedAssessment.gradeScale
    );
    const activeMonthsList = summary.monthlySummary.filter((m) => m.totalPoints !== null);
    const latestMonth = activeMonthsList[activeMonthsList.length - 1] ?? null;
    const prevMonth =
      activeMonthsList.length >= 2 ? activeMonthsList[activeMonthsList.length - 2] : null;
    const deltaLatest =
      latestMonth && prevMonth && latestMonth.totalPoints !== null && prevMonth.totalPoints !== null
        ? Number((latestMonth.totalPoints - prevMonth.totalPoints).toFixed(1))
        : null;

    let onTargetCount = 0;
    let attentionList: { name: string; avgAch: number | null; avgPts: number | null; weight: number }[] = [];

    for (const ind of selectedAssessment.indicators) {
      const agg = summary.indicatorAggregates[ind.code];
      const avgPts = agg?.avgPoints ?? 0;
      if (avgPts >= ind.weight - 0.01) {
        onTargetCount++;
      } else {
        attentionList.push({
          name: ind.name,
          avgAch: agg?.avgAchPct ?? null,
          avgPts: agg?.avgPoints ?? null,
          weight: ind.weight,
        });
      }
    }

    attentionList = attentionList.sort((a, b) => {
      const aFilled = a.avgPts !== null ? 0 : 1;
      const bFilled = b.avgPts !== null ? 0 : 1;
      if (aFilled !== bFilled) return aFilled - bFilled;
      return (a.avgPts ?? 0) / Math.max(a.weight, 1) - (b.avgPts ?? 0) / Math.max(b.weight, 1);
    });

    return {
      summary,
      latestMonth,
      deltaLatest,
      onTargetCount,
      totalIndicators: selectedAssessment.indicators.length,
      weakest: attentionList[0] ?? null,
      attentionCount: attentionList.length,
    };
  }, [selectedAssessment]);

  const handleQuickLoadSample = async () => {
    setLoadingSample(true);
    try {
      const res = await fetch('/api/kpi/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'load_sample', mode: 'replace' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memuat contoh data');
      const firstId = data.assessments?.[0]?.id as string | undefined;
      await reloadAfterSelfMutation(firstId);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal memuat contoh data');
    } finally {
      setLoadingSample(false);
    }
  };

  const handlePullModules = async (assessmentId: string) => {
    if (!canPullScorecard) return;
    setPullingModules(true);
    try {
      const res = await fetch(`/api/kpi/${assessmentId}/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menarik data dari tab pendukung');
      if (data.assessment) {
        setAssessments((prev) =>
          prev.map((a) => (a.id === data.assessment.id ? data.assessment : a))
        );
      }
      const notesStr = Array.isArray(data.notes) && data.notes.length > 0
        ? data.notes.join(' · ')
        : 'Data tab pendukung berhasil ditarik ke scorecard.';
      setPullToast(notesStr);
      setTimeout(() => setPullToast(null), 5000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Gagal menarik data');
    } finally {
      setPullingModules(false);
    }
  };

  if (status === 'loading' || (status === 'authenticated' && !hasAccess)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="animate-spin text-[var(--neu-accent)]" size={26} />
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-14">
      <PageHeader
        icon={Award}
        title="Penilaian KPI Otomatis"
        subtitle="PT SPINDO Tbk · Form SKF/MR/WHT/X/02"
        className="print:hidden"
      >
        {/* Compact Export & Template Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
            onClick={() => {
              setExportMenuOpen((v) => {
                const next = !v;
                if (!next) setShowTemplatesInMenu(false);
                return next;
              });
              setAddMenuOpen(false);
              setDataMenuOpen(false);
            }}
            className="h-11 sm:h-9 min-w-[44px] sm:min-w-0 justify-center px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-1.5 cursor-pointer"
            title={selectedAssessment ? 'Export laporan & download template Excel' : 'Download template Excel KPI'}
          >
            {exportingPdf ? (
              <Loader2 size={14} className="animate-spin text-[var(--neu-accent)]" />
            ) : (
              <Download size={14} className="text-[var(--neu-accent)]" />
            )}
            <span className="hidden sm:inline">{selectedAssessment ? 'Export' : 'Template'}</span>
            <ChevronDown
              size={13}
              className={cn('transition-transform', exportMenuOpen && 'rotate-180')}
            />
          </button>

          {exportMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => {
                  setExportMenuOpen(false);
                  setShowTemplatesInMenu(false);
                }}
              />
              <div className="absolute right-0 mt-2 w-64 neu-float p-1.5 z-40 space-y-0.5 max-h-[80vh] overflow-y-auto">
                {selectedAssessment && (
                  <>
                    <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                      Laporan Scorecard
                    </div>
                    <a
                      href={`/api/kpi/template-download?type=export&id=${selectedAssessment.id}`}
                      download={`KPI_${selectedAssessment.employeeName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${selectedAssessment.periode}.xlsx`}
                      onClick={() => {
                        setExportMenuOpen(false);
                        setShowTemplatesInMenu(false);
                      }}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors"
                    >
                      <FileSpreadsheet size={14} className="text-[var(--neu-green)] shrink-0" />
                      <div>
                        <div className="text-xs font-extrabold text-[var(--neu-text)]">Export Excel</div>
                        <div className="text-[10px] text-[var(--neu-text-muted)]">Download workbook KPI (.xlsx)</div>
                      </div>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        setShowTemplatesInMenu(false);
                        void handleOpenPdfPreview(selectedAssessment);
                      }}
                      disabled={exportingPdf}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors text-left cursor-pointer disabled:opacity-60"
                    >
                      <FileText size={14} className="text-[var(--neu-accent)] shrink-0" />
                      <div>
                        <div className="text-xs font-extrabold text-[var(--neu-text)]">Export PDF</div>
                        <div className="text-[10px] text-[var(--neu-text-muted)]">Preview form SPINDO</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        setShowTemplatesInMenu(false);
                        void handlePrintPdf(selectedAssessment);
                      }}
                      disabled={exportingPdf}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors text-left cursor-pointer disabled:opacity-60"
                    >
                      <Printer size={14} className="text-[var(--neu-text-muted)] shrink-0" />
                      <div>
                        <div className="text-xs font-extrabold text-[var(--neu-text)]">Cetak</div>
                        <div className="text-[10px] text-[var(--neu-text-muted)]">PDF A4 Landscape</div>
                      </div>
                    </button>
                    <div className="border-t border-[var(--neu-border)] my-1" />
                  </>
                )}

                {filteredAssessments.length > 0 && (
                  <>
                    <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                      Export Semua ({filteredAssessments.length})
                    </div>
                    <a
                      href={(() => {
                        const qs = new URLSearchParams({ type: 'export_all' });
                        if (filteredAssessments.length <= 80) {
                          qs.set('ids', filteredAssessments.map((a) => a.id).join(','));
                        } else if (panelOwner) {
                          qs.set('owner', panelOwner);
                        }
                        return `/api/kpi/template-download?${qs.toString()}`;
                      })()}
                      download={`KPI_Semua_Scorecard_${filteredAssessments.length}.xlsx`}
                      onClick={() => {
                        setExportMenuOpen(false);
                        setShowTemplatesInMenu(false);
                      }}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors"
                    >
                      <FileSpreadsheet size={14} className="text-[var(--neu-green)] shrink-0" />
                      <div>
                        <div className="text-xs font-extrabold text-[var(--neu-text)]">
                          Export Semua Excel
                        </div>
                        <div className="text-[10px] text-[var(--neu-text-muted)]">
                          1 workbook ({filteredAssessments.length} sheet + rekap)
                        </div>
                      </div>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        setShowTemplatesInMenu(false);
                        void handleOpenBulkPdfPreview(filteredAssessments);
                      }}
                      disabled={exportingPdf}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors text-left cursor-pointer disabled:opacity-60"
                    >
                      <FileText size={14} className="text-[var(--neu-accent)] shrink-0" />
                      <div>
                        <div className="text-xs font-extrabold text-[var(--neu-text)]">
                          Export Semua PDF
                        </div>
                        <div className="text-[10px] text-[var(--neu-text-muted)]">
                          1 PDF gabungan ({filteredAssessments.length} halaman)
                        </div>
                      </div>
                    </button>
                    <div className="border-t border-[var(--neu-border)] my-1" />
                  </>
                )}

                {selectedAssessment ? (
                  <button
                    type="button"
                    onClick={() => setShowTemplatesInMenu((v) => !v)}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 text-xs font-bold text-[var(--neu-text)]">
                      <Download size={13} className="text-[var(--neu-accent)] shrink-0" />
                      Template Excel (7)
                    </span>
                    <ChevronDown
                      size={13}
                      className={cn(
                        'text-[var(--neu-text-muted)] transition-transform',
                        showTemplatesInMenu && 'rotate-180'
                      )}
                    />
                  </button>
                ) : (
                  <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                    Template Excel (8)
                  </div>
                )}

                {(!selectedAssessment || showTemplatesInMenu) && (
                  <div className="space-y-0.5 pt-0.5">
                    {[
                      {
                        href: '/api/kpi/template-download?type=spindo_template',
                        download: 'Template_KPI_SPINDO_SKF_MR_WHT_X_02.xlsx',
                        label: 'Form SPINDO',
                        desc: 'SKF/MR/WHT/X/02 (Ach% Jan–Des)',
                      },
                      {
                        href: '/api/kpi/template-download?type=raw_template',
                        download: 'Template_Data_Mentah_KPI.xlsx',
                        label: 'Data Mentah',
                        desc: 'Pembilang & Penyebut tiap bulan',
                      },
                      {
                        href: '/api/kpi/slow-moving/template',
                        download: 'Template_Slow_Moving_SPINDO.xlsx',
                        label: 'Slow Moving (SM)',
                        desc: 'Periode, SLoc, Material, Batch, PASM',
                      },
                      {
                        href: '/api/kpi/setl/template',
                        download: 'Template_SETL_SPINDO.xlsx',
                        label: 'SETL Timeliness',
                        desc: 'Post.Date, Work Centre, Mvt, SETL',
                      },
                      {
                        href: '/api/kpi/downtime-supply/template',
                        download: 'Template_Downtime_Supply_SPINDO.xlsx',
                        label: 'Downtime Supply',
                        desc: 'Tanggal, Order, Kode Mesin, Tunggu Bahan',
                      },
                      {
                        href: '/api/kpi/change-batch/template',
                        download: 'Template_Change_Batch_SPINDO.xlsx',
                        label: 'Change Batch (MB51 309)',
                        desc: 'SAP MB51 MvT 309 Batch & Quantity',
                      },
                      {
                        href: '/api/kpi/pick-stage/template',
                        download: 'Template_Pick_Stage_SPINDO.xlsx',
                        label: 'Pick & Stage (SAP)',
                        desc: 'Actual GI date, SLoc, Label ID, Picking Qty',
                      },
                      {
                        href: '/api/kpi/material-quality/template',
                        download: 'Template_Material_Quality_NCR_SPINDO.xlsx',
                        label: 'Material Quality (NCR)',
                        desc: 'Occ. Date, NCR, Customer, Area, Status Closing',
                      },
                    ].map((tpl) => (
                      <a
                        key={tpl.download}
                        href={tpl.href}
                        download={tpl.download}
                        onClick={() => {
                          setExportMenuOpen(false);
                          setShowTemplatesInMenu(false);
                        }}
                        className="flex items-start gap-2 px-2.5 py-1.5 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors"
                      >
                        <Download size={12} className="text-[var(--neu-text-muted)] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-bold text-[var(--neu-text)] leading-tight">
                            {tpl.label}
                          </div>
                          <div className="text-[10px] text-[var(--neu-text-muted)] truncate">
                            {tpl.desc}
                          </div>
                        </div>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Compact Input KPI Dropdown (full) or Create-only button (pull-scorecard role) */}
        {canManageScorecard ? (
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={addMenuOpen}
              onClick={() => {
                setAddMenuOpen((v) => !v);
                setExportMenuOpen(false);
                setShowTemplatesInMenu(false);
                setDataMenuOpen(false);
              }}
              className="h-11 sm:h-9 min-w-[44px] sm:min-w-0 justify-center px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              <span className="hidden sm:inline">Input KPI</span>
              <ChevronDown
                size={13}
                className={cn('transition-transform', addMenuOpen && 'rotate-180')}
              />
            </button>

            {addMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setAddMenuOpen(false)}
                />
                <div className="absolute right-0 mt-2 w-56 neu-float p-1.5 z-40 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setImportModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors text-left cursor-pointer"
                  >
                    <Upload size={14} className="text-[var(--neu-accent)] shrink-0" />
                    <div>
                      <div className="text-xs font-extrabold text-[var(--neu-text)]">Upload Data KPI</div>
                      <div className="text-[10px] text-[var(--neu-text-muted)]">Import Excel / form SPINDO</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setCreateModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--neu-row-hover)] transition-colors text-left cursor-pointer"
                  >
                    <Plus size={14} className="text-[var(--neu-green)] shrink-0" />
                    <div>
                      <div className="text-xs font-extrabold text-[var(--neu-text)]">Buat Scorecard</div>
                      <div className="text-[10px] text-[var(--neu-text-muted)]">Buat scorecard karyawan baru</div>
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        ) : canPullScorecard ? (
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="h-11 sm:h-9 min-w-[44px] sm:min-w-0 justify-center px-3.5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} />
            <span className="hidden sm:inline">Buat Scorecard</span>
          </button>
        ) : null}
      </PageHeader>

      <div className="max-w-[1700px] mx-auto px-3 sm:px-5 lg:px-6 py-5 sm:py-6 space-y-5">
        {/* Top Tab Navigation (Minimalist Single-Row) */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
          <div className="relative neu-inset-sm p-1 rounded-2xl inline-flex flex-wrap items-center gap-1 max-w-full">
            <button
              type="button"
              onClick={() => {
                setActiveTab('scorecard');
                setDataMenuOpen(false);
              }}
              className={cn(
                'min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all',
                activeTab === 'scorecard'
                  ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                  : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
              )}
            >
              <LayoutGrid size={14} />
              Scorecard
            </button>

            <div
              className="sm:relative"
              onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                  setDataMenuOpen(false);
                }
              }}
            >
              <button
                ref={dataTrigger}
                type="button"
                aria-expanded={dataMenuOpen}
                aria-controls={dataMenuOpen ? 'kpi-data-options' : undefined}
                onClick={() => setDataMenuOpen((prev) => !prev)}
                className={cn(
                  'min-h-11 sm:min-h-0 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors',
                  dataTab || dataMenuOpen
                    ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                    : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                )}
              >
                <Package size={14} aria-hidden="true" />
                Data Pendukung
                {pendingComplaintsCount > 0 && activeTab !== 'complaints' && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]">
                    {pendingComplaintsCount}
                  </span>
                )}
                <ChevronDown
                  size={13}
                  aria-hidden="true"
                  className={cn('motion-safe:transition-transform', dataMenuOpen && 'rotate-180')}
                />
              </button>

              {dataMenuOpen && (
                <div
                  className="fixed inset-0 z-[100] bg-black/20 sm:bg-transparent"
                  onClick={() => setDataMenuOpen(false)}
                />
              )}
              {dataMenuOpen && (
                <div
                  id="kpi-data-options"
                  className="fixed z-[101] inset-x-3 top-1/2 -translate-y-1/2 mx-auto max-w-sm max-h-[85dvh] overflow-y-auto overscroll-contain sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:translate-y-0 sm:mt-2 sm:w-68 sm:max-h-[65dvh] rounded-2xl border border-[var(--neu-border)] bg-[var(--neu-surface)] p-1.5 shadow-[var(--neu-shadow-float)]"
                >
                  {dataTabs.map(({ id, label }) => {
                    const Icon = moduleIcons[id];
                    const selected = activeTab === id;
                    return (
                      <React.Fragment key={id}>
                        {id === 'complaints' && <hr className="mx-3 my-1 border-[var(--neu-divider)]" />}
                        <button
                          type="button"
                          aria-current={selected ? 'page' : undefined}
                          onClick={() => {
                            setActiveTab(id);
                            setDataMenuOpen(false);
                            dataTrigger.current?.focus();
                          }}
                          className={cn(
                            'flex w-full min-h-11 sm:min-h-9 items-center gap-3 rounded-lg px-3 py-2 text-left text-[13px] cursor-pointer transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--neu-accent)]',
                            selected
                              ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] font-bold'
                              : 'text-[var(--neu-text)] font-medium hover:bg-[var(--neu-row-hover)]'
                          )}
                        >
                          <Icon size={16} strokeWidth={1.7} aria-hidden="true" className={selected ? '' : 'text-[var(--neu-text-muted)]'} />
                          <span className="flex-1">{label}</span>
                          {id === 'complaints' && pendingComplaintsCount > 0 && (
                            <span className="rounded-md px-1.5 py-0.5 text-xs font-semibold bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]">
                              {pendingComplaintsCount}
                            </span>
                          )}
                          {selected && <Check size={15} aria-hidden="true" />}
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>

            {(
              [
                { id: 'ranking', label: `Ranking (${filteredAssessments.length})`, icon: Trophy },
                { id: 'templates', label: 'Template', icon: Settings2 },
                { id: 'logs', label: 'Riwayat', icon: History },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setDataMenuOpen(false);
                }}
                className={cn(
                  'min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all',
                  activeTab === tab.id
                    ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                    : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                )}
              >
                <tab.icon size={14} />
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search, Period & User Owner Filter */}
          {(((activeTab === 'scorecard' || activeTab === 'ranking') && assessments.length > 0) ||
            (isGlobalScope && availableOwners.length > 0 && activeTab !== 'templates')) && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isGlobalScope && availableOwners.length > 0 && (
                <select
                  value={
                    activeTab === 'scorecard' || activeTab === 'ranking' || activeTab === 'logs'
                      ? selectedOwner || currentUsername
                      : panelOwner || currentUsername
                  }
                  onChange={(e) => handleSelectOwner(e.target.value)}
                  className="neu-input h-11 sm:h-9 px-3 rounded-xl text-xs font-bold shrink-0"
                  aria-label="Filter user KPI"
                  title="Filter data KPI per user"
                >
                  {ownerSelectOptions.map((owner) => (
                    <option key={owner} value={owner}>
                      {owner === currentUsername ? `User: ${owner} (Saya)` : `User: ${owner}`}
                    </option>
                  ))}
                  {(activeTab === 'scorecard' ||
                    activeTab === 'ranking' ||
                    activeTab === 'logs') && (
                    <option value={KPI_OWNER_ALL}>Semua User</option>
                  )}
                </select>
              )}

              {(activeTab === 'scorecard' || activeTab === 'ranking') && assessments.length > 0 && (
                <>
                  <div className="relative">
                    <Search
                      size={13}
                      aria-hidden="true"
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)]"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label="Cari nama atau nomor absen karyawan"
                      placeholder="Cari nama / absen..."
                      className="neu-input h-11 sm:h-9 pl-8 pr-3 rounded-xl text-xs font-semibold w-44"
                    />
                  </div>

                  <select
                    value={selectedPeriode}
                    onChange={(e) =>
                      setSelectedPeriode(e.target.value === 'all' ? 'all' : Number(e.target.value))
                    }
                    aria-label="Filter periode KPI"
                    className="neu-input h-11 sm:h-9 px-3 rounded-xl text-xs font-bold font-mono shrink-0"
                  >
                    <option value="all">Semua Periode</option>
                    {availablePeriods.map((yr) => (
                      <option key={yr} value={yr}>
                        Tahun {yr}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          )}
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="neu-card p-4 bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/30 text-[var(--neu-red)] text-xs font-bold flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertCircle size={15} /> {errorMsg}
            </span>
            <button
              type="button"
              onClick={() => loadKpiData()}
              className="px-3 py-1.5 rounded-lg neu-btn text-xs cursor-pointer"
            >
              Muat Ulang
            </button>
          </div>
        )}

        {/* Loading state: skeleton matches Scorecard layout to minimize perceived wait */}
        {loading ? (
          <div className="neu-card p-5 sm:p-6 space-y-5 animate-pulse" aria-busy="true">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="h-3 w-48 rounded-full bg-[var(--neu-border)]/70" />
                <div className="h-6 w-72 rounded-xl bg-[var(--neu-border)]/80" />
              </div>
              <div className="flex gap-2">
                <div className="h-9 w-24 rounded-xl bg-[var(--neu-border)]/60" />
                <div className="h-9 w-28 rounded-xl bg-[var(--neu-border)]/60" />
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-14 rounded-2xl bg-[var(--neu-border)]/45" />
              ))}
            </div>
            <div className="space-y-2.5 pt-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-11 w-full rounded-xl bg-[var(--neu-border)]/40" />
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* TAB 1: SCORECARD & FORM KPI */}
            {activeTab === 'scorecard' && (
              <>
                {assessments.length === 0 ? (
                  <div className="neu-card p-8 sm:p-12 text-center space-y-4">
                    <div className="w-16 h-16 mx-auto rounded-2xl neu-icon-inset flex items-center justify-center text-[var(--neu-accent)]">
                      <Award size={30} />
                    </div>
                    <div className="max-w-xl mx-auto space-y-2">
                      <h2 className="text-base font-extrabold text-[var(--neu-text)]">
                        Belum Ada Scorecard KPI
                      </h2>
                      <p className="text-xs text-[var(--neu-text-muted)] leading-relaxed">
                        {canPullScorecard
                          ? canManageScorecard
                            ? 'Tab ini menarik dan menggabungkan nilai otomatis dari tab pendukung (Slow Moving, SETL Timeliness, dll) ke Form KPI SPINDO SKF/MR/WHT/X/02. Buat Scorecard baru terlebih dahulu atau upload file Form KPI yang sudah ada.'
                            : 'Tab ini menarik dan menggabungkan nilai otomatis dari data resmi Pengelola Data KPI (Slow Moving, SETL Timeliness, dll) sesuai gudang Anda. Klik tombol di bawah untuk membuat Scorecard dan menarik datanya.'
                          : 'Belum ada scorecard penilaian KPI untuk cakupan gudang Anda pada periode ini.'}
                      </p>

                      {availabilityLoading ? (
                        <div className="mt-3 p-3 rounded-2xl neu-inset-sm text-left text-[11px] flex items-center gap-2 text-[var(--neu-text-muted)]">
                          <Loader2 size={13} className="animate-spin text-[var(--neu-accent)]" />
                          <span>Memeriksa ketersediaan data tab pendukung...</span>
                        </div>
                      ) : (Object.keys(moduleAvailability.slowMoving).length > 0 ||
                        Object.keys(moduleAvailability.setl).length > 0 ||
                        Object.keys(moduleAvailability.downtimeSupply ?? {}).length > 0 ||
                        Object.keys(moduleAvailability.changeBatch ?? {}).length > 0 ||
                        Object.keys(moduleAvailability.pickStage ?? {}).length > 0 ||
                        Object.keys(moduleAvailability.materialQuality ?? {}).length > 0) && (
                        <div className="mt-3 p-3 rounded-2xl neu-inset-sm text-left text-[11px] space-y-1">
                          <div className="font-extrabold text-[var(--neu-green)] flex items-center gap-1.5">
                            <CheckCircle2 size={13} /> Data Terupload di Tab Pendukung Siap Ditarik:
                          </div>
                          <div className="flex flex-wrap gap-2 pt-1">
                            {Object.entries(moduleAvailability.changeBatch ?? {}).map(([yr, info]) => (
                              <button
                                key={`cb-${yr}`}
                                type="button"
                                onClick={() => setActiveTab('change_batch')}
                                className="px-2.5 py-1 rounded-lg bg-[var(--neu-surface)] text-[var(--neu-text)] font-mono text-[10.5px] font-bold shadow-[var(--neu-shadow-xs)] cursor-pointer"
                              >
                                Change Batch {yr}: {info.monthsCount} bln ({info.changeBatchRows} err/{info.totalRows})
                              </button>
                            ))}
                            {Object.entries(moduleAvailability.slowMoving).map(([yr, info]) => (
                              <button
                                key={`sm-${yr}`}
                                type="button"
                                onClick={() => setActiveTab('slow_moving')}
                                className="px-2.5 py-1 rounded-lg bg-[var(--neu-surface)] text-[var(--neu-text)] font-mono text-[10.5px] font-bold shadow-[var(--neu-shadow-xs)] cursor-pointer"
                              >
                                Slow Moving {yr}: {info.monthsCount} bln ({info.totalRows.toLocaleString('id-ID')} batch)
                              </button>
                            ))}
                            {Object.entries(moduleAvailability.setl).map(([yr, info]) => (
                              <button
                                key={`setl-${yr}`}
                                type="button"
                                onClick={() => setActiveTab('setl')}
                                className="px-2.5 py-1 rounded-lg bg-[var(--neu-surface)] text-[var(--neu-text)] font-mono text-[10.5px] font-bold shadow-[var(--neu-shadow-xs)] cursor-pointer"
                              >
                                SETL {yr}: {info.monthsCount} bln ({info.validRows}/{info.totalRows} valid)
                              </button>
                            ))}
                            {Object.entries(moduleAvailability.downtimeSupply ?? {}).map(([yr, info]) => (
                              <button
                                key={`ds-${yr}`}
                                type="button"
                                onClick={() => setActiveTab('downtime_supply')}
                                className="px-2.5 py-1 rounded-lg bg-[var(--neu-surface)] text-[var(--neu-text)] font-mono text-[10.5px] font-bold shadow-[var(--neu-shadow-xs)] cursor-pointer"
                              >
                                Downtime Supply {yr}: {info.monthsCount} bln ({info.onTimeRows}/{info.totalRows} on-time)
                              </button>
                            ))}
                            {Object.entries(moduleAvailability.pickStage ?? {}).map(([yr, info]) => (
                              <button
                                key={`ps-${yr}`}
                                type="button"
                                onClick={() => setActiveTab('pick_stage')}
                                className="px-2.5 py-1 rounded-lg bg-[var(--neu-surface)] text-[var(--neu-text)] font-mono text-[10.5px] font-bold shadow-[var(--neu-shadow-xs)] cursor-pointer"
                              >
                                Pick &amp; Stage {yr}: {info.monthsCount} bln ({info.accurateRows}/{info.totalRows} ok)
                              </button>
                            ))}
                            {Object.entries(moduleAvailability.materialQuality ?? {}).map(([yr, info]) => (
                              <button
                                key={`mq-${yr}`}
                                type="button"
                                onClick={() => setActiveTab('material_quality')}
                                className="px-2.5 py-1 rounded-lg bg-[var(--neu-surface)] text-[var(--neu-text)] font-mono text-[10.5px] font-bold shadow-[var(--neu-shadow-xs)] cursor-pointer"
                              >
                                Material Quality {yr}: {info.monthsCount} bln ({info.closedRows}/{info.totalRows} closed)
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    {canPullScorecard && (
                      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                        <button
                          type="button"
                          onClick={() => setCreateModalOpen(true)}
                          className="h-10 px-5 rounded-xl text-xs font-bold neu-btn-primary flex items-center gap-2 cursor-pointer"
                        >
                          <Plus size={14} /> Buat Scorecard &amp; Tarik Data Tab
                        </button>
                        {canManageScorecard && (
                          <>
                            <button
                              type="button"
                              onClick={() => setImportModalOpen(true)}
                              className="h-10 px-4 rounded-xl text-xs font-bold neu-btn flex items-center gap-2 cursor-pointer"
                            >
                              <Upload size={14} /> Upload Form Excel KPI
                            </button>
                            <button
                              type="button"
                              onClick={handleQuickLoadSample}
                              disabled={loadingSample}
                              className="h-10 px-4 rounded-xl text-xs font-bold neu-btn text-[var(--neu-accent)] flex items-center gap-2 cursor-pointer"
                            >
                              {loadingSample ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <Sparkles size={14} />
                              )}
                              Muat Contoh Data (MULYONO 2026)
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : !selectedAssessment ? (
                  <div className="neu-card p-8 text-center space-y-2.5 text-xs text-[var(--neu-text-muted)]">
                    <div>Tidak ada karyawan yang cocok dengan filter aktif.</div>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedPeriode('all');
                        setSelectedGudang('all');
                      }}
                      className="h-8 px-3 rounded-xl font-bold neu-btn text-[var(--neu-accent)] cursor-pointer"
                    >
                      Reset Filter
                    </button>
                  </div>
                ) : (
                  <div className="space-y-5">
                    {pullToast && (
                      <div className="p-3 rounded-2xl bg-[var(--neu-green-soft)] border border-emerald-500/30 text-[var(--neu-green)] text-xs font-bold flex items-center gap-2 print:hidden">
                        <CheckCircle2 size={15} /> {pullToast}
                      </div>
                    )}

                    {/* Minimalist Top Bar: Employee Switcher + Sync Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 print:hidden">
                      <div className="flex flex-wrap items-center gap-2">
                            {availableGudangs.length > 1 && (
                              <select
                                value={selectedGudang}
                                onChange={(e) => {
                                  setSelectedGudang(
                                    e.target.value === 'all' ? 'all' : Number(e.target.value)
                                  );
                                  setEmployeeMenuOpen(false);
                                }}
                                className="neu-input h-11 sm:h-8 px-2.5 rounded-xl text-xs font-bold"
                                aria-label="Filter gudang"
                              >
                                <option value="all">Semua Gudang</option>
                                {availableGudangs.map((gid) => (
                                  <option key={gid} value={gid}>
                                    {gid === 0 ? 'Dept / Global' : `Gudang ${gid}`}
                                  </option>
                                ))}
                              </select>
                            )}

                            {/* Minimalist Employee Dropdown Filter */}
                            <div className="relative">
                              <button
                                type="button"
                                disabled={filteredAssessments.length <= 1}
                                aria-haspopup={filteredAssessments.length > 1 ? 'menu' : undefined}
                                aria-expanded={
                                  filteredAssessments.length > 1 ? employeeMenuOpen : undefined
                                }
                                onClick={() => {
                                  setEmployeeMenuOpen((v) => !v);
                                  setDataMenuOpen(false);
                                  setExportMenuOpen(false);
                                  setAddMenuOpen(false);
                                }}
                                className={cn(
                                  'h-11 sm:h-8 px-3 rounded-xl text-xs font-bold neu-btn flex items-center gap-2 transition-all',
                                  filteredAssessments.length > 1
                                    ? 'cursor-pointer'
                                    : 'cursor-default'
                                )}
                              >
                                <span className="text-[var(--neu-text)] truncate max-w-[180px]">
                                  {selectedAssessment.employeeName}
                                </span>
                                {isGlobalScope &&
                                  selectedOwner === KPI_OWNER_ALL &&
                                  selectedAssessment.createdBy && (
                                    <span className="px-1.5 py-0.5 rounded bg-[var(--neu-inset-bg)] text-[10px] font-mono text-[var(--neu-text-muted)] shrink-0">
                                      {selectedAssessment.createdBy}
                                    </span>
                                  )}
                                <span
                                  className={cn(
                                    'px-1.5 py-0.2 rounded text-[10px] font-extrabold font-mono',
                                    gradeBadgeClass(
                                      selectedAssessment.activeMonths > 0
                                        ? selectedAssessment.finalGrade
                                        : null
                                    )
                                  )}
                                >
                                  {selectedAssessment.activeMonths > 0
                                    ? `${selectedAssessment.finalGrade} ${selectedAssessment.avgScore}`
                                    : '—'}
                                </span>
                                {filteredAssessments.length > 1 && (
                                  <>
                                    <span className="text-[10px] font-mono text-[var(--neu-text-muted)]">
                                      ({filteredAssessments.length})
                                    </span>
                                    <ChevronDown
                                      size={13}
                                      className={cn(
                                        'text-[var(--neu-text-muted)] transition-transform',
                                        employeeMenuOpen && 'rotate-180'
                                      )}
                                    />
                                  </>
                                )}
                              </button>

                              {employeeMenuOpen && filteredAssessments.length > 1 && (
                                <>
                                  <div
                                    className="fixed inset-0 z-30"
                                    onClick={() => setEmployeeMenuOpen(false)}
                                  />
                                  <div className="absolute left-0 mt-1.5 w-72 max-h-72 overflow-y-auto neu-float p-1.5 z-40 space-y-0.5">
                                    {filteredAssessments.map((a) => {
                                      const active = selectedAssessment.id === a.id;
                                      return (
                                        <button
                                          key={a.id}
                                          type="button"
                                          onClick={() => {
                                            setSelectedId(a.id);
                                            setEmployeeMenuOpen(false);
                                          }}
                                          className={cn(
                                            'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer',
                                            active
                                              ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]'
                                              : 'hover:bg-[var(--neu-row-hover)] text-[var(--neu-text)]'
                                          )}
                                        >
                                          <div className="min-w-0">
                                            <div className="text-xs font-extrabold truncate">
                                              {a.employeeName}
                                            </div>
                                            <div className="text-[10px] text-[var(--neu-text-muted)] truncate">
                                              {a.jabatan} ·{' '}
                                              {a.gudangId ? `Gudang ${a.gudangId}` : 'Dept'} ·{' '}
                                              {a.periode}
                                              {isGlobalScope &&
                                              selectedOwner === KPI_OWNER_ALL &&
                                              a.createdBy
                                                ? ` · ${a.createdBy}`
                                                : ''}
                                            </div>
                                          </div>
                                          <span
                                            className={cn(
                                              'px-1.5 py-0.5 rounded text-[10px] font-extrabold font-mono shrink-0',
                                              gradeBadgeClass(
                                                a.activeMonths > 0 ? a.finalGrade : null
                                              )
                                            )}
                                          >
                                            {a.activeMonths > 0
                                              ? `${a.finalGrade} ${a.avgScore}`
                                              : '—'}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          {canPullScorecard && (
                            <div className="flex items-center gap-2 ml-auto">
                              <button
                                type="button"
                                disabled={pullingModules}
                                onClick={() => handlePullModules(selectedAssessment.id)}
                                title="Tarik data terbaru dari tab pendukung ke scorecard"
                                className="h-11 sm:h-8 px-3 rounded-xl text-xs font-bold neu-btn text-[var(--neu-accent)] flex items-center gap-1.5 cursor-pointer"
                              >
                                {pullingModules ? (
                                  <Loader2 size={13} className="animate-spin" />
                                ) : (
                                  <RefreshCw size={13} />
                                )}
                                <span>Sinkronkan</span>
                              </button>
                            </div>
                          )}
                        </div>

                    {/* Unified Executive Overview Card (4 Metrics + Charts) */}
                    {selectedInsights && (
                      <div className="neu-card overflow-hidden print:hidden">
                        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-[var(--neu-divider)]">
                          {/* Metric 1: Skor YTD */}
                          <div className="px-4 py-3.5 space-y-1">
                            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                              Skor YTD
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-2xl font-extrabold font-mono text-[var(--neu-text)] leading-none">
                                {selectedInsights.summary.avgScore}
                              </span>
                              <span
                                className={cn(
                                  'px-2 py-0.5 rounded-md text-xs font-extrabold',
                                  gradeBadgeClass(
                                    selectedInsights.summary.activeMonths > 0
                                      ? selectedInsights.summary.finalGrade
                                      : null
                                  )
                                )}
                              >
                                {selectedInsights.summary.activeMonths > 0
                                  ? selectedInsights.summary.finalGrade
                                  : '—'}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--neu-text-muted)] font-mono">
                              {selectedInsights.summary.activeMonths}/12 bln
                              {Math.abs(
                                selectedInsights.summary.rawAvgScore -
                                  selectedInsights.summary.avgScore
                              ) > 0.01 && ` · ${selectedInsights.summary.rawAvgScore}`}
                            </div>
                          </div>

                          {/* Metric 2: Bulan Terakhir */}
                          <div className="px-4 py-3.5 space-y-1">
                            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                              Terakhir · {selectedInsights.latestMonth?.shortLabel ?? '—'}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-2xl font-extrabold font-mono text-[var(--neu-text)] leading-none">
                                {selectedInsights.latestMonth?.totalPoints !== null &&
                                selectedInsights.latestMonth?.totalPoints !== undefined
                                  ? fmtPtsId(selectedInsights.latestMonth.totalPoints, 0)
                                  : '—'}
                              </span>
                              {selectedInsights.latestMonth?.grade && (
                                <span
                                  className={cn(
                                    'px-2 py-0.5 rounded-md text-xs font-extrabold',
                                    gradeBadgeClass(selectedInsights.latestMonth.grade)
                                  )}
                                >
                                  {selectedInsights.latestMonth.grade}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] flex items-center gap-1">
                              {selectedInsights.deltaLatest !== null ? (
                                <span
                                  className={cn(
                                    'font-bold flex items-center gap-0.5',
                                    selectedInsights.deltaLatest >= 0
                                      ? 'text-[var(--neu-green)]'
                                      : 'text-[var(--neu-red)]'
                                  )}
                                >
                                  {selectedInsights.deltaLatest >= 0 ? (
                                    <TrendingUp size={11} />
                                  ) : (
                                    <TrendingDown size={11} />
                                  )}
                                  {selectedInsights.deltaLatest >= 0 ? '+' : ''}
                                  {selectedInsights.deltaLatest} vs bln lalu
                                </span>
                              ) : (
                                <span className="text-[var(--neu-text-muted)]">—</span>
                              )}
                            </div>
                          </div>

                          {/* Metric 3: On-Target */}
                          <div className="px-4 py-3.5 space-y-1">
                            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                              On-Target
                            </div>
                            <div className="text-2xl font-extrabold font-mono text-[var(--neu-green)] leading-none">
                              {selectedInsights.onTargetCount}
                              <span className="text-sm font-bold text-[var(--neu-text-muted)]">
                                {' '}
                                / {selectedInsights.totalIndicators}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--neu-text-muted)]">
                              ≥ Very Good (100%)
                            </div>
                          </div>

                          {/* Metric 4: Perlu Perhatian */}
                          <div className="px-4 py-3.5 space-y-1 min-w-0">
                            <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                              Perlu Perhatian ({selectedInsights.attentionCount})
                            </div>
                            {selectedInsights.weakest ? (
                              <>
                                <div
                                  className="text-sm font-extrabold text-[var(--neu-text)] truncate"
                                  title={selectedInsights.weakest.name}
                                >
                                  {selectedInsights.weakest.name}
                                </div>
                                <div className="text-[11px] font-mono font-bold text-[var(--neu-red)]">
                                  {selectedInsights.weakest.avgPts !== null
                                    ? `${fmtPtsId(selectedInsights.weakest.avgPts, 1)} / ${selectedInsights.weakest.weight} pt (${fmtPctId(selectedInsights.weakest.avgAch)})`
                                    : `Belum diisi · bobot ${selectedInsights.weakest.weight} pt`}
                                </div>
                              </>
                            ) : (
                              <div className="text-xs font-bold text-[var(--neu-green)] pt-1">
                                Semua on-target
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Embedded Charts */}
                        <div className="border-t border-[var(--neu-divider)]">
                          <KpiCharts assessment={selectedAssessment} embedded />
                        </div>
                      </div>
                    )}

                    {/* Official Matrix Table */}
                    <KpiMatrixTable
                      assessment={selectedAssessment}
                      canManage={canEditMatrix}
                      isAdmin={isAdmin}
                      onUpdated={(updated) => {
                        setAssessments((prev) =>
                          prev.map((a) => (a.id === updated.id ? updated : a))
                        );
                      }}
                      onDeleted={(id) => {
                        setAssessments((prev) => prev.filter((a) => a.id !== id));
                        setSelectedId('');
                      }}
                    />
                  </div>
                )}
              </>
            )}

            {complaintToast && (
              <div className="p-3 rounded-xl bg-[var(--neu-green-soft)] border border-[var(--neu-green)]/25 text-[var(--neu-green)] text-xs font-semibold flex items-center gap-2 print:hidden">
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>{complaintToast}</span>
              </div>
            )}

            {isValidComplaintModule(activeTab) && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h2 className="flex items-center gap-2 text-base sm:text-lg font-bold tracking-tight text-[var(--neu-text)]">
                  <DataIcon size={19} className="text-[var(--neu-accent)]" aria-hidden="true" />
                  {dataTab?.label}
                  {activeTab === 'transaction_accuracy' && ' (MB51)'}
                </h2>
                <div className="flex flex-wrap items-center gap-3 print:hidden">
                  <button
                    type="button"
                    onClick={() => setActiveTab('complaints')}
                    title={canEditTabs ? 'Tinjau Pengajuan' : 'Riwayat Pengajuan'}
                    className="flex items-center justify-center gap-1.5 min-h-11 min-w-11 sm:min-h-8 text-xs font-semibold text-[var(--neu-text-secondary)] hover:text-[var(--neu-accent)] hover:underline underline-offset-4 cursor-pointer"
                  >
                    <MessageSquareWarning size={16} aria-hidden="true" />
                    <span className="max-sm:sr-only">{canEditTabs ? 'Tinjau Pengajuan' : 'Riwayat Pengajuan'}</span>
                    {pendingComplaintsCount > 0 ? ` (${pendingComplaintsCount})` : ''}
                  </button>
                  {!canEditTabs && (
                    <button
                      type="button"
                      onClick={() => openComplaintModal(activeTab)}
                      className="h-10 sm:h-8 px-3 rounded-lg text-xs font-bold neu-btn-primary cursor-pointer"
                    >
                      Ajukan Perubahan
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* TAB: CHANGE BATCH ACCURACY RATE */}
            {activeTab === 'change_batch' && (
              <KpiChangeBatchPanel
                assessments={assessments}
                canManage={canEditTabs}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 2: SLOW MOVING (PEMANFAATAN SM) */}
            {activeTab === 'slow_moving' && (
              <KpiSlowMovingPanel
                key="slow_moving"
                assessments={assessments}
                canManage={canEditTabs}
                canEditPlan={canEditTabs || canPullScorecard}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                defaultUnfifoOnly={false}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 2B: UNFIFO RATE (SAME SM UPLOAD, FILTERED TO UNFIFO) */}
            {activeTab === 'unfifo_rate' && (
              <KpiSlowMovingPanel
                key="unfifo_rate"
                assessments={assessments}
                canManage={canEditTabs}
                canEditPlan={canEditTabs || canPullScorecard}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                defaultUnfifoOnly={true}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 3: SETL TRANSACTION TIMELINESS */}
            {activeTab === 'setl' && (
              <KpiSetlPanel
                assessments={assessments}
                canManage={canEditTabs}
                isAdmin={isAdmin}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 4: DOWNTIME SUPPLY (WIP SUPPLY RATE) */}
            {activeTab === 'downtime_supply' && (
              <KpiDowntimeSupplyPanel
                assessments={assessments}
                canManage={canEditTabs}
                canManageMachines={canManageTemplates}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 5: PICK & STAGE ACCURACY RATE */}
            {activeTab === 'pick_stage' && (
              <KpiPickStagePanel
                assessments={assessments}
                canManage={canEditTabs}
                canManageSettings={canManageTemplates}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 6: MATERIAL QUALITY (NCR CLOSING RATE) */}
            {activeTab === 'material_quality' && (
              <KpiMaterialQualityPanel
                assessments={assessments}
                canManage={canEditTabs}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 7: TRANSACTION ACCURACY (MB51 UNLOADING POINT) */}
            {activeTab === 'transaction_accuracy' && (
              <KpiTransactionAccuracyPanel
                assessments={assessments}
                canManage={canEditTabs}
                allowedGudangs={allowedGudangs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                onOwnerResetToSelf={handleResetOwnerToSelf}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB 8: ON TIME DELIVERY */}
            {activeTab === 'on_time_delivery' && (
              <KpiOnTimeDeliveryPanel
                assessments={assessments}
                canManage={canEditTabs}
                ownerFilter={panelOwner}
                currentUsername={currentUsername}
                onAssessmentSynced={(syncedId) => void loadKpiData(syncedId)}
              />
            )}

            {/* TAB: PENGAJUAN PERUBAHAN DATA PENDUKUNG (COMPLAIN / APPROVAL) */}
            {activeTab === 'complaints' && (
              <KpiComplaintsPanel
                canReview={canEditTabs}
                isAdmin={isAdmin}
                currentUsername={currentUsername}
                refreshToken={complaintsRefreshToken}
                onOpenNewComplaint={(moduleId) => openComplaintModal(moduleId)}
                onCountsChanged={(c) => setPendingComplaintsCount(c.pending)}
              />
            )}

            {/* TAB 3: EMPLOYEE RANKING / COMPARISON */}
            {activeTab === 'ranking' && (
              <div className="neu-card p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                      Perbandingan & Ranking KPI Karyawan
                    </h3>
                    <p className="text-[11px] text-[var(--neu-text-muted)]">
                      Klik baris karyawan untuk membuka scorecard detailnya
                    </p>
                  </div>
                </div>

                {filteredAssessments.length === 0 ? (
                  <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                    Belum ada data KPI untuk dibandingkan.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
                    <table className="w-full text-xs">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                        <tr>
                          <th className="px-3 py-2.5 text-center w-12">#</th>
                          <th className="px-3 py-2.5 text-left">Nama</th>
                          <th className="px-3 py-2.5 text-left">No. Absen</th>
                          <th className="px-3 py-2.5 text-left">Jabatan</th>
                          <th className="px-3 py-2.5 text-left">Department</th>
                          <th className="px-3 py-2.5 text-center">Periode</th>
                          <th className="px-3 py-2.5 text-center">Bulan Terisi</th>
                          <th className="px-3 py-2.5 text-right">Rata2 Skor</th>
                          <th className="px-3 py-2.5 text-center">Grade</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {filteredAssessments.map((a, idx) => (
                          <tr
                            key={a.id}
                            onClick={() => {
                              setSelectedId(a.id);
                              setActiveTab('scorecard');
                            }}
                            className="hover:bg-[var(--neu-row-hover)] cursor-pointer transition-colors"
                          >
                            <td className="px-3 py-2.5 text-center font-mono font-bold text-[var(--neu-text-muted)]">
                              {idx + 1}
                            </td>
                            <td className="px-3 py-2.5 font-extrabold text-[var(--neu-text)]">
                              <span>{a.employeeName}</span>
                              {isGlobalScope && selectedOwner === KPI_OWNER_ALL && a.createdBy && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--neu-inset-bg)] text-[10px] font-mono font-semibold text-[var(--neu-text-muted)]">
                                  {a.createdBy}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[var(--neu-text-secondary)]">
                              {a.absentNo || '—'}
                            </td>
                            <td className="px-3 py-2.5 text-[var(--neu-text-secondary)]">{a.jabatan}</td>
                            <td className="px-3 py-2.5 text-[var(--neu-text-secondary)]">{a.department}</td>
                            <td className="px-3 py-2.5 text-center font-mono font-bold">{a.periode}</td>
                            <td className="px-3 py-2.5 text-center font-mono">{a.activeMonths} / 12</td>
                            <td className="px-3 py-2.5 text-right font-mono font-extrabold text-sm">
                              {a.avgScore}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <span
                                className={cn(
                                  'inline-block px-2.5 py-0.5 rounded-lg text-xs font-extrabold',
                                  gradeBadgeClass(a.finalGrade)
                                )}
                              >
                                {a.finalGrade}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: TEMPLATE & SCORING RULES */}
            {activeTab === 'templates' && (
              <KpiTemplateManager
                templates={templates}
                assessments={assessments}
                canManage={canManageTemplates}
                onRefresh={() => void loadKpiData(selectedId)}
              />
            )}

            {/* TAB 4: UPLOAD LOGS */}
            {activeTab === 'logs' && (
              <div className="neu-card p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--neu-text)]">
                    Riwayat Upload Data KPI
                  </h3>
                  <p className="text-[11px] text-[var(--neu-text-muted)]">
                    Catatan 20 aktivitas import Excel KPI terakhir
                  </p>
                </div>

                {uploadLogs.length === 0 ? (
                  <p className="text-xs text-[var(--neu-text-muted)] py-8 text-center">
                    Belum ada riwayat upload.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-[var(--neu-border-subtle)]">
                    <table className="w-full text-xs">
                      <thead className="bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)]">
                        <tr>
                          <th className="px-3 py-2.5 text-left">Waktu</th>
                          <th className="px-3 py-2.5 text-left">Nama File</th>
                          <th className="px-3 py-2.5 text-center">Format</th>
                          <th className="px-3 py-2.5 text-center">Karyawan</th>
                          <th className="px-3 py-2.5 text-center">Entri</th>
                          <th className="px-3 py-2.5 text-left">Oleh</th>
                          <th className="px-3 py-2.5 text-left">Ringkasan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {uploadLogs.map((log) => (
                          <tr key={log.id} className="hover:bg-[var(--neu-row-hover)]">
                            <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--neu-text-muted)] whitespace-nowrap">
                              {new Date(log.createdAt).toLocaleString('id-ID')}
                            </td>
                            <td className="px-3 py-2.5 font-bold text-[var(--neu-text)]">
                              {log.fileName}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <span className="neu-chip">
                                {log.uploadFormat === 'spindo_form'
                                  ? 'Form SPINDO'
                                  : log.uploadFormat === 'raw_slow_moving'
                                    ? 'Slow Moving'
                                    : log.uploadFormat === 'raw_setl'
                                      ? 'SETL Timeliness'
                                      : log.uploadFormat === 'raw_downtime_supply'
                                        ? 'Downtime Supply'
                                        : log.uploadFormat === 'raw_change_batch'
                                          ? 'Change Batch'
                                          : log.uploadFormat === 'raw_pick_stage'
                                            ? 'Pick & Stage'
                                            : log.uploadFormat === 'raw_material_quality'
                                              ? 'Material Quality (NCR)'
                                              : log.uploadFormat === 'raw_transaction_accuracy'
                                                ? 'Transaction Accuracy'
                                                : log.uploadFormat === 'raw_on_time_delivery'
                                                  ? 'On Time Delivery'
                                                  : 'Data Mentah'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-center font-mono font-bold">
                              {log.recordsAffected}
                            </td>
                            <td className="px-3 py-2.5 text-center font-mono">
                              {log.entriesAffected}
                            </td>
                            <td className="px-3 py-2.5 font-semibold">{log.uploadedBy}</td>
                            <td className="px-3 py-2.5 text-[11px] text-[var(--neu-text-secondary)]">
                              {log.summaryNote || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Modals */}
      {Boolean(pdfPreview) && (
        <KpiPdfPreviewModal
          open={Boolean(pdfPreview)}
          previewUrl={pdfPreview?.url ?? null}
          fileName={pdfPreview?.fileName ?? 'KPI.pdf'}
          employeeName={pdfPreview?.employeeName ?? ''}
          periode={pdfPreview?.periode ?? ''}
          onClose={closePdfPreview}
          onPrint={() => {
            if (pdfPreview?.bulkAssessments) {
              void handlePrintBulkPdf(pdfPreview.bulkAssessments);
            } else if (pdfPreview?.assessment) {
              void handlePrintPdf(pdfPreview.assessment);
            }
          }}
        />
      )}

      {canPullScorecard && createModalOpen && (
        <KpiCreateScorecardModal
          open={createModalOpen}
          onClose={() => setCreateModalOpen(false)}
          templates={templates}
          allowedGudangs={allowedGudangs}
          existingAssessments={assessments}
          onCreated={(newId) => void reloadAfterSelfMutation(newId)}
        />
      )}
      {canManageScorecard && importModalOpen && (
        <KpiImportModal
          open={importModalOpen}
          onClose={() => setImportModalOpen(false)}
          templates={templates}
          allowedGudangs={allowedGudangs}
          onImported={(firstId) => void reloadAfterSelfMutation(firstId)}
        />
      )}
      {complaintModalOpen && (
        <KpiComplaintModal
          initialModule={complaintModalModule}
          allowedGudangs={allowedGudangs}
          targetOwner={panelOwner || null}
          onClose={() => setComplaintModalOpen(false)}
          onCreated={(createdCount) => {
            setComplaintModalOpen(false);
            setPendingComplaintsCount((n) => n + createdCount);
            setComplaintsRefreshToken((t) => t + 1);
            setComplaintToast(
              `${createdCount} pengajuan perubahan berhasil dikirim dan menunggu persetujuan supervisor.`
            );
            setTimeout(() => setComplaintToast(null), 5000);
          }}
        />
      )}
    </div>
  );
}

export default function KpiPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <Loader2 className="animate-spin text-[var(--neu-accent)]" size={26} />
        </div>
      }
    >
      <KpiPageContent />
    </Suspense>
  );
}
