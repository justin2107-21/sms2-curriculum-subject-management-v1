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

A failure prints a `[cmo25-import] BLOCKED: ...` or `FAILED` line and stops startup like a failed migration. The import is one transaction and rolls
back completely on failure. Migration 034 is DDL, which MariaDB commits implicitly, so if it fails halfway some columns can already exist:
check `schema_migrations` and the columns before retrying, and do not run it blind a second time.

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

## 6. Rollback and its limits

- **Code alone is not a rollback.** Older code does not filter `record_source`, so after the import it can show the reference version (and count its
  placements and subjects) in BCP lists, counts, exports and compliance. The 16 reference subjects are stored archived, which hides them from the
  Subject Master list but not from every count. Roll code back **together with** data, or not at all.
- **Data, option A: restore the section 1 backup.** This is the only complete rollback, and it also discards every hosted write since the backup (edits,
  audit rows, new accounts). It needs a client with write access to the database service; the read-only console cannot do it.
- **Data, option B: `database/rollbacks/034_rollback.sql`.** Deletes only flagged reference rows (dependency order), then drops the 034 columns; afterwards
  delete the 034 row from `schema_migrations`. It is not run by `deploy.php` and also needs write access. Take a backup first. Remove the importer variables
  **before** restarting, otherwise the next start imports again.
- **If startup is failing** (import blocked or failed): the database is unchanged by the importer. Remove `CSMS_IMPORT_CMO25_SAMPLE` and redeploy to get the app back; migration 034 stays applied.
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
