-- Reverses migration 037. Take a backup first. All notifications are deleted with the table; nothing else changes.
-- Run against one chosen database: mysql --default-character-set=utf8mb4 -u root <database> < 037_rollback.sql
-- Kept outside database/migrations so deploy.php never runs it. After it, remove the 037 row from schema_migrations
-- (DELETE FROM schema_migrations WHERE migration = '037_notifications.sql';) and revert the code (the bell then has no table).
DROP TABLE IF EXISTS notifications;
