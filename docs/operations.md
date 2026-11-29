# Operations and restart recovery

## Current attention versus history

Alerts is a current attention queue: one temperature issue per fresh vehicle,
including recovery. The original transition can be old while fresh measurements
still confirm an unresolved issue. Cards show the latest temperature and a
separate last-update time. Original transitions remain in History and audit.

The 45-second threshold is for measurement freshness, not incident age. Stale
vehicles remain visible as Unknown with last-observed values. They are not
deleted, marked healthy, or automatically resolved.

## Sessions and documents

A new authoritative processor session supersedes older open sessions for the
same vehicle. Older records are retained as Interrupted with a reason; their
recovery/end time is not invented. Startup reconciles legacy duplicate sessions
without deleting their original audit records.

Docs includes draft reports for open/interrupted incidents. After confirmed
recovery, the report with the same ID becomes final. Drafts have no confirmed
end time. CSV/print exports include report status. These are incident summaries,
not certified compliance or cryptographically sealed evidence.

## Processor checkpoints: no new Kafka topic or Condense volume

Both runners publish a `_checkpoint` inside `cold-chain.telemetry`, using the
existing topic. It contains the event-time window, local state, pending transition
and final-evidence outputs. Full incident transport timelines are bounded to 128
recent transitions; the API merges them with its durable complete timeline.
Measurements/audit records do not duplicate checkpoint data or entire timelines.

Before consuming input, a runner reads a fixed snapshot of the retained output
topic and restores only the newest checkpoint per vehicle. Pending outputs can
replay with stable IDs; the backend deduplicates them. Restoration fails closed
on timeout/network errors rather than starting with partially restored state.

SQLite is a writable local cache, not a required persistent Condense volume.
Checkpoint recovery works after cache loss only while a relevant checkpoint is
retained and Kafka is available. It cannot recover records from before the first
checkpoint or checkpoints already expired by retention. There is no claim of
exactly-once delivery, unlimited retention, or protection beyond Kafka's own
availability/replication guarantees. Use **one processor replica**; distributed
state/rebalance recovery is not implemented.

The API uses a stable consumer group to resume committed offsets, including
messages produced during API downtime. Its SQLite history database still needs
durable hosting/backup for long-term history. One API instance should serve all
dashboard clients; independent API databases are not synchronised replicas.

## Configuration

| Variable | Default / meaning |
| --- | --- |
| `API_GROUP_ID` | `<team-prefix>api-server`; stable across API restarts |
| `API_AUTO_OFFSET_RESET` | `earliest`; applies only when the group has no valid saved offset |
| `PROCESSOR_GROUP_ID` | `<team-prefix>condense-processor-v2` |
| `PROCESSOR_STATE_DB` | Writable local cache file; `/app/state/coldchain_processor.sqlite3` in Condense |
| `CHECKPOINT_RESTORE_TIMEOUT_SECONDS` | `120`; increase for a large retained topic |
| `API_STATE_DB` | Backend history database; keep this file between restarts |

All Kafka group names must use the assigned team prefix. Do not start the local
processor and the deployed processor together.

## Activate this upgrade

1. Stop the old API in its terminal and start the updated `api/main.py`. Its
   database migration retains records and reconciles older sessions.
2. Stop the old processor instance before deploying a replacement.
3. Bundle updated `condense/application_main.py` as `main.py` and updated
   `condense/coldchain.py` together, with Kafka dependencies. Keep the directory
   containing `PROCESSOR_STATE_DB` writable. No persistent mount is required.
4. Verify startup logs show checkpoint restoration before input consumption.
   A first deployment may restore zero checkpoints; later output creates them.
5. Refresh the dashboard. Five fresh breaching vehicles should produce five
   current attention cards, regardless of original transition age.
6. Check Docs for DRAFT reports; inject controlled safe readings to demonstrate
   recovery and finalisation. Do not fake a resolution to populate documents.
7. Stop input for over 45 seconds: trucks must remain as Unknown and the header
   must stop claiming live telemetry.

The context processor is separate: its discovery/summary cache remains local.
Its demo index associations are not proof of physical identity or breach cause.
