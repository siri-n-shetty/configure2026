"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Alert,
  AuditEvent,
  ComplianceDoc,
  Incident,
  TelemetrySample,
  Vehicle,
  VehicleContext,
} from "../app/page";
import { isFresh } from "../lib/status";
import { buildActiveAlerts } from "../lib/alerts";
import { incidentReports } from "../lib/reports";
import {
  CONTEXT_KIND_LABEL,
  CONTEXT_KIND_ORDER,
  contextReasons,
  contextSummary,
  isAttention,
  shipmentDetail,
  type ContextMap,
  type ContextsByVehicle,
} from "../lib/context";
import { cargoLabel } from "../lib/labels";

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#22c55e",
  warning: "#eab308",
  predicted_breach: "#f97316",
  active_breach: "#ef4444",
  cold_breach: "#3b82f6",
  recovering: "#2dd4bf",
  unknown: "#9ca3af",
};

const SEVERITY_BG: Record<string, string> = {
  normal: "bg-green-900/30 border-green-800",
  warning: "bg-yellow-900/30 border-yellow-800",
  predicted_breach: "bg-orange-900/30 border-orange-800",
  active_breach: "bg-red-900/30 border-red-800",
  cold_breach: "bg-blue-900/30 border-blue-800",
  recovering: "bg-teal-900/30 border-teal-800",
};

const SEV_LABEL: Record<string, string> = {
  warning: "Warning",
  predicted_breach: "Predicted",
  active_breach: "Hot excursion",
  cold_breach: "Cold excursion",
  recovering: "Recovering",
  normal: "Resolved",
  unknown: "Unknown",
};

const RISK_COLOR: Record<string, string> = {
  HIGH: "text-red-400",
  MEDIUM: "text-yellow-400",
  LOW: "text-green-400",
  UNASSESSED: "text-gray-400",
};

const COMPLIANCE_COLUMNS: Array<{
  label: string;
  value: (doc: ComplianceDoc, contexts: ContextsByVehicle) => unknown;
}> = [
  { label: "Evidence ID",        value: (d) => d.evidence_id },
  { label: "Report Status",      value: (d) => d.document_status ?? "final" },
  { label: "Incident Status",    value: (d) => d.incident_status ?? "resolved" },
  { label: "Incident ID",        value: (d) => d.incident_id ?? "" },
  { label: "Vehicle",            value: (d) => d.vehicle_name },
  { label: "Vehicle ID",         value: (d) => d.vehicle_id },
  { label: "Cargo Type",         value: (d) => d.cargo_type },
  {
    label: "Excursion Direction",
    value: (d) => {
      const t = d.incident_type ?? d.excursion_type ?? "";
      if (t.includes("cold")) return "cold";
      if (t.includes("mixed")) return "mixed";
      if (t.includes("hot") || t.includes("temperature")) return "hot";
      return t || "";
    },
  },
  { label: "Excursion Start",    value: (d) => d.breach_start },
  { label: "Excursion End",      value: (d) => d.breach_end },
  {
    label: "Duration (min)",
    value: (d) => {
      if (!d.breach_start || !d.breach_end) return "";
      const ms = new Date(d.breach_end).getTime() - new Date(d.breach_start).getTime();
      return ms > 0 ? (ms / 60_000).toFixed(1) : "";
    },
  },
  { label: "Setpoint °C",        value: (d) => d.setpoint_celsius },
  { label: "Allowed Min °C",     value: (d) => d.min_allowed_celsius ?? (d.setpoint_celsius - 5) },
  { label: "Allowed Max °C",     value: (d) => d.max_allowed_celsius ?? (d.setpoint_celsius + 2) },
  { label: "Peak Temperature °C", value: (d) => d.peak_temperature },
  {
    label: "Max Deviation °C",
    value: (d) => {
      const temperatures = [d.min_temperature, d.max_temperature, d.peak_temperature]
        .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      return temperatures.length ? Math.max(...temperatures.map((value) => Math.abs(value - d.setpoint_celsius))).toFixed(1) : "";
    },
  },
  { label: "Observed Min °C",    value: (d) => d.min_temperature ?? d.observed_min_temperature ?? "" },
  { label: "Observed Max °C",    value: (d) => d.max_temperature ?? d.observed_max_temperature ?? "" },
  { label: "Suspected Cause",    value: (d) => d.cause.replace(/_/g, " ") },
  { label: "Regulatory Risk",    value: (d) => d.regulatory_risk },
  { label: "Evidence Recorded At", value: (d) => d.timestamp },
  {
    label: "Shipment criticality",
    value: (d, contexts) => shipmentDetail(contexts[d.vehicle_id]?.logistics) ?? "",
  },
  {
    label: "Health attention",
    value: (d, contexts) => {
      const item = contexts[d.vehicle_id]?.["vehicle-health"];
      if (!item) return "";
      return isAttention(item)
        ? contextReasons(item.context_kind, item.metrics).join("; ") || "attention"
        : "none observed";
    },
  },
  {
    label: "Driver attention",
    value: (d, contexts) => {
      const item = contexts[d.vehicle_id]?.["driver-behavior"];
      if (!item) return "";
      return isAttention(item)
        ? contextReasons(item.context_kind, item.metrics).join("; ") || "attention"
        : "none observed";
    },
  },
  {
    label: "Observed zone",
    value: (d, contexts) => {
      const item = contexts[d.vehicle_id]?.geofence;
      return item ? contextSummary(item) : "";
    },
  },
];

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char] as string));
}

