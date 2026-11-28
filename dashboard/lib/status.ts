export const STALE_AFTER_MS = 45_000;

export function isFresh(timestamp: string | null | undefined, now: number): boolean {
  const ts = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isFinite(ts) && now - ts >= -5_000 && now - ts <= STALE_AFTER_MS;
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
