"use client";

import React, { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { LogOut, Menu, ShieldCheck, X } from "lucide-react";
import spindoLogo from "@/app/icon.png";
import { cn } from "@/lib/utils";
import { GUDANG_LIST } from "@/lib/gudang";
import { getVisibleNavSections, isNavItemActive, isRepairUser } from "@/lib/navigation";
import { AppearanceToggle } from "./AppearanceToggle";

let slotEl: HTMLElement | null = null;
const slotListeners = new Set<() => void>();

function setSlotEl(el: HTMLElement | null) {
  if (slotEl === el) return;
  slotEl = el;
  slotListeners.forEach((cb) => cb());
}

function subscribeSlot(cb: () => void) {
  slotListeners.add(cb);
  return () => {
    slotListeners.delete(cb);
  };
}

export function useFluxTopbarSlot(): HTMLElement | null {
  return useSyncExternalStore(
    subscribeSlot,
    () => slotEl,
    () => null
  );
}

export default function FluxTopNav() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);
  const mobileOpen = mobileOpenPath === pathname;

  const isRepairRole = useMemo(() => isRepairUser(session), [session]);

  const visibleSections = useMemo(
    () => getVisibleNavSections(session),
    [session]
  );

  const flatItems = useMemo(
    () => visibleSections.flatMap((section) => section.items),
    [visibleSections]
  );

  if (!session) return null;

  const homeHref = isRepairRole ? "/repair-packing" : (flatItems[0]?.href ?? "/");
  const initials = session.user?.name?.substring(0, 2).toUpperCase() || "U";
  const isAdmin = session.user?.role?.toLowerCase() === "admin";
  const roleLabel = isAdmin
    ? "Admin"
    : session.user?.gudangId
    ? GUDANG_LIST.find((g) => g.gudangId === session.user!.gudangId)?.name ||
      `Gudang ${session.user.gudangId}`
    : "User";

  return (
    <header className="sticky top-0 z-50 w-full bg-[var(--neu-bg)]/90 backdrop-blur-md border-b border-[var(--neu-divider)]/70 print:hidden">
      <div className="max-w-[1700px] mx-auto px-3 sm:px-6 h-[68px] flex items-center justify-between gap-3">
        {/* ─── Left: Flux Brand Lockup ─── */}
        <Link
          href={homeHref}
          className="flex items-center gap-2.5 shrink-0 group focus-visible:outline-none"
        >
          <div className="relative w-9 h-9 rounded-2xl bg-[var(--neu-surface)] border border-[var(--neu-border)] flex items-center justify-center p-1.5 shadow-[var(--neu-shadow-sm)] transition-transform duration-200 group-hover:scale-[1.03]">
            <Image
              src={spindoLogo}
              alt="SPINDO Logo"
              width={26}
              height={16}
              className="object-contain"
              priority
            />
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--flux-lime)] ring-2 ring-[var(--neu-bg)]"
            />
          </div>
          <div className="flex flex-col leading-none">
            <span className="text-[16px] font-extrabold tracking-tight text-[var(--neu-text)]">
              SPINDO
            </span>
            <span className="font-mono text-[9.5px] font-semibold text-[var(--neu-text-muted)] tracking-wider uppercase mt-0.5 hidden sm:block">
              {isRepairRole ? "Repair & Packing" : "Daily Report"}
            </span>
          </div>
        </Link>

        {/* ─── Center: Floating Pill Navigation Tray ─── */}
        <nav
          aria-label="Navigasi utama"
          className="hidden lg:flex items-center gap-0.5 p-1 rounded-full bg-[var(--flux-nav-tray)] border border-[var(--neu-border)] shadow-[var(--flux-nav-shadow)] min-w-0 overflow-x-auto no-scrollbar"
        >
          {flatItems.map((item) => {
            const active = isNavItemActive(pathname, item);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={true}
                title={item.name}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-full text-[12px] whitespace-nowrap transition-all duration-200 select-none shrink-0",
                  active
                    ? "bg-[var(--flux-pill-active-bg)] text-[var(--flux-pill-active-text)] font-bold shadow-xs"
                    : "text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)] hover:bg-[var(--neu-surface)]/80 font-semibold"
                )}
              >
                <Icon size={14} strokeWidth={active ? 2.4 : 2} className="shrink-0" />
                <span>{item.shortName ?? item.name}</span>
              </Link>
            );
          })}
        </nav>

        {/* ─── Right: Page Actions Slot + Appearance Toggle + User Profile Pill ─── */}
        <div className="flex items-center gap-2 shrink-0">
          <div ref={setSlotEl} className="flex items-center gap-2 shrink-0 empty:hidden" />
          <AppearanceToggle />

          <div className="hidden sm:flex items-center gap-2 pl-1.5 pr-1.5 py-1 rounded-full bg-[var(--neu-surface)] border border-[var(--neu-border)] shadow-[var(--neu-shadow-xs)]">
            <div className="relative h-7 w-7 rounded-full bg-[#18443c] text-[#95e85a] flex items-center justify-center font-extrabold text-[11px] shrink-0">
              {initials}
              <span
                aria-hidden="true"
                className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--neu-surface)] bg-[var(--flux-lime)]"
              />
            </div>
            <div className="hidden 2xl:flex flex-col leading-tight max-w-[120px] pr-1">
              <span className="text-[12px] font-bold text-[var(--neu-text)] truncate">
                {session.user?.name}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-[9.5px] font-semibold text-[var(--neu-text-muted)] truncate">
                {isAdmin && <ShieldCheck size={9} strokeWidth={2.5} className="text-[var(--neu-accent)] shrink-0" />}
                {roleLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--neu-text-muted)] hover:text-[var(--neu-red)] hover:bg-[var(--neu-red-soft)] transition-colors cursor-pointer"
              title="Keluar"
              aria-label="Keluar"
            >
              <LogOut size={13} strokeWidth={2.2} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileOpenPath((prev) => (prev === pathname ? null : pathname))}
            className="lg:hidden h-9 w-9 rounded-full bg-[var(--neu-surface)] border border-[var(--neu-border)] flex items-center justify-center text-[var(--neu-text)] shadow-[var(--neu-shadow-xs)] cursor-pointer"
            aria-label={mobileOpen ? "Tutup menu" : "Buka menu"}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X size={17} /> : <Menu size={17} />}
          </button>
        </div>
      </div>

      {/* ─── Mobile / Tablet Bento Navigation Drawer ─── */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-[var(--neu-divider)] bg-[var(--neu-surface)] shadow-[var(--neu-shadow-float)]">
          <div className="max-w-[1700px] mx-auto px-4 py-4 space-y-4">
            {visibleSections.map((section) => (
              <div key={section.id} className="space-y-1.5">
                <p className="px-2 font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--neu-text-muted)]">
                  {section.label}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {section.items.map((item) => {
                    const active = isNavItemActive(pathname, item);
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        prefetch={true}
                        className={cn(
                          "flex items-center gap-2 px-3 py-2.5 rounded-2xl text-[12.5px] transition-all",
                          active
                            ? "bg-[var(--flux-pill-active-bg)] text-[var(--flux-pill-active-text)] font-bold"
                            : "bg-[var(--neu-inset-bg)] text-[var(--neu-text-secondary)] hover:text-[var(--neu-text)] font-semibold"
                        )}
                      >
                        <Icon size={15} strokeWidth={active ? 2.4 : 2} className="shrink-0" />
                        <span className="truncate">{item.name}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="pt-3 border-t border-[var(--neu-divider)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-full bg-[#18443c] text-[#95e85a] flex items-center justify-center font-extrabold text-xs shrink-0">
                  {initials}
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-[var(--neu-text)] truncate">
                    {session.user?.name}
                  </p>
                  <p className="font-mono text-[10px] text-[var(--neu-text-muted)] truncate">
                    {roleLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => signOut({ callbackUrl: "/login" })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-bold text-[var(--neu-red)] bg-[var(--neu-red-soft)] cursor-pointer"
              >
                <LogOut size={13} strokeWidth={2.3} />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
