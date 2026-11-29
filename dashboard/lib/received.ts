import type { Alert, Vehicle, VehicleContext } from "../app/page";
import { CONTEXT_KIND_ORDER, contextSummary } from "./context";
import { isFresh } from "./status";

export function displayReceivedVehicle(vehicle: Vehicle, contexts: Record<string, VehicleContext>, now: number, connected: boolean): Vehicle {
  if (!connected || !isFresh(vehicle.last_updated, now)) return { ...vehicle, severity: "unknown" };
  const warning = Object.values(contexts).find((item) => item.severity === "warning" && isFresh(item.timestamp, now));
  return { ...vehicle, severity: warning ? "warning" : "normal", cause: warning?.message ?? "" };
}

/** One card per context kind with fresh warnings - easier to read than merged cards. */
export function receivedWarnings(vehicles: Vehicle[], contexts: Record<string, Record<string, VehicleContext>>, now: number): Alert[] {
  return vehicles.flatMap((vehicle) => {
    if (vehicle.severity !== "warning" || !isFresh(vehicle.last_updated, now)) return [];
    const items = CONTEXT_KIND_ORDER.map((kind) => contexts[vehicle.vehicle_id]?.[kind] ?? vehicle.contexts?.[kind])
      .filter((item): item is VehicleContext => Boolean(item && item.severity === "warning" && isFresh(item.timestamp, now)));
    if (!items.length) return [];
    
    // Return separate card for each context kind instead of merging
    return items.map((item) => ({
      alert_id: `attention:${vehicle.vehicle_id}:${item.context_kind}`,
      vehicle_id: vehicle.vehicle_id, 
      vehicle_name: vehicle.vehicle_name,
      timestamp: item.timestamp, 
      updated_at: vehicle.last_updated ?? undefined,
      severity: "warning" as const, 
      message: contextSummary(item),
      source: "coldchain-context-v7", 
      context_kind: item.context_kind,
      source_asset_id: item.source_asset_id,
      metrics: item.metrics,
    }));
  });
}
