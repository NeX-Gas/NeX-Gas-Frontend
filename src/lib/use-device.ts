"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyMessage,
  DEVICE_WS_URL,
  isDemoMode,
  messagesFromSnapshot,
  parseBackendMessage,
  STALE_AFTER_MS,
  type DeviceMessage,
} from "@/lib/device";
import {
  ApiError,
  fetchSnapshot,
  getSession,
  getWsTicket,
  isApiConfigured,
  postCommand,
  subscribeAuth,
} from "@/lib/api";
import { computeNext, emptySystem, initialSystem } from "@/lib/system";
import type {
  AppNotification,
  DeviceCommand,
  DeviceLink,
  FirmwareEvent,
  SystemState,
} from "@/lib/types";

const DEMO_TICK_MS = 2500;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15_000;
const WATCHDOG_TICK_MS = 5_000;
/** Gateway backend mem-ping tiap 30s; klien kirim ping supaya koneksi tidak diputus. */
const PING_INTERVAL_MS = 25_000;

export type DeviceClient = {
  state: SystemState;
  link: DeviceLink;
  lastError: string | null;
  /** Kirim perintah ke backend (`POST /api/command`). True = published ke broker. */
  sendCommand: (command: DeviceCommand) => Promise<boolean>;
  /** Update optimistis; data dari alat akan menimpanya lagi. */
  patch: (updater: (prev: SystemState) => SystemState) => void;
  /** Ambil ulang kondisi terakhir dari REST (butuh login backend). */
  refresh: () => void;
};

/**
 * Satu-satunya pintu masuk data alat.
 *
 * - `NEXT_PUBLIC_WS_URL` kosong -> mode demo, jalankan simulator.
 * - diisi (mis. `wss://api.nex-gas.id/ws`) -> data asli dari backend.
 *
 * WebSocket backend (lihat `NeX-Gas-Backend`):
 *   { type: "telemetry", deviceId, data, frontend }
 *   { type: "state",     deviceId, data, frontend }
 *   { type: "status",    deviceId, data: { status } }
 *   { type: "event",     deviceId, data, notification }
 *
 * Perintah TIDAK lewat WebSocket: memakai REST `POST /api/command`
 * (Bearer JWT, role operator/admin).
 */
