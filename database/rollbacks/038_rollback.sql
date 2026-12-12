-- Reverses migration 038. Take a backup first. Pending reset links are deleted with the table; passwords are not changed.
-- A temporary password already set stays valid but loses its 24-hour limit (the column goes). Revert the code first, or nobody can reset a password.
-- Run against one chosen database: mysql --default-character-set=utf8mb4 -u root <database> < 038_rollback.sql
-- Kept outside database/migrations so deploy.php never runs it. After it, remove the 038 row from schema_migrations
-- (DELETE FROM schema_migrations WHERE migration = '038_password_reset.sql';). The pinned declaration in database/legacy_baseline.php
-- only counts while that row exists, so it needs no edit.
DROP TABLE IF EXISTS password_reset_tokens;
ALTER TABLE users DROP COLUMN temp_password_expires_at;
