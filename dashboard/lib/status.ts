export const STALE_AFTER_MS = 45_000;

// Alerts is a live operations feed. Nominal and unknown observations belong
// in the durable History record, not in the current warning feed.
export const LIVE_ALERT_SEVERITIES = new Set(["warning"]);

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
      isFresh(alert.timestamp, now) &&
      isFresh(vehicle.last_updated, now),
  );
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
