import { GUDANG_LIST } from '@/lib/gudang';
import type {
  KpiComputedEntry,
  KpiGradeThreshold,
  KpiIndicatorRule,
  KpiMonthlySummaryItem,
  KpiSignOffConfig,
  KpiTierName,
} from '@/lib/kpi';

export interface KpiTemplateDTO {
  id: string;
  code: string;
  name: string;
  formNo: string;
  revision: string;
  division: string;
  department: string;
  jabatan: string;
  description: string | null;
  isDefault: boolean;
  gradeScale: KpiGradeThreshold[];
  indicators: KpiIndicatorRule[];
  signOff: KpiSignOffConfig;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KpiAssessmentDTO {
  id: string;
  templateId: string | null;
  periode: number;
  employeeName: string;
  absentNo: string;
  jabatan: string;
  division: string;
  department: string;
  gudangId: number | null;
  formNo: string;
  revision: string;
  sourceType: string;
  sourceFileName: string | null;
  indicators: KpiIndicatorRule[];
  gradeScale: KpiGradeThreshold[];
  signOff: KpiSignOffConfig;
  avgScore: number;
  finalGrade: string;
  activeMonths: number;
  monthlySummary: KpiMonthlySummaryItem[];
  entries: KpiComputedEntry[];
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KpiUploadLogDTO {
  id: string;
  fileName: string;
  uploadFormat: string;
  periode: number | null;
  recordsAffected: number;
  entriesAffected: number;
  uploadedBy: string;
  summaryNote: string | null;
  createdAt: string;
}

export interface KpiEmployeeDTO {
  id: string;
  name: string;
  absentNo: string;
  jabatan: string;
  division: string;
  department: string;
  area: string;
  gudangId: number | null;
  gudangIds: number[];
  defaultTemplateId: string | null;
  isActive: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export function fmtPctId(val: number | null | undefined, maxDecimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val.toLocaleString('id-ID', { maximumFractionDigits: maxDecimals })}%`;
}

export function fmtPtsId(val: number | null | undefined, decimals = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const isInt = Math.abs(val - Math.round(val)) < 1e-6;
  return val.toLocaleString('id-ID', {
    minimumFractionDigits: isInt ? 0 : decimals,
    maximumFractionDigits: decimals,
  });
}

const GRADE_STYLE_MAP: Record<string, { fill: string; border: string }> = {
  A: { fill: 'bg-[#E2EFDA] text-neutral-950', border: 'border border-[#b5cca8]' },
  'B+': { fill: 'bg-[#8EA9DB] text-neutral-950', border: 'border border-[#6a86bd]' },
  B: { fill: 'bg-[#FFE699] text-neutral-950', border: 'border border-[#d6b860]' },
  'C+': { fill: 'bg-[#F4B084] text-neutral-950', border: 'border border-[#cb8558]' },
  C: { fill: 'bg-[#FFFF00] text-neutral-950', border: 'border border-[#c7c700]' },
  D: { fill: 'bg-[#C65911] text-neutral-950', border: 'border border-[#964008]' },
  E: { fill: 'bg-[#FCE4D6] text-neutral-950', border: 'border border-[#d9b8a5]' },
};

export function gradeFillClass(grade: string | null | undefined): string {
  const entry = grade ? GRADE_STYLE_MAP[grade] : undefined;
  return entry ? entry.fill : 'bg-[var(--neu-inset-bg)] text-[var(--neu-text-muted)]';
}

export function gradeBadgeClass(grade: string | null | undefined): string {
  const entry = grade ? GRADE_STYLE_MAP[grade] : undefined;
  return entry
    ? `${entry.fill} ${entry.border}`
    : 'bg-[var(--neu-inset-bg)] text-[var(--neu-text-muted)]';
}

export function tierCellClass(tier: KpiTierName | null | undefined): string {
  switch (tier) {
    case 'Excellent':
      return 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300';
    case 'Very good':
      return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300';
    case 'Optimal':
      return 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-300';
    case 'Improved':
      return 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
    case 'Poor':
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300';
    default:
      return 'text-[var(--neu-text-muted)]';
  }
}

export function tierBadgeClass(tier: KpiTierName | null | undefined): string {
  switch (tier) {
    case 'Excellent':
      return 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30';
    case 'Very good':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30';
    case 'Optimal':
      return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30';
    case 'Improved':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
    case 'Poor':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30';
    default:
      return 'bg-[var(--neu-inset-bg)] text-[var(--neu-text-muted)]';
  }
}

export async function parseApiJson<T = { error?: string }>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    if (res.redirected || res.url.includes('/login')) {
      throw new Error('Sesi login berakhir. Silakan muat ulang halaman (F5) lalu login kembali.');
    }
    if (res.status === 413) {
      throw new Error(
        'Ukuran file melebihi batas upload server (4 MB). Coba pecah file per minggu atau gunakan mode ringkas.'
      );
    }
    if (res.status === 504) {
      throw new Error(
        'Waktu proses server habis saat membaca file. Coba ulangi atau pecah file menjadi beberapa bagian.'
      );
    }
    throw new Error(
      process.env.NODE_ENV === 'production'
        ? 'Terjadi gangguan pada server. Silakan muat ulang halaman (F5) dan coba lagi.'
        : `Respon server bukan JSON (HTTP ${res.status}). Coba muat ulang halaman (Ctrl+F5) atau restart server dev.`
    );
  }
}

export const KPI_OWNER_ALL = '__all__';

export function filterAssessmentsByOwner(
  assessments: KpiAssessmentDTO[],
  ownerFilter?: string
): KpiAssessmentDTO[] {
  if (!ownerFilter || ownerFilter === KPI_OWNER_ALL) return assessments;
  return assessments.filter((a) => a.createdBy === ownerFilter);
}

export function getScopedGudangSelectorOptions(allowedGudangs?: number[] | null) {
  if (!Array.isArray(allowedGudangs)) {
    return {
      allowAll: true,
      allLabel: 'Semua Gudang (Total Dept)',
      lockedSingleGudang: null as number | null,
      gudangs: GUDANG_LIST,
    };
  }
  const filtered = GUDANG_LIST.filter((g) => allowedGudangs.includes(g.gudangId));
  if (filtered.length === 1) {
    return {
      allowAll: false,
      allLabel: '',
      lockedSingleGudang: filtered[0].gudangId,
      gudangs: filtered,
    };
  }
  if (filtered.length > 1) {
    return {
      allowAll: true,
      allLabel: `Semua Area (${filtered.map((g) => `G${g.gudangId}`).join(', ')})`,
      lockedSingleGudang: null as number | null,
      gudangs: filtered,
    };
  }
  return {
    allowAll: false,
    allLabel: 'Belum Ada Gudang',
    lockedSingleGudang: null as number | null,
    gudangs: [],
  };
}
