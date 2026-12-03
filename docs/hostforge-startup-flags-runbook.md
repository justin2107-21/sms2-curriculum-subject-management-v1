# HostForge runbook: startup flags are for ONE deploy only

The `CSMS_*` startup variables (`CSMS_RUN_MIGRATIONS`, `CSMS_BOOTSTRAP_ADMIN`, `CSMS_RUN_DEMO_IMPORT`,
`CSMS_RUN_DEMO_REPAIR`, `CSMS_IMPORT_CMO25_SAMPLE` and every `CSMS_*CONFIRM*`, `CSMS_ADMIN_*`, `*_ACTOR*` value) make
the container talk to the database **before Apache starts** (`docker/apache-entrypoint.sh`, `set -eu`).

## Why leaving them on is dangerous

While any gate is on and the database is down, restarting, or failed, the startup step exits non-zero, Apache never
starts, and HostForge restarts the container in a loop. Symptoms: HTTP 503 "Runtime starting, health checks not passed",
"Detected status 'exited'", "Container is restarting", "Health check never passed: /health.php". `/health.php` does not
use the database, so the health check fails only because Apache never started. With the flags removed, a database outage
shows login errors instead, and the site and `/health.php` stay up.

## Procedure

1. Add the flags for ONE deploy (see `hostforge-deployment.md`; for the CMO 25 import see `cmo25-hostforge-deploy-plan.md`).
2. Redeploy and read the log: `Startup migrations: completed and verified.` (and the importer line, if used).
3. **Remove every `CSMS_*` startup variable** (not just set them to `0`), including admin passwords and confirmation values.
   Keep `DB_*`, `APP_ENV`, `SMS_SESSION_COOKIE_SECURE`, `SMS_ALLOW_SETUP` and `PORT`.
4. Redeploy once more and confirm `/health.php` returns 200. HostForge has no auto-deploy: nothing changes until you redeploy.

## Rollback rule

**Remove the flags BEFORE rolling back** (or redeploying an older image). An older image does not know the current schema
or the current wait logic, and a rollback with a flag still on repeats the startup step against the database.

## Bounded database wait

When any startup gate is on, the entrypoint first runs `database/wait_for_database.php`: it retries only the connection,
every 2 s for up to about 60 s (5 s per attempt), logging one line per attempt (`[csms-wait] ... driver code N`, no
host, user, password or database name). If the database is still unreachable it exits 1 and the container stops, as
before. It runs no query and does not relax the confirmation, migration or schema gates, which still fail closed.
A CMO 25 import failure still never blocks startup. This only covers a brief database restart: with flags left on, a longer
outage still ends in a restart loop, so step 3 remains required.

Test (no database): `php tests/wait-for-database.php`.
