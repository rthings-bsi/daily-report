'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShieldCheck,
  Shield,
  Users,
  CheckCircle2,
  AlertCircle,
  Plus,
  Edit3,
  Trash2,
  X,
  Lock,
  Check,
  Search,
  Sliders,
  Globe,
  Building2,
  Layers,
  ChevronLeft,
} from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { GUDANG_LIST } from '@/lib/gudang';
import { APP_MODULES, EDIT_PERMISSIONS, RoleConfigItem } from '@/lib/roles';
import { cn } from '@/lib/utils';

interface UserRow {
  userId: string;
  username: string;
  role: string;
  gudangId: number | null;
  createdAt: string;
  updatedAt: string;
}

const COLOR_OPTIONS = [
  { id: 'bg-rose-500', label: 'Rose', text: 'text-[var(--neu-red)]' },
  { id: 'bg-sky-500', label: 'Sky', text: 'text-[var(--neu-accent)]' },
  { id: 'bg-indigo-500', label: 'Indigo', text: 'text-[var(--neu-purple)]' },
  { id: 'bg-violet-500', label: 'Violet', text: 'text-[var(--neu-purple)]' },
  { id: 'bg-emerald-500', label: 'Emerald', text: 'text-[var(--neu-green)]' },
  { id: 'bg-amber-500', label: 'Amber', text: 'text-[var(--neu-amber)]' },
  { id: 'bg-slate-600', label: 'Slate', text: 'text-[var(--neu-text-secondary)]' },
];

const EASE = [0.23, 1, 0.32, 1] as const;
const MODULE_ID_SET = new Set(APP_MODULES.map((m) => m.id));
const EDIT_ID_SET = new Set(EDIT_PERMISSIONS.map((p) => p.id));

