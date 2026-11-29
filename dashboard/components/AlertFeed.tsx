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
  contextReasons,
  contextSummary,
  isAttention,
  type ContextsByVehicle,
} from "../lib/context";
import {
  buildVehicleNumbers,
  formatObservedCell,
  vehicleNameLabel,
  type VehicleNumbers,
} from "../lib/vehicle";
import { cleanHistoryMessage, sentenceCase } from "../lib/history";

const SEVERITY_COLOR: Record<string, string> = {
  normal: "#22c55e",
  warning: "#f59e0b",
  unknown: "#6b7280",
};

const SEV_LABEL: Record<string, string> = {
  normal: "✓ Nominal",
  warning: "⚠ Attention",
  unknown: "○ Unknown",
};

type TabKey = "fleet" | "alerts" | "history" | "docs";
type HistoryKind = "received" | "alert" | "context";

const ALL_HISTORY = "__all__";

interface HistoryFact {
  label: string;
  value: string;
}

interface HistoryItem {
  id: string;
  kind: HistoryKind;
  timestamp: string | null;
  badge: string;
  title: string;
  detail: string;
  facts?: HistoryFact[];
  signals?: string[];
  source?: string;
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
  vehicleNumber,
  selected,
  onSelect,
  onHistory,
}: {
  vehicle: Vehicle;
  vehicleNumber?: number;
  selected: boolean;
  onSelect?: (vehicleId: string) => void;
  onHistory?: (vehicleId: string) => void;
}) {
  const color = SEVERITY_COLOR[vehicle.severity] ?? "#6b7280";
  const isWarning = vehicle.severity === "warning";
  const isUnknown = vehicle.severity === "unknown";

  return (
    <div
      className={`rounded-lg border py-3 px-4 mb-2 transition-all ${
        selected
          ? "border-blue-500/50 bg-blue-500/10"
          : isWarning
            ? "border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/10"
            : isUnknown
              ? "border-gray-500/30 bg-gray-500/5 hover:bg-gray-500/10"
              : "border-green-500/20 bg-green-500/5 hover:bg-green-500/8"
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect?.(vehicle.vehicle_id)}
        className="flex w-full items-center justify-between gap-3 text-left"
        title={`Select vehicle ${vehicleNumber ?? vehicle.vehicle_name} · received ID ${vehicle.vehicle_id}`}
      >
        <span className="flex min-w-0 items-center gap-3">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ background: color }}
          />
          <span className="truncate text-sm font-medium text-[#e6eaf0]">
            {vehicleNumber ? vehicleNameLabel(vehicle.vehicle_id, { [vehicle.vehicle_id]: vehicleNumber }) : vehicle.vehicle_name}
          </span>
        </span>
        <span className="shrink-0 font-mono text-sm font-medium" style={{ color }}>
          {(vehicle.engine_temp_c ?? vehicle.temperature_celsius)?.toFixed(1) ?? "—"}°C
        </span>
      </button>

      <div className="mt-2 flex items-center justify-between gap-3 text-xs">
        <span className="truncate text-[#8b95a3]" title={`Received ID ${vehicle.vehicle_id}`}>
          {vehicleNumber ? "Full ID in details" : `ID: ${vehicle.vehicle_id}`}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-medium ${
              isWarning
                ? "bg-amber-500/20 text-amber-400"
                : isUnknown
                  ? "bg-gray-500/20 text-gray-400"
                  : "bg-green-500/20 text-green-400"
            }`}
          >
            {SEV_LABEL[vehicle.severity] ?? "○ Unknown"}
          </span>
          <button
            type="button"
            onClick={() => onHistory?.(vehicle.vehicle_id)}
            className="text-blue-400 hover:text-blue-300 font-medium"
            title={`Open history for ${vehicle.vehicle_name}`}
          >
            History →
          </button>
        </span>
      </div>
    </div>
  );
}

function observationParts(
  message: string | null | undefined,
  sourceAssetId?: string | null,
): string[] {
  return cleanHistoryMessage(message, sourceAssetId)
    .split(/\s*·\s*/)
    .map((part) => sentenceCase(part))
    .filter(Boolean);
}

