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
import { reconcileIncidentView } from "../lib/alerts";
import { cargoLabel } from "../lib/labels";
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

export interface Incident {
  incident_id: string;
  vehicle_id: string;
  vehicle_name: string;
  cargo_type: string;
  start_time: string;
  last_event_time: string;
  end_time: string | null;
  status: "open" | "resolved" | "interrupted";
  status_reason?: string;
  severity: string;
  excursion_type: "hot" | "cold" | "mixed" | null;
  breach_start: string | null;
  min_temperature: number | null;
  max_temperature: number | null;
  observed_min_celsius?: number | null;
  observed_max_celsius?: number | null;
  cause: string;
  cause_confidence?: string;
  setpoint_celsius?: number | null;
  simulated?: boolean;
  rule_version?: string;
  events?: Alert[];
  evidence?: ComplianceDoc | null;
}

export interface Vehicle {
  vehicle_id: string;
  vehicle_name: string;
  cargo_type: string;
  latitude: number | null;
  longitude: number | null;
  temperature_celsius: number | null;
  setpoint_celsius: number;
  min_allowed_celsius: number | null;
  max_allowed_celsius: number | null;
  deviation: number | null;
  severity: "normal" | "warning" | "predicted_breach" | "active_breach" | "cold_breach" | "recovering" | "unknown";
  cause: string;
  cause_confidence?: string;
  rate_of_change_per_min: number;
  trend_ready?: boolean;
  predicted_breach_minutes?: number | null;
  door_open?: boolean | null;
  door_state?: string;
  refrigeration_state?: string;
  temperature_source?: string;
  simulated?: boolean;
  rule_version?: string;
  incident?: Incident | null;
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
  doorOpen: boolean | null;
  rate: number;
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

export type AuditKind = "telemetry" | "alert" | "incident" | "context" | "compliance";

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
  cargo_type: string;
  timestamp: string;
  updated_at?: string;
  incident_id?: string;
  severity: string;
  cause: string;
  current_temp?: number | null;
  setpoint_celsius: number;
  min_allowed_celsius?: number | null;
  max_allowed_celsius?: number | null;
  predicted_breach_minutes: number | null;
  message: string;
  source?: string;
  context_kind?: string;
  source_asset_id?: string;
  correlation_method?: string;
  metrics?: Record<string, unknown>;
}

export interface ComplianceDoc {
  evidence_id: string;
  incident_id?: string;
  vehicle_id: string;
  vehicle_name: string;
  cargo_type: string;
  timestamp: string;
  breach_start: string;
  breach_end: string | null;
  document_status?: "draft" | "final";
  incident_status?: string;
  status_reason?: string;
  peak_temperature: number | null;
  observed_min_temperature?: number | null;
  observed_max_temperature?: number | null;
  excursion_type?: string;
  setpoint_celsius: number;
  min_allowed_celsius?: number | null;
  max_allowed_celsius?: number | null;
  cause: string;
  cause_confidence?: string;
  regulatory_risk: "HIGH" | "MEDIUM" | "LOW" | "UNASSESSED";
  incident_type?: string;
  min_temperature?: number | null;
  max_temperature?: number | null;
  simulated?: boolean;
}

export interface TelemetrySample {
  vehicle_id: string;
  vehicle_name?: string;
  cargo_type?: string;
  timestamp: string | null;
  temperature_celsius: number | null;
  setpoint_celsius: number;
  min_allowed_celsius?: number | null;
  max_allowed_celsius?: number | null;
  deviation: number | null;
  severity: string;
  cause: string;
  rate_of_change_per_min: number;
  speed_kmh?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  run_id?: string;
}

function telemetrySample(v: Vehicle): TelemetrySample {
  return {
    vehicle_id: v.vehicle_id,
    vehicle_name: v.vehicle_name,
    cargo_type: v.cargo_type,
    timestamp: v.last_updated,
    temperature_celsius: v.temperature_celsius,
    setpoint_celsius: v.setpoint_celsius,
    min_allowed_celsius: v.min_allowed_celsius,
    max_allowed_celsius: v.max_allowed_celsius,
    deviation: v.deviation,
    severity: v.severity,
    cause: v.cause,
    rate_of_change_per_min: v.rate_of_change_per_min,
    speed_kmh: v.speed_kmh,
    latitude: v.latitude,
    longitude: v.longitude,
    run_id: v.run_id,
  };
}

