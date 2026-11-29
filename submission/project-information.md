# Project Information

## Project title

**Cargora** — received-only vehicle operations dashboard

## Short description

Cargora turns Condense Kafka telemetry and context streams into a live fleet view with explainable warnings, a 3D globe, a 2D map, an alerts feed and a SQLite-backed audit history. Every displayed value is either received from the datastream or explicitly derived from received data. The dashboard does not display cargo temperature, setpoint, door state, refrigeration state, planned routes, stops or depots.

## Target user

Fleet operations reviewers, dispatch staff and hackathon judges who need to answer one question quickly: **which vehicle needs attention now, and why?**

The demo is designed for a small fleet reviewer rather than a safety-certified control room. A user can select a vehicle on the globe or map, inspect its received engine metrics and context observations, and then move from Alerts to History to see how the current state was reached.

## Mobility problem

Live fleet streams are fragmented. Telematics, vehicle-health, driver-behaviour, logistics and observed-zone events arrive as separate Kafka topics, and a polished dashboard can easily imply facts that were never received. Cargora solves the demo problem by:

- joining the streams through Condense instead of feeding the dashboard directly from a simulator;
- showing one clear attention card per fresh warning context kind;
- keeping nominal, stale and superseded observations in History instead of the live Alerts feed;
- displaying received metric names and source asset IDs so the user can audit each conclusion;
- ranking vehicles by attention need, not by predicting breakdown.

The fleet view is honest about freshness: a vehicle becomes stale after 45 seconds without telemetry, and `live` means fresh data only, not certified safety.
