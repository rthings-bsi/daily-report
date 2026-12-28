'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Sun, Moon, PanelLeft, LayoutGrid } from 'lucide-react';
import { useTheme, type ThemeMode, type UiStyle } from './ThemeProvider';
import { cn } from '@/lib/utils';

interface AppearanceToggleProps {
  className?: string;
  showLabel?: boolean;
}

const UI_OPTIONS: { id: UiStyle; label: string; icon: React.ElementType }[] = [
  { id: 'neu', label: 'Klasik', icon: PanelLeft },
  { id: 'flux', label: 'Flux', icon: LayoutGrid },
];

const THEME_OPTIONS: { id: ThemeMode; label: string; icon: React.ElementType }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
];

export function AppearanceToggle({ className, showLabel = false }: AppearanceToggleProps) {
  const { theme, isDark, setTheme, uiStyle, isFlux, setUiStyle } = useTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const activePillClass = isFlux
    ? 'bg-[var(--flux-pill-active-bg)] text-[var(--flux-pill-active-text)] shadow-xs'
    : 'bg-[var(--neu-surface)] text-[var(--neu-accent)] border border-[var(--neu-border)] shadow-[2px_2px_5px_var(--neu-shadow-dark),-2px_-2px_5px_var(--neu-shadow-light)]';

  return (
    <div ref={rootRef} className={cn('relative inline-flex', className)}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Pengaturan tampilan (UI & tema)"
        title="Pengaturan tampilan (UI & tema)"
        className={cn(
          'relative inline-flex items-center justify-center gap-2 h-9 rounded-full cursor-pointer select-none transition-all duration-200',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--neu-accent)]',
          showLabel ? 'px-3.5' : 'w-9',
          isFlux
            ? 'bg-[var(--neu-surface)] border border-[var(--neu-border)] shadow-[var(--neu-shadow-xs)] hover:border-[var(--neu-accent-border)]'
            : 'neu-btn'
        )}
      >
        <span className={cn('flex items-center justify-center', isDark ? 'text-[#fbbf24]' : 'text-[#d97706]')}>
          {isDark ? <Moon size={15} strokeWidth={2.3} /> : <Sun size={15} strokeWidth={2.3} />}
        </span>
        {showLabel && (
          <span className="text-[11.5px] font-bold text-[var(--neu-text-secondary)] whitespace-nowrap">
            {isFlux ? 'Flux' : 'Klasik'} · {isDark ? 'Dark' : 'Light'}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Pilih gaya UI dan tema"
          className={cn(
            'absolute right-0 top-full mt-2 z-50 w-[204px] p-2.5 space-y-2.5 neu-float',
            isFlux ? 'rounded-2xl border border-[var(--neu-border)]' : 'rounded-2xl'
          )}
        >
          <div className="space-y-1">
            <p className="px-1 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
              Gaya UI
            </p>
            <div
              className={cn(
                'grid grid-cols-2 gap-1 p-1 rounded-full',
                isFlux ? 'bg-[var(--flux-nav-tray)] border border-[var(--neu-border)]' : 'neu-inset-sm'
              )}
            >
              {UI_OPTIONS.map((opt) => {
                const active = uiStyle === opt.id;
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => setUiStyle(opt.id)}
                    className={cn(
                      'inline-flex items-center justify-center gap-1.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer transition-all duration-150',
                      active ? activePillClass : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                    )}
                  >
                    <Icon size={12} strokeWidth={2.3} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            <p className="px-1 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[var(--neu-text-muted)]">
              Tema
            </p>
            <div
              className={cn(
                'grid grid-cols-2 gap-1 p-1 rounded-full',
                isFlux ? 'bg-[var(--flux-nav-tray)] border border-[var(--neu-border)]' : 'neu-inset-sm'
              )}
            >
              {THEME_OPTIONS.map((opt) => {
                const active = theme === opt.id;
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => setTheme(opt.id)}
                    className={cn(
                      'inline-flex items-center justify-center gap-1.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer transition-all duration-150',
                      active ? activePillClass : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
                    )}
                  >
                    <Icon size={12} strokeWidth={2.3} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
