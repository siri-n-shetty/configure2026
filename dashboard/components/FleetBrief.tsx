"use client";

import { useState } from "react";
import type { VehicleContext } from "../app/page";
import type { Brief } from "../lib/brief";
import { attentionCount } from "../lib/brief";
import {
  contextReasons,
  summarizeDriverBehavior,
  type ContextsByVehicle,
} from "../lib/context";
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

function numberText(value: number | null | undefined, suffix = "", digits = 0): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}${suffix}`;
}

function bucketText(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value.slice(11, 16) || value;
  return new Date(parsed).toISOString().slice(11, 16);
}

function dwellText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

function finiteMetric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function observedNumber(value: unknown, suffix = "", digits = 1): string {
  const number = finiteMetric(value);
  return number == null ? "Not received" : `${number.toFixed(digits)}${suffix}`;
}

function observedBoolean(
  value: unknown,
  yesText: string,
  noText: string,
  warningValue: boolean,
): { value: string; tone: Tone } {
  if (value !== true && value !== false) {
    return { value: "Not received", tone: "neutral" };
  }
  return {
    value: value ? yesText : noText,
    tone: value === warningValue ? "warn" : "good",
  };
}

function areaCount(hit: number, total: number): string {
  return total > 0 ? `${hit} of ${total}` : "Not received";
}

type Tone = "neutral" | "good" | "warn";

function toneClass(tone: Tone): string {
  return tone === "warn"
    ? "text-amber-400"
    : tone === "good"
      ? "text-green-400"
      : "text-[#c7ced8]";
}

function DriverRow({ label, value, tone = "neutral" }: { label: string; value: string; tone?: Tone }) {
  return (
    <>
      <span className="text-gray-500">{label}</span>
      <span className={`truncate text-right font-mono ${toneClass(tone)}`} title={value}>
        {value}
      </span>
    </>
  );
}

export default function FleetBrief({
  brief,
  onSelect,
  contexts = {},
  selectedVehicleId,
  vehicleNumbers = {},
  now,
}: Props) {
  const [collapsed, setCollapsed] = useState(true);
  const attention = attentionCount(brief);

  // Only REVIEW/WATCH vehicles.
  const ranking = (brief?.attention_ranking ?? [])
    .filter((row) => row.level === "REVIEW" || row.level === "WATCH")
    .slice(0, 3);

  // Group warning_trend by bucket for fleet-wide totals.
  const trendByBucket = new Map<string, number>();
  for (const row of brief?.warning_trend ?? []) {
    trendByBucket.set(row.bucket, (trendByBucket.get(row.bucket) ?? 0) + row.count);
  }
  const trend = [...trendByBucket.entries()]
    .map(([bucket, count]) => ({ bucket, count }))
    .sort((a, b) => a.bucket.localeCompare(b.bucket))
    .slice(-8);
  const maxTrend = Math.max(1, ...trend.map((row) => row.count));
  const totalWarnings = trend.reduce((sum, row) => sum + row.count, 0);

  const area = brief?.observed_area_baselines.find((row) => row.delta_engine_temp_c != null) ?? brief?.observed_area_baselines[0] ?? null;
  const density = brief?.driver_behavior_density[0] ?? null;
  const dwell = brief?.geofence_dwell[0] ?? null;
  const areaCell = area ? formatObservedCell(area.cell_id) : null;
  const dwellCell = dwell ? formatObservedCell(dwell.cell_id) : null;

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
    .slice(0, 2)
    .map((entry) => `${entry.label} (${entry.count})`)
    .join(" · ");

  return (
    <section className="rounded-lg border border-[#202832] bg-[#0d1218]/95 backdrop-blur-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#202832]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-bold text-white">Fleet Brief</span>
          {brief && attention > 0 ? (
            <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-xs font-semibold text-amber-400">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              {attention} need attention
            </span>
          ) : brief ? (
            <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-green-500/15 border border-green-500/30 text-xs text-green-400">
              <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
              All nominal
            </span>
          ) : null}
          {brief?.freshness.live && (
            <span className="flex items-center gap-1 text-[10px] text-green-400">
              <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
              Live
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="px-3 py-1 rounded border border-[#303840] text-xs text-gray-400 hover:text-white hover:bg-white/5 transition-all"
        >
          {collapsed ? "Show" : "Hide"}
        </button>
      </div>

      {!collapsed && (
        <div className="max-h-[45vh] overflow-y-auto p-4">
          {/* Horizontal layout */}
          <div className="fleet-brief-grid">

            {/* Attention List */}
            <div className="min-w-0">
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-2">
                Needs attention
              </div>
              {ranking.length > 0 ? (
                <div className="space-y-1.5">
                  {ranking.map((row, i) => (
                    <button
                      key={row.vehicle_id}
                      onClick={() => onSelect(row.vehicle_id)}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 transition-all text-left"
                      title={`Open details for ${vehicleNameLabel(row.vehicle_id, vehicleNumbers)} · received ID ${row.vehicle_id}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded-full bg-amber-500/30 flex items-center justify-center text-[10px] font-bold text-amber-400 shrink-0">
                          {i + 1}
                        </span>
                        <span className="text-xs text-white truncate">
                          {vehicleNameLabel(row.vehicle_id, vehicleNumbers)}
                        </span>
                      </div>
                      <span className={`text-sm font-mono font-bold shrink-0 ${(row.metrics.engine_temp_c ?? 0) > 100 ? "text-amber-400" : "text-green-400"}`}>
                        {numberText(row.metrics.engine_temp_c, "°C", 0)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-green-400 py-2">✓ All OK</div>
              )}
            </div>

            {/* Warning Trend */}
            <div className="min-w-0">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Trend</span>
                <span className="text-[10px] font-mono text-amber-400">{totalWarnings} total</span>
              </div>
              <div className="flex h-16 items-end gap-0.5">
                {trend.map((row) => (
                  <div
                    key={row.bucket}
                    className="flex-1 rounded-t bg-amber-500/70 hover:bg-amber-400 transition-colors"
                    style={{ height: `${Math.max(8, (row.count / maxTrend) * 100)}%` }}
                    title={`${bucketText(row.bucket)} · ${row.count}`}
                  />
                ))}
              </div>
              <div className="text-[10px] text-gray-500 mt-1">{trend[trend.length - 1]?.count ?? 0} latest</div>
            </div>

            {/* Area Baseline */}
            <div className="min-w-0">
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-2">Area baseline</div>
              {area ? (
                <div className="space-y-1">
                  <div className="text-[10px] text-gray-500">
                    {area.sample_count} samples · {area.distinct_vehicles} vehicles
                  </div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-[10px] text-gray-500">Δ temp</span>
                    <span className={`text-lg font-mono font-bold ${(area.delta_engine_temp_c ?? 0) > 0 ? "text-amber-400" : "text-green-400"}`}>
                      {area.delta_engine_temp_c != null ? `${area.delta_engine_temp_c > 0 ? "+" : ""}${area.delta_engine_temp_c.toFixed(1)}°C` : "—"}
                    </span>
                  </div>
                  <div className="text-[9px] text-gray-600 truncate" title={areaCell?.detail}>
                    {areaCell?.label}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-gray-500">No data</div>
              )}
            </div>

            {/* Driver Behavior */}
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">
                  Driver behavior
                </span>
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
                    title="No vehicle selected · aggregate across fresh received context"
                  >
                    Area
                  </span>
                )}
              </div>
              {driver ? (
                <div className="space-y-1">
                  <div className="text-[10px] text-green-400">Live observation · driver signals</div>
                  <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[10px]">
                    <DriverRow label="Phone" value={phone.value} tone={phone.tone} />
                    <DriverRow label="Eyes" value={eyes.value} tone={eyes.tone} />
                    <DriverRow label="Seatbelt" value={seatbelt.value} tone={seatbelt.tone} />
                    <DriverRow
                      label="Speed"
                      value={observedNumber(contextSpeed, " km/h", 0)}
                      tone={contextSpeed != null && contextSpeed > 80 ? "warn" : "neutral"}
                    />
                    <DriverRow
                      label="Long."
                      value={observedNumber(braking, " m/s²", 2)}
                      tone={braking != null && braking < -3 ? "warn" : "neutral"}
                    />
                    <DriverRow
                      label="Lateral"
                      value={observedNumber(lateral, " m/s²", 2)}
                      tone={lateral != null && Math.abs(lateral) > 3 ? "warn" : "neutral"}
                    />
                  </div>
                  {driverReasons.length > 0 && (
                    <div className="text-[9px] text-amber-400" title={driverReasons.join(" · ")}>
                      {driverReasons[0]}
                    </div>
                  )}
                  <div className="truncate text-[9px] text-gray-600" title={`Source ${driver.source_asset_id}`}>
                    Source {driver.source_asset_id}
                  </div>
                </div>
              ) : driverArea.observations > 0 ? (
                <div className="space-y-1">
                  <div className="text-[10px] text-green-400">
                    Area signals · {driverArea.observations} observations
                  </div>
                  <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[10px]">
                    <DriverRow
                      label="Phone"
                      value={areaCount(driverArea.phone_in_hand, driverArea.phone_received)}
                      tone={driverArea.phone_in_hand > 0 ? "warn" : "good"}
                    />
                    <DriverRow
                      label="Eyes closed"
                      value={areaCount(driverArea.eyes_closed, driverArea.eyes_received)}
                      tone={driverArea.eyes_closed > 0 ? "warn" : "good"}
                    />
                    <DriverRow
                      label="Seatbelt"
                      value={areaCount(driverArea.seatbelt_fastened, driverArea.seatbelt_received)}
                      tone={driverArea.seatbelt_fastened < driverArea.seatbelt_received ? "warn" : "good"}
                    />
                    <DriverRow
                      label="Median speed"
                      value={observedNumber(driverArea.median_speed_kmh, " km/h", 0)}
                      tone={driverArea.median_speed_kmh != null && driverArea.median_speed_kmh > 80 ? "warn" : "neutral"}
                    />
                    <DriverRow
                      label="Median long."
                      value={observedNumber(driverArea.median_longitudinal_acceleration_mps2, " m/s²", 2)}
                      tone={driverArea.median_longitudinal_acceleration_mps2 != null && driverArea.median_longitudinal_acceleration_mps2 < -3 ? "warn" : "neutral"}
                    />
                    <DriverRow
                      label="Median lat."
                      value={observedNumber(driverArea.median_lateral_acceleration_mps2, " m/s²", 2)}
                      tone={driverArea.median_lateral_acceleration_mps2 != null && Math.abs(driverArea.median_lateral_acceleration_mps2) > 3 ? "warn" : "neutral"}
                    />
                  </div>
                  <div
                    className={`text-[9px] ${driverArea.warnings > 0 ? "text-amber-400" : "text-gray-500"}`}
                    title={`${driverArea.warnings} of ${driverArea.observations} fresh observations crossed a warning rule${areaReasonText ? ` · ${areaReasonText}` : ""}`}
                  >
                    {driverArea.warnings}/{driverArea.observations} warning observations
                  </div>
                  <div className="truncate text-[9px] text-gray-600" title={areaSourceList}>
                    Sources: {areaSourcesVisible}{extraSources > 0 ? ` +${extraSources}` : ""}
                  </div>
                  <div className="text-[9px] text-gray-600">
                    {selectedVehicleId ? "No driver context for selection · area" : "No vehicle selected · area-wide"}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-gray-500">No data</div>
              )}

              {density && (
                <div className="mt-2 border-t border-[#202832] pt-2 text-[10px] text-gray-500">
                  <div className="flex items-baseline justify-between">
                    <span>Derived density</span>
                    <span className={`font-mono font-bold ${density.warnings_per_km > 1 ? "text-amber-400" : "text-green-400"}`}>
                      {numberText(density.warnings_per_km, "", 2)}/km
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span>Warnings</span>
                    <span className="font-mono text-gray-300">{density.warnings}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Zone Dwell */}
            <div className="min-w-0">
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-2">Dwell</div>
              {dwell ? (
                <div>
                  <div className="text-lg font-mono font-bold text-white">{dwellText(dwell.dwell_seconds)}</div>
                  <div className="text-[9px] text-gray-600 truncate" title={dwellCell?.detail}>
                    {dwellCell?.label}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-gray-500">—</div>
              )}
            </div>
          </div>

          <div className="mt-3 pt-2 border-t border-[#202832] text-[9px] text-gray-600">
            Derived from received telemetry and context · Vehicle numbers are display aliases for received IDs · No cargo, route or depot claim
          </div>
        </div>
      )}
    </section>
  );
}
