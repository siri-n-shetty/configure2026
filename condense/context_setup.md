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
| Persistent workspace | Required (stores `context_v7.json`) |
| Consumer group | `git-configure_condense-context-v7` |

## Pipeline wiring

Input node labels (≤25 characters) and topics:

```text
cold-chain.veh-health-raw   → git-configure_cold-chain.vehicle-health-raw
cold-chain.driver-raw       → git-configure_cold-chain.driver-behavior-raw
cold-chain.logistics-raw    → git-configure_cold-chain.logistics-raw
cold-chain.geofence-raw     → git-configure_cold-chain.geofence-raw
```

Connect all four to `ColdChain Context v7`.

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
| `ACTIVE_VEHICLE_IDS` | `20101090,20101091,20101092,20101093,20101094` |

## What it emits

- **Vehicle health** — warning on DTCs, high engine/coolant temperature, low oil pressure or low battery/level; otherwise a 30-second nominal summary.
- **Driver behaviour** — warning on speed, harsh braking/turning, seatbelt, phone or eyes-closed signals; otherwise a 30-second nominal summary.
- **Logistics** — shipment counts/priority only. Planned route, stop sequence, route id and delivery window are dropped.
- **Geofence** — the built-in simulator emits observed GPS, so v7 derives coarse `observed-*` grid cells and emits entry transitions. It does not invent named zones or a planned route.

Raw simulator asset ids (`TRUCK_*`, `VAN_*`) are mapped to the active fleet by
trailing index and the original id is preserved as `source_asset_id`. The UI
labels this as a Condense simulator index mapping, not physical identity.

## Expected startup log

```text
[context-v7] started prefix=git-configure_ group=git-configure_condense-context-v7 offsets=latest source=coldchain-context-v7 sink=git-configure_cold-chain.alerts
```

No Kafka password or payload secret should ever appear in the log.
