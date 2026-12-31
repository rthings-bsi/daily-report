export const KPI_COMPLAINT_MODULES = [
  { id: 'change_batch', label: 'Change Batch', refHint: 'No. Mat Doc / Batch / Tanggal' },
  { id: 'slow_moving', label: 'Slow Moving (SM)', refHint: 'Periode / SLoc / Material / Batch' },
  { id: 'unfifo_rate', label: 'UNFIFO Rate', refHint: 'Periode / SLoc / Material / Batch' },
  { id: 'setl', label: 'SETL Timeliness', refHint: 'Post Date / Work Centre / Mvt' },
  { id: 'downtime_supply', label: 'Downtime Supply', refHint: 'Tanggal / Order / Kode Mesin' },
  { id: 'pick_stage', label: 'Pick & Stage', refHint: 'Delivery No / Label ID / SLoc' },
  { id: 'material_quality', label: 'Material Quality (NCR)', refHint: 'No. NCR / Customer / Tanggal' },
  { id: 'transaction_accuracy', label: 'Transaction Accuracy', refHint: 'Mat Doc / Unloading Point / Tanggal' },
  { id: 'on_time_delivery', label: 'On Time Delivery', refHint: 'No. DO / Tanggal Kirim / Customer' },
] as const;

export type KpiComplaintModuleId = (typeof KPI_COMPLAINT_MODULES)[number]['id'];

export type KpiComplaintStatus = 'pending' | 'approved' | 'rejected';

export interface KpiDataComplaintDTO {
  id: string;
  module: KpiComplaintModuleId;
  year: number;
  month: number | null;
  gudangId: number | null;
  targetOwner: string | null;
  recordId: string;
  recordRef: string;
  fieldName: string;
  currentValue: string;
  proposedValue: string;
  reason: string;
  status: KpiComplaintStatus;
  createdBy: string;
  createdByRole: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  createdAt: string;
  updatedAt: string;
  canApprove?: boolean;
}

export interface KpiComplaintCounts {
  all: number;
  pending: number;
  approved: number;
  rejected: number;
}

export const KPI_COMPLAINT_MONTH_LABELS = [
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

const MODULE_MAP = new Map<string, (typeof KPI_COMPLAINT_MODULES)[number]>(
  KPI_COMPLAINT_MODULES.map((m) => [m.id, m])
);

export function isValidComplaintModule(value: unknown): value is KpiComplaintModuleId {
  return typeof value === 'string' && MODULE_MAP.has(value);
}

export function getComplaintModuleMeta(moduleId: string) {
  return MODULE_MAP.get(moduleId) ?? null;
}

export function getComplaintStatusLabel(status: KpiComplaintStatus): string {
  switch (status) {
    case 'approved':
      return 'Disetujui';
    case 'rejected':
      return 'Ditolak';
    default:
      return 'Menunggu';
  }
}

export function getComplaintStatusBadgeClass(status: KpiComplaintStatus): string {
  switch (status) {
    case 'approved':
      return 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]';
    case 'rejected':
      return 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]';
    default:
      return 'bg-[var(--neu-amber-soft)] text-[var(--neu-amber)]';
  }
}

export function formatComplaintPeriod(year: number, month: number | null): string {
  if (month && month >= 1 && month <= 12) {
    return `${KPI_COMPLAINT_MONTH_LABELS[month - 1]} ${year}`;
  }
  return `Tahun ${year}`;
}

/**
 * Menentukan apakah reviewer berhak menyetujui/menolak pengajuan:
 * - Admin (`isGlobal: true`): semua gudang (termasuk Dept/null).
 * - SPV non-admin (`isGlobal: false`): wajib cocok dengan `allowedGudangs` hasil mapping/role.
 */
export function canApproveComplaintForScope(params: {
  canReview: boolean;
  isGlobal: boolean;
  allowedGudangs: number[] | null;
  complaintGudangId: number | null;
}): boolean {
  if (!params.canReview) return false;
  if (params.isGlobal) return true;
  return (
    params.complaintGudangId !== null &&
    Array.isArray(params.allowedGudangs) &&
    params.allowedGudangs.includes(params.complaintGudangId)
  );
}
