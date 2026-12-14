'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { motion } from 'framer-motion';
import {
  Settings as SettingsIcon,
  Save,
  RotateCcw,
  CheckCircle,
  Plus,
  Pen,
  Trash2,
  X,
  Factory,
  History,
  Bot,
  Activity,
  RefreshCw,
  Eye,
  EyeOff,
  AlertTriangle,
  Power,
  KeyRound,
  Users,
  ChevronRight,
  Warehouse,
  ArrowRightLeft,
  Boxes,
  Lock,
  UserCog,
  ShieldCheck,
} from 'lucide-react';
import type { SapMovementType, MovementGroup } from '@/lib/sap-mapping';
import { MOVEMENT_TYPES, MVT_STORAGE_KEY, saveCustomMovementTypes, loadDisabledMvtCodes, saveDisabledMvtCodes, loadCustomWcNames, saveCustomWcNames, loadDisabledWcCodes, saveDisabledWcCodes } from '@/lib/sap-mapping';
import { PageHeader } from '@/components/PageHeader';
import { SettingsModal } from '@/components/SettingsModal';
import { MasterKaryawanModalContent } from '@/components/settings/MasterKaryawanModalContent';
import { loadSlocExitMap, saveSlocExitMap, getGudangPrefix, loadPenampunganSlocs, savePenampunganSlocs } from '@/lib/gudang';
import { cn } from '@/lib/utils';
import {
  AI_PROVIDER_DEFAULTS,
  type AiHealthStatus,
  type AiProviderId,
  type PublicAiSettings,
} from '@/lib/ai-types';

const GUDANG_LIST = Array.from({ length: 14 }, (_, i) => `Gudang ${i + 1}`);

const DEFAULT_CAPACITIES: Record<string, number> = {
  'Gudang 1': 1095,
  'Gudang 2': 755,
  'Gudang 3': 580,
  'Gudang 4': 450,
  'Gudang 5': 450,
  'Gudang 6': 350,
  'Gudang 7': 350,
  'Gudang 8': 350,
  'Gudang 9': 350,
  'Gudang 10': 350,
  'Gudang 11': 860,
  'Gudang 12': 750,
  'Gudang 13': 354,
  'Gudang 14': 255,
};

const STORAGE_KEY = 'analytics_capacity';

const easeOut = [0.16, 1, 0.3, 1] as const;

