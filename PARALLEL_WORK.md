# Parallel work agreement

Base SHA: `8ba7ea41dc56963889dad15788920fc87cb88810`

## Branches and worktrees

| Role | Branch | Worktree | Owner |
|---|---|---|---|
| UI / presentation / replay | `feat/ui-parallel` | `configure2026-ui` | Shashwat / UI side |
| Backend / Condense / simulator | `feat/backend-parallel` | `configure2026-backend` | Siri / backend side |
| Integration | `feat/cesium-frontend` | `configure2026` | Merge target |

## File ownership

UI side owns:

```text
dashboard/**
README.md
docs/demo-script.md
docs/writeup.md
docs/architecture.md
docs/declarations.md
dashboard/public/replay/**
```

Backend side owns:

```text
api/**
condense/**
simulator/**
common/**
processor/**
tests/**
docs/operations.md
```

## Rules

1. Never edit files owned by the other side.
2. Before every push:
   ```bash
   git fetch --all --prune
   git merge origin/feat/cesium-frontend
   ```
   Resolve conflicts with the owner of the affected file.
3. Do not force push or rewrite shared history.
4. Keep one API replica and one processor replica.
5. Do not delete SQLite state or audit history.
6. Never put `KAFKA_PASSWORD` in code, docs, logs, or commits.
7. When a branch is ready, merge it into `feat/cesium-frontend`; the other side then fetches and merges that update.

## Current work

- UI side: static received-event replay, per-field provenance, demo polish.
- Backend side: Condense deployment fixes, simulator continuity checks, any decision-engine follow-up.
