# Deployment

Nothing is deployed. Deploy only with the owner's approval. Production is **not** ready (see SECURITY.md).

| Step | Command |
|---|---|
| Install | `npm ci --include=dev` (the build needs TypeScript, a development dependency) |
| Build | `npm run build` (also copies the database files) |
| Migrate only | `npm run migrate:built` |
| Start | `npm start`, or `npm run start:migrated` for hosts without a shell |
| Check | `GET /health` |

- Files: `STORAGE_PROVIDER` is `r2` or `b2`; see ENVIRONMENT_VARIABLES.md.
- Node 22 (`.node-version`). One instance only: sign-in and upload limits are held in memory.
- Back up the database before upgrading one that has data. Migrations run in order and are recorded.
- Migration 008 adds columns, a table and a unique index, and extends verified purchases. If an old
  database has two payments with the same provider reference, it stops without changing anything.
- Roll back by starting the previous commit. The added columns and table do not disturb 0.6.0,
  but 0.6.0 does not honour refund or dispute holds, so avoid rolling back once those exist.
