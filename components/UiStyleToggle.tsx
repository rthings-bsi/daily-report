'use client';

import React from 'react';
import { PanelLeft, LayoutGrid } from 'lucide-react';
import { useTheme, type UiStyle } from './ThemeProvider';
import { cn } from '@/lib/utils';

interface UiStyleToggleProps {
  className?: string;
  compact?: boolean;
}

const OPTIONS: { id: UiStyle; label: string; shortLabel: string; title: string; icon: React.ElementType }[] = [
  {
    id: 'neu',
    label: 'Klasik',
    shortLabel: 'UI 1',
    title: 'UI 1: Klasik Neumorphic (Sidebar kiri)',
    icon: PanelLeft,
  },
  {
    id: 'flux',
    label: 'Flux',
    shortLabel: 'UI 2',
    title: 'UI 2: Flux Bento (Topbar & Lime Emerald)',
    icon: LayoutGrid,
  },
];

export function UiStyleToggle({ className, compact = false }: UiStyleToggleProps) {
  const { uiStyle, isFlux, setUiStyle } = useTheme();

  return (
    <div
      role="radiogroup"
      aria-label="Pilihan gaya antarmuka UI"
      className={cn(
        'inline-flex items-center p-1 rounded-full min-h-[36px] select-none transition-all duration-200',
        isFlux
          ? 'bg-[var(--flux-nav-tray)] border border-[var(--neu-border)]'
          : 'neu-inset-sm',
        className
      )}
    >
      {OPTIONS.map((opt) => {
        const active = uiStyle === opt.id;
        const Icon = opt.icon;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.title}
            onClick={() => setUiStyle(opt.id)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-full text-[11px] font-bold transition-all duration-200 cursor-pointer whitespace-nowrap',
              compact ? 'px-2.5 py-1' : 'px-2.5 sm:px-3 py-1',
              active
                ? isFlux
                  ? 'bg-[var(--flux-pill-active-bg)] text-[var(--flux-pill-active-text)] shadow-xs'
                  : 'bg-[var(--neu-surface)] text-[var(--neu-accent)] border border-[var(--neu-border)] shadow-[2px_2px_5px_var(--neu-shadow-dark),-2px_-2px_5px_var(--neu-shadow-light)]'
                : 'text-[var(--neu-text-muted)] hover:text-[var(--neu-text)]'
            )}
          >
            <Icon size={12} strokeWidth={2.3} className="shrink-0" />
            <span className="hidden sm:inline">{opt.label}</span>
            <span className="sm:hidden">{opt.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
