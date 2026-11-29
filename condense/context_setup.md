# ColdChain Context v7 — Condense deployment

This transform adds vehicle-health, driver-safety, shipment and observed-zone
context to the demo. It is independent of `ColdChain Processor v6`: do not edit,
redeploy or rewire v6.

## Files to upload

Upload these three files to a **new transform version**:

```text
condense/context_transform.py   # self-contained runner + rules (entry point)
condense/requirements.txt       # kafka-python==2.0.2, pytest==8.3.3
condense/Dockerfile             # python:3.12-slim, installs deps, runs transform
```

Condense requires the `Dockerfile` at the workspace root. If the publish form
reports `no dockerfile found`, create it at the root (not in a subfolder) with
the contents of `condense/Dockerfile`. That Dockerfile installs `kafka-python`
from its direct wheel URL first and falls back to `requirements.txt`, because
the Condense builder can intermittently time out on the PyPI index.

`context_main.py` and `context.py` are the source modules used for local tests;
`context_transform.py` is the concatenated single-file deployment copy. If the
transform form asks for an entry point, use `context_transform.py` / `main`, or
the run command `python context_transform.py`.

## Processor settings

| Setting | Value |
|---|---|
| Name / label | `ColdChain Context v7` |
| Version | `v7` |
| Replicas | `1` |
| State file | Local `context_v7.json`; not durable across container replacements without external storage |
| Consumer group | `git-configure_condense-context-v7` |

## Pipeline wiring

Input node labels (≤25 characters) and topics:

```text
cold-chain.veh-health-raw   → git-configure_cold-chain.vehicle-health-raw
cold-chain.driver-raw       → git-configure_cold-chain.driver-behavior-raw
cold-chain.logistics-raw    → git-configure_cold-chain.logistics-raw
cold-chain.geofence-raw     → git-configure_cold-chain.geofence-raw
```

Connect all four to `ColdChain Context v7`. The updated context runner also reads
`git-configure_cold-chain.temperature` to discover every incoming vehicle ID.
This additional read does not publish temperature events or change the v6
processor; keep its existing temperature input connection unchanged.

Output:

```text
cold-chain.alerts → git-configure_cold-chain.alerts
```

Do **not** create new normalized topics. The team Kafka account is capped at
10 exposed topics. v7 writes into the existing `alerts` topic with:

```json
{ "source": "coldchain-context-v7", "context_kind": "vehicle-health" }
```

The API stores these as context records, not as temperature alerts.

Keep this edge unchanged:

```text
cold-chain.temperature → ColdChain Processor v6
```

## Environment variables

Use the same Kafka secret as v6; never paste it into chat, logs or docs.

| Variable | Value |
|---|---|
| `KAFKA_BOOTSTRAP_SERVERS` | `20.219.168.118:9093` |
| `KAFKA_SECURITY_PROTOCOL` | `SASL_PLAINTEXT` |
| `KAFKA_USERNAME` | `git-configure` |
| `KAFKA_PASSWORD` | Existing workspace secret |
| `TEAM_PREFIX` | `git-configure_` |
| `KAFKA_AUTO_OFFSET_RESET` | `latest` |
| `CONTEXT_GROUP_ID` | `git-configure_condense-context-v7` |
| `CONTEXT_STATE_FILE` | `/app/state/context_v7.json` |
| `ACTIVE_VEHICLE_IDS` | Optional comma-separated seed IDs; leave empty for discovery. Additional telemetry IDs are always learned. For the five-vehicle demo, seed `20101090,20101091,20101092,20101093,20101094` if the live generator emits only a subset. |

If the Condense form has no `ACTIVE_VEHICLE_IDS` field, no environment edit is
needed: `condense/context_transform.py` already uses that five-ID list as its
default seed. Upload that file as `ColdChain Context v7` and restart the
transform. Telemetry can still add more IDs; this seed is not a cap.

If the dashboard shows fewer live vehicles than expected, check the last 15 minutes
of received telemetry before changing UI code. Context rules can only learn IDs
that actually arrive. Configure the Condense generator to emit all five demo IDs
(`FLEET_SIZE=5` where supported); if it does not publish `fleet_ids`, seed the list
above on `ColdChain Context v7` and restart that transform. Fresh telemetry is
still required for each ID — context events alone do not make a vehicle live.

## What it emits

- **Vehicle health** — warning on DTCs, high engine/coolant temperature, low oil pressure or low battery/level; otherwise a 30-second nominal summary.
- **Driver behaviour** — warning on speed, harsh braking/turning, seatbelt, phone or eyes-closed signals; otherwise a 30-second nominal summary.
- **Logistics** — shipment counts/priority only. Planned route, stop sequence, route id and delivery window are dropped.
- **Geofence** — the built-in simulator emits observed GPS, so v7 derives coarse `observed-*` grid cells and emits entry transitions. It does not invent named zones or a planned route.

There is no fixed five-vehicle list. IDs are discovered from temperature events
(`vehicleId`, `vehicle_id`, and optional `fleet_ids`) and saved in local context
state. This does not make a source that emits five vehicles emit more; configure
the generator to produce a larger finite fleet when supported. The dedicated
local simulator accepts any positive `FLEET_SIZE`.

Matching reported vehicle IDs take precedence. Unrelated simulator asset IDs
(`TRUCK_*`, `VAN_*`) use a labelled demo index association, with the original
`source_asset_id`, actual slot and discovered fleet size in each event. Before
any fleet is discovered they remain unassociated source assets. Discovery
uses currently arriving input, not a guaranteed complete fleet registry.

As discovered fleet membership grows, demo index associations can change. These
associations are not evidence of physical identity and must not be used to
confirm a temperature-breach cause. Use a real shared vehicle ID or a verified
asset registry for production correlation. Engine coolant level is not reefer
coolant status; seatbelt warnings are separate driver-safety observations; an
observed grid-zone transition is not a configured geofence violation.

Deploy the updated `context_transform.py` to activate discovery, then restart
the API and refresh the dashboard for arbitrary vehicle-ID support and dynamic
association labels. No additional Kafka topic is required.

## Expected startup log

```text
[context-v7] started prefix=git-configure_ group=git-configure_condense-context-v7 offsets=latest source=coldchain-context-v7 sink=git-configure_cold-chain.alerts
```

No Kafka password or payload secret should ever appear in the log.
