# Architecture Diagram

The diagram renders natively on GitHub.

```mermaid
flowchart LR
    Tele[Official telematics simulator<br/>vehicleId, engineTemp, speed, rpm,<br/>fuel, tirePressure, ignition, GPS]
    Sim[Condense Data Simulators<br/>health · driver · logistics · geofence]
    In[(Condense Kafka<br/>git-configure_cold-chain.*)]
    Ctx[Condense Context v7<br/>one replica<br/>five-ID demo seed]
    API[FastAPI<br/>received-field normalizer<br/>SSE + REST]
    DB[(SQLite audit state<br/>received telemetry / context / chart history)]
    UI[Cargora dashboard<br/>Next.js 14<br/>3D globe + 2D map]

    Tele -->|cold-chain.temperature| In
    Sim -->|*-raw topics| In
    In --> Ctx
    Ctx -->|cold-chain.alerts<br/>source=coldchain-context-v7| In
    In -->|raw temperature + tagged context| API
    API --> DB
    API <-->|SSE snapshot and live events| UI

    UI --> Imagery[ArcGIS World Imagery<br/>Cesium CDN tiles]
    UI --> OSM[OpenStreetMap tiles<br/>Leaflet 2D view]
    Sim --> OSRM[OSRM demo router<br/>simulator movement only]

    V6[ColdChain Processor v6<br/>deployed, unchanged] -->|generated cargo outputs| Ignored[Not consumed by dashboard]
    In --> V6

    classDef condense fill:#0e7490,stroke:#67e8f9,color:#fff;
    classDef store fill:#1e293b,stroke:#94a3b8,color:#fff;
    classDef ignored fill:#374151,stroke:#6b7280,color:#9ca3af;
    class In,Ctx,Tele,Sim condense;
    class DB store;
    class V6,Ignored ignored;
```

## Data flow

1. Official telematics publishes received vehicle fields to `cold-chain.temperature`. Four Condense Data Simulators publish raw context streams to their `*-raw` topics.
2. `ColdChain Context v7` consumes the raw context streams and the temperature topic, then publishes tagged context into the existing `cold-chain.alerts` topic. Source asset IDs are preserved, and the demo index association is labelled.
3. FastAPI consumes raw `temperature` records and only context-tagged records from `alerts`. It normalizes received fields, derives observed GPS trails, applies the 45-second freshness window and persists an audit trail in SQLite.
4. The Next.js dashboard renders a 3D globe and a 2D map from the same feed. Alerts is live-only; History is the durable audit trail. No cargo temperature, setpoint, door, refrigeration state, planned route, stop or depot is inferred.

## Provenance

| Value | Received or derived | Source |
|---|---|---|
| Engine temperature, RPM, speed, fuel, ignition, tyre pressure, GPS | Received | `cold-chain.temperature` |
| Coolant temperature and context warnings | Received via context | tagged records in `cold-chain.alerts` |
| Warning trend, area baseline, driver density, zone dwell | Derived from received data | SQLite audit and `zone_observations` |
| Cargo temperature, setpoint, door state, refrigeration state | Not received | not displayed or claimed |

## External services

- OSRM demo router generates simulator movement loops; its geometry is never published as a planned route or destination.
- ArcGIS World Imagery supplies raster tiles for the globe; imagery credit is shown in the UI.
- OpenStreetMap supplies raster tiles for the 2D map; Leaflet attribution is retained.
- jsDelivr CDN supplies the CesiumJS build. No Cesium ion token is used.
