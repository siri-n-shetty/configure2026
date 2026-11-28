"use client";

import { useMemo, useState } from "react";
import type { Alert, ComplianceDoc } from "../app/page";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Incident {
  id: string;             // INC-001
  vehicle_id: string;
  vehicle_name: string;
  cargo_type: string;
  startTs: number;        // ms
  endTs: number;          // ms (last event)
  resolved: boolean;
  events: Alert[];        // ordered oldest → newest
  severities: string[];   // unique progression e.g. ["warning","predicted_breach","active_breach"]
  peakTemp: number | null;
}

const INCIDENT_GAP_MS = 10 * 60 * 1000; // 10 min gap → new incident

// ── Helpers ───────────────────────────────────────────────────────────────────

function groupIntoIncidents(alerts: Alert[]): Incident[] {
  // Sort oldest first
  const sorted = [...alerts].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  // bucket: vehicle_id → last open incident
  const openBucket: Record<string, Incident> = {};
  const all: Incident[] = [];
  let counter = 0;

  for (const alert of sorted) {
    const ts  = new Date(alert.timestamp).getTime();
    const vid = alert.vehicle_id;

    const open = openBucket[vid];

    // Start new incident if: none open, gap too large, or previous was resolved
    if (!open || open.resolved || ts - open.endTs > INCIDENT_GAP_MS) {
      // Don't start a new incident for a plain recovery with no preceding incident
      if (alert.severity === "normal" && !open) continue;

      counter++;
      const inc: Incident = {
        id:           `INC-${String(counter).padStart(3, "0")}`,
        vehicle_id:   vid,
        vehicle_name: alert.vehicle_name,
        cargo_type:   alert.cargo_type,
        startTs:      ts,
        endTs:        ts,
        resolved:     alert.severity === "normal",
        events:       [alert],
        severities:   alert.severity !== "normal" ? [alert.severity] : [],
        peakTemp:     alert.severity !== "normal" ? alert.current_temp ?? null : null,
      };
      openBucket[vid] = inc;
      all.push(inc);
      continue;
    }

    // Add to existing incident
    open.endTs = ts;
    open.events.push(alert);

    if (alert.severity === "normal") {
      open.resolved = true;
    } else {
      if (!open.severities.includes(alert.severity)) {
        open.severities.push(alert.severity);
      }
      const t = alert.current_temp ?? null;
      if (t != null) {
        if (open.peakTemp == null) {
          open.peakTemp = t;
        } else {
          // For cold_breach peak is lowest, for hot breach peak is highest
          const isCold = alert.severity === "cold_breach";
          open.peakTemp = isCold ? Math.min(open.peakTemp, t) : Math.max(open.peakTemp, t);
        }
      }
    }
  }

  // Show newest incidents first
  return all.reverse();
}

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function relativeTime(ts: string): string {
  const diff = Date.now() - new Date(ts).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

// ── Severity display ──────────────────────────────────────────────────────────

const SEV_COLOR: Record<string, string> = {
  warning:          "#eab308",
  predicted_breach: "#f97316",
  active_breach:    "#ef4444",
  cold_breach:      "#3b82f6",
  normal:           "#22c55e",
};

const SEV_LABEL: Record<string, string> = {
  warning:          "Warning",
  predicted_breach: "Predicted",
  active_breach:    "Breach",
  cold_breach:      "Cold Breach",
  normal:           "Resolved",
};

// ── Components ────────────────────────────────────────────────────────────────

function SeverityPip({ severity }: { severity: string }) {
  const color = SEV_COLOR[severity] ?? "#6b7280";
  const label = SEV_LABEL[severity] ?? severity;
  return (
    <span
      style={{
        fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 4,
        background: color + "22", color, border: `1px solid ${color}55`,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </span>
  );
}

function IncidentCard({ incident }: { incident: Incident }) {
  const [expanded, setExpanded] = useState(false);
  const duration = incident.endTs - incident.startTs;
  const isHot    = incident.severities.some((s) => s === "active_breach");
  const isCold   = incident.severities.some((s) => s === "cold_breach");

  const borderColor = incident.resolved
    ? "#374151"
    : isHot   ? "#7f1d1d"
    : isCold  ? "#1e3a5f"
    : incident.severities.includes("predicted_breach") ? "#7c2d12"
    : "#713f12";

  const bgColor = incident.resolved
    ? "rgba(31,41,55,0.4)"
    : isHot   ? "rgba(127,29,29,0.15)"
    : isCold  ? "rgba(30,58,95,0.15)"
    : "rgba(120,53,15,0.15)";

  const progressionWithResolved = incident.resolved
    ? [...incident.severities, "normal"]
    : incident.severities;

  return (
    <div
      style={{
        border: `1px solid ${borderColor}`,
        background: bgColor,
        borderRadius: 8,
        padding: "10px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      {/* Header row */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <div>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#6b7280" }}>{incident.id} · </span>
          <span style={{ fontSize: 13, fontWeight: 700, color: "#f9fafb" }}>{incident.vehicle_name}</span>
        </div>
        <span
          style={{
            fontSize: 10, fontWeight: 700, padding: "1px 7px", borderRadius: 10,
            background: incident.resolved ? "#052e1620" : "#450a0a40",
            color: incident.resolved ? "#22c55e" : "#fca5a5",
            border: `1px solid ${incident.resolved ? "#15803d60" : "#b91c1c60"}`,
          }}
        >
          {incident.resolved ? "RESOLVED" : "OPEN"}
        </span>
      </div>

      {/* Cargo type */}
      <div style={{ fontSize: 11, color: "#6b7280" }}>
        {incident.cargo_type?.replace(/_/g, " ")}
      </div>

      {/* Severity progression */}
      {progressionWithResolved.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
          {progressionWithResolved.map((sev, i) => (
            <span key={sev} style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {i > 0 && <span style={{ color: "#4b5563", fontSize: 10 }}>→</span>}
              <SeverityPip severity={sev} />
            </span>
          ))}
        </div>
      )}

      {/* Stats row */}
      <div style={{ display: "flex", gap: 12, fontSize: 11, color: "#9ca3af" }}>
        <span>⏱ {formatDuration(duration)}</span>
        {incident.peakTemp != null && (
          <span style={{ color: isHot ? "#fca5a5" : isCold ? "#93c5fd" : "#d1d5db" }}>
            {isCold ? "▼" : "▲"} {incident.peakTemp.toFixed(1)}°C peak
          </span>
        )}
        <span style={{ marginLeft: "auto" }}>{relativeTime(incident.events[0].timestamp)}</span>
      </div>

      {/* Expandable event list */}
      <button
        onClick={() => setExpanded((e) => !e)}
        style={{
          fontSize: 10, color: "#6b7280", background: "none", border: "none",
          cursor: "pointer", textAlign: "left", padding: 0,
        }}
      >
        {expanded ? "▲ Hide events" : `▼ ${incident.events.length} event${incident.events.length !== 1 ? "s" : ""}`}
      </button>

      {expanded && (
        <div
          style={{
            borderTop: "1px solid #1f2937",
            paddingTop: 6,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {incident.events.map((ev, i) => {
            const c = SEV_COLOR[ev.severity] ?? "#6b7280";
            return (
              <div key={ev.alert_id ?? i} style={{ display: "flex", gap: 6, alignItems: "baseline" }}>
                <span style={{ fontSize: 9, color: "#6b7280", whiteSpace: "nowrap" }}>
                  {new Date(ev.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </span>
                <span style={{ fontSize: 9, fontWeight: 700, color: c, whiteSpace: "nowrap" }}>
                  {SEV_LABEL[ev.severity] ?? ev.severity}
                </span>
                <span style={{ fontSize: 10, color: "#9ca3af", lineHeight: 1.4 }}>
                  {ev.message}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const RISK_COLOR: Record<string, string> = {
  HIGH:   "text-red-400",
  MEDIUM: "text-yellow-400",
  LOW:    "text-green-400",
};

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

// ── Main export ───────────────────────────────────────────────────────────────

export default function AlertFeed({
  alerts,
  compliance,
}: {
  alerts: Alert[];
  compliance: ComplianceDoc[];
}) {
  const [tab, setTab] = useState<"incidents" | "compliance">("incidents");

  const incidents = useMemo(() => groupIntoIncidents(alerts), [alerts]);

  const openCount = incidents.filter((i) => !i.resolved).length;

  return (
    <div className="flex flex-col h-full">
      {/* Tabs */}
      <div className="flex border-b border-gray-800 shrink-0">
        <button
          onClick={() => setTab("incidents")}
          className={`flex-1 py-2.5 text-xs font-semibold transition-colors relative ${
            tab === "incidents" ? "text-white" : "text-gray-500 hover:text-gray-300"
          }`}
        >
          Incidents
          {openCount > 0 && (
            <span className="ml-1.5 bg-red-600 text-white text-xs rounded-full px-1.5 py-0.5">
              {openCount}
            </span>
          )}
          {tab === "incidents" && (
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
        {tab === "incidents" && (
          <>
            {incidents.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">No incidents yet</p>
            )}
            {incidents.map((inc) => (
              <IncidentCard key={inc.id} incident={inc} />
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
