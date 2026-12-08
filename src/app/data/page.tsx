"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Database, Download, HardDriveDownload, RefreshCw } from "lucide-react";
import { Button } from "@/components/button";
import { Card, IconTile, ScreenTitle, SectionLabel, StatusPill } from "@/components/ui";
import { useAppStore } from "@/components/app-store";
import {
  DEVICE_ID,
  downloadDatabaseBackup,
  downloadExport,
  fetchExportCatalog,
  type ExportCatalog,
  type ExportDatasetInfo,
  type ExportDatasetKey,
  type ExportFormat,
} from "@/lib/api";
import { cn } from "@/lib/cn";

type RangeKey = "all" | "today" | "7d" | "30d" | "custom";

const RANGES: Array<{ key: RangeKey; label: string }> = [
  { key: "all", label: "Semua" },
  { key: "today", label: "Hari ini" },
  { key: "7d", label: "7 hari" },
  { key: "30d", label: "30 hari" },
  { key: "custom", label: "Pilih tanggal" },
];

const FORMATS: Array<{ key: ExportFormat; label: string; hint: string }> = [
  { key: "csv", label: "CSV", hint: "Pemisah koma. Google Sheets, Python, Excel (format Inggris)." },
  { key: "csv-semicolon", label: "CSV Excel (;)", hint: "Pemisah titik koma. Excel dengan pengaturan wilayah Indonesia." },
  { key: "json", label: "JSON", hint: "Untuk olah data / integrasi. Payload mentah jadi objek." },
];

function startOfLocalDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Rentang dalam waktu lokal browser, dikirim sebagai ISO instant. */
function resolveRange(
  key: RangeKey,
  customFrom: string,
  customTo: string,
): { from?: string; to?: string } {
  const now = new Date();
  switch (key) {
    case "today":
      return { from: startOfLocalDay(now).toISOString() };
    case "7d":
      return { from: new Date(startOfLocalDay(now).getTime() - 6 * 86_400_000).toISOString() };
    case "30d":
      return { from: new Date(startOfLocalDay(now).getTime() - 29 * 86_400_000).toISOString() };
    case "custom":
      return {
        from: customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : undefined,
        to: customTo ? new Date(`${customTo}T23:59:59.999`).toISOString() : undefined,
      };
    default:
      return {};
  }
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Chips<T extends string>({
  items,
  value,
  onChange,
}: {
  items: Array<{ key: T; label: string }>;
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => onChange(item.key)}
          aria-pressed={value === item.key}
          className={cn(
            "h-10 rounded-lg px-3.5 text-[13px] font-semibold transition-colors",
            value === item.key ? "bg-brand text-white" : "bg-info-100 text-ink hover:bg-info-200",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function DatasetCard({
  dataset,
  retentionDays,
  busy,
  disabled,
  onDownload,
}: {
  dataset: ExportDatasetInfo;
  retentionDays?: number;
  busy: boolean;
  disabled: boolean;
  onDownload: () => void;
}) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-ink">{dataset.label}</h3>
          <p className="mt-1 text-sm text-ink-2">{dataset.description}</p>
        </div>
        <StatusPill tone={dataset.total > 0 ? "good" : "neutral"}>
          {dataset.total.toLocaleString("id-ID")} baris
        </StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-2 rounded-lg bg-info-50 p-3 text-[13px]">
        <div>
          <dt className="text-ink-2">Data pertama</dt>
          <dd className="font-semibold text-ink">{fmtDateTime(dataset.firstAt)}</dd>
        </div>
        <div>
          <dt className="text-ink-2">Data terakhir</dt>
          <dd className="font-semibold text-ink">{fmtDateTime(dataset.lastAt)}</dd>
        </div>
        <div className="col-span-2 text-ink-2">
          {dataset.columns.length} kolom
          {retentionDays ? ` · disimpan ${retentionDays} hari` : ""}
          {dataset.deviceScoped ? "" : " · semua alat"}
        </div>
      </dl>
      <Button
        icon={busy ? RefreshCw : Download}
        onClick={onDownload}
        disabled={disabled || dataset.total === 0}
        className={busy ? "[&_svg]:animate-spin" : undefined}
      >
        {busy ? "Menyiapkan file…" : "Unduh"}
      </Button>
    </Card>
  );
}

export default function DataExportPage() {
  const { auth, notify } = useAppStore();
  const isAdmin = auth?.user.role === "admin";

  const [catalog, setCatalog] = useState<ExportCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [allDevices, setAllDevices] = useState(false);
  const [range, setRange] = useState<RangeKey>("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [format, setFormat] = useState<ExportFormat>("csv-semicolon");
  const [busy, setBusy] = useState<ExportDatasetKey | "database" | null>(null);

  const deviceId = allDevices ? undefined : DEVICE_ID;

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      setCatalog(await fetchExportCatalog(deviceId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat daftar data");
    } finally {
      setLoading(false);
    }
  }, [isAdmin, deviceId]);

  useEffect(() => {
    // Defer one tick so the effect body itself does not call setState.
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const rangeParams = useMemo(
    () => resolveRange(range, customFrom, customTo),
    [range, customFrom, customTo],
  );
  const rangeInvalid =
    range === "custom" && Boolean(customFrom && customTo && customFrom > customTo);

  const download = async (key: ExportDatasetKey) => {
    setBusy(key);
    try {
      const { fileName, bytes } = await downloadExport(key, { format, deviceId, ...rangeParams });
      notify(`${fileName} (${fmtBytes(bytes)}) diunduh`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Unduhan gagal");
    } finally {
      setBusy(null);
    }
  };

  const downloadDb = async () => {
    setBusy("database");
    try {
      const { fileName, bytes } = await downloadDatabaseBackup();
      notify(`${fileName} (${fmtBytes(bytes)}) diunduh`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Backup gagal");
    } finally {
      setBusy(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="grid grid-cols-1 gap-4">
        <ScreenTitle title="Data & Ekspor" subtitle="Unduh semua data yang dikirim alat" />
        <Card className="flex items-start gap-3 p-4">
          <IconTile icon={Database} tone="info" size="sm" />
          <p className="text-sm text-ink-2">
            Login sebagai <b>admin</b> untuk mengunduh data. Halaman ini memuat seluruh catatan
            sensor, event, dan log mentah dari alat.
          </p>
        </Card>
      </div>
    );
  }

  const formatHint = FORMATS.find((f) => f.key === format)?.hint;
  const totalRows = catalog?.datasets.reduce((sum, d) => sum + d.total, 0) ?? 0;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
      <div className="flex items-start justify-between gap-3 lg:col-span-12">
        <ScreenTitle
          title="Data & Ekspor"
          subtitle="Semua data dari alat direkam di backend. Unduh per jenis data atau seluruh database."
        />
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void load()} disabled={loading}>
          Muat ulang
        </Button>
      </div>

      <Card className="flex flex-col gap-4 p-4 lg:col-span-12">
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-2">
            <SectionLabel>Alat</SectionLabel>
            <Chips
              items={[
                { key: "one", label: DEVICE_ID },
                { key: "all", label: "Semua alat" },
              ]}
              value={allDevices ? "all" : "one"}
              onChange={(key) => setAllDevices(key === "all")}
            />
          </div>
          <div className="flex flex-col gap-2">
            <SectionLabel>Rentang waktu</SectionLabel>
            <Chips items={RANGES} value={range} onChange={setRange} />
            {range === "custom" ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  aria-label="Dari tanggal"
                  className="h-10 rounded-lg bg-info-50 px-3 text-ink"
                />
                <span>s/d</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  aria-label="Sampai tanggal"
                  className="h-10 rounded-lg bg-info-50 px-3 text-ink"
                />
              </div>
            ) : null}
            {rangeInvalid ? (
              <p className="text-[13px] font-semibold text-danger">Tanggal awal setelah tanggal akhir.</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <SectionLabel>Format file</SectionLabel>
            <Chips items={FORMATS} value={format} onChange={setFormat} />
            <p className="text-[13px] text-ink-2">{formatHint}</p>
          </div>
        </div>
        <p className="rounded-lg bg-info-50 p-3 text-[13px] text-ink-2">
          File berisi semua baris yang cocok (tanpa batas jumlah). Waktu asli dalam UTC
          (<code>received_at</code>) plus kolom waktu lokal (<code>received_at_local</code>). Nilai sensor
          yang tidak tersedia (mis. firmware mengirim <code>-1</code>) dibiarkan kosong.
        </p>
      </Card>

      {error ? (
        <Card className="p-4 text-sm font-semibold text-danger lg:col-span-12">{error}</Card>
      ) : null}

      {catalog ? (
        <>
          <div className="flex items-center justify-between px-1 lg:col-span-12">
            <h2 className="text-lg font-semibold text-ink">Jenis data</h2>
            <span className="text-[13px] font-semibold text-muted">
              {totalRows.toLocaleString("id-ID")} baris tersimpan
            </span>
          </div>
          {catalog.datasets.map((dataset) => (
            <div key={dataset.key} className="lg:col-span-6 xl:col-span-4">
              <DatasetCard
                dataset={dataset}
                retentionDays={catalog.retentionDays[dataset.key]}
                busy={busy === dataset.key}
                disabled={busy !== null || rangeInvalid}
                onDownload={() => void download(dataset.key)}
              />
            </div>
          ))}
        </>
      ) : loading ? (
        <Card className="p-4 text-sm text-ink-2 lg:col-span-12">Memuat daftar data…</Card>
      ) : null}

      <Card className="flex flex-col gap-3 p-4 lg:col-span-12">
        <div className="flex items-start gap-3">
          <IconTile icon={HardDriveDownload} tone="info" size="sm" />
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-semibold text-ink">Backup database lengkap</h3>
            <p className="mt-1 text-sm text-ink-2">
              Salinan utuh file SQLite (semua tabel, semua alat, tanpa filter). Bisa dibuka dengan DB
              Browser for SQLite atau dipulihkan ke server lain.
            </p>
          </div>
        </div>
        <Button
          variant="soft"
          icon={busy === "database" ? RefreshCw : Download}
          onClick={() => void downloadDb()}
          disabled={busy !== null}
          className={cn("self-start", busy === "database" && "[&_svg]:animate-spin")}
        >
          {busy === "database" ? "Menyiapkan backup…" : "Unduh .sqlite"}
        </Button>
      </Card>
    </div>
  );
}
