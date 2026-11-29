"use client";

import { useEffect, useState } from "react";
import type { Vehicle, TempReading, VehicleContext } from "../app/page";
import TemperatureChart from "./TemperatureChart";
import { isFresh } from "../lib/status";
import { cargoLabel } from "../lib/labels";
import {
  CONTEXT_KIND_LABEL,
  CONTEXT_KIND_ORDER,
  contextMappingLine,
  contextNominalNote,
  contextReasons,
  isAttention,
} from "../lib/context";

interface Props {
  vehicle: Vehicle;
  history: TempReading[];
  contexts?: Record<string, VehicleContext>;
  onClose: () => void;
}

const SEVERITY_COLOR: Record<string, string> = {
  normal:           "#22c55e",
  warning:          "#eab308",
  predicted_breach: "#f97316",
  active_breach:    "#ef4444",
  cold_breach:      "#3b82f6",
  recovering:      "#2dd4bf",
  unknown:         "#9ca3af",
};

const SEVERITY_LABEL: Record<string, string> = {
  normal:           "Within range",
  warning:          "Temperature rising",
  predicted_breach: "Breach imminent",
  active_breach:    "Active breach",
  cold_breach:      "Excessive cooling",
  recovering:      "Recovering — confirming safe dwell",
  unknown:         "Unknown / stale telemetry",
};

const CAUSE_DISPLAY: Record<string, string> = {
  refrigeration_failure: "Unconfirmed cooling issue (legacy)",
  suspected_cooling_issue: "Suspected cooling issue; cause unconfirmed",
  door_open:             "Door-associated excursion (not proven causal)",
  normal_operation:      "No issue detected",
  excessive_cooling:     "Excessive cooling",
  unknown:               "Under investigation",
};

