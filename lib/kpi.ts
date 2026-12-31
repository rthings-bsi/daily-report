export type KpiTierName = 'Poor' | 'Improved' | 'Optimal' | 'Very good' | 'Excellent';
export type KpiTierScore = 40 | 60 | 80 | 100 | 120;
export type KpiGrade = 'A' | 'B+' | 'B' | 'C+' | 'C' | 'D' | 'E';

export const KPI_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const KPI_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export const KPI_TIER_LIST: { tier: KpiTierName; score: KpiTierScore }[] = [
  { tier: 'Poor', score: 40 },
  { tier: 'Improved', score: 60 },
  { tier: 'Optimal', score: 80 },
  { tier: 'Very good', score: 100 },
  { tier: 'Excellent', score: 120 },
];

export interface KpiThresholdRule {
  tier: KpiTierName;
  score: KpiTierScore;
  enabled: boolean;
  displayLabel: string;
  exact?: number | null;
  min?: number | null;
  minInclusive?: boolean;
  max?: number | null;
  maxInclusive?: boolean;
}

export interface KpiIndicatorRule {
  code: string;
  no: string;
  category: string;
  name: string;
  unit: string;
  formula: string;
  numeratorLabel: string;
  denominatorLabel: string;
  weight: number; // e.g. 20 means 20%
  target: number; // e.g. 100 or 0
  direction: 'higher_better' | 'lower_better';
  thresholds: KpiThresholdRule[];
}

export interface KpiGradeThreshold {
  min: number;
  grade: KpiGrade;
}

export interface KpiSignOffParty {
  label: string;
  name: string;
  title: string;
}

export interface KpiSignOffConfig {
  dibuat: KpiSignOffParty;
  diperiksa: KpiSignOffParty;
  diperiksa2?: KpiSignOffParty;
  disetujui: KpiSignOffParty;
  diketahui: KpiSignOffParty;
  diterima: KpiSignOffParty;
}

export interface KpiMonthlyEntryInput {
  indicatorCode: string;
  month: number; // 1..12
  numerator?: number | null;
  denominator?: number | null;
  achievementPct?: number | null;
  notes?: string | null;
}

export interface KpiComputedEntry {
  indicatorCode: string;
  month: number;
  numerator: number | null;
  denominator: number | null;
  achievementPct: number | null;
  tier: KpiTierName | null;
  tierScore: KpiTierScore | null;
  points: number | null;
  notes: string | null;
}

export interface KpiMonthlySummaryItem {
  month: number;
  label: string;
  shortLabel: string;
  totalPoints: number | null;
  grade: KpiGrade | null;
  filledCount: number;
}

export interface KpiIndicatorAggregate {
  code: string;
  avgAchPct: number | null;
  avgPoints: number | null;
  filledMonths: number;
}

export const MANUAL_KPI_INDICATOR_CODES = new Set([
  'action_item_ia',
  'improvement_init',
  'damage_handling_rate',
  'on_time_delivery',
  'five_r_implementation',
]);

export const DEFAULT_KPI_GRADE_SCALE: KpiGradeThreshold[] = [
  { min: 85, grade: 'A' },
  { min: 80, grade: 'B+' },
  { min: 75, grade: 'B' },
  { min: 70, grade: 'C+' },
  { min: 65, grade: 'C' },
  { min: 60, grade: 'D' },
  { min: -Infinity, grade: 'E' },
];

export const KPI_GRADE_RGB: Record<KpiGrade, readonly [number, number, number]> = {
  A: [226, 239, 218], // #E2EFDA
  'B+': [142, 169, 219], // #8EA9DB
  B: [255, 230, 153], // #FFE699
  'C+': [244, 176, 132], // #F4B084
  C: [255, 255, 0], // #FFFF00
  D: [198, 89, 17], // #C65911
  E: [252, 228, 214], // #FCE4D6
};

