"use client";

import { useState } from "react";
import type { VehicleContext } from "../app/page";
import type { Brief } from "../lib/brief";
import { attentionCount } from "../lib/brief";
import { contextReasons, summarizeDriverBehavior } from "../lib/context";
import type { ContextsByVehicle } from "../lib/context";
import { isFresh } from "../lib/status";
import {
  formatObservedCell,
  vehicleNameLabel,
  vehicleNumberLabel,
  type VehicleNumbers,
} from "../lib/vehicle";

interface Props {
  brief: Brief | null;
  onSelect: (vehicleId: string) => void;
  contexts?: ContextsByVehicle;
  selectedVehicleId?: string | null;
  vehicleNumbers?: VehicleNumbers;
  now?: number;
}

const LEVEL_COLOR: Record<string, string> = {
  REVIEW: "#f59e0b",
  WATCH: "#eab308",
  NOMINAL: "#22c55e",
  STALE: "#6b7280",
};

const LEVEL_BG: Record<string, string> = {
  REVIEW: "bg-amber-500/20 border-amber-500/40",
  WATCH: "bg-yellow-500/20 border-yellow-500/40",
  NOMINAL: "bg-green-500/15 border-green-500/30",
  STALE: "bg-gray-500/15 border-gray-500/30",
};

const LEVEL_ICON: Record<string, string> = {
  REVIEW: "⚠",
  WATCH: "👁",
  NOMINAL: "✓",
  STALE: "○",
};