export default function AdminRolesPage() {
  const router = useRouter();
  const { data: session, status } = useSession();

  const [roles, setRoles] = useState<RoleConfigItem[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'matrix' | 'users'>('matrix');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [focusedRoleId, setFocusedRoleId] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Modals state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleConfigItem | null>(null);
  const [userAssignmentModal, setUserAssignmentModal] = useState<{
    user: UserRow;
    selectedRole: string;
    selectedGudang: number | null;
  } | null>(null);

  const [savingAction, setSavingAction] = useState(false);

  // Auth gate
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
    } else if (status === 'authenticated' && session?.user?.role !== 'admin') {
      router.push('/');
    }
  }, [status, session, router]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [rolesRes, usersRes] = await Promise.all([
        fetch('/api/roles'),
        fetch('/api/users'),
      ]);

      if (rolesRes.ok) {
        const rolesData = await rolesRes.json();
        setRoles(rolesData);
      }
      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setUsers(usersData);
      }
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated' && session?.user?.role === 'admin') {
      loadData();
    }
  }, [status, session, loadData]);

  const showBanner = (kind: 'ok' | 'err', msg: string) => {
    setBanner({ kind, msg });
    setTimeout(() => setBanner(null), 3500);
  };

  // Toggle module permission directly in matrix table
  const handleToggleMatrixPermission = async (role: RoleConfigItem, moduleId: string) => {
    if (role.roleId === 'admin') {
      showBanner('err', 'Izin role Administrator tidak dapat dikurangi');
      return;
    }

    const hasPerm = role.permissions.includes(moduleId);
    const newPerms = hasPerm
      ? role.permissions.filter((p) => p !== moduleId)
      : [...role.permissions, moduleId];

    // Optimistic update
    setRoles((prev) =>
      prev.map((r) => (r.roleId === role.roleId ? { ...r, permissions: newPerms } : r))
    );

    try {
      const res = await fetch(`/api/roles/${role.roleId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions: newPerms }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      showBanner('ok', `Izin ${role.name} berhasil diperbarui`);
    } catch (e: unknown) {
      // Revert optimistic update
      setRoles((prev) =>
        prev.map((r) => (r.roleId === role.roleId ? { ...r, permissions: role.permissions } : r))
      );
      showBanner('err', e instanceof Error ? e.message : 'Gagal mengubah izin');
    }
  };

  // Delete role handler
  const handleDeleteRole = async (r: RoleConfigItem) => {
    if (r.isSystem || r.roleId === 'admin' || r.roleId === 'user') {
      showBanner('err', 'Role sistem tidak dapat dihapus');
      return;
    }
    if (!confirm(`Hapus role "${r.name}" (${r.roleId})? Tindakan ini tidak dapat dibatalkan.`)) {
      return;
    }

    setSavingAction(true);
    try {
      const res = await fetch(`/api/roles/${r.roleId}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      showBanner('ok', `Role "${r.name}" berhasil dihapus`);
      await loadData();
    } catch (e: unknown) {
      showBanner('err', e instanceof Error ? e.message : 'Gagal menghapus role');
    } finally {
      setSavingAction(false);
    }
  };

  // Submit User Role Assignment
  const handleSaveUserAssignment = async () => {
    if (!userAssignmentModal) return;
    const { user, selectedRole, selectedGudang } = userAssignmentModal;

    const targetRole = roles.find((r) => r.roleId === selectedRole);
    const isGlobal = targetRole ? targetRole.scope === 'global' : selectedRole === 'admin';

    setSavingAction(true);
    try {
      const res = await fetch(`/api/users/${user.userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: selectedRole,
          gudangId: isGlobal ? null : selectedGudang,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      showBanner('ok', `Role user "${user.username}" berhasil diperbarui`);
      setUserAssignmentModal(null);
      await loadData();
    } catch (e: unknown) {
      showBanner('err', e instanceof Error ? e.message : 'Gagal mengubah role user');
    } finally {
      setSavingAction(false);
    }
  };

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (focusedRoleId && u.role !== focusedRoleId) return false;
      if (!userSearch) return true;
      const q = userSearch.toLowerCase();
      return (
        u.username.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        (u.gudangId
          ? GUDANG_LIST.find((g) => g.gudangId === u.gudangId)?.name.toLowerCase().includes(q)
          : false)
      );
    });
  }, [users, userSearch, focusedRoleId]);

  const moduleCategories = useMemo(
    () => Array.from(new Set(APP_MODULES.map((m) => m.category))),
    []
  );

  const visibleModules = useMemo(
    () =>
      categoryFilter === 'ALL'
        ? APP_MODULES
        : categoryFilter === 'EDIT'
          ? []
          : APP_MODULES.filter((m) => m.category === categoryFilter),
    [categoryFilter]
  );

  const visibleEditPermissions = useMemo(
    () =>
      categoryFilter === 'ALL' || categoryFilter === 'EDIT'
        ? EDIT_PERMISSIONS
        : [],
    [categoryFilter]
  );

  if (status === 'loading' || (status === 'authenticated' && session?.user?.role !== 'admin' && !loading)) {
    return (
      <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-[var(--neu-accent-soft)] border-t-[var(--neu-accent)] rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)] pb-14 transition-colors">
      <PageHeader
        icon={ShieldCheck}
        title="Konfigurasi Role"
        subtitle="Kelola peran, izin modul, dan penugasan akses sistem"
        className="print:hidden"
      >
        <AnimatePresence>
          {banner && (
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              className={cn(
                'flex items-center gap-1.5 px-3 h-8 rounded-xl text-[11px] font-bold',
                banner.kind === 'ok'
                  ? 'text-[var(--neu-green)] bg-[var(--neu-green-soft)]'
                  : 'text-[var(--neu-red)] bg-[var(--neu-red-soft)]'
              )}
            >
              {banner.kind === 'ok' ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
              {banner.msg}
            </motion.div>
          )}
        </AnimatePresence>

        <Link
          href="/settings"
          className="neu-btn h-8 inline-flex items-center gap-1 px-3 text-xs font-semibold rounded-xl cursor-pointer"
        >
          <ChevronLeft size={13} />
          <span>Settings</span>
        </Link>
        <button
          type="button"
          onClick={() => setCreateModalOpen(true)}
          className="neu-btn-primary h-8 inline-flex items-center gap-1.5 px-3.5 text-xs font-bold rounded-xl cursor-pointer"
        >
          <Plus size={14} />
          Tambah Role
        </button>
      </PageHeader>

      <main className="max-w-[1600px] mx-auto px-3 sm:px-6 pt-5 space-y-4">
        {/* ─── Compact Interactive Role Strip ─── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {roles.map((r) => {
            const colorInfo = COLOR_OPTIONS.find((c) => c.id === r.color) || COLOR_OPTIONS[0];
            const isFocused = focusedRoleId === r.roleId;
            const modulePermCount = r.permissions.filter((p) => MODULE_ID_SET.has(p)).length;
            const editPermCount = r.permissions.filter((p) => EDIT_ID_SET.has(p)).length;
            const permPct =
              APP_MODULES.length > 0 ? Math.round((modulePermCount / APP_MODULES.length) * 100) : 0;

            return (
              <div
                key={r.roleId}
                onClick={() => setFocusedRoleId((prev) => (prev === r.roleId ? null : r.roleId))}
                title="Klik untuk sorot role pada matriks & filter daftar user"
                className={cn(
                  'neu-card p-3.5 cursor-pointer transition-all flex flex-col justify-between gap-2.5',
                  isFocused
                    ? 'ring-2 ring-[var(--neu-accent-border)]'
                    : 'hover:-translate-y-0.5'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={cn(
                        'w-8 h-8 rounded-xl neu-icon-inset flex items-center justify-center shrink-0',
                        colorInfo.text
                      )}
                    >
                      {r.roleId === 'admin' ? (
                        <ShieldCheck size={16} strokeWidth={2.2} />
                      ) : (
                        <Shield size={16} strokeWidth={2.2} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-[13px] font-bold text-[var(--neu-text)] leading-tight truncate">
                          {r.name}
                        </h3>
                        {r.isSystem && (
                          <span className="text-[8.5px] font-bold text-[var(--neu-text-muted)] neu-inset-sm px-1.5 py-0.5 rounded uppercase shrink-0">
                            Sistem
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] font-mono text-[var(--neu-text-muted)] truncate mt-0.5">
                        {r.roleId} ·{' '}
                        {r.scope === 'global'
                          ? 'Global'
                          : r.scope === 'merger'
                            ? `G${r.gudangIds?.join(',') || '-'}`
                            : 'Per-Gudang'}
                      </p>
                    </div>
                  </div>

                  {/* Inline Compact Actions */}
                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setEditingRole(r)}
                      className="p-1.5 rounded-lg text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] hover:bg-[var(--neu-accent-soft)] transition-colors cursor-pointer"
                      title="Edit role & izin"
                    >
                      <Edit3 size={12.5} />
                    </button>
                    {!r.isSystem && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRole(r)}
                        disabled={savingAction}
                        className="p-1.5 rounded-lg text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)] transition-colors cursor-pointer"
                        title="Hapus role"
                      >
                        <Trash2 size={12.5} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress + Interactive User Jump Pill */}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono">
                      <span className="text-[var(--neu-text-muted)]">Akses modul</span>
                      <span className="font-bold text-[var(--neu-text)]">
                        {modulePermCount}/{APP_MODULES.length}
                        {editPermCount > 0 && (
                          <span className="text-[var(--neu-accent)] ml-1">
                            · {editPermCount} edit
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full neu-inset-sm overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--neu-accent)] transition-all duration-300"
                        style={{ width: `${permPct}%` }}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFocusedRoleId(r.roleId);
                      setActiveTab('users');
                    }}
                    className="neu-inset-sm px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-bold text-[var(--neu-text-secondary)] hover:text-[var(--neu-accent)] shrink-0 cursor-pointer transition-colors"
                    title="Lihat pengguna dengan role ini"
                  >
                    {r.userCount ?? 0} user
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* ─── Unified Interactive Access & User Assignment Workspace ─── */}
        <section className="neu-card overflow-hidden">
          {/* Unified Header: Segmented Tab Switcher + Contextual Filter */}
          <div className="px-4 sm:px-5 py-3 border-b border-[var(--neu-divider)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="neu-inset-sm p-1 rounded-xl inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('matrix')}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer',
                    activeTab === 'matrix'
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                  )}
                >
                  <Sliders size={13} />
                  <span>Matriks Izin</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('users')}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer',
                    activeTab === 'users'
                      ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                      : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                  )}
                >
                  <Users size={13} />
                  <span>Penugasan User ({users.length})</span>
                </button>
              </div>

              {focusedRoleId && (
                <button
                  type="button"
                  onClick={() => setFocusedRoleId(null)}
                  className="neu-inset-sm px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--neu-accent)] cursor-pointer hover:opacity-80"
                >
                  <span>Role: {roles.find((r) => r.roleId === focusedRoleId)?.name || focusedRoleId}</span>
                  <X size={11} />
                </button>
              )}
            </div>

            {activeTab === 'matrix' ? (
              <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3">
                {/* Category quick filter */}
                <div className="neu-inset-sm p-0.5 rounded-xl inline-flex items-center gap-0.5 overflow-x-auto max-w-full">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('ALL')}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap',
                      categoryFilter === 'ALL'
                        ? 'bg-[var(--neu-surface)] text-[var(--neu-text)] shadow-[var(--neu-shadow-xs)]'
                        : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                    )}
                  >
                    Semua ({APP_MODULES.length + EDIT_PERMISSIONS.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('EDIT')}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap',
                      categoryFilter === 'EDIT'
                        ? 'bg-[var(--neu-surface)] text-[var(--neu-accent)] shadow-[var(--neu-shadow-xs)]'
                        : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                    )}
                  >
                    Izin Edit ({EDIT_PERMISSIONS.length})
                  </button>
                  {moduleCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap',
                        categoryFilter === cat
                          ? 'bg-[var(--neu-surface)] text-[var(--neu-text)] shadow-[var(--neu-shadow-xs)]'
                          : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                      )}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="hidden sm:flex items-center gap-2.5 text-[11px] font-semibold text-[var(--neu-text-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Check size={12} className="text-[var(--neu-green)]" /> Izin
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <X size={12} /> Tolak
                  </span>
                </div>
              </div>
            ) : (
              <div className="relative w-full sm:w-64">
                <Search
                  size={13}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] pointer-events-none"
                />
                <input
                  type="text"
                  placeholder="Cari user / role / gudang..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="neu-input w-full h-8 pl-8.5 pr-8 text-xs font-medium rounded-xl"
                />
                {userSearch && (
                  <button
                    type="button"
                    onClick={() => setUserSearch('')}
                    aria-label="Hapus pencarian"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Tab Content */}
          {activeTab === 'matrix' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[var(--neu-inset-bg)]/70 border-b border-[var(--neu-divider)]">
                    <th className="px-5 py-2.5 text-[10px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)] min-w-[220px]">
                      Modul / Fitur Sistem
                    </th>
                    <th className="px-3 py-2.5 text-[10px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)] w-24">
                      Kategori
                    </th>
                    {roles.map((r) => (
                      <th
                        key={r.roleId}
                        className={cn(
                          'px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider text-center min-w-[125px] transition-colors',
                          focusedRoleId === r.roleId
                            ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]'
                            : 'text-[var(--neu-text)]'
                        )}
                      >
                        <div className="inline-flex flex-col items-center">
                          <span className="font-bold">{r.name}</span>
                          <span className="text-[9px] font-mono font-normal text-[var(--neu-text-muted)] lowercase">
                            {r.roleId}
                          </span>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--neu-divider)]">
                  {[
                    ...visibleModules.map((item) => ({ ...item, isEdit: false })),
                    ...visibleEditPermissions.map((item, idx) => ({
                      ...item,
                      isEdit: true,
                      showDivider: idx === 0,
                    })),
                  ].map((item) => (
                    <React.Fragment key={item.id}>
                      {'showDivider' in item && item.showDivider && (
                        <tr className="bg-[var(--neu-inset-bg)]/55">
                          <td
                            colSpan={roles.length + 2}
                            className="px-5 py-2 text-[10px] font-extrabold uppercase tracking-wider text-[var(--neu-accent)]"
                          >
                            Izin Edit &amp; Aksi Fitur (Set apa saja yang boleh diubah selain Admin)
                          </td>
                        </tr>
                      )}
                      <tr className="hover:bg-[var(--neu-row-hover)] transition-colors">
                        <td className="px-5 py-2.5">
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <span className="font-semibold text-[var(--neu-text)] text-xs">
                              {item.name}
                            </span>
                            <span className="text-[10.5px] text-[var(--neu-text-muted)] truncate max-w-[340px]">
                              · {item.description}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={cn(
                              'text-[10px] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap',
                              item.isEdit
                                ? 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)]'
                                : 'text-[var(--neu-text-muted)] neu-inset-sm'
                            )}
                          >
                            {item.category}
                          </span>
                        </td>
                        {roles.map((r) => {
                          const isPermitted = r.permissions.includes(item.id);
                          const isAdminRole = r.roleId === 'admin';
                          const isColFocused = focusedRoleId === r.roleId;

                          return (
                            <td
                              key={r.roleId}
                              className={cn(
                                'px-4 py-2 text-center transition-colors',
                                isColFocused && 'bg-[var(--neu-accent-soft)]/30'
                              )}
                            >
                              {isAdminRole ? (
                                <div
                                  className="inline-flex items-center justify-center w-7 h-7 rounded-xl bg-[var(--neu-green-soft)] text-[var(--neu-green)]"
                                  title="Admin memiliki akses penuh secara permanen"
                                >
                                  <Lock size={12} strokeWidth={2.4} />
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleToggleMatrixPermission(r, item.id)}
                                  className={cn(
                                    'w-7 h-7 rounded-xl transition-all inline-flex items-center justify-center cursor-pointer hover:scale-105 active:scale-95',
                                    isPermitted
                                      ? 'bg-[var(--neu-green-bar)] text-white shadow-sm'
                                      : 'neu-inset-sm text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                                  )}
                                  title={`Klik untuk ${isPermitted ? 'mencabut' : 'memberikan'} izin ${item.name} untuk role ${r.name}`}
                                >
                                  {isPermitted ? (
                                    <Check size={14} strokeWidth={3} />
                                  ) : (
                                    <X size={13} strokeWidth={2.4} />
                                  )}
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[var(--neu-inset-bg)]/70 border-b border-[var(--neu-divider)]">
                    <th className="px-5 py-2.5 text-[10px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)]">
                      Username
                    </th>
                    <th className="px-5 py-2.5 text-[10px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)]">
                      Role Ditugaskan
                    </th>
                    <th className="px-5 py-2.5 text-[10px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)]">
                      Scope Gudang
                    </th>
                    <th className="px-5 py-2.5 text-[10px] font-bold uppercase tracking-wider text-right text-[var(--neu-text-muted)] w-32">
                      Tindakan
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--neu-divider)]">
                  {loading && users.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-10 text-center text-[var(--neu-text-muted)] text-xs">
                        Memuat daftar user...
                      </td>
                    </tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-10 text-center text-[var(--neu-text-muted)] text-xs">
                        Tidak ada user yang cocok.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const gudang = u.gudangId
                        ? GUDANG_LIST.find((g) => g.gudangId === u.gudangId)
                        : null;
                      const isSelf = u.userId === session?.user?.id;
                      const userRoleObj = roles.find((r) => r.roleId === u.role);

                      return (
                        <tr
                          key={u.userId}
                          className="hover:bg-[var(--neu-row-hover)] transition-colors"
                        >
                          <td className="px-5 py-2.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-[var(--neu-text)] text-xs">
                                {u.username}
                              </span>
                              {isSelf && (
                                <span className="text-[9px] font-bold text-[var(--neu-accent)] bg-[var(--neu-accent-soft)] px-2 py-0.5 rounded-full uppercase">
                                  Anda
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-2.5">
                            {userRoleObj ? (
                              <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--neu-text-secondary)] neu-inset-sm px-2.5 py-0.5 rounded-full">
                                <Shield size={10} className="text-[var(--neu-text-muted)]" />
                                {userRoleObj.name}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--neu-text-muted)] neu-inset-sm px-2.5 py-0.5 rounded-full">
                                {u.role}
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-2.5 font-medium">
                            {u.gudangId === null ? (
                              <span className="text-[var(--neu-text-muted)] italic text-[11px]">
                                Semua Gudang (Global)
                              </span>
                            ) : (
                              <span className="text-[var(--neu-text)] font-semibold text-[11.5px]">
                                {gudang ? `${gudang.name} (${gudang.prefix})` : `Gudang ${u.gudangId}`}
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-2.5 text-right">
                            {isSelf ? (
                              <span className="text-[10.5px] text-[var(--neu-text-muted)] italic">
                                Akun Anda
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setUserAssignmentModal({
                                    user: u,
                                    selectedRole: u.role,
                                    selectedGudang: u.gudangId ?? 1,
                                  })
                                }
                                className="neu-btn px-3 py-1 text-[11px] font-bold rounded-xl cursor-pointer"
                              >
                                Ubah Role
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* ─── Modal: Tambah Role Baru ─── */}
      <AnimatePresence>
        {createModalOpen && (
          <RoleFormModal
            title="Tambah Role Baru"
            onClose={() => setCreateModalOpen(false)}
            onSave={async (roleData) => {
              setSavingAction(true);
              try {
                const res = await fetch('/api/roles', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(roleData),
                });
                if (!res.ok) {
                  const err = await res.json().catch(() => ({}));
                  throw new Error(err.error || `HTTP ${res.status}`);
                }
                showBanner('ok', `Role "${roleData.name}" berhasil dibuat`);
                setCreateModalOpen(false);
                await loadData();
              } catch (e: unknown) {
                showBanner('err', e instanceof Error ? e.message : 'Gagal membuat role');
                throw e;
              } finally {
                setSavingAction(false);
              }
            }}
            saving={savingAction}
          />
        )}
      </AnimatePresence>

      {/* ─── Modal: Edit Role ─── */}
      <AnimatePresence>
        {editingRole && (
          <RoleFormModal
            title={`Edit Role: ${editingRole.name}`}
            initialData={editingRole}
            isEditing
            onClose={() => setEditingRole(null)}
            onSave={async (roleData) => {
              setSavingAction(true);
              try {
                const res = await fetch(`/api/roles/${editingRole.roleId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(roleData),
                });
                if (!res.ok) {
                  const err = await res.json().catch(() => ({}));
                  throw new Error(err.error || `HTTP ${res.status}`);
                }
                showBanner('ok', `Role "${roleData.name}" berhasil diperbarui`);
                setEditingRole(null);
                await loadData();
              } catch (e: unknown) {
                showBanner('err', e instanceof Error ? e.message : 'Gagal memperbarui role');
                throw e;
              } finally {
                setSavingAction(false);
              }
            }}
            saving={savingAction}
          />
        )}
      </AnimatePresence>

      {/* ─── Modal: Ubah Role User ─── */}
      <AnimatePresence>
        {userAssignmentModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
              onClick={() => setUserAssignmentModal(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.18, ease: EASE }}
              className="relative neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] max-w-sm w-full overflow-hidden z-10"
            >
              <div className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--neu-text)]">
                  Ubah Role: {userAssignmentModal.user.username}
                </h3>
                <button
                  type="button"
                  onClick={() => setUserAssignmentModal(null)}
                  className="neu-btn p-1.5 rounded-xl text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="p-5 space-y-3.5">
                <div>
                  <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider block mb-1.5">
                    Pilih Role
                  </label>
                  <select
                    value={userAssignmentModal.selectedRole}
                    onChange={(e) => {
                      const newRole = e.target.value;
                      const roleObj = roles.find((r) => r.roleId === newRole);
                      let defaultGudang: number | null = null;
                      if (roleObj?.scope === 'gudang') {
                        defaultGudang = userAssignmentModal.selectedGudang ?? 1;
                      } else if (roleObj?.scope === 'merger') {
                        defaultGudang =
                          roleObj.gudangIds?.[0] ?? userAssignmentModal.selectedGudang ?? 1;
                      }
                      setUserAssignmentModal({
                        ...userAssignmentModal,
                        selectedRole: newRole,
                        selectedGudang: defaultGudang,
                      });
                    }}
                    className="neu-input w-full h-9 text-xs font-semibold rounded-xl px-3 cursor-pointer"
                  >
                    {roles.map((r) => (
                      <option key={r.roleId} value={r.roleId}>
                        {r.name} (
                        {r.scope === 'global'
                          ? 'Global'
                          : r.scope === 'merger'
                            ? `Merger: ${r.gudangIds?.join(',') || '-'}`
                            : 'Per-Gudang'}
                        )
                      </option>
                    ))}
                  </select>
                </div>

                {/* Show Gudang dropdown if the selected role is per-gudang or merger */}
                {(() => {
                  const targetRole = roles.find(
                    (r) => r.roleId === userAssignmentModal.selectedRole
                  );
                  const isPerGudang = targetRole
                    ? targetRole.scope === 'gudang'
                    : userAssignmentModal.selectedRole === 'user';
                  const isMerger = targetRole?.scope === 'merger';

                  if (!isPerGudang && !isMerger) return null;

                  const optionsList =
                    isMerger && targetRole?.gudangIds && targetRole.gudangIds.length > 0
                      ? GUDANG_LIST.filter((g) => targetRole.gudangIds!.includes(g.gudangId))
                      : GUDANG_LIST;

                  return (
                    <div>
                      <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider block mb-1.5">
                        {isMerger ? 'Gudang Utama PIC (Dari Grup Merger)' : 'Gudang Penugasan'}
                      </label>
                      <select
                        value={userAssignmentModal.selectedGudang ?? (optionsList[0]?.gudangId ?? 1)}
                        onChange={(e) =>
                          setUserAssignmentModal({
                            ...userAssignmentModal,
                            selectedGudang: parseInt(e.target.value, 10),
                          })
                        }
                        className="neu-input w-full h-9 text-xs font-semibold rounded-xl px-3 cursor-pointer"
                      >
                        {optionsList.map((g) => (
                          <option key={g.gudangId} value={g.gudangId}>
                            {g.name} ({g.prefix})
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })()}
              </div>

              <div className="px-5 py-3.5 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setUserAssignmentModal(null)}
                  className="neu-btn px-3.5 h-8.5 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveUserAssignment}
                  disabled={savingAction}
                  className="neu-btn-primary px-4 h-8.5 text-xs font-bold rounded-xl disabled:opacity-50 cursor-pointer"
                >
                  {savingAction ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── Modal Form Component for Create / Edit Role ───
interface RoleFormModalProps {
  title: string;
  initialData?: RoleConfigItem;
  isEditing?: boolean;
  onClose: () => void;
  onSave: (data: {
    roleId?: string;
    name: string;
    description: string;
    color: string;
    scope: 'global' | 'gudang' | 'merger';
    gudangIds?: number[];
    permissions: string[];
  }) => Promise<void>;
  saving: boolean;
}

const RoleFormModal: React.FC<RoleFormModalProps> = ({
  title,
  initialData,
  isEditing = false,
  onClose,
  onSave,
  saving,
}) => {
  const [roleId, setRoleId] = useState(initialData?.roleId || '');
  const [name, setName] = useState(initialData?.name || '');
  const [description, setDescription] = useState(initialData?.description || '');
  const [color, setColor] = useState(initialData?.color || 'bg-indigo-500');
  const [scope, setScope] = useState<'global' | 'gudang' | 'merger'>(
    initialData?.scope || 'gudang'
  );
  const [gudangIds, setGudangIds] = useState<number[]>(initialData?.gudangIds || []);
  const [permissions, setPermissions] = useState<string[]>(initialData?.permissions || []);
  const [error, setError] = useState<string | null>(null);

  const isSystemAdmin = initialData?.roleId === 'admin';

  const togglePermission = (modId: string) => {
    if (isSystemAdmin && ['admin-roles', 'admin-users'].includes(modId)) return;
    setPermissions((prev) =>
      prev.includes(modId) ? prev.filter((p) => p !== modId) : [...prev, modId]
    );
  };

  const modulePermCount = permissions.filter((p) => MODULE_ID_SET.has(p)).length;
  const editPermCount = permissions.filter((p) => EDIT_ID_SET.has(p)).length;

  const handleSelectAll = () => {
    setPermissions((prev) => Array.from(new Set([...prev, ...APP_MODULES.map((m) => m.id)])));
  };

  const handleDeselectAll = () => {
    if (isSystemAdmin) {
      setPermissions((prev) => Array.from(new Set([...prev.filter((p) => EDIT_ID_SET.has(p)), 'admin-roles', 'admin-users'])));
    } else {
      setPermissions((prev) => prev.filter((p) => EDIT_ID_SET.has(p)));
    }
  };

  const handleSelectAllEdits = () => {
    setPermissions((prev) => Array.from(new Set([...prev, ...EDIT_PERMISSIONS.map((p) => p.id)])));
  };

  const handleDeselectAllEdits = () => {
    setPermissions((prev) => prev.filter((p) => MODULE_ID_SET.has(p)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isEditing && !roleId.trim()) {
      setError('Role ID wajib diisi');
      return;
    }
    if (!name.trim()) {
      setError('Nama Role wajib diisi');
      return;
    }
    if (scope === 'merger' && (!gudangIds || gudangIds.length === 0)) {
      setError('Pilih minimal 1 gudang untuk role merger');
      return;
    }

    try {
      await onSave({
        roleId: isEditing ? undefined : roleId.trim().toLowerCase().replace(/\s+/g, '_'),
        name: name.trim(),
        description: description.trim(),
        color,
        scope,
        gudangIds: scope === 'merger' ? gudangIds : [],
        permissions,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <motion.form
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.18, ease: EASE }}
        onSubmit={handleSubmit}
        className="relative neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] max-w-lg w-full max-h-[90vh] flex flex-col z-10 overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[var(--neu-divider)] flex items-center justify-between shrink-0">
          <h3 className="text-sm font-bold text-[var(--neu-text)] tracking-tight">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="neu-btn p-1.5 rounded-xl text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="flex items-center gap-2 p-2.5 bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 text-[var(--neu-red)] text-xs font-semibold rounded-xl">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!isEditing && (
            <div>
              <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider block mb-1.5">
                Role ID (Slug unik tanpa spasi)
              </label>
              <input
                type="text"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '_'))}
                placeholder="contoh: supervisor_qc atau auditor"
                className="neu-input w-full text-xs font-mono rounded-xl px-3 py-2"
                required
              />
            </div>
          )}

          <div>
            <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider block mb-1.5">
              Nama Role
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="contoh: Supervisor QC / Internal Auditor"
              className="neu-input w-full text-xs font-semibold rounded-xl px-3 py-2"
              required
            />
          </div>

          <div>
            <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider block mb-1.5">
              Deskripsi Singkat
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Deskripsi tugas dan batasan role ini..."
              className="neu-input w-full text-xs rounded-xl px-3 py-2 resize-none"
            />
          </div>

          <div>
            <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider block mb-1.5">
              Scope Batasan Akses
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={isSystemAdmin}
                onClick={() => setScope('gudang')}
                className={cn(
                  'px-2 py-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer',
                  scope === 'gudang'
                    ? 'neu-card ring-1 ring-[var(--neu-accent-border)] text-[var(--neu-accent)]'
                    : 'neu-inset-sm text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                )}
              >
                <Building2 size={12} />
                Per-Gudang
              </button>
              <button
                type="button"
                disabled={isSystemAdmin}
                onClick={() => setScope('merger')}
                className={cn(
                  'px-2 py-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer',
                  scope === 'merger'
                    ? 'neu-card ring-1 ring-[var(--neu-accent-border)] text-[var(--neu-accent)]'
                    : 'neu-inset-sm text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                )}
              >
                <Layers size={12} />
                Merger Multi
              </button>
              <button
                type="button"
                onClick={() => setScope('global')}
                className={cn(
                  'px-2 py-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer',
                  scope === 'global'
                    ? 'neu-card ring-1 ring-[var(--neu-purple)]/35 text-[var(--neu-purple)]'
                    : 'neu-inset-sm text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                )}
              >
                <Globe size={12} />
                Global
              </button>
            </div>
            {scope === 'merger' && (
              <div className="mt-2.5 p-3 neu-inset-sm rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-[var(--neu-accent)] uppercase tracking-wider">
                    Gudang Terhubung ({gudangIds.length} dipilih)
                  </span>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setGudangIds([10, 11, 12])}
                      className="font-bold text-[var(--neu-accent)] hover:underline cursor-pointer"
                    >
                      10, 11, 12
                    </button>
                    <span className="text-[var(--neu-text-muted)]">•</span>
                    <button
                      type="button"
                      onClick={() => setGudangIds(GUDANG_LIST.map((g) => g.gudangId))}
                      className="font-bold text-[var(--neu-accent)] hover:underline cursor-pointer"
                    >
                      Semua
                    </button>
                    <span className="text-[var(--neu-text-muted)]">•</span>
                    <button
                      type="button"
                      onClick={() => setGudangIds([])}
                      className="font-bold text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {GUDANG_LIST.map((g) => {
                    const isSelected = gudangIds.includes(g.gudangId);
                    return (
                      <button
                        key={g.gudangId}
                        type="button"
                        onClick={() => {
                          setGudangIds((prev) =>
                            prev.includes(g.gudangId)
                              ? prev.filter((id) => id !== g.gudangId)
                              : [...prev, g.gudangId].sort((a, b) => a - b)
                          );
                        }}
                        className={cn(
                          'py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer',
                          isSelected
                            ? 'neu-btn-primary'
                            : 'neu-btn text-[var(--neu-text-secondary)]'
                        )}
                      >
                        G{g.gudangId}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-[var(--neu-text-muted)] leading-tight">
                  User dengan role ini upload 1x mencakup semua gudang di atas, dan dapat memfilter per-gudang di dashboard.
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider block mb-1.5">
              Warna Identitas Badge
            </label>
            <div className="flex items-center gap-2.5">
              {COLOR_OPTIONS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setColor(c.id)}
                  className={cn(
                    'w-6 h-6 rounded-full transition-transform cursor-pointer',
                    c.id,
                    color === c.id
                      ? 'ring-2 ring-offset-2 ring-offset-[var(--neu-surface)] ring-[var(--neu-accent)] scale-110'
                      : 'hover:scale-105 opacity-80'
                  )}
                  title={c.label}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                Izin Akses Modul ({modulePermCount} dari {APP_MODULES.length})
              </label>
              <div className="space-x-2 text-[10.5px]">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="font-semibold text-[var(--neu-accent)] hover:underline cursor-pointer"
                >
                  Pilih Semua
                </button>
                <span className="text-[var(--neu-divider)]">|</span>
                <button
                  type="button"
                  onClick={handleDeselectAll}
                  className="font-semibold text-[var(--neu-text-muted)] hover:underline cursor-pointer"
                >
                  Hapus Semua
                </button>
              </div>
            </div>

            <div className="neu-inset-sm rounded-xl divide-y divide-[var(--neu-divider)] max-h-44 overflow-y-auto">
              {APP_MODULES.map((mod) => {
                const checked = permissions.includes(mod.id);
                return (
                  <label
                    key={mod.id}
                    className="flex items-center justify-between px-3 py-2 hover:bg-[var(--neu-row-hover)] cursor-pointer select-none text-xs transition-colors"
                  >
                    <div>
                      <span className="font-semibold text-[var(--neu-text)] block text-[11.5px]">
                        {mod.name}
                      </span>
                      <span className="text-[9.5px] text-[var(--neu-text-muted)] block">
                        {mod.category}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePermission(mod.id)}
                      className="w-4 h-4 accent-[var(--neu-accent)] rounded cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                Izin Edit Fitur ({editPermCount} dari {EDIT_PERMISSIONS.length})
              </label>
              <div className="space-x-2 text-[10.5px]">
                <button
                  type="button"
                  onClick={handleSelectAllEdits}
                  className="font-semibold text-[var(--neu-accent)] hover:underline cursor-pointer"
                >
                  Pilih Semua
                </button>
                <span className="text-[var(--neu-divider)]">|</span>
                <button
                  type="button"
                  onClick={handleDeselectAllEdits}
                  className="font-semibold text-[var(--neu-text-muted)] hover:underline cursor-pointer"
                >
                  Admin Saja
                </button>
              </div>
            </div>

            <div className="neu-inset-sm rounded-xl divide-y divide-[var(--neu-divider)] max-h-44 overflow-y-auto">
              {EDIT_PERMISSIONS.map((perm) => {
                const checked = permissions.includes(perm.id);
                return (
                  <label
                    key={perm.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-[var(--neu-row-hover)] cursor-pointer select-none text-xs transition-colors"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--neu-text)] block text-[11.5px]">
                        {perm.name}
                      </span>
                      <span className="text-[9.5px] text-[var(--neu-text-muted)] block">
                        {perm.description}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePermission(perm.id)}
                      className="w-4 h-4 accent-[var(--neu-accent)] rounded cursor-pointer shrink-0"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="neu-btn px-3.5 h-8.5 text-xs font-semibold rounded-xl cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="neu-btn-primary px-4 h-8.5 text-xs font-bold rounded-xl disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Menyimpan...' : isEditing ? 'Simpan Perubahan' : 'Buat Role'}
          </button>
        </div>
      </motion.form>
    </div>
  );
};