export const DEFAULT_KPI_SIGNOFF: Required<KpiSignOffConfig> = {
  dibuat: { label: 'Dibuat Oleh', name: 'OLLYVIANTI P. M', title: 'WAREHOUSE SECT. HEAD' },
  diperiksa: { label: 'Diperiksa Oleh', name: 'INDRAWAN J LUBIS', title: 'WAREHOUSE DEPT. HEAD' },
  diperiksa2: { label: 'Diperiksa Oleh', name: 'AGUS SURATWAN', title: 'MANAGEMENT REPRESENTATIVE' },
  disetujui: { label: 'Disetujui Oleh', name: 'ALEXANDER A R', title: 'MANUFACTURE DIVISION HEAD' },
  diketahui: { label: 'Diketahui Oleh', name: 'TAUFIK SURYA', title: 'SKF DIVISION HEAD' },
  diterima: { label: 'Diterima Oleh', name: 'MULYONO', title: 'WAREHOUSE SUB SECT. HEAD' },
};

export function formatSignOffLabel(label: string): string {
  const trimmed = label.trim().replace(/:+$/, '').trim();
  return `${trimmed || 'Oleh'} :`;
}

/**
 * Normalizes sign-off JSON (including legacy 5-column records where Agus Suratwan was under `diketahui`)
 * into the 6-column SPINDO structure where `Diperiksa Oleh` has 2 slots.
 */
export function normalizeKpiSignOff(
  raw?: Partial<KpiSignOffConfig> | null
): Required<KpiSignOffConfig> {
  if (!raw) {
    return JSON.parse(JSON.stringify(DEFAULT_KPI_SIGNOFF)) as Required<KpiSignOffConfig>;
  }

  const isLegacyFiveCol = !raw.diperiksa2;
  const legacyAgusInDiketahui =
    isLegacyFiveCol && (raw.diketahui?.name ?? '').trim().toUpperCase() === 'AGUS SURATWAN';

  const makeParty = (
    src: Partial<KpiSignOffParty> | undefined,
    def: KpiSignOffParty,
    useDefaultNameWhenEmpty = false
  ): KpiSignOffParty => ({
    label: src?.label?.trim() || def.label,
    name: src?.name !== undefined && src.name !== null
      ? src.name === '' && useDefaultNameWhenEmpty
        ? def.name
        : src.name
      : def.name,
    title: src?.title?.trim() || def.title,
  });

  return {
    dibuat: makeParty(raw.dibuat, DEFAULT_KPI_SIGNOFF.dibuat, isLegacyFiveCol),
    diperiksa: makeParty(raw.diperiksa, DEFAULT_KPI_SIGNOFF.diperiksa),
    diperiksa2: legacyAgusInDiketahui
      ? {
          label: 'Diperiksa Oleh',
          name: raw.diketahui?.name || DEFAULT_KPI_SIGNOFF.diperiksa2.name,
          title: raw.diketahui?.title || DEFAULT_KPI_SIGNOFF.diperiksa2.title,
        }
      : makeParty(raw.diperiksa2, DEFAULT_KPI_SIGNOFF.diperiksa2),
    disetujui: makeParty(raw.disetujui, DEFAULT_KPI_SIGNOFF.disetujui),
    diketahui: legacyAgusInDiketahui
      ? { ...DEFAULT_KPI_SIGNOFF.diketahui }
      : makeParty(raw.diketahui, DEFAULT_KPI_SIGNOFF.diketahui),
    diterima: makeParty(raw.diterima, DEFAULT_KPI_SIGNOFF.diterima),
  };
}

