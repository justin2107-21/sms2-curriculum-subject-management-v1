# CHED CMO 25 s.2015 sample reference: Hostforge deploy plan

> **CHED CMO 25 s.2015 sample - reference, not BCP data**

**Status: a plan only. Nothing here has been run on Hostforge.** It extends the short "Hosted load" section of
[cmo25-reference-import.md](cmo25-reference-import.md). The hosted database console is **read-only**, so every hosted change below
happens through the container's startup stage, and every check is a `SELECT`.

## 0. Before you start

- **The code must reach the branch Hostforge builds.** The release docs deploy `release/demo-2026-11-13`, which does not contain this
  work (migration 034, the importer, the BCP-count exclusions, the dashboard archive filter). Getting it there (merge or a new release branch) is a
  separate decision and is not part of this plan. Do not deploy with 034 in the image but without the filter commits: the reference would then show
  in BCP lists and counts.
- **The image must contain the importer's source files.** `.dockerignore` excluded `docs/`, which holds the three files the importer reads at start
  (`docs/source-data/ched-cmo25-2015-bsit-sample-map.json`, its `.sha256`, and `ched-cmo25-2015-bsit.json`). Three re-include lines after `docs` now fix that
  (commit `9a4c429`); of the 54 files under `docs/`, exactly those three reach the image. Check it any time, without Docker:
  `php tools/check-docker-importer-files.php` (exit 0 = every required file reaches the image, exit 1 = one is ignored). The Docker build itself has not
  been run here, so the first Hostforge build is still the real test.
- **Hosted ESP and MA102 are unrelated.** The local test subjects ESP and MA102 were archived in local `sms_db` only. Hostforge still has its own
  copies. Removing them there is a separate hosted change (fresh hosted backup, remove ESP's placement from its version, archive both in
  Subject Master). They stay in the hosted Subject Master count until that is done.
- **Prerequisites in the hosted database** (read-only checks):
  ```sql
  SELECT COUNT(*) FROM curriculum_outcome_catalog WHERE outcome_code REGEXP '^IT(0[1-9]|1[0-3])$';   -- must be 13
  SELECT COUNT(*) FROM schema_migrations WHERE migration LIKE '033%';                                -- must be 1 (034 follows 033)
  SELECT COUNT(*) FROM schema_migrations WHERE migration LIKE '034%';                                -- must be 0 before the deploy
  SELECT username FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
    WHERE r.name='super_admin' AND u.is_active=1;                                                    -- note the usernames
  ```
  If the catalog count is not 13 the importer stops (by design). Load it first with `database/seeds/load_ched_bsit_outcomes.php`.

## Pre-deploy checklist (every box before the redeploy)

- [ ] **Hosted backup confirmed:** a dump or the database service's own backup exists, was taken after the last user edit you care about, and you have seen
      its size and date (not just "backup started"). Know who can restore it, because the read-only console cannot.
- [ ] **Actor username confirmed against the hosted account list:** run the super-admin query in section 0 on the **hosted** database and copy the username
      from its result. Local usernames mean nothing there. The value must be a username (not an id) of exactly one active super admin.
- [ ] **Prerequisites checked** (section 0 queries): 13 IT outcomes, migration 033 applied, 034 not applied.
- [ ] **`php database/deploy.php --status`** in the app container console (read-only) lists only `034_cmo25_reference_import_support.sql` as pending.
      Any other pending name, or a `running` row in `schema_migrations`, stops the deploy (see "If a start-up step fails").
- [ ] **Image checked:** `php tools/check-docker-importer-files.php` exits 0 on the branch being built.
- [ ] **Flag set for one deploy only:** `CSMS_RUN_MIGRATIONS=1`, `CSMS_MIGRATION_CONFIRM_DATABASE`, `CSMS_IMPORT_CMO25_SAMPLE=1` and `CSMS_CMO25_IMPORT_ACTOR`
      are added together, and you have written down that **all four come out again after the first successful start** (section 5, step 3).
- [ ] **Before fingerprint saved** (section 1) and the application's own numbers noted.
- [ ] Someone is available for the first start and the section 4 checks (a failed migration takes the whole site down; a failed import does not, so read the log for the `imported:` line, see "If a start-up step fails").

## 1. Backup and "before" fingerprint