function csvCell(value: unknown): string {
  if (value == null) return "";
  let text = String(value);
  // Prevent spreadsheet apps from treating API text as a formula.
  if (
    typeof value === "string" &&
    /^[=+@-]/.test(text) &&
    !Number.isFinite(Number(text))
  ) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function complianceCsv(docs: ComplianceDoc[], contexts: ContextsByVehicle): string {
  const header = COMPLIANCE_COLUMNS.map((col) => csvCell(col.label)).join(",");
  const rows = docs.map((doc) =>
    COMPLIANCE_COLUMNS.map((col) => csvCell(col.value(doc, contexts))).join(",")
  );
  return [header, ...rows].join("\r\n");
}

function downloadComplianceCsv(
  docs: ComplianceDoc[],
  vehicleName?: string,
  contexts: ContextsByVehicle = {},
): void {
  const blob = new Blob([`\uFEFF${complianceCsv(docs, contexts)}`], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const slug = vehicleName
    ? `-${vehicleName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
    : "";
  link.download = `coldchain${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

type TabKey = "fleet" | "alerts" | "incidents" | "history" | "docs";
type HistoryKind = "telemetry" | "alert" | "incident" | "context" | "document";

const ALL_HISTORY = "__all__";

interface HistoryItem {
  id: string;
  kind: HistoryKind;
  timestamp: string | null;
  badge: string;
  title: string;
  detail: string;
  severity?: string;
  temperature?: number | null;
  setpoint?: number;
  vehicleName?: string;
}

function timestampValue(ts: string | null | undefined): number {
  if (!ts) return 0;
  const value = new Date(ts).getTime();
  return Number.isFinite(value) ? value : 0;
}

function relativeTime(ts: string | null | undefined): string {
  if (!ts) return "—";
  const diff = Date.now() - new Date(ts).getTime();
  if (!Number.isFinite(diff)) return "—";
  const s = Math.max(0, Math.floor(diff / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

function formatTime(ts: string | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
}

function FleetRow({
  vehicle,
  selected,
  onSelect,
  onHistory,
}: {
  vehicle: Vehicle;
  selected: boolean;
  onSelect?: (vehicleId: string) => void;
  onHistory?: (vehicleId: string) => void;
}) {
  const color = SEVERITY_COLOR[vehicle.severity] ?? "#9ca3af";

  return (
    <div
      className={`w-full rounded-lg border p-2.5 ${
        selected
          ? "border-cyan-500 bg-cyan-500/10"
          : "border-gray-700 bg-gray-800/40"
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect?.(vehicle.vehicle_id)}
        className="flex w-full items-center justify-between gap-2 text-left"
        title="Select vehicle and centre map"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: color }}
          />
          <span className="truncate text-sm font-semibold text-white">
            {vehicle.vehicle_name}
          </span>
        </span>
        <span className="shrink-0 font-mono text-xs" style={{ color }}>
          {vehicle.temperature_celsius?.toFixed(1) ?? "—"}°C
        </span>
      </button>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-gray-700/60 pt-2 text-[10px]">
        <span className="truncate text-gray-500">
          {vehicle.vehicle_id} · {cargoLabel(vehicle.cargo_type)}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="capitalize" style={{ color }}>
            {vehicle.severity.replace(/_/g, " ")}
          </span>
          <button
            type="button"
            onClick={() => onHistory?.(vehicle.vehicle_id)}
            className="rounded border border-gray-700 px-1.5 py-0.5 text-gray-400 hover:border-cyan-600 hover:text-cyan-300"
            title={`Open history for ${vehicle.vehicle_name}`}
          >
            History →
          </button>
        </span>
      </div>
    </div>
  );
}

function AlertCard({
  alert,
  onSelect,
}: {
  alert: Alert;
  onSelect?: (vehicleId: string) => void;
}) {
  const color = SEVERITY_COLOR[alert.severity] ?? "#9ca3af";
  const bg = SEVERITY_BG[alert.severity] ?? "bg-gray-800 border-gray-700";
  const label = alert.severity.replace(/_/g, " ").toUpperCase();

  return (
    <button
      type="button"
      onClick={() => onSelect?.(alert.vehicle_id)}
      className={`w-full p-3 rounded-lg border ${bg} space-y-1.5 text-left transition-colors hover:brightness-125`}
      title="Select vehicle and centre map"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold" style={{ color }}>
          {label}
        </span>
        <span className="text-xs text-gray-400 text-right">
          Started {relativeTime(alert.timestamp)}<br />
          Updated {relativeTime(alert.updated_at ?? alert.timestamp)}
        </span>
      </div>

      <div className="text-sm font-semibold">{alert.vehicle_name}</div>
      <div className="text-xs text-gray-400">{cargoLabel(alert.cargo_type)}</div>

      {alert.context_kind && (
        <div className="text-[10px] text-cyan-300">
          {CONTEXT_KIND_LABEL[alert.context_kind] ?? alert.context_kind.replace(/_/g, " ")} ·{" "}
          {alert.source_asset_id ?? "Condense simulator"}
        </div>
      )}

      <p className="text-xs text-gray-300 leading-relaxed">{alert.message}</p>

      {alert.predicted_breach_minutes != null && (
        <div className="text-xs font-semibold text-orange-400">
          ⏱ Breach predicted in {alert.predicted_breach_minutes} min
        </div>
      )}
    </button>
  );
}

function IncidentCard({
  incident,
  now,
  contexts,
  onSelect,
}: {
  incident: Incident;
  now: number;
  contexts?: ContextMap;
  onSelect?: (vehicleId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const resolved = incident.status === "resolved";
  const interrupted = incident.status === "interrupted";
  const freshEvidence = isFresh(incident.last_event_time, now);
  const color = resolved || interrupted
    ? "#6b7280"
    : SEVERITY_COLOR[incident.severity] ?? "#9ca3af";
  const elapsed = timestampValue(incident.end_time ?? incident.last_event_time) || now;
  const start = timestampValue(incident.breach_start ?? incident.start_time);
  const events = incident.events ?? [];

  const excursionType = incident.excursion_type;
  const excursionLabel = excursionType === "hot" ? "Hot excursion"
    : excursionType === "cold" ? "Cold excursion"
    : excursionType === "mixed" ? "Mixed excursion"
    : null;
  const excursionColor = excursionType === "cold" ? SEVERITY_COLOR.cold_breach : SEVERITY_COLOR.active_breach;
  const peakTemp = excursionType === "cold"
    ? incident.min_temperature
    : incident.max_temperature;
  const durationMs = start
    ? ((incident.status === "open" && freshEvidence ? now : timestampValue(incident.end_time ?? incident.last_event_time)) - start)
    : null;

  return (
    <div
      className="rounded-lg border p-3 space-y-2.5 bg-gray-800/40"
      style={{ borderColor: color }}
    >
      {/* Header */}
      <button
        type="button"
        onClick={() => onSelect?.(incident.vehicle_id)}
        className="flex w-full justify-between items-start gap-2 text-left"
        title="Select vehicle and centre map"
      >
        <div>
          <div className="text-xs text-gray-500 font-mono" title={incident.incident_id}>
            {incident.incident_id.slice(0, 14)}…
          </div>
          <div className="text-sm font-bold">{incident.vehicle_name}</div>
          <div className="text-xs text-gray-400 mt-0.5">
            {cargoLabel(incident.cargo_type)}
          </div>
        </div>
        <span
          className={`text-xs font-bold px-2 py-0.5 rounded ${
            resolved
              ? "bg-green-900/40 text-green-400"
              : "bg-orange-900/40 text-orange-300"
          }`}
        >
          {resolved ? "RESOLVED" : interrupted ? "INTERRUPTED" : freshEvidence ? "OPEN" : "OPEN · STALE"}
        </span>
      </button>

      {/* Key metrics */}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="bg-gray-900/50 rounded p-1.5">
            <div className="text-[10px] text-gray-500 uppercase tracking-wide">Observed range</div>
          <div className="text-sm font-bold" style={{ color: peakTemp != null ? (peakTemp > (incident.setpoint_celsius ?? -20) + 2 ? SEVERITY_COLOR.active_breach : SEVERITY_COLOR.cold_breach) : "#9ca3af" }}>
              {incident.min_temperature != null && incident.max_temperature != null
                ? `${incident.min_temperature.toFixed(1)} to ${incident.max_temperature.toFixed(1)}°C`
                : peakTemp != null ? `${peakTemp.toFixed(1)}°C` : "—"}
          </div>
          <div className="text-[10px] text-gray-500">set {incident.setpoint_celsius ?? -20}°C</div>
        </div>
        <div className="bg-gray-900/50 rounded p-1.5">
            <div className="text-[10px] text-gray-500 uppercase tracking-wide">{freshEvidence && !resolved && !interrupted ? "Elapsed" : "Observed span"}</div>
          <div className="text-sm font-bold text-white">
              {durationMs != null && durationMs >= 0 ? duration(durationMs) : "—"}
          </div>
          <div className="text-[10px] text-gray-500">
              {resolved ? "recorded" : interrupted ? "recovery unverified" : freshEvidence ? "ongoing session" : "at last observation"}
          </div>
        </div>
        <div className="bg-gray-900/50 rounded p-1.5">
          <div className="text-[10px] text-gray-500 uppercase tracking-wide">Type</div>
          <div
            className="text-xs font-bold"
            style={{ color: excursionLabel ? excursionColor : "#9ca3af" }}
          >
            {excursionLabel ?? (incident.severity !== "normal" ? SEV_LABEL[incident.severity] ?? "—" : "—")}
          </div>
          <div className="text-[10px] text-gray-500">{events.length} transitions</div>
        </div>
      </div>

      {incident.status_reason && <p className="text-xs text-gray-400">{incident.status_reason}</p>}

      {/* Cause */}
      <div className="text-xs text-gray-300">
        Cause:{" "}
        <span className="text-white">{incident.cause?.replace(/_/g, " ") ?? "unknown"}</span>
        {!resolved && (
          <span className="ml-2 text-gray-500">
            · {duration(now - timestampValue(incident.last_event_time))} ago
          </span>
        )}
      </div>

      {/* Condense context — latest snapshot, kept separate from incident cause */}
      {contexts && CONTEXT_KIND_ORDER.some((kind) => contexts[kind]) && (
        <div className="space-y-1.5 rounded-md border border-cyan-900/60 bg-cyan-950/20 p-2">
          <div className="text-[10px] font-bold tracking-wide text-cyan-300">
            VEHICLE CONTEXT · LATEST OBSERVATION
          </div>
          {CONTEXT_KIND_ORDER.filter((kind) => contexts[kind]).map((kind) => {
            const item = contexts[kind];
            const attention = isAttention(item);
            return (
              <div
                key={kind}
                className="flex items-start gap-2 text-[11px] leading-snug"
                title={`Source ${item.source_asset_id} · ${item.timestamp}`}
              >
                <span
                  className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: attention ? "#eab308" : "#22c55e" }}
                />
                <div className="min-w-0">
                  <span className="font-semibold text-white">
                    {CONTEXT_KIND_LABEL[kind]}:{" "}
                  </span>
                  <span className={attention ? "text-yellow-200" : "text-gray-400"}>
                    {contextSummary(item)}
                  </span>
                </div>
              </div>
            );
          })}
          <div className="text-[10px] leading-relaxed text-gray-500">
            Latest observation per vehicle; not time-matched to this incident.
            Context assets are index-mapped by trailing number for the demo.
          </div>
        </div>
      )}

      {/* Expandable event timeline */}
      {events.length > 0 && (
        <>
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-xs text-blue-300 hover:text-blue-200"
          >
            {expanded ? "Hide event timeline" : `Show event timeline (${events.length})`}
          </button>
          {expanded && (
            <div className="border-t border-gray-700 pt-2">
              <table className="w-full text-xs border-separate" style={{ borderSpacing: "0 2px" }}>
                <tbody>
                  {events.map((event) => (
                    <tr key={event.alert_id} className="align-top">
                      <td className="text-gray-500 font-mono whitespace-nowrap pr-2 pt-0.5 w-20">
                        {new Date(event.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                      </td>
                      <td className="pr-2 pt-0.5 w-28 shrink-0">
                        <span
                          className="px-1.5 py-0.5 rounded whitespace-nowrap"
                          style={{
                            color: SEVERITY_COLOR[event.severity] ?? "#9ca3af",
                            background: `${SEVERITY_COLOR[event.severity] ?? "#9ca3af"}22`,
                          }}
                        >
                          {SEV_LABEL[event.severity] ?? event.severity}
                        </span>
                      </td>
                      <td className="text-gray-400 leading-snug">{event.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ComplianceCard({ doc }: { doc: ComplianceDoc }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="p-3 rounded-lg border bg-purple-900/20 border-purple-800 space-y-1.5">
      <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-purple-300">INCIDENT REPORT</span>
          <span className={`text-xs font-bold ${doc.document_status === "draft" ? "text-yellow-300" : "text-green-300"}`}>
            {doc.document_status === "draft" ? "DRAFT" : "FINAL"}
          </span>
        <span
          className={`text-xs font-bold ${RISK_COLOR[doc.regulatory_risk] ?? "text-gray-400"}`}
        >
          {doc.regulatory_risk} RISK
        </span>
      </div>

      <div className="text-sm font-semibold">{doc.vehicle_name}</div>
      <div className="text-xs text-gray-400">
        {doc.incident_type?.replace(/_/g, " ") ?? cargoLabel(doc.cargo_type)}
      </div>
      <div className="text-xs text-gray-300">
        Suspected cause:{" "}
        <span className="text-white">{doc.cause?.replace(/_/g, " ")}</span>
      </div>
      {doc.document_status === "draft" && <div className="text-xs text-yellow-200">
        {doc.incident_status === "interrupted" ? "Processing session interrupted; recovery not verified." : "Incident is ongoing. No confirmed recovery yet."}
      </div>}
      {doc.simulated && (
        <div className="text-xs text-blue-300">Synthetic demo · not certified compliance</div>
      )}

      <button
        onClick={() => setExpanded((e) => !e)}
        className="text-xs text-purple-400 hover:text-purple-300 transition-colors"
      >
        {expanded ? "▼ Hide details" : "▶ Show evidence"}
      </button>

      {expanded && (
        <div className="text-xs text-gray-400 space-y-0.5 font-mono bg-gray-950/50 p-2 rounded">
          <div>ID: {doc.evidence_id}</div>
          <div>Start: {new Date(doc.breach_start).toLocaleString()}</div>
          <div>End: {doc.breach_end ? new Date(doc.breach_end).toLocaleString() : "Not confirmed"}</div>
          <div>
            Peak: {doc.peak_temperature?.toFixed(1) ?? "—"}°C (setpoint{" "}
            {doc.setpoint_celsius}°C)
          </div>
          {doc.min_temperature != null && (
            <div>Min: {doc.min_temperature.toFixed(1)}°C</div>
          )}
          {doc.max_temperature != null && (
            <div>Max: {doc.max_temperature.toFixed(1)}°C</div>
          )}
        </div>
      )}
    </div>
  );
}

function HistoryCard({ item }: { item: HistoryItem }) {
  const color = SEVERITY_COLOR[item.severity ?? ""] ?? "#9ca3af";
  const kindColor =
    item.kind === "alert" || item.kind === "incident"
      ? "text-orange-400"
      : item.kind === "context"
        ? "text-blue-300"
        : item.kind === "document"
          ? "text-purple-300"
          : "text-cyan-400";

  return (
    <div className="rounded-lg border border-gray-700 bg-gray-800/40 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] font-bold tracking-wide ${kindColor}`}>
          {item.badge}
        </span>
        <span className="shrink-0 text-[10px] text-gray-500" title={item.timestamp ?? ""}>
          {formatTime(item.timestamp)} · {relativeTime(item.timestamp)}
        </span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold capitalize text-white">
          {item.vehicleName && (
            <span className="text-cyan-300">{item.vehicleName} · </span>
          )}
          {item.title}
        </span>
        {item.temperature != null && (
          <span className="shrink-0 font-mono text-xs" style={{ color }}>
            {item.temperature.toFixed(1)}°C
            {item.setpoint != null && ` / ${item.setpoint}°C`}
          </span>
        )}
      </div>
      <div className="mt-0.5 text-[11px] leading-relaxed text-gray-400">
        {item.detail}
      </div>
    </div>
  );
}

function auditToHistoryItem(record: AuditEvent): HistoryItem | null {
  const data = record.data;
  const text = (key: string): string =>
    typeof data[key] === "string" ? (data[key] as string) : "";
  const base = {
    id: `audit-${record.audit_id}`,
    timestamp: record.timestamp,
    vehicleName: text("vehicle_name") || undefined,
  };

  if (record.kind === "telemetry") {
    const sample = data as unknown as TelemetrySample;
    return {
      ...base,
      kind: "telemetry",
      badge: "SENSOR READING",
      title: sample.severity?.replace(/_/g, " ") ?? "sample",
      detail:
        [
          sample.cause?.replace(/_/g, " "),
          sample.speed_kmh != null ? `${Math.round(sample.speed_kmh)} km/h` : null,
          sample.deviation != null
            ? `${sample.deviation >= 0 ? "+" : ""}${sample.deviation.toFixed(1)}°C deviation`
            : null,
        ]
          .filter(Boolean)
          .join(" · ") || "Telemetry persisted to the audit trail",
      severity: sample.severity,
      temperature: sample.temperature_celsius,
      setpoint: sample.setpoint_celsius,
    };
  }

  if (record.kind === "alert") {
    const alert = data as unknown as Alert;
    return {
      ...base,
      kind: "alert",
      badge: "ALERT",
      title: alert.severity?.replace(/_/g, " ") ?? "temperature event",
      detail: alert.message || `${alert.cause?.replace(/_/g, " ") ?? "cause unknown"}`,
      severity: alert.severity,
    };
  }

  if (record.kind === "incident") {
    const incident = data as unknown as Incident;
    return {
      ...base,
      kind: "incident",
      badge: "INCIDENT",
      title: `${incident.severity?.replace(/_/g, " ") ?? "incident"} · ${incident.status ?? "unknown"}`,
      detail: `${incident.cause?.replace(/_/g, " ") ?? "cause unknown"} · ${incident.breach_start ?? incident.start_time ?? "—"} → ${incident.end_time ?? "ongoing"}`,
      severity: incident.severity,
    };
  }

  if (record.kind === "context") {
    const nested = data.context as VehicleContext | undefined;
    const context = (nested ?? data) as unknown as VehicleContext;
    if (!context.context_kind) return null;
    return {
      ...base,
      kind: "context",
      badge: "CONTEXT",
      title: CONTEXT_KIND_LABEL[context.context_kind] ?? context.context_kind,
      detail: `${contextSummary(context)} · source ${context.source_asset_id}`,
      severity: isAttention(context) ? "warning" : "normal",
    };
  }

  if (record.kind === "compliance") {
    const doc = data as unknown as ComplianceDoc;
    return {
      ...base,
      kind: "document",
      badge: "COMPLIANCE",
      title: `${doc.regulatory_risk ?? "UNASSESSED"} risk record`,
      detail: `${doc.cause?.replace(/_/g, " ") ?? "cause unknown"} · peak ${doc.peak_temperature?.toFixed(1) ?? "—"}°C · ${doc.evidence_id ?? "record"}`,
      severity: doc.regulatory_risk === "HIGH" ? "active_breach" : "warning",
    };
  }

  return null;
}

function printVehicleReport(
  vehicleName: string,
  vehicleId: string,
  vehicleIncidents: Incident[],
  vehicleCompliance: ComplianceDoc[],
  contexts: ContextsByVehicle = {},
): void {
  const dateStr = new Date().toLocaleString("en-GB", {
    dateStyle: "long",
    timeStyle: "short",
  });
  const openCount = vehicleIncidents.filter((i) => i.status === "open").length;
  const resolvedCount = vehicleIncidents.filter((i) => i.status === "resolved").length;
  const selectedContext = vehicleId === "all" ? undefined : contexts[vehicleId];
  const shipment = shipmentDetail(selectedContext?.logistics);

  const incidentHtml = vehicleIncidents
    .sort((a, b) => timestampValue(b.last_event_time) - timestampValue(a.last_event_time))
    .map((inc) => {
      const isResolved = inc.status === "resolved";
      const startMs = timestampValue(inc.breach_start ?? inc.start_time);
      const endMs = timestampValue(inc.end_time ?? inc.last_event_time);
      const durationMin = startMs && endMs > startMs ? ((endMs - startMs) / 60_000).toFixed(1) : null;
      const setpt = inc.setpoint_celsius ?? -20;
      const peakTemp = inc.excursion_type === "cold" ? inc.min_temperature : inc.max_temperature;
      const deviation = peakTemp != null ? Math.abs(peakTemp - setpt).toFixed(1) : null;
      const ev = vehicleCompliance.filter((c) => c.incident_id === inc.incident_id);

      const evHtml = ev.map((e) => {
        const evDurMin =
          e.breach_start && e.breach_end
            ? ((new Date(e.breach_end).getTime() - new Date(e.breach_start).getTime()) / 60_000).toFixed(1)
            : null;
        return `<div class="ev">
          <div class="ev-title">Incident Report &mdash; ${escapeHtml(e.evidence_id)} (${e.document_status === "draft" ? "DRAFT — recovery not confirmed" : "FINAL"})</div>
          <table><tbody>
            <tr><td>Observation period</td><td>${escapeHtml(e.breach_start ?? "—")} &rarr; ${escapeHtml(e.breach_end ?? "Recovery not confirmed")}</td></tr>
            ${evDurMin ? `<tr><td>Duration</td><td>${evDurMin} min</td></tr>` : ""}
            <tr><td>Peak temperature</td><td>${e.peak_temperature?.toFixed(1) ?? "—"}°C</td></tr>
            <tr><td>Allowed range</td><td>${e.min_allowed_celsius ?? setpt - 5}°C to ${e.max_allowed_celsius ?? setpt + 2}°C</td></tr>
            <tr><td>Regulatory risk</td><td><strong>${escapeHtml(e.regulatory_risk)}</strong></td></tr>
            <tr><td>Suspected cause</td><td>${escapeHtml((e.cause ?? "").replace(/_/g, " "))}</td></tr>
          </tbody></table>
        </div>`;
      }).join("");

      const incContext = contexts[inc.vehicle_id];
      const contextRows = incContext
        ? CONTEXT_KIND_ORDER.filter((kind) => incContext[kind])
            .map((kind) => {
              const item = incContext[kind];
              return `<tr><td>${escapeHtml(CONTEXT_KIND_LABEL[kind] ?? kind)} (latest)</td><td>${escapeHtml(contextSummary(item))}<br><span style="color:#666">${escapeHtml(item.timestamp)} &middot; source ${escapeHtml(item.source_asset_id)}</span></td></tr>`;
            })
            .join("")
        : "";
      const contextNote = contextRows
        ? `<tr><td>Context note</td><td>Latest observation per vehicle; not time-matched to this incident. Assets are index-mapped by trailing number for the demo.</td></tr>`
        : "";

      return `<div class="incident ${isResolved ? "resolved" : "open"}">
        <div class="inc-header">
          <span class="inc-id">${escapeHtml(inc.incident_id)}</span>
          <span class="badge ${isResolved ? "badge-resolved" : "badge-open"}">${isResolved ? "RESOLVED" : inc.status === "interrupted" ? "INTERRUPTED — recovery unverified" : "OPEN"}</span>
        </div>
        <table><tbody>
          <tr><td>Type</td><td>${inc.excursion_type ? inc.excursion_type.charAt(0).toUpperCase() + inc.excursion_type.slice(1) + " excursion" : "Pre-breach warning"}</td></tr>
          <tr><td>Cargo</td><td>${escapeHtml(cargoLabel(inc.cargo_type))}</td></tr>
          <tr><td>Started</td><td>${escapeHtml(inc.breach_start ?? inc.start_time ?? "—")}</td></tr>
          ${isResolved ? `<tr><td>Ended</td><td>${escapeHtml(inc.end_time ?? "—")}</td></tr>` : ""}
          <tr><td>Duration</td><td>${durationMin ? durationMin + " min" : isResolved ? "—" : "ongoing"}</td></tr>
          <tr><td>Peak temperature</td><td>${peakTemp != null ? peakTemp.toFixed(1) + "°C" : "—"}${deviation ? ` (${deviation}°C from ${setpt}°C setpoint)` : ""}</td></tr>
          <tr><td>Range observed</td><td>Min ${inc.min_temperature?.toFixed(1) ?? "—"}°C &middot; Max ${inc.max_temperature?.toFixed(1) ?? "—"}°C</td></tr>
          <tr><td>Suspected cause</td><td>${escapeHtml((inc.cause ?? "").replace(/_/g, " "))}</td></tr>
          ${contextRows}${contextNote}
          <tr><td>State transitions</td><td>${inc.events?.length ?? 0}</td></tr>
        </tbody></table>
        ${evHtml ? `<div class="ev-block">${evHtml}</div>` : ""}
      </div>`;
    })
    .join("");

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<title>Cold Chain Report &mdash; ${escapeHtml(vehicleName)}</title>
<style>
  body{font-family:Arial,sans-serif;font-size:11pt;color:#000;margin:2cm;}
  h1{font-size:16pt;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:4px;}
  .meta{color:#555;font-size:10pt;margin-bottom:18px;}
  .summary{background:#f5f5f5;border:1px solid #ccc;padding:10px 14px;margin-bottom:22px;}
  .summary h2{font-size:12pt;margin:0 0 8px;}
  .summary table td{padding:2px 12px 2px 0;font-size:10pt;}
  .summary table td:first-child{font-weight:bold;width:160px;}
  h2{font-size:13pt;margin:0 0 12px;}
  .incident{border:1px solid #ccc;padding:12px 14px;margin-bottom:14px;page-break-inside:avoid;}
  .incident.open{border-left:4px solid #cc0000;}
  .incident.resolved{border-left:4px solid #007700;}
  .inc-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;}
  .inc-id{font-family:monospace;font-size:9pt;color:#666;}
  .badge{font-weight:bold;font-size:9pt;padding:2px 8px;border:1px solid;}
  .badge-open{color:#cc0000;border-color:#cc0000;}
  .badge-resolved{color:#007700;border-color:#007700;}
  table{width:100%;border-collapse:collapse;}
  td{padding:3px 6px;border-bottom:1px solid #eee;font-size:10pt;}
  td:first-child{font-weight:bold;width:160px;color:#444;}
  .ev-block{margin-top:10px;}
  .ev{background:#f9f9f9;border:1px solid #ddd;padding:8px 12px;margin-top:6px;}
  .ev-title{font-weight:bold;font-size:9pt;letter-spacing:.5px;margin-bottom:6px;color:#444;}
  @media print{body{margin:1cm;}.incident{page-break-inside:avoid;}}
</style></head><body>
<h1>Cold Chain Incident Report</h1>
<div class="meta"><strong>${escapeHtml(vehicleName)}</strong> (ID: ${escapeHtml(vehicleId)})<br>Generated: ${dateStr}<br>Draft reports do not confirm recovery. This report is not certified regulatory compliance.</div>
<div class="summary"><h2>Summary</h2><table><tbody>
  <tr><td>Total incidents</td><td>${vehicleIncidents.length}</td></tr>
  <tr><td>Open</td><td>${openCount}</td></tr>
  <tr><td>Resolved</td><td>${resolvedCount}</td></tr>
  <tr><td>Evidence records</td><td>${vehicleCompliance.length}</td></tr>
  ${shipment ? `<tr><td>Shipment criticality</td><td>${escapeHtml(shipment)}</td></tr>` : ""}
</tbody></table></div>
<h2>Incidents (${vehicleIncidents.length})</h2>
${vehicleIncidents.length === 0 ? "<p>No incidents recorded for this vehicle.</p>" : incidentHtml}
</body></html>`;

  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 500);
}

interface AlertFeedProps {
  vehicles: Vehicle[];
  incidents: Incident[];
  alerts: Alert[];
  compliance: ComplianceDoc[];
  contexts?: ContextsByVehicle;
  audit?: AuditEvent[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  canShowAllNormal?: boolean;
}

export default function AlertFeed({
  vehicles,
  incidents,
  alerts,
  compliance,
  contexts = {},
  audit = [],
  selectedVehicleId,
  onSelect,
  canShowAllNormal = false,
}: AlertFeedProps) {
  const [tab, setTab] = useState<TabKey>("fleet");
  const [incidentFilter, setIncidentFilter] = useState<"open" | "resolved" | "interrupted">("open");
  const [historyVehicleId, setHistoryVehicleId] = useState("");
  const [docsVehicleFilter, setDocsVehicleFilter] = useState("");
  const [now, setNow] = useState(Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSelectedRef = useRef(selectedVehicleId);
  const prevScrollRef = useRef({
    tab: "",
    key: "",
    scrollHeight: 0,
    scrollTop: 0,
  });

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // When a vehicle is chosen from the map or an alert, open its history too.
  // Changing the history picker manually does not move the map.
  useEffect(() => {
    if (selectedVehicleId && selectedVehicleId !== lastSelectedRef.current) {
      setHistoryVehicleId(selectedVehicleId);
    }
    lastSelectedRef.current = selectedVehicleId;
  }, [selectedVehicleId]);

  useEffect(() => {
    if (
      historyVehicleId !== ALL_HISTORY &&
      vehicles.length > 0 &&
      !vehicles.some((v) => v.vehicle_id === historyVehicleId)
    ) {
      setHistoryVehicleId(vehicles[0].vehicle_id);
    }
  }, [vehicles, historyVehicleId]);

  // Alerts is a live operations feed, not the durable record. An alert is
  // shown only while its vehicle is fresh and still reports the same active
  // severity; resolved and superseded events stay in History / Incidents / Docs.
  const liveAlerts = buildActiveAlerts(vehicles, incidents, alerts, now);
  const reports = incidentReports(incidents, compliance);
  const openIncidents = incidents.filter((i) => i.status === "open");
  const allNormal = canShowAllNormal && vehicles.length > 0 && vehicles.every(
    (v) => v.severity === "normal"
  );

  const historyItems = useMemo<HistoryItem[]>(() => {
    if (!historyVehicleId) return [];
    const labelFor = (id: string) =>
      vehicles.find((v) => v.vehicle_id === id)?.vehicle_name ?? id;

    return audit
      .filter(
        (record) =>
          historyVehicleId === ALL_HISTORY || record.vehicle_id === historyVehicleId
      )
      .map((record) => {
        const item = auditToHistoryItem(record);
        if (!item) return null;
        if (historyVehicleId === ALL_HISTORY && !item.vehicleName) {
          item.vehicleName = labelFor(record.vehicle_id);
        }
        return item;
      })
      .filter((item): item is HistoryItem => item != null)
      .sort((a, b) => timestampValue(b.timestamp) - timestampValue(a.timestamp))
      .slice(0, 200);
  }, [audit, historyVehicleId, vehicles]);

  const historyTotal =
    historyVehicleId === ALL_HISTORY
      ? audit.length
      : audit.filter((record) => record.vehicle_id === historyVehicleId).length;

  // New alerts are prepended. Keep the visible rows in place instead of
  // pushing the list (and the rest of the page) down.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const key =
      tab === "alerts"
        ? `${alerts[0]?.alert_id ?? ""}:${alerts.length}`
        : tab === "history"
          ? `${historyVehicleId}:${historyItems[0]?.id ?? ""}:${historyItems.length}`
          : "";

    const prev = prevScrollRef.current;
    if (prev.tab === tab && prev.key !== key && key) {
      const delta = el.scrollHeight - prev.scrollHeight;
      if (delta > 0 && delta < 4000) {
        el.scrollTop = prev.scrollTop + delta;
      }
    }

    prevScrollRef.current = {
      tab,
      key,
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
    };
  });

  const tabs: Array<{
    key: TabKey;
    label: string;
    count?: number;
    color?: string;
  }> = [
    { key: "fleet", label: "Fleet", count: vehicles.length },
    { key: "alerts", label: "Alerts", count: liveAlerts.length, color: "bg-red-600" },
    {
      key: "incidents",
      label: "Incidents",
      count: openIncidents.length,
      color: "bg-orange-700",
    },
    { key: "history", label: "History" },
    { key: "docs", label: "Docs", count: reports.length, color: "bg-purple-700" },
  ];

  const visibleIncidents = incidents
    .filter((i) => i.status === incidentFilter)
    .sort((a, b) => timestampValue(b.last_event_time) - timestampValue(a.last_event_time));

  // Docs tab — per-vehicle filter
  const docsVehicles = useMemo(() => {
    const ids = new Set([
      ...incidents.map((i) => i.vehicle_id),
      ...reports.map((c) => c.vehicle_id),
    ]);
    return vehicles.filter((v) => ids.has(v.vehicle_id));
  }, [vehicles, incidents, compliance]);

  const docsSelectedVehicle = docsVehicles.find((v) => v.vehicle_id === docsVehicleFilter);
  const filteredCompliance = docsVehicleFilter
    ? reports.filter((c) => c.vehicle_id === docsVehicleFilter)
    : reports;
  const filteredIncidents = docsVehicleFilter
    ? incidents.filter((i) => i.vehicle_id === docsVehicleFilter)
    : incidents;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 border-b border-gray-800">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={`relative flex min-w-0 flex-1 flex-col items-center justify-center py-2 text-[10px] font-semibold transition-colors ${
              tab === item.key ? "text-white" : "text-gray-500 hover:text-gray-300"
            }`}
            title={item.key === "docs" ? "Incident evidence" : item.label}
          >
            <span className="w-full truncate text-center">{item.label}</span>
            <span className="mt-0.5 flex h-4 items-center justify-center">
              {!!item.count && (
                <span
                  className={`rounded-full px-1.5 text-[10px] leading-4 text-white ${
                    item.color ?? "bg-gray-700"
                  }`}
                >
                  {item.count}
                </span>
              )}
            </span>
            {tab === item.key && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500" />
            )}
          </button>
        ))}
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3"
        style={{ overflowAnchor: "none" }}
      >
        {tab === "fleet" && (
          <>
            {allNormal && (
              <div className="rounded-md border border-green-800 bg-green-900/20 p-2 text-center text-[11px] text-green-300">
                All vehicles normal
              </div>
            )}
            {vehicles.length === 0 && (
              <p className="py-8 text-center text-xs text-gray-500">
                Waiting for vehicles…
              </p>
            )}
            {vehicles.map((v) => (
              <FleetRow
                key={v.vehicle_id}
                vehicle={v}
                selected={v.vehicle_id === selectedVehicleId}
                onSelect={onSelect}
                onHistory={(id) => {
                  setHistoryVehicleId(id);
                  setTab("history");
                }}
              />
            ))}
          </>
        )}

        {tab === "alerts" && (
          <>
            <p className="text-[10px] leading-relaxed text-gray-500">
              Current unresolved temperature issues. Cards update with telemetry;
              older transitions remain in History. An issue does not expire by age.
            </p>
            {liveAlerts.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">No live alerts</p>
            )}
            {liveAlerts.map((a, i) => (
              <AlertCard key={a.alert_id ?? i} alert={a} onSelect={onSelect} />
            ))}
          </>
        )}

        {tab === "incidents" && (
          <>
            <div className="flex gap-2 p-1 text-[11px]">
              <button
                onClick={() => setIncidentFilter("open")}
                className={incidentFilter === "open" ? "text-blue-300" : "text-gray-400"}
              >
                Open
              </button>
              <button
                onClick={() => setIncidentFilter("resolved")}
                className={incidentFilter === "resolved" ? "text-blue-300" : "text-gray-400"}
              >
                Resolved history
              </button>
              <button onClick={() => setIncidentFilter("interrupted")} className={incidentFilter === "interrupted" ? "text-blue-300" : "text-gray-400"}>
                Interrupted sessions
              </button>
            </div>
            {visibleIncidents.length === 0 && (
              <p className="text-gray-400 text-xs text-center py-8">
                No {incidentFilter} incidents
              </p>
            )}
            {visibleIncidents.map((incident) => (
              <IncidentCard
                key={incident.incident_id}
                incident={incident}
                now={now}
                contexts={contexts[incident.vehicle_id]}
                onSelect={onSelect}
              />
            ))}
          </>
        )}

        {tab === "history" && (
          <>
            <div className="sticky top-0 z-10 -mx-3 -mt-3 mb-2 border-b border-gray-800 bg-gray-900 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold tracking-widest text-cyan-300">
                  AUDIT TRAIL
                </span>
                <button
                  type="button"
                  disabled={!historyVehicleId || historyVehicleId === ALL_HISTORY}
                  onClick={() =>
                    historyVehicleId !== ALL_HISTORY && onSelect?.(historyVehicleId)
                  }
                  className="rounded border border-gray-700 px-1.5 py-0.5 text-[10px] text-gray-400 hover:border-cyan-600 hover:text-cyan-300 disabled:opacity-40"
                  title="Centre the active map on this vehicle"
                >
                  Centre →
                </button>
              </div>
              <select
                value={historyVehicleId}
                onChange={(e) => setHistoryVehicleId(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-gray-700 bg-gray-800 px-2 py-1.5 text-xs text-white"
                aria-label="Vehicle history selector"
              >
                <option value={ALL_HISTORY}>All vehicles · {audit.length} events</option>
                {vehicles.map((v) => (
                  <option key={v.vehicle_id} value={v.vehicle_id}>
                    {v.vehicle_name} · {v.vehicle_id}
                  </option>
                ))}
              </select>
              <div className="mt-1 text-[10px] text-gray-500">
                Persistent audit events · showing {historyItems.length} of {historyTotal}
              </div>
            </div>

            {historyItems.length === 0 && (
              <p className="py-8 text-center text-xs text-gray-500">
                Waiting for persisted events…
              </p>
            )}
            {historyItems.map((item) => (
              <HistoryCard key={item.id} item={item} />
            ))}
          </>
        )}

        {tab === "docs" && (
          <>
            {/* Docs header */}
            <div className="sticky top-0 z-10 -mx-3 -mt-3 mb-2 border-b border-gray-800 bg-gray-900 px-3 py-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] font-bold tracking-widest text-purple-300">
                  INCIDENT REPORTS
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      downloadComplianceCsv(
                        filteredCompliance,
                        docsSelectedVehicle?.vehicle_name,
                        contexts
                      )
                    }
                    disabled={filteredCompliance.length === 0}
                    className="shrink-0 rounded border border-purple-800 px-1.5 py-0.5 text-[10px] text-purple-300 hover:border-purple-600 hover:text-purple-200 disabled:opacity-30"
                    title="Download as CSV"
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      printVehicleReport(
                        docsSelectedVehicle?.vehicle_name ?? "All vehicles",
                        docsVehicleFilter || "all",
                        filteredIncidents,
                        filteredCompliance,
                        contexts
                      )
                    }
                    disabled={filteredIncidents.length === 0}
                    className="shrink-0 rounded border border-purple-800 px-1.5 py-0.5 text-[10px] text-purple-300 hover:border-purple-600 hover:text-purple-200 disabled:opacity-30"
                    title="Open printable report"
                  >
                    Print report
                  </button>
                </div>
              </div>
              {/* Vehicle filter */}
              <select
                value={docsVehicleFilter}
                onChange={(e) => setDocsVehicleFilter(e.target.value)}
                className="w-full rounded border border-gray-700 bg-gray-800 px-2 py-1 text-xs text-white"
              >
                <option value="">All vehicles ({reports.length} reports)</option>
                {docsVehicles.map((v) => {
                  const count = reports.filter((c) => c.vehicle_id === v.vehicle_id).length;
                  const incCount = incidents.filter((i) => i.vehicle_id === v.vehicle_id).length;
                  return (
                    <option key={v.vehicle_id} value={v.vehicle_id}>
                      {v.vehicle_name} — {incCount} incidents, {count} reports
                    </option>
                  );
                })}
              </select>
            </div>

            {filteredCompliance.length === 0 && filteredIncidents.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">
                Evidence appears after an excursion resolves
              </p>
            )}

            {filteredCompliance.length === 0 && filteredIncidents.length > 0 && (
              <p className="text-gray-500 text-xs text-center py-4">
                {filteredIncidents.length} incident{filteredIncidents.length !== 1 ? "s" : ""} recorded —
                draft reports update during the incident; final reports follow confirmed recovery.
                <br />
                Use <strong>Print report</strong> to export full incident details.
              </p>
            )}

            {filteredCompliance.map((c, i) => (
              <ComplianceCard key={c.evidence_id ?? i} doc={c} />
            ))}
          </>
        )}
      </div>
    </div>
  );
}
