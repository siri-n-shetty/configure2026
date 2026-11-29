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
      ? "text-yellow-400"
      : state === "unknown"
        ? "text-gray-400"
        : "text-green-400";
  const border =
    state === "warning"
      ? "border-yellow-500"
      : state === "unknown"
        ? "border-gray-700"
        : "border-green-800";
  const stateLabel =
    state === "warning"
      ? "⚠ Attention"
      : state === "unknown"
        ? "Unknown / stale"
        : "✓ Nominal";
  const engineTemp = v.engine_temp_c ?? v.temperature_celsius;

  return (
    <div
      onClick={onClick}
      className={`min-w-[12rem] max-w-[12rem] p-3 rounded-xl border-2 bg-gray-800/80 flex flex-col gap-1 shrink-0 ${border} ${onClick ? "cursor-pointer hover:bg-gray-700/80" : ""} transition-all duration-500`}
    >
      <div className="text-xs font-bold text-white truncate">{v.vehicle_name}</div>
      <div className="text-[10px] text-gray-500">Received telematics</div>

      <div className={`text-2xl font-mono font-bold leading-tight ${color}`}>
        {engineTemp != null ? `${engineTemp.toFixed(1)}°C` : "—"}
      </div>
      <div className="text-[10px] text-gray-500">engine temperature</div>

      <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-gray-500">
        <span>Speed</span>
        <span className="text-right font-mono text-gray-300">
          {v.speed_kmh != null ? `${v.speed_kmh.toFixed(0)} km/h` : "—"}
        </span>
        <span>Fuel</span>
        <span className="text-right font-mono text-gray-300">
          {v.fuel_level_pct != null ? `${v.fuel_level_pct.toFixed(0)}%` : "—"}
        </span>
        <span>Ignition</span>
        <span className="text-right capitalize text-gray-300">{v.ignition ?? "—"}</span>
      </div>

      <div className={`text-xs font-bold mt-0.5 ${color}`}>
        {stateLabel}
      </div>
    </div>
  );
}
