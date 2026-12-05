-- Reverses migration 035: Staff can no longer create a curriculum. Curricula already created by Staff stay.
-- Run against one chosen database: mysql --default-character-set=utf8mb4 -u root <database> < 035_rollback.sql
-- Kept outside database/migrations so deploy.php never runs it. After it, remove the 035 row from schema_migrations
-- (DELETE FROM schema_migrations WHERE migration = '035_staff_curriculum_create.sql';) and revert database/ProvisionalRoles.php.
DELETE rp FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
WHERE r.name = 'staff' AND p.name = 'curriculum.create';
