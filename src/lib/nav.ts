import { Bell, ClipboardList, Database, Home, Settings, Wind, Wrench } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Hanya tampil untuk admin. */
  adminOnly?: boolean;
  /** Tidak muat di bottom nav ponsel; dibuka lewat link di halaman lain. */
  desktopOnly?: boolean;
};

export const navItems: NavItem[] = [
  { href: "/", label: "Beranda", icon: Home },
  { href: "/riwayat", label: "Riwayat", icon: ClipboardList },
  { href: "/purifikasi", label: "Purifikasi", icon: Wind },
  { href: "/kalibrasi", label: "Kalibrasi", icon: Wrench },
  { href: "/notifikasi", label: "Notifikasi", icon: Bell },
  { href: "/data", label: "Data & Ekspor", icon: Database, adminOnly: true, desktopOnly: true },
  { href: "/pengaturan", label: "Pengaturan", icon: Settings },
];

export const pageTitles: Record<string, string> = {
  "/": "Beranda",
  "/riwayat": "Riwayat",
  "/purifikasi": "Purifikasi",
  "/kalibrasi": "Kalibrasi",
  "/notifikasi": "Notifikasi",
  "/data": "Data & Ekspor",
  "/pengaturan": "Pengaturan",
};
