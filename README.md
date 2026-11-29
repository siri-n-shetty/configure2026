# ColdChain Intelligence

**Configure 2026 Hackathon** — Real-time cold-chain monitoring powered by Condense.

Provides event-time temperature-excursion early warnings, unconfirmed suspected causes, and durable incident evidence through a Condense-hosted Kafka application. Demo temperature profiles are synthetic, not validated pharmaceutical limits. Evidence is not certified compliance or tamper-evident storage.

## Contributors

- Siri N Shetty — [@siri-n-shetty](https://github.com/siri-n-shetty)
- Shashwat Solanki — [@ShashwatSolanki](https://github.com/ShashwatSolanki)

Both contributors authored commits on the default branch. GitHub also lists them in **Insights → Contributors**; refresh that page if the sidebar looks stale.

## Submission artifacts

- [Architecture diagram](docs/architecture.md)
- [Write-up](docs/writeup.md)
- [Declarations — reused code, AI tools and outside help](docs/declarations.md)
- [Demo video script](docs/demo-script.md)
- [LICENSE](LICENSE) (MIT)

---

## Architecture

```
Vehicles (simulated telematics + Condense Data Simulators)
  │  temperature / door / GPS events
  │  vehicle health · driver behaviour · logistics · observed location
  ▼
Kafka input topics
  git-configure_cold-chain.temperature
  git-configure_cold-chain.doors
  git-configure_cold-chain.gps
  git-configure_cold-chain.vehicle-health-raw
  git-configure_cold-chain.driver-behavior-raw
  git-configure_cold-chain.logistics-raw
  git-configure_cold-chain.geofence-raw
  │
  ├──────────────────────────────┐
  ▼                              ▼
╔══════════════════════════════╗  ╔══════════════════════════════╗
║ ColdChain Processor v6       ║  ║ ColdChain Context v7         ║
║ Event-time temperature trend ║  ║ Correlated context streams   ║
║ Incident + recovery state    ║  ║ Health / safety / shipment   ║
║ Durable state + routing      ║  ║ Observed-grid transitions    ║
╚══════════════════════════════╝  ╚══════════════════════════════╝
  │                              │
  ▼                              ▼
Kafka output topics
  git-configure_cold-chain.telemetry   ← enriched stream (v6)
  git-configure_cold-chain.alerts      ← incident transitions + tagged v7 context
  git-configure_cold-chain.compliance  ← resolved-excursion evidence
  │
  ▼
FastAPI (SSE + REST, SQLite state)  →  Next.js dashboard
```

The team Kafka account is capped at 10 exposed topics, so v7 publishes its
normalized context into the existing `alerts` topic with a
`source=coldchain-context-v7` tag. It never overwrites v6 output or v6 code.

---

## Demo scenarios

Vehicle identities and internal waypoints are generated at startup — nothing is baked into the source. The dedicated simulator injects these events against the generated fleet (IDs shown are the default 5-vehicle run):

| Time | Vehicle | Event |
|---|---|---|
| t+120s | 3rd generated vehicle | Cooling failure — temperature rises 0.4°C/min |
| t+300s | 5th generated vehicle | Door left open at an internal waypoint |
| t+360s | 5th generated vehicle | Door closes — temperature starts recovering |
| t+600s | 3rd generated vehicle | Unit repaired — recovering to setpoint |

Warnings and projections depend on actual event-time coverage and the configured horizon; do not hard-code a six-minute lead-time claim. Evidence is generated only after a confirmed safe recovery dwell. Telematics demo inputs have different, uncontrolled trajectories.

Set `FLEET_SIZE`, `STOPS_PER_VEHICLE` and optionally `SIM_SEED` in `simulator/.env` to change the generated network. A new simulator run publishes a new `run_id`, so stale GPS trails are discarded instead of drawing jumps between old and new coordinates.

### Dashboard views

- **3D Globe view** — first load shows clustered vehicle counts on satellite imagery. Clusters are large at global zoom and smaller at regional zoom; cluster labels show the vehicle count and the number of affected vehicles when non-zero. Once you zoom past the regional threshold, the globe switches to individual vehicle markers (bounded to 200). Imagery comes from ArcGIS World Imagery, so no Cesium ion token is required. The camera starts with a global view and does not fly anywhere automatically.
- **2D view** — switches to the 2D Leaflet map. Both views share the same fleet selector, live feed and selected-vehicle panel. There is no operator login or name field; the UI is intentionally minimal. Switching modes copies the current centre and zoom so it behaves like a theme change. Clicking an alert selects its vehicle and re-centres the active map.
- **Sidebar** — Fleet, Alerts, History and Docs are fixed-width tabs with a shared scroll area, so new alerts cannot resize the page. Alerts is a live-only operations feed: it shows the current active severity for fresh vehicles and clears when the vehicle recovers or goes stale. Every fleet row has a **History →** shortcut. The History tab is the durable audit trail: it keeps telemetry, alerts, incidents, context and compliance records in SQLite across refreshes and restarts, with an **All vehicles** option in the picker. The picker itself does not move the map. The Docs tab has an **Export CSV** action for the current compliance evidence, including an empty export when no records have arrived yet.
- **Selected vehicle** — the compact panel shows current temperature, setpoint, deviation, rate, speed and severity, with a **Details & chart →** action. The detail panel adds event-time temperature history, allowed-range shading, door intervals, suspected cause, incident duration and telemetry freshness. It also shows the latest v7 health, driver-safety, observed-zone and shipment context, with the original simulator asset id, its mapped fleet slot, and an explicit note that the join is for the demo only.
- **GPS trails** — the map draws only the selected vehicle's observed breadcrumb trail in the current severity colour. Consecutive samples are connected only when they are close enough to be plausible; a distant jump breaks the trail instead of drawing a line across the map. The line does not claim the physical road path between readings. The official telematics feed does not publish planned routes, stops or destinations, so the API clears those fields explicitly and the UI does not invent them. Markers cluster when zoomed out; cluster counts include affected-vehicle totals. Invalid GPS points, large time gaps and vehicles whose newest event is older than 45 seconds are discarded, so stale IDs and old breadcrumbs cannot linger on the map. Derived trails are also cleared from SQLite on API restart because they are not durable facts.

### Reading the metrics

| Metric | Meaning |
|---|---|
| Allowed range | Configured demo bounds. Cold excursions below the lower bound and hot excursions above the upper bound are tracked separately. |
| Deviation | Current temperature relative to setpoint. A positive deviation is above target; a negative deviation is below target. |
| Rate of change | Event-time least-squares trend in °C/min. Projections are shown only when trend coverage and freshness are sufficient. |
| Suspected cause | Unconfirmed explanation based on observed door/temperature behaviour. It is not a proven failure diagnosis. |
| Incidents tab | Generated after an actual excursion resolves; records observed min/max and timestamps. It is not certified compliance evidence. |
| History tab | Durable, per-vehicle audit trail built from API telemetry, alerts, incidents, simulator context and evidence. It survives refresh, restart and stale-vehicle cleanup; the picker also has an All vehicles option. |

---

## Project structure

```
configure-2026/
├── simulator/      Python — publishes vehicle telemetry to Kafka
├── processor/      Python — local fallback using the shared v2 engine
├── api/            FastAPI — consumes Condense output, serves SSE + REST, persists state
├── dashboard/      Next.js — 3D globe + 2D map, alert feed, per-vehicle history, chart panel
├── condense/       Shared rules, application runner, deployment guide and conceptual pipeline YAML
├── tests/          Processor rule tests
└── README.md
```

---

## Setup

### Prerequisites

- Python 3.11+
- Node.js 20+
- Kafka access (credentials provided by Condense workspace)

### 1. Copy and fill in credentials

```bash
cp simulator/.env.example simulator/.env
cp dashboard/.env.local.example dashboard/.env.local
# Create processor/.env and api/.env with the same Kafka variables
# as simulator/.env; set PORT=8000 in api/.env if needed.
# Edit local files and set KAFKA_PASSWORD; never commit secret values.
```

### 2. Install Python dependencies

```bash
cd simulator  && pip install -r requirements.txt
cd ../processor && pip install -r requirements.txt
cd ../api       && pip install -r requirements.txt
```

### 3. Install dashboard dependencies

```bash
cd dashboard && npm install
```

### 4. Configure Condense

Follow `condense/setup.md` for the temperature processor. The deployable Kafka application is `condense/application_main.py` **plus `condense/coldchain.py`** and `condense/requirements.txt`. The YAML is a conceptual design, not an importable deployment or a description of the current runtime.

The deployed custom transform for the dashboard demo is `coldchain-processor` (`ColdChain Processor v6`, version `v6`, one replica). Published versions are immutable; deploy a new version instead of overwriting an existing one.

The context streams use a second, independent transform: `ColdChain Context v7`, built from the self-contained `condense/context_transform.py`, `condense/requirements.txt` and root-level `condense/Dockerfile`. See `condense/context_setup.md`. It consumes the four raw simulator topics and publishes tagged context into the existing `alerts` topic; it does not change v6.

### 5. Start services (four terminals)

```bash
# Terminal 1 — simulator
cd simulator && python main.py

# Terminal 2 — Condense pipeline (runs in Condense workspace, not locally)
#   OR for local development fallback:
cd processor && python main.py

# Terminal 3 — API server
cd api && python main.py

# Terminal 4 — dashboard
cd dashboard && npm run dev
```

Dashboard: http://localhost:3000  
API health: http://localhost:8000/health

---

## Configuration variables

| Variable | Default | Description |
|---|---|---|
| `KAFKA_BOOTSTRAP_SERVERS` | `20.219.168.118:9093` | Condense Kafka broker |
| `KAFKA_SECURITY_PROTOCOL` | `SASL_PLAINTEXT` | Protocol from organisers |
| `KAFKA_USERNAME` | `git-configure` | SCRAM username |
| `KAFKA_PASSWORD` | — | SCRAM password (required) |
| `TEAM_PREFIX` | `git-configure_` | Topic prefix |
| `FLEET_SIZE` | `5` | Number of generated demo vehicles |
| `STOPS_PER_VEHICLE` | `4` | Internal waypoints per vehicle (not published as stops) |
| `SIM_SEED` | — | Optional deterministic simulator seed |
| `PROCESSOR_STATE_DB` | `coldchain_processor.sqlite3` | Processor durable state (persistent disk in Condense) |
| `CONTEXT_GROUP_ID` | `git-configure_condense-context-v7` | v7 consumer group (do not reuse v6) |
| `CONTEXT_STATE_FILE` | `/app/state/context_v7.json` | v7 observed-zone summary state (persistent disk) |
| `ACTIVE_VEHICLE_IDS` | `20101090,…,20101094` | Fleet ids used for synthetic stream correlation |
| `API_STATE_DB` | `api/coldchain_api.sqlite3` | API durable state |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | API URL for dashboard |

---

## Kafka topics

| Topic | Producer | Consumer | Retention |
|---|---|---|---|
| `git-configure_cold-chain.temperature` | Simulator | Condense | 1h |
| `git-configure_cold-chain.doors` | Simulator | Condense | 1h |
| `git-configure_cold-chain.gps` | Simulator | Condense | 1h |
| `git-configure_cold-chain.vehicle-health-raw` | Condense Data Simulator | Context v7 | 30m |
| `git-configure_cold-chain.driver-behavior-raw` | Condense Data Simulator | Context v7 | 30m |
| `git-configure_cold-chain.logistics-raw` | Condense Data Simulator | Context v7 | 30m |
| `git-configure_cold-chain.geofence-raw` | Condense Data Simulator | Context v7 | 30m |
| `git-configure_cold-chain.telemetry` | Condense | API server | 6h |
| `git-configure_cold-chain.alerts` | Condense v6 + Context v7 | API server | 24h |
| `git-configure_cold-chain.compliance` | Condense | API server | 7d |

---

## Tech stack

| Layer | Technology |
|---|---|
| Data simulation | Python 3.11 + confluent-kafka |
| Stream processing | Condense (+ Python fallback) |
| API | FastAPI + Server-Sent Events + SQLite |
| Dashboard | Next.js 14 + TypeScript + Tailwind |
| Map | CesiumJS 1.147 (3D Globe view) + Leaflet (2D view) |
| Charts | Recharts |
| Auth | SASL/SCRAM-SHA-512 |

---

## Limitations and next steps

- The dedicated simulator generates internal waypoints for movement, but the dashboard never draws planned routes or destination markers. Telematics input retains its original GPS; neither source publishes depot/stop schedules. Real deployments need licensed cargo-temperature sensors rather than engine-temperature mapping.
- The API keeps only fresh vehicles in the live fleet (45-second event-time window), but their persisted history and audit records survive stale-vehicle cleanup. Alerts clears stale or recovered events instead of replaying them as current.
- Compliance documents are written to Kafka; a production system would archive them to object storage and generate signed PDFs.
- The YAML is a conceptual design only; deploy the Python application with its shared module and a persistent volume using the platform's supported application mechanism.
- Weather API enrichment (ambient temperature) is not yet wired — would improve root-cause accuracy for summer/winter scenarios.

## Event-time rules and durable incidents (v2)

- Both runners use `condense/coldchain.py`: a real 60-second event-time window, least-squares temperature trend, at least 30 seconds of sample coverage, and no gaps exceeding 20 seconds.
- Upper-limit predictions require a positive trend and estimated crossing within 10 minutes. Stale observations (over 45 seconds old) never support predictions. Duplicate and late measurements do not rewind keyed state.
- An actual hot/cold excursion stays open through `recovering` until 30 seconds of contiguous, fresh readings remain within hysteresis margins. Mixed excursions preserve both minimum and maximum temperature and their original excursion type.
- Telematics `engineTemp - 100` is explicitly labelled `synthetic_engine_temp_mapping`. Absent door and refrigeration observations remain unknown. Original GPS is retained; there is no implicit UK coordinate rewrite. Depots/stops are not inferred.
- Stable incident IDs and full transitions are generated by the processor. Every telemetry update carries the current incident snapshot. The API persists vehicles, incidents, alerts, evidence and event-time chart history in SQLite, and mirrors ingest events into a durable audit table exposed at `GET /api/audit`. Browser refreshes do not reconstruct incidents from a truncated alert list.
- The API clears planned route/stops and publishes only the recent observed GPS trail plus `route_source=gps_trail`. It exposes `/api/history` for chart samples and `/api/audit` for the durable audit trail.
- `PROCESSOR_STATE_DB` defaults to `coldchain_processor.sqlite3` in the runner's working directory. `API_STATE_DB` defaults to `api/coldchain_api.sqlite3`. These local files are ignored by Git. Use **one processor replica and one API replica**, and persistent disks for both databases. SQLite is not distributed checkpointing.
- Processor state and pending outputs are committed together. Outputs are delivered before Kafka offsets are committed; interrupted deliveries can replay stable IDs, which the API deduplicates. Do not run the local processor and the Condense application together.
- The dashboard distinguishes its SSE connection from fresh telemetry. A vehicle without a measurement for 45 seconds is unknown/stale; stale vehicles, recovering vehicles, and cold excursions can never produce “All normal”.
- On upgrade, stop old processors, redeploy the application with the shared module, restart the API, and refresh the dashboard. Historical Kafka records without v2 provenance have unverified causes/trends and are not used to reconstruct authoritative incidents. Existing SQLite history, incidents, alerts, context and evidence are backfilled into the audit table on API startup; in-memory state that was never persisted cannot be recovered automatically.

## Context processor v7

- `condense/context_transform.py` is a second, independent Condense transform, packaged with `condense/requirements.txt` and `condense/Dockerfile`. It consumes the four Data Simulator raw topics and publishes tagged context into the existing `alerts` topic because the team account is limited to 10 topics.
- Context events carry `source=coldchain-context-v7`, `context_kind`, `source_asset_id` and an index-mapped asset label. The API persists them separately and joins them to a vehicle by trailing-number slot without changing its cargo-telemetry freshness.
- Vehicle health and driver behaviour emit warnings on conservative thresholds plus rate-limited nominal summaries. Logistics drops planned route, stop sequence and delivery window. The geofence simulator emits observed GPS, so v7 derives coarse observed grid transitions instead of inventing named zones.
- `ColdChain Processor v6` remains unchanged; do not run the local context runner and a deployed v7 transform at the same time.

### Checks

From the repository root:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

From `dashboard/`:

```powershell
npm test
npx tsc --noEmit --incremental false
```
