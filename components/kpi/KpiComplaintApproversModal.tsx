'use client';

import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Loader2, X } from 'lucide-react';
import { GUDANG_LIST } from '@/lib/gudang';
import { cn } from '@/lib/utils';
import { parseApiJson } from './kpi-ui-helpers';

interface SpvApproverUser {
  username: string;
  role: string;
  roleName: string;
  roleScope: 'global' | 'gudang' | 'merger';
  gudangId: number | null;
  mergerGudangIds: number[];
}

interface ApproversResponse {
  users: SpvApproverUser[];
  mappings: Record<string, number[]>;
  error?: string;
}

interface KpiComplaintApproversModalProps {
  onClose: () => void;
  onSaved: () => void;
}

const ALL_GUDANG_IDS = GUDANG_LIST.map((g) => g.gudangId);

function findKeyCaseInsensitive(map: Record<string, number[]>, username: string): string | null {
  const target = username.trim().toLowerCase();
  for (const k of Object.keys(map)) {
    if (k.trim().toLowerCase() === target) return k;
  }
  return null;
}

function getEffectiveHint(user: SpvApproverUser, hasExplicit: boolean): string {
  if (hasExplicit) return 'Mapping khusus';
  if (user.roleScope === 'global') return 'Global · wajib diatur';
  if (user.roleScope === 'merger') {
    return user.mergerGudangIds.length > 0
      ? `Ikut role: G${user.mergerGudangIds.join(', G')}`
      : 'Ikut role merger (kosong)';
  }
  return user.gudangId ? `Ikut role: G${user.gudangId}` : 'Ikut role (tanpa gudang)';
}

export const KpiComplaintApproversModal: React.FC<KpiComplaintApproversModalProps> = ({
  onClose,
  onSaved,
}) => {
  const [users, setUsers] = useState<SpvApproverUser[]>([]);
  const [mappings, setMappings] = useState<Record<string, number[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/kpi/complaints/approvers', { cache: 'no-store' });
        const json = await parseApiJson<ApproversResponse>(res);
        if (!res.ok) throw new Error(json.error || 'Gagal memuat daftar SPV.');
        if (!cancelled) {
          setUsers(json.users ?? []);
          setMappings(json.mappings ?? {});
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat daftar SPV.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const getSelectedIds = (user: SpvApproverUser): { ids: number[]; hasExplicit: boolean } => {
    const key = findKeyCaseInsensitive(mappings, user.username);
    if (key !== null) {
      return { ids: mappings[key], hasExplicit: true };
    }
    if (user.roleScope === 'merger') return { ids: user.mergerGudangIds, hasExplicit: false };
    if (user.roleScope === 'gudang' && user.gudangId) {
      return { ids: [user.gudangId], hasExplicit: false };
    }
    return { ids: [], hasExplicit: false };
  };

  const setUserGudangs = (username: string, nextIds: number[]) => {
    const sorted = Array.from(new Set(nextIds)).sort((a, b) => a - b);
    setMappings((prev) => {
      const next = { ...prev };
      const existingKey = findKeyCaseInsensitive(next, username);
      if (existingKey && existingKey !== username) delete next[existingKey];
      next[username] = sorted;
      return next;
    });
  };

  const toggleGudang = (user: SpvApproverUser, gudangId: number) => {
    const { ids } = getSelectedIds(user);
    const next = ids.includes(gudangId)
      ? ids.filter((id) => id !== gudangId)
      : [...ids, gudangId];
    setUserGudangs(user.username, next);
  };

  const handleResetToRole = (username: string) => {
    setMappings((prev) => {
      const next = { ...prev };
      const existingKey = findKeyCaseInsensitive(next, username);
      if (existingKey) delete next[existingKey];
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/kpi/complaints/approvers', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mappings }),
      });
      const json = await parseApiJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) throw new Error(json.error || 'Gagal menyimpan pengaturan gudang SPV.');
      onSaved();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan gudang SPV.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
        onClick={() => {
          if (!saving) onClose();
        }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="spv-approvers-title"
        className="relative z-10 w-full max-w-2xl max-h-[85vh] flex flex-col neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[var(--neu-divider)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 id="spv-approvers-title" className="text-sm font-bold tracking-tight">
              Gudang Approval per SPV
            </h3>
            <p className="text-[11px] text-[var(--neu-text-muted)] mt-0.5">
              Admin tetap global. Akun SPV non-admin hanya bisa approve gudang yang dicentang.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Tutup pengaturan gudang SPV"
            className="neu-btn h-8 w-8 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-3">
          {errorMsg && (
            <div className="flex items-center gap-2 p-2.5 rounded-xl bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 text-[var(--neu-red)] text-xs font-semibold">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--neu-text-muted)]">
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              <span>Memuat akun SPV...</span>
            </div>
          ) : users.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--neu-text-muted)]">
              Belum ada akun non-admin dengan izin <code className="font-mono">kpi:edit-tabs</code>.
              Assign akun ke role SPV di <strong>Admin › Users</strong>.
            </p>
          ) : (
            users.map((u) => {
              const { ids, hasExplicit } = getSelectedIds(u);
              return (
                <div
                  key={u.username}
                  className="p-3.5 rounded-xl neu-inset-sm space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[var(--neu-text)]">
                          {u.username}
                        </span>
                        <span className="text-[10.5px] font-medium text-[var(--neu-text-muted)]">
                          {u.roleName}
                        </span>
                      </div>
                      <p className="text-[10.5px] text-[var(--neu-text-muted)] mt-0.5">
                        {getEffectiveHint(u, hasExplicit)}
                        {ids.length > 0 ? ` · ${ids.length} gudang aktif` : ' · belum ada akses approval'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-[10.5px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setUserGudangs(u.username, ALL_GUDANG_IDS)}
                        className="text-[var(--neu-accent)] hover:underline cursor-pointer"
                      >
                        Semua
                      </button>
                      <span className="text-[var(--neu-text-muted)]">·</span>
                      <button
                        type="button"
                        onClick={() => setUserGudangs(u.username, [])}
                        className="text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:underline cursor-pointer"
                      >
                        Kosongkan
                      </button>
                      {hasExplicit && u.roleScope !== 'global' && (
                        <>
                          <span className="text-[var(--neu-text-muted)]">·</span>
                          <button
                            type="button"
                            onClick={() => handleResetToRole(u.username)}
                            className="text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] hover:underline cursor-pointer"
                          >
                            Ikut Role
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {GUDANG_LIST.map((g) => {
                      const active = ids.includes(g.gudangId);
                      return (
                        <button
                          key={g.gudangId}
                          type="button"
                          onClick={() => toggleGudang(u, g.gudangId)}
                          aria-pressed={active}
                          title={`${g.name} (${g.prefix})`}
                          className={cn(
                            'h-7 rounded-lg text-[11px] font-bold transition-all cursor-pointer',
                            active
                              ? 'neu-btn-primary'
                              : 'neu-btn text-[var(--neu-text-secondary)]'
                          )}
                        >
                          G{g.gudangId}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--neu-divider)] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="neu-btn h-8 px-3 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={loading || saving || users.length === 0}
            className="neu-btn-primary h-8 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {saving ? (
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            ) : (
              <Check size={12} aria-hidden="true" />
            )}
            <span>Simpan</span>
          </button>
        </div>
      </div>
    </div>
  );
};
