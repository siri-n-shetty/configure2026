# Demo video script (under 5 minutes)

Use this as a narration/run-of-show when recording. Keep the video to about 4:30 so there is margin.

| Time | Show | Narration |
|---|---|---|
| 0:00–0:25 | Repo README and Condense application page | “ColdChain Intelligence is a real-time cold-chain monitor. The Condense application is the streaming backbone: it consumes simulated telematics, runs the v2 rules engine, and routes telemetry, alerts and compliance evidence.” |
| 0:25–0:55 | Simulator terminal starting | “The simulator generates the fleet, internal waypoints and closed OSRM loops at startup. Temperature, door and GPS events are synthetic and published to our team-prefixed Kafka topics.” Show the startup lines and the first events arriving. |
| 0:55–1:35 | Condense transform logs / topics | “Condense processes temperature in event time. It tracks hot and cold excursions separately, confirms recovery only after contiguous fresh readings, and marks suspected causes as unconfirmed.” Show output telemetry, alerts and compliance topics. |
| 1:35–2:15 | Globe first load | “The dashboard opens on a satellite globe with count-based clusters. No camera fly-to and no operator name or briefing strip. Zoom in to reveal individual vehicles.” Show zoom and cluster-to-marker transition. |
| 2:15–2:50 | Select a vehicle | “Selecting a vehicle draws only that vehicle’s observed GPS trail, which keeps the view readable at fleet scale. The live feed has no planned route or destination, so none is invented.” Show the selected panel and GPS-trail legend. |
| 2:50–3:25 | Mode switch | “Switching to 2D keeps the same centre and zoom — it behaves like a theme change, not a navigation.” Switch to 2D and back. |
| 3:25–3:55 | Context streams | “A second Condense transform v7 adds health, driver-safety, shipment and observed-zone context. The detail panel shows each stream with its original simulator asset id; correlation is synthetic and clearly labelled.” Open **Details & chart** and scroll to the context cards. |
| 3:55–4:20 | Alert and incident | “At the scripted failure, the alert appears in the feed. Clicking it selects the vehicle and re-centres the active map. The Incidents tab shows the open incident state and timeline.” Show the predicted/active breach and detail panel chart. |
| 4:20–4:35 | History and docs | “Alerts is live only — it clears when the vehicle recovers or goes stale. History is the audit trail: telemetry, alerts, incidents, context and evidence persist in SQLite across refreshes and restarts. The picker can show one vehicle or All vehicles. The Docs tab explains metric definitions.” |
| 4:35–4:45 | API health and repo SHA | “The API health endpoint distinguishes connected from actually live data. The judged commit SHA is shown here.” Show `/health` and the final commit SHA. |

## What to disclose verbally

- Vehicle IDs, temperatures, internal waypoints, door events and bounds are simulated demo values. The map shows observed GPS trails only, not planned routes or destinations.
- The v7 context streams come from separate built-in simulators and are correlated to the fleet by a synthetic index; the original asset ids remain visible and no common physical identity is claimed.
- Suspected causes are unconfirmed observations, not diagnoses.
- Imagery comes from ArcGIS World Imagery and OpenStreetMap; CesiumJS is loaded from jsDelivr. No Cesium ion token is used.
- The pipeline runs on Condense; the local processor is only a fallback for development.
