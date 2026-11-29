# Architecture

```mermaid
flowchart LR
    Tele[Official telematics simulator<br/>vehicleId, engineTemp, speed, rpm,<br/>fuel, tirePressure, ignition, GPS]
    Sim[Condense Data Simulators<br/>health · driver · logistics · geofence]
    In[(Condense Kafka<br/>git-configure_cold-chain.*)]
    Ctx[Condense Context v7<br/>one replica]
    API[FastAPI<br/>received-field normalizer<br/>SSE + REST]
    DB[(SQLite audit state<br/>received telemetry / context / chart history)]
    UI[Next.js dashboard<br/>3D globe + 2D map]

    Tele -->|cold-chain.temperature| In
    Sim -->|*-raw topics| In
    In --> Ctx
    Ctx -->|cold-chain.alerts<br/>source=coldchain-context-v7| In
    In -->|raw temperature + tagged context| API
    API --> DB
    API --> UI
    UI <-->|SSE snapshot and live events| API
    UI --> Imagery[ArcGIS World Imagery<br/>Cesium CDN tiles]
    UI --> OSM[OpenStreetMap tiles<br/>Leaflet 2D view]

    V6[Condense Processor v6<br/>deployed, unchanged] -->|generated cargo outputs| Ignored[Not consumed by dashboard]
    In --> V6

    classDef condense fill:#0e7490,stroke:#67e8f9,color:#fff;
    classDef store fill:#1e293b,stroke:#94a3b8,color:#fff;
    classDef ignored fill:#374151,stroke:#6b7280,color:#9ca3af;
    class In,Ctx,Tele,Sim condense;
    class DB store;
    class V6,Ignored ignored;
```

## Data flow

1. The official telematics simulator publishes received vehicle fields to `cold-chain.temperature`. The four Condense Data Simulators publish raw context streams to their `*-raw` topics.
2. Context v7 consumes those raw streams and publishes normalized, tagged context to the existing `cold-chain.alerts` topic. It joins each source asset to a fleet slot by trailing number and preserves the original asset ID.
3. FastAPI consumes only the raw `temperature` topic and `source=coldchain-context-v7` records from `alerts`. It normalizes received fields, derives observed GPS trails, prunes vehicles older than the 45-second event-time freshness window, and persists an audit trail in SQLite.
4. The Next.js dashboard renders a satellite 3D globe and a 2D Leaflet map from the same live feed. It shows received engine metrics and context rules only. No cargo temperature, setpoint, breach, planned route, stop or depot is inferred.

## Provenance of displayed values

| Value | Received or derived | Source |
|---|---|---|
| Engine temp, RPM, speed, fuel, ignition, tyre pressure, GPS | Received | `cold-chain.temperature` |
| Coolant temp and context warnings | Received via context | tagged records in `cold-chain.alerts` |
| Warning trend, area baseline, driver density, zone dwell | Derived from received data | SQLite audit and `zone_observations` |
| Cargo temp, setpoint, door state, refrigeration state | Not received | not displayed or claimed |

## Why v6 is not in the dashboard path

`ColdChain Processor v6` remains deployed and unchanged for the original temperature exercise. Its telemetry and compliance outputs contain generated cargo values (`temperature_source=synthetic_engine_temp_mapping`, `cargo_type=synthetic_pharmaceuticals`). The API deliberately ignores those outputs so the demo presents only fields actually received from the datastream. The local `processor/main.py` is a development fallback for those original rules and must not run alongside the Condense application.

## External services

- OSRM demo router generates simulator movement loops; its geometry is never published as a planned route or destination.
- ArcGIS World Imagery supplies raster tiles for the globe; required imagery credit is shown in the UI.
- OpenStreetMap supplies raster tiles for the 2D map; Leaflet attribution is retained.
- jsDelivr CDN supplies the CesiumJS build. No Cesium ion token is used.
