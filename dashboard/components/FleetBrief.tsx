"use client";

import { useState } from "react";
import type { Brief } from "../lib/brief";
import { attentionCount } from "../lib/brief";

interface Props {
  brief: Brief | null;
  onSelect: (vehicleId: string) => void;
}

const LEVEL_COLOR: Record<string, string> = {
  REVIEW: "#d4a72c",
  WATCH: "#d4a72c",
  NOMINAL: "#4f9e78",
  STALE: "#5f6a78",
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
  return `${minutes}m ${rest}s`;
}

function Delta({ value }: { value: number | null }) {
  if (value == null || !Number.isFinite(value)) {
    return <span className="font-mono text-[11px] ui-muted">—</span>;
  }
  const positive = value > 0;
  return (
    <span
      className="font-mono text-[11px]"
      style={{ color: positive ? "#d4a72c" : "#4f9e78" }}
    >
      {positive ? "+" : ""}{value.toFixed(1)}°C
    </span>
  );
}

export default function FleetBrief({ brief, onSelect }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const attention = attentionCount(brief);
  const ranking = brief?.attention_ranking.slice(0, 3) ?? [];
  const trend = [...(brief?.warning_trend ?? [])]
    .sort((a, b) => a.bucket.localeCompare(b.bucket))
    .slice(-8);
  const maxTrend = Math.max(1, ...trend.map((row) => row.count));
  const area =
    brief?.observed_area_baselines.find((row) => row.delta_engine_temp_c != null) ??
    brief?.observed_area_baselines[0] ??
    null;
  const density = brief?.driver_behavior_density[0] ?? null;
  const dwell = brief?.geofence_dwell[0] ?? null;

  return (
    <section className="ui-panel rounded-md px-3 py-2 text-[11px] shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
      <div className="flex items-center gap-3">
        <span className="ui-kicker">Fleet brief</span>
        <span className="ui-muted">
          {brief ? `${attention} need attention` : "awaiting decision engine"}
        </span>
        {brief?.freshness.live && (
          <span className="flex items-center gap-1.5 ui-muted">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#4f9e78" }} />
            live
          </span>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="ui-button ml-auto border-transparent"
        >
          {collapsed ? "Show" : "Hide"}
        </button>
      </div>

      {!collapsed && (
        <>
          <div className="mt-2 grid grid-cols-[1.5fr_1fr_1fr_0.9fr] gap-3 border-t ui-hairline pt-2">
            <div className="min-w-0">
              <div className="ui-kicker mb-1">Attention rank</div>
              {ranking.length ? (
                <div className="space-y-1">
                  {ranking.map((row) => (
                    <button
                      key={row.vehicle_id}
                      type="button"
                      onClick={() => onSelect(row.vehicle_id)}
                      className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-white/[0.03]"
                      title={`Open ${row.vehicle_id}`}
                    >
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: LEVEL_COLOR[row.level] ?? "#5f6a78" }}
                      />
                      <span className="truncate text-[#c7ced8]">{row.vehicle_id}</span>
                      <span className="ui-muted">{row.level}</span>
                      {row.metrics.engine_temp_c != null && (
                        <span className="ml-auto font-mono ui-muted">
                          {numberText(row.metrics.engine_temp_c, "°C")}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="ui-muted">no ranked vehicles yet</div>
              )}
            </div>

            <div className="min-w-0">
              <div className="ui-kicker mb-1">Warning trend · 10 min</div>
              {trend.length ? (
                <div className="flex h-8 items-end gap-1">
                  {trend.map((row) => (
                    <div
                      key={`${row.vehicle_id ?? "fleet"}:${row.bucket}`}
                      className="flex-1 rounded-sm bg-[#d4a72c]/70"
                      style={{ height: `${Math.max(12, (row.count / maxTrend) * 100)}%` }}
                      title={`${bucketText(row.bucket)} · ${row.count}`}
                    />
                  ))}
                </div>
              ) : (
                <div className="ui-muted">no warning buckets</div>
              )}
              <div className="mt-1 font-mono ui-muted">
                {trend.length ? `${trend[trend.length - 1].count} latest` : "—"}
              </div>
            </div>

            <div className="min-w-0">
              <div className="ui-kicker mb-1">Observed area</div>
              <div className="font-mono text-[#c7ced8]">{area?.cell_id ?? "—"}</div>
              <div className="mt-0.5 ui-muted">
                {area ? `${area.sample_count} samples · ${area.distinct_vehicles} vehicles` : "no prior samples"}
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="ui-muted">Δ engine</span>
                <Delta value={area?.delta_engine_temp_c ?? null} />
              </div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <span className="ui-muted">Δ rpm</span>
                <span className="font-mono text-[11px] text-[#c7ced8]">
                  {numberText(area?.delta_rpm ?? null)}
                </span>
              </div>
              <div className="mt-0.5 ui-muted">
                {area?.prior_warning_count_in_cell ?? 0} warnings in cell
              </div>
            </div>

            <div className="min-w-0">
              <div className="ui-kicker mb-1">Derived signals</div>
              <div className="ui-muted">
                driver-behaviour · {density ? numberText(density.warnings_per_km, "/km", 3) : "—"}
              </div>
              <div className="ui-muted">
                zone dwell · {dwell ? dwellText(dwell.dwell_seconds) : "—"}
              </div>
            </div>
          </div>

          <div className="mt-2 border-t ui-hairline pt-1.5 text-[10px] ui-muted">
            Derived from received Condense telemetry and context. No cargo, setpoint, door,
            route, stop or depot claim.
          </div>
        </>
      )}
    </section>
  );
}
