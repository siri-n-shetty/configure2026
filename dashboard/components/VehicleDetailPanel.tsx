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

interface Props {
  vehicle: Vehicle;
  history: TempReading[];
  contexts?: Record<string, VehicleContext>;
  decision?: AttentionItem | null;
  now?: number;
  onClose: () => void;
}

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#4f9e78",
  warning: "#d4a72c",
  unknown: "#8b95a3",
};

const SEVERITY_LABEL: Record<string, string> = {
  normal: "Nominal",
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

function telemetryAge(lastUpdated: string | null, now: number = Date.now()): string {
  if (!lastUpdated) return "Unknown";
  const diff = Math.floor((now - new Date(lastUpdated).getTime()) / 1000);
  if (!Number.isFinite(diff) || diff < -5) return "Invalid / future measurement time";
  if (diff < 2)  return "Just updated";
  if (diff < 60) return `Updated ${diff}s ago`;
  return `Updated ${Math.floor(diff / 60)}m ago`;
}

function Row({
  label,
  value,
  valueClass,
  source,
}: {
  label: string;
  value: React.ReactNode;
  valueClass?: string;
  source?: "received" | "derived";
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b ui-hairline py-2 last:border-0">
      <span className="text-xs ui-muted">
        {label}
        {source && (
          <span className="ml-1.5 font-mono text-[9px] uppercase tracking-wide text-[#5f6a78]">
            {source}
          </span>
        )}
      </span>
      <span className={`text-right text-xs text-[#c7ced8] ${valueClass ?? ""}`}>{value}</span>
    </div>
  );
}

export default function VehicleDetailPanel({ vehicle: v, history, contexts = {}, decision, now: clock, onClose }: Props) {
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
  const statusColor  = SEVERITY_COLOR[severity] ?? "#8b95a3";
  const statusLabel  = SEVERITY_LABEL[severity] ?? severity;
  const freshness    = telemetryAge(v.last_updated, now);
  const engineTemp   = v.engine_temp_c ?? v.temperature_celsius;
  const coolantTemp  = contexts["vehicle-health"]?.metrics?.coolant_temp_c;
  const shipmentId   = receivedShipmentId(contexts);

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="ui-panel relative max-h-[90vh] w-full max-w-[600px] overflow-y-auto rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Header ──────────────────────────────────────────────────── */}
        <div className="flex items-start justify-between border-b ui-hairline p-5">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-base font-medium text-[#e6eaf0]">{v.vehicle_name}</span>
              {shipmentId && (
                <span className="ui-kicker">{shipmentId}</span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-2 text-[10px] ui-muted">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: statusColor }} />
              {statusLabel}
              <span>·</span>
              <span>Received telematics</span>
            </div>
          </div>

          <button
            onClick={onClose}
            className="text-xl leading-none text-[#5f6a78] transition-colors hover:text-[#e6eaf0]"
          >
            ×
          </button>
        </div>

        {decision && (
          <div className="border-b ui-hairline px-5 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="ui-kicker">Why this conclusion?</div>
              <div className="text-[10px] ui-muted">
                {decision.level} · {decision.reasons.length} observations
              </div>
            </div>
            <div className="mt-2 space-y-1.5">
              {decision.reasons.map((reason, index) => (
                <div key={`${reason.label}:${index}`} className="text-[11px] leading-relaxed">
                  <span className="font-mono ui-muted">{index + 1}.</span>{" "}
                  <span className="text-[#c7ced8]">{reason.label}</span>
                  {reason.detail && <span className="ui-muted"> — {reason.detail}</span>}
                  <div className="pl-5 text-[10px] ui-muted">
                    {reason.derived ? "derived" : "received"} · {reason.source}
                    {reason.timestamp ? ` · ${reason.timestamp.slice(0, 16)}` : ""}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Stats ───────────────────────────────────────────────────── */}
        <div className="px-5 pt-3 pb-1">
          <Row
            label={fresh ? "Engine temperature" : "Last observed engine temperature"}
            source="received"
            value={engineTemp != null ? `${engineTemp.toFixed(1)}°C` : "—"}
            valueClass="font-mono text-sm text-[#e6eaf0]"
          />
          <Row
            label="Coolant temperature"
            source="received"
            value={typeof coolantTemp === "number" ? `${coolantTemp.toFixed(1)}°C` : "—"}
            valueClass="font-mono"
          />
          <Row
            label="Speed"
            source="received"
            value={v.speed_kmh != null ? `${v.speed_kmh.toFixed(0)} km/h` : "—"}
            valueClass="font-mono"
          />
          <Row
            label="Fuel"
            source="received"
            value={v.fuel_level_pct != null ? `${v.fuel_level_pct.toFixed(0)}%` : "—"}
            valueClass="font-mono"
          />
          <Row
            label="Ignition"
            source="received"
            value={v.ignition ?? "—"}
            valueClass="capitalize"
          />
          <Row
            label="Engine RPM"
            source="received"
            value={typeof v.rpm === "number" ? v.rpm.toFixed(0) : "—"}
            valueClass="font-mono"
          />
          <Row
            label="Tire pressure"
            source="received"
            value={tirePressureText(v.tire_pressure_psi)}
            valueClass="text-[11px]"
          />
          <Row
            label="Observed GPS"
            source="received"
            value={
              v.latitude != null && v.longitude != null
                ? `${v.latitude.toFixed(4)}, ${v.longitude.toFixed(4)}`
                : "—"
            }
            valueClass="font-mono text-[11px]"
          />
          <Row
            label="Attention reason"
            source="derived"
            value={v.cause || "No received rule crossed"}
            valueClass="text-[#c7ced8]"
          />
          <Row
            label="Telemetry freshness"
            source="derived"
            value={freshness}
            valueClass=""
          />
          <Row
            label="Source"
            source="received"
            value={v.source === "received_telematics" ? "received telematics" : "unknown"}
            valueClass=""
          />
        </div>

        <div className="px-5 pb-2 text-[10px] ui-muted">
          received = field present in a datastream · derived = rule evaluated on received fields
        </div>

        {/* ── Context streams from the Condense Data Simulator ─────────── */}
        {CONTEXT_KIND_ORDER.filter((kind) => contexts[kind]).length > 0 && (
          <div className="px-5 pb-2">
            <div className="ui-kicker mb-2">Condense context streams</div>
            <details className="ui-raised mb-2 rounded-md px-2.5 py-2">
              <summary className="cursor-pointer text-[10px] text-[#c7ced8] hover:text-[#e6eaf0]">
                Why the source IDs differ
              </summary>
              <p className="mt-1.5 text-[10px] leading-relaxed ui-muted">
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
                const color = attention ? "#d4a72c" : "#4f9e78";
                const reasons = contextReasons(kind, item.metrics);
                const keys: Record<string, string[]> = {
                  "vehicle-health": ["engine_temp_c", "coolant_temp_c", "oil_pressure_psi", "battery_voltage", "dtc_count"],
                  "driver-behavior": ["speed_kmh", "longitudinal_acceleration_mps2", "lateral_acceleration_mps2", "seatbelt_fastened", "phone_detected", "eyes_closed"],
                  geofence: ["zone_id", "previous_zone_id", "transition", "speed_kmh"],
                  logistics: ["shipment_id", "delivery_priority", "package_count", "total_weight_kg"],
                };
                return (
                  <div key={kind} className="ui-raised rounded-md p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-[#e6eaf0]">
                        {CONTEXT_KIND_LABEL[kind] ?? kind}
                      </span>
                      <span className="flex items-center gap-1.5 text-[10px] ui-muted">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
                        {itemFresh ? "live" : "last observation"} · {attention ? "attention" : "nominal"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed ui-muted">{item.message}</p>
                    <div className="mt-2 border-t ui-hairline pt-2 text-[10px] leading-relaxed ui-muted">
                      <span className="text-[#c7ced8]">
                        {attention ? "Why attention: " : "Why nominal: "}
                      </span>
                      {attention && reasons.length
                        ? reasons.join(" · ")
                        : contextNominalNote(kind)}
                    </div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[10px] ui-muted hover:text-[#e6eaf0]">
                        All observed fields
                      </summary>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(keys[kind] ?? [])
                          .filter((key) => item.metrics?.[key] != null)
                          .map((key) => (
                            <span
                              key={key}
                              className="rounded border ui-hairline px-1.5 py-0.5 text-[10px] ui-muted"
                            >
                              {key.replace(/_/g, " ")}: {metricText(item.metrics[key])}
                            </span>
                          ))}
                      </div>
                    </details>
                    <div className="mt-1.5 text-[10px] text-[#5f6a78]">
                      {contextMappingLine(item.source_asset_id, v.vehicle_name, item)}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[10px] text-[#5f6a78]">
              Context comes from the provided Condense Data Simulator. Slot mapping is a demo
              join only, not a claim that these assets are the same physical vehicle.
            </p>
          </div>
        )}

        {/* ── Chart ───────────────────────────────────────────────────── */}
        <div className="px-4 pb-4">
          <div className="mb-2 mt-3 flex items-center justify-between">
            <span className="ui-kicker">Engine temperature history</span>
            <div className="text-[10px] ui-muted">
              <span className="mr-1 inline-block h-0.5 w-4 align-middle bg-[#7aa7c7]" /> Received
            </div>
          </div>

          <TemperatureChart history={history} />

          <p className="mt-1 text-center text-[11px] ui-muted">
            {history.length} readings · {history.length > 1 ? ((history[history.length - 1].ts - history[0].ts) / 60_000).toFixed(1) : "0"} min observed
          </p>
          <p className="mt-1 text-center text-[10px] text-[#5f6a78]">
            Received engine temperature only. No cargo setpoint or allowed range is inferred.
          </p>
        </div>
      </div>
    </div>
  );
}