function alertFacts(metrics: Record<string, unknown> | undefined): HistoryFact[] {
  if (!metrics) return [];
  const facts: HistoryFact[] = [];
  const number = (key: string): number | null =>
    typeof metrics[key] === "number" && Number.isFinite(metrics[key])
      ? (metrics[key] as number)
      : null;

  const speed = number("speed_kmh");
  const engine = number("engine_temp_c");
  const coolant = number("coolant_temp_c");
  const oil = number("oil_pressure_psi");
  const battery = number("battery_voltage");
  const dtc = number("dtc_count");

  if (speed != null) facts.push({ label: "Speed", value: `${speed.toFixed(0)} km/h` });
  if (engine != null) facts.push({ label: "Engine temperature", value: `${engine.toFixed(1)}°C` });
  if (coolant != null) facts.push({ label: "Coolant temperature", value: `${coolant.toFixed(1)}°C` });
  if (oil != null) facts.push({ label: "Oil pressure", value: `${oil.toFixed(0)} psi` });
  if (battery != null) facts.push({ label: "Battery", value: `${battery.toFixed(1)} V` });
  if (dtc != null && dtc > 0) facts.push({ label: "Diagnostic codes", value: String(dtc) });
  if (metrics.phone_detected === true) facts.push({ label: "Phone", value: "Detected" });
  if (metrics.eyes_closed === true) facts.push({ label: "Eyes", value: "Closed" });
  if (metrics.seatbelt_fastened === false) facts.push({ label: "Seatbelt", value: "Not detected" });

  const zoneId = typeof metrics.zone_id === "string" ? metrics.zone_id : null;
  if (zoneId) {
    const zone = formatObservedCell(zoneId).label;
    facts.push({
      label: "Observed zone",
      value: metrics.transition === "enter" ? `Entered ${zone}` : zone,
    });
  }

  return facts;
}

