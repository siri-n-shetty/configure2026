"use client";

import { useState } from "react";
import type { Alert, ComplianceDoc, Vehicle } from "../app/page";

const SEVERITY_COLOR: Record<string, string> = {
  normal:           "#22c55e",
  warning:          "#eab308",
  predicted_breach: "#f97316",
  active_breach:    "#ef4444",
};

const SEVERITY_BG: Record<string, string> = {
  normal:           "bg-green-900/30 border-green-800",
  warning:          "bg-yellow-900/30 border-yellow-800",
  predicted_breach: "bg-orange-900/30 border-orange-800",
  active_breach:    "bg-red-900/30 border-red-800",
};

const RISK_COLOR: Record<string, string> = {
  HIGH:   "text-red-400",
  MEDIUM: "text-yellow-400",
  LOW:    "text-green-400",
};

function relativeTime(ts: string): string {
  const diff = Date.now() - new Date(ts).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

function FleetRow({
  vehicle,
  selected,
  onSelect,
}: {
  vehicle: Vehicle;
  selected: boolean;
  onSelect?: (vehicleId: string) => void;
}) {
  const color = SEVERITY_COLOR[vehicle.severity] ?? "#9ca3af";

  return (
    <button
      onClick={() => onSelect?.(vehicle.vehicle_id)}
      className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
        selected
          ? "border-cyan-500 bg-cyan-500/10"
          : "border-gray-700 bg-gray-800/40 hover:border-gray-600 hover:bg-gray-800"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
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
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-gray-500">
        <span className="truncate">
          {vehicle.vehicle_id} · {vehicle.cargo_type?.replace(/_/g, " ")}
        </span>
        <span className="shrink-0 capitalize">
          {vehicle.severity.replace(/_/g, " ")}
        </span>
      </div>
    </button>
  );
}

function AlertCard({
  alert,
  onSelect,
}: {
  alert: Alert;
  onSelect?: (vehicleId: string) => void;
}) {
  const color  = SEVERITY_COLOR[alert.severity] ?? "#9ca3af";
  const bg     = SEVERITY_BG[alert.severity]    ?? "bg-gray-800 border-gray-700";
  const label  = alert.severity.replace(/_/g, " ").toUpperCase();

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
        <span className="text-xs text-gray-500">{relativeTime(alert.timestamp)}</span>
      </div>

      <div className="text-sm font-semibold">{alert.vehicle_name}</div>
      <div className="text-xs text-gray-400">{alert.cargo_type?.replace(/_/g, " ")}</div>

      <p className="text-xs text-gray-300 leading-relaxed">{alert.message}</p>

      {alert.predicted_breach_minutes != null && (
        <div className="text-xs font-semibold text-orange-400">
          ⏱ Breach predicted in {alert.predicted_breach_minutes} min
        </div>
      )}
    </button>
  );
}

function ComplianceCard({ doc }: { doc: ComplianceDoc }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="p-3 rounded-lg border bg-purple-900/20 border-purple-800 space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-purple-300">COMPLIANCE RECORD</span>
        <span className={`text-xs font-bold ${RISK_COLOR[doc.regulatory_risk] ?? "text-gray-400"}`}>
          {doc.regulatory_risk} RISK
        </span>
      </div>

      <div className="text-sm font-semibold">{doc.vehicle_name}</div>
      <div className="text-xs text-gray-400">{doc.cargo_type?.replace(/_/g, " ")}</div>

      <div className="text-xs text-gray-300">
        Cause: <span className="text-white">{doc.cause?.replace(/_/g, " ")}</span>
      </div>

      <button
        onClick={() => setExpanded((e) => !e)}
        className="text-xs text-purple-400 hover:text-purple-300 transition-colors"
      >
        {expanded ? "▲ Hide details" : "▼ Show evidence"}
      </button>

      {expanded && (
        <div className="text-xs text-gray-400 space-y-0.5 font-mono bg-gray-950/50 p-2 rounded">
          <div>ID: {doc.evidence_id}</div>
          <div>Start: {new Date(doc.breach_start).toLocaleTimeString()}</div>
          <div>End:   {new Date(doc.breach_end).toLocaleTimeString()}</div>
          <div>Peak:  {doc.peak_temperature?.toFixed(1)}°C (setpoint {doc.setpoint_celsius}°C)</div>
        </div>
      )}
    </div>
  );
}

interface AlertFeedProps {
  vehicles: Vehicle[];
  alerts: Alert[];
  compliance: ComplianceDoc[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
}

export default function AlertFeed({
  vehicles,
  alerts,
  compliance,
  selectedVehicleId,
  onSelect,
}: AlertFeedProps) {
  const [tab, setTab] = useState<"fleet" | "alerts" | "compliance">("fleet");

  const activeAlerts = alerts.filter(
    (a) => a.severity === "active_breach" || a.severity === "predicted_breach"
  );

  const tabs: Array<{
    key: "fleet" | "alerts" | "compliance";
    label: string;
    count?: number;
    color?: string;
  }> = [
    { key: "fleet", label: "Fleet", count: vehicles.length },
    { key: "alerts", label: "Alerts", count: activeAlerts.length, color: "bg-red-600" },
    { key: "compliance", label: "Compliance", count: compliance.length, color: "bg-purple-700" },
  ];

  return (
    <div className="flex flex-col h-full">
      <div className="flex border-b border-gray-800 shrink-0">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={`flex-1 py-2.5 text-xs font-semibold transition-colors relative ${
              tab === item.key ? "text-white" : "text-gray-500 hover:text-gray-300"
            }`}
          >
            {item.label}
            {!!item.count && (
              <span
                className={`ml-1.5 rounded-full px-1.5 py-0.5 text-xs text-white ${
                  item.color ?? "bg-gray-700"
                }`}
              >
                {item.count}
              </span>
            )}
            {tab === item.key && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500" />
            )}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {tab === "fleet" && (
          <>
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
              />
            ))}
          </>
        )}

        {tab === "alerts" && (
          <>
            {alerts.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">No alerts yet</p>
            )}
            {alerts.map((a, i) => (
              <AlertCard key={a.alert_id ?? i} alert={a} onSelect={onSelect} />
            ))}
          </>
        )}

        {tab === "compliance" && (
          <>
            {compliance.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">
                Compliance documents appear here when a breach resolves
              </p>
            )}
            {compliance.map((c, i) => (
              <ComplianceCard key={c.evidence_id ?? i} doc={c} />
            ))}
          </>
        )}
      </div>
    </div>
  );
}