export const DEFAULT_KPI_INDICATORS: KpiIndicatorRule[] = [
  {
    code: 'change_batch',
    no: '1',
    category: 'Stock Accuracy',
    name: 'Change Batch Accuracy Rate',
    unit: '%',
    formula: 'Total Change Batch',
    numeratorLabel: 'Total Change Batch (Kesalahan/Temuan)',
    denominatorLabel: 'Total Transaksi Batch (Opsional)',
    weight: 20,
    target: 0,
    direction: 'lower_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '> 0%', min: 0, minInclusive: false },
      { tier: 'Improved', score: 60, enabled: false, displayLabel: '' },
      { tier: 'Optimal', score: 80, enabled: false, displayLabel: '' },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 0%', exact: 0 },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'setl_timeliness',
    no: '1',
    category: 'Stock Accuracy',
    name: 'SETL Transaction Timeliness',
    unit: '%',
    formula: '(SETL on time & valid / Total SETL transactions) × 100%',
    numeratorLabel: 'SETL On Time & Valid',
    denominatorLabel: 'Total SETL Transactions',
    weight: 20,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 100%', max: 100, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: false, displayLabel: '' },
      { tier: 'Optimal', score: 80, enabled: false, displayLabel: '' },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'pipa_nc_sortir',
    no: '2',
    category: 'Material Quality and Utilization Rate',
    name: 'Progress Sortir Repair Pipa NC (≤ 1 Bulan)',
    unit: '%',
    formula: 'Total pipa NC yang telah progress sortir repair dalam kurun waktu 1 Bulan sejak tanggal NCR terbit dengan problem origin warehouse',
    numeratorLabel: 'Pipa NC Progress Sortir Repair ≤ 1 Bln',
    denominatorLabel: 'Total Pipa NC Origin Warehouse',
    weight: 15,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 100%', max: 100, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: false, displayLabel: '' },
      { tier: 'Optimal', score: 80, enabled: false, displayLabel: '' },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'pemanfaatan_sm',
    no: '2',
    category: 'Material Quality and Utilization Rate',
    name: 'Pemanfaatan SM (Eksekusi vs Rencana)',
    unit: '%',
    formula: '(Jumlah Pemanfaatan SM yang dieksekusi / Jumlah Pemanfaatan SM yang direncanakan) × 100%',
    numeratorLabel: 'Jumlah Pemanfaatan SM Dieksekusi',
    denominatorLabel: 'Jumlah Pemanfaatan SM Direncanakan',
    weight: 15,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 94%', max: 94, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 96%', min: 94, minInclusive: true, max: 96, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '≤ 98%', min: 96, minInclusive: false, max: 98, maxInclusive: true },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '≤ 100%', min: 98, minInclusive: false, max: 100, maxInclusive: true },
      { tier: 'Excellent', score: 120, enabled: true, displayLabel: '> 100%', min: 100, minInclusive: false },
    ],
  },
  {
    code: 'wip_supply',
    no: '3',
    category: 'Productivity Outbound',
    name: 'WIP Supply Rate',
    unit: '%',
    formula: 'Persentase supply WIP ke lini produksi tepat waktu sesuai jadwal: (Total jumlah WIP siap tepat waktu / total WIP yang dibutuhkan diproduksi) × 100%',
    numeratorLabel: 'WIP Siap Tepat Waktu',
    denominatorLabel: 'Total WIP Dibutuhkan Diproduksi',
    weight: 10,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '≤ 96%', max: 96, maxInclusive: true },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 98%', min: 96, minInclusive: false, max: 98, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '> 98% - < 100%', min: 98, minInclusive: false, max: 100, maxInclusive: false },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'pick_stage',
    no: '3',
    category: 'Productivity Outbound',
    name: 'Pick and Stage Accuracy Rate',
    unit: '%',
    formula: 'Persentase barang yang diambil dan ditempatkan di staging area sesuai rencana: (Total item yang dipick dan stage dengan benar / total item yang dipick dan stage) × 100%',
    numeratorLabel: 'Item Pick & Stage Benar',
    denominatorLabel: 'Total Item Pick & Stage',
    weight: 10,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '≤ 96%', max: 96, maxInclusive: true },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 98%', min: 96, minInclusive: false, max: 98, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '> 98% - < 100%', min: 98, minInclusive: false, max: 100, maxInclusive: false },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'action_item_ia',
    no: '4',
    category: 'Action Item Execution Accuracy',
    name: 'Action Item Execution Accuracy',
    unit: '%',
    formula: '(Jumlah action item IA yang dijalankan tanpa revisi / total action item IA yang ditugaskan) × 100%',
    numeratorLabel: 'Action Item IA Tanpa Revisi',
    denominatorLabel: 'Total Action Item IA Ditugaskan',
    weight: 5,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 80%', max: 80, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '= 80%', min: 80, minInclusive: true, max: 80, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '≤ 90%', min: 80, minInclusive: false, max: 90, maxInclusive: true },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '> 90% - 100%', min: 90, minInclusive: false },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'improvement_init',
    no: '5',
    category: 'Improvement Initiative Execution',
    name: 'Improvement Initiative Execution',
    unit: '%',
    formula: '(Jumlah tugas improvement sesuai standar / total tugas improvement) × 100%',
    numeratorLabel: 'Tugas Improvement Sesuai Standar',
    denominatorLabel: 'Total Tugas Improvement',
    weight: 5,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 100%', max: 100, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: false, displayLabel: '' },
      { tier: 'Optimal', score: 80, enabled: false, displayLabel: '' },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
];

