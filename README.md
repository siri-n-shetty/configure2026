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

The simulator auto-injects these events (time from start):

| Time | Vehicle | Event |
|---|---|---|
| t+120s | V003 PharmaExpress-01 (vaccines) | Refrigeration unit failure — temperature rises 0.4°C/min |
| t+300s | V005 BioCourier-01 (blood samples) | Door left open at unscheduled stop |
| t+360s | V005 | Door closes — temperature starts recovering |
| t+600s | V003 | Unit repaired — recovering to setpoint |

At t+120s you should see the pipeline classify V003 as `warning`, then `predicted_breach` within ~90s (breach predicted 6 minutes out), and finally `active_breach` once temperature deviation ≥ 2°C. A compliance document is auto-generated when severity returns to `normal`.

### Dashboard views

- **3D briefing globe** — first load shows all vehicles on a CesiumJS globe with severity markers; switch between **Markers** and **Heat view**. Imagery is OpenStreetMap, so no Cesium ion token is required.
- **Operations map** — “Enter Operations” switches to the 2D Leaflet map with live alerts and compliance panels. The operator name is stored in `localStorage`; this is a demo UI gate, not authentication.
- **Routes** — dashed blue lines are planned waypoints; solid severity-coloured lines are the travelled trail assembled by the API from telemetry. Click any vehicle card or marker to focus the camera.

---

## Project structure

```
configure-2026/
├── simulator/      Python — publishes vehicle telemetry to Kafka
├── processor/      Python — dev fallback that mirrors the Condense pipeline
├── api/            FastAPI — consumes Condense output, serves SSE + REST
├── dashboard/      Next.js — live vehicle map, alert feed, compliance viewer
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
| Map | CesiumJS (3D briefing globe) + Leaflet (2D operations map) |
| Charts | Recharts |
| Auth | SASL/SCRAM-SHA-512 |

---

## Limitations and next steps

- Vehicle routes are simulated (London waypoints) — a production version would ingest real GPS via MQTT or HTTP
- Compliance documents are written to Kafka; a production system would archive them to object storage and generate signed PDFs
- The Condense pipeline uses generic YAML notation — adapt field names to Condense's exact DSL if it differs
- Weather API enrichment (ambient temperature) is not yet wired — would improve root-cause accuracy for summer/winter scenarios
