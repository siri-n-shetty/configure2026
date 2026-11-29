# Demo video script (under 5 minutes)

Keep the recording to about 4:30 so there is margin.

| Time | Show | Narration |
|---|---|---|
| 0:00–0:25 | Repo README and Condense application page | “ColdChain Intelligence is a live fleet monitor built on Condense Kafka. The dashboard consumes raw telematics and tagged context directly from team-prefixed topics; it does not invent cargo values.” |
| 0:25–0:55 | Simulator terminal starting | “The official simulator publishes the received vehicle fields: engine temperature, speed, RPM, fuel, ignition, tyre pressures and GPS. The Condense Data Simulators publish separate health, driver, logistics and geofence streams.” Show startup lines and first Kafka events. |
| 0:55–1:35 | Condense v7 transform logs / topics | “A dedicated context transform v7 joins those separate asset pools to the fleet by a trailing-number index. It preserves the original source asset ID and publishes tagged context through the existing alerts topic.” Show v7 logs and the tagged alert records. |
| 1:35–2:10 | Globe first load | “The dashboard opens on a satellite globe with count-based clusters. There is no camera fly-to and no operator name. Zoom in to reveal individual vehicles.” Show the cluster-to-marker transition. |
| 2:10–2:50 | Fleet Brief | “The Fleet Brief turns received data into a ranked conclusion: which vehicle needs attention, the warning trend, the observed-area baseline, driver-behaviour warning density and zone dwell time. Every value is either received or explicitly derived.” Point to each column. |
| 2:50–3:15 | Select a vehicle | “Selecting a ranked vehicle draws only its observed GPS trail. The feed has no planned route or destination, so none is drawn.” Show the selected panel with received engine, speed, fuel and ignition fields. |
| 3:15–3:40 | Why this conclusion? | “Details adds RPM, tyre pressures and observed coordinates. The conclusion panel lists the exact received or derived evidence behind the ranking.” Switch to 2D and open **Details & chart**. |
| 3:40–4:05 | Context cards | “Health, driver-safety, shipment and observed-zone cards show the actual simulator metrics. Yellow means a received rule threshold was crossed; green means no warning rule was crossed. `live` only describes freshness.” Scroll through the context cards and the explicit asset-mapping note. |
| 4:05–4:30 | Alert and History | “When a context warning is fresh it appears in Alerts and clears when superseded or stale. History is the durable audit trail; it keeps received telemetry and context observations in SQLite across refreshes and restarts, with an All-vehicles selector.” Show the live warning and the History tab. |
| 4:30–4:48 | Provenance and API health | “Incidents and Docs state clearly that no cargo breach or compliance evidence is inferred from the received streams. The health endpoint distinguishes a connected pipeline from actually live data.” Show the provenance table and `/health`. |
| 4:48–4:58 | Repo SHA | “The judged commit SHA is shown here.” Show the final full commit SHA. |

## Fallback if Kafka is unavailable

If the live feed drops during the recording, use the **Replay** button in the dashboard header. It plays the static received-event recording in `dashboard/public/replay/received-session.json` through the same fleet brief, alerts, detail panel and history views. Show the `recorded` header badge and the replay control strip, and say: “This is a recorded replay of received Condense events, not a live Kafka connection. The same received-only rules apply.” Switch back with **Live** once the feed recovers.

### Provenance table to show

| Value | Received or derived | Source |
|---|---|---|
| Engine temp, RPM, speed, fuel, ignition, tyre pressure, GPS | Received | `cold-chain.temperature` |
| Coolant temp and context warnings | Received via context | tagged records in `cold-chain.alerts` |
| Warning trend, area baseline, driver density, zone dwell | Derived from received data | SQLite audit and `zone_observations` |
| Cargo temp, setpoint, door, refrigeration | Not received | not displayed or claimed |

## What to disclose verbally

- Engine temperature is a received telematics field, **not** a cargo sensor. No setpoint, allowed range, door state or refrigeration state is available in the datastream.
- The context streams come from separate Condense simulators and are joined by an index mapping; the original asset IDs remain visible and no common physical identity is claimed.
- Yellow is a rule threshold crossed on received fields. Green is “no warning rule crossed”, not certified safety. `live` is freshness only.
- The Fleet Brief is a rule-based attention ranking, not breakdown prediction. Area baselines, warning density and dwell time are derived from previous received observations; they are not planned routes, driver identities, road types or schedule claims.
- Imagery comes from ArcGIS World Imagery and OpenStreetMap; CesiumJS is loaded from jsDelivr. No Cesium ion token is used.
- The deployed `ColdChain Processor v6` remains unchanged; its generated cargo values are intentionally not shown in this dashboard.
