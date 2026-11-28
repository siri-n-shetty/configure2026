"use client";

import { useEffect, useState } from "react";
import type { Vehicle, TempReading } from "../app/page";
import TemperatureChart from "./TemperatureChart";

interface Props {
  vehicle: Vehicle;
  history: TempReading[];
  onClose: () => void;
}

const SEVERITY_COLOR: Record<string, string> = {
  normal:           "#22c55e",
  warning:          "#eab308",
  predicted_breach: "#f97316",
  active_breach:    "#ef4444",
  cold_breach:      "#3b82f6",
};

const SEVERITY_LABEL: Record<string, string> = {
  normal:           "Within range",
  warning:          "Temperature rising",
  predicted_breach: "Breach imminent",
  active_breach:    "Active breach",
  cold_breach:      "Excessive cooling",
};

const CAUSE_DISPLAY: Record<string, string> = {
  refrigeration_failure: "Cooling degradation",
  door_open:             "Door left open",
  normal_operation:      "No issue detected",
  excessive_cooling:     "Excessive cooling",
  unknown:               "Under investigation",
};

function shipmentId(vehicleId: string) {
  return `PH-${vehicleId.slice(-3)}`;
}

function telemetryAge(lastUpdated: string | null): string {
  if (!lastUpdated) return "Unknown";
  const diff = Math.floor((Date.now() - new Date(lastUpdated).getTime()) / 1000);
  if (diff < 2)  return "Just updated";
  if (diff < 60) return `Updated ${diff}s ago`;
  return `Updated ${Math.floor(diff / 60)}m ago`;
}

function excursionDuration(history: TempReading[], now: number): string | null {
  if (history.length === 0) return null;
  const last = history[history.length - 1];
  if (last.severity !== "active_breach") return null;
  // Walk backwards to find the continuous breach start
  let startTs = last.ts;
  for (let i = history.length - 2; i >= 0; i--) {
    if (history[i].severity === "active_breach") startTs = history[i].ts;
    else break;
  }
  const secs  = Math.floor((now - startTs) / 1000);
  const mins  = Math.floor(secs / 60);
  const ss    = secs % 60;
  return `${String(mins).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

function Row({ label, value, valueClass }: { label: string; value: React.ReactNode; valueClass?: string }) {
  return (
    <div className="flex items-baseline justify-between py-2 border-b border-gray-800 last:border-0">
      <span className="text-xs text-gray-500">{label}</span>
      <span className={`text-sm font-semibold text-right ${valueClass ?? "text-white"}`}>{value}</span>
    </div>
  );
}

export default function VehicleDetailPanel({ vehicle: v, history, onClose }: Props) {
  // Tick every second so duration + freshness stay live
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const severity      = v.severity ?? "normal";
  const statusColor   = SEVERITY_COLOR[severity] ?? "#9ca3af";
  const statusLabel   = SEVERITY_LABEL[severity] ?? severity;
  const cause         = CAUSE_DISPLAY[v.cause ?? ""] ?? v.cause ?? "—";
  const allowedMin    = v.min_allowed_celsius ?? (v.setpoint_celsius - 5);
  const allowedMax    = v.max_allowed_celsius ?? (v.setpoint_celsius + 2);
  const duration      = excursionDuration(history, now);
  const freshness     = telemetryAge(v.last_updated);

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[600px] max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-700 bg-gray-900 shadow-2xl mx-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header ──────────────────────────────────────────────────── */}
        <div className="flex items-start justify-between p-5 border-b border-gray-800">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-lg font-bold text-white">{v.vehicle_name}</span>
              <span className="text-xs font-mono text-gray-500 bg-gray-800 px-2 py-0.5 rounded">
                Shipment {shipmentId(v.vehicle_id)}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span
                className="text-xs font-semibold px-2 py-0.5 rounded-full"
                style={{ background: statusColor + "22", color: statusColor }}
              >
                {statusLabel}
              </span>
              <span className="text-xs text-gray-500 capitalize">
                {v.cargo_type?.replace(/_/g, " ")}
              </span>
            </div>
          </div>

          <button
            onClick={onClose}
            className="text-gray-500 hover:text-white text-xl leading-none mt-0.5 transition-colors"
          >
            ×
          </button>
        </div>

        {/* ── Stats ───────────────────────────────────────────────────── */}
        <div className="px-5 pt-3 pb-1">
          <Row
            label="Current temperature"
            value={v.temperature_celsius != null ? `${v.temperature_celsius.toFixed(1)}°C` : "—"}
            valueClass={
              severity === "active_breach"    ? "text-red-400 text-lg font-mono" :
              severity === "predicted_breach" ? "text-orange-400 text-lg font-mono" :
              severity === "warning"          ? "text-yellow-400 text-lg font-mono" :
              "text-green-400 text-lg font-mono"
            }
          />
          <Row
            label="Allowed range"
            value={`${allowedMin}°C  to  ${allowedMax}°C`}
            valueClass="text-gray-300 font-mono"
          />
          {duration ? (
            <Row
              label="Excursion duration"
              value={duration}
              valueClass="text-red-400 font-mono tabular-nums"
            />
          ) : null}
          <Row
            label="Suspected cause"
            value={cause}
            valueClass={
              v.cause === "normal_operation" ? "text-gray-400" : "text-orange-300"
            }
          />
          {v.rate_of_change_per_min > 0.1 && (
            <Row
              label="Rate of rise"
              value={`${v.rate_of_change_per_min.toFixed(2)} °C / min`}
              valueClass="text-orange-400 font-mono"
            />
          )}
          <Row
            label="Telemetry freshness"
            value={freshness}
            valueClass="text-gray-400"
          />
        </div>

        {/* ── Chart ───────────────────────────────────────────────────── */}
        <div className="px-4 pb-4">
          <div className="flex items-center justify-between mb-2 mt-3">
            <span className="text-xs font-semibold text-gray-400">Temperature history</span>
            <div className="flex items-center gap-3 text-xs text-gray-600">
              <span className="flex items-center gap-1">
                <span className="inline-block w-4 h-0.5 bg-blue-400" /> Actual
              </span>
              {v.rate_of_change_per_min > 0.1 && (
                <span className="flex items-center gap-1">
                  <span className="inline-block w-4 h-0.5 bg-orange-400 opacity-70 border-dashed" style={{borderTop: "2px dashed #f97316", height: 0}} /> Projected
                </span>
              )}
              <span className="flex items-center gap-1">
                <span className="inline-block w-3 h-3 rounded-sm bg-green-500 opacity-20" /> Safe zone
              </span>
            </div>
          </div>

          <TemperatureChart
            history={history}
            setpoint={v.setpoint_celsius}
            minAllowed={allowedMin}
            maxAllowed={allowedMax}
            currentRate={v.rate_of_change_per_min ?? 0}
          />

          <p className="text-xs text-gray-600 mt-1 text-center">
            {history.length} readings · last {Math.round((history.length * 5) / 60)} min
          </p>
        </div>
      </div>
    </div>
  );
}
