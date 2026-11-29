# Cargora

**Configure 2026 Hackathon** — Live fleet telemetry and context monitoring with Condense.

The dashboard publishes only fields received from Condense Kafka topics: engine temperature, speed, RPM, fuel, ignition, tyre pressure and GPS from the official telematics stream, plus health, driver-safety, shipment and observed-zone context from the Data Simulators. It does **not** infer cargo temperature, setpoints, allowed ranges, door state, refrigeration state, routes, stops or depots.

## Contributors

- Siri N Shetty — [@siri-n-shetty](https://github.com/siri-n-shetty)
- Shashwat Solanki — [@ShashwatSolanki](https://github.com/ShashwatSolanki)

Both contributors authored commits on the default branch. GitHub also lists them in **Insights → Contributors**; refresh that page if the sidebar looks stale.

## Submission artifacts

The judge-facing bundle is in [`submission/`](submission/):

- [Project information](submission/project-information.md)
- [Condense pipeline](submission/condense-pipeline.md)
- [Architecture diagram](submission/architecture-diagram.md)
- [Project write-up](submission/project-writeup.md)
- [Declarations — reused code, AI tools and outside help](submission/declarations.md)

Supporting docs: [architecture](docs/architecture.md), [write-up](docs/writeup.md), [declarations](docs/declarations.md), [demo script](docs/demo-script.md) and [LICENSE](LICENSE) (MIT).

---

## Architecture

```
Official telematics + Condense Data Simulators
  │  temperature: vehicleId, timestamp, engineTemp, speed, rpm,
  │               fuelLevel, tirePressure, ignition, location.lat/lon
  │  context raw: vehicle-health · driver-behavior · logistics · geofence
  ▼
Kafka input topics (team prefix git-configure_)
  cold-chain.temperature
  cold-chain.vehicle-health-raw
  cold-chain.driver-behavior-raw
  cold-chain.logistics-raw
  cold-chain.geofence-raw
  │
  ├─────────────────────────────┐
  ▼                             ▼
FastAPI received-telemetry    Condense Context v7
normalizer                    (separate transform; one replica)
  │                             │
  │                             └─► cold-chain.alerts
  │                                 (source=coldchain-context-v7)
  ◄──────────────────────────────────┘
  ▼
SQLite audit state → SSE + REST → Next.js dashboard
```

`ColdChain Processor v6` remains deployed unchanged for the original temperature exercise, but its generated cargo values are **not** consumed by this dashboard. The API reads the raw `temperature` topic and only context-tagged records from `alerts`. Legacy v6 telemetry, incident and compliance outputs are ignored. The team Kafka account is capped at 10 exposed topics, so v7 publishes normalized context into the existing `alerts` topic with a `source=coldchain-context-v7` tag.

---

## What the demo shows

The current generator emits five vehicles, but the application has no fixed fleet-count ceiling. Context processing discovers incoming IDs from temperature telemetry; configured IDs are seeds. Matching reported IDs take precedence, while unrelated assets use a labelled demo index association. The source asset ID stays visible, and no shared physical identity is claimed. A generator must emit additional vehicles before they can appear. If only two or three IDs are live, the generator is emitting fewer IDs (or more slowly than the 45-second freshness window); see `condense/context_setup.md` before changing UI code.

- **Live telemetry** — engine temperature is the received `engineTemp` field. It is never presented as a cargo sensor. Speed, RPM, fuel, ignition, tyre pressures and observed GPS are displayed only when they are received.
- **Warnings** — vehicle-health, driver-behaviour and geofence context raise a yellow attention state only when a published rule threshold is crossed. Logistics is informational and always green. `live` describes freshness, not safety certification.
- **Events** — Alerts is a live-only operations feed of fresh warning observations. Recovery, nominal, stale and superseded observations remain in History. No cargo breach, incident or compliance evidence is inferred from received fields.
- **History** — a durable SQLite audit trail of received telemetry and context events. Stale trucks remain Unknown rather than being removed; audit and chart history survive refresh and restart.
- **Fleet Brief** — a ranked decision layer derived from received telemetry and context. It shows maintenance attention, warning frequency trends, observed-area baselines, driver-behaviour warning density per vehicle slot and observed zone dwell time. Each conclusion carries a received/derived evidence trace and never claims a cargo, setpoint, door, refrigeration, route, stop or depot value that was not received.

### Dashboard views

- **3D Globe view** — satellite imagery from ArcGIS World Imagery with count-based clusters at global zoom and individual markers after zooming in. The camera starts with a global view and does not fly anywhere automatically. No Cesium ion token is required.
- **2D view** — Leaflet map sharing the same fleet selection, feed and camera transition. Clicking a fleet row or alert selects the vehicle and re-centres the active map.
- **Sidebar** — Fleet, Alerts, Incidents, History and Docs share a fixed-width scroll area. History has an **All vehicles** option and a **Centre →** action; the picker itself does not move the map.
- **Selected vehicle** — compact panel with received engine temperature, coolant temperature from context, speed, fuel and ignition. **Details & chart** adds RPM, tyre pressures, observed GPS, source provenance, context cards and the engine-temperature chart. No setpoint or allowed-range shading is drawn.
- **GPS trails** — only the selected vehicle's observed breadcrumb trail is drawn. Large jumps, invalid coordinates, long gaps and stale vehicles break or discard the trail. No planned route, stop, depot or destination is published.
- **Recorded replay** — the **Replay** button switches from the live Kafka feed to `dashboard/public/replay/received-session.json`, a static recording of received telemetry and context events with play/pause, scrub and speed controls. The header reads `recorded`, and the replay clock drives the same freshness and warning rules as live mode. It is a demo fallback, not a second Kafka connection. Counts and provenance are summarized in `evaluation/replay/manifest.json` with raw events in `evaluation/replay/session.jsonl`. Regenerate all three with `python dashboard/tools/build_replay.py` while the API is running.

### Reading the metrics

| Metric | Meaning |
|---|---|
| Engine temperature | The received `engineTemp` field from the official telematics topic; not a cargo measurement. |
| Attention reason | The received context rule that crossed a threshold, or “No received rule crossed”. Nominal is not a safety guarantee. |
| Context streams | Latest health, driver-safety, shipment count/priority and observed GPS-cell observations from the Condense Data Simulators. |
| Alerts | Fresh current warnings only. Nominal, stale and superseded records stay in History. |
| History | Durable received telemetry and context events with an All-vehicles selector. |
| Attention rank | Derived level from fresh received rules and context warnings; not breakdown prediction. |
| Warning trend | Derived count of warning observations in time buckets from the audit trail. |
| Observed area | Derived comparison against previously received samples in the same GPS grid cell; not a planned route. |
| Driver-behaviour density | Derived warnings per received-speed-derived kilometre per vehicle slot; not a driver identity or road-type claim. |
| Zone dwell | Derived duration between received geofence enter/exit events; not an authorisation or schedule claim. |
| Incidents / Docs | No cargo incidents or compliance evidence are generated from the received streams. |

### Provenance table

| Value | Received or derived | Source |
|---|---|---|
| Engine temp, RPM, speed, fuel, ignition, tyre pressure, GPS | Received | `cold-chain.temperature` |
| Coolant temp and context warnings | Received via context | `cold-chain.alerts` · `vehicle-health`, `driver-behavior`, `geofence`, `logistics` |
| Warning trend | Derived | SQLite audit trail, 10-minute buckets |
| Observed-area baseline | Derived | `zone_observations` peer samples |
| Driver-behaviour warning density | Derived | context warnings + received-speed-derived distance |
| Zone dwell | Derived | received geofence enter/exit pairs |
| Cargo temp, setpoint, door, refrigeration | Not received | not displayed or claimed |

---

## Project structure

```
configure-2026/
├── simulator/      Python — publishes official telematics to Kafka
├── processor/      Python — local fallback for the original v6 rules (not run with Condense)
├── api/            FastAPI — normalizes received telemetry, serves SSE + REST, persists SQLite
├── dashboard/      Next.js — 3D globe, 2D map, live feed, detail panel, audit history
├── condense/       Rules, v7 context transform, application runner and deployment guides
├── evaluation/     Static received-data replay, manifest and event export
├── tests/          Python API/context/rule tests
└── README.md
```

---

## Setup

### Prerequisites

- Python 3.11+
- Node.js 20+
- Kafka access (credentials provided by the Condense workspace)

### 1. Copy and fill in credentials

```bash
cp simulator/.env.example simulator/.env
cp dashboard/.env.local.example dashboard/.env.local
# Create api/.env with the same Kafka variables as simulator/.env.
# Edit local files and set KAFKA_PASSWORD; never commit secret values.
```

### 2. Install Python dependencies

```bash
cd simulator  && pip install -r requirements.txt
cd ../api     && pip install -r requirements.txt
```

### 3. Install dashboard dependencies

```bash
cd dashboard && npm install
```

### 4. Configure Condense

Deploy **ColdChain Context v7** from `condense/context_transform.py`, `condense/requirements.txt` and `condense/Dockerfile` with one replica. It consumes the four raw context topics and publishes tagged warnings/summaries to `cold-chain.alerts`. See `condense/context_setup.md`.

`ColdChain Processor v6` stays deployed unchanged for the original exercise; do not run the local fallback processor alongside it. Published Condense versions are immutable, so deploy a new version rather than overwriting v6.

### 5. Start services

```bash
# Terminal 1 — official telematics simulator
cd simulator && python main.py

# Terminal 2 — Condense Context v7 (runs in Condense workspace, not locally)

# Terminal 3 — API server
cd api && python main.py

# Terminal 4 — dashboard
cd dashboard && npm run dev
```

Dashboard: http://localhost:3000  
API health: http://localhost:8000/health

Use **one API replica and one context-transform replica**. Keep the SQLite state files; do not delete them to “fix” a demo issue.

---

## Configuration variables

| Variable | Default | Description |
|---|---|---|
| `KAFKA_BOOTSTRAP_SERVERS` | `20.219.168.118:9093` | Condense Kafka broker |
| `KAFKA_SECURITY_PROTOCOL` | `SASL_PLAINTEXT` | Protocol from organisers |
| `KAFKA_USERNAME` | `git-configure` | SCRAM username |
| `KAFKA_PASSWORD` | — | SCRAM password (required; secret field only) |
| `TEAM_PREFIX` | `git-configure_` | Topic prefix |
| `FLEET_SIZE` | `5` | Number of generated demo vehicles |
| `STOPS_PER_VEHICLE` | `4` | Internal waypoints for movement only (not published as stops) |
| `SIM_SEED` | — | Optional deterministic simulator seed |
| `ACTIVE_VEHICLE_IDS` | `20101090,…,20101094` | Fleet slots used for the context index mapping |
| `CONTEXT_GROUP_ID` | `git-configure_condense-context-v7` | v7 consumer group (do not reuse v6) |
| `CONTEXT_STATE_FILE` | `/app/state/context_v7.json` | Local summary/discovery cache, recoverable from retained Kafka checkpoints |
| `API_STATE_DB` | `api/coldchain_api.sqlite3` | API durable state |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | API URL for dashboard |

---

## Kafka topics

| Topic | Producer | Consumer | Notes |
|---|---|---|---|
| `cold-chain.temperature` | Official telematics simulator | API | Canonical received vehicle fields |
| `cold-chain.vehicle-health-raw` | Condense Data Simulator | Context v7 | Engine/coolant/battery/DTC metrics |
| `cold-chain.driver-behavior-raw` | Condense Data Simulator | Context v7 | Speed/acceleration/seatbelt/monitoring |
| `cold-chain.logistics-raw` | Condense Data Simulator | Context v7 | Shipment count/priority only |
| `cold-chain.geofence-raw` | Condense Data Simulator | Context v7 | Observed GPS grid transitions |
| `cold-chain.alerts` | Context v7 | API | Only `source=coldchain-context-v7` records are used |
| `cold-chain.telemetry`, `cold-chain.compliance` | Processor v6 | — | Generated cargo values intentionally ignored by the dashboard |

---

## Data provenance rules

- The API normalizes only fields present in the official telematics record. A missing field stays absent or `—`; it is never derived from another metric.
- `temperature_celsius` is retained internally as a chart alias for received `engineTemp`; the UI always labels it **engine temperature**.
- No cargo type, setpoint, allowed range, deviation, rate-to-breach, door state or refrigeration state is invented.
- Planned route geometry, stops, depots and destinations are not published. Map trails are derived only from received GPS points.
- Stable audit IDs and SQLite persistence make History durable across refresh and restart; live Alerts deliberately does not replay resolved events.
- The API clears planned geometry, marks legacy records as unverified, and filters legacy cargo rows out of all UI-facing endpoints.

---

## Checks

See [Received-data-only operations](docs/operations.md) for current warning
semantics, stable API groups, retained stale records and context checkpoint
recovery. No additional Kafka topic or Condense persistent volume is required;
Kafka retention/availability still bounds recovery. Long-term API audit history
requires durable hosting/backup of its SQLite database.

From the repository root:

```powershell
python -m pytest tests -q
```

From `dashboard/`:

```powershell
npm test
npx tsc --noEmit
npm run build
```
