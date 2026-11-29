"use client";

import { useEffect, useState } from "react";
import type { Vehicle, TempReading, VehicleContext } from "../app/page";
import TemperatureChart from "./TemperatureChart";
import { isFresh } from "../lib/status";
import type { AttentionItem } from "../lib/brief";
import {
  CONTEXT_KIND_LABEL,
  CONTEXT_KIND_ORDER,
  contextMappingLine,
  contextNominalNote,
  contextReasons,
  isAttention,
} from "../lib/context";
import { vehicleNumberLabel, vehicleNameLabel } from "../lib/vehicle";

interface Props {
  vehicle: Vehicle;
  vehicleNumber?: number;
  history: TempReading[];
  contexts?: Record<string, VehicleContext>;
  decision?: AttentionItem | null;
  now?: number;
  onClose: () => void;
}

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#22c55e",
  warning: "#f59e0b",
  unknown: "#6b7280",
};

const SEVERITY_LABEL: Record<string, string> = {
  normal: "Nominal",
  warning: "Attention required",
  unknown: "Unknown / stale telemetry",
};

function metricText(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "—";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

function receivedShipmentId(contexts: Record<string, VehicleContext>): string | null {
  const raw = contexts.logistics?.metrics?.shipment_id;
  return raw == null ? null : String(raw);
}

function tirePressureText(value: unknown): string {
  if (!value || typeof value !== "object") return "—";
  const parts = Object.entries(value)
    .map(([key, raw]) => {
      const psi = typeof raw === "number" && Number.isFinite(raw) ? raw.toFixed(0) : null;
      if (psi == null) return null;
      // Convert camelCase to readable: frontLeft -> FL, rearRight -> RR
      const abbrev = key.replace(/([A-Z])/g, " $1").trim();
      const short = abbrev.split(" ").map(w => w[0].toUpperCase()).join("");
      return `${short}: ${psi}`;
    })
    .filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

function telemetryAge(lastUpdated: string | null, now: number = Date.now()): string {
  if (!lastUpdated) return "Unknown";
  const diff = Math.floor((now - new Date(lastUpdated).getTime()) / 1000);
  if (!Number.isFinite(diff) || diff < -5) return "Invalid / future measurement time";
  if (diff < 2)  return "Just updated";
  if (diff < 60) return `Updated ${diff}s ago`;
  return `Updated ${Math.floor(diff / 60)}m ago`;
}

function observedFieldLabel(key: string): string {
  const labels: Record<string, string> = {
    engine_temp_c: "Engine temperature (°C)",
    coolant_temp_c: "Coolant temperature (°C)",
    oil_pressure_psi: "Oil pressure (PSI)",
    battery_voltage: "Battery voltage (V)",
    dtc_count: "Diagnostic code count",
    speed_kmh: "Speed (km/h)",
    longitudinal_acceleration_mps2: "Longitudinal acceleration (m/s²)",
    lateral_acceleration_mps2: "Lateral acceleration (m/s²)",
    total_weight_kg: "Total weight (kg)",
  };
  const words = key.replace(/_/g, " ");
  return labels[key] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

function TableRow({
  label,
  value,
  source,
  highlight,
  mono,
}: {
  label: string;
  value: React.ReactNode;
  source?: "received" | "derived";
  highlight?: boolean;
  mono?: boolean;
}) {
  return (
    <tr className={highlight ? "bg-amber-500/5" : ""}>
      <td className="px-4 py-2 text-sm text-[#8b95a3] align-top">{label}</td>
      <td className="py-2 px-3 align-top">
        {source && (
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
            source === "received"
              ? "bg-blue-500/15 text-blue-400"
              : "bg-purple-500/15 text-purple-400"
          }`}>
            {source.charAt(0).toUpperCase() + source.slice(1)}
          </span>
        )}
      </td>
      <td className={`px-4 py-2 text-sm text-right text-[#e6eaf0] align-top break-words ${mono ? "font-mono" : ""}`}>
        {value}
      </td>
    </tr>
  );
}

export default function VehicleDetailPanel({ vehicle: v, vehicleNumber, history, contexts = {}, decision, now: clock, onClose }: Props) {
  // Tick every second so duration + freshness stay live. Replay frames pass
  // their recorded clock instead, so the same rules apply to both modes.
  const [localNow, setLocalNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setLocalNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const now = clock ?? localNow;

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const fresh        = isFresh(v.last_updated, now) && v.severity !== "unknown";
  const severity     = fresh ? v.severity : "unknown";
  const statusColor  = SEVERITY_COLOR[severity] ?? "#6b7280";
  const statusLabel  = SEVERITY_LABEL[severity] ?? severity;
  const freshness    = telemetryAge(v.last_updated, now);
  const engineTemp   = v.engine_temp_c ?? v.temperature_celsius;
  const coolantTemp  = contexts["vehicle-health"]?.metrics?.coolant_temp_c;
  const shipmentId   = receivedShipmentId(contexts);
  const isWarning    = severity === "warning";

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="ui-panel relative max-h-[90vh] w-full max-w-[700px] overflow-y-auto rounded-2xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header - More prominent ──────────────────────────────────── */}
        <div className={`border-b p-6 ${
          isWarning
            ? "border-amber-500/30 bg-gradient-to-r from-amber-500/10 to-transparent"
            : "border-[#202832]"
        }`}>
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <span className="text-base font-semibold text-[#e6eaf0]">
                  {vehicleNumber
                    ? vehicleNumberLabel(v.vehicle_id, { [v.vehicle_id]: vehicleNumber })
                    : v.vehicle_name}
                </span>
                {vehicleNumber && (
                  <span className="text-xs text-[#6b7280]" title="Received fleet ID">
                    {v.vehicle_id}
                  </span>
                )}
                {shipmentId && (
                  <span className="px-2 py-1 rounded bg-blue-500/15 border border-blue-500/30 text-blue-400 text-xs font-semibold">
                    {shipmentId}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span
                  className="h-4 w-4 rounded-full"
                  style={{ background: statusColor }}
                />
                <span className={`text-sm font-medium ${
                  isWarning ? "text-amber-400" : severity === "normal" ? "text-green-400" : "text-gray-400"
                }`}>
                  {statusLabel}
                </span>
                <span className="text-sm text-[#6b7280]">·</span>
                <span className="text-sm text-[#8b95a3]">Received telematics</span>
              </div>
            </div>

            <button
              onClick={onClose}
              className="text-2xl leading-none text-[#6b7280] transition-colors hover:text-[#e6eaf0] p-2 rounded-lg hover:bg-white/5"
            >
              ✕
            </button>
          </div>
        </div>

        {decision && (
          <div className="border-b border-amber-500/30 bg-amber-500/5 px-6 py-4">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="text-sm font-semibold text-amber-400">
                Why this conclusion?
              </div>
              <div className="px-2 py-1 rounded bg-amber-500/20 text-amber-400 text-xs font-bold">
                {decision.level} · {decision.reasons.length} observations
              </div>
            </div>
            <div className="space-y-3">
              {decision.reasons.map((reason, index) => (
                <div key={`${reason.label}:${index}`} className="bg-[#111820] rounded-lg p-3 border border-amber-500/20">
                  <div className="flex items-start gap-3">
                    <span className="flex-shrink-0 w-6 h-6 rounded-full bg-amber-500/20 text-amber-400 text-xs font-bold flex items-center justify-center">
                      {index + 1}
                    </span>
                    <div className="flex-1">
                      <span className="text-sm font-medium text-[#e6eaf0]">{reason.label}</span>
                      {reason.detail && <p className="text-sm text-[#8b95a3] mt-1">{reason.detail}</p>}
                      <div className="flex items-center gap-2 mt-2 text-xs">
                        <span className={`px-1.5 py-0.5 rounded ${
                          reason.derived
                            ? "bg-purple-500/15 text-purple-400"
                            : "bg-blue-500/15 text-blue-400"
                        }`}>
                          {reason.derived ? "derived" : "received"}
                        </span>
                        <span className="text-[#6b7280]">{reason.source}</span>
                        {reason.timestamp && (
                          <span className="text-[#6b7280]">{reason.timestamp.slice(0, 16)}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Stats - Table layout ───────────────────────────────── */}
        <div className="px-6 pt-5 pb-4">
          <h3 className="text-sm font-semibold text-[#8b95a3] mb-4">
            Vehicle telemetry
          </h3>

          {/* Primary metrics - highlighted cards */}
          <div className="grid grid-cols-2 gap-4 mb-5">
            <div className={`rounded-xl p-4 border ${
              (engineTemp ?? 0) > 100
                ? "bg-amber-500/10 border-amber-500/30"
                : "bg-[#111820] border-[#202832]"
            }`}>
              <div className="text-xs text-[#8b95a3] mb-1">Engine temperature</div>
              <div className={`text-base font-medium font-mono ${
                (engineTemp ?? 0) > 100 ? "text-amber-400" : "text-[#e6eaf0]"
              }`}>
                {engineTemp != null ? `${engineTemp.toFixed(1)}°C` : "—"}
              </div>
              <div className="text-[10px] text-blue-400 mt-1">Received</div>
            </div>
            <div className="rounded-xl p-4 bg-[#111820] border border-[#202832]">
              <div className="text-xs text-[#8b95a3] mb-1">Speed</div>
              <div className="text-base font-medium font-mono text-[#e6eaf0]">
                {v.speed_kmh != null ? `${v.speed_kmh.toFixed(0)} km/h` : "—"}
              </div>
              <div className="text-[10px] text-blue-400 mt-1">Received</div>
            </div>
          </div>

          {/* Data table */}
          <div className="rounded-xl border border-[#202832] overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="bg-[#111820] border-b border-[#202832]">
                  <th scope="col" className="py-2 px-4 text-left text-xs font-medium text-[#8b95a3]">Metric</th>
                  <th scope="col" className="py-2 px-3 text-left text-xs font-medium text-[#8b95a3] w-20">Source</th>
                  <th scope="col" className="py-2 px-4 text-right text-xs font-medium text-[#8b95a3]">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#202832]">
                <TableRow
                  label="Coolant temperature"
                  source="received"
                  value={typeof coolantTemp === "number" ? `${coolantTemp.toFixed(1)}°C` : "—"}
                  mono
                />
                <TableRow
                  label="Fuel level"
                  source="received"
                  value={v.fuel_level_pct != null ? `${v.fuel_level_pct.toFixed(0)}%` : "—"}
                  mono
                />
                <TableRow
                  label="Ignition"
                  source="received"
                  value={v.ignition ? v.ignition.charAt(0).toUpperCase() + v.ignition.slice(1) : "—"}
                />
                <TableRow
                  label="Engine RPM"
                  source="received"
                  value={typeof v.rpm === "number" ? v.rpm.toLocaleString() : "—"}
                  mono
                />
                <TableRow
                  label="Tire pressure (PSI)"
                  source="received"
                  value={tirePressureText(v.tire_pressure_psi)}
                  mono
                />
                <TableRow
                  label="GPS coordinates"
                  source="received"
                  value={
                    v.latitude != null && v.longitude != null
                      ? `${v.latitude.toFixed(4)}, ${v.longitude.toFixed(4)}`
                      : "—"
                  }
                  mono
                />
                <TableRow
                  label="Attention reason"
                  source="derived"
                  value={v.cause || "None"}
                  highlight={!!v.cause}
                />
                <TableRow
                  label="Last updated"
                  source="derived"
                  value={freshness}
                />
                <TableRow
                  label="Data source"
                  source="received"
                  value={v.source === "received_telematics" ? "Received telematics" : "Unknown"}
                />
              </tbody>
            </table>
          </div>

          {/* Legend */}
          <div className="flex items-center gap-6 mt-4 text-xs text-[#6b7280]">
            <span className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 text-[9px] font-bold">Received</span>
              Field from datastream
            </span>
            <span className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400 text-[9px] font-bold">Derived</span>
              Computed from received data
            </span>
          </div>
        </div>

        {/* ── Context streams from the Condense Data Simulator ─────────── */}
        {CONTEXT_KIND_ORDER.filter((kind) => contexts[kind]).length > 0 && (
          <div className="px-6 pb-4">
            <h3 className="text-sm font-semibold text-[#8b95a3] mb-3">
              Context streams
            </h3>
            <details className="mb-4 rounded-lg bg-blue-500/5 border border-blue-500/20 px-4 py-3">
              <summary className="cursor-pointer text-sm text-blue-400 font-medium hover:text-blue-300">
                ℹ Why do source IDs differ?
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-[#8b95a3]">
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
            <div className="space-y-4">
              {CONTEXT_KIND_ORDER.filter((kind) => contexts[kind]).map((kind) => {
                const item = contexts[kind];
                const itemFresh = isFresh(item.timestamp, now);
                const attention = isAttention(item);
                const reasons = contextReasons(kind, item.metrics);

                // Icons for each context kind
                const icons: Record<string, string> = {
                  "vehicle-health": "🔧",
                  "driver-behavior": "🚗",
                  "geofence": "📍",
                  "logistics": "📦",
                };

                const keys: Record<string, string[]> = {
                  "vehicle-health": ["engine_temp_c", "coolant_temp_c", "oil_pressure_psi", "battery_voltage", "dtc_count"],
                  "driver-behavior": ["speed_kmh", "longitudinal_acceleration_mps2", "lateral_acceleration_mps2", "seatbelt_fastened", "phone_detected", "eyes_closed"],
                  geofence: ["zone_id", "previous_zone_id", "transition", "speed_kmh"],
                  logistics: ["shipment_id", "delivery_priority", "package_count", "total_weight_kg"],
                };

                return (
                  <div
                    key={kind}
                    className={`rounded-lg overflow-hidden border ${
                      attention
                        ? "border-amber-500/25 bg-[#111820]"
                        : "border-[#202832] bg-[#111820]"
                    }`}
                  >
                    {/* Header */}
                    <div className="px-4 py-3">
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-semibold text-[#e6eaf0]">
                            {CONTEXT_KIND_LABEL[kind] ?? kind}
                          </span>
                        </div>
                        <span className={`flex items-center gap-2 px-2 py-1 rounded text-xs font-medium ${
                          attention
                            ? "bg-amber-500/10 text-amber-300"
                            : "text-[#8b95a3]"
                        }`}>
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              background: attention ? "#f59e0b" : "#22c55e",
                            }}
                          />
                          {itemFresh ? "Live" : "Stale"} · {attention ? "Attention" : "Nominal"}
                        </span>
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-[#e6eaf0]">{item.message}</p>
                    </div>

                    {/* Why attention/nominal section */}
                    <div className="px-4 py-3 border-t border-[#202832]">
                      <div className={`text-sm font-medium mb-1 ${attention ? "text-amber-400" : "text-[#c7ced8]"}`}>
                        {attention ? "Why attention:" : "Why nominal:"}
                      </div>
                      {attention && reasons.length ? (
                        <div className="space-y-0.5">
                          {reasons.map((reason, ri) => (
                            <div
                              key={ri}
                              className="flex items-center gap-3 py-1"
                            >
                              <span className="text-amber-400 font-bold">•</span>
                              <span className="text-sm text-[#e6eaf0]">{reason.charAt(0).toUpperCase() + reason.slice(1)}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-sm text-[#c7ced8]">
                          {contextNominalNote(kind)}
                        </div>
                      )}
                    </div>

                    {/* Observed fields - expanded by default for attention items */}
                    <details className="group" open={attention}>
                      <summary className="px-4 py-2 cursor-pointer bg-[#0d1218] hover:bg-[#111820] transition-colors border-t border-[#202832]">
                        <span className="text-sm font-medium text-blue-400 group-open:text-blue-300">
                          Observed fields
                        </span>
                      </summary>
                      <div className="px-4 py-3 bg-[#0a0e14] border-t border-[#202832]">
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                          {(keys[kind] ?? [])
                            .filter((key) => item.metrics?.[key] != null)
                            .map((key) => {
                              const val = item.metrics[key];
                              const isHighValue = typeof val === "number" && (
                                (key === "engine_temp_c" && val > 100) ||
                                (key === "coolant_temp_c" && val > 105) ||
                                (key === "speed_kmh" && val > 90)
                              );
                              const isBoolWarning = val === true && (key === "phone_detected" || key === "eyes_closed");
                              const isBoolWarning2 = val === false && key === "seatbelt_fastened";
                              const highlight = isHighValue || isBoolWarning || isBoolWarning2;

                              return (
                                <div
                                  key={key}
                                  className={`rounded-md px-2.5 py-2 border ${
                                    highlight
                                      ? "bg-amber-500/5 border-amber-500/20"
                                      : "bg-[#111820] border-[#202832]"
                                  }`}
                                >
                                  <div className="text-[11px] text-[#8b95a3] mb-0.5">
                                    {observedFieldLabel(key)}
                                  </div>
                                  <div className={`font-mono text-sm font-medium ${
                                    highlight ? "text-amber-400" : "text-white"
                                  }`}>
                                    {metricText(item.metrics[key])}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    </details>

                    {/* Footer */}
                    <div className="px-5 py-2.5 bg-[#0a0e14] border-t border-[#202832] text-xs text-[#6b7280]">
                      {contextMappingLine(
                        item.source_asset_id,
                        vehicleNumber
                          ? vehicleNameLabel(v.vehicle_id, { [v.vehicle_id]: vehicleNumber })
                          : v.vehicle_name,
                        item,
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-4 text-xs text-[#6b7280]">
              Context comes from the provided Condense Data Simulator. Slot mapping is a demo
              join only, not a claim that these assets are the same physical vehicle.
            </p>
          </div>
        )}

        {/* ── Chart ───────────────────────────────────────────────────── */}
        <div className="px-6 pb-6">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#8b95a3]">
              Engine temperature history
            </h3>
            <div className="flex items-center gap-2 text-xs text-[#6b7280]">
              <span className="inline-block h-1 w-6 rounded bg-blue-400" />
              <span>Received readings</span>
            </div>
          </div>

          <div className="rounded-xl bg-[#111820] border border-[#202832] p-4">
            <TemperatureChart history={history} />
          </div>

          <div className="mt-3 flex items-center justify-between text-xs text-[#6b7280]">
            <span>
              {history.length} readings · {history.length > 1 ? ((history[history.length - 1].ts - history[0].ts) / 60_000).toFixed(1) : "0"} min observed
            </span>
            <span className="text-[10px]">
              Received engine temperature only. No cargo setpoint inferred.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