export const DEFAULT_KPI_TEMPLATE_META = {
  code: 'SKF/MR/WHT/X/02',
  name: 'KPI - WAREHOUSE DEPT (Sub Sect. Head)',
  formNo: 'SKF/MR/WHT/X/02',
  revision: '0',
  division: 'SKF - Operation',
  department: 'Warehouse',
  jabatan: 'Sub Sect. Head',
  description: 'Template standar penilaian KPI Warehouse Dept PT SPINDO Tbk (Form SKF/MR/WHT/X/02)',
  isDefault: true,
};

/** Template khusus Operator (bobot: 35% + 20% + 30% + 15% = 100%). */
export const OPERATOR_KPI_INDICATORS: KpiIndicatorRule[] = [
  {
    code: 'transaction_accuracy',
    no: '1',
    category: 'Department Target',
    name: 'Transaction Accuracy',
    unit: '%',
    formula: '(Total Transaksi yang benar / Total transaksi dilakukan) × 100%',
    numeratorLabel: 'Total Transaksi yang Benar',
    denominatorLabel: 'Total Transaksi Dilakukan',
    weight: 35,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 100%', max: 100, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: false, displayLabel: '' },
      { tier: 'Optimal', score: 80, enabled: false, displayLabel: '' },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    // Reuses `pemanfaatan_sm` code so Slow Moving upload/plan/pull automatically feeds UNFIFO Rate
    code: 'pemanfaatan_sm',
    no: '2',
    category: 'Department Target',
    name: 'UNFIFO Rate',
    unit: '%',
    formula: '(Jumlah Pengeluaran UNFIFO yang dieksekusi / Jumlah Pemanfaatan UNFIFO yang direncanakan) × 100%',
    numeratorLabel: 'Jumlah Pengeluaran UNFIFO Dieksekusi',
    denominatorLabel: 'Jumlah Pemanfaatan UNFIFO Direncanakan',
    weight: 20,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 94%', max: 94, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 96%', min: 94, minInclusive: true, max: 96, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '> 96% - < 100%', min: 96, minInclusive: false, max: 100, maxInclusive: false },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'damage_handling_rate',
    no: '3',
    category: 'Department Target',
    name: 'Damage Handling Rate',
    unit: '%',
    formula: '(Jumlah NCR yang terbentuk)',
    numeratorLabel: 'Jumlah NCR yang Terbentuk',
    denominatorLabel: 'Total Transaksi / Pengiriman (Opsional)',
    weight: 30,
    target: 0,
    direction: 'lower_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '≥ 1', min: 0, minInclusive: false },
      { tier: 'Improved', score: 60, enabled: false, displayLabel: '' },
      { tier: 'Optimal', score: 80, enabled: false, displayLabel: '' },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 0', exact: 0 },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'five_r_implementation',
    no: '4',
    category: 'Department Target',
    name: '5R Implementation Rate',
    unit: '%',
    formula: '(Jumlah area yang memenuhi standar / total area) × 100%',
    numeratorLabel: 'Jumlah Area Memenuhi Standar',
    denominatorLabel: 'Total Area',
    weight: 15,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 94%', max: 94, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 96%', min: 94, minInclusive: true, max: 96, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '> 96% - < 100%', min: 96, minInclusive: false, max: 100, maxInclusive: false },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
];

