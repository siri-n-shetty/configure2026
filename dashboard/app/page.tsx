"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import AlertFeed from "../components/AlertFeed";
import VehicleCard from "../components/VehicleCard";

const VehicleMap = dynamic(() => import("../components/VehicleMap"), {
  ssr: false,
});
const GlobeMap = dynamic(() => import("../components/GlobeMap"), {
  ssr: false,
});

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const OPERATOR_KEY = "coldchain.operator";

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
  trail?: TrailPoint[];
  last_updated: string | null;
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

function Badge({
  children,
  color,
}: {
  children: React.ReactNode;
  color: "blue" | "green" | "red" | "yellow" | "orange";
}) {
  const cls = {
    blue: "bg-blue-900/70 text-blue-300 ring-blue-700",
    green: "bg-green-900/70 text-green-300 ring-green-700",
    red: "bg-red-900/70 text-red-300 ring-red-700",
    yellow: "bg-yellow-900/70 text-yellow-300 ring-yellow-700",
    orange: "bg-orange-900/70 text-orange-300 ring-orange-700",
  }[color];
  return (
    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ring-1 ${cls}`}>
      {children}
    </span>
  );
}

export default function Dashboard() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [compliance, setCompliance] = useState<ComplianceDoc[]>([]);
  const [connected, setConnected] = useState(false);

  // UI-only access gate: 3D globe briefing first, 2D operations after entry.
  const [entered, setEntered] = useState(false);
  const [operator, setOperator] = useState("Control Room");
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [heatMode, setHeatMode] = useState(false);

  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem(OPERATOR_KEY);
    if (saved) {
      setOperator(saved);
      setEntered(true);
    }
  }, []);

  useEffect(() => {
    const es = new EventSource(`${API_URL}/events`);
    esRef.current = es;

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.onmessage = (e: MessageEvent) => {
      const event = JSON.parse(e.data) as { type: string; data: unknown };

      if (event.type === "snapshot") {
        const snap = event.data as {
          vehicles: Vehicle[];
          alerts: Alert[];
          compliance: ComplianceDoc[];
        };
        setVehicles(snap.vehicles ?? []);
        setAlerts(snap.alerts ?? []);
        setCompliance(snap.compliance ?? []);
        return;
      }

      if (event.type === "telemetry") {
        const v = event.data as Vehicle;
        if (v.temperature_celsius == null) return;
        setVehicles((prev) => {
          const idx = prev.findIndex((x) => x.vehicle_id === v.vehicle_id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...v };
            return next;
          }
          return [...prev, v];
        });
        return;
      }

      if (event.type === "alerts") {
        setAlerts((prev) => [event.data as Alert, ...prev.slice(0, 99)]);
        return;
      }

      if (event.type === "compliance") {
        setCompliance((prev) => [
          event.data as ComplianceDoc,
          ...prev.slice(0, 49),
        ]);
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
  const warnings = vehicles.filter((v) => v.severity === "warning").length;
  const breaches = activeBreaches + predictedBreaches;

  const enterOperations = () => {
    const name = operator.trim() || "Control Room";
    setOperator(name);
    localStorage.setItem(OPERATOR_KEY, name);
    setEntered(true);
  };

  return (
    <div className="flex flex-col h-screen bg-gray-950 text-white overflow-hidden">
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <header className="flex items-center gap-4 px-5 py-3 bg-gray-900 border-b border-gray-800 shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="text-2xl">🌡️</span>
          <div>
            <h1 className="text-base font-bold leading-tight">
              ColdChain Intelligence
            </h1>
            <p className="text-xs text-gray-500">
              Real-time cold-chain compliance · Powered by Condense
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 ml-6">
          <Badge color="blue">{vehicles.length} vehicles</Badge>
          {activeBreaches > 0 && (
            <Badge color="red">🚨 {activeBreaches} active breach</Badge>
          )}
          {predictedBreaches > 0 && (
            <Badge color="orange">⚠️ {predictedBreaches} predicted</Badge>
          )}
          {warnings > 0 && <Badge color="yellow">{warnings} warning</Badge>}
          {breaches === 0 && warnings === 0 && vehicles.length > 0 && (
            <Badge color="green">✓ All normal</Badge>
          )}
        </div>

        <div className="ml-auto flex items-center gap-3">
          {entered && (
            <span className="hidden sm:block text-xs text-gray-400">
              {operator}
            </span>
          )}
          {entered && (
            <button
              onClick={() => setEntered(false)}
              className="text-xs px-3 py-1.5 rounded-lg border border-gray-700 bg-gray-800 hover:bg-gray-700 transition-colors"
            >
              🌐 Globe
            </button>
          )}
          <div
            className={`w-2 h-2 rounded-full transition-colors ${
              connected ? "bg-green-400" : "bg-red-500 animate-pulse"
            }`}
          />
          <span className="text-xs text-gray-400">
            {connected ? "Live" : "Reconnecting…"}
          </span>
        </div>
      </header>

      {/* ── Main area ─────────────────────────────────────────────────────── */}
      {entered ? (
        <div className="flex flex-1 overflow-hidden">
          <div className="flex-1 relative min-h-0">
            <VehicleMap
              vehicles={vehicles}
              selectedVehicleId={selectedVehicleId}
              onSelect={setSelectedVehicleId}
            />
            <div className="absolute left-3 bottom-3 rounded-lg bg-gray-950/75 border border-gray-800 px-3 py-2 text-[10px] text-gray-400 backdrop-blur">
              <span className="text-cyan-300">- - -</span> planned route&nbsp;&nbsp;
              <span className="text-green-400">———</span> travelled trail
            </div>
          </div>

          <div className="w-80 flex flex-col bg-gray-900 border-l border-gray-800 min-h-0">
            <AlertFeed alerts={alerts} compliance={compliance} />
          </div>
        </div>
      ) : (
        <div className="flex-1 relative min-h-0">
          <GlobeMap
            vehicles={vehicles}
            selectedVehicleId={selectedVehicleId}
            onSelect={setSelectedVehicleId}
            heatMode={heatMode}
          />

          {/* Briefing / operator entry panel */}
          <div className="absolute inset-0 flex items-center p-5 pointer-events-none">
            <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-white/10 bg-gray-950/80 backdrop-blur-md p-5 shadow-2xl">
              <div className="text-[10px] font-bold tracking-[0.25em] text-cyan-300">
                COLDCHAIN · GLOBAL BRIEFING
              </div>
              <h2 className="mt-2 text-2xl font-bold leading-tight">
                Every shipment, one globe.
              </h2>
              <p className="mt-2 text-sm text-gray-400 leading-relaxed">
                Live Condense telemetry for the refrigerated fleet. Select a
                vehicle to locate it, then enter the operations map for
                route-level detail and compliance evidence.
              </p>

              <div className="mt-4 grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-gray-900/80 p-2.5 text-center">
                  <div className="text-lg font-bold">{vehicles.length}</div>
                  <div className="text-[10px] uppercase tracking-wide text-gray-500">
                    Vehicles
                  </div>
                </div>
                <div className="rounded-lg bg-gray-900/80 p-2.5 text-center">
                  <div className="text-lg font-bold text-orange-400">
                    {predictedBreaches}
                  </div>
                  <div className="text-[10px] uppercase tracking-wide text-gray-500">
                    Predicted
                  </div>
                </div>
                <div className="rounded-lg bg-gray-900/80 p-2.5 text-center">
                  <div className="text-lg font-bold text-red-400">
                    {activeBreaches}
                  </div>
                  <div className="text-[10px] uppercase tracking-wide text-gray-500">
                    Breaches
                  </div>
                </div>
              </div>

              <label className="mt-4 block text-xs text-gray-400">
                Operator name
                <input
                  value={operator}
                  onChange={(e) => setOperator(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") enterOperations();
                  }}
                  className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
                  placeholder="Control Room"
                />
              </label>

              <div className="mt-3 flex gap-2">
                <button
                  onClick={enterOperations}
                  className="flex-1 rounded-lg bg-cyan-500 px-3 py-2 text-sm font-bold text-gray-950 hover:bg-cyan-400 transition-colors"
                >
                  Enter Operations →
                </button>
                <button
                  onClick={() => setHeatMode((h) => !h)}
                  className="rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-xs font-semibold text-gray-200 hover:bg-gray-700 transition-colors"
                >
                  {heatMode ? "Markers" : "Heat view"}
                </button>
              </div>

              <div className="mt-3 text-[10px] leading-relaxed text-gray-500">
                Demo access — no password required. Imagery © OpenStreetMap.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Vehicle cards strip ───────────────────────────────────────────── */}
      <div className="flex gap-3 px-4 py-3 bg-gray-900 border-t border-gray-800 overflow-x-auto shrink-0">
        {vehicles.length === 0 && (
          <p className="text-gray-500 text-sm py-1">Waiting for vehicles…</p>
        )}
        {vehicles.map((v) => (
          <VehicleCard
            key={v.vehicle_id}
            vehicle={v}
            selected={selectedVehicleId === v.vehicle_id}
            onClick={() => setSelectedVehicleId(v.vehicle_id)}
          />
        ))}
      </div>
    </div>
  );
}
