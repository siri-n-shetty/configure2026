"use client";

import type { Vehicle } from "../app/page";

interface Props {
  vehicles: Vehicle[];
  streamLag: number | null; // seconds since last telemetry
  now?: number;
}

function formatLag(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  if (seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
}

export default function FleetKPIStrip({ vehicles, streamLag, now = Date.now() }: Props) {
  const total = vehicles.length;
  const inWarning = vehicles.filter((v) => v.severity === "warning").length;
  const withTemp = vehicles.filter((v) => v.engine_temp_c != null || v.temperature_celsius != null);
  const avgTemp = withTemp.length > 0
    ? withTemp.reduce((sum, v) => sum + (v.engine_temp_c ?? v.temperature_celsius ?? 0), 0) / withTemp.length
    : null;

  const kpis = [
    { label: "Vehicles", value: total.toString(), color: "text-blue-400" },
    { label: "In warning", value: inWarning.toString(), color: inWarning > 0 ? "text-amber-400" : "text-green-400" },
    { label: "Avg engine temp", value: avgTemp != null ? `${avgTemp.toFixed(1)}°C` : "—", color: avgTemp != null && avgTemp > 100 ? "text-amber-400" : "text-[#e6eaf0]" },
    { label: "Stream lag", value: formatLag(streamLag), color: streamLag != null && streamLag > 30 ? "text-amber-400" : "text-green-400" },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Fleet metrics">
      {kpis.map((kpi) => (
        <div
          key={kpi.label}
          className="flex items-baseline gap-2 px-2.5 py-1.5 rounded-md bg-[#111820] border border-[#202832]"
        >
          <span className={`text-xs font-medium font-mono whitespace-nowrap ${kpi.color}`}>
            {kpi.value}
          </span>
          <span className="text-[11px] text-[#a5afbc] whitespace-nowrap">
            {kpi.label}
          </span>
        </div>
      ))}
    </div>
  );
}
