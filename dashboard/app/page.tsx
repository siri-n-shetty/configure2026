"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import AlertFeed from "../components/AlertFeed";
import VehicleCard from "../components/VehicleCard";
import VehicleDetailPanel from "../components/VehicleDetailPanel";

const VehicleMap = dynamic(() => import("../components/VehicleMap"), { ssr: false });

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export interface TempReading {
  ts: number;
  temp: number;
  severity: string;
  doorOpen: boolean;
  rate: number;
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
  severity: "normal" | "warning" | "predicted_breach" | "active_breach" | "cold_breach";
  cause: string;
  rate_of_change_per_min: number;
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
    blue:   "bg-blue-900/70 text-blue-300 ring-blue-700",
    green:  "bg-green-900/70 text-green-300 ring-green-700",
    red:    "bg-red-900/70 text-red-300 ring-red-700",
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
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [tempHistory, setTempHistory] = useState<Record<string, TempReading[]>>({});
  const [gpsTrails, setGpsTrails] = useState<Record<string, [number, number][]>>({});
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    const es = new EventSource(`${API_URL}/events`);
    esRef.current = es;

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.onmessage = (e: MessageEvent) => {
      const event = JSON.parse(e.data) as { type: string; data: unknown };

      if (event.type === "snapshot") {
        const snap = event.data as { vehicles: Vehicle[]; alerts: Alert[]; compliance: ComplianceDoc[] };
        setVehicles(snap.vehicles ?? []);
        setAlerts(snap.alerts ?? []);
        setCompliance(snap.compliance ?? []);
        return;
      }

      if (event.type === "telemetry") {
        const v = event.data as Vehicle;
        // Fix: !v.temperature_celsius drops 0°C readings — use explicit null check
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
        // Accumulate temperature history (keep last 120 readings = ~10 min at 5s)
        setTempHistory((prev) => {
          const reading: TempReading = {
            ts:       Date.now(),
            temp:     v.temperature_celsius!,
            severity: v.severity,
            doorOpen: false,
            rate:     v.rate_of_change_per_min ?? 0,
          };
          const existing = prev[v.vehicle_id] ?? [];
          return { ...prev, [v.vehicle_id]: [...existing.slice(-119), reading] };
        });
        // Accumulate GPS trail (keep last 40 positions)
        if (v.latitude != null && v.longitude != null) {
          setGpsTrails((prev) => {
            const trail = prev[v.vehicle_id] ?? [];
            const pos: [number, number] = [v.latitude!, v.longitude!];
            const last = trail[trail.length - 1];
            if (last && last[0] === pos[0] && last[1] === pos[1]) return prev;
            return { ...prev, [v.vehicle_id]: [...trail.slice(-39), pos] };
          });
        }
        return;
      }

      if (event.type === "alerts") {
        setAlerts((prev) => [event.data as Alert, ...prev.slice(0, 99)]);
        return;
      }

      if (event.type === "compliance") {
        setCompliance((prev) => [event.data as ComplianceDoc, ...prev.slice(0, 49)]);
      }
    };

    return () => es.close();
  }, []);

  const activeBreaches   = vehicles.filter((v) => v.severity === "active_breach").length;
  const predictedBreaches = vehicles.filter((v) => v.severity === "predicted_breach").length;
  const warnings          = vehicles.filter((v) => v.severity === "warning").length;
  const coldBreaches      = vehicles.filter((v) => v.severity === "cold_breach").length;

  const filteredVehicles =
    severityFilter === "all" ? vehicles : vehicles.filter((v) => v.severity === severityFilter);

  const FILTERS = [
    { key: "all",             label: "All vehicles",   color: "text-gray-300",   count: vehicles.length },
    { key: "active_breach",   label: "Active Breach",  color: "text-red-400",    count: activeBreaches },
    { key: "cold_breach",     label: "Excessive Cold", color: "text-blue-400",   count: coldBreaches },
    { key: "predicted_breach",label: "Predicted",      color: "text-orange-400", count: predictedBreaches },
    { key: "warning",         label: "Warning",        color: "text-yellow-400", count: warnings },
    { key: "normal",          label: "Normal",         color: "text-green-400",  count: vehicles.filter(v => v.severity === "normal").length },
  ];

  return (
    <div className="flex flex-col h-screen bg-gray-950 text-white overflow-hidden">

      {/* ── Header ───────────────────────────────────────────────────────── */}
      <header className="flex items-center gap-4 px-5 py-3 bg-gray-900 border-b border-gray-800 shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="text-2xl">🌡️</span>
          <div>
            <h1 className="text-base font-bold leading-tight">ColdChain Intelligence</h1>
            <p className="text-xs text-gray-500">Real-time cold-chain compliance · Powered by Condense</p>
          </div>
        </div>

        <div className="flex items-center gap-2 ml-6">
          <Badge color="blue">{vehicles.length} vehicles</Badge>
          {activeBreaches > 0 && (
            <Badge color="red">🚨 {activeBreaches} active breach</Badge>
          )}
          {coldBreaches > 0 && (
            <Badge color="blue">❄️ {coldBreaches} excessive cold</Badge>
          )}
          {predictedBreaches > 0 && (
            <Badge color="orange">⚠️ {predictedBreaches} predicted</Badge>
          )}
          {warnings > 0 && (
            <Badge color="yellow">{warnings} warning</Badge>
          )}
          {activeBreaches === 0 && predictedBreaches === 0 && warnings === 0 && vehicles.length > 0 && (
            <Badge color="green">✓ All normal</Badge>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <div
            className={`w-2 h-2 rounded-full transition-colors ${
              connected ? "bg-green-400" : "bg-red-500 animate-pulse"
            }`}
          />
          <span className="text-xs text-gray-400">{connected ? "Live" : "Reconnecting…"}</span>
        </div>
      </header>

      {/* ── Main area ────────────────────────���────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">

        {/* Map */}
        <div className="flex-1 relative min-h-0">
          <VehicleMap vehicles={vehicles} gpsTrails={gpsTrails} />
        </div>

        {/* Right panel: alerts + compliance */}
        <div className="w-80 flex flex-col bg-gray-900 border-l border-gray-800 min-h-0">
          <AlertFeed alerts={alerts} compliance={compliance} />
        </div>
      </div>

      {/* ── Vehicle cards strip ───────────────────────────────────────────── */}
      <div className="bg-gray-900 border-t border-gray-800 shrink-0">
        {/* Filter bar */}
        <div className="flex items-center gap-1.5 px-4 pt-2 pb-1">
          <span className="text-xs text-gray-500 mr-1">Filter:</span>
          {FILTERS.map(({ key, label, color, count }) => (
            <button
              key={key}
              onClick={() => setSeverityFilter(key)}
              className={`px-2.5 py-0.5 rounded-lg text-xs font-semibold border transition-colors
                ${severityFilter === key
                  ? `bg-gray-700 border-gray-500 ${color}`
                  : "bg-transparent border-gray-700 text-gray-500 hover:border-gray-500 hover:text-gray-300"
                }`}
            >
              {label}
              {count > 0 && key !== "all" && (
                <span className="ml-1 opacity-70">({count})</span>
              )}
            </button>
          ))}
        </div>

        {/* Cards */}
        <div className="flex gap-3 px-4 py-2 overflow-x-auto">
          {filteredVehicles.length === 0 && (
            <p className="text-gray-500 text-sm py-1">
              {vehicles.length === 0 ? "Waiting for vehicles…" : "No vehicles match this filter"}
            </p>
          )}
          {filteredVehicles.map((v) => (
            <VehicleCard
              key={v.vehicle_id}
              vehicle={v}
              onClick={() => setSelectedVehicleId(v.vehicle_id)}
            />
          ))}
        </div>
      </div>

      {/* ── Vehicle detail panel ─────────────────────────────────────────── */}
      {selectedVehicleId && (() => {
        const sv = vehicles.find((x) => x.vehicle_id === selectedVehicleId);
        if (!sv) return null;
        return (
          <VehicleDetailPanel
            vehicle={sv}
            history={tempHistory[selectedVehicleId] ?? []}
            onClose={() => setSelectedVehicleId(null)}
          />
        );
      })()}
    </div>
  );
}
