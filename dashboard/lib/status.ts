export const STALE_AFTER_MS = 45_000;

// Alerts is a live operations feed. Normal recovers and unknown legacy
// payloads belong in the durable History/Incidents/Docs record instead.
export const LIVE_ALERT_SEVERITIES = new Set([
  "warning",
  "predicted_breach",
  "active_breach",
  "cold_breach",
  "recovering",
]);

export function isFresh(timestamp: string | null | undefined, now: number): boolean {
  const ts = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(ts) && now - ts >= -5_000 && now - ts <= STALE_AFTER_MS;
}

export function isLiveAlert(
  alert: { timestamp?: string | null; severity: string },
  vehicle: { last_updated: string | null; severity: string } | undefined,
  now: number,
): boolean {
  return Boolean(
    vehicle &&
      LIVE_ALERT_SEVERITIES.has(alert.severity) &&
      vehicle.severity === alert.severity &&
      isFresh(vehicle.last_updated, now),
  );
}

export function mergeLatest<T>(existing: T[], incoming: T[], identity: (item: T) => string,
  timestamp: (item: T) => string | null | undefined, rank: (item: T) => number = () => 0): T[] {
  const rows = new Map(existing.map((item) => [identity(item), item]));
  for (const item of incoming) {
    const previous = rows.get(identity(item));
    const nextTime = Date.parse(timestamp(item) ?? "") || 0;
    const previousTime = previous ? Date.parse(timestamp(previous) ?? "") || 0 : -1;
    if (!previous || nextTime > previousTime || (nextTime === previousTime && rank(item) >= rank(previous))) {
      rows.set(identity(item), item);
    }
  }
  return [...rows.values()];
}

export function canShowAllNormal(
  vehicles: { severity: string; last_updated: string | null }[],
  connected: boolean,
  now: number,
): boolean {
  return connected && vehicles.length > 0 && vehicles.every(
    (v) => v.severity === "normal" && isFresh(v.last_updated, now),
  );
}
