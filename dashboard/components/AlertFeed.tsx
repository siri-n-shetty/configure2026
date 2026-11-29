"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Alert,
  AuditEvent,
  TelemetrySample,
  Vehicle,
  VehicleContext,
} from "../app/page";
import { receivedWarnings } from "../lib/received";
import {
  CONTEXT_KIND_LABEL,
  CONTEXT_KIND_ORDER,
  contextSummary,
  isAttention,
  type ContextsByVehicle,
} from "../lib/context";

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#4f9e78",
  warning: "#d4a72c",
  unknown: "#8b95a3",
};

const SEVERITY_BG: Record<string, string> = {
  normal: "border-[#202832] bg-transparent",
  warning: "border-[#202832] bg-transparent",
  unknown: "border-[#202832] bg-transparent",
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

function relativeTime(ts: string | null | undefined, now: number = Date.now()): string {
  if (!ts) return "—";
  const diff = now - new Date(ts).getTime();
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
  const color = SEVERITY_COLOR[vehicle.severity] ?? "#8b95a3";

  return (
    <div
      className={`rounded-md border-l-2 py-2 pl-3 pr-1 ${
        selected ? "border-l-[#8b95a3] bg-white/[0.03]" : "border-l-transparent"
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
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: color }}
          />
          <span className="truncate text-xs font-medium text-[#e6eaf0]">
            {vehicle.vehicle_name}
          </span>
        </span>
        <span className="shrink-0 font-mono text-xs text-[#c7ced8]">
          {(vehicle.engine_temp_c ?? vehicle.temperature_celsius)?.toFixed(1) ?? "—"}°C
        </span>
      </button>

      <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] ui-muted">
        <span className="truncate">{vehicle.vehicle_id} · received telematics</span>
        <span className="flex shrink-0 items-center gap-2">
          <span>{SEV_LABEL[vehicle.severity] ?? "Unknown / stale"}</span>
          <button
            type="button"
            onClick={() => onHistory?.(vehicle.vehicle_id)}
            className="text-[#8b95a3] hover:text-[#e6eaf0]"
            title={`Open history for ${vehicle.vehicle_name}`}
          >
            History
          </button>
        </span>
      </div>
    </div>
  );
}

function AlertCard({
  alert,
  onSelect,
  now,
}: {
  alert: Alert;
  onSelect?: (vehicleId: string) => void;
  now: number;
}) {
  const color = SEVERITY_COLOR[alert.severity] ?? "#8b95a3";
  const bg = SEVERITY_BG[alert.severity] ?? "border-[#202832] bg-transparent";

  return (
    <button
      type="button"
      onClick={() => onSelect?.(alert.vehicle_id)}
      className={`w-full rounded-md border ${bg} px-3 py-2.5 text-left transition-colors hover:border-[#39434f]`}
      title="Select vehicle and centre map"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide ui-muted">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
          {SEV_LABEL[alert.severity] ?? alert.severity}
        </span>
        <span className="text-right text-[10px] leading-tight ui-muted">
          context {relativeTime(alert.timestamp, now)}
          <br />
          telemetry {relativeTime(alert.updated_at ?? alert.timestamp, now)}
        </span>
      </div>

      <div className="mt-1.5 text-xs font-medium text-[#e6eaf0]">{alert.vehicle_name}</div>

      {alert.context_kind && (
        <div className="mt-0.5 text-[10px] ui-muted">
          {CONTEXT_KIND_LABEL[alert.context_kind] ?? alert.context_kind.replace(/_/g, " ")} ·{" "}
          {alert.source_asset_id ?? "Condense simulator"}
        </div>
      )}

      <p className="mt-1.5 text-xs leading-relaxed ui-muted">{alert.message}</p>
    </button>
  );
}

function HistoryCard({ item, now }: { item: HistoryItem; now: number }) {
  return (
    <div className="border-b ui-hairline py-2.5 last:border-0">
      <div className="flex items-center justify-between gap-2">
        <span className="ui-kicker">{item.badge}</span>
        <span className="shrink-0 text-[10px] ui-muted" title={item.timestamp ?? ""}>
          {formatTime(item.timestamp)} · {relativeTime(item.timestamp, now)}
        </span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="text-xs text-[#e6eaf0]">
          {item.vehicleName && <span className="ui-muted">{item.vehicleName} · </span>}
          {item.title}
        </span>
        {item.temperature != null && (
          <span className="shrink-0 font-mono text-xs text-[#c7ced8]">
            {item.temperature.toFixed(1)}°C
          </span>
        )}
      </div>
      <div className="mt-0.5 text-[11px] leading-relaxed ui-muted">{item.detail}</div>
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
  now?: number;
}

export default function AlertFeed({
  vehicles,
  alerts,
  contexts = {},
  audit = [],
  selectedVehicleId,
  onSelect,
  canShowAllNormal = false,
  now: clock,
}: AlertFeedProps) {
  const [tab, setTab] = useState<TabKey>("fleet");
  const [historyVehicleId, setHistoryVehicleId] = useState("");
  const [localNow, setLocalNow] = useState(Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSelectedRef = useRef(selectedVehicleId);
  // A replay frame supplies its own clock; live mode follows the wall clock.
  const now = clock ?? localNow;
  const prevScrollRef = useRef({
    tab: "",
    key: "",
    scrollHeight: 0,
    scrollTop: 0,
  });

  useEffect(() => {
    const id = setInterval(() => setLocalNow(Date.now()), 1000);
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
  const liveAlerts = receivedWarnings(vehicles, contexts, now);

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
  }> = [
    { key: "fleet", label: "Fleet", count: vehicles.length },
    { key: "alerts", label: "Alerts", count: liveAlerts.length },
    { key: "incidents", label: "Incidents" },
    { key: "history", label: "History" },
    { key: "docs", label: "Docs" },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex shrink-0 border-b ui-hairline px-2">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={`relative min-w-0 flex-1 py-2.5 text-[11px] transition-colors ${
              tab === item.key ? "text-[#e6eaf0]" : "text-[#5f6a78] hover:text-[#c7ced8]"
            }`}
            title={item.label}
          >
            {item.label}
            {!!item.count && <span className="ml-1 font-mono text-[10px] ui-muted">{item.count}</span>}
            {tab === item.key && (
              <span className="absolute bottom-0 left-2 right-2 h-px bg-[#8b95a3]" />
            )}
          </button>
        ))}
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3"
        style={{ overflowAnchor: "none" }}
      >
        {tab === "fleet" && (
          <>
            {canShowAllNormal && (
              <div className="rounded-md border ui-hairline px-2 py-1.5 text-center text-[11px] ui-muted">
                All vehicles nominal
              </div>
            )}
            {vehicles.length === 0 && (
              <p className="py-8 text-center text-xs ui-muted">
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
            <p className="text-[10px] leading-relaxed ui-muted">
              Live warnings from received datastream fields only. Nominal and
              superseded observations stay in History.
            </p>
            {liveAlerts.length === 0 && (
              <p className="py-8 text-center text-xs ui-muted">No live warnings</p>
            )}
            {liveAlerts.map((a, i) => (
              <AlertCard key={a.alert_id ?? i} alert={a} onSelect={onSelect} now={now} />
            ))}
          </>
        )}

        {tab === "incidents" && (
          <div className="rounded-md border ui-hairline p-3 text-xs leading-relaxed ui-muted">
            <div className="ui-kicker mb-2">No inferred incidents</div>
            <p>
              The received datastream contains no cargo temperature, setpoint,
              door state or refrigeration state, so this dashboard does not
              create cargo incidents or compliance evidence.
            </p>
            <p className="mt-2">
              Generated outputs from the deployed processor v6 remain available
              for the original exercise but are intentionally not consumed here.
              Context warnings are shown in Alerts and retained in History.
            </p>
          </div>
        )}

        {tab === "history" && (
          <>
            <div className="sticky top-0 z-10 -mx-3 -mt-3 mb-1 border-b ui-hairline bg-[#0d1218] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="ui-kicker">Audit trail</span>
                <button
                  type="button"
                  disabled={!historyVehicleId || historyVehicleId === ALL_HISTORY}
                  onClick={() =>
                    historyVehicleId !== ALL_HISTORY && onSelect?.(historyVehicleId)
                  }
                  className="text-[10px] text-[#8b95a3] hover:text-[#e6eaf0] disabled:opacity-40"
                  title="Centre the active map on this vehicle"
                >
                  Centre →
                </button>
              </div>
              <select
                value={historyVehicleId}
                onChange={(e) => setHistoryVehicleId(e.target.value)}
                className="ui-raised mt-1.5 w-full rounded-md px-2 py-1.5 text-xs text-[#e6eaf0]"
                aria-label="Vehicle history selector"
              >
                <option value={ALL_HISTORY}>All vehicles · {audit.length} events</option>
                {vehicles.map((v) => (
                  <option key={v.vehicle_id} value={v.vehicle_id}>
                    {v.vehicle_name} · {v.vehicle_id}
                  </option>
                ))}
              </select>
              <div className="mt-1 text-[10px] ui-muted">
                Received telemetry and context · showing {historyItems.length} of {historyTotal}
              </div>
            </div>

            {historyItems.length === 0 && (
              <p className="py-8 text-center text-xs ui-muted">
                Waiting for persisted events…
              </p>
            )}
            {historyItems.map((item) => (
              <HistoryCard key={item.id} item={item} now={now} />
            ))}
          </>
        )}

        {tab === "docs" && (
          <div className="rounded-md border ui-hairline p-3 text-xs leading-relaxed ui-muted">
            <div className="ui-kicker mb-2">Data provenance</div>
            <p>
              Engine temperature, speed, RPM, fuel, ignition, tyre pressure and
              observed GPS come from the official telematics topic. Engine
              temperature is not a cargo sensor.
            </p>
            <p className="mt-2">
              {CONTEXT_KIND_ORDER.map((kind) => CONTEXT_KIND_LABEL[kind]).join(" · ")}{" "}
              come from separate Condense Data Simulator streams. Assets are
              index-mapped by trailing number for this demo; original source IDs
              remain visible and no shared physical identity is claimed.
            </p>
            <p className="mt-2">
              Yellow means a received rule threshold was crossed. Green means no
              warning rule was crossed. <code>live</code> describes freshness
              only. Planned routes, stops, depots and cargo limits are not
              published.
            </p>
            <div className="mt-3 border-t ui-hairline pt-2">
              <div className="ui-kicker mb-1">Provenance</div>
              <div className="grid grid-cols-[auto_auto_1fr] gap-x-2 gap-y-1">
                <span className="ui-muted">Value</span>
                <span className="ui-muted">Class</span>
                <span className="ui-muted">Source</span>
                <span>Engine temp / RPM / speed</span>
                <span>Received</span>
                <span>telematics topic</span>
                <span>GPS / fuel / tyre / ignition</span>
                <span>Received</span>
                <span>telematics topic</span>
                <span>Coolant / context warnings</span>
                <span>Received via context</span>
                <span>tagged alert streams</span>
                <span>Warning trend</span>
                <span>Derived</span>
                <span>SQLite audit · 10 min</span>
                <span>Area baseline</span>
                <span>Derived</span>
                <span>zone_observations</span>
                <span>Driver density / dwell</span>
                <span>Derived</span>
                <span>context + received observations</span>
                <span>Cargo / setpoint / door / refrigeration</span>
                <span>Not received</span>
                <span>not displayed or claimed</span>
              </div>
            </div>
            <p className="mt-2">
              The Fleet Brief ranks vehicles needing attention and shows the
              received or derived evidence behind each conclusion.
            </p>
            {Object.keys(contexts).length === 0 && (
              <p className="mt-2">No context records received yet.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