const AUDIT_KIND_BY_EVENT: Record<string, AuditKind> = {
  telemetry: "telemetry",
  alerts: "alert",
  incidents: "incident",
  context: "context",
  compliance: "compliance",
};

function auditEventFrom(type: string, data: Record<string, unknown>): AuditEvent | null {
  const kind = AUDIT_KIND_BY_EVENT[type];
  const vehicleId = typeof data.vehicle_id === "string" ? data.vehicle_id : "";
  const stamp = data.timestamp ?? data.last_updated ?? data.last_event_time;
  const timestamp = typeof stamp === "string" ? stamp : "";
  if (!kind || !vehicleId || !timestamp) return null;
  const rawId = data.alert_id ?? data.evidence_id ?? data.incident_id;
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
      doorOpen: null,
      rate: s.rate_of_change_per_min || 0,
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
              <dt className="font-semibold text-white">Setpoint</dt>
              <dd>
                Programmed cargo temperature for this demo. Event-time rules use
                the configured lower and upper allowed bounds; these are not
                validated pharmaceutical limits.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Deviation</dt>
              <dd>
                Current temperature relative to setpoint. Positive means too
                warm; negative means too cold.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Rate of change</dt>
              <dd>
                Least-squares event-time trend in °C/min. Projections require
                enough fresh samples and are not a proven failure diagnosis.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Evidence tab</dt>
              <dd>
                Generated after a confirmed excursion resolves; records observed
                min/max and timestamps. It is not certified compliance evidence.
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
  onOpenDetails,
  onClose,
}: {
  vehicle: Vehicle;
  onOpenDetails: () => void;
  onClose: () => void;
}) {
  const color =
    vehicle.severity === "active_breach"
      ? "#ef4444"
      : vehicle.severity === "cold_breach"
        ? "#3b82f6"
        : vehicle.severity === "recovering"
          ? "#2dd4bf"
          : vehicle.severity === "predicted_breach"
            ? "#f97316"
            : vehicle.severity === "warning"
              ? "#eab308"
              : vehicle.severity === "normal" ? "#22c55e" : "#9ca3af";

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
      <div className="mt-1 text-[11px] capitalize text-gray-500">
        {cargoLabel(vehicle.cargo_type)}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-y-2">
        <span className="text-gray-500">{vehicle.severity === "unknown" ? "Last observed temperature" : "Temperature"}</span>
        <span className="text-right font-mono font-semibold" style={{ color }}>
          {vehicle.temperature_celsius?.toFixed(1) ?? "—"}°C
        </span>

        <span className="text-gray-500">Setpoint</span>
        <span className="text-right font-mono">{vehicle.setpoint_celsius}°C</span>

        <span className="text-gray-500">Deviation</span>
        <span className="text-right font-mono">
          {vehicle.deviation != null
            ? `${vehicle.deviation >= 0 ? "+" : ""}${vehicle.deviation.toFixed(1)}°C`
            : "—"}
        </span>

        <span className="text-gray-500">Rate</span>
        <span className="text-right font-mono">
          {vehicle.rate_of_change_per_min?.toFixed(2) ?? "0.00"} °C/min
        </span>

        {vehicle.speed_kmh != null && (
          <>
            <span className="text-gray-500">Speed</span>
            <span className="text-right font-mono">
              {vehicle.speed_kmh.toFixed(0)} km/h
            </span>
          </>
        )}
      </div>

      <div
        className="mt-3 rounded-md px-2 py-1 text-center text-[10px] font-bold uppercase tracking-wide"
        style={{ background: `${color}22`, color }}
      >
        {vehicle.severity.replace(/_/g, " ")}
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
  const [compliance, setCompliance] = useState<ComplianceDoc[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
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
      fetchJson<Incident[]>("/api/incidents"),
      fetchJson<Alert[]>("/api/alerts"),
      fetchJson<ComplianceDoc[]>("/api/compliance"),
      fetchJson<Record<string, TelemetrySample[]>>("/api/history"),
      fetchJson<Record<string, Record<string, VehicleContext>>>("/api/context"),
      fetchJson<AuditEvent[]>("/api/audit"),
    ])
      .then(([vs, ins, as, cs, hist, ctx, auditEvents]) => {
        if (!active || snapshotSeen.current) return;
        setVehicles(vs);
        setIncidents(ins);
        setAlerts(as);
        setCompliance(cs);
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
          incidents?: Incident[];
          alerts: Alert[];
          compliance: ComplianceDoc[];
          history?: Record<string, TelemetrySample[]>;
          temp_history?: Record<string, TelemetrySample[]>;
          contexts?: Record<string, Record<string, VehicleContext>>;
          audit?: AuditEvent[];
          stream_status?: typeof streamStatus;
        };
        snapshotSeen.current = true;
        setVehicles(snap.vehicles ?? []);
        setIncidents(snap.incidents ?? []);
        setAlerts(snap.alerts ?? []);
        setCompliance(snap.compliance ?? []);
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
          setVehicles((prev) => prev.map((v) => removed.has(v.vehicle_id) ? { ...v, severity: "unknown", trend_ready: false } : v));
        }
        return;
      }

      if (event.type === "incidents") {
        const incident = event.data as Incident;
        setIncidents((prev) => mergeLatest(prev, [incident], (row) => row.incident_id, (row) => row.last_event_time,
          (row) => row.status === "resolved" ? 2 : row.status === "interrupted" ? 1 : 0));
        appendAudit("incidents", incident as unknown as Record<string, unknown>);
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

      if (event.type === "compliance") {
        const c = event.data as ComplianceDoc;
        setCompliance((prev) => mergeLatest(prev, [c], (row) => row.evidence_id, (row) => row.timestamp,
          (row) => row.document_status === "draft" ? 0 : 1));
        appendAudit("compliance", c as unknown as Record<string, unknown>);
      }
    };

    return () => es.close();
  }, []);

  const displayVehicles: Vehicle[] = vehicles.map((v) => connected && isFresh(v.last_updated, now)
    ? v : { ...v, severity: "unknown", trend_ready: false });
  const displayIncidents = reconcileIncidentView(vehicles, incidents);
  const telemetryLive = connected && streamStatus?.kafka_status === "receiving"
    && isFresh(streamStatus.last_event_time, now) && isFresh(streamStatus.last_received_at, now);
  const staleCount = displayVehicles.filter((v) => v.severity === "unknown").length;
  const coldCount = displayVehicles.filter((v) => v.severity === "cold_breach").length;
  const activeBreaches = displayVehicles.filter(
    (v) => v.severity === "active_breach"
  ).length;
  const predictedBreaches = displayVehicles.filter(
    (v) => v.severity === "predicted_breach"
  ).length;
  const selectedVehicle = displayVehicles.find(
    (v) => v.vehicle_id === selectedVehicleId
  );
  const detailVehicle = displayIncidents.find(
    (i) => i.vehicle_id === selectedVehicleId && i.status === "open"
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
          <span>{vehicles.length} vehicles</span>
          {staleCount > 0 && <span className="text-gray-400">{staleCount} stale / unknown</span>}
          {coldCount > 0 && <span className="text-blue-400">{coldCount} cold excursion</span>}
          {activeBreaches > 0 && (
            <span className="text-red-400">{activeBreaches} breach</span>
          )}
          {predictedBreaches > 0 && (
            <span className="text-orange-400">
              {predictedBreaches} predicted
            </span>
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
                ? `${vehicles.length} vehicles · zoom in to reveal vehicles`
                : `${vehicles.length} vehicles · select one for details`}
            </div>
          </div>

          {selectedVehicle && (
            <SelectedVehiclePanel
              vehicle={selectedVehicle}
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
              incidents={displayIncidents}
              alerts={alerts}
              compliance={compliance}
              contexts={contexts}
              audit={audit}
              selectedVehicleId={selectedVehicleId}
              onSelect={selectVehicle}
              canShowAllNormal={canShowAllNormal(vehicles, !!telemetryLive, now)}
            />
          </aside>
        )}
      </main>

      {detailsOpen && selectedVehicle && (
        <VehicleDetailPanel
          vehicle={{
            ...selectedVehicle,
            incident: detailVehicle ?? selectedVehicle.incident ?? null,
          }}
          history={detailHistory}
          contexts={contexts[selectedVehicleId ?? ""] ?? {}}
          onClose={() => setDetailsOpen(false)}
        />
      )}
    </div>
  );
}
