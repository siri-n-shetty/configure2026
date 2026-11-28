# Condense Setup Guide

## 1. Create Kafka topics

In your Condense workspace, create these six topics (all prefixed `git-configure_`):

| Topic | Partitions | Retention | Purpose |
|---|---|---|---|
| `git-configure_cold-chain.temperature` | 2 | 1h | Raw temp readings (simulator → Condense) |
| `git-configure_cold-chain.doors` | 2 | 1h | Door open/close events |
| `git-configure_cold-chain.gps` | 2 | 1h | GPS pings |
| `git-configure_cold-chain.telemetry` | 2 | 6h | Enriched telemetry (Condense → dashboard) |
| `git-configure_cold-chain.alerts` | 2 | 24h | Alert events (Condense → dashboard) |
| `git-configure_cold-chain.compliance` | 2 | 7d | Compliance evidence (long retention) |

---

## 2. Configure the pipeline in Condense

The pipeline in `pipeline.yaml` defines five transforms. Configure each as a stage in your Condense workspace:

### Stage 1 — Rate of change (`rate-of-change`)
- **Input**: `git-configure_cold-chain.temperature`
- **Transform**: Sliding 60-second window grouped by `vehicle_id`
- **Compute**:
  - `rate_of_change_per_min = (last_temp - first_temp) / window_seconds * 60`
  - `window_min_temp = MIN(temperature_celsius)`
  - `window_max_temp = MAX(temperature_celsius)`

### Stage 2 — Door join (`join-temp-door`)
- **Input**: output of Stage 1 + `git-configure_cold-chain.doors`
- **Transform**: Stream-table join on `vehicle_id`
- **Adds**: `door_state` (latest value: `open` or `closed`, default `closed`)

### Stage 3 — Classification (`classify`)
- **Input**: output of Stage 2
- **Transform**: Map (computed fields)
- **Adds**:
  - `severity`: `normal` / `warning` / `predicted_breach` / `active_breach`
  - `cause`: `normal_operation` / `door_open` / `refrigeration_failure`
  - `predicted_breach_minutes`: time until breach at current rate (nullable)

**Classification rules (keep in sync with `processor/main.py`):**

```
deviation ≥ 2.0°C                       → active_breach
rate ≥ 0.30°C/min AND door = closed     → predicted_breach
rate ≥ 0.15°C/min                       → warning
otherwise                               → normal
```

**Cause rules:**
```
door_state = open                       → door_open
rate ≥ 0.15 AND door = closed           → refrigeration_failure
otherwise                               → normal_operation
```

### Stage 4 — Alert filter (`filter-alerts`)
- **Input**: output of Stage 3
- **Transform**: Filter — keep only records where `severity != 'normal'`

### Stage 5 — GPS enrichment (`enrich-gps`)
- **Input**: output of Stage 3 + `git-configure_cold-chain.gps`
- **Transform**: Stream-table join on `vehicle_id`
- **Adds**: `latitude`, `longitude` (latest GPS fix)

---

## 3. Configure sinks

| Output topic | Input stage | Filter |
|---|---|---|
| `git-configure_cold-chain.telemetry` | enrich-gps | none |
| `git-configure_cold-chain.alerts` | filter-alerts | none |
| `git-configure_cold-chain.compliance` | classify | `severity = 'active_breach'` |

---

## 4. Verify the pipeline

Run the simulator:
```bash
cd simulator && python main.py
```

Check that messages appear in all six topics via the Condense monitoring UI.

At `t+120s`, the third generated vehicle begins a refrigeration failure — you should see:
1. `telemetry` messages with `severity: warning` then `predicted_breach`
2. An `alerts` message with `predicted_breach_minutes` set
3. After `t+600s` (repair), a `compliance` message when severity drops back to `normal`

---

## Fallback: Python processor

If Condense pipeline setup takes time, the Python processor runs the same logic locally:

```bash
cd processor && python main.py
```

This keeps the full end-to-end system working during development.
