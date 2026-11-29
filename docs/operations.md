# Received-data-only operations

The selected dashboard direction is received telematics and context observations.
It does not translate engine temperature into cargo temperature, infer cargo
limits, or show generated cold-chain incidents/reports as current evidence.
Legacy cargo-processing helpers remain in Git for the original exercise, but
their output is excluded from this view.

## Fleet Brief endpoint

`GET /api/brief` returns a derived attention summary for the UI:

- **attention_ranking**: vehicles sorted by REVIEW/WATCH/NOMINAL/STALE level, with received/derived evidence. Low received fuel is a labelled WATCH rule.
- **warning_trend**: 10-minute bucket counts of warning-severity context events over the last hour
- **observed_area_baselines**: peer median comparisons using the zone_observations table, including engine temperature, speed and RPM deltas plus prior warning count in the observed cell
- **driver_behavior_density**: warnings per received-speed-derived km, per vehicle slot
- **geofence_dwell**: matched enter/exit pairs from observed grid transitions
- **provenance**: basis explanation, `derived_values_labeled: true`, received fields and derived fields

The endpoint uses a 30-minute lookback window and 45-second freshness threshold.
Area baselines require at least 5 samples from at least 2 distinct peer vehicles.
Warning-count attribution uses the latest received grid cell for the vehicle slot.
All derived values are labelled; no invented cargo or route data appears.

## Zone observations

The `zone_observations` table stores one row per received telemetry event with:

- `vehicle_id`, `timestamp`, `run_id` (primary key)
- `cell_id`: 0.02° floor-based grid cell (matches context geofence rules)
- `engine_temp_c`, `speed_kmh`, `rpm`, `fuel_level_pct`, `tire_pressure_psi`
- `severity`, `source` (always `received_telematics`)

This table supports area baseline calculations without scanning full history.
Rows from different simulator runs are kept separate; only the current run's
observations contribute to statistics for active vehicles.

## Current warnings and history

Fleet attention and Alerts use the same fresh context observations. One current
attention card aggregates the active warning reasons for each vehicle. Original
notification age does not remove an issue while newer observations confirm it.
Missing/stale context is not proof of a fault continuing or resolving.

The 45-second threshold applies to measurement freshness. Trucks remain visible
as Unknown with last-observed values; their identities, chart history and audit
are not deleted. History shows received telemetry and context, including nominal
and superseded observations. Initial REST responses cannot overwrite a newer SSE
snapshot, and older/duplicate telemetry is not allowed to rewind current state.

## Restart continuity

`API_GROUP_ID` defaults to the stable `<team-prefix>api-server` group. Restarting
the API resumes committed offsets rather than creating a fresh PID-based group
that skips downtime messages. `API_AUTO_OFFSET_RESET=earliest` applies only when
the group has no valid saved offset. Keep the API's SQLite database and serve all
clients from one API instance; independent databases are not synchronised.

Context v7 publishes a labelled control checkpoint to the **existing alerts
topic**, after its context outputs are acknowledged and before input offsets are
committed. This is internal state, not a sensor reading or warning. The API
ignores checkpoint control records. On startup the context runner reads a fixed
retained-topic snapshot and restores its latest revision before consuming input.

This avoids requiring a Condense persistent volume or an additional Kafka topic.
Recovery is bounded by Kafka retention and availability, requires one context
replica, and does not provide exactly-once delivery or indefinite history. A
first deployment has no checkpoints yet; in-memory state from before checkpoint
support cannot be recovered automatically. The JSON file remains a local cache.

## Simulator vehicle IDs

The received-data simulator uses numeric IDs `20101090`–`20101094` by default
(5 vehicles). Set `VEHICLE_ID_BASE` to change the starting ID and `FLEET_SIZE`
to change the count. Each simulator run generates a unique `run_id` and includes
`fleet_ids` in every telemetry event.

The API uses `run_id` to reset GPS trails when a new simulator run starts and
`fleet_ids` to clean up stale trail state. These fields are preserved through
normalization and stored in zone_observations for per-run statistics.

## Deployment

1. Stop the old API, then restart updated `api/main.py` using the same database.
2. Deploy updated `condense/context_transform.py` as the context application,
   with its requirements/Dockerfile. Keep one instance; stop obsolete instances.
3. Retain a writable `CONTEXT_STATE_FILE` cache path. No persistent mount is
   required for retained Kafka checkpoint recovery.
4. `ACTIVE_VEHICLE_IDS` is an optional seed, not a cap. IDs are also discovered
   from the existing temperature topic. A generator must still emit additional
   vehicles before they can appear.
5. Refresh the dashboard. Only rows labelled `received_telematics` are shown;
   a still-running old API serving inferred cargo aliases must be updated first.

Context index associations are labelled demo associations, not evidence of
shared physical identity. They must not be used to confirm cargo-breach causes.
