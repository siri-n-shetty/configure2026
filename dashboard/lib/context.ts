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

export interface DriverAreaSummary {
  observations: number;
  vehicles: number;
  phone_received: number;
  phone_in_hand: number;
  eyes_received: number;
  eyes_closed: number;
  seatbelt_received: number;
  seatbelt_fastened: number;
  warnings: number;
  median_speed_kmh: number | null;
  median_longitudinal_acceleration_mps2: number | null;
  median_lateral_acceleration_mps2: number | null;
  source_asset_ids: string[];
  warning_reasons: { label: string; count: number }[];
}

function freshEnough(timestamp: string, now: number): boolean {
  const ts = Date.parse(timestamp);
  return Number.isFinite(ts) && now - ts >= -5_000 && now - ts <= 45_000;
}

function medianOf(values: number[]): number | null {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Area-wide view of the received driver-behavior stream. It never picks a
 * representative vehicle: every current observation contributes equally, and
 * booleans are reported as counts rather than as one driver's state.
 */
export function summarizeDriverBehavior(
  contexts: ContextsByVehicle,
  now: number = Date.now(),
): DriverAreaSummary {
  const rows: ContextItem[] = [];
  for (const map of Object.values(contexts)) {
    const item = map?.["driver-behavior"];
    if (
      item?.context_kind === "driver-behavior" &&
      freshEnough(item.timestamp, now)
    ) {
      rows.push(item);
    }
  }

  const empty: DriverAreaSummary = {
    observations: 0,
    vehicles: 0,
    phone_received: 0,
    phone_in_hand: 0,
    eyes_received: 0,
    eyes_closed: 0,
    seatbelt_received: 0,
    seatbelt_fastened: 0,
    warnings: 0,
    median_speed_kmh: null,
    median_longitudinal_acceleration_mps2: null,
    median_lateral_acceleration_mps2: null,
    source_asset_ids: [],
    warning_reasons: [],
  };
  if (!rows.length) return empty;

  const reasonCounts = new Map<string, number>();
  for (const row of rows) {
    if (!isAttention(row)) continue;
    for (const reason of contextReasons("driver-behavior", row.metrics ?? {})) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }

  return {
    observations: rows.length,
    vehicles: rows.length,
    phone_received: rows.filter((row) => typeof row.metrics?.phone_detected === "boolean").length,
    phone_in_hand: rows.filter((row) => row.metrics?.phone_detected === true).length,
    eyes_received: rows.filter((row) => typeof row.metrics?.eyes_closed === "boolean").length,
    eyes_closed: rows.filter((row) => row.metrics?.eyes_closed === true).length,
    seatbelt_received: rows.filter((row) => typeof row.metrics?.seatbelt_fastened === "boolean").length,
    seatbelt_fastened: rows.filter((row) => row.metrics?.seatbelt_fastened === true).length,
    warnings: rows.filter(isAttention).length,
    median_speed_kmh: medianOf(rows.map((row) => finite(row.metrics?.speed_kmh) ?? NaN)),
    median_longitudinal_acceleration_mps2: medianOf(
      rows.map((row) => finite(row.metrics?.longitudinal_acceleration_mps2) ?? NaN),
    ),
    median_lateral_acceleration_mps2: medianOf(
      rows.map((row) => finite(row.metrics?.lateral_acceleration_mps2) ?? NaN),
    ),
    source_asset_ids: Array.from(
      new Set(rows.map((row) => row.source_asset_id).filter(Boolean)),
    ).sort(),
    warning_reasons: Array.from(reasonCounts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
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