export function useDevice(
  onEvent?: (event: FirmwareEvent) => void,
  onNotification?: (notification: AppNotification) => void,
): DeviceClient {
  const [state, setState] = useState<SystemState>(
    isDemoMode ? initialSystem : emptySystem,
  );
  const [link, setLink] = useState<DeviceLink>(
    isDemoMode ? "demo" : "connecting",
  );
  const [lastError, setLastError] = useState<string | null>(null);
  const [authNonce, setAuthNonce] = useState(0);
  const onEventRef = useRef(onEvent);
  const onNotificationRef = useRef(onNotification);
  const socketRef = useRef<WebSocket | null>(null);
  const stateRef = useRef(state);

  useEffect(() => {
    onEventRef.current = onEvent;
    onNotificationRef.current = onNotification;
  }, [onEvent, onNotification]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const applyIncoming = useCallback((message: DeviceMessage) => {
    if (message.type === "event") onEventRef.current?.(message.payload);
    setState((prev) => applyMessage(prev, message).state);
  }, []);

  /** Isi state dari REST; dipakai saat halaman dibuka dan tiap reconnect. */
  const hydrate = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      if (!isApiConfigured) return;
      try {
        const snapshot = await fetchSnapshot();
        if (isCancelled()) return;
        messagesFromSnapshot(snapshot).forEach(applyIncoming);
        // Logged out, the snapshot is empty; keep the "login" hint from connect().
        if (getSession()) setLastError(null);
      } catch (error) {
        if (isCancelled()) return;
        setLastError(
          error instanceof ApiError ? error.message : "Gagal mengambil snapshot backend",
        );
      }
    },
    [applyIncoming],
  );

  // ---- mode demo: simulator lokal, perilaku UI tetap sama ----
  useEffect(() => {
    if (!isDemoMode) return;
    const id = setInterval(() => {
      setState((prev) => computeNext(prev));
    }, DEMO_TICK_MS);
    return () => clearInterval(id);
  }, []);

  // ---- mode live: WebSocket ke backend ----
  useEffect(() => {
    if (isDemoMode) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      void hydrate(() => cancelled);
      setLink((prev) => (prev === "live" ? prev : "connecting"));

      let ticket: string | null = null;
      if (getSession()) {
        try {
          ticket = await getWsTicket();
        } catch (error) {
          if (cancelled) return;
          setLastError(
            error instanceof ApiError ? error.message : "Gagal mengambil tiket WebSocket",
          );
        }
      }
      if (cancelled) return;

      if (!ticket) {
        setLink("offline");
        setLastError("Login backend untuk menerima data live (WebSocket butuh tiket).");
        return;
      }

      let socket: WebSocket;
      try {
        // "/ws" relatif -> ws(s)://<host dashboard>/ws
        const wsUrl = new URL(DEVICE_WS_URL, window.location.href);
        wsUrl.protocol = wsUrl.protocol.replace(/^http/, "ws");
        wsUrl.searchParams.set("ticket", ticket);
        socket = new WebSocket(wsUrl);
      } catch (error) {
        setLastError(error instanceof Error ? error.message : "URL tidak valid");
        setLink("offline");
        return;
      }
      socketRef.current = socket;

      socket.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setLink("live");
        setLastError(null);
        // Segarkan data terakhir lewat REST (kalau sudah login).
        void hydrate(() => cancelled);
        pingTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "ping" }));
          }
        }, PING_INTERVAL_MS);
      };

      socket.onmessage = (event) => {
        if (cancelled) return;
        try {
          const parsed = parseBackendMessage(JSON.parse(event.data as string));
          if (!parsed) return;
          if (parsed.notification) {
            // Backend already produced the notification; do not create a second one.
            onNotificationRef.current?.(parsed.notification);
            setState((prev) => applyMessage(prev, parsed.message).state);
          } else {
            applyIncoming(parsed.message);
          }
        } catch {
          setLastError("Payload backend bukan JSON yang valid");
        }
      };

      socket.onerror = () => {
        if (!cancelled) setLastError("Koneksi WebSocket ke backend gagal");
      };

      socket.onclose = () => {
        if (cancelled) return;
        if (pingTimer) clearInterval(pingTimer);
        socketRef.current = null;
        setLink("offline");
        attempt += 1;
        const delay = Math.min(
          RECONNECT_BASE_MS * 2 ** Math.min(attempt, 5),
          RECONNECT_MAX_MS,
        );
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [applyIncoming, hydrate, authNonce]);

  // ---- setelah login/logout: hidrasi ulang + reconnect dengan tiket baru ----
  useEffect(() => {
    if (isDemoMode) return;
    return subscribeAuth(() => {
      setAuthNonce((n) => n + 1);
      if (getSession()) void hydrate();
    });
  }, [hydrate]);

  // ---- watchdog: tandai alat offline kalau data berhenti atau belum pernah ada data ----
  useEffect(() => {
    if (isDemoMode) return;
    const id = setInterval(() => {
      const { lastSeen, deviceOnline } = stateRef.current;
      if (deviceOnline) {
        if (!lastSeen || Date.now() - lastSeen > STALE_AFTER_MS) {
          setState((prev) =>
            prev.deviceOnline ? { ...prev, deviceOnline: false } : prev,
          );
        }
      }
    }, WATCHDOG_TICK_MS);
    return () => clearInterval(id);
  }, []);

  const patch = useCallback((updater: (prev: SystemState) => SystemState) => {
    setState((prev) => updater(prev));
  }, []);

  const refresh = useCallback(() => {
    void hydrate();
  }, [hydrate]);

  const sendCommand = useCallback(async (command: DeviceCommand): Promise<boolean> => {
    if (!isApiConfigured) {
      setLastError(
        "NEXT_PUBLIC_API_URL belum diset — perintah butuh REST backend, bukan WebSocket.",
      );
      return false;
    }
    if (!getSession()) {
      setLastError("Login backend dulu (role operator/admin) untuk mengirim perintah.");
      return false;
    }

    try {
      const result = await postCommand(command);
      if (result.status !== "published") {
        setLastError(result.message);
        return false;
      }
      // "pending_execution" adalah status normal: broker sudah menerima,
      // firmware belum tentu mengeksekusi. Konfirmasi datang lewat topik state.
      setLastError(null);
      return true;
    } catch (error: unknown) {
      setLastError(
        error instanceof ApiError ? error.message : "Gagal mengirim perintah ke backend",
      );
      return false;
    }
  }, []);

  return { state, link, lastError, sendCommand, patch, refresh };
}
