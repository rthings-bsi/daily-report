export interface AppPermissionModule {
  id: string;
  name: string;
  category: 'Operasional' | 'Audit' | 'Upload' | 'Sistem';
  description: string;
}

export interface AppEditPermission {
  id: string;
  name: string;
  category: 'Penilaian KPI' | 'Operasional & Audit';
  moduleId: string;
  description: string;
}

export interface RoleConfigItem {
  id: string;
  roleId: string;
  name: string;
  description: string;
  color: string;
  isSystem: boolean;
  scope: 'global' | 'gudang' | 'merger';
  gudangIds?: number[];
  permissions: string[];
  userCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export const APP_MODULES: AppPermissionModule[] = [
  { id: 'dashboard', name: 'Dashboard Gudang', category: 'Operasional', description: 'Monitoring tonase, stok, dan transaksi gudang' },
  { id: 'pipa-nc', name: 'Data Pipa NC', category: 'Operasional', description: 'Monitoring pipa non-conformance' },
  { id: 'delivery-performance', name: 'Delivery Performance', category: 'Operasional', description: 'Monitoring plan vs aktual DO, achievement, shortage & over pengiriman' },
  { id: 'repair-packing', name: 'Repair & Packing', category: 'Operasional', description: 'Monitoring transaksi GI/GR work center MP* dan REP*' },
  { id: 'audit-sloc', name: 'Audit SLoc', category: 'Audit', description: 'Audit stok fisik vs SAP dan upload data audit' },
  { id: 'kpi', name: 'Penilaian KPI', category: 'Operasional', description: 'Penilaian KPI & upload data KPI sesuai cakupan gudang' },
  { id: 'upload', name: 'Upload SAP', category: 'Upload', description: 'Upload file MB51 & MC.9 harian' },
  { id: 'admin-users', name: 'Manajemen User', category: 'Sistem', description: 'Kelola akun pengguna, gudang, dan password' },
  { id: 'admin-roles', name: 'Konfigurasi Role', category: 'Sistem', description: 'Kelola konfigurasi role dan izin hak akses' },
  { id: 'settings', name: 'Pengaturan Gudang', category: 'Sistem', description: 'Konfigurasi kapasitas dan threshold gudang' },
];

export const EDIT_PERMISSIONS: AppEditPermission[] = [
  {
    id: 'kpi:edit-matrix',
    name: 'Input Manual KPI (Indikator Pensil)',
    category: 'Penilaian KPI',
    moduleId: 'kpi',
    description: 'Ubah nilai indikator bertanda pensil (Action Item IA & Improvement Initiative); edit penuh, Info & TTD, dan hapus scorecard khusus Admin',
  },
  {
    id: 'kpi:pull-scorecard',
    name: 'Buat & Tarik Data Laporan KPI',
    category: 'Penilaian KPI',
    moduleId: 'kpi',
    description: 'Khusus user gudang: buat scorecard baru dan tarik data resmi dari Pengelola Data KPI tanpa ubah/upload data sumber',
  },
  {
    id: 'kpi:manage-scorecard',
    name: 'Import & Kelola Scorecard KPI',
    category: 'Penilaian KPI',
    moduleId: 'kpi',
    description: 'Upload Form Excel KPI, muat contoh, dan sinkronisasi scorecard (otomatis mencakup Buat & Tarik Data)',
  },
  {
    id: 'kpi:edit-tabs',
    name: 'Kelola Data Tab Pendukung KPI',
    category: 'Penilaian KPI',
    moduleId: 'kpi',
    description: 'Penanda role SPV / Pengelola Data KPI: upload/hapus data Slow Moving, SETL, Downtime Supply, Change Batch, Pick & Stage, NCR, rencana SM, serta approval pengajuan perubahan sesuai gudang role',
  },
  {
    id: 'kpi:manage-master',
    name: 'Kelola Template & Pengaturan KPI',
    category: 'Penilaian KPI',
    moduleId: 'kpi',
    description: 'Edit Template/Bobot/Threshold KPI, pengaturan SLoc Picking, dan Master Mesin Downtime',
  },
  {
    id: 'delivery-performance:edit',
    name: 'Import & Hapus Delivery Performance',
    category: 'Operasional & Audit',
    moduleId: 'delivery-performance',
    description: 'Import file Excel/CSV plan DO, input manual, dan hapus data Delivery Performance',
  },
  {
    id: 'audit-sloc:delete',
    name: 'Hapus Sesi Audit SLoc',
    category: 'Operasional & Audit',
    moduleId: 'audit-sloc',
    description: 'Menghapus riwayat sesi data Audit SLoc',
  },
];

export function getAllPermissionIds(): string[] {
  return [...APP_MODULES.map((m) => m.id), ...EDIT_PERMISSIONS.map((p) => p.id)];
}

export function getValidPermissionIdSet(): Set<string> {
  return new Set(getAllPermissionIds());
}

export const DEFAULT_ROLES: Omit<RoleConfigItem, 'id' | 'createdAt' | 'updatedAt' | 'userCount'>[] = [
  {
    roleId: 'admin',
    name: 'Administrator',
    description: 'Akses penuh ke seluruh sistem tanpa batasan gudang',
    color: 'bg-rose-500',
    isSystem: true,
    scope: 'global',
    permissions: getAllPermissionIds(),
  },
  {
    roleId: 'user',
    name: 'Operator Gudang',
    description: 'Akses terikat ke 1 gudang PIC (Gudang 1–14)',
    color: 'bg-sky-500',
    isSystem: true,
    scope: 'gudang',
    permissions: ['dashboard', 'pipa-nc', 'delivery-performance', 'repair-packing', 'audit-sloc', 'kpi', 'kpi:pull-scorecard', 'settings'],
  },
  {
    roleId: 'repair',
    name: 'Repair & Packing',
    description: 'Akses khusus monitoring dan operasional lini Repair & Packing',
    color: 'bg-indigo-500',
    isSystem: false,
    scope: 'global',
    permissions: ['repair-packing', 'pipa-nc', 'audit-sloc'],
  },
];