export const OPERATOR_KPI_TEMPLATE_META = {
  code: 'SKF/MR/WHT/X/02-OPR',
  name: 'KPI - WAREHOUSE DEPT (Operator)',
  formNo: 'SKF/MR/WHT/X/02',
  revision: '0',
  division: 'SKF - Operation',
  department: 'Warehouse',
  jabatan: 'Operator',
  description: 'Template penilaian KPI Operator Warehouse Dept (Transaction Accuracy 35%, UNFIFO Rate 20%, Damage Handling Rate 30%, 5R Implementation Rate 15%).',
  isDefault: false,
};

/** Template khusus Operator Loading (bobot: 35% + 30% + 20% + 15% = 100%). */
export const OPERATOR_LOADING_KPI_INDICATORS: KpiIndicatorRule[] = [
  {
    code: 'transaction_accuracy',
    no: '1',
    category: 'Department Target',
    name: 'Transaction Accuracy',
    unit: '%',
    formula: '(Total Transaksi yang benar / Total transaksi dilakukan) × 100%',
    numeratorLabel: 'Total Transaksi yang Benar',
    denominatorLabel: 'Total Transaksi Dilakukan',
    weight: 35,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 100%', max: 100, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: false, displayLabel: '' },
      { tier: 'Optimal', score: 80, enabled: false, displayLabel: '' },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    // Reuses `pemanfaatan_sm` code so Slow Moving upload/plan/pull automatically feeds UNFIFO Rate
    code: 'pemanfaatan_sm',
    no: '2',
    category: 'Department Target',
    name: 'UNFIFO Rate',
    unit: '%',
    formula: '(Jumlah Pengeluaran UNFIFO yang dieksekusi / Jumlah Pemanfaatan UNFIFO yang direncanakan) × 100%',
    numeratorLabel: 'Jumlah Pengeluaran UNFIFO Dieksekusi',
    denominatorLabel: 'Jumlah Pemanfaatan UNFIFO Direncanakan',
    weight: 30,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 94%', max: 94, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 96%', min: 94, minInclusive: true, max: 96, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '> 96% - < 100%', min: 96, minInclusive: false, max: 100, maxInclusive: false },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'on_time_delivery',
    no: '3',
    category: 'Department Target',
    name: 'On Time Delivery',
    unit: '%',
    formula: '(Jumlah pengiriman item tepat waktu / total pengiriman) × 100%',
    numeratorLabel: 'Jumlah Pengiriman Item Tepat Waktu',
    denominatorLabel: 'Total Pengiriman',
    weight: 20,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 94%', max: 94, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 96%', min: 94, minInclusive: true, max: 96, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '> 96% - < 100%', min: 96, minInclusive: false, max: 100, maxInclusive: false },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
  {
    code: 'five_r_implementation',
    no: '4',
    category: 'Department Target',
    name: '5R Implementation Rate',
    unit: '%',
    formula: '(Jumlah area yang memenuhi standar / total area) × 100%',
    numeratorLabel: 'Jumlah Area Memenuhi Standar',
    denominatorLabel: 'Total Area',
    weight: 15,
    target: 100,
    direction: 'higher_better',
    thresholds: [
      { tier: 'Poor', score: 40, enabled: true, displayLabel: '< 94%', max: 94, maxInclusive: false },
      { tier: 'Improved', score: 60, enabled: true, displayLabel: '≤ 96%', min: 94, minInclusive: true, max: 96, maxInclusive: true },
      { tier: 'Optimal', score: 80, enabled: true, displayLabel: '> 96% - < 100%', min: 96, minInclusive: false, max: 100, maxInclusive: false },
      { tier: 'Very good', score: 100, enabled: true, displayLabel: '= 100%', min: 100, minInclusive: true },
      { tier: 'Excellent', score: 120, enabled: false, displayLabel: '' },
    ],
  },
];

export const OPERATOR_LOADING_KPI_TEMPLATE_META = {
  code: 'SKF/MR/WHT/X/02-OPR-LOAD',
  name: 'KPI - WAREHOUSE DEPT (Operator Loading)',
  formNo: 'SKF/MR/WHT/X/02',
  revision: '0',
  division: 'SKF - Operation',
  department: 'Warehouse',
  jabatan: 'Operator Loading',
  description: 'Template penilaian KPI Operator Loading Warehouse Dept (Transaction Accuracy 35%, UNFIFO Rate 30%, On Time Delivery 20%, 5R Implementation Rate 15%).',
  isDefault: false,
};

