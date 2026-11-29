/** Cargo display name only; raw cargo type and simulation provenance stay intact. */
export function cargoLabel(value: string | null | undefined): string {
  return value?.replace(/^synthetic[_\s-]+/i, "").replace(/_/g, " ").trim() || "—";
}
