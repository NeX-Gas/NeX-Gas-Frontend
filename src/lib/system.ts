import type { SystemState, Telemetry } from "./types";

export const THRESHOLDS = {
  valveOpenAt: 1.0,
  valveCloseAt: 0.3,
  collectorFullAt: 2.0,
  minDeltaPressure: 0.15,
  h2sWarn: 5,
  h2sDanger: 12,
  leakWarn: 400,
  leakDanger: 1000,
  tempMin: 28,
  tempMax: 38,
  humidityMax: 80,
} as const;

/** Nilai pengganti saat firmware mengirim -1 (sensor tidak tersedia). */
export const SENSOR_UNAVAILABLE = -1;

/**
 * Asumsi konsumsi kompor biogas untuk kartu estimasi (L/jam).
 * Ganti setelah ada pengukuran lapangan; angka ini bukan dari firmware.
 */
export const BURN_RATE_LPH = 300;

/**
 * Asumsi hasil gas dari input kotoran (m³/kg). Ini BUKAN pengukuran alat;
 * dipakai hanya untuk catatan manual dan selalu ditampilkan sebagai estimasi.
 */
export const GAS_YIELD_M3_PER_KG = 0.072;

export function estimateGasM3(kg: number): number {
  return Math.round(kg * GAS_YIELD_M3_PER_KG * 10) / 10;
}

/**
 * State awal untuk mode live sebelum data pertama masuk.
 * Semua nilai sensor -1 supaya UI menampilkan "—", bukan angka contoh.
 */
export const emptySystem: SystemState = {
  telemetry: {
    ts: 0,
    uptimeMs: 0,
    h2sBefore: SENSOR_UNAVAILABLE,
    h2sAfter: SENSOR_UNAVAILABLE,
    leakFilter: SENSOR_UNAVAILABLE,
    leak: SENSOR_UNAVAILABLE,
    pressureDigester: SENSOR_UNAVAILABLE,
    pressureCollector: SENSOR_UNAVAILABLE,
    temperature: SENSOR_UNAVAILABLE,
    humidity: SENSOR_UNAVAILABLE,
    gasLineTemperature: SENSOR_UNAVAILABLE,
    gasLineHumidity: SENSOR_UNAVAILABLE,
    ph: SENSOR_UNAVAILABLE,
    flow: 0,
    gasSinceStartL: 0,
    sensorsReady: false,
    rssi: 0,
    rawPd: SENSOR_UNAVAILABLE,
    rawPc: SENSOR_UNAVAILABLE,
    phVolts: SENSOR_UNAVAILABLE,
    r0h2s: SENSOR_UNAVAILABLE,
    r0leakFilter: SENSOR_UNAVAILABLE,
    r0leak: SENSOR_UNAVAILABLE,
  },
  valveOpen: false,
  valveMode: "auto",
  filterHealth: -1,
  filterWarning: false,
  leakWarning: false,
  pressureCalibrated: false,
  phCalibrated: false,
  buffered: 0,
  firmware: "—",
  deviceId: "nexgas-001",
  cal: null,
  leakLatched: false,
  calSensor: "none",
  authCmd: false,
  authMsgs: false,
  deviceOnline: false,
  lastSeen: null,
};

export const initialSystem: SystemState = {
  telemetry: {
    ts: 0,
    uptimeMs: 0,
    h2sBefore: SENSOR_UNAVAILABLE,
    h2sAfter: SENSOR_UNAVAILABLE,
    leakFilter: SENSOR_UNAVAILABLE,
    leak: SENSOR_UNAVAILABLE,
    pressureDigester: SENSOR_UNAVAILABLE,
    pressureCollector: SENSOR_UNAVAILABLE,
    temperature: SENSOR_UNAVAILABLE,
    humidity: SENSOR_UNAVAILABLE,
    gasLineTemperature: SENSOR_UNAVAILABLE,
    gasLineHumidity: SENSOR_UNAVAILABLE,
    ph: SENSOR_UNAVAILABLE,
    flow: SENSOR_UNAVAILABLE,
    gasSinceStartL: SENSOR_UNAVAILABLE,
    sensorsReady: false,
    rssi: SENSOR_UNAVAILABLE,
    rawPd: SENSOR_UNAVAILABLE,
    rawPc: SENSOR_UNAVAILABLE,
    phVolts: SENSOR_UNAVAILABLE,
    r0h2s: SENSOR_UNAVAILABLE,
    r0leakFilter: SENSOR_UNAVAILABLE,
    r0leak: SENSOR_UNAVAILABLE,
  },
  valveOpen: false,
  valveMode: "auto",
  filterHealth: 100,
  filterWarning: false,
  leakWarning: false,
  pressureCalibrated: false,
  phCalibrated: false,
  buffered: 0,
  firmware: "1.0.0",
  deviceId: "nexgas-001",
  cal: null,
  leakLatched: false,
  calSensor: "none",
  authCmd: false,
  authMsgs: false,
  deviceOnline: false,
  lastSeen: null,
};

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Simulator lokal. Dipakai hanya kalau dashboard tidak tersambung ke backend
 * (env `NEXT_PUBLIC_DEVICE_WS_URL` kosong) atau saat demo tanpa alat.
 */