const EPS = 1e-6;

export function roundTo(val: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

export function computeAchievementPct(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
  directAchPct: number | null | undefined
): number | null {
  if (directAchPct !== null && directAchPct !== undefined && Number.isFinite(directAchPct)) {
    return roundTo(directAchPct, 2);
  }
  if (numerator !== null && numerator !== undefined && Number.isFinite(numerator)) {
    if (denominator !== null && denominator !== undefined && Number.isFinite(denominator) && denominator > 0) {
      return roundTo((numerator / denominator) * 100, 2);
    }
    if (denominator === null || denominator === undefined) {
      return roundTo(numerator, 2);
    }
    if (denominator === 0 && numerator === 0) {
      return 0;
    }
  }
  return null;
}

function ruleMatches(ach: number, rule: KpiThresholdRule): boolean {
  if (!rule.enabled) return false;

  if (rule.exact !== null && rule.exact !== undefined) {
    return Math.abs(ach - rule.exact) <= EPS;
  }

  const hasMin = rule.min !== null && rule.min !== undefined;
  const hasMax = rule.max !== null && rule.max !== undefined;
  if (!hasMin && !hasMax) return false;

  if (hasMin) {
    const min = rule.min!;
    if (rule.minInclusive) {
      if (ach < min - EPS) return false;
    } else {
      if (ach <= min + EPS) return false;
    }
  }

  if (hasMax) {
    const max = rule.max!;
    if (rule.maxInclusive) {
      if (ach > max + EPS) return false;
    } else {
      if (ach >= max - EPS) return false;
    }
  }

  return true;
}

export function evaluateTierForAchievement(
  ach: number,
  indicator: KpiIndicatorRule
): { tier: KpiTierName; tierScore: KpiTierScore } {
  // Evaluate from highest score (Excellent=120) down to Poor (40)
  const sortedRules = [...indicator.thresholds]
    .filter((t) => t.enabled)
    .sort((a, b) => b.score - a.score);

  for (const rule of sortedRules) {
    if (ruleMatches(ach, rule)) {
      return { tier: rule.tier, tierScore: rule.score };
    }
  }

  // Fallback to lowest enabled tier (typically Poor = 40)
  if (sortedRules.length > 0) {
    const fallback = sortedRules[sortedRules.length - 1];
    return { tier: fallback.tier, tierScore: fallback.score };
  }
  return { tier: 'Poor', tierScore: 40 };
}

export function computePointsFromAchievement(
  achPct: number | null,
  indicator: KpiIndicatorRule
): number | null {
  if (achPct === null || !Number.isFinite(achPct)) return null;
  const { tierScore } = evaluateTierForAchievement(achPct, indicator);
  return roundTo((indicator.weight / 100) * tierScore, 1);
}

export function getOrderedGradeScaleRows(
  gradeScale: KpiGradeThreshold[] = DEFAULT_KPI_GRADE_SCALE
): Array<{ grade: KpiGrade; min: number; conditionLabel: string }> {
  const ordered = [...gradeScale].sort(
    (a, b) => (b.min ?? -Infinity) - (a.min ?? -Infinity)
  );
  return ordered.map((row, idx) => {
    const isBottomE =
      row.grade === 'E' || row.min === null || !Number.isFinite(row.min);
    const prevMin = ordered[idx - 1]?.min;
    const fallbackCutoff =
      prevMin !== null && prevMin !== undefined && Number.isFinite(prevMin)
        ? prevMin
        : 60;
    return {
      grade: row.grade,
      min: row.min ?? -Infinity,
      conditionLabel: isBottomE ? `< ${fallbackCutoff}` : `>= ${row.min}`,
    };
  });
}

export function computeKpiGrade(
  score: number,
  gradeScale: KpiGradeThreshold[] = DEFAULT_KPI_GRADE_SCALE
): KpiGrade {
  const rounded = Math.round(score);
  const sorted = [...gradeScale].sort(
    (a, b) => (b.min ?? -Infinity) - (a.min ?? -Infinity)
  );
  for (const item of sorted) {
    if (rounded >= (item.min ?? -Infinity)) {
      return item.grade;
    }
  }
  return 'E';
}

export function evaluateKpiEntry(
  input: KpiMonthlyEntryInput,
  indicator: KpiIndicatorRule
): KpiComputedEntry {
  const num =
    input.numerator !== null && input.numerator !== undefined && Number.isFinite(input.numerator)
      ? input.numerator
      : null;
  const den =
    input.denominator !== null && input.denominator !== undefined && Number.isFinite(input.denominator)
      ? input.denominator
      : null;
  const ach = computeAchievementPct(num, den, input.achievementPct);

  if (ach === null) {
    return {
      indicatorCode: indicator.code,
      month: input.month,
      numerator: num,
      denominator: den,
      achievementPct: null,
      tier: null,
      tierScore: null,
      points: null,
      notes: input.notes ?? null,
    };
  }

  const { tier, tierScore } = evaluateTierForAchievement(ach, indicator);
  const points = roundTo((indicator.weight / 100) * tierScore, 2);

  return {
    indicatorCode: indicator.code,
    month: input.month,
    numerator: num,
    denominator: den,
    achievementPct: ach,
    tier,
    tierScore,
    points,
    notes: input.notes ?? null,
  };
}

export function computeAssessmentSummary(
  indicators: KpiIndicatorRule[],
  entries: KpiComputedEntry[],
  gradeScale: KpiGradeThreshold[] = DEFAULT_KPI_GRADE_SCALE
): {
  monthlySummary: KpiMonthlySummaryItem[];
  indicatorAggregates: Record<string, KpiIndicatorAggregate>;
  avgScore: number;
  rawAvgScore: number;
  finalGrade: KpiGrade;
  activeMonths: number;
} {
  const entryMap = new Map<string, KpiComputedEntry>();
  for (const e of entries) {
    entryMap.set(`${e.indicatorCode}:${e.month}`, e);
  }

  const monthlySummary: KpiMonthlySummaryItem[] = [];
  let activeMonths = 0;

  for (let m = 1; m <= 12; m++) {
    let totalPoints = 0;
    let filledCount = 0;

    for (const ind of indicators) {
      const e = entryMap.get(`${ind.code}:${m}`);
      if (e && e.points !== null && e.achievementPct !== null) {
        totalPoints += e.points;
        filledCount++;
      }
    }

    if (filledCount > 0) {
      activeMonths++;
      const roundedMonthly = roundTo(totalPoints, 2);
      monthlySummary.push({
        month: m,
        label: KPI_MONTHS[m - 1],
        shortLabel: KPI_MONTHS_SHORT[m - 1],
        totalPoints: roundedMonthly,
        grade: computeKpiGrade(roundedMonthly, gradeScale),
        filledCount,
      });
    } else {
      monthlySummary.push({
        month: m,
        label: KPI_MONTHS[m - 1],
        shortLabel: KPI_MONTHS_SHORT[m - 1],
        totalPoints: null,
        grade: null,
        filledCount: 0,
      });
    }
  }

  const indicatorAggregates: Record<string, KpiIndicatorAggregate> = {};
  let sumAvgPoints = 0;

  for (const ind of indicators) {
    let sumAch = 0;
    let count = 0;

    for (let m = 1; m <= 12; m++) {
      const e = entryMap.get(`${ind.code}:${m}`);
      if (e && e.achievementPct !== null && e.points !== null) {
        sumAch += e.achievementPct;
        count++;
      }
    }

    const avgAchPct = count > 0 ? roundTo(sumAch / count, 2) : null;
    let avgPoints: number | null = null;
    if (avgAchPct !== null) {
      const { tierScore } = evaluateTierForAchievement(avgAchPct, ind);
      const exactPts = (ind.weight / 100) * tierScore;
      avgPoints = roundTo(exactPts, 1);
      sumAvgPoints += exactPts;
    }

    indicatorAggregates[ind.code] = {
      code: ind.code,
      avgAchPct,
      avgPoints,
      filledMonths: count,
    };
  }

  const rawAvgScore = activeMonths > 0 ? roundTo(sumAvgPoints, 2) : 0;
  const avgScore = activeMonths > 0 ? Math.round(sumAvgPoints) : 0;
  const finalGrade = activeMonths > 0 ? computeKpiGrade(avgScore, gradeScale) : 'E';

  return {
    monthlySummary,
    indicatorAggregates,
    avgScore,
    rawAvgScore,
    finalGrade,
    activeMonths,
  };
}

export function slugifyIndicatorCode(name: string, index: number): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return base || `ind_${index + 1}`;
}

