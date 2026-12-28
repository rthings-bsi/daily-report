import type React from "react";
import type { Session } from "next-auth";
import {
  LayoutDashboard,
  FileUp,
  Settings,
  ClipboardList,
  ClipboardCheck,
  Wrench,
  Truck,
  Award,
} from "lucide-react";

export interface MenuItem {
  name: string;
  shortName?: string;
  href: string;
  icon: React.ElementType;
  moduleId?: string;
}

export interface NavSection {
  id: string;
  label: string;
  items: MenuItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: "operasional",
    label: "Operasional",
    items: [
      { name: "Dashboard", shortName: "Dashboard", href: "/", icon: LayoutDashboard, moduleId: "dashboard" },
      { name: "Delivery Performance", shortName: "Delivery", href: "/delivery-performance", icon: Truck, moduleId: "delivery-performance" },
      { name: "Repair & Packing", shortName: "Repair", href: "/repair-packing", icon: Wrench, moduleId: "repair-packing" },
      { name: "Data Pipa NC", shortName: "Pipa NC", href: "/pipa-nc", icon: ClipboardList, moduleId: "pipa-nc" },
    ],
  },
  {
    id: "audit-kinerja",
    label: "Audit & Kinerja",
    items: [
      { name: "Audit SLoc", shortName: "Audit SLoc", href: "/audit-sloc", icon: ClipboardCheck, moduleId: "audit-sloc" },
      { name: "Penilaian KPI", shortName: "KPI", href: "/kpi", icon: Award, moduleId: "kpi" },
      { name: "Upload Data", shortName: "Upload", href: "/upload", icon: FileUp, moduleId: "upload" },
    ],
  },
  {
    id: "sistem",
    label: "Sistem",
    items: [
      { name: "Settings", shortName: "Settings", href: "/settings", icon: Settings, moduleId: "settings" },
    ],
  },
];

export function isRepairUser(session: Session | null): boolean {
  if (!session) return false;
  const userRole = session.user?.role?.toLowerCase() || "";
  const userPerms = session.user?.permissions ?? [];
  return (
    userRole === "repair" ||
    userRole === "rep" ||
    userRole.includes("repair") ||
    (!userPerms.includes("dashboard") && userPerms.includes("repair-packing"))
  );
}

export function getVisibleNavSections(session: Session | null): NavSection[] {
  if (!session) return [];

  const userRole = session.user?.role?.toLowerCase() || "";
  const isAdmin = userRole === "admin";
  const userPerms = session.user?.permissions ?? [];
  const isRepairRole = isRepairUser(session);

  const canAccess = (item: MenuItem) => {
    if (isAdmin) return true;
    if (!item.moduleId) return true;
    return userPerms.includes(item.moduleId);
  };

  return NAV_SECTIONS.map((section) => {
    let items = section.items.filter(canAccess);
    if (isRepairRole && section.id === "operasional") {
      items = items
        .map((it) =>
          it.moduleId === "repair-packing"
            ? { ...it, name: "Dashboard Repair", shortName: "Repair" }
            : it
        )
        .sort((a, b) => {
          if (a.moduleId === "repair-packing") return -1;
          if (b.moduleId === "repair-packing") return 1;
          return 0;
        });
    }
    return { ...section, items };
  }).filter((section) => section.items.length > 0);
}

export function isNavItemActive(pathname: string, item: MenuItem): boolean {
  return (
    pathname === item.href ||
    (item.href !== "/" && pathname.startsWith(`${item.href}/`)) ||
    (item.href === "/settings" &&
      (pathname === "/admin/users" ||
        pathname.startsWith("/admin/users/") ||
        pathname === "/admin/roles" ||
        pathname.startsWith("/admin/roles/")))
  );
}
