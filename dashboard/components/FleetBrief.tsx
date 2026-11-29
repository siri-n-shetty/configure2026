"use client";

import { useState } from "react";
import type { Brief } from "../lib/brief";
import { attentionCount } from "../lib/brief";

interface Props {
  brief: Brief | null;
  onSelect: (vehicleId: string) => void;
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

export default function FleetBrief({ brief, onSelect }: Props) {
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
                      className={`flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left transition-all hover:scale-[1.02] hover:shadow-md ${LEVEL_BG[row.level] ?? "bg-gray-500/10 border-gray-500/30"}`}
                      title={`Open ${row.vehicle_id} details`}
                    >
                      <span className="flex-shrink-0 w-7 h-7 rounded-full bg-amber-500/30 flex items-center justify-center text-sm font-bold text-amber-400">
                        {index + 1}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-base font-bold text-white mb-0.5">
                          {row.vehicle_id}
                        </div>
                        <span
                          className="text-xs font-bold px-2 py-0.5 rounded inline-flex items-center gap-1"
                          style={{
                            color: LEVEL_COLOR[row.level] ?? "#6b7280",
                            background: `${LEVEL_COLOR[row.level] ?? "#6b7280"}25`
                          }}
                        >
                          {LEVEL_ICON[row.level]} {row.level}
                        </span>
                      </div>
                      {row.metrics.engine_temp_c != null && (
                        <span
                          className="font-mono text-xl font-bold flex-shrink-0"
                          style={{ color: row.metrics.engine_temp_c > 100 ? "#f59e0b" : "#22c55e" }}
                        >
                          {numberText(row.metrics.engine_temp_c, "°C")}
                        </span>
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
                    <div>
                      <div className="text-[10px] text-gray-500 mb-1">Grid Cell</div>
                      <div className="font-mono text-sm text-blue-400 bg-blue-500/10 px-2 py-1 rounded inline-block">
                        {area.cell_id}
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
                {/* Driver Behavior */}
                <div className="rounded-xl bg-[#0a0e14] border border-[#202832] p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-lg">🚗</span>
                    <span className="text-xs font-semibold text-gray-300">Driver Behavior</span>
                  </div>
                  {density ? (
                    <div className="space-y-2">
                      <div className="flex items-baseline justify-between">
                        <span className="text-[10px] text-gray-500">Warnings/km</span>
                        <span
                          className="font-mono text-lg font-bold"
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
                  ) : (
                    <div className="text-sm text-gray-500">No data</div>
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
                      <div className="text-xs text-gray-500">
                        {dwell.cell_id}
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
            <div className="text-[10px] text-gray-600">
              No cargo, setpoint, door, route, stop or depot claim
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
