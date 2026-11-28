"use client";

import { useState } from "react";
import type { Incident, ComplianceDoc } from "../app/page";

const SEV_COLOR: Record<string, string> = {
  warning: "#eab308", predicted_breach: "#f97316", active_breach: "#ef4444",
  cold_breach: "#3b82f6", recovering: "#2dd4bf", normal: "#22c55e", unknown: "#9ca3af",
};
const SEV_LABEL: Record<string, string> = {
  warning: "Warning", predicted_breach: "Predicted", active_breach: "Hot excursion",
  cold_breach: "Cold excursion", recovering: "Recovering", normal: "Resolved", unknown: "Unknown",
};

function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
}

function IncidentCard({ incident, now }: { incident: Incident; now: number }) {
  const [expanded, setExpanded] = useState(false);
  const resolved = incident.status === "resolved";
  const color = resolved ? "#6b7280" : SEV_COLOR[incident.severity] ?? "#9ca3af";
  const elapsed = Date.parse(incident.end_time ?? "") || now;
  return (
    <div className="rounded-lg border p-3 space-y-2 bg-gray-800/40" style={{ borderColor: color }}>
      <div className="flex justify-between items-start gap-2">
        <div>
          <div className="text-xs text-gray-400 font-mono" title={incident.incident_id}>
            {incident.incident_id.slice(0, 12)}…
          </div>
          <div className="text-sm font-bold">{incident.vehicle_name}</div>
        </div>
        <span className={`text-xs font-bold ${resolved ? "text-green-400" : "text-orange-300"}`}>
          {resolved ? "RESOLVED" : "OPEN"}
        </span>
      </div>
      <div className="text-xs text-gray-400">{incident.cargo_type?.replace(/_/g, " ")}</div>
      {incident.simulated && <div className="text-xs text-blue-300">Synthetic demo evidence</div>}
      <div className="flex flex-wrap gap-1 items-center">
        {incident.events.map((event, index) => (
          <span key={event.alert_id} className="flex items-center gap-1 text-[10px]">
            {index > 0 && <span className="text-gray-500">→</span>}
            <span className="px-1.5 py-0.5 rounded" style={{ color: SEV_COLOR[event.severity], background: `${SEV_COLOR[event.severity] ?? "#9ca3af"}22` }}>
              {SEV_LABEL[event.severity] ?? event.severity}
            </span>
          </span>
        ))}
      </div>
      <div className="text-xs text-gray-300 space-y-1">
        <div>Elapsed: {duration(elapsed - Date.parse(incident.start_time))}</div>
        <div>Min {incident.min_temperature.toFixed(1)}°C · Max {incident.max_temperature.toFixed(1)}°C</div>
        <div>Suspected cause: {incident.cause.replace(/_/g, " ")}</div>
        <div className="text-gray-400">Last evidence: {duration(now - Date.parse(incident.last_event_time))} ago</div>
      </div>
      <button onClick={() => setExpanded(!expanded)} className="text-xs text-blue-300 hover:text-blue-200">
        {expanded ? "Hide timeline" : `Show ${incident.events.length} transitions`}
      </button>
      {expanded && <div className="border-t border-gray-700 pt-2 space-y-2">
        {incident.events.map((event) => (
          <div key={event.alert_id} className="text-xs">
            <div className="text-gray-400">{new Date(event.timestamp).toLocaleTimeString()}</div>
            <div style={{ color: SEV_COLOR[event.severity] }}>{SEV_LABEL[event.severity] ?? event.severity}</div>
            <div className="text-gray-300">{event.message}</div>
          </div>
        ))}
      </div>}
    </div>
  );
}

function ComplianceCard({ doc }: { doc: ComplianceDoc }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="p-3 rounded-lg border bg-purple-900/20 border-purple-800 space-y-2">
      <div className="text-xs font-bold text-purple-300">INCIDENT EVIDENCE</div>
      <div className="text-sm font-semibold">{doc.vehicle_name}</div>
      <div className="text-xs text-gray-300">{doc.incident_type?.replace(/_/g, " ") ?? "Historical record"}</div>
      <div className="text-xs text-gray-300">Suspected cause: {doc.cause?.replace(/_/g, " ")}</div>
      <div className="text-xs text-gray-400">Cargo disposition / regulatory risk: not assessed</div>
      {doc.simulated && <div className="text-xs text-blue-300">Synthetic demo · not certified compliance</div>}
      <button onClick={() => setExpanded(!expanded)} className="text-xs text-purple-300">
        {expanded ? "Hide details" : "Show evidence"}
      </button>
      {expanded && <div className="text-xs text-gray-300 space-y-1 font-mono bg-gray-950/50 p-2 rounded break-all">
        <div>ID: {doc.evidence_id}</div>
        <div>Start: {new Date(doc.breach_start).toLocaleString()}</div>
        <div>End: {new Date(doc.breach_end).toLocaleString()}</div>
        {doc.min_temperature != null && <div>Min: {doc.min_temperature.toFixed(1)}°C</div>}
        {doc.max_temperature != null && <div>Max: {doc.max_temperature.toFixed(1)}°C</div>}
        {doc.min_temperature == null && <div>Reported historical peak: {doc.peak_temperature?.toFixed(1)}°C</div>}
      </div>}
    </div>
  );
}

export default function AlertFeed({ incidents, compliance, now }: {
  incidents: Incident[]; compliance: ComplianceDoc[]; now: number;
}) {
  const [tab, setTab] = useState<"incidents" | "compliance">("incidents");
  const [showHistory, setShowHistory] = useState(false);
  const openCount = incidents.filter((i) => i.status === "open").length;
  const visible = incidents.filter((i) => showHistory ? i.status === "resolved" : i.status === "open")
    .sort((a, b) => Date.parse(b.last_event_time) - Date.parse(a.last_event_time));
  return (
    <div className="flex flex-col h-full">
      <div className="flex border-b border-gray-800 shrink-0">
        <button onClick={() => setTab("incidents")} className={`flex-1 py-3 text-xs font-semibold ${tab === "incidents" ? "text-white border-b-2 border-blue-500" : "text-gray-400"}`}>
          Incidents <span className="ml-1 text-red-300">{openCount}</span>
        </button>
        <button onClick={() => setTab("compliance")} className={`flex-1 py-3 text-xs font-semibold ${tab === "compliance" ? "text-white border-b-2 border-purple-500" : "text-gray-400"}`}>
          Evidence <span className="ml-1 text-purple-300">{compliance.length}</span>
        </button>
      </div>
      {tab === "incidents" && <div className="flex gap-2 p-2 text-xs">
        <button onClick={() => setShowHistory(false)} className={showHistory ? "text-gray-400" : "text-blue-300"}>Open</button>
        <button onClick={() => setShowHistory(true)} className={showHistory ? "text-blue-300" : "text-gray-400"}>Resolved history</button>
      </div>}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {tab === "incidents" && (visible.length
          ? visible.map((incident) => <IncidentCard key={incident.incident_id} incident={incident} now={now} />)
          : <p className="text-gray-400 text-xs text-center py-8">No {showHistory ? "resolved" : "open"} incidents</p>)}
        {tab === "compliance" && (compliance.length
          ? compliance.map((doc) => <ComplianceCard key={doc.evidence_id} doc={doc} />)
          : <p className="text-gray-400 text-xs text-center py-8">Evidence appears after an actual excursion resolves</p>)}
      </div>
    </div>
  );
}
