-- CHED CMO 25 s.2015 BSIT sample reference import support (additive; data is loaded by
-- database/seeds/import_cmo25_sample.php, never by this migration).
-- Flags: subjects/curriculum_versions.record_source marks rows that belong to the CHED sample
-- ("CHED CMO 25 s.2015 sample - reference, not BCP data"). NULL = ordinary BCP data.
-- Level: single CHED letter as printed on the sample curriculum map (I/E/D), nullable.
USE sms_db;

ALTER TABLE subjects
  ADD COLUMN record_source VARCHAR(40) NULL AFTER archive_previous_status,
  ADD INDEX idx_subjects_record_source (record_source);

ALTER TABLE curriculum_versions
  ADD COLUMN record_source VARCHAR(40) NULL AFTER review_status,
  ADD COLUMN source_sha256 CHAR(64) NULL AFTER record_source,
  ADD INDEX idx_cv_record_source (record_source),
  ADD CONSTRAINT chk_cv_source_sha256
    CHECK (source_sha256 IS NULL OR source_sha256 REGEXP '^[A-Fa-f0-9]{64}$'),
  ADD CONSTRAINT chk_cv_record_source_role
    CHECK (record_source IS NULL OR version_role = 'reference');

ALTER TABLE curriculum_version_subject_outcomes
  MODIFY COLUMN mapping_origin ENUM('manual','inherited','ched_sample') NOT NULL DEFAULT 'manual',
  ADD COLUMN level CHAR(1) NULL AFTER rationale,
  ADD CONSTRAINT chk_cvso_level CHECK (level IS NULL OR level IN ('I','E','D'));

ALTER TABLE curriculum_version_course_learning_outcomes
  MODIFY COLUMN origin ENUM('manual','inherited','ched_sample') NOT NULL DEFAULT 'manual';
