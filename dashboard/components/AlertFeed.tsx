"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Alert,
  ComplianceDoc,
  TelemetrySample,
  Vehicle,
} from "../app/page";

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

type TabKey = "fleet" | "alerts" | "history" | "compliance";
type HistoryKind = "telemetry" | "alert" | "document";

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
          {vehicle.vehicle_id} · {vehicle.cargo_type?.replace(/_/g, " ")}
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

function HistoryCard({ item }: { item: HistoryItem }) {
  const color = SEVERITY_COLOR[item.severity ?? ""] ?? "#9ca3af";
  const kindColor =
    item.kind === "alert"
      ? "text-orange-400"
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

interface AlertFeedProps {
  vehicles: Vehicle[];
  alerts: Alert[];
  compliance: ComplianceDoc[];
  history: Record<string, TelemetrySample[]>;
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
}

export default function AlertFeed({
  vehicles,
  alerts,
  compliance,
  history,
  selectedVehicleId,
  onSelect,
}: AlertFeedProps) {
  const [tab, setTab] = useState<TabKey>("fleet");
  const [historyVehicleId, setHistoryVehicleId] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSelectedRef = useRef(selectedVehicleId);
  const prevScrollRef = useRef({
    tab: "",
    key: "",
    scrollHeight: 0,
    scrollTop: 0,
  });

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
      vehicles.length > 0 &&
      !vehicles.some((v) => v.vehicle_id === historyVehicleId)
    ) {
      setHistoryVehicleId(vehicles[0].vehicle_id);
    }
  }, [vehicles, historyVehicleId]);

  const activeAlerts = alerts.filter(
    (a) => a.severity === "active_breach" || a.severity === "predicted_breach"
  );

  const historyItems = useMemo<HistoryItem[]>(() => {
    if (!historyVehicleId) return [];

    const samples: HistoryItem[] = (history[historyVehicleId] ?? []).map(
      (s, i) => ({
        id: `telemetry-${s.timestamp ?? i}-${i}`,
        kind: "telemetry",
        timestamp: s.timestamp,
        badge: "TELEMETRY",
        title: s.severity?.replace(/_/g, " ") ?? "sample",
        detail:
          [
            s.cause?.replace(/_/g, " "),
            s.speed_kmh != null ? `${Math.round(s.speed_kmh)} km/h` : null,
            s.deviation != null
              ? `${s.deviation >= 0 ? "+" : ""}${s.deviation.toFixed(1)}°C deviation`
              : null,
          ]
            .filter(Boolean)
            .join(" · ") || "Telemetry received from the API",
        severity: s.severity,
        temperature: s.temperature_celsius,
        setpoint: s.setpoint_celsius,
      })
    );

    const vehicleAlerts: HistoryItem[] = alerts
      .filter((a) => a.vehicle_id === historyVehicleId)
      .map((a, i) => ({
        id: `alert-${a.alert_id ?? `${a.timestamp}-${i}`}`,
        kind: "alert",
        timestamp: a.timestamp,
        badge: "ALERT",
        title: a.severity.replace(/_/g, " "),
        detail: a.message,
        severity: a.severity,
      }));

    const docs: HistoryItem[] = compliance
      .filter((c) => c.vehicle_id === historyVehicleId)
      .map((c, i) => ({
        id: `doc-${c.evidence_id ?? i}`,
        kind: "document",
        timestamp: c.timestamp,
        badge: "COMPLIANCE",
        title: `${c.regulatory_risk} risk record`,
        detail: `${c.cause?.replace(/_/g, " ")} · peak ${c.peak_temperature?.toFixed(1) ?? "—"}°C · ${c.evidence_id ?? "record"}`,
        severity: c.regulatory_risk === "HIGH" ? "active_breach" : "warning",
      }));

    return [...samples, ...vehicleAlerts, ...docs]
      .sort((a, b) => timestampValue(b.timestamp) - timestampValue(a.timestamp))
      .slice(0, 80);
  }, [historyVehicleId, history, alerts, compliance]);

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
    { key: "alerts", label: "Alerts", count: activeAlerts.length, color: "bg-red-600" },
    { key: "history", label: "History" },
    { key: "compliance", label: "Docs", count: compliance.length, color: "bg-purple-700" },
  ];

  const historyVehicle = vehicles.find(
    (v) => v.vehicle_id === historyVehicleId
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 border-b border-gray-800">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={`relative flex min-w-0 flex-1 flex-col items-center justify-center py-2 text-[11px] font-semibold transition-colors ${
              tab === item.key ? "text-white" : "text-gray-500 hover:text-gray-300"
            }`}
            title={item.key === "compliance" ? "Compliance documents" : item.label}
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
            {alerts.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">No alerts yet</p>
            )}
            {alerts.map((a, i) => (
              <AlertCard key={a.alert_id ?? i} alert={a} onSelect={onSelect} />
            ))}
          </>
        )}

        {tab === "history" && (
          <>
            <div className="sticky top-0 z-10 -mx-3 -mt-3 mb-2 border-b border-gray-800 bg-gray-900 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold tracking-widest text-cyan-300">
                  VEHICLE HISTORY
                </span>
                <button
                  type="button"
                  disabled={!historyVehicleId}
                  onClick={() => historyVehicleId && onSelect?.(historyVehicleId)}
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
                {vehicles.length === 0 && <option>Waiting for vehicles…</option>}
                {vehicles.map((v) => (
                  <option key={v.vehicle_id} value={v.vehicle_id}>
                    {v.vehicle_name} · {v.vehicle_id}
                  </option>
                ))}
              </select>
              <div className="mt-1 text-[10px] text-gray-500">
                Live telemetry and events from the API
              </div>
            </div>

            {historyItems.length === 0 && (
              <p className="py-8 text-center text-xs text-gray-500">
                Waiting for {historyVehicle?.vehicle_name ?? "vehicle"} data…
              </p>
            )}
            {historyItems.map((item) => (
              <HistoryCard key={item.id} item={item} />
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