function numberText(value: number | null | undefined, suffix = "", digits = 0): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}${suffix}`;
}

function bucketText(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value.slice(11, 16) || value;
  return `${new Date(parsed).toISOString().slice(11, 16)}Z`;
}

function dwellText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

function Delta({ value }: { value: number | null }) {
  if (value == null || !Number.isFinite(value)) {
    return <span className="font-mono text-sm text-gray-500">—</span>;
  }
  const positive = value > 0;
  return (
    <span
      className="font-mono text-lg font-bold"
      style={{ color: positive ? "#f59e0b" : "#22c55e" }}
    >
      {positive ? "+" : ""}{value.toFixed(1)}°C
    </span>
  );
}

function Signal({
  label,
  value,
  tone = "neutral",
  title,
}: {
  label: string;
  value: string;
  tone?: "neutral" | "good" | "warn";
  title?: string;
}) {
  const color =
    tone === "warn"
      ? "text-amber-400"
      : tone === "good"
        ? "text-green-400"
        : "text-[#c7ced8]";
  return (
    <div
      className="rounded-md border border-[#202832] bg-[#111820] px-2 py-1.5"
      title={title}
    >
      <div className="text-[10px] text-gray-500">{label}</div>
      <div className={`mt-0.5 text-xs font-semibold ${color}`}>{value}</div>
    </div>
  );
}

function finiteMetric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function observedNumber(value: unknown, suffix = "", digits = 1): string {
  const number = finiteMetric(value);
  return number == null ? "Not received" : `${number.toFixed(digits)}${suffix}`;
}

function areaCount(hit: number, total: number, suffix = ""): string {
  if (total <= 0) return "Not received";
  return `${hit} of ${total}${suffix}`;
}

function observedBoolean(
  value: unknown,
  yesText: string,
  noText: string,
  warningValue: boolean,
): { value: string; tone: "neutral" | "good" | "warn" } {
  if (value !== true && value !== false) {
    return { value: "Not received", tone: "neutral" };
  }
  const warning = value === warningValue;
  return {
    value: value ? yesText : noText,
    tone: warning ? "warn" : "good",
  };
}

export default function FleetBrief({
  brief,
  onSelect,
  contexts = {},
  selectedVehicleId,
  vehicleNumbers = {},
  now,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const attention = attentionCount(brief);
  // Only show vehicles that need attention (REVIEW or WATCH), not STALE or NOMINAL
  const ranking = (brief?.attention_ranking ?? [])
    .filter((row) => row.level === "REVIEW" || row.level === "WATCH")
    .slice(0, 5);
  const trend = [...(brief?.warning_trend ?? [])]
    .sort((a, b) => a.bucket.localeCompare(b.bucket))
    .slice(-8);
  const maxTrend = Math.max(1, ...trend.map((row) => row.count));
  const totalWarnings = trend.reduce((sum, row) => sum + row.count, 0);
  const area =
    brief?.observed_area_baselines.find((row) => row.delta_engine_temp_c != null) ??
    brief?.observed_area_baselines[0] ??
    null;
  const density = brief?.driver_behavior_density[0] ?? null;
  const dwell = brief?.geofence_dwell[0] ?? null;
  const nowMs = now ?? Date.now();
  const driverArea = summarizeDriverBehavior(contexts, nowMs);
  // Per-vehicle signals appear only for a real selection. Without one, the
  // card is an area summary and never promotes a single received source asset.
  const selectedDriver = selectedVehicleId
    ? contexts[selectedVehicleId]?.["driver-behavior"]
    : undefined;
  const driver: VehicleContext | undefined =
    selectedDriver && isFresh(selectedDriver.timestamp, nowMs)
      ? selectedDriver
      : undefined;
  const driverVehicleId = driver ? selectedVehicleId : null;
  const driverMetrics = driver?.metrics ?? {};
  const driverReasons = driver ? contextReasons("driver-behavior", driverMetrics) : [];
  const driverFresh = Boolean(driver);
  const phone = observedBoolean(driverMetrics.phone_detected, "Phone in hand", "No phone", true);
  const eyes = observedBoolean(driverMetrics.eyes_closed, "Closed", "Open", true);
  const seatbelt = observedBoolean(
    driverMetrics.seatbelt_fastened,
    "Fastened",
    "Not fastened",
    false,
  );
  const contextSpeed = finiteMetric(driverMetrics.speed_kmh);
  const braking = finiteMetric(driverMetrics.longitudinal_acceleration_mps2);
  const lateral = finiteMetric(driverMetrics.lateral_acceleration_mps2);
  const areaSourceList = driverArea.source_asset_ids.join(", ");
  const areaSourcesVisible = driverArea.source_asset_ids.slice(0, 2).join(", ");
  const extraSources = Math.max(0, driverArea.source_asset_ids.length - 2);
  const areaReasonText = driverArea.warning_reasons
    .slice(0, 3)
    .map((entry) => `${entry.label} (${entry.count})`)
    .join(" · ");
  const areaCell = area ? formatObservedCell(area.cell_id) : null;
  const dwellCell = dwell ? formatObservedCell(dwell.cell_id) : null;

  return (
    <section className="rounded-xl border border-[#202832] bg-gradient-to-b from-[#0d1218] to-[#111820] shadow-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-[#202832] bg-[#0a0e14]">
        <div className="flex items-center gap-4">
          <h2 className="text-base font-bold text-white tracking-wide">
            FLEET BRIEF
          </h2>
          {brief && attention > 0 ? (
            <span className="flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/40">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              <span className="text-sm font-semibold text-amber-400">
                {attention} need attention
              </span>
            </span>
          ) : brief ? (
            <span className="flex items-center gap-2 px-3 py-1 rounded-full bg-green-500/15 border border-green-500/30">
              <span className="h-2 w-2 rounded-full bg-green-500" />
              <span className="text-sm font-medium text-green-400">All nominal</span>
            </span>
          ) : (
            <span className="text-sm text-gray-500">Awaiting data...</span>
          )}
          {brief?.freshness.live && (
            <span className="flex items-center gap-2 text-xs text-green-400">
              <span className="h-2 w-2 rounded-full bg-green-500 shadow-[0_0_8px_#22c55e]" />
              LIVE
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="px-4 py-1.5 rounded-lg border border-[#303840] text-sm font-medium text-gray-400 hover:text-white hover:border-gray-500 hover:bg-white/5 transition-all"
        >
          {collapsed ? "Show Details" : "Hide"}
        </button>
      </div>

      {!collapsed && (
        <div className="p-5">
          {/* Main Grid */}
          <div className="grid grid-cols-4 gap-5">

            {/* Attention Ranking */}
            <div className="col-span-1">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                  Needs Attention
                </span>
                {ranking.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[10px] font-bold">
                    {ranking.length} VEHICLES
                  </span>
                )}
              </div>
              {ranking.length ? (
                <div className="space-y-2">
                  {ranking.map((row, index) => (
                    <button
                      key={row.vehicle_id}
                      type="button"
                      onClick={() => onSelect(row.vehicle_id)}
                      className={`flex w-full flex-col gap-2 rounded-lg border px-3 py-3 text-left transition-all hover:scale-[1.02] hover:shadow-md ${LEVEL_BG[row.level] ?? "bg-gray-500/10 border-gray-500/30"}`}
                      title={`Open details for ${vehicleNameLabel(row.vehicle_id, vehicleNumbers)} · received ID ${row.vehicle_id}`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="flex-shrink-0 w-6 h-6 rounded-full bg-amber-500/30 flex items-center justify-center text-xs font-bold text-amber-400">
                          {index + 1}
                        </span>
                        <span className="font-medium text-sm text-[#c7ced8] truncate">
                          {vehicleNameLabel(row.vehicle_id, vehicleNumbers)}
                        </span>
                      </div>
                      {row.metrics.engine_temp_c != null && (
                        <div className="pl-8 flex items-baseline gap-2">
                          <span
                            className="font-mono text-2xl font-bold leading-none"
                            style={{ color: row.metrics.engine_temp_c > 100 ? "#f59e0b" : "#22c55e" }}
                          >
                            {numberText(row.metrics.engine_temp_c, "°C")}
                          </span>
                          <span className="text-[10px] text-[#6b7280]">engine temp</span>
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 text-center">
                  <div className="text-2xl mb-2">✓</div>
                  <div className="text-sm font-medium text-green-400">All vehicles OK</div>
                  <div className="text-xs text-gray-500 mt-1">No immediate attention needed</div>
                </div>
              )}
            </div>

            {/* Warning Trend */}
            <div className="col-span-1">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                  Warning trend · 10 min
                </span>
                {totalWarnings > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 text-xs font-bold">
                    {totalWarnings} total
                  </span>
                )}
              </div>
              <div className="rounded-xl bg-[#0a0e14] border border-[#202832] p-4">
                {trend.length ? (
                  <>
                    <div className="flex h-20 items-end gap-1.5">
                      {trend.map((row, i) => (
                        <div
                          key={`${row.vehicle_id ?? "fleet"}:${row.bucket}`}
                          className="flex-1 rounded-t-md transition-all hover:opacity-80"
                          style={{
                            height: `${Math.max(15, (row.count / maxTrend) * 100)}%`,
                            background: row.count > 0
                              ? `linear-gradient(to top, #f59e0b, #fbbf24)`
                              : '#374151'
                          }}
                          title={`${bucketText(row.bucket)} · ${row.count} warnings`}
                        />
                      ))}
                    </div>
                    <div className="mt-3 flex items-center justify-between text-xs">
                      <span className="text-gray-500">Last 8 intervals</span>
                      <span className="font-mono font-bold text-amber-400">
                        {trend[trend.length - 1]?.count ?? 0} latest
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="h-20 flex items-center justify-center text-sm text-gray-500">
                    No warning data
                  </div>
                )}
              </div>
            </div>

            {/* Observed Area */}
            <div className="col-span-1">
              <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block mb-3">
                Observed Area Baseline
              </span>
              <div className="rounded-xl bg-[#0a0e14] border border-[#202832] p-4 h-[calc(100%-28px)]">
                {area ? (
                  <div className="space-y-3">
                    <div title={areaCell?.detail}>
                      <div className="text-[10px] text-gray-500 mb-1">Grid cell</div>
                      <div className="rounded bg-blue-500/10 px-2 py-1 text-sm font-semibold text-blue-400">
                        {areaCell?.label}
                      </div>
                      <div className="mt-1 text-[10px] text-gray-500">
                        0.02° observed grid · received GPS
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-[10px] text-gray-500 mb-1">Samples</div>
                        <div className="text-xl font-bold text-white">{area.sample_count}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-gray-500 mb-1">Vehicles</div>
                        <div className="text-xl font-bold text-white">{area.distinct_vehicles}</div>
                      </div>
                    </div>
                    <div className="border-t border-[#202832] pt-3">
                      <div className="text-[10px] text-gray-500 mb-1">Engine Temp Delta vs Peers</div>
                      <Delta value={area.delta_engine_temp_c ?? null} />
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center text-sm text-gray-500">
                    No baseline data
                  </div>
                )}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-[#202832] bg-[#0a0e14] px-3 py-2">
                  <div className="text-[10px] text-gray-500">Δ rpm</div>
                  <div className="font-mono text-sm font-bold text-[#c7ced8]">
                    {numberText(area?.delta_rpm ?? null)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#202832] bg-[#0a0e14] px-3 py-2">
                  <div className="text-[10px] text-gray-500">warnings in cell</div>
                  <div className="font-mono text-sm font-bold text-[#c7ced8]">
                    {area?.prior_warning_count_in_cell ?? 0}
                  </div>
                </div>
              </div>
            </div>

            {/* Derived Signals */}
            <div className="col-span-1">
              <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block mb-3">
                Derived Signals
              </span>
              <div className="space-y-3">
                {/* Driver behavior */}
                <div className="rounded-xl bg-[#0a0e14] border border-[#202832] p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-lg">🚗</span>
                      <span className="text-xs font-semibold text-gray-300">Driver behavior</span>
                    </div>
                    {driver ? (
                      <span
                        className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-400"
                        title={`Received ID ${driverVehicleId ?? ""}`}
                      >
                        {vehicleNumberLabel(driverVehicleId ?? "", vehicleNumbers)}
                      </span>
                    ) : (
                      <span
                        className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-gray-400"
                        title="No vehicle selected · aggregated across fresh received context"
                      >
                        Area
                      </span>
                    )}
                  </div>
                  {driver ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold text-gray-400">Driver signals</span>
                        <span className={`text-[10px] ${driverFresh ? "text-green-400" : "text-gray-500"}`}>
                          {driverFresh ? "Live observation" : "Last observation"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Signal label="Phone in hand" value={phone.value} tone={phone.tone} />
                        <Signal label="Eyes" value={eyes.value} tone={eyes.tone} />
                        <Signal label="Seatbelt" value={seatbelt.value} tone={seatbelt.tone} />
                        <Signal
                          label="Context speed"
                          value={observedNumber(contextSpeed, " km/h", 0)}
                          tone={contextSpeed != null && contextSpeed > 80 ? "warn" : "neutral"}
                        />
                        <Signal
                          label="Longitudinal"
                          value={observedNumber(braking, " m/s²", 2)}
                          tone={braking != null && braking < -3 ? "warn" : "neutral"}
                        />
                        <Signal
                          label="Lateral"
                          value={observedNumber(lateral, " m/s²", 2)}
                          tone={lateral != null && Math.abs(lateral) > 3 ? "warn" : "neutral"}
                        />
                      </div>
                      {driverReasons.length > 0 && (
                        <div className="rounded-md border border-amber-500/25 bg-amber-500/5 px-2 py-1.5">
                          <div className="text-[10px] font-semibold text-amber-400">Why attention</div>
                          <div className="mt-0.5 text-[11px] leading-relaxed text-[#c7ced8]">
                            {driverReasons.join(" · ")}
                          </div>
                        </div>
                      )}
                      <div className="text-[10px] text-gray-500">
                        Source {driver.source_asset_id} · received via context
                      </div>
                    </div>
                  ) : driverArea.observations > 0 ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold text-gray-400">Area signals</span>
                        <span className="text-[10px] text-green-400">
                          {driverArea.observations} fresh observations
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Signal
                          label="Phone in hand"
                          value={areaCount(driverArea.phone_in_hand, driverArea.phone_received)}
                          tone={
                            driverArea.phone_received === 0
                              ? "neutral"
                              : driverArea.phone_in_hand > 0
                                ? "warn"
                                : "good"
                          }
                          title="Count across fresh driver-behavior observations"
                        />
                        <Signal
                          label="Eyes closed"
                          value={areaCount(driverArea.eyes_closed, driverArea.eyes_received)}
                          tone={
                            driverArea.eyes_received === 0
                              ? "neutral"
                              : driverArea.eyes_closed > 0
                                ? "warn"
                                : "good"
                          }
                          title="Count across fresh driver-behavior observations"
                        />
                        <Signal
                          label="Seatbelt fastened"
                          value={areaCount(driverArea.seatbelt_fastened, driverArea.seatbelt_received)}
                          tone={
                            driverArea.seatbelt_received === 0
                              ? "neutral"
                              : driverArea.seatbelt_fastened < driverArea.seatbelt_received
                                ? "warn"
                                : "good"
                          }
                          title="Count across fresh driver-behavior observations"
                        />
                        <Signal
                          label="Median speed"
                          value={observedNumber(driverArea.median_speed_kmh, " km/h", 0)}
                          tone={
                            driverArea.median_speed_kmh != null && driverArea.median_speed_kmh > 80
                              ? "warn"
                              : "neutral"
                          }
                          title="Median across fresh driver-behavior observations"
                        />
                        <Signal
                          label="Median longitudinal"
                          value={observedNumber(driverArea.median_longitudinal_acceleration_mps2, " m/s²", 2)}
                          tone={
                            driverArea.median_longitudinal_acceleration_mps2 != null &&
                            driverArea.median_longitudinal_acceleration_mps2 < -3
                              ? "warn"
                              : "neutral"
                          }
                          title="Median across fresh driver-behavior observations"
                        />
                        <Signal
                          label="Median lateral"
                          value={observedNumber(driverArea.median_lateral_acceleration_mps2, " m/s²", 2)}
                          tone={
                            driverArea.median_lateral_acceleration_mps2 != null &&
                            Math.abs(driverArea.median_lateral_acceleration_mps2) > 3
                              ? "warn"
                              : "neutral"
                          }
                          title="Median across fresh driver-behavior observations"
                        />
                      </div>
                      <div
                        className={`rounded-md border px-2 py-1.5 ${
                          driverArea.warnings > 0
                            ? "border-amber-500/25 bg-amber-500/5"
                            : "border-[#202832] bg-[#0d1218]"
                        }`}
                      >
                        <div className="text-[10px] font-semibold text-[#c7ced8]">
                          Warning rules crossed
                        </div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-[#c7ced8]">
                          {driverArea.warnings} of {driverArea.observations} observations
                          {areaReasonText ? ` · ${areaReasonText}` : ""}
                        </div>
                      </div>
                      <div className="text-[10px] text-gray-500" title={areaSourceList}>
                        Source assets: {areaSourcesVisible}
                        {extraSources > 0 ? ` · +${extraSources} more` : ""} · received via context
                      </div>
                      <div className="text-[10px] text-gray-600">
                        {selectedVehicleId
                          ? "No driver context for selected vehicle · showing area"
                          : "No vehicle selected · area-wide summary"}
                      </div>
                    </div>
                  ) : (
                    <div className="text-sm text-gray-500">No fresh driver context received</div>
                  )}
                  {density && (
                    <div className="mt-3 border-t border-[#202832] pt-2">
                      <div className="text-[10px] font-semibold text-gray-400 mb-1.5">Derived density</div>
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-gray-500">Warnings/km</span>
                        <span
                          className="font-mono font-bold"
                          style={{ color: density.warnings_per_km > 1 ? "#f59e0b" : "#22c55e" }}
                        >
                          {numberText(density.warnings_per_km, "", 3)}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-gray-500">Total warnings</span>
                        <span className="text-gray-300">{density.warnings}</span>
                      </div>
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-gray-500">Distance</span>
                        <span className="text-gray-300">{numberText(density.estimated_km, " km", 2)}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Zone Dwell */}
                <div className="rounded-xl bg-[#0a0e14] border border-[#202832] p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-lg">📍</span>
                    <span className="text-xs font-semibold text-gray-300">Zone Dwell Time</span>
                  </div>
                  {dwell ? (
                    <div className="space-y-2">
                      <div className="text-2xl font-bold text-white">
                        {dwellText(dwell.dwell_seconds)}
                      </div>
                      <div className="text-xs text-gray-500" title={dwellCell?.detail}>
                        {dwellCell?.label}
                      </div>
                    </div>
                  ) : (
                    <div className="text-sm text-gray-500">No dwell data</div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="mt-4 pt-3 border-t border-[#202832] flex items-center justify-between">
            <div className="flex items-center gap-4 text-xs text-gray-500">
              <span className="flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400 text-[9px] font-bold">DERIVED</span>
                from received Condense telemetry and context
              </span>
            </div>
            <div className="text-right text-[10px] text-gray-600">
              <div>No cargo, setpoint, door, route, stop or depot claim</div>
              <div>Vehicle numbers are display aliases for received IDs</div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
