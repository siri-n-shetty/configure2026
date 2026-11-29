"use client";

import { useState } from "react";
import type { Brief } from "../lib/brief";
import { attentionCount } from "../lib/brief";

interface Props {
  brief: Brief | null;
  onSelect: (vehicleId: string) => void;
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

export default function FleetBrief({ brief, onSelect }: Props) {
  const [collapsed, setCollapsed] = useState(true);
  const attention = attentionCount(brief);
  
  // Only REVIEW/WATCH vehicles
  const ranking = (brief?.attention_ranking ?? [])
    .filter((row) => row.level === "REVIEW" || row.level === "WATCH")
    .slice(0, 3);
  
  // Group warning_trend by bucket for fleet-wide totals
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
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded-full bg-amber-500/30 flex items-center justify-center text-[10px] font-bold text-amber-400 shrink-0">
                          {i + 1}
                        </span>
                        <span className="text-xs text-white break-all">{row.vehicle_id}</span>
                      </div>
                      <span className={`text-sm font-mono font-bold shrink-0 ${(row.metrics.engine_temp_c ?? 0) > 100 ? "text-amber-400" : "text-green-400"}`}>
                        {numberText(row.metrics.engine_temp_c, "°", 0)}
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
                      {area.delta_engine_temp_c != null ? `${area.delta_engine_temp_c > 0 ? "+" : ""}${area.delta_engine_temp_c.toFixed(1)}°` : "—"}
                    </span>
                  </div>
                  <div className="text-[9px] text-gray-600 font-mono truncate">{area.cell_id}</div>
                </div>
              ) : (
                <div className="text-xs text-gray-500">No data</div>
              )}
            </div>

            {/* Driver Behavior */}
            <div className="min-w-0">
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-2">Driver</div>
              {density ? (
                <div className="space-y-1">
                  <div className="flex items-baseline gap-1">
                    <span className={`text-lg font-mono font-bold ${density.warnings_per_km > 1 ? "text-amber-400" : "text-green-400"}`}>
                      {numberText(density.warnings_per_km, "", 2)}
                    </span>
                    <span className="text-[10px] text-gray-500">/km</span>
                  </div>
                  <div className="text-[10px] text-gray-500">
                    {density.warnings} warnings · {numberText(density.estimated_km, "km", 1)}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-gray-500">No data</div>
              )}
            </div>

            {/* Zone Dwell */}
            <div className="min-w-0">
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-2">Dwell</div>
              {dwell ? (
                <div>
                  <div className="text-lg font-mono font-bold text-white">{dwellText(dwell.dwell_seconds)}</div>
                  <div className="text-[9px] text-gray-600 font-mono truncate">{dwell.cell_id}</div>
                </div>
              ) : (
                <div className="text-xs text-gray-500">—</div>
              )}
            </div>
          </div>

          <div className="mt-3 pt-2 border-t border-[#202832] text-[9px] text-gray-600">
            Derived from received telemetry and context · No cargo, route or depot claim
          </div>
        </div>
      )}
    </section>
  );
}
