"use client";

import type { Vehicle } from "../app/page";

const SEVERITY_BORDER: Record<string, string> = {
  normal: "border-green-800",
  warning: "border-yellow-500",
  predicted_breach: "border-orange-500",
  active_breach: "border-red-500",
};

const SEVERITY_TEMP_COLOR: Record<string, string> = {
  normal: "text-green-400",
  warning: "text-yellow-400",
  predicted_breach: "text-orange-400",
  active_breach: "text-red-400",
};

const SEVERITY_LABEL: Record<string, string> = {
  normal: "Normal",
  warning: "Warning",
  predicted_breach: "Predicted Breach",
  active_breach: "ACTIVE BREACH",
};

interface VehicleCardProps {
  vehicle: Vehicle;
  selected?: boolean;
  onClick?: () => void;
}

export default function VehicleCard({
  vehicle: v,
  selected = false,
  onClick,
}: VehicleCardProps) {
  const severity = v.severity ?? "normal";
  const border = SEVERITY_BORDER[severity] ?? SEVERITY_BORDER.normal;
  const tempColor = SEVERITY_TEMP_COLOR[severity] ?? SEVERITY_TEMP_COLOR.normal;
  const isBreaching = severity === "active_breach";

  const deviationStr =
    v.deviation != null
      ? `${v.deviation >= 0 ? "+" : ""}${v.deviation.toFixed(1)}°C`
      : "—";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`
        min-w-[11rem] max-w-[11rem] p-3 rounded-xl border-2 bg-gray-800/80
        flex flex-col gap-1 shrink-0 text-left
        ${border}
        ${selected ? "ring-2 ring-cyan-400" : ""}
        ${isBreaching ? "shadow-lg shadow-red-900/50" : ""}
        hover:bg-gray-800 transition-all duration-500
      `}
    >
      <div className="text-xs font-bold text-white truncate">{v.vehicle_name}</div>
      <div className="text-xs text-gray-400 capitalize">
        {v.cargo_type?.replace(/_/g, " ") ?? "—"}
      </div>

      <div className={`text-2xl font-mono font-bold leading-tight ${tempColor}`}>
        {v.temperature_celsius != null
          ? `${v.temperature_celsius.toFixed(1)}°C`
          : "—"}
      </div>

      <div className="text-xs text-gray-500">
        setpoint <span className="text-gray-300">{v.setpoint_celsius}°C</span>
        &nbsp;·&nbsp;
        <span
          className={v.deviation != null && v.deviation > 1 ? "text-orange-400" : "text-gray-300"}
        >
          {deviationStr}
        </span>
      </div>

      {v.rate_of_change_per_min > 0.1 && (
        <div className="text-xs text-orange-400 font-semibold">
          ↑ {v.rate_of_change_per_min.toFixed(2)} °C/min
        </div>
      )}

      {severity !== "normal" && (
        <div
          className={`text-xs font-bold mt-0.5 ${tempColor} ${
            isBreaching ? "animate-pulse" : ""
          }`}
        >
          {SEVERITY_LABEL[severity]}
        </div>
      )}
    </button>
  );
}