export function parseMonthIdentifier(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isInteger(val) && val >= 1 && val <= 12) {
    return val;
  }
  const s = String(val).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return null;

  const num = parseInt(s, 10);
  if (!isNaN(num) && String(num) === s && num >= 1 && num <= 12) {
    return num;
  }

  const aliases: Record<string, number> = {
    januari: 1, jan: 1, january: 1,
    februari: 2, feb: 2, february: 2, pebruari: 2,
    maret: 3, mar: 3, march: 3,
    april: 4, apr: 4,
    mei: 5, may: 5,
    juni: 6, jun: 6, june: 6,
    juli: 7, jul: 7, july: 7,
    agustus: 8, agu: 8, aug: 8, august: 8, agt: 8,
    september: 9, sep: 9, sept: 9,
    oktober: 10, okt: 10, oct: 10, october: 10,
    november: 11, nov: 11, nopember: 11,
    desember: 12, des: 12, dec: 12, december: 12,
  };

  if (aliases[s]) return aliases[s];
  for (const [k, m] of Object.entries(aliases)) {
    if (k.length >= 4 && s.startsWith(k)) return m;
  }
  return null;
}

/**
 * Exact sample dataset from user (MULYONO - KA 017 - KPI Warehouse Dept 2026)
 * so users can load and test the automated scoring immediately.
 */
