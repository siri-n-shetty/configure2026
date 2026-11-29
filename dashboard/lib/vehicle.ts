/**
 * Display aliases for received fleet IDs. The full received ID remains in
 * tooltips and provenance; these numbers are only a readable UI label.
 */
export type VehicleNumbers = Record<string, number>;

export function buildVehicleNumbers(
  ids: Iterable<string | null | undefined>,
): VehicleNumbers {
  const unique = [...new Set([...ids].filter((id): id is string => Boolean(id)))].sort(
    (a, b) => a.localeCompare(b, undefined, { numeric: true }),
  );
  return Object.fromEntries(unique.map((id, index) => [id, index + 1]));
}

/** Compact label used on maps, ranking cards and compact list rows. */
export function vehicleNumberLabel(
  vehicleId: string,
  numbers: VehicleNumbers = {},
): string {
  const number = numbers[vehicleId];
  return number ? `#${number}` : vehicleId || "—";
}

/** Spelled-out label used where the compact `#n` would be unclear. */
export function vehicleNameLabel(
  vehicleId: string,
  numbers: VehicleNumbers = {},
): string {
  const number = numbers[vehicleId];
  return number ? `Vehicle ${number}` : vehicleId || "Unknown vehicle";
}

function signed(value: string): string {
  const number = Number(value);
  return `${number < 0 ? "−" : "+"}${Math.abs(number).toLocaleString()}`;
}

/** Raw cell IDs are stored as observed-<lat cell>-<lon cell>. */
export function formatObservedCell(cellId: string | null | undefined): {
  label: string;
  detail: string;
} {
  if (!cellId) return { label: "—", detail: "No received GPS observation" };
  const match = /^observed-([+-]\d+)-([+-]\d+)$/.exec(cellId);
  if (!match) return { label: cellId, detail: "Observed grid cell" };
  return {
    label: `Lat ${signed(match[1])} · Lon ${signed(match[2])}`,
    detail: `0.02° observed grid from received GPS · raw ${cellId}`,
  };
}