export default function SettingsPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [capacities, setCapacities] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const isAdmin = session?.user?.role === 'admin';
  const userGudangId = session?.user?.gudangId;


  const [activeModal, setActiveModal] = useState<'capacity' | 'mvt' | 'wc' | 'sloc_exit' | 'penampungan' | 'password' | 'ai' | 'employees' | null>(null);

  // ─── Admin AI Settings & Health Monitor state ───
  const [aiConfig, setAiConfig] = useState<PublicAiSettings | null>(null);
  const [aiHealth, setAiHealth] = useState<AiHealthStatus | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiChecking, setAiChecking] = useState(false);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiProvider, setAiProvider] = useState<AiProviderId>('groq');
  const [aiModel, setAiModel] = useState(AI_PROVIDER_DEFAULTS.groq.defaultModel);
  const [aiBaseUrl, setAiBaseUrl] = useState(AI_PROVIDER_DEFAULTS.groq.baseUrl);
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiClearKey, setAiClearKey] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [showAiKey, setShowAiKey] = useState(false);

  const [customMvts, setCustomMvts] = useState<Record<string, SapMovementType>>({});
  const [disabledCodes, setDisabledCodes] = useState<Set<string>>(new Set());
  const [showForm, setShowForm] = useState(false);
  const [editCode, setEditCode] = useState<string | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formGroup, setFormGroup] = useState<MovementGroup>('Masuk');
  const [formColor, setFormColor] = useState('#22c55e');
  const [mvtSaved, setMvtSaved] = useState(false);

  const [wcNames, setWcNames] = useState<Record<string, string>>({});
  const [wcDisabled, setWcDisabled] = useState<Set<string>>(new Set());
  const [wcCodesFromData, setWcCodesFromData] = useState<string[]>([]);
  const [wcLoading, setWcLoading] = useState(false);
  const [showWcForm, setShowWcForm] = useState(false);
  const [wcFormCode, setWcFormCode] = useState('');
  const [wcFormName, setWcFormName] = useState('');
  const [editWcCode, setEditWcCode] = useState<string | null>(null);

  const [slocExitMap, setSlocExitMap] = useState<Record<number, string[]>>({});
  const [slocExitInput, setSlocExitInput] = useState('');
  const [slocExitGudang, setSlocExitGudang] = useState(13);

  const [penampunganSlocs, setPenampunganSlocs] = useState<string[]>([]);
  const [penampunganInput, setPenampunganInput] = useState('');

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login');
  }, [status, router]);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : {};
    const initial: Record<string, string> = {};
    GUDANG_LIST.forEach(g => {
      initial[g] = String(parsed[g] ?? DEFAULT_CAPACITIES[g] ?? '');
    });
    setCapacities(initial);
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem(MVT_STORAGE_KEY);
    if (stored) {
      try {
        setCustomMvts(JSON.parse(stored));
      } catch { /* ignore */ }
    }
    setDisabledCodes(loadDisabledMvtCodes());
    setWcNames(loadCustomWcNames());
    setWcDisabled(loadDisabledWcCodes());
    setSlocExitMap(loadSlocExitMap());
    setPenampunganSlocs(loadPenampunganSlocs());
  }, []);

  const syncAiFormFromConfig = (cfg: PublicAiSettings) => {
    setAiConfig(cfg);
    setAiProvider(cfg.provider);
    setAiModel(cfg.model);
    setAiBaseUrl(cfg.baseUrl);
    setAiEnabled(cfg.enabled);
    setAiClearKey(false);
  };

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setAiLoading(true);
    fetch('/api/admin/ai-settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.config) return;
        syncAiFormFromConfig(data.config);
        setAiHealth(data.health ?? data.config.lastCheck ?? null);
      })
      .catch(() => { /* ignore */ })
      .finally(() => {
        if (active) setAiLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const handleSelectAiProvider = (nextProvider: AiProviderId) => {
    const defaults = AI_PROVIDER_DEFAULTS[nextProvider];
    setAiProvider(nextProvider);
    setAiModel(defaults.defaultModel);
    setAiBaseUrl(defaults.baseUrl);
    setAiApiKey('');
    setAiClearKey(false);
    setAiError('');
  };

  const handleTestAi = async (useFormValues: boolean) => {
    setAiChecking(true);
    setAiError('');
    try {
      const payload = useFormValues
        ? {
            provider: aiProvider,
            model: aiModel,
            baseUrl: aiBaseUrl,
            apiKey: aiApiKey || undefined,
            clearApiKey: aiClearKey,
            enabled: aiEnabled,
          }
        : {};
      const res = await fetch('/api/admin/ai-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal mengecek status API AI');
      if (data.config) setAiConfig(data.config);
      if (data.health) setAiHealth(data.health);
    } catch (e: unknown) {
      setAiError(e instanceof Error ? e.message : 'Gagal menghubungi server');
    } finally {
      setAiChecking(false);
    }
  };

  const handleSaveAi = async () => {
    setAiSaving(true);
    setAiError('');
    try {
      const res = await fetch('/api/admin/ai-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: aiProvider,
          model: aiModel,
          baseUrl: aiBaseUrl,
          apiKey: aiApiKey || undefined,
          clearApiKey: aiClearKey,
          enabled: aiEnabled,
          testAfterSave: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan konfigurasi AI');
      if (data.config) syncAiFormFromConfig(data.config);
      if (data.health) setAiHealth(data.health);
      setAiApiKey('');
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e: unknown) {
      setAiError(e instanceof Error ? e.message : 'Gagal menyimpan pengaturan AI');
    } finally {
      setAiSaving(false);
    }
  };

  const getAiStatusMeta = () => {
    if (aiChecking) {
      return {
        label: 'Mengecek Koneksi...',
        pillClass: 'bg-[var(--neu-accent-soft)] text-[var(--neu-accent)] border-[var(--neu-accent-border)]',
        dotClass: 'bg-[var(--neu-accent)] animate-ping',
        bannerClass: 'bg-[var(--neu-accent-soft)] border-[var(--neu-accent-border)] text-[var(--neu-text)]',
      };
    }
    if (aiConfig && !aiConfig.enabled) {
      return {
        label: 'Dinonaktifkan',
        pillClass: 'bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] border-[var(--neu-amber)]/25',
        dotClass: 'bg-[var(--neu-amber-bar)]',
        bannerClass: 'bg-[var(--neu-amber-soft)] border-[var(--neu-amber)]/25 text-[var(--neu-text)]',
      };
    }
    if (!aiHealth) {
      return {
        label: aiLoading ? 'Memuat...' : 'Belum Dicek',
        pillClass: 'neu-inset-sm text-[var(--neu-text-muted)] border-transparent',
        dotClass: 'bg-[var(--neu-text-muted)]',
        bannerClass: 'neu-inset-sm border-transparent text-[var(--neu-text-secondary)]',
      };
    }
    if (aiHealth.ok) {
      return {
        label: aiHealth.latencyMs !== null ? `Online · ${aiHealth.latencyMs} ms` : 'Online',
        pillClass: 'bg-[var(--neu-green-soft)] text-[var(--neu-green)] border-[var(--neu-green)]/25',
        dotClass: 'bg-[var(--neu-green-bar)]',
        bannerClass: 'bg-[var(--neu-green-soft)] border-[var(--neu-green)]/25 text-[var(--neu-text)]',
      };
    }
    const statusLabelMap: Record<string, string> = {
      auth_error: 'Mati · Key Invalid',
      rate_limit: 'Limit / Kuota Habis',
      model_error: 'Model Error',
      timeout: 'Mati · Timeout',
      missing_key: 'Key Kosong',
      disabled: 'Dinonaktifkan',
      down: 'API Mati / Error',
    };
    return {
      label: statusLabelMap[aiHealth.status] || 'API Mati / Error',
      pillClass: 'bg-[var(--neu-red-soft)] text-[var(--neu-red)] border-[var(--neu-red)]/25',
      dotClass: 'bg-[var(--neu-red-bar)]',
      bannerClass: 'bg-[var(--neu-red-soft)] border-[var(--neu-red)]/25 text-[var(--neu-text)]',
    };
  };

  const aiStatusMeta = getAiStatusMeta();

  const handleSavePassword = async () => {
    if (!newPassword || newPassword.length < 6) {
      setPasswordError('Password minimal 6 karakter');
      return;
    }
    setSavingPassword(true);
    setPasswordError('');
    try {
      const res = await fetch(`/api/users/${session?.user?.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: newPassword })
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Gagal mengubah password');
      }
      setNewPassword('');
      setActiveModal(null);
      
      // Trigger saved notification
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e: unknown) {
      setPasswordError(e instanceof Error ? e.message : 'Gagal mengubah password');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSave = () => {
    const toStore: Record<string, number> = {};
    GUDANG_LIST.forEach(g => {
      const v = parseFloat(capacities[g]);
      if (!isNaN(v) && v > 0) toStore[g] = v;
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleReset = () => {
    const initial: Record<string, string> = {};
    GUDANG_LIST.forEach(g => {
      initial[g] = String(DEFAULT_CAPACITIES[g] ?? '');
    });
    setCapacities(initial);
    localStorage.removeItem(STORAGE_KEY);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleAddMvt = () => {
    if (!formCode.trim() || !formDesc.trim()) return;
    const updated = {
      ...customMvts,
      [formCode.trim()]: {
        code: formCode.trim(),
        description: formDesc.trim(),
        group: formGroup,
        color: formColor,
      },
    };
    saveCustomMovementTypes(updated);
    setCustomMvts(updated);
    resetForm();
    setMvtSaved(true);
    setTimeout(() => setMvtSaved(false), 2000);
  };

  const handleEditMvt = (code: string) => {
    const mvt = customMvts[code];
    if (!mvt) return;
    setFormCode(code);
    setFormDesc(mvt.description);
    setFormGroup(mvt.group);
    setFormColor(mvt.color);
    setEditCode(code);
    setShowForm(true);
  };

  const handleUpdateMvt = () => {
    if (!editCode || !formDesc.trim()) return;
    const updated = { ...customMvts };
    if (editCode !== formCode.trim()) {
      delete updated[editCode];
    }
    updated[formCode.trim()] = {
      code: formCode.trim(),
      description: formDesc.trim(),
      group: formGroup,
      color: formColor,
    };
    saveCustomMovementTypes(updated);
    setCustomMvts(updated);
    resetForm();
    setMvtSaved(true);
    setTimeout(() => setMvtSaved(false), 2000);
  };

  const handleDeleteMvt = (code: string) => {
    const updated = { ...customMvts };
    delete updated[code];
    saveCustomMovementTypes(updated);
    setCustomMvts(updated);
  };

  const resetForm = () => {
    setShowForm(false);
    setEditCode(null);
    setFormCode('');
    setFormDesc('');
    setFormGroup('Masuk');
    setFormColor('#22c55e');
  };

  const handleToggleMvt = (code: string) => {
    const next = new Set(disabledCodes);
    if (next.has(code)) {
      next.delete(code);
    } else {
      next.add(code);
    }
    setDisabledCodes(next);
    saveDisabledMvtCodes(next);
  };

  const handleAddWc = () => {
    if (!wcFormCode.trim() || !wcFormName.trim()) return;
    const updated = { ...wcNames, [wcFormCode.trim()]: wcFormName.trim() };
    saveCustomWcNames(updated);
    setWcNames(updated);
    resetWcForm();
  };

  const handleEditWc = (code: string) => {
    setWcFormCode(code);
    setWcFormName(wcNames[code] || code);
    setEditWcCode(code);
    setShowWcForm(true);
  };

  const handleUpdateWc = () => {
    if (!editWcCode || !wcFormName.trim()) return;
    const updated = { ...wcNames };
    if (editWcCode !== wcFormCode.trim()) {
      delete updated[editWcCode];
      const wcDisabledNext = new Set(wcDisabled);
      if (wcDisabledNext.has(editWcCode)) {
        wcDisabledNext.delete(editWcCode);
        wcDisabledNext.add(wcFormCode.trim());
      }
      setWcDisabled(wcDisabledNext);
      saveDisabledWcCodes(wcDisabledNext);
    }
    updated[wcFormCode.trim()] = wcFormName.trim();
    saveCustomWcNames(updated);
    setWcNames(updated);
    resetWcForm();
  };

  const handleDeleteWc = (code: string) => {
    const updated = { ...wcNames };
    delete updated[code];
    saveCustomWcNames(updated);
    setWcNames(updated);
    const wcDisabledNext = new Set(wcDisabled);
    wcDisabledNext.delete(code);
    setWcDisabled(wcDisabledNext);
    saveDisabledWcCodes(wcDisabledNext);
  };

  const handleToggleWc = (code: string) => {
    const next = new Set(wcDisabled);
    if (next.has(code)) {
      next.delete(code);
    } else {
      next.add(code);
    }
    setWcDisabled(next);
    saveDisabledWcCodes(next);
  };

  const resetWcForm = () => {
    setShowWcForm(false);
    setEditWcCode(null);
    setWcFormCode('');
    setWcFormName('');
  };

  const fetchWcFromData = async () => {
    setWcLoading(true);
    try {
      const listRes = await fetch('/api/reports');
      if (!listRes.ok) return;
      const list = await listRes.json();
      if (list.length === 0) return;
      const latestId = list[0].reportSessionId;
      const dataRes = await fetch(`/api/reports/${latestId}?detail=true`);
      if (!dataRes.ok) return;
      const data = await dataRes.json();
      const codes = new Set<string>();
      let hasEmpty = false;
      (data.movements || []).forEach((m: { workCenter?: string | null }) => {
        if (m.workCenter) {
          codes.add(m.workCenter);
        } else {
          hasEmpty = true;
        }
      });
      if (hasEmpty) codes.add('UNASSIGNED');
      setWcCodesFromData(Array.from(codes).sort());
    } catch {
      // silent
    } finally {
      setWcLoading(false);
    }
  };

  const allWcEntries = React.useMemo(() => {
    const map = new Map<string, string>();
    wcCodesFromData.forEach(code => {
      map.set(code, wcNames[code] || code);
    });
    Object.entries(wcNames).forEach(([code, name]) => {
      if (!map.has(code)) map.set(code, name);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [wcCodesFromData, wcNames]);

  const allMvts = { ...MOVEMENT_TYPES, ...customMvts };

  const customCapCount = GUDANG_LIST.filter(g => {
    const val = parseFloat(capacities[g]);
    return !isNaN(val) && val !== (DEFAULT_CAPACITIES[g] ?? 0);
  }).length;

  const exitSlocCount = Object.entries(slocExitMap)
    .filter(([gid]) => isAdmin || Number(gid) === userGudangId)
    .reduce((acc, [, codes]) => acc + codes.length, 0);

  const penampunganCount = penampunganSlocs.filter(
    code => isAdmin || !userGudangId || code.startsWith(getGudangPrefix(userGudangId))
  ).length;

  const mvtCount = Object.keys(allMvts).length;
  const wcCustomCount = Object.keys(wcNames).length;

  interface SettingRowItem {
    key: string;
    title: string;
    desc: string;
    icon: React.ElementType;
    iconColor: string;
    show: boolean;
    adminOnly?: boolean;
    badge?: string;
    onClick: () => void;
  }

  const warehouseSettings: SettingRowItem[] = [
    {
      key: 'capacity',
      title: 'Kapasitas Gudang',
      desc: 'Tonase kapasitas per gudang untuk analisis utilisasi',
      icon: Warehouse,
      iconColor: 'text-[var(--neu-accent)]',
      show: true,
      badge: customCapCount > 0 ? `${customCapCount} custom` : '14 gudang',
      onClick: () => setActiveModal('capacity'),
    },
    {
      key: 'mvt',
      title: 'Movement Type',
      desc: 'Mapping kode movement SAP (101, 261, 311, dll)',
      icon: History,
      iconColor: 'text-[var(--neu-purple)]',
      show: isAdmin,
      adminOnly: true,
      badge: `${mvtCount} MVT${disabledCodes.size > 0 ? ` · ${disabledCodes.size} off` : ''}`,
      onClick: () => setActiveModal('mvt'),
    },
    {
      key: 'wc',
      title: 'Work Center',
      desc: 'Nama tampilan dan visibilitas transaksi work center',
      icon: Factory,
      iconColor: 'text-[var(--neu-green)]',
      show: isAdmin,
      adminOnly: true,
      badge: `${wcCustomCount > 0 ? `${wcCustomCount} custom` : 'Auto'}${wcDisabled.size > 0 ? ` · ${wcDisabled.size} off` : ''}`,
      onClick: () => {
        setActiveModal('wc');
        fetchWcFromData();
      },
    },
    {
      key: 'sloc_exit',
      title: 'SLOC Exit',
      desc: 'Target TF antar gudang yang dihitung sebagai TF Sloc In',
      icon: ArrowRightLeft,
      iconColor: 'text-[var(--neu-amber)]',
      show: true,
      badge: `${exitSlocCount} SLOC`,
      onClick: () => {
        setActiveModal('sloc_exit');
        if (!isAdmin && userGudangId) setSlocExitGudang(userGudangId);
      },
    },
    {
      key: 'penampungan',
      title: 'SLOC Penampungan',
      desc: 'Penandaan khusus stok penampungan di dashboard',
      icon: Boxes,
      iconColor: 'text-[var(--neu-purple)]',
      show: true,
      badge: `${penampunganCount} SLOC`,
      onClick: () => {
        setActiveModal('penampungan');
        setPenampunganSlocs(loadPenampunganSlocs());
      },
    },
  ];

  const accessAndSystemSettings: SettingRowItem[] = [
    {
      key: 'employees',
      title: 'Master Karyawan',
      desc: 'Daftar karyawan KPI per area & gudang penempatan',
      icon: Users,
      iconColor: 'text-[var(--neu-accent)]',
      show: true,
      onClick: () => setActiveModal('employees'),
    },
    {
      key: 'admin-users',
      title: 'Manajemen User',
      desc: 'Kelola akun login, password & penugasan gudang',
      icon: UserCog,
      iconColor: 'text-[var(--neu-accent)]',
      show: isAdmin,
      adminOnly: true,
      onClick: () => router.push('/admin/users'),
    },
    {
      key: 'admin-roles',
      title: 'Konfigurasi Role',
      desc: 'Peran sistem, matriks hak akses & cakupan gudang',
      icon: ShieldCheck,
      iconColor: 'text-[var(--neu-red)]',
      show: isAdmin,
      adminOnly: true,
      onClick: () => router.push('/admin/roles'),
    },
    {
      key: 'password',
      title: 'Ganti Password',
      desc: 'Perbarui kata sandi akun Anda',
      icon: Lock,
      iconColor: 'text-[var(--neu-text-secondary)]',
      show: true,
      onClick: () => {
        setActiveModal('password');
        setPasswordError('');
        setNewPassword('');
      },
    },
  ];

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-[var(--neu-bg)] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-[var(--neu-accent-soft)] border-t-[var(--neu-accent)] rounded-full animate-spin" />
      </div>
    );
  }

  if (status === 'unauthenticated') return null;

  const renderSettingRow = (item: SettingRowItem) => {
    const RowIcon = item.icon;
    return (
      <button
        key={item.key}
        type="button"
        onClick={item.onClick}
        className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--neu-row-hover)] transition-colors group cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={cn(
              'w-9 h-9 rounded-xl neu-icon-inset flex items-center justify-center shrink-0 transition-transform group-hover:scale-105',
              item.iconColor
            )}
          >
            <RowIcon size={16} strokeWidth={2.1} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-bold text-[var(--neu-text)] tracking-tight truncate">
                {item.title}
              </span>
              {item.adminOnly && (
                <span className="text-[9px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md neu-inset-sm text-[var(--neu-accent)] shrink-0">
                  Admin
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--neu-text-muted)] font-medium truncate mt-0.5">
              {item.desc}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {item.badge && (
            <span className="hidden sm:inline-flex font-mono text-[10.5px] font-semibold px-2.5 py-0.5 rounded-lg neu-inset-sm text-[var(--neu-text-secondary)]">
              {item.badge}
            </span>
          )}
          <ChevronRight
            size={15}
            className="text-[var(--neu-text-muted)] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:text-[var(--neu-accent)] transition-all"
          />
        </div>
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-[var(--neu-text)] pb-14 transition-colors">
      <PageHeader icon={SettingsIcon} title="Settings" subtitle="Konfigurasi sistem gudang">
        {saved && (
          <span className="neu-inset-sm h-8 inline-flex items-center gap-1.5 px-3 text-[11px] font-bold text-[var(--neu-green)] rounded-xl">
            <CheckCircle size={12} strokeWidth={2.5} /> Tersimpan
          </span>
        )}
      </PageHeader>

      <main className="max-w-[1400px] mx-auto px-3 sm:px-6 pt-5">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Group 1: Gudang & SAP Mapping */}
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ease: easeOut }}
            className="neu-card overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-3 border-b border-[var(--neu-divider)] flex items-center justify-between">
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                Gudang &amp; Mapping SAP
              </span>
              <span className="font-mono text-[10px] font-semibold text-[var(--neu-text-muted)]">
                {warehouseSettings.filter(i => i.show).length} menu
              </span>
            </div>
            <div className="divide-y divide-[var(--neu-divider)]">
              {warehouseSettings.filter(i => i.show).map(renderSettingRow)}
            </div>
          </motion.section>

          {/* Group 2: SDM, Akses & Sistem */}
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ease: easeOut, delay: 0.05 }}
            className="neu-card overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-3 border-b border-[var(--neu-divider)] flex items-center justify-between">
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
                SDM, Akses &amp; Sistem
              </span>
              <span className="font-mono text-[10px] font-semibold text-[var(--neu-text-muted)]">
                {accessAndSystemSettings.filter(i => i.show).length + (isAdmin ? 1 : 0)} menu
              </span>
            </div>
            <div className="divide-y divide-[var(--neu-divider)]">
              {accessAndSystemSettings.filter(i => i.show).map(renderSettingRow)}

              {isAdmin && (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setAiError('');
                    setAiApiKey('');
                    if (aiConfig) syncAiFormFromConfig(aiConfig);
                    setActiveModal('ai');
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setAiError('');
                      setAiApiKey('');
                      if (aiConfig) syncAiFormFromConfig(aiConfig);
                      setActiveModal('ai');
                    }
                  }}
                  className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--neu-row-hover)] transition-colors group cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl neu-icon-inset text-[var(--neu-accent)] flex items-center justify-center shrink-0 transition-transform group-hover:scale-105">
                      <Bot size={16} strokeWidth={2.1} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-bold text-[var(--neu-text)] tracking-tight truncate">
                          API AI (Eko)
                        </span>
                        <span className="text-[9px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md neu-inset-sm text-[var(--neu-accent)] shrink-0">
                          Admin
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--neu-text-muted)] font-medium truncate mt-0.5">
                        {aiConfig
                          ? `${AI_PROVIDER_DEFAULTS[aiConfig.provider].label} · ${aiConfig.model}`
                          : 'Groq Cloud'}
                        {aiHealth?.checkedAt
                          ? ` · ${new Date(aiHealth.checkedAt).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })} WIB`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={cn(
                        'hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border',
                        aiStatusMeta.pillClass
                      )}
                    >
                      <span className={cn('w-1.5 h-1.5 rounded-full', aiStatusMeta.dotClass)} />
                      {aiStatusMeta.label}
                    </span>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleTestAi(false);
                      }}
                      disabled={aiChecking}
                      title="Cek status server AI"
                      aria-label="Cek status server AI"
                      className="neu-btn w-7 h-7 rounded-lg inline-flex items-center justify-center text-[var(--neu-accent)] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw size={12} className={aiChecking ? 'animate-spin' : ''} />
                    </button>
                    <ChevronRight
                      size={15}
                      className="text-[var(--neu-text-muted)] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:text-[var(--neu-accent)] transition-all"
                    />
                  </div>
                </div>
              )}
            </div>
          </motion.section>
        </div>

        {/* ─── Modal: Kapasitas Gudang ─── */}
        <SettingsModal
          open={activeModal === 'capacity'}
          onClose={() => setActiveModal(null)}
          eyebrow="Analytics & Utilisasi"
          title="Kapasitas Gudang"
          subtitle="Atur kapasitas tonase per gudang (ton)"
          maxWidthClass="max-w-2xl"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[var(--neu-inset-bg)]/70 border-b border-[var(--neu-divider)]">
                  <th className="text-left px-5 py-2.5 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Gudang
                  </th>
                  <th className="text-right px-5 py-2.5 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Kapasitas (T)
                  </th>
                  <th className="text-right px-5 py-2.5 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Default (T)
                  </th>
                  <th className="text-right px-5 py-2.5 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--neu-divider)]">
                {GUDANG_LIST.filter(g => isAdmin || g === `Gudang ${userGudangId}`).map(g => {
                  const val = parseFloat(capacities[g]);
                  const defaultVal = DEFAULT_CAPACITIES[g] ?? 0;
                  const isCustom = !isNaN(val) && val !== defaultVal;
                  return (
                    <tr key={g} className="hover:bg-[var(--neu-row-hover)] transition-colors">
                      <td className="px-5 py-2 font-semibold text-[var(--neu-text)] text-[13px]">{g}</td>
                      <td className="px-5 py-2 text-right">
                        <input
                          type="number"
                          value={capacities[g] ?? ''}
                          onChange={e => setCapacities(prev => ({ ...prev, [g]: e.target.value }))}
                          placeholder={String(defaultVal || '')}
                          className="neu-input w-24 text-right text-[13px] font-mono font-bold rounded-xl px-3 py-1 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                      </td>
                      <td className="px-5 py-2 text-right font-mono text-xs text-[var(--neu-text-muted)] font-medium">
                        {defaultVal}
                      </td>
                      <td className="px-5 py-2 text-right">
                        {isCustom ? (
                          <span className="text-[10px] font-bold text-[var(--neu-accent)] uppercase tracking-wider bg-[var(--neu-accent-soft)] px-2.5 py-0.5 rounded-full">
                            Custom
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-[var(--neu-text-muted)]">
                            Default
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-5 py-3.5 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-[var(--neu-text-muted)] font-medium">
              Kapasitas akan digunakan di halaman{' '}
              <span className="font-semibold text-[var(--neu-text-secondary)]">Analytics</span>
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReset}
                className="neu-btn text-xs font-semibold rounded-xl px-3 py-1.5 flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw size={12} /> Reset ke Default
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="neu-btn-primary text-xs font-semibold rounded-xl px-4 py-1.5 flex items-center gap-1.5 cursor-pointer"
              >
                <Save size={12} /> Simpan Semua
              </button>
            </div>
          </div>
        </SettingsModal>

        {/* ─── Modal: Movement Type ─── */}
        <SettingsModal
          open={activeModal === 'mvt'}
          onClose={() => {
            setActiveModal(null);
            resetForm();
          }}
          eyebrow="Mapping SAP"
          title="Movement Type Settings"
          subtitle="Atur mapping movement type SAP (digunakan saat parsing Excel)"
          maxWidthClass="max-w-4xl"
        >
          <div className="flex items-center justify-end gap-2 px-6 py-3 border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35">
            {mvtSaved && (
              <motion.span
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                className="text-xs font-semibold text-[var(--neu-green)] flex items-center gap-1"
              >
                <CheckCircle size={12} /> Tersimpan
              </motion.span>
            )}
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(true);
              }}
              className="neu-btn-primary text-xs font-semibold rounded-xl px-3 py-1.5 flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={12} /> Add MVT
            </button>
          </div>

          {showForm && (
            <div className="px-6 py-4 border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/50">
              <div className="flex items-end gap-3 flex-wrap">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Code
                  </label>
                  <input
                    type="text"
                    value={formCode}
                    onChange={e => setFormCode(e.target.value)}
                    placeholder="e.g. 999"
                    className="neu-input w-20 text-sm font-mono font-semibold rounded-xl px-3 py-1.5 uppercase"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Description
                  </label>
                  <input
                    type="text"
                    value={formDesc}
                    onChange={e => setFormDesc(e.target.value)}
                    placeholder="Movement description"
                    className="neu-input w-48 text-sm rounded-xl px-3 py-1.5"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Group
                  </label>
                  <select
                    value={formGroup}
                    onChange={e => setFormGroup(e.target.value as MovementGroup)}
                    className="neu-input text-sm rounded-xl px-3 py-1.5 cursor-pointer"
                  >
                    <option value="Masuk">Masuk</option>
                    <option value="Keluar">Keluar</option>
                    <option value="Transfer">Transfer</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Color
                  </label>
                  <input
                    type="color"
                    value={formColor}
                    onChange={e => setFormColor(e.target.value)}
                    className="neu-input w-10 h-8 rounded-xl p-0.5 cursor-pointer"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={editCode ? handleUpdateMvt : handleAddMvt}
                    disabled={!formCode.trim() || !formDesc.trim()}
                    className="neu-btn-primary text-xs font-semibold rounded-xl px-3 py-1.5 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Save size={12} /> {editCode ? 'Update' : 'Simpan'}
                  </button>
                  <button
                    type="button"
                    onClick={resetForm}
                    className="neu-btn text-xs font-semibold rounded-xl px-3 py-1.5 flex items-center gap-1.5 cursor-pointer"
                  >
                    <X size={12} /> Batal
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[var(--neu-inset-bg)]/70 border-b border-[var(--neu-divider)]">
                  <th className="text-left px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Code
                  </th>
                  <th className="text-left px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Description
                  </th>
                  <th className="text-left px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Group
                  </th>
                  <th className="text-left px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Color
                  </th>
                  <th className="text-left px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Status
                  </th>
                  <th className="text-center px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Active
                  </th>
                  <th className="text-right px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--neu-divider)]">
                {Object.entries(allMvts).map(([code, mvt]) => {
                  const isCustom = code in customMvts;
                  const isDefault = code in MOVEMENT_TYPES;
                  return (
                    <tr key={code} className="hover:bg-[var(--neu-row-hover)] transition-colors">
                      <td className="px-6 py-3 font-mono font-bold text-[var(--neu-text)]">
                        {code}
                      </td>
                      <td className="px-6 py-3 text-[var(--neu-text-secondary)]">
                        {mvt.description}
                      </td>
                      <td className="px-6 py-3">
                        <span
                          className={cn(
                            'text-[11px] font-bold px-2.5 py-0.5 rounded-full',
                            mvt.group === 'Masuk'
                              ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)]'
                              : mvt.group === 'Keluar'
                                ? 'bg-[var(--neu-red-soft)] text-[var(--neu-red)]'
                                : 'bg-[var(--neu-purple-soft)] text-[var(--neu-purple)]'
                          )}
                        >
                          {mvt.group}
                        </span>
                      </td>
                      <td className="px-6 py-3">
                        <div className="flex items-center gap-2">
                          <div
                            className="w-5 h-5 rounded-full border border-[var(--neu-divider)]"
                            style={{ backgroundColor: mvt.color }}
                          />
                          <span className="text-[11px] text-[var(--neu-text-muted)] font-mono">
                            {mvt.color}
                          </span>
                        </div>
                      </td>
                      <td className="px-6 py-3">
                        {isDefault ? (
                          <span className="text-[10px] font-medium text-[var(--neu-text-muted)]">
                            Default
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-[var(--neu-accent)] uppercase tracking-wider bg-[var(--neu-accent-soft)] px-2 py-0.5 rounded-full">
                            Custom
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleMvt(code)}
                          className={cn(
                            'w-9 h-5 rounded-full transition-colors relative cursor-pointer',
                            disabledCodes.has(code)
                              ? 'neu-inset-sm'
                              : 'bg-[var(--neu-green-bar)]'
                          )}
                        >
                          <span
                            className={cn(
                              'absolute top-0.5 left-0.5 w-4 h-4 bg-white neu-preserve-light rounded-full shadow-sm transition-transform',
                              disabledCodes.has(code) ? 'translate-x-0' : 'translate-x-4'
                            )}
                          />
                        </button>
                      </td>
                      <td className="px-6 py-3 text-right">
                        {isCustom && (
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleEditMvt(code)}
                              className="text-xs text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] p-1.5 rounded-lg hover:bg-[var(--neu-accent-soft)] transition-colors cursor-pointer"
                              title="Edit"
                            >
                              <Pen size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteMvt(code)}
                              className="text-xs text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] p-1.5 rounded-lg hover:bg-[var(--neu-red-soft)] transition-colors cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-6 py-4 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35">
            <p className="text-[11px] text-[var(--neu-text-muted)] font-medium">
              Custom MVT akan digunakan saat parsing file Excel. Default MVT tidak bisa dihapus.
            </p>
          </div>
        </SettingsModal>

        {/* ─── Modal: Work Center ─── */}
        <SettingsModal
          open={activeModal === 'wc'}
          onClose={() => {
            setActiveModal(null);
            resetWcForm();
          }}
          eyebrow="Master Produksi"
          title="Work Center Settings"
          subtitle="Atur nama tampilan dan status work center"
          maxWidthClass="max-w-3xl"
        >
          <div className="flex items-center justify-end px-6 py-3 border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35">
            <button
              type="button"
              onClick={() => {
                resetWcForm();
                setShowWcForm(true);
              }}
              className="neu-btn-primary text-xs font-semibold rounded-xl px-3 py-1.5 flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={12} /> Add Work Center
            </button>
          </div>

          {showWcForm && (
            <div className="px-6 py-4 border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/50">
              <div className="flex items-end gap-3 flex-wrap">
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Code
                  </label>
                  <input
                    type="text"
                    value={wcFormCode}
                    onChange={e => setWcFormCode(e.target.value)}
                    placeholder="e.g. XHB12"
                    className="neu-input w-28 text-sm font-mono font-semibold rounded-xl px-3 py-1.5 uppercase"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={wcFormName}
                    onChange={e => setWcFormName(e.target.value)}
                    placeholder="Nama work center"
                    className="neu-input w-48 text-sm rounded-xl px-3 py-1.5"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={editWcCode ? handleUpdateWc : handleAddWc}
                    disabled={!wcFormCode.trim() || !wcFormName.trim()}
                    className="neu-btn-primary text-xs font-semibold rounded-xl px-3 py-1.5 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Save size={12} /> {editWcCode ? 'Update' : 'Simpan'}
                  </button>
                  <button
                    type="button"
                    onClick={resetWcForm}
                    className="neu-btn text-xs font-semibold rounded-xl px-3 py-1.5 flex items-center gap-1.5 cursor-pointer"
                  >
                    <X size={12} /> Batal
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[var(--neu-inset-bg)]/70 border-b border-[var(--neu-divider)]">
                  <th className="text-left px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Code
                  </th>
                  <th className="text-left px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Display Name
                  </th>
                  <th className="text-center px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Active
                  </th>
                  <th className="text-right px-6 py-3 text-[10.5px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--neu-divider)]">
                {wcLoading ? (
                  <tr>
                    <td colSpan={4} className="px-6 py-10 text-center">
                      <div className="w-5 h-5 border-2 border-[var(--neu-accent-soft)] border-t-[var(--neu-accent)] rounded-full animate-spin mx-auto" />
                    </td>
                  </tr>
                ) : allWcEntries.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-6 py-10 text-center text-sm text-[var(--neu-text-muted)] font-medium">
                      Belum ada data work center. Upload laporan SAP terlebih dahulu.
                    </td>
                  </tr>
                ) : (
                  allWcEntries.map(([code, displayName]) => (
                    <tr key={code} className="hover:bg-[var(--neu-row-hover)] transition-colors">
                      <td className="px-6 py-3 font-mono font-bold text-[var(--neu-text)]">
                        {code}
                      </td>
                      <td className="px-6 py-3">
                        <div className="flex items-center gap-2">
                          <span className="text-[var(--neu-text-secondary)]">{displayName}</span>
                          {wcNames[code] && wcNames[code] !== code && (
                            <span className="text-[10px] text-[var(--neu-accent)] bg-[var(--neu-accent-soft)] px-2 py-0.5 rounded-full font-bold">
                              Custom
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleWc(code)}
                          className={cn(
                            'w-9 h-5 rounded-full transition-colors relative cursor-pointer',
                            wcDisabled.has(code)
                              ? 'neu-inset-sm'
                              : 'bg-[var(--neu-green-bar)]'
                          )}
                        >
                          <span
                            className={cn(
                              'absolute top-0.5 left-0.5 w-4 h-4 bg-white neu-preserve-light rounded-full shadow-sm transition-transform',
                              wcDisabled.has(code) ? 'translate-x-0' : 'translate-x-4'
                            )}
                          />
                        </button>
                      </td>
                      <td className="px-6 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleEditWc(code)}
                            className="text-xs text-[var(--neu-text-muted)] hover:text-[var(--neu-accent)] p-1.5 rounded-lg hover:bg-[var(--neu-accent-soft)] transition-colors cursor-pointer"
                            title="Edit"
                          >
                            <Pen size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (wcNames[code]) {
                                handleDeleteWc(code);
                              }
                            }}
                            className={cn(
                              'text-xs p-1.5 rounded-lg transition-colors',
                              wcNames[code]
                                ? 'text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)] cursor-pointer'
                                : 'text-[var(--neu-text-muted)]/35 cursor-not-allowed'
                            )}
                            title={wcNames[code] ? 'Delete' : 'Default (tidak bisa dihapus)'}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="px-6 py-4 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35">
            <p className="text-[11px] text-[var(--neu-text-muted)] font-medium">
              Work center yang dinonaktifkan tidak akan muncul di dashboard dan analytics. Nama tampilan digunakan di seluruh halaman.
            </p>
          </div>
        </SettingsModal>

        {/* ─── Modal: SLOC Exit ─── */}
        <SettingsModal
          open={activeModal === 'sloc_exit'}
          onClose={() => setActiveModal(null)}
          eyebrow="Transfer Antar Gudang"
          title="SLOC Exit Settings"
          subtitle="Atur SLOC Exit per gudang. TF dari gudang lain ke SLOC Exit akan dihitung sebagai TF Sloc In."
          maxWidthClass="max-w-2xl"
        >
          <div className="px-6 py-4 border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35">
            <div className="flex items-end gap-2.5 flex-wrap sm:flex-nowrap">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                  Gudang
                </label>
                <select
                  value={slocExitGudang}
                  onChange={e => setSlocExitGudang(Number(e.target.value))}
                  className="neu-input text-sm font-semibold rounded-xl px-3 py-1.5 cursor-pointer"
                >
                  {Array.from({ length: 14 }, (_, i) => i + 1)
                    .filter(n => isAdmin || n === userGudangId)
                    .map(n => (
                      <option key={n} value={n}>
                        Gudang {n} ({getGudangPrefix(n)}xx)
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex-1 flex flex-col gap-1 min-w-[140px]">
                <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                  Kode SLOC
                </label>
                <input
                  type="text"
                  value={slocExitInput}
                  onChange={e => setSlocExitInput(e.target.value.toUpperCase())}
                  placeholder="e.g. 5M16"
                  className="neu-input w-full text-sm font-mono font-semibold rounded-xl px-3 py-1.5 uppercase"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const code = slocExitInput.trim().toUpperCase();
                  if (!code) return;
                  const gudang = slocExitGudang;
                  if (!isAdmin) {
                    const prefix = getGudangPrefix(gudang);
                    if (!code.startsWith(prefix)) {
                      alert(`Kode SLOC harus diawali dengan ${prefix} untuk Gudang ${gudang}`);
                      return;
                    }
                  }
                  const current = slocExitMap[gudang] || [];
                  if (current.includes(code)) return;
                  const updated = { ...slocExitMap, [gudang]: [...current, code] };
                  setSlocExitMap(updated);
                  saveSlocExitMap(updated);
                  setSlocExitInput('');
                }}
                disabled={!slocExitInput.trim()}
                className="neu-btn-primary text-xs font-semibold rounded-xl px-4 py-2 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                <Plus size={12} /> Tambah
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            {(() => {
              const gudangList = Object.keys(slocExitMap)
                .map(Number)
                .filter(g => isAdmin || g === userGudangId)
                .sort((a, b) => a - b);
              if (gudangList.length === 0) {
                return (
                  <div className="px-6 py-10 text-center text-sm text-[var(--neu-text-muted)] font-medium">
                    Belum ada SLOC Exit. Pilih gudang dan tambahkan kode SLOC.
                  </div>
                );
              }
              return gudangList.map(gudang => {
                const codes = slocExitMap[gudang] || [];
                if (codes.length === 0) return null;
                return (
                  <div key={gudang} className="border-b border-[var(--neu-divider)] last:border-b-0">
                    <div className="px-6 py-2 bg-[var(--neu-amber-soft)]/50 flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-[var(--neu-amber-soft)] text-[var(--neu-amber)] font-mono text-[10px] font-bold">
                        G{gudang}
                      </span>
                      <span className="text-[11px] font-bold text-[var(--neu-text-secondary)]">
                        {getGudangPrefix(gudang)}xx
                      </span>
                    </div>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-[var(--neu-inset-bg)]/45 border-b border-[var(--neu-divider)]">
                          <th className="text-left px-6 py-2 text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Kode SLOC
                          </th>
                          <th className="text-right px-6 py-2 text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--neu-divider)]">
                        {codes.map(code => (
                          <tr key={code} className="hover:bg-[var(--neu-row-hover)] transition-colors">
                            <td className="px-6 py-2.5 font-mono font-bold text-[var(--neu-text)]">
                              {code}
                            </td>
                            <td className="px-6 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  const current = slocExitMap[gudang] || [];
                                  const updatedCodes = current.filter(c => c !== code);
                                  const updated = { ...slocExitMap };
                                  if (updatedCodes.length === 0) {
                                    delete updated[gudang];
                                  } else {
                                    updated[gudang] = updatedCodes;
                                  }
                                  setSlocExitMap(updated);
                                  saveSlocExitMap(updated);
                                }}
                                className="text-xs text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] p-1.5 rounded-lg hover:bg-[var(--neu-red-soft)] transition-colors cursor-pointer"
                                title="Hapus"
                              >
                                <Trash2 size={12} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              });
            })()}
          </div>
          <div className="px-6 py-4 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35">
            <p className="text-[11px] text-[var(--neu-text-muted)] font-medium">
              <strong className="text-[var(--neu-text-secondary)]">Cara kerja:</strong> Saat user dari gudang{' '}
              <em>lain</em> melakukan TF (MVT 311) ke SLOC Exit gudang ini, entry positif akan dihitung sebagai{' '}
              <strong className="text-[var(--neu-green)]">TF Sloc In</strong> dan entry negatif (offset) otomatis disembunyikan.
            </p>
          </div>
        </SettingsModal>

        {/* ─── Modal: SLOC Penampungan ─── */}
        <SettingsModal
          open={activeModal === 'penampungan'}
          onClose={() => setActiveModal(null)}
          eyebrow="Penandaan Stok"
          title="SLOC Penampungan"
          subtitle="Atur SLOC yang berfungsi sebagai tempat penampungan. Stok di SLOC ini akan ditandai khusus di dashboard."
          maxWidthClass="max-w-xl"
        >
          <div className="px-6 py-4 border-b border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35">
            <div className="flex items-end gap-2.5">
              <div className="flex-1 flex flex-col gap-1">
                <label className="text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                  Kode SLOC
                </label>
                <input
                  type="text"
                  value={penampunganInput}
                  onChange={e => setPenampunganInput(e.target.value.toUpperCase())}
                  placeholder="e.g. 5M17"
                  className="neu-input w-full text-sm font-mono font-semibold rounded-xl px-3 py-1.5 uppercase"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const code = penampunganInput.trim().toUpperCase();
                  if (!code || penampunganSlocs.includes(code)) return;
                  if (!isAdmin && userGudangId) {
                    const prefix = getGudangPrefix(userGudangId);
                    if (!code.startsWith(prefix)) {
                      alert(`Hanya dapat menambah SLOC untuk Gudang Anda (harus diawali ${prefix})`);
                      return;
                    }
                  }
                  const updated = [...penampunganSlocs, code];
                  setPenampunganSlocs(updated);
                  savePenampunganSlocs(updated);
                  setPenampunganInput('');
                }}
                disabled={!penampunganInput.trim()}
                className="neu-btn-primary text-xs font-semibold rounded-xl px-4 py-2 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
              >
                <Plus size={12} /> Tambah
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            {penampunganSlocs.filter(
              code => isAdmin || !userGudangId || code.startsWith(getGudangPrefix(userGudangId))
            ).length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-[var(--neu-text-muted)] font-medium">
                Belum ada SLOC Penampungan. Tambahkan kode SLOC di atas.
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[var(--neu-inset-bg)]/70 border-b border-[var(--neu-divider)]">
                    <th className="text-left px-6 py-2.5 text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                      Kode SLOC
                    </th>
                    <th className="text-right px-6 py-2.5 text-[10px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--neu-divider)]">
                  {penampunganSlocs
                    .filter(
                      code =>
                        isAdmin || !userGudangId || code.startsWith(getGudangPrefix(userGudangId))
                    )
                    .map(code => (
                      <tr key={code} className="hover:bg-[var(--neu-row-hover)] transition-colors">
                        <td className="px-6 py-2.5 font-mono font-bold text-[var(--neu-text)]">
                          {code}
                        </td>
                        <td className="px-6 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              const updated = penampunganSlocs.filter(c => c !== code);
                              setPenampunganSlocs(updated);
                              savePenampunganSlocs(updated);
                            }}
                            className="text-xs font-semibold text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)] p-1.5 rounded-lg transition-colors cursor-pointer"
                            title="Hapus"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
          </div>
        </SettingsModal>

        {/* ─── Modal: Ganti Password ─── */}
        <SettingsModal
          open={activeModal === 'password'}
          onClose={() => setActiveModal(null)}
          eyebrow="Keamanan Akun"
          title="Ganti Password"
          subtitle="Ubah password akun Anda."
          maxWidthClass="max-w-md"
        >
          <div className="p-6">
            {passwordError && (
              <div className="mb-4 p-3 bg-[var(--neu-red-soft)] text-[var(--neu-red)] rounded-xl text-xs font-semibold border border-[var(--neu-red)]/25">
                {passwordError}
              </div>
            )}
            <div>
              <label className="block text-[11px] font-bold font-mono uppercase tracking-wider text-[var(--neu-text-muted)] mb-2">
                Password Baru
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                className="neu-input w-full h-10 px-3.5 rounded-xl text-sm font-medium"
                placeholder="Minimal 6 karakter"
              />
            </div>
          </div>
          <div className="px-6 py-4 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              className="neu-btn text-xs font-semibold rounded-xl px-3.5 py-2 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSavePassword}
              disabled={savingPassword}
              className="neu-btn-primary text-xs font-semibold rounded-xl px-4 py-2 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {savingPassword ? (
                'Menyimpan...'
              ) : (
                <>
                  <Save size={12} /> Simpan Password
                </>
              )}
            </button>
          </div>
        </SettingsModal>

        {/* ─── Modal: Pengaturan & Status API AI (Admin Only) ─── */}
        {isAdmin && (
          <SettingsModal
            open={activeModal === 'ai'}
            onClose={() => setActiveModal(null)}
            eyebrow="Admin · Eko AI"
            title="Pengaturan & Status API AI"
            subtitle="Konfigurasi provider LLM Eko AI dan pantau kesehatan koneksi API secara langsung."
            maxWidthClass="max-w-3xl"
          >
            <div className="p-6 space-y-5">
              {/* Live Health Banner */}
              <div className={cn('rounded-2xl border p-4', aiStatusMeta.bannerClass)}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-xl neu-icon-well shrink-0 mt-0.5">
                      {aiHealth && !aiHealth.ok && aiEnabled ? (
                        <AlertTriangle size={16} className="text-[var(--neu-red)]" />
                      ) : (
                        <Activity
                          size={16}
                          className={
                            aiHealth?.ok ? 'text-[var(--neu-green)]' : 'text-[var(--neu-text-secondary)]'
                          }
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-extrabold uppercase tracking-wider">
                          Status: {aiStatusMeta.label}
                        </span>
                        {aiHealth?.statusCode && (
                          <span className="neu-inset-sm font-mono text-[10px] font-bold px-2 py-0.5 rounded-md">
                            HTTP {aiHealth.statusCode}
                          </span>
                        )}
                        {aiHealth?.source && (
                          <span className="text-[10px] font-medium opacity-75">
                            · {aiHealth.source === 'chat' ? 'Terdeteksi dari Chat User' : 'Tes Koneksi Manual'}
                          </span>
                        )}
                      </div>
                      <p className="text-xs mt-1 leading-relaxed break-words text-[var(--neu-text-secondary)]">
                        {aiHealth?.message ||
                          'Belum ada riwayat pengecekan. Klik "Tes Koneksi" untuk mengecek apakah API AI aktif atau mati.'}
                      </p>
                      {aiHealth?.checkedAt && (
                        <p className="text-[10.5px] opacity-75 mt-1 font-mono text-[var(--neu-text-muted)]">
                          Terakhir dicek:{' '}
                          {new Date(aiHealth.checkedAt).toLocaleString('id-ID', {
                            timeZone: 'Asia/Jakarta',
                          })}{' '}
                          WIB · {aiHealth.provider.toUpperCase()} ({aiHealth.model})
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTestAi(true)}
                    disabled={aiChecking}
                    className="neu-btn inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw size={13} className={aiChecking ? 'animate-spin' : ''} />
                    {aiChecking ? 'Menguji...' : 'Tes Koneksi'}
                  </button>
                </div>
              </div>

              {aiError && (
                <div className="p-3 bg-[var(--neu-red-soft)] text-[var(--neu-red)] rounded-xl text-xs font-semibold border border-[var(--neu-red)]/25">
                  {aiError}
                </div>
              )}

              {/* Enable / Disable Toggle */}
              <div className="neu-card p-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div
                    className={cn(
                      'w-9 h-9 rounded-xl neu-icon-inset flex items-center justify-center',
                      aiEnabled ? 'text-[var(--neu-green)]' : 'text-[var(--neu-text-muted)]'
                    )}
                  >
                    <Power size={16} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-[var(--neu-text)]">
                      Aktifkan Asisten Eko AI
                    </div>
                    <div className="text-[11px] text-[var(--neu-text-muted)]">
                      Jika dimatikan, tombol chat user tetap aman namun tidak mengirim request ke API AI.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAiEnabled(v => !v)}
                  className={cn(
                    'px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer',
                    aiEnabled
                      ? 'bg-[var(--neu-green-soft)] text-[var(--neu-green)] border-[var(--neu-green)]/25'
                      : 'neu-inset-sm text-[var(--neu-text-muted)] border-transparent'
                  )}
                >
                  {aiEnabled ? 'Aktif' : 'Nonaktif'}
                </button>
              </div>

              {/* Provider Selector */}
              <div>
                <label className="block text-[11px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider mb-2">
                  Provider AI
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {(['groq', 'google', 'openai', 'custom'] as AiProviderId[]).map(pid => {
                    const selected = aiProvider === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => handleSelectAiProvider(pid)}
                        className={cn(
                          'px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer',
                          selected
                            ? 'neu-card ring-2 ring-[var(--neu-accent-border)] text-[var(--neu-accent)]'
                            : 'neu-inset-sm text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)]'
                        )}
                      >
                        <div className="text-xs font-bold">{AI_PROVIDER_DEFAULTS[pid].label}</div>
                        <div className="text-[10px] text-[var(--neu-text-muted)] mt-0.5 truncate">
                          {AI_PROVIDER_DEFAULTS[pid].defaultModel || 'Endpoint custom'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Model & Base URL */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider mb-1.5">
                    Model ID
                  </label>
                  <input
                    type="text"
                    value={aiModel}
                    onChange={e => setAiModel(e.target.value)}
                    placeholder={AI_PROVIDER_DEFAULTS[aiProvider].defaultModel || 'nama-model'}
                    className="neu-input w-full text-xs font-mono font-semibold rounded-xl px-3 py-2"
                  />
                  {AI_PROVIDER_DEFAULTS[aiProvider].models.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {AI_PROVIDER_DEFAULTS[aiProvider].models.map(preset => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setAiModel(preset)}
                          className={cn(
                            'text-[10px] font-mono px-2 py-0.5 rounded-lg transition-all cursor-pointer',
                            aiModel === preset
                              ? 'neu-btn-primary'
                              : 'neu-btn text-[var(--neu-text-secondary)]'
                          )}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {aiProvider !== 'google' && (
                  <div>
                    <label className="block text-[11px] font-bold text-[var(--neu-text-muted)] uppercase tracking-wider mb-1.5">
                      Base URL Endpoint
                    </label>
                    <input
                      type="url"
                      value={aiBaseUrl}
                      onChange={e => setAiBaseUrl(e.target.value)}
                      placeholder="https://api.groq.com/openai/v1"
                      className="neu-input w-full text-xs font-mono font-semibold rounded-xl px-3 py-2"
                    />
                    <p className="text-[10.5px] text-[var(--neu-text-muted)] mt-1.5">
                      Kosongkan untuk default {AI_PROVIDER_DEFAULTS[aiProvider].label}.
                    </p>
                  </div>
                )}
              </div>

              {/* API Key Input */}
              <div className="neu-card p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--neu-text-secondary)] uppercase tracking-wider">
                    <KeyRound size={12} /> API Key ({AI_PROVIDER_DEFAULTS[aiProvider].envVarHint})
                  </label>
                  <span className="text-[10.5px] font-mono text-[var(--neu-text-muted)]">
                    {aiClearKey
                      ? 'Akan kembali ke default .env'
                      : aiConfig?.provider === aiProvider && aiConfig.keySource !== 'none'
                        ? `Aktif (${aiConfig.keySource === 'custom' ? 'Custom DB' : 'Server .env'}): ${aiConfig.maskedKey}`
                        : 'Belum ada key tersimpan untuk provider ini'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showAiKey ? 'text' : 'password'}
                      value={aiApiKey}
                      onChange={e => {
                        setAiApiKey(e.target.value);
                        if (e.target.value) setAiClearKey(false);
                      }}
                      autoComplete="new-password"
                      placeholder={
                        aiConfig?.provider === aiProvider && aiConfig.keySource !== 'none'
                          ? 'Kosongkan jika tetap pakai key aktif, atau isi key baru...'
                          : 'Tempel API key di sini...'
                      }
                      className="neu-input w-full text-xs font-mono rounded-xl pl-3 pr-9 py-2"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAiKey(v => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] cursor-pointer"
                      aria-label={showAiKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'}
                    >
                      {showAiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>

                  {aiConfig?.hasCustomKey && aiConfig.provider === aiProvider && !aiClearKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setAiClearKey(true);
                        setAiApiKey('');
                      }}
                      className="px-3 py-2 rounded-xl text-[11px] font-semibold text-[var(--neu-red)] bg-[var(--neu-red-soft)] border border-[var(--neu-red)]/25 cursor-pointer shrink-0"
                    >
                      Reset ke .env
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-[var(--neu-divider)] bg-[var(--neu-inset-bg)]/35 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="neu-btn text-xs font-semibold px-3.5 py-2 rounded-xl cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleSaveAi}
                disabled={aiSaving || aiChecking}
                className="neu-btn-primary text-xs font-semibold rounded-xl px-4 py-2 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Save size={12} />
                {aiSaving ? 'Menyimpan & Menguji...' : 'Simpan & Tes Koneksi'}
              </button>
            </div>
          </SettingsModal>
        )}

        {/* ─── Modal: Master Karyawan per Gudang ─── */}
        <SettingsModal
          open={activeModal === 'employees'}
          onClose={() => setActiveModal(null)}
          eyebrow="Penilaian KPI"
          title="Master Karyawan"
          subtitle="Atur data master karyawan per gudang untuk penilaian KPI"
          maxWidthClass="max-w-4xl"
        >
          <MasterKaryawanModalContent isAdmin={isAdmin} userGudangId={userGudangId} />
        </SettingsModal>
      </main>
    </div>
  );
}