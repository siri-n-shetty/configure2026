"use client";

import { useEffect, useState } from "react";
import type { Vehicle, TempReading, VehicleContext } from "../app/page";
import TemperatureChart from "./TemperatureChart";
import { isFresh } from "../lib/status";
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
  normal:  "#22c55e",
  warning: "#eab308",
  unknown: "#9ca3af",
};

const SEVERITY_LABEL: Record<string, string> = {
  normal:  "Nominal",
  warning: "Attention",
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
      return psi == null ? null : `${key.replace(/([A-Z])/g, " $1")} ${psi}`;
    })
    .filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
}

function telemetryAge(lastUpdated: string | null): string {
  if (!lastUpdated) return "Unknown";
  const diff = Math.floor((Date.now() - new Date(lastUpdated).getTime()) / 1000);
  if (!Number.isFinite(diff) || diff < -5) return "Invalid / future measurement time";
  if (diff < 2)  return "Just updated";
  if (diff < 60) return `Updated ${diff}s ago`;
  return `Updated ${Math.floor(diff / 60)}m ago`;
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

  const fresh        = isFresh(v.last_updated, now) && v.severity !== "unknown";
  const severity     = fresh ? v.severity : "unknown";
  const statusColor  = SEVERITY_COLOR[severity] ?? "#9ca3af";
  const statusLabel  = SEVERITY_LABEL[severity] ?? severity;
  const freshness    = telemetryAge(v.last_updated);
  const engineTemp   = v.engine_temp_c ?? v.temperature_celsius;
  const coolantTemp  = contexts["vehicle-health"]?.metrics?.coolant_temp_c;
  const shipmentId   = receivedShipmentId(contexts);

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
              {shipmentId && (
                <span className="text-xs font-mono text-gray-500 bg-gray-800 px-2 py-0.5 rounded">
                  Shipment {shipmentId}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span
                className="text-xs font-semibold px-2 py-0.5 rounded-full"
                style={{ background: statusColor + "22", color: statusColor }}
              >
                {statusLabel}
              </span>
              <span className="text-xs text-gray-500">Received telematics</span>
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
            label={fresh ? "Engine temperature" : "Last observed engine temperature"}
            value={engineTemp != null ? `${engineTemp.toFixed(1)}°C` : "—"}
            valueClass={
              severity === "warning"
                ? "text-yellow-400 text-lg font-mono"
                : severity === "unknown"
                  ? "text-gray-400 text-lg font-mono"
                  : "text-green-400 text-lg font-mono"
            }
          />
          <Row
            label="Coolant temperature"
            value={typeof coolantTemp === "number" ? `${coolantTemp.toFixed(1)}°C` : "—"}
            valueClass="text-gray-300 font-mono"
          />
          <Row
            label="Speed"
            value={v.speed_kmh != null ? `${v.speed_kmh.toFixed(0)} km/h` : "—"}
            valueClass="text-gray-300 font-mono"
          />
          <Row
            label="Fuel"
            value={v.fuel_level_pct != null ? `${v.fuel_level_pct.toFixed(0)}%` : "—"}
            valueClass="text-gray-300 font-mono"
          />
          <Row
            label="Ignition"
            value={v.ignition ?? "—"}
            valueClass="text-gray-300 capitalize"
          />
          <Row
            label="Engine RPM"
            value={typeof v.rpm === "number" ? v.rpm.toFixed(0) : "—"}
            valueClass="text-gray-300 font-mono"
          />
          <Row
            label="Tire pressure"
            value={tirePressureText(v.tire_pressure_psi)}
            valueClass="text-gray-300 text-xs"
          />
          <Row
            label="Observed GPS"
            value={
              v.latitude != null && v.longitude != null
                ? `${v.latitude.toFixed(4)}, ${v.longitude.toFixed(4)}`
                : "—"
            }
            valueClass="text-gray-300 font-mono text-xs"
          />
          <Row
            label="Attention reason"
            value={v.cause || "No received rule crossed"}
            valueClass={severity === "warning" ? "text-yellow-300" : "text-gray-400"}
          />
          <Row
            label="Telemetry freshness"
            value={freshness}
            valueClass="text-gray-400"
          />
          <Row
            label="Source"
            value={v.source === "received_telematics" ? "received telematics" : "unknown"}
            valueClass="text-blue-300"
          />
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
            <span className="text-xs font-semibold text-gray-400">Engine temperature history</span>
            <div className="flex items-center gap-3 text-xs text-gray-600">
              <span className="flex items-center gap-1">
                <span className="inline-block w-4 h-0.5 bg-blue-400" /> Received
              </span>
            </div>
          </div>

          <TemperatureChart history={history} />

          <p className="text-xs text-gray-600 mt-1 text-center">
            {history.length} readings · {history.length > 1 ? ((history[history.length - 1].ts - history[0].ts) / 60_000).toFixed(1) : "0"} min observed
          </p>
          <p className="text-[10px] text-gray-600 text-center mt-1">
            Received engine temperature only. No cargo setpoint or allowed range is inferred.
          </p>
        </div>
      </div>
    </div>
  );
}
