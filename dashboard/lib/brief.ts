export type BriefLevel = "REVIEW" | "WATCH" | "NOMINAL" | "STALE";

export interface BriefReason {
  label: string;
  detail: string;
  source: string;
  derived: boolean;
  timestamp?: string;
}

export interface AttentionItem {
  vehicle_id: string;
  level: BriefLevel;
  reasons: BriefReason[];
  metrics: {
    engine_temp_c: number | null;
    coolant_temp_c: number | null;
    rpm: number | null;
    temp_delta_vs_area: number | null;
  };
}

export interface WarningTrendItem {
  bucket: string;
  count: number;
  vehicle_id?: string;
}

export interface AreaBaseline {
  vehicle_id: string;
  cell_id: string;
  sample_count: number;
  distinct_vehicles: number;
  median_engine_temp_c: number | null;
  median_speed_kmh: number | null;
  median_rpm?: number | null;
  current_rpm?: number | null;
  delta_rpm?: number | null;
  prior_warning_count_in_cell?: number;
  current_engine_temp_c: number | null;
  delta_engine_temp_c: number | null;
}

export interface DriverDensity {
  vehicle_id: string;
  warnings: number;
  estimated_km: number;
  warnings_per_km: number;
  peak_window: string | null;
}

export interface GeofenceDwell {
  vehicle_id: string;
  cell_id: string;
  enter: string;
  exit: string;
  dwell_seconds: number;
}

export interface Brief {
  generated_at: string;
  freshness: {
    live: boolean;
    stale_after_seconds: number;
    last_event_time: string | null;
  };
  attention_ranking: AttentionItem[];
  warning_trend: WarningTrendItem[];
  observed_area_baselines: AreaBaseline[];
  driver_behavior_density: DriverDensity[];
  geofence_dwell: GeofenceDwell[];
  provenance: {
    basis: string;
    invented_fields_displayed: number;
    derived_values_labeled?: boolean;
    received_fields: string[];
    derived_fields: string[];
  };
}

export function attentionCount(brief: Brief | null): number {
  if (!brief) return 0;
  return brief.attention_ranking.filter(
    (item) => item.level === "REVIEW" || item.level === "WATCH"
  ).length;
}
