# ColdChain Intelligence

**Configure 2026 Hackathon** — Real-time cold-chain compliance monitoring powered by Condense.

Predicts refrigeration failures *before* a breach occurs, classifies the root cause (unit failure vs door incident), and auto-generates tamper-evident compliance documents — all through a live Condense streaming pipeline.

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
║  1. Sliding-window rate-of-change    ║
║  2. Door-state join                  ║
║  3. Severity classification          ║
║  4. Alert filter                     ║
║  5. GPS enrichment                   ║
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

Vehicle identities and internal waypoints are generated at startup — nothing is baked into the source. The simulator injects these events against the generated fleet (IDs shown are the default 5-vehicle run):

| Time | Vehicle | Event |
|---|---|---|
| t+120s | 3rd generated vehicle | Refrigeration unit failure — temperature rises 0.4°C/min |
| t+300s | 5th generated vehicle | Door left open at unscheduled stop |
| t+360s | 5th generated vehicle | Door closes — temperature starts recovering |
| t+600s | 3rd generated vehicle | Unit repaired — recovering to setpoint |

At t+120s you should see the pipeline classify that vehicle as `warning`, then `predicted_breach` within ~90s (breach predicted 6 minutes out), and finally `active_breach` once temperature deviation ≥ 2°C. A compliance document is auto-generated when severity returns to `normal`.

Set `FLEET_SIZE`, `STOPS_PER_VEHICLE` and optionally `SIM_SEED` in `simulator/.env` to change the generated network; the dashboard follows whatever the API publishes. A new simulator run publishes a new run ID, so stale GPS trails are discarded instead of drawing jumps between old and new coordinates.

### Dashboard views

- **3D Globe view** — first load shows clustered vehicle counts on satellite imagery. Clusters are large at global zoom and smaller at regional zoom; cluster labels show the vehicle count and the number of affected vehicles when non-zero. Once you zoom past the regional threshold, the globe switches to individual vehicle markers (bounded to 200). Imagery comes from ArcGIS World Imagery, so no Cesium ion token is required. The camera starts with a global view and does not fly anywhere automatically.
- **2D view** — switches to the 2D Leaflet map. Both views share the same fleet selector, live feed and selected-vehicle detail card. There is no operator login or name field; the UI is intentionally minimal. Switching modes copies the current centre and zoom so it behaves like a theme change. Clicking an alert selects its vehicle and re-centres the active map.
- **Sidebar** — Fleet, Alerts, History and Docs are fixed-width tabs with a shared scroll area, so new alerts cannot resize the page. Every fleet row has a **History →** shortcut. The History tab lets you pick any vehicle and shows its API telemetry samples, alerts and compliance records in one timeline; the picker itself does not move the map.
- **Routes** — every vehicle gets a fresh, randomly generated sequence of internal waypoints at simulator startup; OSRM turns each sequence into a closed road loop, with a straight fallback if the service is offline. Only vehicles, route geometry and route source are published to the API. No stops or depots are invented: the map renders stop/depot markers only if the API explicitly supplies them. The dashboard has no hardcoded fleet. On the globe, paths are drawn at ellipsoid height so they hug the surface. To keep the map readable at fleet scale, only the selected vehicle draws paths: dashed cyan = planned road route, solid severity colour = recent GPS trail. Markers cluster when zoomed out; cluster counts include affected-vehicle totals. Stale IDs and implausible GPS points are filtered by the API.

### Reading the metrics

| Metric | Meaning |
|---|---|
| Setpoint | Temperature the fridge unit is programmed to hold. Vaccines/insulin require -20°C under EU GDP / FDA guidance; above that, cargo is potentially destroyed and must be reported. |
| Deviation | Current temperature above setpoint. +0°C is perfect, +2°C is the breach threshold, +36°C means total refrigeration failure. |
| Rate of change | How fast temperature is rising, in °C/min. Estimated time to breach is roughly `(2 - deviation) / rate`; this is the predictive metric. |
| Compliance tab | An audit document is generated when a breach resolves, recording who/what/when, peak temperature and duration. HIGH RISK means pharmaceutical cargo breached and may need destruction. |

---

## Project structure

```
configure-2026/
├── simulator/      Python — publishes vehicle telemetry to Kafka
├── processor/      Python — dev fallback that mirrors the Condense pipeline
├── api/            FastAPI — consumes Condense output, serves SSE + REST
├── dashboard/      Next.js — live vehicle map, alert feed, per-vehicle history, compliance viewer
├── condense/       Pipeline YAML + step-by-step setup guide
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
cp processor/.env.example processor/.env
cp api/.env.example api/.env
cp dashboard/.env.local.example dashboard/.env.local
# Edit each file and set KAFKA_PASSWORD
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

Follow `condense/setup.md` to:
1. Create the six Kafka topics
2. Configure the five-stage pipeline
3. Wire the three output sinks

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
| Map | CesiumJS (3D Globe view) + Leaflet (2D view) |
| Charts | Recharts |
| Auth | SASL/SCRAM-SHA-512 |

---

## Limitations and next steps

- Vehicle movements are simulated along London road geometry — a production version would ingest real GPS via MQTT or HTTP; stop/depot markers are rendered only when the API supplies them
- Compliance documents are written to Kafka; a production system would archive them to object storage and generate signed PDFs
- The Condense pipeline uses generic YAML notation — adapt field names to Condense's exact DSL if it differs
- Weather API enrichment (ambient temperature) is not yet wired — would improve root-cause accuracy for summer/winter scenarios