function AlertCard({
  alert,
  vehicleNumber,
  onSelect,
  now,
}: {
  alert: Alert;
  vehicleNumber?: number;
  onSelect?: (vehicleId: string) => void;
  now: number;
}) {
  const isWarning = alert.severity === "warning";
  const vehicleLabel = vehicleNumber
    ? vehicleNameLabel(alert.vehicle_id, { [alert.vehicle_id]: vehicleNumber })
    : alert.vehicle_name;
  const contextLabel = alert.context_kind
    ? CONTEXT_KIND_LABEL[alert.context_kind] ?? sentenceCase(alert.context_kind.replace(/_/g, " "))
    : "Context observation";
  const observations = observationParts(alert.message, alert.source_asset_id);
  const facts = alertFacts(alert.metrics);
  const source = alert.source_asset_id || undefined;

  return (
    <button
      type="button"
      onClick={() => onSelect?.(alert.vehicle_id)}
      className={`w-full rounded-lg border p-3 mb-2 text-left transition-colors ${
        isWarning
          ? "border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/10"
          : "border-[#202832] bg-[#111820] hover:bg-[#151d26]"
      }`}
      title={`Select ${vehicleLabel} · received ID ${alert.vehicle_id}`}
    >
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="px-2 py-1 rounded text-[11px] font-semibold bg-amber-500/15 text-amber-400">
          {isWarning ? "Live warning" : sentenceCase(alert.severity || "Observation")}
        </span>
        <span className="text-xs text-[#8b95a3]" title={alert.timestamp ?? ""}>
          {formatTime(alert.timestamp)} · {relativeTime(alert.timestamp, now)}
        </span>
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-[#e6eaf0] font-medium">
          <span className="text-[#8b95a3]">{vehicleLabel} · </span>
          {contextLabel}
        </span>
      </div>

      <div className="mt-2">
        <div className="mb-1 text-[10px] font-semibold text-[#8b95a3]">Observation</div>
        {observations.length > 0 ? (
          observations.length === 1 ? (
            <div className="text-xs leading-relaxed text-[#c7ced8]">{observations[0]}</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {observations.map((part, index) => (
                <span
                  key={`${index}-${part}`}
                  className="rounded border border-[#202832] bg-[#0d1218] px-2 py-1 text-[11px] text-[#c7ced8]"
                >
                  {part}
                </span>
              ))}
            </div>
          )
        ) : (
          <div className="text-xs leading-relaxed text-[#c7ced8]">Received warning observation</div>
        )}
        {facts.length > 0 && (
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {facts.map((fact) => (
              <div key={fact.label} className="rounded border border-[#202832] bg-[#0d1218] px-2 py-1.5">
                <div className="text-[10px] text-[#8b95a3]">{fact.label}</div>
                <div className="mt-0.5 font-mono text-xs text-[#e6eaf0]">{fact.value}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {source && (
        <div className="mt-2 flex items-center gap-2 border-t border-[#202832] pt-2 text-[11px]">
          <span className="text-[#8b95a3]">Source:</span>
          <span className="font-mono text-[#c7ced8]">{source}</span>
        </div>
      )}
    </button>
  );
}

function HistoryCard({ item, now }: { item: HistoryItem; now: number }) {
  const isWarning = item.severity === "warning";

  return (
    <div className={`rounded-lg border p-3 mb-2 ${
      isWarning
        ? "border-amber-500/30 bg-amber-500/5"
        : "border-[#202832] bg-[#111820]"
    }`}>
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className={`px-2 py-1 rounded text-[11px] font-semibold ${
          item.kind === "received"
            ? "bg-blue-500/15 text-blue-400"
            : item.kind === "alert"
              ? "bg-amber-500/15 text-amber-400"
              : "bg-purple-500/15 text-purple-400"
        }`}>
          {sentenceCase(item.badge)}
        </span>
        <span className="text-xs text-[#8b95a3]" title={item.timestamp ?? ""}>
          {formatTime(item.timestamp)} · {relativeTime(item.timestamp, now)}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-[#e6eaf0] font-medium">
          {item.vehicleName && <span className="text-[#8b95a3]">{item.vehicleName} · </span>}
          {item.title}
        </span>
        {item.temperature != null && (
          <span className="shrink-0 font-mono text-base font-bold text-[#e6eaf0]">
            {item.temperature.toFixed(1)}°C
          </span>
        )}
      </div>
      <div className="mt-2">
        <div className="mb-1 text-[10px] font-semibold text-[#8b95a3]">Observation</div>
        {item.facts && item.facts.length > 0 ? (
          <div className="grid grid-cols-2 gap-1.5">
            {item.facts.map((fact) => (
              <div key={fact.label} className="rounded border border-[#202832] bg-[#0d1218] px-2 py-1.5">
                <div className="text-[10px] text-[#8b95a3]">{fact.label}</div>
                <div className="mt-0.5 font-mono text-xs text-[#e6eaf0]">{fact.value}</div>
              </div>
            ))}
          </div>
        ) : item.signals && item.signals.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {item.signals.map((signal) => (
              <span key={signal} className="rounded border border-[#202832] bg-[#0d1218] px-2 py-1 text-[11px] text-[#c7ced8]">
                {sentenceCase(signal)}
              </span>
            ))}
          </div>
        ) : (
          <div className="text-xs leading-relaxed text-[#c7ced8]">{sentenceCase(item.detail)}</div>
        )}
      </div>
      {item.source && (
        <div className="mt-2 flex items-center gap-2 border-t border-[#202832] pt-2 text-[11px]">
          <span className="text-[#8b95a3]">Source:</span>
          <span className="font-mono text-[#c7ced8]">{item.source}</span>
        </div>
      )}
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
      badge: "Received telemetry",
      title: "Engine temperature reading",
      detail: "Telematics persisted to the audit trail",
      facts: [
        sample.speed_kmh != null ? { label: "Speed", value: `${Math.round(sample.speed_kmh)} km/h` } : null,
        sample.fuel_level_pct != null ? { label: "Fuel", value: `${Math.round(sample.fuel_level_pct)}%` } : null,
        sample.ignition ? { label: "Ignition", value: String(sample.ignition) } : null,
      ].filter((fact): fact is HistoryFact => fact != null),
      severity: sample.severity,
      temperature: temp,
    };
  }

  if (record.kind === "alert") {
    const alert = data as unknown as Alert;
    return {
      ...base,
      kind: "alert",
      badge: "Context warning",
      title: CONTEXT_KIND_LABEL[alert.context_kind ?? ""] ?? "Context observation",
      detail: cleanHistoryMessage(alert.message, alert.source_asset_id) || "Received context observation",
      source: alert.source_asset_id || undefined,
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
      badge: "Context",
      title: CONTEXT_KIND_LABEL[context.context_kind] ?? context.context_kind,
      detail: cleanHistoryMessage(contextSummary(context), context.source_asset_id),
      signals: (contextReasons(context.context_kind, context.metrics ?? {}) ?? [])
        .map((reason) => cleanHistoryMessage(reason, context.source_asset_id))
        .filter(Boolean),
      source: context.source_asset_id || undefined,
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
  const vehicleNumbers = useMemo<VehicleNumbers>(
    () => buildVehicleNumbers(vehicles.map((v) => v.vehicle_id)),
    [vehicles],
  );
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
    const labelFor = (id: string) => vehicleNameLabel(id, vehicleNumbers);

    return audit
      .filter(
        (record) =>
          historyVehicleId === ALL_HISTORY || record.vehicle_id === historyVehicleId,
      )
      .map((record) => {
        const item = auditToHistoryItem(record);
        if (!item) return null;
        item.vehicleName = labelFor(record.vehicle_id);
        return item;
      })
      .filter((item): item is HistoryItem => item != null)
      .sort((a, b) => timestampValue(b.timestamp) - timestampValue(a.timestamp))
      .slice(0, 200);
  }, [audit, historyVehicleId, vehicles, vehicleNumbers]);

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
    { key: "history", label: "History" },
    { key: "docs", label: "Docs" },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Tabs - more prominent */}
      <div className="flex shrink-0 border-b border-[#202832] bg-[#0a0e14]">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={`relative min-w-0 flex-1 py-3.5 text-sm font-medium transition-all ${
              tab === item.key
                ? "text-white bg-[#111820]"
                : "text-[#6b7280] hover:text-[#c7ced8] hover:bg-[#111820]/50"
            }`}
            title={item.label}
          >
            {item.label}
            {!!item.count && item.count > 0 && (
              <span className={`ml-2 px-2 py-0.5 rounded-full text-xs font-bold ${
                item.key === "alerts" && item.count > 0
                  ? "bg-amber-500/30 text-amber-400"
                  : "bg-blue-500/20 text-blue-400"
              }`}>
                {item.count}
              </span>
            )}
            {tab === item.key && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-500" />
            )}
          </button>
        ))}
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-4"
        style={{ overflowAnchor: "none" }}
      >
        {tab === "fleet" && (
          <>
            {canShowAllNormal && (
              <div className="rounded-lg border border-green-500/30 bg-green-500/10 px-4 py-3 text-center mb-4">
                <span className="text-green-400 font-medium">✓ All vehicles nominal</span>
              </div>
            )}
            {vehicles.length === 0 && (
              <p className="py-12 text-center text-sm text-[#6b7280]">
                Waiting for vehicles…
              </p>
            )}
            {vehicles.map((v) => (
              <FleetRow
                key={v.vehicle_id}
                vehicle={v}
                vehicleNumber={vehicleNumbers[v.vehicle_id]}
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
            <div className="rounded-lg border border-blue-500/20 bg-blue-500/5 px-3 py-2 mb-3">
              <p className="text-xs leading-relaxed text-blue-300/90">
                <span className="font-semibold">Live Alerts</span> — Warnings from received datastream fields.
                Nominal and superseded observations are in History.
              </p>
            </div>
            {liveAlerts.length === 0 && (
              <div className="py-12 text-center">
                <div className="text-4xl mb-3">✓</div>
                <p className="text-lg font-medium text-green-400">No active warnings</p>
                <p className="text-sm text-[#6b7280] mt-2">All vehicles are operating normally</p>
              </div>
            )}
            {liveAlerts.map((a, i) => (
              <AlertCard
                key={a.alert_id ?? i}
                alert={a}
                vehicleNumber={vehicleNumbers[a.vehicle_id]}
                onSelect={onSelect}
                now={now}
              />
            ))}
          </>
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
                  <option key={v.vehicle_id} value={v.vehicle_id} title={`Received ID ${v.vehicle_id}`}>
                    {vehicleNameLabel(v.vehicle_id, vehicleNumbers)}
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
