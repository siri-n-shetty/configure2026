# Project Write-up

## Problem

Fleet operators need a readable live view of telematics and context streams without the dashboard implying facts the datastream does not contain. Many demo cold-chain systems invent cargo setpoints, door events and refrigeration states; that makes a polished UI misleading. The goal was to build a Condense-backed demo that shows only received fields, explains every warning rule, and keeps a durable audit trail while keeping Alerts strictly live.

## Solution

Cargora is a real-time pipeline and dashboard built during the 48-hour build window.

- Official telematics publishes vehicle ID, timestamp, engine temperature, speed, RPM, fuel, ignition, tyre pressures and GPS to a team-prefixed Kafka topic. Four Condense Data Simulators publish health, driver-behaviour, logistics and geofence streams.
- A second Condense transform, **ColdChain Context v7**, consumes the four context streams. It maps each asset pool to the demo fleet IDs by trailing-number index, preserves the original source asset ID, and emits tagged context into the existing `alerts` topic. Vehicle-health, driver-behaviour and geofence rules emit yellow warnings on published thresholds; logistics is informational.
- A FastAPI service consumes the raw `temperature` topic and only context-tagged `alerts`. It normalizes received fields, derives observed GPS trails, prunes vehicles after 45 seconds, and persists telemetry and context events in SQLite. Generated cargo outputs from the unchanged `ColdChain Processor v6` are ignored.
- A Next.js dashboard shows a satellite 3D globe and a 2D map with shared selection. The selected panel labels engine temperature correctly and exposes received metrics and context cards. Alerts shows only fresh current warnings; History is the persistent audit trail with an All-vehicles selector.
- A server-derived **Fleet Brief** turns those events into conclusions: maintenance attention ranking, 10-minute warning frequency trend, observed-area baselines with engine/speed/RPM deltas, driver-behaviour warning density per vehicle slot and observed zone dwell time. Each conclusion lists received or derived evidence. The ranking is an attention aid, not breakdown prediction.
- A recorded replay mode freezes the clock per frame and is explicitly labelled a received-data replay, not a live Kafka connection.

## How Condense is used

Condense hosts the Kafka backbone and the context transform. The API reads through Condense topics rather than receiving simulator data directly. `ColdChain Processor v6` remains deployed unchanged for the original temperature exercise, but its synthetic cargo values are not part of the judged dashboard path. The local processor is only a development fallback and is never run alongside the Condense application.

Deployment details are in [`condense-pipeline.md`](condense-pipeline.md), `condense/setup.md` and `condense/context_setup.md`.

## Tech stack

- Python 3.11, confluent-kafka, kafka-python, FastAPI, Uvicorn, SQLite
- Next.js 14, React 18, TypeScript, Tailwind CSS
- CesiumJS 1.147.0 via jsDelivr, Leaflet/react-leaflet, Recharts
- Condense managed Kafka and Condense custom transforms
- Node test runner and pytest for rule/freshness/replay checks

## Challenges

- The live datastream has no cargo temperature, setpoint, door or refrigeration field. The API normalizer was changed to reject the old `engineTemp - 100` proxy and to label `engineTemp` as engine temperature everywhere.
- Legacy SQLite state and Kafka records still contained generated cargo payloads. UI-facing endpoints now filter them and return no incidents or compliance evidence, while the audit trail retains only received telemetry and context for display.
- Context sources use separate asset pools. The index mapping is stated explicitly in the UI, with original source IDs visible, so a slot match is never presented as physical identity.
- Alerts had to stay live without losing audit history. Freshness and current severity are checked on every render; resolved, nominal and superseded records remain in SQLite-backed History.
- Fleet-scale path drawing was unreadable. Only the selected vehicle draws a solid trail from observed GPS points, and implausible jumps or stale events break the trail.
- Switching between 3D and 2D initially drifted the camera height. Both views now share centre and zoom through preserved refs.
- The live generator currently emits fewer than five IDs. The UI keeps stale identities visible rather than inventing fresh telemetry; context mapping uses a five-ID demo seed while telemetry must still arrive for a vehicle to be live.

## Limitations

- Engine temperature is not a cargo sensor. No validated pharmaceutical limits or certified compliance claims are made.
- Yellow means a received rule threshold was crossed; green means no warning rule was crossed, not that a vehicle is certified safe. `live` is freshness only.
- The simulator's internal waypoints are not shown as planned routes or destinations.
- Fleet Brief comparisons are only as strong as the received session history; area baselines require repeated observations and are labelled as derived.
- SQLite is suitable for a single-replica demo. A production deployment would need a shared store and an explicit retention policy.
- Weather enrichment and real calibrated cargo sensors are out of scope for this build.

## Next steps

- Restore five fresh vehicles in the Condense generator so all demo IDs remain live.
- Add authenticated operator workspaces and role-based access.
- Replace SQLite with a managed store and add auditable operator acknowledgements.
- Add configurable geofences and escalation policies.
- Integrate validated sensor metadata before using real cargo telemetry.
