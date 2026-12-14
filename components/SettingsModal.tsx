'use client';

import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  eyebrow?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export function SettingsModal({
  open,
  onClose,
  title,
  subtitle,
  eyebrow,
  maxWidthClass = 'max-w-3xl',
  children,
}: SettingsModalProps) {
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className={cn(
              'neu-float bg-[var(--neu-surface)] text-[var(--neu-text)] w-full max-h-[90vh] overflow-hidden flex flex-col relative',
              maxWidthClass
            )}
            onClick={e => e.stopPropagation()}
          >
            <header className="px-5 sm:px-6 py-4 border-b border-[var(--neu-divider)] bg-[var(--neu-surface)] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                {eyebrow && (
                  <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--neu-accent)] mb-0.5">
                    {eyebrow}
                  </p>
                )}
                <h2 className="text-sm sm:text-[15px] font-extrabold text-[var(--neu-text)] tracking-tight">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-[11px] text-[var(--neu-text-muted)] font-medium mt-0.5">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup modal"
                className="p-2 rounded-xl neu-btn text-[var(--neu-text-muted)] hover:text-[var(--neu-text)] shrink-0 cursor-pointer"
              >
                <X size={15} />
              </button>
            </header>
            <div className="overflow-y-auto flex-1 bg-[var(--neu-surface)]">
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
