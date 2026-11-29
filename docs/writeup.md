# Write-up

## Problem

Cold-chain operators need to notice temperature excursions while cargo is moving, not after the vehicle returns. A useful alert must distinguish a genuine sustained deviation from a brief sensor spike, avoid claiming a cause it has not observed, and keep enough evidence to explain what happened. The target user is a fleet operations dispatcher monitoring many refrigerated vehicles at once.

## Solution

ColdChain Intelligence is a real-time pipeline and dashboard built during the 48-hour build window.

- A dedicated Python simulator generates a fresh fleet, internal waypoints and closed road loops. It publishes temperature, door and GPS events to team-prefixed Kafka topics every few seconds. Two scripted scenarios exercise a cooling failure and a door-open event.
- A Condense Kafka application runs the shared v2 rules engine. It uses **event time**, not processing time, for trend and projections. It tracks hot and cold excursions separately, requires contiguous fresh observations before recovery, labels suspected causes as unconfirmed, and emits durable incident snapshots.
- A FastAPI service consumes Condense output topics, filters implausible GPS points, prunes vehicles whose newest event is older than 45 seconds, persists vehicles/incidents/alerts/evidence/history in SQLite, and serves both REST and SSE. Planned routes, stops and depots are not published or invented.
- A Next.js dashboard shows a satellite 3D globe and a 2D map with shared selection. At global zoom the globe renders count-based clusters and an affected count; only the selected vehicle draws its observed GPS trail so the view stays readable at fleet scale. The sidebar combines Fleet, Alerts, Incidents, History and Docs in one fixed-width panel.

## How Condense is used

Condense is the streaming backbone: team-prefixed input topics carry simulated telematics, the deployed transform computes the real-time state and routes the three output topics, and the dashboard reads only those processed outputs. The local processor exists solely as a development fallback and is not run alongside the hosted application. Deployment details are in `condense/setup.md`; the deployed demo transform is `ColdChain Processor v6` (version `v6`, one replica).

## Tech stack

- Python 3.11, confluent-kafka, FastAPI, Uvicorn, SQLite
- Next.js 14, React 18, TypeScript, Tailwind CSS
- CesiumJS 1.147.0 via jsDelivr, Leaflet/react-leaflet, Recharts
- Condense managed Kafka and Condense custom transforms

## Challenges

- Event-time reasoning had to survive restarts and out-of-order Kafka records, so state and outbox records are persisted rather than reconstructed from wall-clock arrival.
- The first globe implementation required a Cesium ion token. It was replaced with a direct `UrlTemplateImageryProvider` using ArcGIS World Imagery, with the ion credit control hidden and the required imagery credit rendered explicitly.
- Switching between 3D and 2D initially drifted the camera height because the 2D zoom formula did not round-trip. The flat map now preserves the applied globe height until the user actually zooms.
- Fleet-scale paths were unreadable when every vehicle drew a line, and the official feed contains no planned route or destination. Only the selected vehicle now draws a solid GPS trail from observed positions; stale breadcrumbs and stale vehicles are pruned by event time.
- History needed to serve both a telemetry timeline and a chart. Persisted rows now carry both canonical telemetry field names and compact chart fields, with backfilling for older rows.

## Limitations

- Temperatures, vehicle identities and bounds are synthetic demo data. The simulator's internal waypoints are not shown as planned routes or destinations. Evidence is not validated pharmaceutical limits or certified compliance evidence.
- Suspected causes are probabilistic labels from observed behaviour, not proven diagnoses.
- The Condense entry point consumes temperature as the authoritative cargo stream; door and GPS records provide labelled context and are not treated as verified cargo sensors.
- Routing uses the public OSRM demo service with a straight-line fallback; it is illustrative, not an operational routing engine.
- SQLite is suitable for a single-replica demo. A production deployment would need a shared store and a retention policy beyond the 30-minute event-time history window.

## Next steps

- Add authenticated operator workspaces and role-based access.
- Replace SQLite with a managed store and archive incident evidence to object storage.
- Add unit-aware sensor metadata and calibration tracking before using real cargo telemetry.
- Add configurable geofences and escalation policies with auditable operator acknowledgements.