function metricText(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "—";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

function shipmentId(vehicleId: string) {
  return `PH-${vehicleId.slice(-3)}`;
}

function telemetryAge(lastUpdated: string | null): string {
  if (!lastUpdated) return "Unknown";
  const diff = Math.floor((Date.now() - new Date(lastUpdated).getTime()) / 1000);
  if (!Number.isFinite(diff) || diff < -5) return "Invalid / future measurement time";
  if (diff < 2)  return "Just updated";
  if (diff < 60) return `Updated ${diff}s ago`;
  return `Updated ${Math.floor(diff / 60)}m ago`;
}

function excursionDuration(history: TempReading[], now: number): string | null {
  if (history.length === 0) return null;
  const last = history[history.length - 1];
  if (!["active_breach", "cold_breach", "recovering"].includes(last.severity)) return null;
  // Walk backwards to find the continuous breach start
  let startTs = last.ts;
  for (let i = history.length - 2; i >= 0; i--) {
    if (["active_breach", "cold_breach", "recovering"].includes(history[i].severity)) startTs = history[i].ts;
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

export default function VehicleDetailPanel({ vehicle: v, history, contexts = {}, onClose }: Props) {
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

  const fresh         = isFresh(v.last_updated, now) && v.severity !== "unknown";
  const severity      = fresh ? v.severity : "unknown";
  const statusColor   = SEVERITY_COLOR[severity] ?? "#9ca3af";
  const statusLabel   = SEVERITY_LABEL[severity] ?? severity;
  const cause         = CAUSE_DISPLAY[v.cause ?? ""] ?? v.cause ?? "—";
  const allowedMin    = v.min_allowed_celsius ?? (v.setpoint_celsius - 5);
  const allowedMax    = v.max_allowed_celsius ?? (v.setpoint_celsius + 2);
  const observedUntil = fresh ? now : Date.parse(v.last_updated ?? "");
  const breachStart = v.incident?.breach_start;
  const duration = breachStart && v.incident?.status === "open"
    ? (() => {
        const secs = Math.max(0, Math.floor((observedUntil - Date.parse(breachStart)) / 1000));
        return `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
      })() : excursionDuration(history, observedUntil);
  const freshness     = telemetryAge(v.last_updated);
  const projectionRate = fresh && v.trend_ready && severity !== "recovering" ? v.rate_of_change_per_min : 0;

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
                {cargoLabel(v.cargo_type)}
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
            label={fresh ? "Current temperature" : "Last observed temperature"}
            value={v.temperature_celsius != null ? `${v.temperature_celsius.toFixed(1)}°C` : "—"}
            valueClass={
              severity === "active_breach"    ? "text-red-400 text-lg font-mono" :
              severity === "predicted_breach" ? "text-orange-400 text-lg font-mono" :
              severity === "warning"          ? "text-yellow-400 text-lg font-mono" :
              severity === "cold_breach"      ? "text-blue-400 text-lg font-mono" :
              severity === "recovering"       ? "text-teal-400 text-lg font-mono" :
              severity === "unknown"          ? "text-gray-400 text-lg font-mono" :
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
              label={fresh ? "Incident observation duration" : "Duration at last observation"}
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
          {projectionRate > 0.1 && (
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
          {(v.door_state === "open" || v.door_state === "closed") && (
            <Row label="Door observation" value={v.door_state} valueClass="text-gray-300" />
          )}
          {v.refrigeration_state && v.refrigeration_state !== "unknown" && (
            <Row label="Refrigeration observation" value={v.refrigeration_state} valueClass="text-gray-300" />
          )}
          <Row label="Temperature source" value={v.temperature_source?.replace(/_/g, " ") ?? "Unverified"} valueClass="text-blue-300" />
        </div>

        {/* ── Context streams from the Condense Data Simulator ─────────── */}
        {CONTEXT_KIND_ORDER.filter((kind) => contexts[kind]).length > 0 && (
          <div className="px-5 pb-2">
            <div className="text-xs font-semibold text-gray-400 mb-2">
              Condense context streams
            </div>
            <details className="mb-2 rounded border border-gray-800 bg-gray-950/40 px-2 py-1.5">
              <summary className="cursor-pointer text-[10px] text-cyan-300 hover:text-cyan-200">
                Why the source IDs differ
              </summary>
              <p className="mt-1.5 text-[10px] leading-relaxed text-gray-400">
                Each Condense simulator stream has its own asset pool. Fleet IDs are
                learned from telemetry, with no fixed vehicle-count limit:{" "}
                {CONTEXT_KIND_ORDER.filter((kind) => contexts[kind])
                  .map((kind) => {
                    const asset = contexts[kind].source_asset_id;
                    const slot = contexts[kind].correlation_slot;
                    return slot == null ? asset : `${asset} → slot ${slot}`;
                  })
                  .join(" · ")}
                . A matching reported vehicle ID is used when available. Index-mapped
                simulator assets are demo associations, not proof of one physical vehicle.
              </p>
            </details>
            <div className="space-y-2">
              {CONTEXT_KIND_ORDER.filter((kind) => contexts[kind]).map((kind) => {
                const item = contexts[kind];
                const itemFresh = isFresh(item.timestamp, now);
                const attention = isAttention(item);
                const color = attention ? "#eab308" : "#22c55e";
                const reasons = contextReasons(kind, item.metrics);
                const keys: Record<string, string[]> = {
                  "vehicle-health": ["engine_temp_c", "coolant_temp_c", "oil_pressure_psi", "battery_voltage", "dtc_count"],
                  "driver-behavior": ["speed_kmh", "longitudinal_acceleration_mps2", "lateral_acceleration_mps2", "seatbelt_fastened", "phone_detected", "eyes_closed"],
                  geofence: ["zone_id", "previous_zone_id", "transition", "speed_kmh"],
                  logistics: ["shipment_id", "delivery_priority", "package_count", "total_weight_kg"],
                };
                return (
                  <div
                    key={kind}
                    className="rounded-lg border bg-gray-950/40 p-3"
                    style={{ borderColor: attention ? "#854d0e88" : "#14532d88" }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        {CONTEXT_KIND_LABEL[kind] ?? kind}
                      </span>
                      <span className="text-[10px]" style={{ color }}>
                        {itemFresh ? "live" : "last observation"} · {attention ? "attention" : "nominal"}
                      </span>
                    </div>
                    <p className="text-xs text-gray-300 mt-1 leading-relaxed">{item.message}</p>
                    <div
                      className={`mt-2 rounded border px-2 py-1.5 text-[10px] leading-relaxed ${
                        attention
                          ? "border-yellow-800/70 bg-yellow-950/25 text-yellow-200"
                          : "border-gray-800 bg-gray-900/40 text-gray-400"
                      }`}
                    >
                      <span className="font-semibold">
                        {attention ? "Why attention: " : "Why nominal: "}
                      </span>
                      {attention && reasons.length
                        ? reasons.join(" · ")
                        : contextNominalNote(kind)}
                    </div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[10px] text-gray-500 hover:text-gray-300">
                        All observed fields
                      </summary>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(keys[kind] ?? [])
                          .filter((key) => item.metrics?.[key] != null)
                          .map((key) => (
                            <span
                              key={key}
                              className="rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-300"
                            >
                              {key.replace(/_/g, " ")}: {metricText(item.metrics[key])}
                            </span>
                          ))}
                      </div>
                    </details>
                    <div className="text-[10px] text-gray-600 mt-1.5">
                      {contextMappingLine(item.source_asset_id, v.vehicle_name, item)}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[10px] text-gray-600 mt-2">
              Context comes from the provided Condense Data Simulator. Slot mapping is a demo
              join only, not a claim that these assets are the same physical vehicle.
            </p>
          </div>
        )}

        {/* ── Chart ───────────────────────────────────────────────────── */}
        <div className="px-4 pb-4">
          <div className="flex items-center justify-between mb-2 mt-3">
            <span className="text-xs font-semibold text-gray-400">Temperature history</span>
            <div className="flex items-center gap-3 text-xs text-gray-600">
              <span className="flex items-center gap-1">
                <span className="inline-block w-4 h-0.5 bg-blue-400" /> Actual
              </span>
              {projectionRate > 0.1 && (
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
            currentRate={projectionRate}
          />

          <p className="text-xs text-gray-600 mt-1 text-center">
            {history.length} readings · {history.length > 1 ? ((history[history.length - 1].ts - history[0].ts) / 60_000).toFixed(1) : "0"} min observed
          </p>
          {projectionRate > 0.1 && <p className="text-xs text-orange-300 text-center mt-2">Projection assumes the current trend continues; not a failure diagnosis.</p>}
        </div>
      </div>
    </div>
  );
}
