"use client";

import { isDemoMode } from "./device";
import type { DeviceCommand } from "./types";

/**
 * Klien REST NeX-Gas-Backend.
 *
 * Kontrak mengikuti `NeX-Gas-Backend` (branch `feat/backend-core`):
 * - semua endpoint data dilindungi Bearer JWT (role viewer/operator/admin),
 * - perintah: `POST /api/command` body `{ deviceId, command }`, butuh role
 *   operator/admin, dan ditolak 403 kalau `PUBLIC_MQTT_TEST_MODE=true`,
 * - response data selalu menyertakan `data` (normal backend, NULL dipertahankan)
 *   dan `frontend` (bentuk siap pakai untuk dashboard).
 */

/** Kosong = backend di server yang sama dengan dashboard (`/api/...`). */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");

/** ID alat default; sama dengan `DEFAULT_DEVICE_ID` di backend. */
export const DEVICE_ID = process.env.NEXT_PUBLIC_DEVICE_ID ?? "nexgas-001";

export const isApiConfigured = !isDemoMode;

export type UserRole = "admin" | "operator" | "viewer";

export type AuthUser = { id: number; username: string; role: UserRole };

export type AuthSession = {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  /** epoch ms; backend memberi `expiresIn` dalam detik (default 900). */
  expiresAt: number;
};

const AUTH_KEY = "nexgas-auth";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Sesi
// ---------------------------------------------------------------------------

const authListeners = new Set<() => void>();
/** Snapshot stabil untuk `useSyncExternalStore` (hindari objek baru tiap render). */
let cachedSession: AuthSession | null | undefined;
let storageBound = false;

function emitAuth() {
  authListeners.forEach((listener) => listener());
}

