import type { ComplianceDoc, Incident } from "../app/page";

/** Fill in explicitly labelled draft summaries when an older API has no reports yet. */
export function incidentReports(incidents: Incident[], documents: ComplianceDoc[]): ComplianceDoc[] {
  const result = [...documents];
  for (const incident of incidents) {
    if (result.some((doc) => doc.incident_id === incident.incident_id)) continue;
    // Final evidence must come from the backend, not a fabricated browser recovery.
    if (incident.status === "resolved") continue;
    result.push({
      evidence_id: `EVD-${incident.incident_id}`, incident_id: incident.incident_id,
      vehicle_id: incident.vehicle_id, vehicle_name: incident.vehicle_name, cargo_type: incident.cargo_type,
      timestamp: incident.last_event_time, document_status: "draft", incident_status: incident.status,
      status_reason: incident.status_reason, breach_start: incident.breach_start ?? incident.start_time,
      breach_end: null, peak_temperature: (incident.excursion_type === "cold" ? incident.min_temperature : incident.max_temperature),
      min_temperature: incident.min_temperature ?? undefined, max_temperature: incident.max_temperature ?? undefined,
      setpoint_celsius: incident.setpoint_celsius ?? -20,
      cause: incident.cause, regulatory_risk: "UNASSESSED", simulated: incident.simulated,
      incident_type: `${incident.excursion_type ?? "warning"}_incident_in_progress`,
    });
  }
  return result.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}
