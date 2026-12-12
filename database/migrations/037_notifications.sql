-- In-app notifications (topbar bell): one row per recipient. Written by NotificationService in the same transaction as the
-- action (review submit, approve, return; account role or activation change); the actor never receives their own.
-- No passwords, OTPs or email addresses are stored. Rows older than 90 days are removed by the application when a user reads.
-- program_id, curriculum_id and version_id only scope the link; they carry no foreign key so a later archive or delete never blocks.
-- New table only: nothing here touches curriculum, subject, placement, role or permission tables (no baseline declaration needed).
-- Apply only through the guarded, journaled migration process (database/deploy.php). Rollback: database/rollbacks/037_rollback.sql.
USE sms_db;

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NOT NULL,
  type VARCHAR(40) NOT NULL,
  title VARCHAR(120) NOT NULL,
  body VARCHAR(255) NOT NULL DEFAULT '',
  link_url VARCHAR(255) NULL DEFAULT NULL,
  program_id BIGINT UNSIGNED NULL DEFAULT NULL,
  curriculum_id BIGINT UNSIGNED NULL DEFAULT NULL,
  version_id BIGINT UNSIGNED NULL DEFAULT NULL,
  actor_user_id INT UNSIGNED NULL DEFAULT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_notifications_user_read (user_id, read_at),
  KEY idx_notifications_user_created (user_id, created_at),
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_notifications_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
