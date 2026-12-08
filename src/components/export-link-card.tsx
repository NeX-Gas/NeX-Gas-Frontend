"use client";

import Link from "next/link";
import { ChevronRight, Database } from "lucide-react";
import { Card, IconTile } from "@/components/ui";
import { useAppStore } from "@/components/app-store";
import { cn } from "@/lib/cn";

/** Pintu masuk ke /data (tidak ada di bottom nav ponsel). Hanya untuk admin. */
export function ExportLinkCard({ className }: { className?: string }) {
  const { auth } = useAppStore();
  if (auth?.user.role !== "admin") return null;
  return (
    <Card className={cn("p-0", className)}>
      <Link
        href="/data"
        className="flex items-center gap-3 rounded-xl p-4 transition-colors hover:bg-info-50"
      >
        <IconTile icon={Database} tone="info" size="sm" />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold text-ink">Data &amp; Ekspor</p>
          <p className="mt-0.5 text-sm text-ink-2">
            Unduh semua data alat (CSV, Excel, JSON) atau backup database
          </p>
        </div>
        <ChevronRight className="size-5 shrink-0 text-ink-2" />
      </Link>
    </Card>
  );
}
