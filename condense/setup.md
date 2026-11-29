# Condense application setup (v2)

> This document describes the **unchanged `ColdChain Processor v6`** deployment
> for the original temperature exercise. Its generated cargo values
> (`engineTemp - 100`, configured bounds, `synthetic_pharmaceuticals`) are
> intentionally **not consumed by the received-only dashboard**. The judged
> dashboard consumes raw telematics plus the separate `ColdChain Context v7`
> transform documented in `context_setup.md`.

## What to deploy

The current implementation is a Kafka-consuming Python application hosted on
Condense. It does not assume a native window/join DSL or an SDK transform hook.
`pipeline.yaml` is a conceptual historical graph, not an importable pipeline.

Bundle these files in the application:

- `application_main.py` (entry point; run `python application_main.py`)
- `coldchain.py` (shared pure-Python rules)
- `requirements.txt` (`kafka-python` dependency)

Use the platform's supported application publishing/deployment flow with one
replica. `PROCESSOR_STATE_DB` is a writable local cache. Updated runners recover
from checkpoints in the existing telemetry topic after container replacement;
no persistent mount is required. Recovery depends on checkpoint retention and
Kafka availability. See `docs/operations.md` for the upgrade sequence and limits.

## Kafka topics

Create topics through the assigned Kafka management portal, within published
partition, retention and throughput limits. Use the assigned team prefix for
all Kafka resources. Current project prefix: `git-configure_`.

| Topic suffix (append to prefix) | Role |
| --- | --- |
| `cold-chain.temperature` | Telematics or dedicated synthetic cargo input |
| `cold-chain.telemetry` | Processed state including authoritative incident snapshots |
| `cold-chain.alerts` | Incident lifecycle transitions |
| `cold-chain.compliance` | Resolved-excursion evidence, not certified compliance |
| `cold-chain.doors` | Optional separate input, supported by local runner |
| `cold-chain.gps` | Optional separate input, supported by local runner |

The Condense entry point currently consumes **only temperature**. Telematics
messages contain `vehicleId`, `location`, `engineTemp`, `speed`, `timestamp`;
they do not prove door state or refrigeration status. No stop or depot metadata
is invented. GPS is retained. `engineTemp - 100` is labelled synthetic cargo
temperature and the configured temperature bounds are demo-only.

## Environment variables

| Variable | Meaning |
| --- | --- |
| `KAFKA_BOOTSTRAP_SERVERS` | Assigned broker endpoint |
| `KAFKA_USERNAME` | Assigned SCRAM username |
| `KAFKA_PASSWORD` | Secret entered only in platform configuration |
| `KAFKA_SECURITY_PROTOCOL` | Protocol from organisers; current project default `SASL_PLAINTEXT` |
| `TEAM_PREFIX` | Assigned prefix, currently `git-configure_` |
| `PROCESSOR_STATE_DB` | Writable local cache path; no persistent volume required for checkpoint recovery |
| `PROCESSOR_GROUP_ID` | Optional override; defaults to `git-configure_condense-processor-v2` |
| `KAFKA_AUTO_OFFSET_RESET` | Optional override; defaults to `latest` |
| `API_STATE_DB` | Backend database path on a persistent writable volume |

The Condense runner uses consumer group `git-configure_condense-processor-v2`.
The earlier v3 transform used `git-configure_condense-processor`, so stop v3
before publishing this application or the two deployments will split partitions
and duplicate outputs. The local runner uses `git-configure_processor`; do not
run it together with the Condense application.

## Rules and routing

Both runners import the same engine. It validates timestamps and measurements,
drops duplicate/late samples from live state, and computes a 60-second event-time
linear trend only with sufficient coverage and no large gaps. Predicted upper
excursions require an estimated crossing within 10 minutes. Stale data never
supports projections. An actual excursion recovers only after 30 seconds of
contiguous fresh measurements inside hysteresis margins. Original hot/cold/mixed
type, extrema and suspected cause persist until resolution.

SQLite commits processor state and an output outbox together. Telemetry carries
recovery checkpoints before transitions/evidence are delivered. Runners restore
the latest retained checkpoints before consuming input, and replay pending
outputs with stable IDs. The backend deduplicates and persists history/reports.
No separate state or incident topic is necessary. The stable API group resumes
committed offsets; stale vehicle rows and their history are retained.

## Upgrade and verify

1. Stop old/local processors before starting the updated Condense application.
2. Deploy all three files above, not just `application_main.py`.
3. Restart the API with its updated code and refresh the dashboard.
4. Verify telemetry includes `rule_version: coldchain-v2`, a canonical event
   `timestamp`, provenance fields, `trend_ready` and an `incident` when relevant.
5. Check that an incident's ID survives updates, refresh and API restart.
6. Exercise hot and cold excursion recovery; evidence should retain the correct
   excursion type and actual minimum/maximum, not recovery temperature.
7. Stop input for over 45 seconds: dashboard connection may stay open, but
   telemetry becomes stale and vehicles become unknown.

Old Kafka outputs lack v2 incident snapshots. They do not reconstruct durable
incidents automatically; historical causes/trends are treated as unverified.
Keep persistent databases when restarting. Do not delete them to refresh the UI.

## Dedicated simulator used by the original temperature exercise

The local simulator generates its own fleet at startup. Set `FLEET_SIZE`,
`STOPS_PER_VEHICLE` and optionally `SIM_SEED` in `simulator/.env` to change it.
Each vehicle gets a closed OSRM road loop and a `run_id`; when the simulator
restarts, the API discards GPS points from the previous run so the map trail
cannot jump between old and new coordinates. Internal waypoints are simulation
inputs only — no stop or depot markers are invented.

The Condense custom transform previously deployed for this demo was named
`coldchain-processor` (`ColdChain Processor v3`, version `v3`, one replica).
Published transform versions are immutable; deploy a new version rather than
overwriting v3. The maintained repository runtime is the v2 application above.
