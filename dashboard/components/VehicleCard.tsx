"use client";

import type { Vehicle } from "../app/page";

export default function VehicleCard({ vehicle: v, onClick }: { vehicle: Vehicle; onClick?: () => void }) {
  const state =
    v.severity === "warning"
      ? "warning"
      : v.severity === "unknown"
        ? "unknown"
        : "normal";
  const color =
    state === "warning"
      ? "#d4a72c"
      : state === "unknown"
        ? "#8b95a3"
        : "#4f9e78";
  const engineTemp = v.engine_temp_c ?? v.temperature_celsius;

  return (
    <div
      onClick={onClick}
      className={`min-w-[11rem] max-w-[11rem] rounded-lg border ui-hairline bg-[#0d1218] p-2.5 ${
        onClick ? "cursor-pointer hover:border-[#39434f]" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium text-[#e6eaf0]">{v.vehicle_name}</span>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} />
      </div>
      <div className="ui-kicker mt-1">Received telematics</div>

      <div className="mt-2 font-mono text-xl text-[#e6eaf0]" style={{ color }}>
        {engineTemp != null ? `${engineTemp.toFixed(1)}°C` : "—"}
      </div>
      <div className="text-[10px] ui-muted">engine temperature</div>

      <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 border-t ui-hairline pt-2 text-[10px] ui-muted">
        <span>Speed</span>
        <span className="text-right font-mono text-[#c7ced8]">
          {v.speed_kmh != null ? `${v.speed_kmh.toFixed(0)} km/h` : "—"}
        </span>
        <span>Fuel</span>
        <span className="text-right font-mono text-[#c7ced8]">
          {v.fuel_level_pct != null ? `${v.fuel_level_pct.toFixed(0)}%` : "—"}
        </span>
        <span>Ignition</span>
        <span className="text-right capitalize text-[#c7ced8]">{v.ignition ?? "—"}</span>
      </div>
    </div>
  );
}
