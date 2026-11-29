import type { Alert, Vehicle, VehicleContext } from "../app/page";
import { CONTEXT_KIND_ORDER, contextSummary } from "./context";
import { isFresh } from "./status";

export function displayReceivedVehicle(vehicle: Vehicle, contexts: Record<string, VehicleContext>, now: number, connected: boolean): Vehicle {
  if (!connected || !isFresh(vehicle.last_updated, now)) return { ...vehicle, severity: "unknown" };
  const warning = Object.values(contexts).find((item) => item.severity === "warning" && isFresh(item.timestamp, now));
  return { ...vehicle, severity: warning ? "warning" : "normal", cause: warning?.message ?? "" };
}

/** One current attention card per vehicle, supported by fresh context observations. */
export function receivedWarnings(vehicles: Vehicle[], contexts: Record<string, Record<string, VehicleContext>>, now: number): Alert[] {
  return vehicles.flatMap((vehicle) => {
    if (vehicle.severity !== "warning" || !isFresh(vehicle.last_updated, now)) return [];
    const items = CONTEXT_KIND_ORDER.map((kind) => contexts[vehicle.vehicle_id]?.[kind] ?? vehicle.contexts?.[kind])
      .filter((item): item is VehicleContext => Boolean(item && item.severity === "warning" && isFresh(item.timestamp, now)));
    if (!items.length) return [];
    const newest = [...items].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
    return [{
      alert_id: `attention:${vehicle.vehicle_id}:${items.map((item) => item.context_kind).join("+")}`,
      vehicle_id: vehicle.vehicle_id, vehicle_name: vehicle.vehicle_name,
      timestamp: newest.timestamp, updated_at: vehicle.last_updated ?? undefined,
      severity: "warning", message: items.map((item) => contextSummary(item)).join(" · "),
      source: "coldchain-context-v7", context_kind: newest.context_kind,
      source_asset_id: newest.source_asset_id,
    }];
  });
}
