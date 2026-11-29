# Condense Pipeline

## Source code

Repository: <https://github.com/siri-n-shetty/configure2026>

## Judge access

No Kafka password or API key is committed. Condense workspace access is permission-controlled, so no live workspace URL is embedded in the repository. Judges can request access to the team workspace. Once inside, open the pipeline containing these two transforms and use the wiring below to reproduce or verify the setup:

| Condense app | Status |
|---|---|
| `ColdChain Processor v6` | Deployed, unchanged; not in the dashboard path |
| `ColdChain Context v7` | Deployed as the context transform; one replica |

The API and dashboard run from this repository against the Condense Kafka topics. They do not receive simulator data directly.

## Topics

Input topics use the prefix `git-configure_`.

```text
git-configure_cold-chain.temperature
git-configure_cold-chain.vehicle-health-raw
git-configure_cold-chain.driver-behavior-raw
git-configure_cold-chain.logistics-raw
git-configure_cold-chain.geofence-raw
```

Output used by the dashboard:

```text
git-configure_cold-chain.alerts
```

Only records with `source=coldchain-context-v7` and a `context_kind` are consumed as context. Generated cargo outputs from `ColdChain Processor v6` are intentionally ignored.

## `ColdChain Context v7`

Upload these files to the Condense workspace root:

```text
condense/context_transform.py
condense/requirements.txt
condense/Dockerfile
```

Entry point:

```text
context_transform.py / main
```

or run command:

```text
python context_transform.py
```

| Setting | Value |
|---|---|
| Name / label | `ColdChain Context v7` |
| Version | `v7` |
| Replicas | `1` |
| Consumer group | `git-configure_condense-context-v7` |
| State file | `/app/state/context_v7.json` |
| Team prefix | `git-configure_` |
| Kafka offset reset | `latest` |

Kafka server, username and password are supplied only through Condense environment/secret configuration. The password is never pasted into chat, logs or files.

The transform reads `ACTIVE_VEHICLE_IDS` when present. If the Condense form has no such field, no action is needed: `condense/context_transform.py` already defaults to the five demo IDs `20101090`–`20101094`. Additional telemetry IDs are still learned; the seed is not a cap.

## Wiring

```text
Data Simulator / official telematics
    → git-configure_cold-chain.temperature
    → FastAPI received-field normalizer
    → SQLite audit trail
    → Next.js dashboard

Data Simulator health stream
    → git-configure_cold-chain.vehicle-health-raw ┐
Data Simulator driver stream                    │
    → git-configure_cold-chain.driver-behavior-raw ┤
Data Simulator logistics stream                 │
    → git-configure_cold-chain.logistics-raw      ├→ ColdChain Context v7
Data Simulator geofence stream                  │       → git-configure_cold-chain.alerts
    → git-configure_cold-chain.geofence-raw      ┘              → FastAPI → dashboard

git-configure_cold-chain.temperature
    → ColdChain Processor v6 (unchanged)
    → generated outputs ignored by the judged dashboard
```

## Verification

After the API is running:

```text
GET /health
```

should report Kafka receiving and fresh telemetry.

```text
GET /api/vehicles
```

should show the received vehicle IDs with recent `last_updated` values. Vehicles older than 45 seconds are correctly shown as stale. In the dashboard, open Alerts for fresh warnings and History for the durable audit trail.
