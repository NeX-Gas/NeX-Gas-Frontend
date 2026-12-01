"use client";

import {
  Activity,
  Cpu,
  Droplets,
  Filter,
  Gauge,
  Hand,
  Lock,
  Siren,
  Unlock,
  Wind,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/button";
import {
  Card,
  IconTile,
  ProgressBar,
  SectionLabel,
  StatusPill,
} from "@/components/ui";
import { useAppStore } from "@/components/app-store";
import { fmtValue, hasValue } from "@/lib/format";
import { h2sTone, THRESHOLDS } from "@/lib/system";
import type { Tone, ValveMode } from "@/lib/types";
import { cn } from "@/lib/cn";

function StatTile({
  label,
  value,
  unit,
  icon: Icon,
  tone = "neutral",
  status,
  hint,
}: {
  label: string;
  value: string;
  unit: string;
  icon: LucideIcon;
  tone?: Tone;
  status: string;
  hint: string;
}) {
  const dot: Record<Tone, string> = {
    good: "bg-brand-400",
    neutral: "bg-muted",
    warn: "bg-danger",
    danger: "bg-danger-800",
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-info-50 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">
          {label}
        </span>
        <Icon className="size-4 shrink-0 text-muted" />
      </div>
      <div className="flex items-baseline gap-1">
        <span className="text-[26px] leading-8 font-bold tracking-[-0.02em] text-ink">
          {value}
        </span>
        <span className="text-xs font-semibold text-ink-2">{unit}</span>
      </div>
      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-ink-2">
        <span className={cn("size-2 rounded-full", dot[tone])} />
        {status}
      </span>
      <p className="text-[11px] text-muted">{hint}</p>
    </div>
  );
}

/** Satu detektor kebocoran MQ-4; nada mengikuti ambang waspada/bahaya. */
function LeakTile({ label, ppm, hint }: { label: string; ppm: number; hint: string }) {
  const available = hasValue(ppm);
  const tone: Tone = !available
    ? "neutral"
    : ppm >= THRESHOLDS.leakDanger
      ? "danger"
      : ppm >= THRESHOLDS.leakWarn
        ? "warn"
        : "good";
  return (
    <StatTile
      label={label}
      value={fmtValue(ppm, 1)}
      unit="ppm"
      icon={Siren}
      tone={tone}
      status={
        !available
          ? "Menunggu data alat"
          : tone === "danger"
            ? "Bocor berbahaya!"
            : tone === "warn"
              ? "Bocor terdeteksi"
              : "Di bawah ambang"
      }
      hint={hint}
    />
  );
}

export function GasMonitor({ className }: { className?: string }) {
  const { telemetry, filterWarning, leakWarning, filterHealth } = useAppStore();
  const { h2sBefore, h2sAfter, leak, leakFilter } = telemetry;

  const effectiveness =
    hasValue(h2sBefore) && hasValue(h2sAfter) && h2sBefore > 0
      ? Math.max(0, Math.min(100, Math.round((1 - h2sAfter / h2sBefore) * 100)))
      : 0;
  const beforeAvailable = hasValue(h2sBefore);
  const afterAvailable = hasValue(h2sAfter);
  const leakAvailable = hasValue(leak);
  const leakFilterAvailable = hasValue(leakFilter);
  const afterTone = h2sTone(h2sAfter);

  const hasAnyGas = afterAvailable || leakAvailable || leakFilterAvailable;
  const canEvaluateSafety = afterAvailable && leakAvailable && leakFilterAvailable;
  const overall: Tone = !hasAnyGas
    ? "neutral"
    : leakWarning
      ? "danger"
      : filterWarning
        ? "warn"
        : !canEvaluateSafety
          ? "neutral"
          : "good";
  const overallText = !hasAnyGas
    ? "Menunggu Data"
    : leakWarning
      ? "Bahaya"
      : filterWarning
        ? "Perlu Perhatian"
        : !canEvaluateSafety
          ? "Data Belum Lengkap"
          : "Aman";

  return (
    <Card className={cn("flex flex-col gap-4 p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <SectionLabel>Monitoring Gas</SectionLabel>
          <h3 className="mt-1 text-lg font-semibold text-ink">
            H₂S dan Kebocoran Metana
          </h3>
        </div>
        <StatusPill tone={overall}>{overallText}</StatusPill>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StatTile
          label="H₂S Sebelum Filter"
          value={fmtValue(h2sBefore, 1)}
          unit="ppm"
          icon={Wind}
          tone="neutral"
          status={beforeAvailable ? "Dari digester" : "Sensor belum terpasang"}
          hint={
            beforeAvailable
              ? "Sensor MQ-136 inlet"
              : "MQ-136 #2 belum dipasang (firmware kirim -1)"
          }
        />
        <StatTile
          label="H₂S Sesudah Filter"
          value={fmtValue(h2sAfter, 1)}
          unit="ppm"
          icon={Filter}
          tone={afterAvailable ? afterTone : "neutral"}
          status={
            !afterAvailable
              ? "Menunggu data alat"
              : afterTone === "good"
                ? "Di bawah ambang"
                : afterTone === "warn"
                  ? "Mendekati ambang"
                  : "Tembus filter!"
          }
          hint={
            afterAvailable
              ? `Ambang aman < ${THRESHOLDS.h2sWarn} ppm`
              : "Sensor MQ-136 outlet"
          }
        />
        <LeakTile label="Bocor dekat Digester" ppm={leak} hint="MQ-4 #1 di udara sekitar digester" />
        <LeakTile label="Bocor dekat Filter/Output" ppm={leakFilter} hint="MQ-4 #2 di udara sekitar filter/output" />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-[13px] font-semibold text-ink-2">
          <span>Efektivitas Purifikasi H₂S</span>
          <span className="text-ink">
            {beforeAvailable && afterAvailable ? `${effectiveness}%` : "—"}
          </span>
        </div>
        <ProgressBar
          value={effectiveness}
          tone={effectiveness < 70 ? "warn" : "good"}
          className="h-2.5"
        />
        <div className="mt-1 flex items-center justify-between text-[13px] font-semibold text-ink-2">
          <span>Kesehatan Media Filter</span>
          <span className="text-ink">{filterHealth >= 0 ? `${Math.round(filterHealth)}%` : "—"}</span>
        </div>
        <ProgressBar
          value={filterHealth >= 0 ? filterHealth : 0}
          tone={filterHealth < 0 ? "warn" : filterHealth < 40 ? "warn" : "good"}
          className="h-2.5"
        />
      </div>
    </Card>
  );
}

export function ValveControl({ className }: { className?: string }) {
  const {
    valveOpen,
    valveMode,
    setValveMode,
    openValve,
    closeValve,
    telemetry,
    leakWarning,
    pressureCalibrated,
    canCommand,
  } = useAppStore();
  const delta = telemetry.pressureDigester - telemetry.pressureCollector;
  const modes: { key: ValveMode; label: string; icon: LucideIcon }[] = [
    { key: "auto", label: "Otomatis", icon: Cpu },
    { key: "manual", label: "Manual", icon: Hand },
  ];

  return (
    <Card className={cn("flex flex-col gap-4 p-4", className)}>
      <div>
        <SectionLabel>Kontrol Aktuator</SectionLabel>
        <h3 className="mt-1 text-lg font-semibold text-ink">
          Solenoid Valve 12V
        </h3>
      </div>

      <div className="flex gap-1 rounded-xl bg-info-50 p-1">
        {modes.map((m) => {
          const active = valveMode === m.key;
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => setValveMode(m.key)}
              disabled={
                !canCommand || (m.key === "auto" && !pressureCalibrated)
              }
              title={
                !canCommand
                  ? "Login operator/admin dan pastikan alat online"
                  : m.key === "auto" && !pressureCalibrated
                    ? "Kalibrasi tekanan 2 titik dulu"
                    : undefined
              }
              className={cn(
                "inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg text-[13px] font-semibold transition-colors",
                active
                  ? "bg-surface text-brand card-shadow"
                  : "text-ink-2 hover:bg-info-100",
                m.key === "auto" &&
                  !pressureCalibrated &&
                  "cursor-not-allowed opacity-40",
              )}
            >
              <m.icon className="size-4" />
              {m.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col items-center gap-2 py-1">
        <span
          className={cn(
            "grid size-16 place-items-center rounded-full transition-colors",
            valveOpen ? "bg-brand text-white" : "bg-info-200 text-ink-2",
          )}
        >
          {valveOpen ? (
            <Unlock className="size-8" />
          ) : (
            <Lock className="size-8" />
          )}
        </span>
        <p
          className={cn(
            "text-lg font-bold",
            valveOpen ? "text-brand" : "text-ink",
          )}
        >
          {valveOpen ? "TERBUKA" : "TERTUTUP"}
        </p>
        <p className="text-center text-sm text-ink-2">
          {valveOpen
            ? "Gas mengalir lewat filter ke penampung"
            : "Gas terkumpul di digester"}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button
          icon={Unlock}
          disabled={!canCommand || valveMode !== "manual" || valveOpen}
          onClick={openValve}
        >
          Buka Valve
        </Button>
        <Button
          variant="secondary"
          icon={Lock}
          disabled={!canCommand || valveMode !== "manual" || !valveOpen}
          onClick={closeValve}
        >
          Tutup Valve
        </Button>
      </div>

      {valveMode !== "manual" ? (
        <p className="rounded-lg bg-info-50 p-3 text-[12px] font-semibold text-ink-2">
          Mode Otomatis aktif — pilih Manual untuk membuka/menutup valve
          langsung.
        </p>
      ) : !canCommand ? (
        <p className="rounded-lg bg-info-50 p-3 text-[12px] font-medium text-ink-2">
          Login sebagai operator/admin dan pastikan alat online — perintah
          aktuator tidak dikirim dalam mode lokal.
        </p>
      ) : null}

      <div className="flex flex-col gap-1 rounded-lg bg-info-50 p-3 text-[12px] text-ink-2">
        <div className="flex items-center justify-between">
          <span>Aliran gas</span>
          <span className="font-semibold text-ink">
            {fmtValue(telemetry.flow, 1)} L/h
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span>Δ tekanan (digester − penampung)</span>
          <span className="font-semibold text-ink">
            {hasValue(telemetry.pressureDigester) &&
            hasValue(telemetry.pressureCollector)
              ? `${delta >= 0 ? "+" : ""}${delta.toFixed(2)} kPa`
              : "—"}
          </span>
        </div>
        {leakWarning ? (
          <p className="mt-1 font-semibold text-danger">
            {valveMode === "manual"
              ? "Kebocoran metana — mode manual: fail-safe nonaktif, valve tidak diubah."
              : "Kebocoran metana — valve dipaksa tertutup (fail-safe)."}
          </p>
        ) : !pressureCalibrated ? (
          <p className="mt-1 font-semibold text-danger">
            Mode otomatis terkunci: sensor tekanan belum dikalibrasi 2 titik
            (Pengaturan → Kalibrasi).
          </p>
        ) : (
          <p className="mt-1 text-muted">
            Buka ≥ {THRESHOLDS.valveOpenAt.toFixed(1)} kPa · Tutup ≤{" "}
            {THRESHOLDS.valveCloseAt.toFixed(1)} kPa ·{" "}
            {valveMode === "manual" ? "Mode manual: fail-safe nonaktif" : "Fail-safe N/C"}
            {canCommand ? "" : " · perintah belum tersambung ke alat"}
          </p>
        )}
      </div>
    </Card>
  );
}

export function PressureMonitor({ className }: { className?: string }) {
  const {
    telemetry,
    valveOpen,
    leakWarning,
    filterWarning,
    pressureCalibrated,
  } = useAppStore();
  const { pressureDigester, pressureCollector } = telemetry;
  const hasDigester = hasValue(pressureDigester);
  const hasCollector = hasValue(pressureCollector);

  const digesterPct = hasDigester ? Math.max(0, Math.min(100, (pressureDigester / 2) * 100)) : 0;
  const collectorPct = hasCollector ? Math.max(0, Math.min(100, (pressureCollector / 2) * 100)) : 0;
  const collectorFull = hasCollector && pressureCollector >= THRESHOLDS.collectorFullAt;

  const status = leakWarning
    ? "Kebocoran terdeteksi — aliran dihentikan"
    : collectorFull
      ? "Penampung penuh — valve tertutup"
      : valveOpen
        ? "Gas mengalir ke kantung penampung"
        : hasDigester && pressureDigester >= THRESHOLDS.valveOpenAt
          ? "Tekanan siap — menunggu pembukaan valve"
          : hasDigester
            ? "Menunggu akumulasi tekanan gas"
            : "Menunggu data tekanan alat";

  return (
    <Card className={cn("flex flex-col gap-4 p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <SectionLabel>Tekanan Sistem</SectionLabel>
          <h3 className="mt-1 text-lg font-semibold text-ink">
            Digester vs Penampung
          </h3>
        </div>
        {!pressureCalibrated ? (
          <StatusPill tone="warn">Belum terkalibrasi</StatusPill>
        ) : filterWarning ? (
          <StatusPill tone="warn">Filter jenuh</StatusPill>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[13px] font-semibold text-ink-2">
          <span className="flex items-center gap-1.5">
            <Gauge className="size-4 text-brand" />
            Tekanan Digester
          </span>
          <span className="text-ink">
            {fmtValue(pressureDigester, 2)} kPa
          </span>
        </div>
        <ProgressBar
          value={digesterPct}
          tone="good"
          thresholds={[
            { at: 15, tone: "normal" },
            { at: 50, tone: "warn" },
          ]}
          className="h-3"
        />
        <p className="text-[11px] text-muted">
          Ambang buka {THRESHOLDS.valveOpenAt.toFixed(1)} kPa · histeresis tutup{" "}
          {THRESHOLDS.valveCloseAt.toFixed(1)} kPa
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[13px] font-semibold text-ink-2">
          <span className="flex items-center gap-1.5">
            <Activity className="size-4 text-brand" />
            Tekanan Penampung
          </span>
          <span className="text-ink">
            {fmtValue(pressureCollector, 2)} kPa
          </span>
        </div>
        <ProgressBar
          value={collectorPct}
          tone={collectorFull ? "warn" : "good"}
          thresholds={[{ at: 100, tone: "warn" }]}
          className="h-3"
        />
        <p className="text-[11px] text-muted">
          Batas penampung penuh {THRESHOLDS.collectorFullAt.toFixed(1)} kPa
        </p>
      </div>

      <div className="flex items-center gap-2 rounded-lg bg-info-50 p-3">
        <Droplets className="size-4 shrink-0 text-brand" />
        <p className="text-[13px] font-semibold text-ink">{status}</p>
      </div>
    </Card>
  );
}

export function FilterMaintenanceCard({ className }: { className?: string }) {
  const { filterHealth, telemetry, leakWarning, resetFilterMaintenance } =
    useAppStore();
  const remaining = filterHealth >= 0 ? Math.max(0, Math.round(filterHealth * 0.45)) : -1;

  return (
    <Card className={cn("flex flex-col gap-4 p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <SectionLabel>Perawatan Filter</SectionLabel>
          <h3 className="mt-1 text-lg font-semibold text-ink">
            Kesehatan Media
          </h3>
        </div>
        <IconTile
          icon={Filter}
          tone={filterHealth < 0 ? "info" : filterHealth < 40 ? "danger" : "info"}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between text-[13px] font-semibold text-ink-2">
          <span>Estimasi sisa umur (45 hari)</span>
          <span className="text-ink">{remaining >= 0 ? `${remaining} hari` : "—"}</span>
        </div>
        <ProgressBar
          value={filterHealth >= 0 ? filterHealth : 0}
          tone={filterHealth < 0 ? "warn" : filterHealth < 40 ? "warn" : "good"}
          className="h-3"
        />
      </div>

      <div className="flex flex-col gap-1 rounded-lg bg-info-50 p-3 text-[12px] text-ink-2">
        <div className="flex items-center justify-between">
          <span>H₂S sesudah filter</span>
          <span className="font-semibold text-ink">
            {fmtValue(telemetry.h2sAfter, 1)} ppm
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span>Status sensor</span>
          <span className="font-semibold text-ink">
            {leakWarning ? "Peringatan bocor" : "Normal"}
          </span>
        </div>
      </div>

      <Button
        variant="soft"
        icon={Filter}
        onClick={resetFilterMaintenance}
        className="w-full"
      >
        Tandai Filter Sudah Diganti
      </Button>
    </Card>
  );
}
