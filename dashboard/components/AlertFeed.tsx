"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Alert,
  AuditEvent,
  TelemetrySample,
  Vehicle,
  VehicleContext,
} from "../app/page";
import { isLiveAlert } from "../lib/status";
import {
  CONTEXT_KIND_LABEL,
  CONTEXT_KIND_ORDER,
  contextSummary,
  isAttention,
  type ContextsByVehicle,
} from "../lib/context";

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#22c55e",
  warning: "#eab308",
  unknown: "#9ca3af",
};

const SEVERITY_BG: Record<string, string> = {
  normal: "bg-green-900/30 border-green-800",
  warning: "bg-yellow-900/30 border-yellow-800",
  unknown: "bg-gray-800 border-gray-700",
};

const SEV_LABEL: Record<string, string> = {
  normal: "Nominal",
  warning: "Attention",
  unknown: "Unknown / stale",
};

type TabKey = "fleet" | "alerts" | "incidents" | "history" | "docs";
type HistoryKind = "received" | "alert" | "context";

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
          {(vehicle.engine_temp_c ?? vehicle.temperature_celsius)?.toFixed(1) ?? "—"}°C
        </span>
      </button>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-gray-700/60 pt-2 text-[10px]">
        <span className="truncate text-gray-500">
          {vehicle.vehicle_id} · received telematics
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span style={{ color }}>
            {SEV_LABEL[vehicle.severity] ?? "Unknown / stale"}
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
  const color = SEVERITY_COLOR[alert.severity] ?? "#eab308";
  const bg = SEVERITY_BG[alert.severity] ?? "bg-gray-800 border-gray-700";

  return (
    <button
      type="button"
      onClick={() => onSelect?.(alert.vehicle_id)}
      className={`w-full p-3 rounded-lg border ${bg} space-y-1.5 text-left transition-colors hover:brightness-125`}
      title="Select vehicle and centre map"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase" style={{ color }}>
          {SEV_LABEL[alert.severity] ?? alert.severity}
        </span>
        <span className="text-xs text-gray-500">{relativeTime(alert.timestamp)}</span>
      </div>

      <div className="text-sm font-semibold">{alert.vehicle_name}</div>
      <div className="text-xs text-gray-400">Received datastream</div>

      {alert.context_kind && (
        <div className="text-[10px] text-cyan-300">
          {CONTEXT_KIND_LABEL[alert.context_kind] ?? alert.context_kind.replace(/_/g, " ")} ·{" "}
          {alert.source_asset_id ?? "Condense simulator"}
        </div>
      )}

      <p className="text-xs text-gray-300 leading-relaxed">{alert.message}</p>
    </button>
  );
}

