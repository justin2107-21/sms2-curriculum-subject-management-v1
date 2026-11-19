-- Reverses migration 034. Take a backup first.
-- Run against one chosen database: mysql --default-character-set=utf8mb4 -u root <database> < 034_rollback.sql
-- Kept outside database/migrations so deploy.php never runs it. After it, remove the 034 row from schema_migrations
-- (DELETE FROM schema_migrations WHERE migration = '034_cmo25_reference_import_support.sql';).
-- Step 1: delete CHED sample data in dependency order (it is wholly flagged, BCP rows are never touched).
DELETE o FROM curriculum_version_subject_outcomes o
  JOIN curriculum_version_subjects p ON p.id = o.curriculum_version_subject_id
  JOIN curriculum_versions v ON v.id = p.curriculum_version_id WHERE v.record_source IS NOT NULL;
DELETE c FROM curriculum_version_course_learning_outcomes c
  JOIN curriculum_version_subjects p ON p.id = c.curriculum_version_subject_id
  JOIN curriculum_versions v ON v.id = p.curriculum_version_id WHERE v.record_source IS NOT NULL;
DELETE r FROM curriculum_subject_requirements r JOIN curriculum_versions v ON v.id = r.curriculum_version_id WHERE v.record_source IS NOT NULL;
DELETE s FROM curriculum_version_subject_snapshots s
  JOIN curriculum_version_subjects p ON p.id = s.curriculum_version_subject_id
  JOIN curriculum_versions v ON v.id = p.curriculum_version_id WHERE v.record_source IS NOT NULL;
DELETE p FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id = p.curriculum_version_id WHERE v.record_source IS NOT NULL;
DELETE FROM curriculum_versions WHERE record_source IS NOT NULL;
DELETE FROM subjects WHERE record_source IS NOT NULL;
-- Step 2: schema.
ALTER TABLE curriculum_version_course_learning_outcomes MODIFY COLUMN origin ENUM('manual','inherited') NOT NULL DEFAULT 'manual';
ALTER TABLE curriculum_version_subject_outcomes DROP CONSTRAINT chk_cvso_level, DROP COLUMN level,
  MODIFY COLUMN mapping_origin ENUM('manual','inherited') NOT NULL DEFAULT 'manual';
ALTER TABLE curriculum_versions DROP CONSTRAINT chk_cv_record_source_role, DROP CONSTRAINT chk_cv_source_sha256,
  DROP INDEX idx_cv_record_source, DROP COLUMN source_sha256, DROP COLUMN record_source;
ALTER TABLE subjects DROP INDEX idx_subjects_record_source, DROP COLUMN record_source;
