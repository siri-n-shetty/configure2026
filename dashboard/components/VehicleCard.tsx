"use client";

import type { Vehicle } from "../app/page";
import { cargoLabel } from "../lib/labels";

const SEVERITY_BORDER: Record<string, string> = {
  normal:           "border-green-800",
  warning:          "border-yellow-500",
  predicted_breach: "border-orange-500",
  active_breach:    "border-red-500",
  cold_breach:      "border-blue-400",
  recovering:      "border-teal-400",
  unknown:         "border-gray-500",
};

const SEVERITY_TEMP_COLOR: Record<string, string> = {
  normal:           "text-green-400",
  warning:          "text-yellow-400",
  predicted_breach: "text-orange-400",
  active_breach:    "text-red-400",
  cold_breach:      "text-blue-400",
  recovering:      "text-teal-400",
  unknown:         "text-gray-400",
};

const SEVERITY_LABEL: Record<string, string> = {
  normal:           "✓ Within range",
  warning:          "⚠ Rising",
  predicted_breach: "⚠ Breach imminent",
  active_breach:    "🚨 ACTIVE BREACH",
  cold_breach:      "❄️ EXCESSIVE COOLING",
  recovering:      "Recovering — observing safe dwell",
  unknown:         "Unknown / stale telemetry",
};

const CAUSE_LABEL: Record<string, string> = {
  normal_operation:    "",
  refrigeration_failure: "Unconfirmed cooling issue (legacy)",
  suspected_cooling_issue: "Suspected cooling issue",
  door_open:           "Door open",
  excessive_cooling:   "Over-cooled",
};

const BREACH_THRESHOLD = 2.0; // °C above setpoint

export default function VehicleCard({ vehicle: v, onClick }: { vehicle: Vehicle; onClick?: () => void }) {
  const severity    = v.severity ?? "normal";
  const border      = SEVERITY_BORDER[severity]     ?? SEVERITY_BORDER.normal;
  const tempColor   = SEVERITY_TEMP_COLOR[severity] ?? SEVERITY_TEMP_COLOR.normal;
  const isBreaching  = severity === "active_breach";
  const isColdBreach = severity === "cold_breach";

  const deviation = v.deviation ?? 0;
  const rate      = v.rate_of_change_per_min ?? 0;
  const maxAllowed = v.max_allowed_celsius ?? (v.setpoint_celsius + BREACH_THRESHOLD);
  const minAllowed = v.min_allowed_celsius ?? (v.setpoint_celsius - 5.0);

  // ETA to breach: how many minutes at current rate until deviation hits threshold
  const etaMinutes =
    severity === "predicted_breach" && v.trend_ready
      ? v.predicted_breach_minutes
      : null;

  const deviationStr =
    v.deviation != null
      ? `${Math.abs(v.deviation).toFixed(1)}°C ${v.deviation < 0 ? "below" : "above"} target`
      : "—";

  const causeStr = CAUSE_LABEL[v.cause ?? ""] ?? "";

  return (
    <div
      onClick={onClick}
      className={`
        min-w-[12rem] max-w-[12rem] p-3 rounded-xl border-2 bg-gray-800/80
        flex flex-col gap-1 shrink-0
        ${border}
        ${isBreaching ? "shadow-lg shadow-red-900/50" : ""}
        ${isColdBreach ? "shadow-lg shadow-blue-900/50" : ""}
        ${onClick ? "cursor-pointer hover:bg-gray-700/80" : ""}
        transition-all duration-500
      `}
    >
      {/* Name + cargo */}
      <div className="text-xs font-bold text-white truncate">{v.vehicle_name}</div>
      <div className="text-xs text-gray-400 capitalize">
        {cargoLabel(v.cargo_type)}
      </div>
      {v.simulated && <div className="text-[10px] text-blue-300">Synthetic temperature demo</div>}

      {/* Current temperature — big */}
      <div className={`text-2xl font-mono font-bold leading-tight ${tempColor}`}>
        {v.temperature_celsius != null ? `${v.temperature_celsius.toFixed(1)}°C` : "—"}
      </div>

      {/* Target temp + deviation */}
      <div className="text-xs text-gray-500">
        Target <span className="text-gray-300">{v.setpoint_celsius}°C</span>
        {v.deviation != null && (
          <>
            &nbsp;·&nbsp;
            <span className={
              v.temperature_celsius != null && v.temperature_celsius > maxAllowed ? "text-red-400" :
              v.temperature_celsius != null && v.temperature_celsius < minAllowed ? "text-blue-400" :
              deviation > 0.5 ? "text-orange-400" : "text-gray-400"
            }>
              {deviationStr}
            </span>
          </>
        )}
      </div>

      {/* Rising rate */}
      {v.trend_ready && rate > 0.1 && (
        <div className="text-xs text-orange-400 font-semibold">
          ↑ {rate.toFixed(2)} °C/min rising
        </div>
      )}

      {/* ETA to breach (predicted only) */}
      {etaMinutes != null && (
        <div className="text-xs font-bold text-orange-300">
          ⏱ Limit in ~{etaMinutes < 1 ? "<1" : etaMinutes.toFixed(0)} min if trend continues
        </div>
      )}

      {/* Cause (when non-trivial) */}
      {causeStr && severity !== "normal" && (
        <div className="text-xs text-gray-500">{causeStr}</div>
      )}

      {/* Status label */}
      <div
        className={`text-xs font-bold mt-0.5 ${tempColor} ${
          isBreaching ? "animate-pulse" : ""
        }`}
      >
        {SEVERITY_LABEL[severity]}
      </div>
    </div>
  );
}
