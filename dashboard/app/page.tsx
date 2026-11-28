"use client";

import {
  forwardRef,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ComponentType, Ref } from "react";
import AlertFeed from "../components/AlertFeed";
import type { GlobeMapHandle } from "../components/GlobeMap";
import type { VehicleMapHandle } from "../components/VehicleMap";
import type { MapView } from "../lib/mapView";

type MapProps = {
  vehicles: Vehicle[];
  depots?: Depot[];
  stops?: ScheduledStop[];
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

export type RoutePoint = [number, number, string?];
export type TrailPoint = [number, number];

export interface Vehicle {
  vehicle_id: string;
  vehicle_name: string;
  cargo_type: string;
  latitude: number | null;
  longitude: number | null;
  temperature_celsius: number | null;
  setpoint_celsius: number;
  deviation: number | null;
  severity: "normal" | "warning" | "predicted_breach" | "active_breach";
  cause: string;
  rate_of_change_per_min: number;
  speed_kmh?: number | null;
  route?: RoutePoint[];
  stops?: RoutePoint[];
  trail?: TrailPoint[];
  last_updated: string | null;
  run_id?: string;
}

export interface Depot {
  depot_id: string;
  name: string;
  latitude: number;
  longitude: number;
  capacity_pallets?: number;
}

export interface ScheduledStop {
  vehicle_id: string;
  stop_name: string;
  latitude: number;
  longitude: number;
  stop_order: number;
}

export interface NetworkData {
  depots: Depot[];
  stops: ScheduledStop[];
  route_source: string;
}

export interface Alert {
  alert_id: string;
  vehicle_id: string;
  vehicle_name: string;
  cargo_type: string;
  timestamp: string;
  severity: string;
  cause: string;
  current_temp: number;
  setpoint_celsius: number;
  predicted_breach_minutes: number | null;
  message: string;
}

export interface ComplianceDoc {
  evidence_id: string;
  vehicle_id: string;
  vehicle_name: string;
  cargo_type: string;
  timestamp: string;
  breach_start: string;
  breach_end: string;
  peak_temperature: number;
  setpoint_celsius: number;
  cause: string;
  regulatory_risk: "HIGH" | "MEDIUM" | "LOW";
}

export interface TelemetrySample {
  vehicle_id: string;
  vehicle_name?: string;
  cargo_type?: string;
  timestamp: string | null;
  temperature_celsius: number | null;
  setpoint_celsius: number;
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
                The temperature the fridge is programmed to hold. Vaccines and
                insulin need -20°C under EU GDP / FDA rules; above that, cargo
                is at risk and must be reported.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Deviation</dt>
              <dd>
                How far the current temperature is above setpoint. +0°C is
                perfect, +2°C is the breach threshold, +36°C means refrigeration
                has completely failed.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Rate of change</dt>
              <dd>
                °C per minute. This is the predictive signal: estimated time to
                breach is roughly (2 - deviation) / rate.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-white">Compliance tab</dt>
              <dd>
                An audit document is generated when a breach resolves: who,
                what, when, peak temperature and duration. HIGH RISK means
                pharmaceutical cargo breached and may need destroying.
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
  onClose,
}: {
  vehicle: Vehicle;
  onClose: () => void;
}) {
  const color =
    vehicle.severity === "active_breach"
      ? "#ef4444"
      : vehicle.severity === "predicted_breach"
        ? "#f97316"
        : vehicle.severity === "warning"
          ? "#eab308"
          : "#22c55e";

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
        {vehicle.cargo_type?.replace(/_/g, " ")}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-y-2">
        <span className="text-gray-500">Temperature</span>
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
    </div>
  );
}

