import type { Alert, AuditEvent, TelemetrySample, Vehicle, VehicleContext } from "../app/page";
import type { Brief } from "./brief";

/** One recorded state of received events. No Kafka connection is involved. */
export interface ReplayFrame {
  t: string;
  vehicles: Vehicle[];
  contexts: Record<string, Record<string, VehicleContext>>;
  audit: AuditEvent[];
  history: Record<string, TelemetrySample[]>;
  brief: Brief;
}

export interface ReplaySession {
  id: string;
  label: string;
  note: string;
  recorded_at: string;
  window_start: string;
  window_end: string;
  vehicle_ids: string[];
  frames: ReplayFrame[];
}

export const REPLAY_URL = "/replay/received-session.json";

export function isReplaySession(value: unknown): value is ReplaySession {
  if (!value || typeof value !== "object") return false;
  const session = value as Partial<ReplaySession>;
  return (
    typeof session.id === "string" &&
    Array.isArray(session.frames) &&
    session.frames.length > 0 &&
    session.frames.every((frame) => Boolean(frame?.t && Array.isArray(frame?.vehicles)))
  );
}

/** Alerts are derived from fresh warnings; a static session never ships them. */
export function replayAlerts(): Alert[] {
  return [];
}
