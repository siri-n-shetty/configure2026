import type { Alert, Incident, Vehicle } from "../app/page";
import { isFresh, LIVE_ALERT_SEVERITIES } from "./status";

export function currentIncident(vehicle: Vehicle | undefined, incidents: Incident[]): Incident | undefined {
  if (vehicle?.incident?.status === "open") return vehicle.incident;
  if (vehicle?.severity === "normal") return undefined;
  return incidents.filter((i) => i.vehicle_id === vehicle?.vehicle_id && i.status === "open")
    .sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time))[0];
}

export function reconcileIncidentView(vehicles: Vehicle[], incidents: Incident[]): Incident[] {
  const latest = new Map<string, string>();
  for (const incident of [...incidents].sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time))) {
    if (incident.status === "open" && !latest.has(incident.vehicle_id)) latest.set(incident.vehicle_id, incident.incident_id);
  }
  for (const vehicle of vehicles) {
    if (vehicle.incident?.status === "open") latest.set(vehicle.vehicle_id, vehicle.incident.incident_id);
    else if (vehicle.severity === "normal" || vehicle.incident?.status === "resolved") latest.delete(vehicle.vehicle_id);
  }
  return incidents.map((incident) => incident.status === "open" && latest.get(incident.vehicle_id) !== incident.incident_id
    ? { ...incident, status: "interrupted", status_reason: "Newer processor observations superseded this session; recovery was not verified." }
    : incident);
}

/** Current attention queue, not a window of recent notifications. */
export function buildActiveAlerts(vehicles: Vehicle[], incidents: Incident[], events: Alert[], now: number): Alert[] {
  return vehicles.filter((v) => isFresh(v.last_updated, now) && LIVE_ALERT_SEVERITIES.has(v.severity)).map((vehicle) => {
    const incident = currentIncident(vehicle, incidents);
    const previous = [...(incident?.events ?? []), ...events.filter((a) => a.vehicle_id === vehicle.vehicle_id && !a.context_kind
      && (!incident || a.incident_id === incident.incident_id || (!a.incident_id && Date.parse(a.timestamp) >= Date.parse(incident.start_time))))]
      .filter((a) => a.severity === vehicle.severity)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0];
    const id = incident?.incident_id ?? vehicle.vehicle_id;
    return {
      alert_id: `active:${id}:${vehicle.severity}`, incident_id: incident?.incident_id,
      vehicle_id: vehicle.vehicle_id, vehicle_name: vehicle.vehicle_name, cargo_type: vehicle.cargo_type,
      timestamp: previous?.timestamp ?? incident?.start_time ?? vehicle.last_updated!,
      updated_at: vehicle.last_updated!, severity: vehicle.severity, cause: vehicle.cause,
      current_temp: vehicle.temperature_celsius!, setpoint_celsius: vehicle.setpoint_celsius,
      min_allowed_celsius: vehicle.min_allowed_celsius, max_allowed_celsius: vehicle.max_allowed_celsius,
      predicted_breach_minutes: vehicle.trend_ready ? vehicle.predicted_breach_minutes ?? null : null,
      message: `${vehicle.severity.replace(/_/g, " ")} — latest observation ${vehicle.temperature_celsius?.toFixed(1)}°C; ${vehicle.cause?.replace(/_/g, " ") ?? "cause unknown"}`,
    };
  });
}
