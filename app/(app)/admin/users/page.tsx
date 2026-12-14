'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Users,
  Plus,
  Trash2,
  Edit3,
  X,
  Shield,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Search,
  UserCheck,
  KeyRound,
  ChevronLeft,
} from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { GUDANG_LIST } from '@/lib/gudang';
import { RoleConfigItem } from '@/lib/roles';
import { cn } from '@/lib/utils';

interface UserRow {
  userId: string;
  username: string;
  role: string;
  gudangId: number | null;
  createdAt: string;
  updatedAt: string;
}

type FormMode = { kind: 'closed' } | { kind: 'create' } | { kind: 'edit'; user: UserRow };

const PASSWORD_MIN = 6;
const EASE = [0.23, 1, 0.32, 1] as const;

export default function AdminUsersPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleConfigItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<FormMode>({ kind: 'closed' });
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Auth gate
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
    } else if (status === 'authenticated' && session?.user?.role !== 'admin') {
      router.push('/');
    }
  }, [status, session, router]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [uRes, rRes] = await Promise.all([
        fetch('/api/users'),
        fetch('/api/roles'),
      ]);
      if (uRes.ok) setUsers(await uRes.json());
      if (rRes.ok) setRoles(await rRes.json());
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated' && session?.user?.role === 'admin') {
      load();
    }
  }, [status, session, load]);

  const filtered = useMemo(() => {
    if (!search) return users;
    const q = search.toLowerCase();
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        (u.gudangId
          ? GUDANG_LIST.find((g) => g.gudangId === u.gudangId)?.name.toLowerCase().includes(q)
          : false)
    );
  }, [users, search]);

  const showBanner = (kind: 'ok' | 'err', msg: string) => {
    setBanner({ kind, msg });
    setTimeout(() => setBanner(null), 3000);
  };

  const submitForm = async (data: {
    username: string;
    password?: string;
    role: string;
    gudangId: number | null;
  }) => {
    setSaving(true);
    try {
      if (form.kind === 'create') {
        const res = await fetch('/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `HTTP ${res.status}`);
        }
        showBanner('ok', `User "${data.username}" berhasil dibuat`);
      } else if (form.kind === 'edit') {
        const res = await fetch(`/api/users/${form.user.userId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `HTTP ${res.status}`);
        }
        showBanner('ok', `User "${data.username}" berhasil diperbarui`);
      }
      setForm({ kind: 'closed' });
      await load();
    } catch (e: unknown) {
      showBanner('err', e instanceof Error ? e.message : 'Gagal menyimpan user');
    } finally {
      setSaving(false);
    }
  };

  const deleteUser = async (u: UserRow) => {
    if (!confirm(`Hapus user "${u.username}"? Tindakan tidak dapat dibatalkan.`)) return;
    try {
      const res = await fetch(`/api/users/${u.userId}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      showBanner('ok', `User "${u.username}" dihapus`);
      await load();
    } catch (e: unknown) {
      showBanner('err', e instanceof Error ? e.message : 'Gagal menghapus user');
    }
  };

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
        icon={Users}
        title="Manajemen User"
        subtitle="Kelola akun untuk 14 gudang"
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
              {banner.kind === 'ok' ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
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
          onClick={() => setForm({ kind: 'create' })}
          className="neu-btn-primary h-8 inline-flex items-center gap-1.5 px-3.5 text-xs font-bold rounded-xl cursor-pointer"
        >
          <Plus size={13} />
          Tambah User
        </button>
      </PageHeader>

      <main className="max-w-[1600px] mx-auto px-3 sm:px-6 pt-5 space-y-5">
        <section className="neu-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--neu-divider)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center shrink-0">
                <UserCheck size={15} />
              </div>
              <div>
                <h2 className="text-xs font-bold text-[var(--neu-text)] uppercase tracking-wider">
                  Daftar User
                </h2>
                <p className="text-[10.5px] font-mono text-[var(--neu-text-muted)] mt-0.5">
                  {loading ? 'Memuat...' : `${filtered.length} dari ${users.length} user`}
                </p>
              </div>
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                size={13}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] pointer-events-none"
              />
              <input
                type="text"
                placeholder="Cari username / gudang..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="neu-input w-full h-8.5 pl-8.5 pr-8 text-xs font-medium rounded-xl"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[var(--neu-inset-bg)]/70 border-b border-[var(--neu-divider)]">
                  <th className="px-5 py-2.5 text-[10.5px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)]">
                    Username
                  </th>
                  <th className="px-4 py-2.5 text-[10.5px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)]">
                    Role
                  </th>
                  <th className="px-4 py-2.5 text-[10.5px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)]">
                    Gudang
                  </th>
                  <th className="px-4 py-2.5 text-[10.5px] font-bold uppercase tracking-wider text-left text-[var(--neu-text-muted)]">
                    Dibuat
                  </th>
                  <th className="px-5 py-2.5 text-[10.5px] font-bold uppercase tracking-wider text-right text-[var(--neu-text-muted)] w-24">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--neu-divider)]">
                {loading && users.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center">
                      <div className="inline-flex flex-col items-center gap-2 text-[var(--neu-text-muted)]">
                        <div className="w-5 h-5 border-2 border-[var(--neu-accent-soft)] border-t-[var(--neu-accent)] rounded-full animate-spin" />
                        <span className="text-xs font-medium">Memuat user...</span>
                      </div>
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-xs text-[var(--neu-text-muted)] font-medium">
                      {users.length === 0 ? 'Belum ada user.' : 'Tidak ada user yang cocok.'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((u) => {
                    const gudang = u.gudangId
                      ? GUDANG_LIST.find((g) => g.gudangId === u.gudangId)
                      : null;
                    const isSelf = u.userId === session?.user?.id;
                    const roleObj = roles.find((r) => r.roleId === u.role);
                    return (
                      <tr
                        key={u.userId}
                        className="hover:bg-[var(--neu-row-hover)] transition-colors"
                      >
                        <td className="px-5 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="text-[12.5px] font-bold text-[var(--neu-text)] font-mono">
                              {u.username}
                            </span>
                            {isSelf && (
                              <span className="text-[9.5px] font-bold text-[var(--neu-accent)] bg-[var(--neu-accent-soft)] px-2 py-0.5 rounded-full uppercase">
                                Anda
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          {u.role === 'admin' ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[var(--neu-amber)] bg-[var(--neu-amber-soft)] px-2.5 py-0.5 rounded-full border border-[var(--neu-amber)]/25">
                              <ShieldCheck size={11} />
                              Admin
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[var(--neu-text-secondary)] neu-inset-sm px-2.5 py-0.5 rounded-full">
                              <Shield size={11} className="text-[var(--neu-text-muted)]" />
                              {roleObj ? roleObj.name : u.role}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-[var(--neu-text-secondary)]">
                          {gudang ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="font-mono text-[10.5px] font-bold text-[var(--neu-text-muted)]">
                                {gudang.prefix}
                              </span>
                              <span className="font-semibold text-[var(--neu-text)]">
                                {gudang.name}
                              </span>
                            </span>
                          ) : (
                            <span className="text-[var(--neu-text-muted)]">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] font-mono text-[var(--neu-text-muted)]">
                          {new Date(u.createdAt).toLocaleDateString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </td>
                        <td className="px-5 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setForm({ kind: 'edit', user: u })}
                              className="p-1.5 text-[var(--neu-accent)] hover:bg-[var(--neu-accent-soft)] rounded-lg transition-colors cursor-pointer"
                              title="Edit user"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteUser(u)}
                              disabled={isSelf}
                              className="p-1.5 text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)] rounded-lg transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                              title={isSelf ? 'Tidak bisa hapus akun sendiri' : 'Hapus user'}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <AnimatePresence>
        {form.kind !== 'closed' && (
          <UserForm
            mode={form}
            roles={roles}
            onClose={() => setForm({ kind: 'closed' })}
            onSubmit={submitForm}
            saving={saving}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

interface UserFormProps {
  mode: { kind: 'create' } | { kind: 'edit'; user: UserRow };
  roles: RoleConfigItem[];
  onClose: () => void;
  onSubmit: (data: {
    username: string;
    password?: string;
    role: string;
    gudangId: number | null;
  }) => Promise<void>;
  saving: boolean;
}

const UserForm: React.FC<UserFormProps> = ({ mode, roles, onClose, onSubmit, saving }) => {
  const isEdit = mode.kind === 'edit';
  const [username, setUsername] = useState(mode.kind === 'edit' ? mode.user.username : '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<string>(
    mode.kind === 'edit' ? mode.user.role : roles[0]?.roleId || 'user'
  );
  const [gudangId, setGudangId] = useState<number | null>(
    mode.kind === 'edit' ? mode.user.gudangId : 1
  );
  const [error, setError] = useState<string | null>(null);

  const selectedRoleObj = roles.find((r) => r.roleId === role);
  const isPerGudang = selectedRoleObj ? selectedRoleObj.scope === 'gudang' : role === 'user';

  const handleRoleChange = (newRole: string) => {
    setRole(newRole);
    const rObj = roles.find((r) => r.roleId === newRole);
    if (rObj?.scope === 'global' || newRole === 'admin') {
      setGudangId(null);
    } else if (gudangId === null) {
      setGudangId(1);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim()) {
      setError('Username wajib diisi');
      return;
    }
    if (!isEdit && !password) {
      setError('Password wajib diisi untuk user baru');
      return;
    }
    if (password && password.length < PASSWORD_MIN) {
      setError(`Password minimal ${PASSWORD_MIN} karakter`);
      return;
    }
    if (isPerGudang && (gudangId === null || gudangId < 1 || gudangId > 14)) {
      setError('User role per-gudang harus terikat ke gudang 1-14');
      return;
    }
    const payload: {
      username: string;
      password?: string;
      role: string;
      gudangId: number | null;
    } = { username: username.trim(), role, gudangId: isPerGudang ? gudangId : null };
    if (password) payload.password = password;
    onSubmit(payload).catch((err: unknown) =>
      setError(err instanceof Error ? err.message : 'Gagal menyimpan user')
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <motion.form
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.18, ease: EASE }}
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] w-full max-w-md overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[var(--neu-divider)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center">
              {isEdit ? <Edit3 size={14} /> : <Plus size={14} />}
            </div>
            <h2 className="text-sm font-bold text-[var(--neu-text)] tracking-tight">
              {isEdit ? `Edit User: ${mode.user.username}` : 'Tambah User Baru'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="neu-btn p-1.5 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] rounded-xl cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3.5">
          <Field label="Username">
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
              className="neu-input w-full h-9 px-3 text-sm font-mono rounded-xl"
              placeholder="contoh: gudang5 atau admin2"
            />
          </Field>

          <Field label={isEdit ? 'Password Baru (kosongkan jika tidak diubah)' : 'Password'}>
            <div className="relative">
              <KeyRound
                size={13}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] pointer-events-none"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                className="neu-input w-full h-9 pl-8.5 pr-3 text-sm font-mono rounded-xl"
                placeholder={isEdit ? '••••••' : 'Min. 6 karakter'}
              />
            </div>
          </Field>

          <Field label="Role">
            <select
              value={role}
              onChange={(e) => handleRoleChange(e.target.value)}
              className="neu-input w-full h-9 px-3 text-xs font-semibold rounded-xl cursor-pointer"
            >
              {roles.length > 0 ? (
                roles.map((r) => (
                  <option key={r.roleId} value={r.roleId}>
                    {r.name} ({r.scope === 'global' ? 'Global' : 'Per-Gudang'})
                  </option>
                ))
              ) : (
                <>
                  <option value="user">Operator Gudang (Per-Gudang)</option>
                  <option value="admin">Administrator (Global)</option>
                </>
              )}
            </select>
          </Field>

          {isPerGudang && (
            <Field label="Gudang Penugasan">
              <select
                value={gudangId ?? ''}
                onChange={(e) => setGudangId(Number(e.target.value))}
                className="neu-input w-full h-9 px-3 text-xs font-semibold rounded-xl cursor-pointer"
              >
                {GUDANG_LIST.map((g) => (
                  <option key={g.gudangId} value={g.gudangId}>
                    {g.name} ({g.prefix})
                  </option>
                ))}
              </select>
            </Field>
          )}

          {error && (
            <div className="flex items-center gap-2 px-3 py-2 text-[11px] font-semibold text-[var(--neu-red)] bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 rounded-xl">
              <AlertCircle size={13} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="neu-btn px-3.5 h-9 text-xs font-semibold rounded-xl cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="neu-btn-primary px-4 h-9 text-xs font-bold rounded-xl disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Menyimpan...' : isEdit ? 'Simpan' : 'Buat User'}
          </button>
        </div>
      </motion.form>
    </motion.div>
  );
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <label className="block text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider mb-1.5">
      {label}
    </label>
    {children}
  </div>
);
