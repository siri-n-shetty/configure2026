# Architecture

```mermaid
flowchart LR
    Sim[Simulator<br/>Python] -->|temperature / doors / GPS| In[(Condense Kafka<br/>git-configure_cold-chain.*)]
    Sim -->|road geometry for movement only| OSRM[OSRM demo router<br/>closed road loops]
    In --> Proc[Condense application<br/>ColdChain v2 engine]
    Proc -->|telemetry| OutT[(telemetry topic)]
    Proc -->|alerts| OutA[(alerts topic)]
    Proc -->|compliance| OutC[(compliance topic)]
    OutT --> API[FastAPI consumer<br/>SSE + REST]
    OutA --> API
    OutC --> API
    API --> DB[(SQLite durable state<br/>vehicles / incidents / alerts / evidence / history)]
    API --> UI[Next.js dashboard<br/>3D globe + 2D map]
    UI <-->|SSE snapshot and live events| API
    UI --> Imagery[ArcGIS World Imagery<br/>Cesium CDN tiles]
    UI --> OSM[OpenStreetMap tiles<br/>Leaflet 2D view]

    classDef condense fill:#0e7490,stroke:#67e8f9,color:#fff;
    classDef store fill:#1e293b,stroke:#94a3b8,color:#fff;
    class In,Proc,OutT,OutA,OutC condense;
    class DB store;
```

## Data flow

1. The simulator generates a fresh fleet, internal waypoints and closed OSRM road loops at startup. It publishes temperature every 5 seconds, door events and GPS events to team-prefixed Condense Kafka topics.
2. The Condense application consumes **temperature** as the authoritative cargo stream and uses door/GPS observations only as labelled context. It computes event-time trend, severity, suspected cause, incident state and recovery evidence, then routes telemetry, alerts and compliance records back to Kafka.
3. The FastAPI service consumes those output topics, rejects implausible GPS, prunes vehicles older than the 45-second event-time freshness window, persists durable state in SQLite, and exposes REST plus Server-Sent Events.
4. The Next.js dashboard renders a satellite 3D globe and a 2D Leaflet map from the same live feed. Mode switching preserves camera centre and zoom. Only the selected vehicle draws its observed GPS trail; no planned route, stop or destination is shown because the feed does not provide one.

## Local fallback

`processor/main.py` can run the same `condense/coldchain.py` engine locally when the Condense application is not deployed. Do not run the local processor and the Condense application at the same time; both would consume the same input topics.

## External services

- OSRM demo router generates simulator movement loops; the route geometry is not published as a planned route or destination.
- ArcGIS World Imagery raster tiles for the globe; Esri/Maxar/Earthstar Geographics credit is shown in the globe.
- OpenStreetMap raster tiles for the 2D map; Leaflet attribution is retained.
- jsDelivr CDN for the CesiumJS build. No Cesium ion token is used.
