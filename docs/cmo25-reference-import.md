# CHED CMO 25 s.2015 BSIT sample reference: import and operations

> **CHED CMO 25 s.2015 sample - reference, not BCP data**

What it is: a read-only, labelled reference version of the BSIT sample curriculum (course list, printed placements, prerequisites,
IT01-IT13 marks at course level, sample LOs as unaligned CLOs). It is never BCP data and is excluded from BCP counts, defaults,
lists, exports and compliance. Source: `docs/source-data/ched-cmo25-2015-bsit-sample-map.json` (checksum in the `.sha256` file next to it).
Transcription notes: `docs/cmo25-sample-import-verification.md`.

## Pieces
- Migration `034_cmo25_reference_import_support.sql` (rollback: `database/rollbacks/034_rollback.sql`): `record_source` on subjects and
  versions, `source_sha256` on versions, nullable `level` (I/E/D as printed) and origin `ched_sample` on outcome mappings, origin `ched_sample` on CLOs.
- Importer `database/seeds/import_cmo25_sample.php`: reads only the JSON; refuses on a PDF SHA-256 or JSON checksum mismatch; one transaction;
  idempotent (a second run changes nothing); never changes BCP-owned rows. Needs the protected IT01-IT13 catalog already loaded
  (`database/seeds/load_ched_bsit_outcomes.php`) and an existing super admin account.
- Startup stage in `database/startup.php`, opt-in via `CSMS_IMPORT_CMO25_SAMPLE=1`.

## Local operator run (sms_db)
```
php database/deploy.php --status
php database/deploy.php --apply --confirm-database=sms_db          # migration 034
CSMS_CMO25_IMPORT_ACTOR=<super admin username> php database/seeds/import_cmo25_sample.php --confirm-database=sms_db
```

## Hosted load (Hostforge: read-only DB console, only startup migrations run)
Set these environment variables on the service, then redeploy/restart once:
1. `CSMS_RUN_MIGRATIONS=1` and `CSMS_MIGRATION_CONFIRM_DATABASE=<the configured database name>` (already used for earlier migrations)
2. `CSMS_IMPORT_CMO25_SAMPLE=1`
3. `CSMS_CMO25_IMPORT_ACTOR=<username of an existing, active super admin>`

Order at container start: migrations (034) -> schema verification -> importer. A failed import rolls back, prints a `[cmo25-import] ...`
line (no secrets) and stops startup like a failed migration. It is safe on every start (second run logs "already imported").
After the first successful start, remove `CSMS_IMPORT_CMO25_SAMPLE` and `CSMS_CMO25_IMPORT_ACTOR` (leave the migration variables as they were).
The hosted database must already contain the 13 protected IT01-IT13 outcomes (the importer checks them and stops if absent).
Always take a database backup before the first start with the new code: the new code reads the new columns, so migration 034 must run first.
