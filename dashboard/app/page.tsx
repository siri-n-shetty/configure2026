"use client";

import {
  forwardRef,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ComponentType, Ref } from "react";
import AlertFeed from "../components/AlertFeed";
import FleetBrief from "../components/FleetBrief";
import FleetKPIStrip from "../components/FleetKPIStrip";
import ReplayControls from "../components/ReplayControls";
import VehicleDetailPanel from "../components/VehicleDetailPanel";
import { isReplaySession, REPLAY_URL, type ReplaySession } from "../lib/replay";
import type { Brief, AttentionItem } from "../lib/brief";
import { canShowAllNormal, isFresh, mergeLatest } from "../lib/status";
import { displayReceivedVehicle } from "../lib/received";
import type { GlobeMapHandle } from "../components/GlobeMap";
import type { VehicleMapHandle } from "../components/VehicleMap";
import type { MapView } from "../lib/mapView";
import { buildVehicleNumbers, vehicleNumberLabel } from "../lib/vehicle";

type MapProps = {
  vehicles: Vehicle[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  focusNonce?: number;
  active?: boolean;
};

// Client-only loaders that forward refs so the camera can be copied between
// the two maps when the view changes.
const VehicleMap = forwardRef<VehicleMapHandle, MapProps>(
  function VehicleMap(props, ref) {
    const [Component, setComponent] = useState<ComponentType<
      MapProps & { ref?: Ref<VehicleMapHandle> }
    > | null>(null);

    useEffect(() => {
      import("../components/VehicleMap").then((mod) =>
        setComponent(() => mod.default as ComponentType<
          MapProps & { ref?: Ref<VehicleMapHandle> }
        >)
      );
    }, []);

    return Component ? <Component {...props} ref={ref} /> : null;
  }
);

const GlobeMap = forwardRef<GlobeMapHandle, MapProps>(function GlobeMap(
  props,
  ref
) {
  const [Component, setComponent] = useState<ComponentType<
    MapProps & { ref?: Ref<GlobeMapHandle> }
  > | null>(null);

  useEffect(() => {
    import("../components/GlobeMap").then((mod) =>
      setComponent(() => mod.default as ComponentType<
        MapProps & { ref?: Ref<GlobeMapHandle> }
      >)
    );
  }, []);

  return Component ? <Component {...props} ref={ref} /> : null;
});

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export type TrailPoint = [number, number];

export interface Vehicle {
  vehicle_id: string;
  vehicle_name: string;
  latitude: number | null;
  longitude: number | null;
  // Chart alias for the received engine temperature; never a cargo sensor.
  temperature_celsius: number | null;
  engine_temp_c?: number | null;
  coolant_temp_c?: number | null;
  rpm?: number | null;
  fuel_level_pct?: number | null;
  tire_pressure_psi?: Record<string, unknown> | null;
  ignition?: string | null;
  source?: string;
  severity: "normal" | "warning" | "unknown";
  cause: string;
  speed_kmh?: number | null;
  trail?: TrailPoint[];
  last_updated: string | null;
  run_id?: string;
  contexts?: Record<string, VehicleContext>;
}

export interface TempReading {
  ts: number;
  temp: number;
  severity: string;
}

export interface VehicleContext {
  timestamp: string;
  context_kind: string;
  source_asset_id: string;
  message: string;
  severity: string;
  metrics: Record<string, unknown>;
  correlation_method?: string;
  correlation_slot?: number | null;
  correlation_slot_count?: number;
}

export type AuditKind = "received" | "context" | "alert";

export interface AuditEvent {
  audit_id: string;
  vehicle_id: string;
  timestamp: string;
  kind: AuditKind;
  data: Record<string, unknown>;
}

export interface Alert {
  alert_id: string;
  vehicle_id: string;
  vehicle_name: string;
  timestamp: string;
  updated_at?: string;
  severity: string;
  cause?: string;
  current_temp?: number | null;
  message: string;
  source?: string;
  context_kind?: string;
  source_asset_id?: string;
  metrics?: Record<string, unknown>;
}

export interface TelemetrySample {
  vehicle_id: string;
  vehicle_name?: string;
  source?: string;
  timestamp: string | null;
  temperature_celsius: number | null;
  engine_temp_c?: number | null;
  speed_kmh?: number | null;
  fuel_level_pct?: number | null;
  ignition?: string | null;
  severity: string;
  cause: string;
  latitude?: number | null;
  longitude?: number | null;
  run_id?: string;
}

function telemetrySample(v: Vehicle): TelemetrySample {
  return {
    vehicle_id: v.vehicle_id,
    vehicle_name: v.vehicle_name,
    source: v.source,
    timestamp: v.last_updated,
    temperature_celsius: v.engine_temp_c ?? v.temperature_celsius,
    engine_temp_c: v.engine_temp_c,
    speed_kmh: v.speed_kmh,
    fuel_level_pct: v.fuel_level_pct,
    ignition: v.ignition,
    severity: v.severity,
    cause: v.cause,
    latitude: v.latitude,
    longitude: v.longitude,
    run_id: v.run_id,
  };
}

const AUDIT_KIND_BY_EVENT: Record<string, AuditKind> = {
  telemetry: "received",
  alerts: "alert",
  context: "context",
};

function auditEventFrom(type: string, data: Record<string, unknown>): AuditEvent | null {
  const kind = AUDIT_KIND_BY_EVENT[type];
  const vehicleId = typeof data.vehicle_id === "string" ? data.vehicle_id : "";
  const stamp = data.timestamp ?? data.last_updated;
  const timestamp = typeof stamp === "string" ? stamp : "";
  if (!kind || !vehicleId || !timestamp) return null;
  const rawId = data.alert_id;
  const suffix = typeof rawId === "string" ? rawId : `${vehicleId}:${timestamp}`;
  return {
    audit_id: `${kind}:${suffix}`,
    vehicle_id: vehicleId,
    timestamp,
    kind,
    data,
  };
}

function toTempReadings(samples: TelemetrySample[]): TempReading[] {
  return samples
    .filter((s) => s.timestamp && s.temperature_celsius != null)
    .map((s) => ({
      ts: new Date(s.timestamp as string).getTime(),
      temp: s.temperature_celsius as number,
      severity: s.severity,
    }))
    .filter((r) => Number.isFinite(r.ts))
    .sort((a, b) => a.ts - b.ts);
}

function MetricGuide() {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="ui-button h-6 w-6 rounded-full p-0 text-center"
        aria-label="Metric definitions"
      >
        ?
      </button>
      {open && (
        <div className="ui-panel absolute right-0 top-8 z-50 w-[min(22rem,85vw)] rounded-lg p-4 text-xs leading-relaxed ui-muted">
          <div className="ui-kicker mb-3">How to read this</div>
          <dl className="space-y-3">
            <div>
              <dt className="font-medium text-[#e6eaf0]">Engine temperature</dt>
              <dd className="mt-0.5">
                The received <code>engineTemp</code> field from the official
                telematics stream. It is not a cargo sensor and no setpoint is
                inferred.
              </dd>
            </div>
            <div>
              <dt className="font-medium text-[#e6eaf0]">Health attention</dt>
              <dd className="mt-0.5">
                A warning is raised only when a received vehicle-health or
                driver-behaviour metric crosses the published rule threshold.
                Nominal means no rule was crossed, not that a fault is impossible.
              </dd>
            </div>
            <div>
              <dt className="font-medium text-[#e6eaf0]">Context streams</dt>
              <dd className="mt-0.5">
                Vehicle health, driver safety, shipment counts and observed GPS
                cells come from the Condense Data Simulator. No route, stop,
                depot or cargo profile is invented.
              </dd>
            </div>
            <div>
              <dt className="font-medium text-[#e6eaf0]">History</dt>
              <dd className="mt-0.5">
                Durable received telemetry and context observations. Generated
                cargo-excursion records from earlier processor versions are not
                shown as current evidence.
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}

function SelectedVehiclePanel({
  vehicle,
  vehicleNumber,
  contexts,
  onOpenDetails,
  onClose,
}: {
  vehicle: Vehicle;
  vehicleNumber?: number;
  contexts: Record<string, VehicleContext>;
  onOpenDetails: () => void;
  onClose: () => void;
}) {
  const color =
    vehicle.severity === "warning"
      ? "#d4a72c"
      : vehicle.severity === "unknown"
        ? "#8b95a3"
        : "#4f9e78";
  const stateLabel =
    vehicle.severity === "warning"
      ? "Attention"
      : vehicle.severity === "unknown"
        ? "Unknown / stale"
        : "Nominal";
  const engineTemp = vehicle.engine_temp_c ?? vehicle.temperature_celsius;
  const coolantTemp = contexts["vehicle-health"]?.metrics?.coolant_temp_c;

  return (
    <div className="ui-panel absolute right-4 top-4 z-[1100] w-56 rounded-lg p-3 text-xs">
      <div className="flex items-center justify-between">
        <span
          className="font-medium text-[#e6eaf0]"
          title={`Received ID ${vehicle.vehicle_id}`}
        >
          {vehicleNumber
            ? vehicleNumberLabel(vehicle.vehicle_id, { [vehicle.vehicle_id]: vehicleNumber })
            : vehicle.vehicle_name}
        </span>
        <button
          onClick={onClose}
          className="text-[#5f6a78] hover:text-[#e6eaf0]"
          aria-label="Close vehicle details"
        >
          ×
        </button>
      </div>
      <div className="ui-kicker mt-1">Received telematics</div>

      <div className="mt-3 grid grid-cols-2 gap-y-2">
        <span className="ui-muted">Engine</span>
        <span className="text-right font-mono text-[#e6eaf0]" style={{ color }}>
          {engineTemp != null ? `${engineTemp.toFixed(1)}°C` : "—"}
        </span>

        <span className="ui-muted">Coolant</span>
        <span className="text-right font-mono text-[#c7ced8]">
          {typeof coolantTemp === "number" ? `${coolantTemp.toFixed(1)}°C` : "—"}
        </span>

        <span className="ui-muted">Speed</span>
        <span className="text-right font-mono text-[#c7ced8]">
          {vehicle.speed_kmh != null ? `${vehicle.speed_kmh.toFixed(0)} km/h` : "—"}
        </span>

        <span className="ui-muted">Fuel</span>
        <span className="text-right font-mono text-[#c7ced8]">
          {vehicle.fuel_level_pct != null ? `${vehicle.fuel_level_pct.toFixed(0)}%` : "—"}
        </span>

        <span className="ui-muted">Ignition</span>
        <span className="text-right font-mono capitalize text-[#c7ced8]">{vehicle.ignition ?? "—"}</span>
      </div>

      <div className="mt-3 flex items-center gap-1.5 text-[10px] ui-muted">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
        {stateLabel}
      </div>

      <button onClick={onOpenDetails} className="ui-button mt-3 w-full">
        Details &amp; chart →
      </button>
    </div>
  );
}

export default function Dashboard() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [history, setHistory] = useState<Record<string, TelemetrySample[]>>({});
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [contexts, setContexts] = useState<
    Record<string, Record<string, VehicleContext>>
  >({});
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [streamStatus, setStreamStatus] = useState<{
    kafka_status: string; last_received_at: string | null; last_event_time: string | null;
  } | null>(null);
  const [brief, setBrief] = useState<Brief | null>(null);
  const snapshotSeen = useRef(false);
  const [view, setView] = useState<"globe" | "map">("globe");
  const globeMapRef = useRef<GlobeMapHandle>(null);
  const flatMapRef = useRef<VehicleMapHandle>(null);
  const [feedOpen, setFeedOpen] = useState(true);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(
    null
  );
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [focusNonce, setFocusNonce] = useState(0);
  const [mode, setMode] = useState<"live" | "replay">("live");
  const modeRef = useRef<"live" | "replay">("live");
  const [replay, setReplay] = useState<ReplaySession | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const liveStateRef = useRef<{
    vehicles: Vehicle[];
    alerts: Alert[];
    history: Record<string, TelemetrySample[]>;
    contexts: Record<string, Record<string, VehicleContext>>;
    audit: AuditEvent[];
    brief: Brief | null;
  } | null>(null);
  // Read through a function so async work cannot be narrowed to one mode by TS.
  const isReplay = () => modeRef.current === "replay";

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // REST first load makes the demo render immediately; SSE then keeps it live.
  useEffect(() => {
    let active = true;

    const fetchJson = async <T,>(path: string): Promise<T> => {
      const response = await fetch(`${API_URL}${path}`);
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      return (await response.json()) as T;
    };

    Promise.all([
      fetchJson<Vehicle[]>("/api/vehicles"),
      fetchJson<Alert[]>("/api/alerts"),
      fetchJson<Record<string, TelemetrySample[]>>("/api/history"),
      fetchJson<Record<string, Record<string, VehicleContext>>>("/api/context"),
      fetchJson<AuditEvent[]>("/api/audit"),
    ])
      .then(([vs, as, hist, ctx, auditEvents]) => {
        if (!active || snapshotSeen.current || isReplay()) return;
        setVehicles(vs);
        setAlerts(as);
        setHistory(hist);
        setContexts(ctx);
        setAudit(auditEvents);
      })
      .catch(() => {
        // SSE snapshot is still available if REST is temporarily unavailable.
      });

    return () => {
      active = false;
    };
  }, []);

  // Decision brief is derived server-side and polled separately. A missing
  // endpoint simply leaves the brief in its waiting state.
  useEffect(() => {
    let active = true;
    const loadBrief = async () => {
      if (isReplay()) return;
      try {
        const response = await fetch(`${API_URL}/api/brief`);
        if (!response.ok) return;
        const data = (await response.json()) as Brief;
        if (active && !isReplay()) setBrief(data);
      } catch {
        // Keep the last good brief if the decision endpoint is unavailable.
      }
    };
    loadBrief();
    const timer = setInterval(loadBrief, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const es = new EventSource(`${API_URL}/events`);

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    const appendAudit = (type: string, data: Record<string, unknown>) => {
      const record = auditEventFrom(type, data);
      if (!record) return;
      setAudit((prev) =>
        [record, ...prev.filter((item) => item.audit_id !== record.audit_id)].slice(0, 2000)
      );
    };

    es.onmessage = (e: MessageEvent) => {
      // A recorded session must not be overwritten by live Kafka events.
      if (isReplay()) return;
      let event: { type: string; data: unknown };
      try { event = JSON.parse(e.data); } catch { return; }

      if (event.type === "snapshot") {
        const snap = event.data as {
          vehicles: Vehicle[];
          alerts: Alert[];
          history?: Record<string, TelemetrySample[]>;
          temp_history?: Record<string, TelemetrySample[]>;
          contexts?: Record<string, Record<string, VehicleContext>>;
          audit?: AuditEvent[];
          stream_status?: typeof streamStatus;
        };
        snapshotSeen.current = true;
        setVehicles(snap.vehicles ?? []);
        setAlerts(snap.alerts ?? []);
        setHistory(snap.history ?? snap.temp_history ?? {});
        setContexts(snap.contexts ?? {});
        setAudit(snap.audit ?? []);
        setStreamStatus(snap.stream_status ?? null);
        return;
      }

      if (event.type === "stream_status") {
        setStreamStatus(event.data as typeof streamStatus);
        return;
      }

      if (event.type === "telemetry") {
        const v = event.data as Vehicle;
        if (!v.vehicle_id || v.temperature_celsius == null) {
          return;
        }
        setVehicles((prev) => mergeLatest(prev, [v], (row) => row.vehicle_id, (row) => row.last_updated));

        setHistory((prev) => {
          const sample = telemetrySample(v);
          const existing = prev[v.vehicle_id] ?? [];
          const last = existing[existing.length - 1];
          if (!sample.timestamp || existing.some((row) => row.timestamp === sample.timestamp)) return prev;

          // A new simulator run generates a new fleet; do not mix old samples.
          const base =
            last?.run_id && sample.run_id && last.run_id !== sample.run_id
              ? []
              : existing;
          return {
            ...prev,
            [v.vehicle_id]: [...base, sample].sort((a, b) => Date.parse(a.timestamp ?? "") - Date.parse(b.timestamp ?? "")).slice(-120),
          };
        });
        appendAudit("telemetry", v as unknown as Record<string, unknown>);
        return;
      }

      if (event.type === "vehicles_removed" || event.type === "vehicles_stale") {
        const removed = new Set(
          (event.data as { vehicle_ids?: string[] }).vehicle_ids ?? []
        );
        if (removed.size) {
          setVehicles((prev) => prev.map((v) => removed.has(v.vehicle_id) ? { ...v, severity: "unknown" } : v));
        }
        return;
      }

      if (event.type === "alerts") {
        const a = event.data as Alert;
        setAlerts((prev) => mergeLatest(prev, [a], (row) => row.alert_id, (row) => row.timestamp)
          .sort((x, y) => Date.parse(y.timestamp) - Date.parse(x.timestamp)).slice(0, 100));
        appendAudit("alerts", a as unknown as Record<string, unknown>);
        return;
      }

      if (event.type === "context") {
        const record = event.data as Alert & {
          context?: VehicleContext;
        };
        const context = record.context ?? {
          timestamp: record.timestamp,
          context_kind: record.context_kind ?? "context",
          source_asset_id: record.source_asset_id ?? "unknown",
          message: record.message,
          severity: record.severity,
          metrics: record.metrics ?? {},
        };
        if (!record.vehicle_id || !context.context_kind) return;
        setContexts((prev) => ({
          ...prev,
          [record.vehicle_id]: {
            ...(prev[record.vehicle_id] ?? {}),
            [context.context_kind]: context,
          },
        }));
        appendAudit("context", record as unknown as Record<string, unknown>);
        return;
      }

    };

    return () => es.close();
  }, []);

  // Recorded replay mode reuses the live dashboard components but freezes the
  // clock at each recorded frame instead of following the Kafka feed.
  const frameCount = replay?.frames.length ?? 0;
  const currentFrame = replay?.frames[Math.min(frameIndex, frameCount - 1)] ?? null;
  const effectiveNow = currentFrame ? Date.parse(currentFrame.t) || now : now;

  useEffect(() => {
    if (mode !== "replay" || !currentFrame) return;
    setVehicles(currentFrame.vehicles);
    setAlerts([]);
    setHistory(currentFrame.history);
    setContexts(currentFrame.contexts);
    setAudit(currentFrame.audit);
    setBrief(currentFrame.brief);
  }, [mode, currentFrame]);

  useEffect(() => {
    if (mode === "replay" && frameCount > 0 && frameIndex >= frameCount - 1) {
      setPlaying(false);
    }
  }, [mode, frameCount, frameIndex]);

  useEffect(() => {
    if (mode !== "replay" || !playing || frameCount < 2) return;
    const timer = setInterval(() => {
      setFrameIndex((index) => Math.min(index + 1, frameCount - 1));
    }, Math.round(1100 / speed));
    return () => clearInterval(timer);
  }, [mode, playing, speed, frameCount]);

  const toggleMode = async () => {
    if (mode === "live") {
      liveStateRef.current = { vehicles, alerts, history, contexts, audit, brief };
      if (!replay) {
        try {
          const response = await fetch(REPLAY_URL);
          if (!response.ok) return;
          const data = (await response.json()) as unknown;
          if (!isReplaySession(data)) return;
          setReplay(data);
        } catch {
          return;
        }
      }
      setFrameIndex(0);
      setPlaying(true);
      modeRef.current = "replay";
      setMode("replay");
      return;
    }

    modeRef.current = "live";
    setMode("live");
    setPlaying(false);
    const saved = liveStateRef.current;
    if (saved) {
      setVehicles(saved.vehicles);
      setAlerts(saved.alerts);
      setHistory(saved.history);
      setContexts(saved.contexts);
      setAudit(saved.audit);
      setBrief(saved.brief);
    }
  };

  // A legacy negative cargo alias must never be relabelled as engine temperature.
  const displayVehicles = vehicles.filter((v) => v.source === "received_telematics")
    .map((v) => displayReceivedVehicle(
      v,
      contexts[v.vehicle_id] ?? v.contexts ?? {},
      effectiveNow,
      mode === "replay" || connected,
    ));
  const vehicleNumbers = buildVehicleNumbers(displayVehicles.map((v) => v.vehicle_id));
  const telemetryLive = mode === "live" && connected
    && streamStatus?.kafka_status === "receiving"
    && isFresh(streamStatus.last_event_time, now) && isFresh(streamStatus.last_received_at, now);
  const unknownCount = displayVehicles.filter((v) => v.severity === "unknown").length;
  const attentionVehicles = displayVehicles.filter(
    (v) => v.severity === "warning"
  ).length;

  // Calculate stream lag from last event time
  const streamLag = streamStatus?.last_event_time
    ? Math.max(0, (effectiveNow - new Date(streamStatus.last_event_time).getTime()) / 1000)
    : null;

  const selectedVehicle = displayVehicles.find(
    (v) => v.vehicle_id === selectedVehicleId
  );
  const selectedDecision: AttentionItem | null =
    brief?.attention_ranking.find((row) => row.vehicle_id === selectedVehicleId) ?? null;
  const detailHistory = toTempReadings(history[selectedVehicleId ?? ""] ?? []);

  const selectVehicle = (vehicleId: string) => {
    setSelectedVehicleId(vehicleId);
    // A fresh nonce re-centres the active map even if the same vehicle is
    // selected again from an alert card.
    setFocusNonce((n) => n + 1);
  };

  const switchView = (next: "globe" | "map") => {
    if (next === view) return;

    const source: MapView | null =
      view === "globe"
        ? globeMapRef.current?.getView() ?? null
        : flatMapRef.current?.getView() ?? null;
    const target =
      next === "globe" ? globeMapRef.current : flatMapRef.current;

    if (source && target) target.applyView(source);
    setView(next);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#080b10] text-[#e6eaf0]">
      <header className="flex shrink-0 items-center gap-4 border-b ui-hairline px-4 py-2">
        <div className="flex items-baseline gap-2 text-sm font-medium">
          ColdChain
          <span className="hidden text-[10px] font-normal ui-muted sm:inline">
            {mode === "replay" ? "/ Condense recorded replay" : "/ Condense live"}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] ui-muted">
          <span>{displayVehicles.length} vehicles</span>
          {unknownCount > 0 && <span>{unknownCount} stale / unknown</span>}
          {attentionVehicles > 0 && <span>{attentionVehicles} attention</span>}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <button onClick={toggleMode} className="ui-button">
            {mode === "live" ? "Replay" : "Live"}
          </button>
          <div className="flex items-center gap-1 rounded-md border ui-hairline p-0.5">
            <button
              onClick={() => switchView("globe")}
              className={`rounded px-2 py-0.5 text-[11px] ${
                view === "globe" ? "ui-button ui-button-active" : "ui-button border-transparent"
              }`}
            >
              Globe
            </button>
            <button
              onClick={() => switchView("map")}
              className={`rounded px-2 py-0.5 text-[11px] ${
                view === "map" ? "ui-button ui-button-active" : "ui-button border-transparent"
              }`}
            >
              Map
            </button>
          </div>
          <button
            onClick={() => setFeedOpen((v) => !v)}
            className="ui-button"
          >
            {feedOpen ? "Hide feed" : "Feed"}
          </button>
          <span className="flex items-center gap-1.5 text-[10px] ui-muted">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                background: mode === "replay"
                  ? "#8b95a3"
                  : telemetryLive
                    ? "#4f9e78"
                    : connected
                      ? "#d4a72c"
                      : "#5f6a78",
              }}
            />
            {mode === "replay"
              ? "recorded"
              : telemetryLive ? "live" : connected ? "stale" : "connecting"}
          </span>
          <MetricGuide />
        </div>
      </header>

      <main className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {/* Keep both maps mounted so switching views preserves camera,
              zoom, pan and selection instead of rebuilding them. */}
          <div
            aria-hidden={view !== "globe"}
            className={`absolute inset-0 ${
              view === "globe"
                ? "z-10"
                : "pointer-events-none z-0 opacity-0"
            }`}
          >
            <GlobeMap
              ref={globeMapRef}
              vehicles={displayVehicles}
              selectedVehicleId={selectedVehicleId}
              onSelect={selectVehicle}
              focusNonce={focusNonce}
              active={view === "globe"}
            />
          </div>
          <div
            aria-hidden={view !== "map"}
            className={`absolute inset-0 ${
              view === "map" ? "z-10" : "pointer-events-none z-0 opacity-0"
            }`}
          >
            <VehicleMap
              ref={flatMapRef}
              vehicles={displayVehicles}
              selectedVehicleId={selectedVehicleId}
              onSelect={selectVehicle}
              focusNonce={focusNonce}
            />
          </div>

          {/* Shared flow keeps the KPI row and brief from overlapping. */}
          <div className="pointer-events-none absolute inset-x-4 top-4 z-[1000] flex flex-col items-start gap-3">
          <div className="pointer-events-auto w-full">
            <FleetKPIStrip
              vehicles={displayVehicles}
              streamLag={streamLag}
              now={effectiveNow}
            />
          </div>

          <div className="pointer-events-auto w-full max-w-[1100px]">
            <FleetBrief
              brief={brief}
              onSelect={selectVehicle}
              contexts={contexts}
              selectedVehicleId={selectedVehicleId}
              vehicleNumbers={vehicleNumbers}
              now={effectiveNow}
            />
          </div>
          </div>

          <div className="pointer-events-none absolute left-4 bottom-20 z-[1000] text-[11px] leading-relaxed text-[#8b95a3] [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]">
            <div className="text-[#e6eaf0]">
              {view === "globe" ? "Globe view" : "Map view"}
            </div>
            <div>
              {view === "globe"
                ? `${displayVehicles.length} vehicles · zoom in to reveal markers`
                : `${displayVehicles.length} vehicles · select one for details`}
            </div>
          </div>

          {selectedVehicle && (
            <SelectedVehiclePanel
              vehicle={selectedVehicle}
              vehicleNumber={vehicleNumbers[selectedVehicle.vehicle_id]}
              contexts={contexts[selectedVehicle.vehicle_id] ?? {}}
              onOpenDetails={() => setDetailsOpen(true)}
              onClose={() => {
                setSelectedVehicleId(null);
                setDetailsOpen(false);
              }}
            />
          )}

          {mode === "replay" && replay && currentFrame && (
            <div className="pointer-events-auto absolute bottom-4 left-4 z-[1000]">
              <ReplayControls
                label={replay.label}
                timestamp={currentFrame.t}
                frame={frameIndex}
                frameCount={frameCount}
                playing={playing}
                speed={speed}
                onTogglePlay={() => setPlaying((value) => !value)}
                onSeek={(index) => setFrameIndex(index)}
                onSpeed={(value) => setSpeed(value)}
              />
            </div>
          )}
        </div>

        {feedOpen && (
          <aside className="w-80 xl:w-[24rem] shrink-0 border-l ui-hairline bg-[#0d1218]">
            <AlertFeed
              vehicles={displayVehicles}
              alerts={alerts}
              contexts={contexts}
              audit={audit}
              selectedVehicleId={selectedVehicleId}
              onSelect={selectVehicle}
              canShowAllNormal={canShowAllNormal(displayVehicles, mode === "replay" || !!telemetryLive, effectiveNow)}
              now={effectiveNow}
            />
          </aside>
        )}
      </main>

      {detailsOpen && selectedVehicle && (
        <VehicleDetailPanel
          vehicle={selectedVehicle}
          vehicleNumber={vehicleNumbers[selectedVehicle.vehicle_id]}
          history={detailHistory}
          contexts={contexts[selectedVehicleId ?? ""] ?? {}}
          decision={selectedDecision}
          now={effectiveNow}
          onClose={() => setDetailsOpen(false)}
        />
      )}
    </div>
  );
}