function HistoryCard({ item }: { item: HistoryItem }) {
  const color = SEVERITY_COLOR[item.severity ?? ""] ?? "#9ca3af";
  const kindColor =
    item.kind === "alert"
      ? "text-yellow-400"
      : item.kind === "context"
        ? "text-blue-300"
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
        <span className="text-xs font-semibold text-white">
          {item.vehicleName && (
            <span className="text-cyan-300">{item.vehicleName} · </span>
          )}
          {item.title}
        </span>
        {item.temperature != null && (
          <span className="shrink-0 font-mono text-xs" style={{ color }}>
            {item.temperature.toFixed(1)}°C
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

  if (record.kind === "received") {
    const sample = data as unknown as TelemetrySample;
    const temp = sample.engine_temp_c ?? sample.temperature_celsius;
    return {
      ...base,
      kind: "received",
      badge: "RECEIVED TELEMETRY",
      title: "Engine temperature reading",
      detail:
        [
          sample.speed_kmh != null ? `${Math.round(sample.speed_kmh)} km/h` : null,
          sample.fuel_level_pct != null ? `fuel ${Math.round(sample.fuel_level_pct)}%` : null,
          sample.ignition ? `ignition ${sample.ignition}` : null,
        ]
          .filter(Boolean)
          .join(" · ") || "Telematics persisted to the audit trail",
      severity: sample.severity,
      temperature: temp,
    };
  }

  if (record.kind === "alert") {
    const alert = data as unknown as Alert;
    return {
      ...base,
      kind: "alert",
      badge: "CONTEXT WARNING",
      title: CONTEXT_KIND_LABEL[alert.context_kind ?? ""] ?? "Context observation",
      detail: alert.message || "Received context observation",
      severity: alert.severity,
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

  // Legacy processor and compliance records are not cargo evidence and are
  // deliberately excluded from the received-only audit view.
  return null;
}

interface AlertFeedProps {
  vehicles: Vehicle[];
  alerts: Alert[];
  contexts?: ContextsByVehicle;
  audit?: AuditEvent[];
  selectedVehicleId?: string | null;
  onSelect?: (vehicleId: string) => void;
  canShowAllNormal?: boolean;
}

export default function AlertFeed({
  vehicles,
  alerts,
  contexts = {},
  audit = [],
  selectedVehicleId,
  onSelect,
  canShowAllNormal = false,
}: AlertFeedProps) {
  const [tab, setTab] = useState<TabKey>("fleet");
  const [historyVehicleId, setHistoryVehicleId] = useState("");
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

  // Alerts is a live-only operations feed: fresh warnings computed from
  // received context fields. Nominal and superseded observations stay in History.
  const liveAlerts = alerts
    .filter(
      (a) =>
        a.source === "coldchain-context-v7" &&
        isLiveAlert(
          a,
          vehicles.find((v) => v.vehicle_id === a.vehicle_id),
          now,
        ),
    )
    .sort((a, b) => timestampValue(b.timestamp) - timestampValue(a.timestamp))
    .filter(
      (a, i, arr) => arr.findIndex((other) => other.vehicle_id === a.vehicle_id) === i,
    );

  const historyItems = useMemo<HistoryItem[]>(() => {
    if (!historyVehicleId) return [];
    const labelFor = (id: string) =>
      vehicles.find((v) => v.vehicle_id === id)?.vehicle_name ?? id;

    return audit
      .filter(
        (record) =>
          historyVehicleId === ALL_HISTORY || record.vehicle_id === historyVehicleId,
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
    { key: "alerts", label: "Alerts", count: liveAlerts.length, color: "bg-yellow-700" },
    { key: "incidents", label: "Incidents" },
    { key: "history", label: "History" },
    { key: "docs", label: "Docs" },
  ];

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
            title={item.label}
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
            {canShowAllNormal && (
              <div className="rounded-md border border-green-800 bg-green-900/20 p-2 text-center text-[11px] text-green-300">
                All vehicles nominal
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
              Live warnings from received datastream fields only. Nominal and
              superseded observations stay in History.
            </p>
            {liveAlerts.length === 0 && (
              <p className="text-gray-500 text-xs text-center py-8">No live warnings</p>
            )}
            {liveAlerts.map((a, i) => (
              <AlertCard key={a.alert_id ?? i} alert={a} onSelect={onSelect} />
            ))}
          </>
        )}

        {tab === "incidents" && (
          <div className="space-y-3 rounded-lg border border-gray-700 bg-gray-800/40 p-3 text-xs leading-relaxed text-gray-400">
            <div className="text-[10px] font-bold tracking-widest text-yellow-300">
              NO INFERRED INCIDENTS
            </div>
            <p>
              The received datastream contains no cargo temperature, setpoint,
              door state or refrigeration state, so this dashboard does not
              create cargo incidents or compliance evidence.
            </p>
            <p>
              Generated outputs from the deployed processor v6 remain available
              for the original exercise but are intentionally not consumed here.
              Context warnings are shown in Alerts and retained in History.
            </p>
          </div>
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
                Received telemetry and context · showing {historyItems.length} of {historyTotal}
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
          <div className="space-y-3 rounded-lg border border-gray-700 bg-gray-800/40 p-3 text-xs leading-relaxed text-gray-400">
            <div className="text-[10px] font-bold tracking-widest text-cyan-300">
              DATA PROVENANCE
            </div>
            <p>
              Engine temperature, speed, RPM, fuel, ignition, tyre pressure and
              observed GPS come from the official telematics topic. Engine
              temperature is not a cargo sensor.
            </p>
            <p>
              {CONTEXT_KIND_ORDER.map((kind) => CONTEXT_KIND_LABEL[kind]).join(" · ")}{" "}
              come from separate Condense Data Simulator streams. Assets are
              index-mapped by trailing number for this demo; original source IDs
              remain visible and no shared physical identity is claimed.
            </p>
            <p>
              Yellow means a received rule threshold was crossed. Green means no
              warning rule was crossed. <code>live</code> describes freshness
              only. Planned routes, stops, depots and cargo limits are not
              published.
            </p>
            {Object.keys(contexts).length === 0 && (
              <p className="text-gray-500">No context records received yet.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