export default function Dashboard() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [compliance, setCompliance] = useState<ComplianceDoc[]>([]);
  const [history, setHistory] = useState<Record<string, TelemetrySample[]>>({});
  const [network, setNetwork] = useState<NetworkData>({
    depots: [],
    stops: [],
    route_source: "loading",
  });
  const [connected, setConnected] = useState(false);
  const [view, setView] = useState<"globe" | "map">("globe");
  const globeMapRef = useRef<GlobeMapHandle>(null);
  const flatMapRef = useRef<VehicleMapHandle>(null);
  const [feedOpen, setFeedOpen] = useState(true);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(
    null
  );
  const [focusNonce, setFocusNonce] = useState(0);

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
      fetchJson<ComplianceDoc[]>("/api/compliance"),
      fetchJson<Record<string, TelemetrySample[]>>("/api/history"),
      fetchJson<NetworkData>("/api/network"),
    ])
      .then(([vs, as, cs, hist, net]) => {
        if (!active) return;
        setVehicles(vs);
        setAlerts(as);
        setCompliance(cs);
        setHistory(hist);
        setNetwork(net);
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

    es.onmessage = (e: MessageEvent) => {
      const event = JSON.parse(e.data) as { type: string; data: unknown };

      if (event.type === "snapshot") {
        const snap = event.data as {
          vehicles: Vehicle[];
          alerts: Alert[];
          compliance: ComplianceDoc[];
          history?: Record<string, TelemetrySample[]>;
          network?: NetworkData;
        };
        setVehicles(snap.vehicles ?? []);
        setAlerts(snap.alerts ?? []);
        setCompliance(snap.compliance ?? []);
        setHistory(snap.history ?? {});
        if (snap.network) setNetwork(snap.network);
        return;
      }

      if (event.type === "telemetry") {
        const v = event.data as Vehicle;
        if (!v.vehicle_id || v.temperature_celsius == null) {
          return;
        }
        setVehicles((prev) => {
          const idx = prev.findIndex((x) => x.vehicle_id === v.vehicle_id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...v };
            return next;
          }
          return [...prev, v];
        });

        setHistory((prev) => {
          const sample = telemetrySample(v);
          const existing = prev[v.vehicle_id] ?? [];
          const last = existing[existing.length - 1];
          if (last?.timestamp === sample.timestamp) return prev;

          // A new simulator run generates a new fleet; do not mix old samples.
          const base =
            last?.run_id && sample.run_id && last.run_id !== sample.run_id
              ? []
              : existing;
          return {
            ...prev,
            [v.vehicle_id]: [...base, sample].slice(-60),
          };
        });
        return;
      }

      if (event.type === "alerts") {
        const a = event.data as Alert;
        setAlerts((prev) => [a, ...prev.slice(0, 99)]);
        return;
      }

      if (event.type === "compliance") {
        const c = event.data as ComplianceDoc;
        setCompliance((prev) => [c, ...prev.slice(0, 49)]);
      }
    };

    return () => es.close();
  }, []);

  const activeBreaches = vehicles.filter(
    (v) => v.severity === "active_breach"
  ).length;
  const predictedBreaches = vehicles.filter(
    (v) => v.severity === "predicted_breach"
  ).length;
  const selectedVehicle = vehicles.find(
    (v) => v.vehicle_id === selectedVehicleId
  );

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
              connected ? "text-green-400" : "text-red-400"
            }`}
          >
            {connected ? "LIVE" : "..."}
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
              vehicles={vehicles}
              depots={network.depots}
              stops={network.stops}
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
              vehicles={vehicles}
              depots={network.depots}
              stops={network.stops}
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
                : `${vehicles.length} vehicles · select one for its route`}
            </div>
          </div>

          <div className="pointer-events-none absolute bottom-3 left-3 z-[1000] rounded-lg border border-gray-700/60 bg-gray-950/75 px-3 py-2 text-[10px] text-gray-400">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-1.5">
                <span className="w-4 border-t-2 border-dashed border-sky-400" />
                planned route
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-4 border-t-2 border-green-400" />
                GPS trail
              </span>
              {network.stops.length > 0 && (
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-sky-400" />
                  stop
                </span>
              )}
              {network.depots.length > 0 && (
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-purple-400" />
                  depot
                </span>
              )}
            </div>
            <div className="mt-1 text-gray-500">
              {view === "globe"
                ? `Cluster labels show vehicle count · affected count when non-zero · routes: ${network.route_source}`
                : `Clusters when zoomed out · routes: ${network.route_source}`}
            </div>
          </div>

          {selectedVehicle && (
            <SelectedVehiclePanel
              vehicle={selectedVehicle}
              onClose={() => setSelectedVehicleId(null)}
            />
          )}
        </div>

        {feedOpen && (
          <aside className="w-72 shrink-0 border-l border-gray-800 bg-gray-900">
            <AlertFeed
              vehicles={vehicles}
              alerts={alerts}
              compliance={compliance}
              history={history}
              selectedVehicleId={selectedVehicleId}
              onSelect={selectVehicle}
            />
          </aside>
        )}
      </main>
    </div>
  );
}