export function getSampleMulyonoPayload(): {
  employeeName: string;
  absentNo: string;
  periode: number;
  division: string;
  department: string;
  jabatan: string;
  formNo: string;
  revision: string;
  signOff: KpiSignOffConfig;
  entries: KpiMonthlyEntryInput[];
} {
  const sampleAch: Record<string, (number | null)[]> = {
    change_batch:     [0, 0, 0, 0, 0, 0, 0, 0, 0, null, null, null],
    setl_timeliness:  [96, 98, 94, 96, 97, 98, 92, 90, 99, null, null, null],
    pipa_nc_sortir:   [0, 55, 69, 50, 29, 86, 50, 50, 40, null, null, null],
    pemanfaatan_sm:   [70, 221, 160, 49.8, 203, 241, 225.9, 15, 1.49, null, null, null],
    wip_supply:       [100, 100, 100, 100, 100, 100, 100, 100, 100, null, null, null],
    pick_stage:       [99.5, 99.5, 99.8, 99.5, 98.4, 99.8, 99.8, 99.5, 99.7, null, null, null],
    action_item_ia:   [100, 100, 100, 100, 100, 100, 100, 100, 100, null, null, null],
    improvement_init: [100, 100, 100, 100, 100, 100, 100, 100, 100, null, null, null],
  };

  const entries: KpiMonthlyEntryInput[] = [];
  for (const [code, arr] of Object.entries(sampleAch)) {
    arr.forEach((val, idx) => {
      if (val !== null) {
        entries.push({
          indicatorCode: code,
          month: idx + 1,
          achievementPct: val,
        });
      }
    });
  }

  return {
    employeeName: 'MULYONO',
    absentNo: 'KA 017',
    periode: 2026,
    division: 'SKF - Operation',
    department: 'Warehouse',
    jabatan: 'Sub Sect. Head',
    formNo: 'SKF/MR/WHT/X/02',
    revision: '0',
    signOff: DEFAULT_KPI_SIGNOFF,
    entries,
  };
}
