# ColdChain Intelligence

**Configure 2026 Hackathon** — Real-time cold-chain compliance monitoring powered by Condense.

Provides event-time temperature-excursion early warnings, unconfirmed suspected causes, and durable incident evidence through a Condense-hosted Kafka application. Demo temperature profiles are synthetic, not validated pharmaceutical limits. Evidence is not certified compliance or tamper-evident storage.

---

## Architecture

```
Vehicles (simulated)
  │  temperature events (5 s)
  │  door events (open/close)
  │  GPS events (10 s)
  ▼
Kafka input topics
  git-configure_cold-chain.temperature
  git-configure_cold-chain.doors
  git-configure_cold-chain.gps
  │
  ▼
╔══════════════════════════════════════╗
║          Condense Pipeline           ║
║  Shared v2 Kafka application         ║
║  Event-time temperature trend       ║
║  Incident and recovery state        ║
║  Durable state + output routing     ║
║  Door/GPS inputs: local runner only ║
╚══════════════════════════════════════╝
  │
  ▼
Kafka output topics
  git-configure_cold-chain.telemetry   ← enriched stream
  git-configure_cold-chain.alerts      ← non-normal events
  git-configure_cold-chain.compliance  ← breach evidence
  │
  ▼
FastAPI (SSE)  →  Next.js dashboard
```

---

## Demo scenarios

The simulator auto-injects these events (time from start):

| Time | Vehicle | Event |
|---|---|---|
| t+120s | V003 PharmaExpress-01 (vaccines) | Refrigeration unit failure — temperature rises 0.4°C/min |
| t+300s | V005 BioCourier-01 (blood samples) | Door left open at unscheduled stop |
| t+360s | V005 | Door closes — temperature starts recovering |
| t+600s | V003 | Unit repaired — recovering to setpoint |

With the dedicated simulator, V003 warms after t+120s. Warnings and projections depend on actual event-time coverage and the configured horizon; do not hard-code a six-minute lead-time claim. After an actual excursion, evidence is generated only after a confirmed safe recovery dwell. Telematics demo inputs have different, uncontrolled trajectories.

---

## Project structure

```
configure-2026/
├── simulator/      Python — publishes vehicle telemetry to Kafka
├── processor/      Python — dev fallback that mirrors the Condense pipeline
├── api/            FastAPI — consumes Condense output, serves SSE + REST
├── dashboard/      Next.js — live vehicle map, alert feed, compliance viewer
├── condense/       Shared rules, application runner, deployment guide and conceptual pipeline YAML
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

Follow `condense/setup.md`. The deployable Kafka application is `condense/application_main.py` **plus `condense/coldchain.py`** and `condense/requirements.txt`. The YAML is a conceptual design, not an importable deployment or a description of the current runtime.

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
| `KAFKA_USERNAME` | `git-configure` | SCRAM username |
| `KAFKA_PASSWORD` | — | SCRAM password (required) |
| `TEAM_PREFIX` | `git-configure_` | Topic prefix |
| `AMBIENT_TEMP_C` | `22` | Ambient temperature for door-open simulation |
| `TEMP_INTERVAL_S` | `5` | Temperature publish interval |
| `GPS_INTERVAL_S` | `10` | GPS publish interval |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | API URL for dashboard |

---

## Kafka topics

| Topic | Producer | Consumer | Retention |
|---|---|---|---|
| `git-configure_cold-chain.temperature` | Simulator | Condense | 1h |
| `git-configure_cold-chain.doors` | Simulator | Condense | 1h |
| `git-configure_cold-chain.gps` | Simulator | Condense | 1h |
| `git-configure_cold-chain.telemetry` | Condense | API server | 6h |
| `git-configure_cold-chain.alerts` | Condense | API server | 24h |
| `git-configure_cold-chain.compliance` | Condense | API server | 7d |

---

## Tech stack

| Layer | Technology |
|---|---|
| Data simulation | Python 3.11 + confluent-kafka |
| Stream processing | Condense (+ Python fallback) |
| API | FastAPI + Server-Sent Events |
| Dashboard | Next.js 14 + TypeScript + Tailwind |
| Map | Leaflet + react-leaflet |
| Charts | Recharts |
| Auth | SASL/SCRAM-SHA-512 |

---

## Limitations and next steps

- The dedicated simulator uses synthetic London waypoints. Telematics input retains its original GPS; it does not carry depot/stop schedules. Real deployments need licensed cargo-temperature sensors rather than engine-temperature mapping.
- Compliance documents are written to Kafka; a production system would archive them to object storage and generate signed PDFs
- The YAML is a conceptual design only; deploy the Python application with its shared module and a persistent volume using the platform's supported application mechanism.
- Weather API enrichment (ambient temperature) is not yet wired — would improve root-cause accuracy for summer/winter scenarios

## Event-time rules and durable incidents (v2)

- Both runners use `condense/coldchain.py`: a real 60-second event-time window, least-squares temperature trend, at least 30 seconds of sample coverage, and no gaps exceeding 20 seconds.
- Upper-limit predictions require a positive trend and estimated crossing within 10 minutes. Stale observations (over 45 seconds old) never support predictions. Duplicate and late measurements do not rewind keyed state.
- An actual hot/cold excursion stays open through `recovering` until 30 seconds of contiguous, fresh readings remain within hysteresis margins. Mixed excursions preserve both minimum and maximum temperature and their original excursion type.
- Telematics `engineTemp - 100` is explicitly labelled `synthetic_engine_temp_mapping`. Absent door and refrigeration observations remain unknown. Original GPS is retained; there is no implicit UK coordinate rewrite. Depots/stops are not inferred.
- Stable incident IDs and full transitions are generated by the processor. Every telemetry update carries the current incident snapshot. The API persists vehicles, incidents, alerts, evidence and 30 minutes of event-time chart history in SQLite. Browser refreshes do not reconstruct incidents from a truncated alert list.
- `PROCESSOR_STATE_DB` defaults to `coldchain_processor.sqlite3` in the runner's working directory. `API_STATE_DB` defaults to `api/coldchain_api.sqlite3`. These local files are ignored by Git. Use **one processor replica and one API replica**, and persistent disks for both databases. SQLite is not distributed checkpointing.
- Processor state and pending outputs are committed together. Outputs are delivered before Kafka offsets are committed; interrupted deliveries can replay stable IDs, which the API deduplicates. Do not run the local processor and the Condense application together.
- The dashboard distinguishes its SSE connection from fresh telemetry. A vehicle without a measurement for 45 seconds is unknown/stale; stale vehicles, recovering vehicles, and cold excursions can never produce “All normal”.
- On upgrade, stop old processors, redeploy the application with the shared module, restart the API, and refresh the dashboard. Historical Kafka records without v2 provenance have unverified causes/trends and are not used to reconstruct authoritative incidents. New durable histories start with v2 output; old lost in-memory history cannot be recovered automatically.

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