export function computeNext(prev: SystemState): SystemState {
  const t: Telemetry = { ...prev.telemetry };

  t.ts = Math.floor(Date.now() / 1000);
  t.uptimeMs = prev.telemetry.uptimeMs + 2500;
  t.h2sBefore = clamp(t.h2sBefore + rand(-1.8, 1.8), 20, 95);
  t.h2sAfter = clamp(
    t.h2sAfter + rand(-0.4, 0.5) + (prev.filterHealth < 40 ? 0.25 : 0.03),
    0.5,
    28,
  );
  t.leak = clamp(t.leak + rand(-30, 32), 0, 1500);
  t.leakFilter = clamp(t.leakFilter + rand(-30, 32), 0, 1500);
  t.temperature = clamp(t.temperature + rand(-0.3, 0.3), 26, 40);
  t.humidity = clamp(t.humidity + rand(-1.5, 1.5), 55, 99);
  t.gasLineTemperature = clamp(
    t.gasLineTemperature + rand(-0.3, 0.3),
    24,
    38,
  );
  t.gasLineHumidity = clamp(t.gasLineHumidity + rand(-1.5, 1.5), 50, 99);
  t.ph = clamp(t.ph + rand(-0.05, 0.05), 6.2, 7.6);
  t.pressureCollector = clamp(t.pressureCollector - rand(0.004, 0.018), 0, 3);

  let valveOpen = prev.valveOpen;
  const leakMax = Math.max(t.leak, t.leakFilter);
  const leakDanger = leakMax >= THRESHOLDS.leakDanger;

  if (prev.valveMode === "auto") {
    if (leakDanger) {
      valveOpen = false;
    } else if (
      t.pressureDigester >= THRESHOLDS.valveOpenAt &&
      t.pressureDigester - t.pressureCollector >= THRESHOLDS.minDeltaPressure &&
      t.pressureCollector < THRESHOLDS.collectorFullAt
    ) {
      valveOpen = true;
    } else if (
      t.pressureDigester <= THRESHOLDS.valveCloseAt ||
      t.pressureCollector >= THRESHOLDS.collectorFullAt
    ) {
      valveOpen = false;
    }
  } else if (leakDanger) {
    valveOpen = false;
  }

  if (valveOpen) {
    t.pressureDigester = clamp(t.pressureDigester - rand(0.03, 0.06), 0, 3);
    t.pressureCollector = clamp(t.pressureCollector + rand(0.02, 0.045), 0, 3);
    // Satuan dashboard: L/jam (firmware mengirim L/menit, adapter mengalikan 60).
    t.flow = rand(42, 72);
  } else {
    t.pressureDigester = clamp(t.pressureDigester + rand(0.02, 0.05), 0, 3);
    t.flow = rand(0, 1.2);
  }

  t.gasSinceStartL = t.gasSinceStartL + t.flow * (2.5 / 3600);

  const filterHealth = clamp(
    prev.filterHealth - (t.h2sAfter > THRESHOLDS.h2sWarn ? 0.6 : 0.08),
    0,
    100,
  );

  return {
    ...prev,
    telemetry: t,
    valveOpen,
    filterHealth,
    filterWarning: t.h2sAfter >= THRESHOLDS.h2sWarn,
    leakWarning: leakMax >= THRESHOLDS.leakWarn,
    deviceOnline: true,
    lastSeen: Date.now(),
  };
}

export function h2sTone(
  ppm: number,
): "good" | "warn" | "danger" | "neutral" {
  if (ppm < 0 || !Number.isFinite(ppm)) return "neutral";
  if (ppm >= THRESHOLDS.h2sDanger) return "danger";
  if (ppm >= THRESHOLDS.h2sWarn) return "warn";
  return "good";
}
