export type Tone = "good" | "warn" | "neutral" | "danger";

export type LogEntry = {
  id: string;
  date: string;
  input: string;
  gas: string;
  status: { text: string; tone: Tone };
};

export type NotificationSeverity = "waspada" | "bahaya" | "info" | "jadwal";
export type NotificationCategory = "peringatan" | "info";

export type AppNotification = {
  id: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  badge: string;
  time: string;
  title: string;
  body: string;
  action: string;
  unread: boolean;
};

export type Threshold = { at: number; tone: "normal" | "warn" };

/** Satu tanda skala di bawah meter: posisi persen + label nilai (dan keterangan). */
export type ScaleTick = {
  at: number;
  label: string;
  caption?: string;
  tone?: "normal" | "warn";
};

export type FilterUnit = {
  id: string;
  kind: string;
  name: string;
  subtitle: string;
  status: { text: string; tone: Tone };
  /** null = tabung tidak punya sensor saturasi (bukan 0%). */
  saturation: number | null;
  thresholds: Threshold[];
  scale: ScaleTick[];
  noteTitle: string;
  noteBody: string;
  noteTone: Tone;
};

export type ReplacementLog = { id: string; title: string; meta: string };

export type Language = "id" | "jv" | "su";

export type ValveMode = "auto" | "manual";

/** Sumber data dashboard: alat asli lewat backend, atau simulator lokal. */
export type DeviceLink = "live" | "connecting" | "demo" | "offline";

/** Readback kalibrasi dari firmware v1.1.0 (`state.cal`). */
export type CalibrationReadback = {
  pd?: { ok?: boolean; scale?: number; offset?: number };
  pc?: { ok?: boolean; scale?: number; offset?: number };
  ph?: { ok?: boolean; v686?: number; v401?: number };
  mq?: { h2s?: number; leak?: number; leakFilter?: number };
  env?: { ds?: number; dhtT?: number; dhtH?: number };
  flow?: number;
};

/**
 * Payload `nexgas/<DEVICE_ID>/telemetry` dari firmware.
 * Nilai -1 berarti sensor belum memberi data valid (lihat `sensorValue()`).
 * Nama field sengaja sama persis dengan `buildTelemetryJson()` di firmware.
 */
export type Telemetry = {
  /** epoch UTC (detik) dari NTP; 0 = belum sinkron */
  ts: number;
  /** uptime alat (ms), selalu ada walau NTP gagal */
  uptimeMs: number;
  /** -1 selama MQ-136 kedua belum dipasang */
  h2sBefore: number;
  h2sAfter: number;
  /** MQ-4 kebocoran dekat filter/output (ppm), -1 = belum ada. */
  leakFilter: number;
  leak: number;
  pressureDigester: number;
  pressureCollector: number;
  temperature: number;
  humidity: number;
  gasLineTemperature: number;
  gasLineHumidity: number;
  ph: number;
  /** L/menit (firmware mengirim L/menit, dashboard menampilkan L/jam) */
  flow: number;
  gasSinceStartL: number;
  /** false selama pemanasan MQ / sensor gagal baca */
  sensorsReady: boolean;
  /** dBm, 0 = WiFi putus */
  rssi: number;
  /** Nilai mentah untuk wizard kalibrasi (v1.1.0). -1 = tidak tersedia. */
  rawPd: number;
  rawPc: number;
  phVolts: number;
  r0h2s: number;
  r0leakFilter: number;
  r0leak: number;
};

/**
 * Gabungan payload `.../state` + `.../status` + hasil turunan telemetry.
 * `computeNext()` (simulator) menghasilkan bentuk yang sama.
 */
export type SystemState = {
  telemetry: Telemetry;
  valveOpen: boolean;
  valveMode: ValveMode;
  filterHealth: number;
  filterWarning: boolean;
  leakWarning: boolean;
  /** auto valve terkunci sampai kalibrasi 2 titik tekanan selesai */
  pressureCalibrated: boolean;
  phCalibrated: boolean;
  /** jumlah sampel telemetry yang masih di buffer alat (offline) */
  buffered: number;
  firmware: string;
  deviceId: string;
  /** `null` = alat belum pernah mengirim readback kalibrasi. */
  cal: CalibrationReadback | null;
  leakLatched: boolean;
  calSensor: string;
  /** Saklar keamanan yang dilaporkan alat. */
  authCmd: boolean;
  authMsgs: boolean;
  deviceOnline: boolean;
  /** epoch ms terakhir ada data masuk ke dashboard */
  lastSeen: number | null;
};

/** Payload `.../state` (retained) dari firmware. */
export type FirmwareState = Partial<{
  valveOpen: boolean;
  valveMode: ValveMode;
  filterWarning: boolean;
  leakWarning: boolean;
  filterHealth: number;
  pressureCalibrated: boolean;
  phCalibrated: boolean;
  sensorsReady: boolean;
  buffered: number;
  uptimeMs: number;
  firmware: string;
}>;

/** Payload `.../event` dari firmware. */
export type FirmwareEvent = {
  ts?: number;
  uptimeMs?: number;
  type: string;
  severity?: "info" | "waspada" | "bahaya";
  message?: string;
};

/** Perintah untuk topik `.../cmd` (lihat `handleCommand()` di firmware). */
export type DeviceCommand =
  | { mode: ValveMode }
  | { valve: "open" | "close" }
  | { tare: true }
  | { leak_reset: true }
  | {
      cal_pressure_point: {
        sensor: "digester" | "collector";
        kpa: number;
      };
    }
  | { cal_mq: { gas: "h2s" | "leak" | "leak_filter"; ref_ppm: number } }
  | { cal_ph: { ph: number } };
