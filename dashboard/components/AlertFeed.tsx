"use client";

import { useState } from "react";
import type { Alert, ComplianceDoc } from "../app/page";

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

function AlertCard({ alert }: { alert: Alert }) {
  const color  = SEVERITY_COLOR[alert.severity] ?? "#9ca3af";
  const bg     = SEVERITY_BG[alert.severity]    ?? "bg-gray-800 border-gray-700";
  const label  = alert.severity.replace(/_/g, " ").toUpperCase();

  return (
    <div className={`p-3 rounded-lg border ${bg} space-y-1.5`}>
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
    </div>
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

export default function AlertFeed({
  alerts,
  compliance,
}: {
  alerts: Alert[];
  compliance: ComplianceDoc[];
}) {
  const [tab, setTab] = useState<"alerts" | "compliance">("alerts");

  const activeAlerts = alerts.filter(
    (a) => a.severity === "active_breach" || a.severity === "predicted_breach"
  );

  return (
    <div className="flex flex-col h-full">
      {/* Tabs */}
      <div className="flex border-b border-gray-800 shrink-0">
        <button
          onClick={() => setTab("alerts")}
          className={`flex-1 py-2.5 text-xs font-semibold transition-colors relative ${
            tab === "alerts" ? "text-white" : "text-gray-500 hover:text-gray-300"
          }`}
        >
          Alerts
          {activeAlerts.length > 0 && (
            <span className="ml-1.5 bg-red-600 text-white text-xs rounded-full px-1.5 py-0.5">
              {activeAlerts.length}
            </span>
          )}
          {tab === "alerts" && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500" />
          )}
        </button>
        <button
          onClick={() => setTab("compliance")}
          className={`flex-1 py-2.5 text-xs font-semibold transition-colors relative ${
            tab === "compliance" ? "text-white" : "text-gray-500 hover:text-gray-300"
          }`}
        >
          Compliance
          {compliance.length > 0 && (
            <span className="ml-1.5 bg-purple-700 text-white text-xs rounded-full px-1.5 py-0.5">
              {compliance.length}
            </span>
          )}
          {tab === "compliance" && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500" />
          )}
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {tab === "alerts" && (
          <>
            {alerts.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">No alerts yet</p>
            )}
            {alerts.map((a, i) => (
              <AlertCard key={a.alert_id ?? i} alert={a} />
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
