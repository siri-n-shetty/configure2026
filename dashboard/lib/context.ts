export interface ContextItem {
  timestamp: string;
  context_kind: string;
  source_asset_id: string;
  message: string;
  severity: string;
  metrics: Record<string, unknown>;
  correlation_method?: string;
  correlation_slot?: number | null;
  correlation_slot_count?: number;
}

export type ContextMap = Record<string, ContextItem>;
export type ContextsByVehicle = Record<string, ContextMap>;

export const CONTEXT_KIND_ORDER = [
  "vehicle-health",
  "driver-behavior",
  "geofence",
  "logistics",
] as const;

export const CONTEXT_KIND_LABEL: Record<string, string> = {
  "vehicle-health": "Vehicle health",
  "driver-behavior": "Driver & safety",
  geofence: "Observed zone",
  logistics: "Shipment context",
};

/** Optional demo slot calculation: never assume a fixed fleet size. */
export function simulatorSlot(assetId: string | null | undefined, fleetSize?: number): number | null {
  if (!fleetSize || !Number.isInteger(fleetSize) || fleetSize < 1) return null;
  const match = /(?:^|\D)(\d+)$/.exec(String(assetId ?? ""));
  if (!match) return null;
  return ((Number(match[1]) - 1) % fleetSize) + 1;
}

export function contextMappingLine(assetId: string, vehicleName: string, context?: ContextItem): string {
  if (context?.correlation_method === "matching_vehicle_id") {
    return `Source asset ${assetId} · matching reported vehicle ID → ${vehicleName}`;
  }
  if (context?.correlation_method === "unassociated_source_asset") {
    return `Independent source asset ${assetId} · no fleet association`;
  }
  const slot = context?.correlation_slot;
  const count = context?.correlation_slot_count;
  return slot && count
    ? `Condense simulator asset ${assetId} · demo slot ${slot}/${count} → ${vehicleName}`
    : `Condense simulator asset ${assetId} · demo association → ${vehicleName}`;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Mirror of the Condense context rules so the UI can explain every badge. */
export function contextReasons(kind: string, metrics: Record<string, unknown>): string[] {
  const reasons: string[] = [];

  if (kind === "vehicle-health") {
    const dtc = finite(metrics.dtc_count);
    const engine = finite(metrics.engine_temp_c);
    const coolant = finite(metrics.coolant_temp_c);
    const oil = finite(metrics.oil_pressure_psi);
    const battery = finite(metrics.battery_voltage);
    const level = finite(metrics.coolant_level_pct);

    if (dtc != null && dtc > 0) reasons.push(`${dtc} diagnostic code${dtc === 1 ? "" : "s"}`);
    if (engine != null && engine >= 100) reasons.push(`engine ${engine}°C ≥ 100°C`);
    if (coolant != null && coolant >= 105) reasons.push(`coolant ${coolant}°C ≥ 105°C`);
    if (oil != null && oil < 25) reasons.push(`oil ${oil} psi < 25 psi`);
    if (battery != null && battery < 12.2) reasons.push(`battery ${battery} V < 12.2 V`);
    if (level != null && level < 60) reasons.push(`coolant level ${level}% < 60%`);
  }

  if (kind === "driver-behavior") {
    const speed = finite(metrics.speed_kmh);
    const brake = finite(metrics.longitudinal_acceleration_mps2);
    const lateral = finite(metrics.lateral_acceleration_mps2);

    if (speed != null && speed > 80) reasons.push(`speed ${speed} km/h > 80 km/h`);
    if (brake != null && brake < -3) reasons.push(`hard braking ${brake} m/s²`);
    if (lateral != null && Math.abs(lateral) > 3) reasons.push(`sharp turn ${lateral} m/s²`);
    if (metrics.seatbelt_fastened === false) reasons.push("seatbelt not detected");
    if (metrics.phone_detected === true) reasons.push("phone use detected");
    if (metrics.eyes_closed === true) reasons.push("eyes closed detected");
  }

  if (kind === "geofence" && metrics.transition === "enter") {
    const zone = metrics.zone_id ?? "observed zone";
    const previous = metrics.previous_zone_id;
    reasons.push(previous ? `${zone} after ${previous}` : `entered ${zone}`);
  }

  return reasons;
}

export function isAttention(item: ContextItem): boolean {
  return item.severity === "warning";
}

export function shipmentPriority(item?: ContextItem | null): string | null {
  const raw = item?.metrics?.delivery_priority;
  if (raw == null) return null;
  const text = String(raw);
  const lower = text.toLowerCase();
  if (/urgent|critical|high/.test(lower)) return "High priority";
  if (/medium|standard|normal/.test(lower)) return "Standard priority";
  if (/low/.test(lower)) return "Low priority";
  return `Priority ${text}`;
}

export function shipmentDetail(item?: ContextItem | null): string | null {
  if (!item) return null;
  const parts: string[] = [];
  const priority = shipmentPriority(item);
  const packages = finite(item.metrics.package_count);
  const weight = finite(item.metrics.total_weight_kg);

  if (priority) parts.push(priority);
  if (packages != null) parts.push(`${packages} package${packages === 1 ? "" : "s"}`);
  if (weight != null) parts.push(`${weight} kg`);
  return parts.length ? parts.join(" · ") : null;
}

/** Short explanation used in context cards and the audit history view. */
export function contextSummary(item: ContextItem): string {
  const kind = item.context_kind;
  const reasons = contextReasons(kind, item.metrics);

  if (isAttention(item) && reasons.length) return reasons.join(" · ");
  if (kind === "logistics") return shipmentDetail(item) ?? "Shipment details received";
  if (kind === "geofence") {
    return item.metrics.zone_id ? `Observed zone ${item.metrics.zone_id}` : "Position observed";
  }
  return reasons.length ? reasons.join(" · ") : "No warning thresholds crossed";
}

export function contextNominalNote(kind: string): string {
  if (kind === "logistics") return "Informational stream; no warning threshold defined.";
  if (kind === "geofence") return "Zone unchanged since the last observation.";
  return "No warning threshold crossed.";
}