function readSessionFromStorage(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.accessToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function subscribeAuth(listener: () => void): () => void {
  authListeners.add(listener);
  if (!storageBound && typeof window !== "undefined") {
    storageBound = true;
    window.addEventListener("storage", (event) => {
      if (event.key !== AUTH_KEY) return;
      cachedSession = undefined;
      emitAuth();
    });
  }
  return () => {
    authListeners.delete(listener);
  };
}

export function getSession(): AuthSession | null {
  if (cachedSession === undefined) cachedSession = readSessionFromStorage();
  return cachedSession;
}

/** Dipakai `getServerSnapshot`; server tidak punya localStorage. */
export function getServerSession(): AuthSession | null {
  return null;
}

function writeSession(session: AuthSession | null) {
  if (typeof window !== "undefined") {
    try {
      if (session) window.localStorage.setItem(AUTH_KEY, JSON.stringify(session));
      else window.localStorage.removeItem(AUTH_KEY);
    } catch {
      // localStorage penuh / diblokir: sesi tetap jalan sampai refresh halaman
    }
  }
  cachedSession = session;
  emitAuth();
}

function sessionFromResponse(body: {
  user?: AuthUser;
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
}): AuthSession {
  const expiresIn = typeof body.expiresIn === "number" ? body.expiresIn : 900;
  return {
    user: body.user ?? getSession()?.user ?? { id: 0, username: "operator", role: "operator" },
    accessToken: body.accessToken,
    refreshToken: body.refreshToken,
    expiresAt: Date.now() + Math.max(expiresIn - 30, 60) * 1000,
  };
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Kode error ACK firmware v1.1.0 (README firmware, bagian ACK). */
const DEVICE_NACK_REASONS: Record<string, string> = {
  latched:
    "valve terkunci pengaman kebocoran. Reset latch di halaman Kalibrasi setelah kebocoran aman ≥60 detik.",
  unsafe: "belum aman — sensor kebocoran harus normal terus ≥60 detik sebelum latch bisa direset.",
  range: "nilai/mode tidak sesuai (mis. valve hanya bisa digerakkan di mode Manual).",
  busy: "alat sedang dalam sesi kalibrasi. Selesaikan atau batalkan dulu.",
  auth: "tanda tangan perintah tidak valid. Samakan DEVICE_TOKEN backend dengan secrets.h.",
  ts: "jam perintah berbeda jauh dari jam alat (NTP).",
  replay: "perintah dengan ID yang sama sudah pernah dijalankan.",
  nosensor: "sensor tidak terdeteksi.",
  spread: "pembacaan sensor belum stabil (sebaran >5%). Tunggu lalu ulangi.",
  unsupported: "perintah tidak didukung firmware ini.",
  uncalibrated: "sensor belum dikalibrasi.",
};

function describeError(status: number, body: Record<string, unknown>): string {
  const serverMessage =
    typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : "";

  // The device itself refused (firmware ACK ok:false); say why instead of blaming the broker.
  const nack = /Device rejected command(?: \((\w+)\))?/.exec(serverMessage);
  if (nack) {
    return `Ditolak alat: ${DEVICE_NACK_REASONS[nack[1] ?? ""] ?? `kode ${nack[1] ?? "tidak diketahui"}`}`;
  }
  if (serverMessage.toUpperCase().includes("PUBLIC_MQTT_TEST_MODE")) {
    return "Perintah dimatikan di PUBLIC_MQTT_TEST_MODE (mode uji broker publik) — firmware tidak boleh digerakkan dari sini.";
  }
  if (status === 401) return "Sesi backend berakhir. Login ulang.";
  if (status === 403) {
    return serverMessage || "Role akun ini tidak punya izin untuk aksi tersebut.";
  }
  if (status === 404) return "Data alat belum ada di backend.";
  if (status === 429) return "Terlalu banyak perintah — tunggu beberapa detik lalu coba lagi.";
  if (status === 503) return "Broker MQTT backend sedang offline, perintah tidak dikirim.";
  if (status === 502) return "Backend gagal meneruskan perintah ke broker MQTT.";
  if (status >= 500) return serverMessage || "Backend sedang bermasalah.";
  return serverMessage || `Permintaan ke backend gagal (HTTP ${status}).`;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export async function login(username: string, password: string): Promise<AuthSession> {
  if (!isApiConfigured) {
    throw new ApiError("NEXT_PUBLIC_API_URL belum diset — login backend tidak tersedia.");
  }
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/auth/login`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
  } catch {
    throw new ApiError("Backend tidak bisa dihubungi. Cek NEXT_PUBLIC_API_URL dan CORS.");
  }

  const body = await readJson(response);
  if (!response.ok) throw new ApiError(describeError(response.status, body), response.status);

  const session = sessionFromResponse(body as unknown as {
    user?: AuthUser;
    accessToken: string;
    refreshToken: string;
    expiresIn?: number;
  });
  writeSession(session);
  return session;
}

export async function logout(): Promise<void> {
  const session = getSession();
  if (session && isApiConfigured) {
    try {
      await fetch(`${API_URL}/api/auth/logout`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      });
    } catch {
      // offline: tetap hapus sesi lokal
    }
  }
  writeSession(null);
}

let refreshInFlight: Promise<AuthSession> | null = null;

/**
 * Single-flight: several protected requests can see an expired token at once.
 * Without this, each one rotates the refresh token and the backend treats the
 * second rotation as reuse, revoking the whole token family.
 */
async function refreshSession(session: AuthSession): Promise<AuthSession> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    let response: Response;
    try {
      response = await fetch(`${API_URL}/api/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({ refreshToken: session.refreshToken }),
      });
    } catch {
      throw new ApiError("Backend tidak bisa dihubungi saat memperbarui sesi.");
    }

    const body = await readJson(response);
    if (!response.ok) {
      writeSession(null);
      throw new ApiError(describeError(response.status, body), response.status);
    }

    const next = sessionFromResponse({
      user: session.user,
      ...(body as unknown as { accessToken: string; refreshToken: string; expiresIn?: number }),
    });
    writeSession(next);
    return next;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

/** Token akses yang masih berlaku; refresh otomatis kalau hampir kedaluwarsa. */
export async function getAccessToken(): Promise<string | null> {
  const session = getSession();
  if (!session) return null;
  if (session.expiresAt > Date.now()) return session.accessToken;
  try {
    const next = await refreshSession(session);
    return next.accessToken;
  } catch {
    return null;
  }
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  options: { auth?: boolean } = {},
): Promise<Record<string, unknown>> {
  const url = `${API_URL}${path}`;
  const withAuth = options.auth ?? true;

  const send = async (): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (!headers.has("Content-Type") && init.body) {
      headers.set("Content-Type", "application/json");
    }
    if (withAuth) {
      const token = await getAccessToken();
      if (!token) throw new ApiError("Butuh login backend untuk aksi ini.", 401);
      headers.set("Authorization", `Bearer ${token}`);
    }
    try {
      return await fetch(url, { ...init, headers, credentials: "include" });
    } catch {
      throw new ApiError("Backend tidak bisa dihubungi. Cek NEXT_PUBLIC_API_URL dan CORS.");
    }
  };

  let response = await send();
  if (response.status === 401 && withAuth) {
    const session = getSession();
    if (session) {
      try {
        await refreshSession(session);
        response = await send();
      } catch {
        // biarkan deskripsi error di bawah yang tampil
      }
    }
  }

  const body = await readJson(response);
  if (!response.ok) throw new ApiError(describeError(response.status, body), response.status);
  return body;
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

export type BackendSnapshot = {
  telemetry: Record<string, unknown> | null;
  state: Record<string, unknown> | null;
  online: boolean | null;
  receivedAt: string | null;
};

const deviceQuery = `?deviceId=${encodeURIComponent(DEVICE_ID)}`;

/** Ambil kondisi terakhir alat (dipakai saat halaman dibuka / WS reconnect). */
export async function fetchSnapshot(): Promise<BackendSnapshot> {
  if (!isApiConfigured) return { telemetry: null, state: null, online: null, receivedAt: null };
  if (!getSession()) return { telemetry: null, state: null, online: null, receivedAt: null };

  const body = await apiFetch(`/api/device/snapshot${deviceQuery}`);
  return {
    telemetry: (body.telemetry as Record<string, unknown> | undefined) ?? null,
    state: (body.state as Record<string, unknown> | undefined) ?? null,
    online: typeof body.online === "boolean" ? body.online : null,
    receivedAt: typeof body.receivedAt === "string" ? body.receivedAt : null,
  };
}

/** Tiket WebSocket 60 detik; browser tidak bisa set header Authorization pada WS. */
export async function getWsTicket(): Promise<string> {
  const body = await apiFetch("/api/auth/ws-ticket", { method: "POST" });
  if (typeof body.ticket !== "string" || body.ticket.length === 0) {
    throw new ApiError("Backend tidak mengirim tiket WebSocket.", 502);
  }
  return body.ticket;
}

export type CalibrationRequest =
  | { action: "begin"; sensor: string }
  | { action: "point"; sensor: "pressure_digester" | "pressure_collector"; kpa: number }
  | { action: "ph"; buffer: number }
  | { action: "mq"; sensor: "h2s" | "leak" | "leak_filter"; refPpm?: number }
  | { action: "set"; sensor: "ds18b20" | "dht22" | "flow"; value?: number; t?: number; h?: number }
  | { action: "tare"; sensor: "pressure_digester" | "pressure_collector" }
  | { action: "reset"; sensor: "pressure_digester" | "pressure_collector" | "ph" }
  | { action: "valve"; ms: number }
  | { action: "abort" }
  | { action: "selftest" };

export type CalibrationResult = {
  status: string;
  verificationStatus: string;
  commandId: string;
  ack: {
    id: string;
    ok: boolean;
    err?: string;
    result?: Record<string, unknown>;
  } | null;
  message: string;
};

export async function postCalibration(
  request: CalibrationRequest,
): Promise<CalibrationResult> {
  const body = await apiFetch("/api/calibration", {
    method: "POST",
    body: JSON.stringify({ deviceId: DEVICE_ID, ...request }),
  });

  return {
    status: typeof body.status === "string" ? body.status : "unknown",
    verificationStatus:
      typeof body.verificationStatus === "string" ? body.verificationStatus : "pending_execution",
    commandId: typeof body.commandId === "string" ? body.commandId : "",
    ack:
      body.ack && typeof body.ack === "object"
        ? (body.ack as CalibrationResult["ack"])
        : null,
    message:
      typeof body.message === "string" ? body.message : "Perintah kalibrasi terkirim.",
  };
}

export type DeviceConfigRequest = {
  security?: { authCmd?: boolean; authMsgs?: boolean };
  thresholds?: Record<string, number>;
  intervals?: { sampleMs?: number; telemetryMs?: number; stateMs?: number };
  valveMaxOpenMs?: number;
};

export async function postDeviceConfig(
  request: DeviceConfigRequest,
): Promise<{
  verificationStatus: string;
  commandId: string;
  ack: { id: string; ok: boolean; err?: string; result?: Record<string, unknown> } | null;
}> {
  const body = await apiFetch("/api/device/config", {
    method: "POST",
    body: JSON.stringify({ deviceId: DEVICE_ID, ...request }),
  });
  return {
    verificationStatus:
      typeof body.verificationStatus === "string" ? body.verificationStatus : "pending_execution",
    commandId: typeof body.commandId === "string" ? body.commandId : "",
    ack:
      body.ack && typeof body.ack === "object"
        ? (body.ack as { id: string; ok: boolean; err?: string; result?: Record<string, unknown> })
        : null,
  };
}

export type FirmwareManifest = {
  file: string;
  version: string;
  sha256: string;
  size: number;
  changelog: string;
  publishedAt: string;
};

export async function fetchFirmwareLatest(): Promise<{
  latest: FirmwareManifest;
  currentVersion: string | null;
}> {
  const body = await apiFetch(`/api/firmware/latest${deviceQuery}`);
  const latest = body.latest as FirmwareManifest | undefined;
  if (!latest || typeof latest.version !== "string") {
    throw new ApiError("Manifest firmware tidak ditemukan di backend.", 404);
  }
  return {
    latest,
    currentVersion: typeof body.currentVersion === "string" ? body.currentVersion : null,
  };
}

export async function uploadFirmware(
  version: string,
  file: File,
  changelog = "",
): Promise<FirmwareManifest> {
  const body = await apiFetch(
    `/api/firmware/upload?version=${encodeURIComponent(version)}&changelog=${encodeURIComponent(changelog)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    },
  );
  const manifest = body.manifest as FirmwareManifest | undefined;
  if (!manifest || typeof manifest.version !== "string") {
    throw new ApiError("Upload tidak mengembalikan manifest firmware.", 502);
  }
  return manifest;
}

export type DeviceConfigSnapshot = {
  config: Record<string, unknown>;
  receivedAt: string;
  signed: boolean;
};

export async function fetchDeviceConfig(): Promise<DeviceConfigSnapshot | null> {
  try {
    const body = await apiFetch(`/api/device/config${deviceQuery}`);
    return {
      config: (body.config as Record<string, unknown> | undefined) ?? {},
      receivedAt: typeof body.receivedAt === "string" ? body.receivedAt : "",
      signed: body.signed === true,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export async function installFirmware(): Promise<{
  version: string;
  verificationStatus: string;
  message: string;
}> {
  const body = await apiFetch("/api/firmware/install", {
    method: "POST",
    body: JSON.stringify({ deviceId: DEVICE_ID }),
  });
  return {
    version: typeof body.version === "string" ? body.version : "?",
    verificationStatus:
      typeof body.verificationStatus === "string" ? body.verificationStatus : "pending_execution",
    message: typeof body.message === "string" ? body.message : "Perintah OTA terkirim.",
  };
}

export type TelemetryHistoryResponse = {
  total: number;
  items: Array<{
    receivedAt: string;
    gasSinceStartTotalL: number | null;
    ph: number | null;
    temperatureC: number | null;
    h2sAfter: number | null;
  }>;
};

export async function fetchTelemetryHistory(limit = 500): Promise<TelemetryHistoryResponse["items"]> {
  // Newest first from the API, then reversed so counter deltas stay monotonic.
  const body = await apiFetch(`/api/history/telemetry${deviceQuery}&limit=${limit}&order=desc`);
  const items = (body.items ?? body.data ?? []) as TelemetryHistoryResponse["items"];
  return Array.isArray(items) ? items.slice().reverse() : [];
}

export type CommandResult = {
  /** `published` = broker sudah menerima perintah. */
  status: string;
  /** `pending_execution` = firmware belum tentu sudah mengeksekusi. */
  verificationStatus: string;
  message: string;
};

/**
 * Kirim perintah ke `nexgas/{deviceId}/cmd` lewat backend.
 * Backend jujur: status `published` + `pending_execution`, bukan ACK firmware.
 */
export async function postCommand(command: DeviceCommand): Promise<CommandResult> {
  if (!isApiConfigured) {
    throw new ApiError("NEXT_PUBLIC_API_URL belum diset — perintah tidak bisa dikirim.");
  }
  const body = await apiFetch("/api/command", {
    method: "POST",
    body: JSON.stringify({ deviceId: DEVICE_ID, command }),
  });

  return {
    status: typeof body.status === "string" ? body.status : "unknown",
    verificationStatus:
      typeof body.verificationStatus === "string"
        ? body.verificationStatus
        : "pending_execution",
    message:
      typeof body.message === "string"
        ? body.message
        : "Perintah terkirim ke topik MQTT alat (eksekusi tetap diatur firmware).",
  };
}

// ---------------------------------------------------------------------------
// Ekspor data (admin)
// ---------------------------------------------------------------------------

export type ExportFormat = "csv" | "csv-semicolon" | "json";

export type ExportDatasetKey = "telemetry" | "events" | "state" | "status" | "messages" | "audit";

export type ExportDatasetInfo = {
  key: ExportDatasetKey;
  label: string;
  description: string;
  columns: string[];
  deviceScoped: boolean;
  total: number;
  firstAt: string | null;
  lastAt: string | null;
};

export type ExportCatalog = {
  deviceId: string | null;
  defaultDeviceId: string;
  retentionDays: Partial<Record<ExportDatasetKey, number>>;
  datasets: ExportDatasetInfo[];
};

export async function fetchExportCatalog(deviceId?: string): Promise<ExportCatalog> {
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : "";
  return (await apiFetch(`/api/export/datasets${query}`)) as unknown as ExportCatalog;
}

export type ExportParams = {
  format: ExportFormat;
  deviceId?: string;
  /** ISO instant (inklusif). */
  from?: string;
  /** ISO instant (inklusif). */
  to?: string;
};

function fileNameFrom(response: Response, fallback: string): string {
  const header = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match?.[1] ?? fallback;
}

/**
 * Unduh file terautentikasi (Bearer) lalu simpan lewat browser. Endpoint ekspor
 * butuh header Authorization, jadi tidak bisa memakai `<a href>` biasa.
 */
async function apiDownload(path: string, fallbackName: string): Promise<{ fileName: string; bytes: number }> {
  const send = async (): Promise<Response> => {
    const token = await getAccessToken();
    if (!token) throw new ApiError("Butuh login backend untuk aksi ini.", 401);
    try {
      return await fetch(`${API_URL}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: "include",
      });
    } catch {
      throw new ApiError("Backend tidak bisa dihubungi. Cek NEXT_PUBLIC_API_URL dan CORS.");
    }
  };

  let response = await send();
  if (response.status === 401) {
    const session = getSession();
    if (session) {
      try {
        await refreshSession(session);
        response = await send();
      } catch {
        // pesan error di bawah
      }
    }
  }
  if (!response.ok) {
    throw new ApiError(describeError(response.status, await readJson(response)), response.status);
  }

  const blob = await response.blob();
  const fileName = fileNameFrom(response, fallbackName);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { fileName, bytes: blob.size };
}

export function downloadExport(dataset: ExportDatasetKey, params: ExportParams) {
  const query = new URLSearchParams({ format: params.format });
  if (params.deviceId) query.set("deviceId", params.deviceId);
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  try {
    query.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    // browser tanpa Intl time zone: kolom waktu lokal dilewati
  }
  const ext = params.format === "json" ? "json" : "csv";
  return apiDownload(`/api/export/${dataset}?${query.toString()}`, `nexgas-${dataset}.${ext}`);
}

export function downloadDatabaseBackup() {
  return apiDownload("/api/export/database", "nexgas.sqlite");
}