1. Take a hosted database backup (a dump or the database service's own backup). Keep it until section 5 is done. **A rollback depends on it (section 6).**
2. Run the **before** fingerprint (section 7, "before form") in the read-only console and save the output. Column `record_source` does not exist yet, so this form has no filter.
3. Record the application's own numbers: Subject Master total, dashboard figures, Curriculum Builder placements for the BSIT version.

## 2. Environment variables for the one deploy

Names only; values are set in the Hostforge panel.

| Variable | Value | Why |
|---|---|---|
| `CSMS_RUN_MIGRATIONS` | `1` | runs pending migrations (034) at container start |
| `CSMS_MIGRATION_CONFIRM_DATABASE` | the value of `DB_NAME` | required confirmation |
| `CSMS_IMPORT_CMO25_SAMPLE` | `1` | opt-in importer stage |
| `CSMS_CMO25_IMPORT_ACTOR` | **the username** of one existing, active super admin | records who owns the imported rows |

`CSMS_CMO25_IMPORT_ACTOR` is a **username, never a numeric id**, and it is always named explicitly. The importer does not choose an actor itself:
with no actor, an empty value, an unknown name or a name that is not an active super admin it stops before writing anything (exit 2).
Having two active super admins is fine as long as the variable names exactly one of them. No username is hardcoded anywhere.

## 3. Deploy

Redeploy once. Startup order is: migration 034, schema verification, importer. Watch the container log; it holds no secrets.

Expected log lines, in this order:
1. `Startup migrations: completed and verified.`
2. exactly one `[cmo25-import] imported: version=<id> courses=30 (...) mappings=184 CLOs=70 prerequisites=27 units=...`

`CSMS_IMPORT_CMO25_SAMPLE` is only looked at when `CSMS_RUN_MIGRATIONS=1` (`database/startup.php:4` exits first otherwise), so the flag alone does nothing.
With the import flag unset, startup runs migrations only and starts no import.

### If a start-up step fails

`docker/apache-entrypoint.sh` runs `set -eu` (line 2) and calls `php /var/www/html/database/startup.php` (line 23) **before** it hands over to Apache
(`exec docker-php-entrypoint`, line 46). A non-zero exit ends the container before Apache starts: nothing is served, BCP pages included.

- **Migration, schema and database-confirmation failures stay fatal.** `startup.php` exits 1 with `Startup migrations failed at <stage>; Apache will not start.`
- **A failed importer stage is NOT fatal (changed, approved).** `startup.php` writes one line to STDERR and carries on, so Apache starts without the reference:
  `CHED reference import failed (exit code <n>: <reason>); start-up continues without the reference. Remove CSMS_IMPORT_CMO25_SAMPLE and read the [cmo25-import] line above.`
  Exit code 2 = blocked before writing anything, 1 = database error (rolled back), anything else = the importer could not run. The importer's own
  `[cmo25-import]` line (forwarded just above it) says why. The import is one transaction, so a failure leaves no partial data, and the application is correct
  without the reference. With `CSMS_IMPORT_CMO25_SAMPLE` unset nothing changes.
  **Consequence for the checklist:** a clean container start no longer proves the import ran. Check the log for exactly one `[cmo25-import] imported:` line
  (section 3) and the counts in section 4; if the failure line is there instead, fix the cause (or remove the variable) and redeploy.

| Failure | Where | Result |
|---|---|---|
| Source JSON, its `.sha256` or `ched-cmo25-2015-bsit.json` missing | `import_cmo25_sample.php:35`, `:38` | exit 2, nothing written, failure line logged, **site starts without the reference** |
| JSON checksum mismatch | `import_cmo25_sample.php:36` | exit 2, nothing written, site starts without the reference |
| No actor, or an empty one | `import_cmo25_sample.php:27` | exit 2, nothing written, site starts without the reference |
| Actor is not exactly one active super admin | `import_cmo25_sample.php:101` | exit 2, nothing written, site starts without the reference |
| Two (or no) target curricula | `import_cmo25_sample.php:107` | exit 2, nothing written, site starts without the reference |
| Database error during the import | `import_cmo25_sample.php:204-208` | rolled back, exit 1, site starts without the reference |
| Importer file itself missing from the image | PHP "could not open input file", exit 1 | site starts without the reference |
| Migration 034 fails | `deploy.php:173-192` exits 1; `startup.php:31` throws | **container exits.** `deploy.php:161-162` writes a `running` marker **before** the DDL, so every later start also fails closed until the journal is repaired. Repair and restore both need a client with write access (the console is read-only). |

A failed migration keeps the site down on every restart until someone with database write access steps in. That is why the checklist insists on the backup, the
actor check and `--status` before the redeploy, and on someone watching the first start.

Tested on a disposable clone by `tests/cmo25-startup-nonfatal.php`: wrong actor, missing JSON and a forced database error each give start-up exit 0, the one
failure line, no reference rows and unchanged BCP data; flag unset is unchanged; a failing migration still exits non-zero with the "Apache will not start" line.

## 4. Prove the import ran exactly once

The importer writes **no audit rows**, so the proof is the log plus the data (read-only):

```sql
SELECT COUNT(*), MAX(source_sha256) FROM curriculum_versions WHERE record_source='cmo25_2015_sample';  -- 1 row; sha AEB87088118D4341B8F8A173952E77B07AEA3ACD87D140770D73B4B2309FB6CF
SELECT COUNT(*) FROM subjects WHERE record_source='cmo25_2015_sample';                                  -- 16
SELECT COUNT(*) FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL;   -- 30
SELECT COUNT(*) FROM curriculum_subject_requirements r JOIN curriculum_versions v ON v.id=r.curriculum_version_id WHERE v.record_source IS NOT NULL; -- 27
SELECT COUNT(*) FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id
  JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL;                                                  -- 184
SELECT COUNT(*) FROM curriculum_version_course_learning_outcomes c JOIN curriculum_version_subjects p ON p.id=c.curriculum_version_subject_id
  JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL;                                                  -- 70
SELECT COUNT(*) FROM curriculum_version_subject_snapshots s JOIN curriculum_version_subjects p ON p.id=s.curriculum_version_subject_id
  JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL;                                                  -- 30
SELECT COUNT(*) FROM schema_migrations WHERE migration LIKE '034%';                                                                              -- 1
```

One flagged version, one `imported:` log line, and counts equal to (not a multiple of) these numbers mean one import. A later start with the variable still set
would log `already imported; nothing changed.` and write nothing, which is why the variables are removed in section 5 anyway.
These counts are the same ones the local sample import test checks (`tests/cmo25-sample-import.php`).

## 5. Confirm BCP data is unchanged, then clean up

1. Run the **after** fingerprint (section 7, "after form"). Every row except `audit rows` must equal the saved "before" row for the same table: the
   hashes cover only BCP rows (`record_source IS NULL`) and only columns that existed before 034. If hosted users edited data between the two runs, expect those
   specific tables to differ and explain them; otherwise any difference is a defect, stop and go to section 6. The importer also checks BCP row counts before
   and after inside its own transaction and rolls back if they differ.
2. Application checks: Subject Master total and the dashboard figures equal the "before" numbers (the reference is excluded from BCP counts, lists, exports and
   compliance); the reference version opens read-only with the CHED label; the BSIT version still shows its placements.
3. **Delete afterwards:** remove `CSMS_IMPORT_CMO25_SAMPLE` and `CSMS_CMO25_IMPORT_ACTOR`. Remove `CSMS_RUN_MIGRATIONS` and
   `CSMS_MIGRATION_CONFIRM_DATABASE` as well unless they were set before this deploy (the demo guide treats them as one-deploy variables). Restart.
   Keep the section 1 backup until the checks are accepted, then follow your retention rule. Do not commit the dump or the fingerprint output.

## 5b. What each module shows for the reference (post-deploy checks)

The reference version ("CHED CMO 25 s.2015 Sample (Reference)") is selectable in every module that has a version picker, always read-only, always with the
"Reference - CHED sample" label and a read-only banner. Check these as a user who can open each module (Acad Faculty can open only Electives Manager):

| Module | Expected for the reference |
|---|---|
| Electives Manager | "The CHED CMO 25 sample defines no elective groups", then the 6 courses printed as electives (as printed); Create is disabled |
| Academic Strand/Course Assignment | the 30 placed courses as printed, Placed = 30; Assign and "Assign placed subjects" disabled |
| Subject Offering History | 30 placements, each labelled "Reference - CHED sample"; BCP history counts unchanged |
| Subject Equivalency Tool | has no version picker, so nothing changes |
| Grade Weighting Setup | "The CHED sample defines no grade weights" |
| CHED/DepEd Compliance Validator | "Not available for the CHED reference sample"; no run is stored |
| Curriculum Export Tool | selectable; "Not available for the CHED reference sample"; no file |

Every write for the reference is refused on the server (409, or 422 where the action is not version-scoped), and BCP counts are unchanged. After the check,
the BCP version still lists first in every picker. The same behaviour is covered by `tests/cmo25-modules-http.php` and `tests/cmo25-protected-writes-http.php`.

## 6. Rollback and its limits

- **Code alone is not a rollback.** Older code does not filter `record_source`, so after the import it can show the reference version (and count its
  placements and subjects) in BCP lists, counts, exports and compliance. The 16 reference subjects are stored archived, which hides them from the
  Subject Master list but not from every count. Roll code back **together with** data, or not at all.
- **Data, option A: restore the section 1 backup.** This is the only complete rollback, and it also discards every hosted write since the backup (edits,
  audit rows, new accounts). It needs a client with write access to the database service; the read-only console cannot do it.
- **Data, option B: `database/rollbacks/034_rollback.sql`.** Deletes only flagged reference rows (dependency order), then drops the 034 columns; afterwards
  delete the 034 row from `schema_migrations`. It is not run by `deploy.php` and also needs write access. Take a backup first. Remove the importer variables
  **before** restarting, otherwise the next start imports again.
- **If the import failed** (failure line in the log): the site is up without the reference and the database is unchanged by the importer. Fix the cause and redeploy, or remove `CSMS_IMPORT_CMO25_SAMPLE`; migration 034 stays applied. **If a migration failed**, the site is down until the journal is repaired or the backup restored.
- Every redeploy signs everyone out (sessions are files in the container).
- The reference data cannot be repaired in place: the importer refuses to modify an existing reference that differs from its source, so the fix is rollback and re-import.

## 7. Fingerprint SQL (read-only)

**After form** (after migration 034). The **before form** is this exact text with every `WHERE record_source IS NULL` and `WHERE v.record_source IS NULL`
removed (the column does not exist yet, and the hosted database has no reference rows then, so the two forms cover the same rows).
`audit rows` is a count only; it grows with normal use.

```sql
SET SESSION group_concat_max_len = 67108864;
SELECT 'subjects' t, COUNT(*) n, MD5(GROUP_CONCAT(CONCAT_WS('|',id,subject_code,subject_title,units,status,IFNULL(archived_at,'')) ORDER BY id)) h FROM subjects WHERE record_source IS NULL
UNION ALL SELECT 'versions', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',id,curriculum_id,version_label,status,review_status,version_role) ORDER BY id)) FROM curriculum_versions WHERE record_source IS NULL
UNION ALL SELECT 'placements', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',p.id,p.curriculum_version_id,p.subject_id,p.year_level,p.semester,p.is_required) ORDER BY p.id)) FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL
UNION ALL SELECT 'prerequisites', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',r.id,r.curriculum_version_id,r.subject_id,r.required_subject_id,r.requirement_type) ORDER BY r.id)) FROM curriculum_subject_requirements r JOIN curriculum_versions v ON v.id=r.curriculum_version_id WHERE v.record_source IS NULL
UNION ALL SELECT 'outcome mappings', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',o.id,o.curriculum_version_subject_id,o.outcome_id,o.rationale) ORDER BY o.id)) FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL
UNION ALL SELECT 'CLOs', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',c.id,c.curriculum_version_subject_id,c.clo_code,c.record_state) ORDER BY c.id)) FROM curriculum_version_course_learning_outcomes c JOIN curriculum_version_subjects p ON p.id=c.curriculum_version_subject_id JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL
UNION ALL SELECT 'elective groups', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',id,curriculum_version_id,group_name,status) ORDER BY id)) FROM curriculum_elective_groups
UNION ALL SELECT 'elective members', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',id,elective_group_id,subject_id) ORDER BY id)) FROM curriculum_elective_group_subjects
UNION ALL SELECT 'program assignments', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',id,academic_program_id,subject_id,status) ORDER BY id)) FROM program_subject_assignments
UNION ALL SELECT 'users', COUNT(*), MD5(GROUP_CONCAT(CONCAT_WS('|',id,username,is_active) ORDER BY id)) FROM users
UNION ALL SELECT 'audit rows (count only)', COUNT(*), NULL FROM audit_logs;
```

Both forms were run locally against `sms_db` to confirm they execute; the hashes there are not comparable to hosted ones.
