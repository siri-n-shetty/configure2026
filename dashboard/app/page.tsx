"use client";

import {
  forwardRef,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ComponentType, Ref } from "react";
import AlertFeed from "../components/AlertFeed";
import VehicleDetailPanel from "../components/VehicleDetailPanel";
import { canShowAllNormal, isFresh, mergeLatest } from "../lib/status";
import { displayReceivedVehicle } from "../lib/received";
import type { GlobeMapHandle } from "../components/GlobeMap";
import type { VehicleMapHandle } from "../components/VehicleMap";
import type { MapView } from "../lib/mapView";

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
        className="h-6 w-6 rounded-full border border-gray-700 bg-gray-800 text-xs text-gray-300 hover:bg-gray-700"
        aria-label="Metric definitions"
      >
        ?
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-50 w-[min(22rem,85vw)] rounded-xl border border-gray-700 bg-gray-900/95 p-4 text-xs leading-relaxed text-gray-300 shadow-2xl">
          <div className="mb-2 text-[10px] font-bold tracking-widest text-cyan-300">
            HOW TO READ THIS
          </div>
          <dl className="space-y-2.5">
            <div>
              <dt className="font-semibold text-white">Engine temperature</dt>
              <dd>
                The received <code>engineTemp</code> field from the official
                telematics stream. It is not a cargo sensor and no setpoint is
                inferred.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Health attention</dt>
              <dd>
                A warning is raised only when a received vehicle-health or
                driver-behaviour metric crosses the published rule threshold.
                Nominal means no rule was crossed, not that a fault is impossible.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Context streams</dt>
              <dd>
                Vehicle health, driver safety, shipment counts and observed GPS
                cells come from the Condense Data Simulator. No route, stop,
                depot or cargo profile is invented.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">History</dt>
              <dd>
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
  contexts,
  onOpenDetails,
  onClose,
}: {
  vehicle: Vehicle;
  contexts: Record<string, VehicleContext>;
  onOpenDetails: () => void;
  onClose: () => void;
}) {
  const color =
    vehicle.severity === "warning"
      ? "#eab308"
      : vehicle.severity === "unknown"
        ? "#9ca3af"
        : "#22c55e";
  const stateLabel =
    vehicle.severity === "warning"
      ? "Attention"
      : vehicle.severity === "unknown"
        ? "Unknown / stale"
        : "Nominal";
  const engineTemp = vehicle.engine_temp_c ?? vehicle.temperature_celsius;
  const coolantTemp = contexts["vehicle-health"]?.metrics?.coolant_temp_c;

  return (
    <div className="absolute right-3 top-3 z-[1100] w-60 rounded-xl border border-gray-700 bg-gray-950/95 p-3 text-xs shadow-2xl">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-white">{vehicle.vehicle_name}</span>
        <button
          onClick={onClose}
          className="text-gray-500 hover:text-white"
          aria-label="Close vehicle details"
        >
          ×
        </button>
      </div>
      <div className="mt-1 text-[11px] text-gray-500">Received telematics</div>

      <div className="mt-3 grid grid-cols-2 gap-y-2">
        <span className="text-gray-500">Engine</span>
        <span className="text-right font-mono font-semibold" style={{ color }}>
          {engineTemp != null ? `${engineTemp.toFixed(1)}°C` : "—"}
        </span>

        <span className="text-gray-500">Coolant</span>
        <span className="text-right font-mono">
          {typeof coolantTemp === "number" ? `${coolantTemp.toFixed(1)}°C` : "—"}
        </span>

        <span className="text-gray-500">Speed</span>
        <span className="text-right font-mono">
          {vehicle.speed_kmh != null ? `${vehicle.speed_kmh.toFixed(0)} km/h` : "—"}
        </span>

        <span className="text-gray-500">Fuel</span>
        <span className="text-right font-mono">
          {vehicle.fuel_level_pct != null ? `${vehicle.fuel_level_pct.toFixed(0)}%` : "—"}
        </span>

        <span className="text-gray-500">Ignition</span>
        <span className="text-right font-mono capitalize">{vehicle.ignition ?? "—"}</span>
      </div>

      <div
        className="mt-3 rounded-md px-2 py-1 text-center text-[10px] font-bold uppercase tracking-wide"
        style={{ background: `${color}22`, color }}
      >
        {stateLabel}
      </div>

      <button
        onClick={onOpenDetails}
        className="mt-3 w-full rounded-md border border-cyan-700 bg-cyan-950/40 px-2 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-900/50"
      >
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
        if (!active || snapshotSeen.current) return;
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

  // A legacy negative cargo alias must never be relabelled as engine temperature.
  const displayVehicles = vehicles.filter((v) => v.source === "received_telematics")
    .map((v) => displayReceivedVehicle(v, contexts[v.vehicle_id] ?? v.contexts ?? {}, now, connected));
  const telemetryLive = connected && streamStatus?.kafka_status === "receiving"
    && isFresh(streamStatus.last_event_time, now) && isFresh(streamStatus.last_received_at, now);
  const unknownCount = displayVehicles.filter((v) => v.severity === "unknown").length;
  const attentionVehicles = displayVehicles.filter(
    (v) => v.severity === "warning"
  ).length;
  const selectedVehicle = displayVehicles.find(
    (v) => v.vehicle_id === selectedVehicleId
  );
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
    <div className="flex h-screen flex-col overflow-hidden bg-gray-950 text-white">
      <header className="flex shrink-0 items-center gap-3 border-b border-gray-800 bg-gray-900/80 px-4 py-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className="h-2 w-2 rounded-full bg-cyan-400" />
          ColdChain
          <span className="hidden text-[10px] font-normal text-gray-500 sm:inline">
            / Condense live
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-gray-400">
          <span>{displayVehicles.length} vehicles</span>
          {unknownCount > 0 && <span>{unknownCount} stale / unknown</span>}
          {attentionVehicles > 0 && (
            <span className="text-yellow-400">{attentionVehicles} attention</span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-md border border-gray-700 bg-gray-800 p-0.5">
            <button
              onClick={() => switchView("globe")}
              className={`rounded px-2 py-1 text-[10px] sm:text-[11px] ${
                view === "globe"
                  ? "bg-cyan-600 text-white"
                  : "text-gray-300 hover:bg-gray-700"
              }`}
            >
              3D Globe view
            </button>
            <button
              onClick={() => switchView("map")}
              className={`rounded px-2 py-1 text-[10px] sm:text-[11px] ${
                view === "map"
                  ? "bg-cyan-600 text-white"
                  : "text-gray-300 hover:bg-gray-700"
              }`}
            >
              2D view
            </button>
          </div>
          <button
            onClick={() => setFeedOpen((v) => !v)}
            className="rounded-md border border-gray-700 bg-gray-800 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-gray-700"
          >
            {feedOpen ? "Hide feed" : "Feed"}
          </button>
          <span
            className={`text-[10px] font-semibold ${
              telemetryLive ? "text-green-400" : "text-yellow-400"
            }`}
          >
            {telemetryLive ? "Telemetry live" : connected ? "Connected · telemetry stale / waiting" : "Dashboard reconnecting…"}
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

          <div className="pointer-events-none absolute left-3 top-3 z-[1000] rounded-lg border border-gray-700/60 bg-gray-950/75 px-3 py-2 text-[11px]">
            <div className="font-semibold tracking-wide text-gray-200">
              {view === "globe" ? "3D Globe view" : "2D view"}
            </div>
            <div className="mt-0.5 text-gray-500">
              {view === "globe"
                ? `${displayVehicles.length} vehicles · zoom in to reveal vehicles`
                : `${displayVehicles.length} vehicles · select one for details`}
            </div>
          </div>

          {selectedVehicle && (
            <SelectedVehiclePanel
              vehicle={selectedVehicle}
              contexts={contexts[selectedVehicle.vehicle_id] ?? {}}
              onOpenDetails={() => setDetailsOpen(true)}
              onClose={() => {
                setSelectedVehicleId(null);
                setDetailsOpen(false);
              }}
            />
          )}
        </div>

        {feedOpen && (
          <aside className="w-96 xl:w-[28rem] shrink-0 border-l border-gray-800 bg-gray-900">
            <AlertFeed
              vehicles={displayVehicles}
              alerts={alerts}
              contexts={contexts}
              audit={audit}
              selectedVehicleId={selectedVehicleId}
              onSelect={selectVehicle}
              canShowAllNormal={canShowAllNormal(displayVehicles, !!telemetryLive, now)}
            />
          </aside>
        )}
      </main>

      {detailsOpen && selectedVehicle && (
        <VehicleDetailPanel
          vehicle={selectedVehicle}
          history={detailHistory}
          contexts={contexts[selectedVehicleId ?? ""] ?? {}}
          onClose={() => setDetailsOpen(false)}
        />
      )}
    </div>
  );
}
