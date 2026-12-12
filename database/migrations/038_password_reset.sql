-- Password reset by emailed link, and an expiry for administrator-set temporary passwords.
-- password_reset_tokens: one row per emailed link. Only the SHA-256 of the 32-byte random token is stored, never the token.
--   A link is valid until expires_at (30 minutes) and once (used_at). A newer link ends the older ones. created_by_user_id is the
--   administrator who sent it (NULL = the person asked for it themselves); ip is the requester's address.
-- users.temp_password_expires_at: set (now + 24 hours) when an administrator sets a temporary password; NULL otherwise.
--   users.must_change_password already exists (migration 019), so it is not added again.
-- Nothing here touches curriculum, subject, placement, role or permission data. The users change is one nullable column, declared in
-- database/legacy_baseline.php. The CREATE TABLE is repeat-safe; the ADD COLUMN follows the journal like 034/035 (MySQL has no
-- ADD COLUMN IF NOT EXISTS), so deploy.php records it as applied and never replays it.
-- Apply only through the guarded, journaled migration process (database/deploy.php). Rollback: database/rollbacks/038_rollback.sql.
USE sms_db;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  created_by_user_id INT UNSIGNED NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL DEFAULT NULL,
  ip VARCHAR(45) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_password_reset_token_hash (token_hash),
  KEY idx_password_reset_user_created (user_id, created_at),
  CONSTRAINT fk_password_reset_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_password_reset_creator FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users
  ADD COLUMN temp_password_expires_at DATETIME NULL DEFAULT NULL;
