-- Staff may create a curriculum (with its first Draft version, which Staff could already create). One grant only:
-- curriculum.create to the staff role. No schema change, no other role, no program, review or account permission.
-- Repeat-safe (INSERT IGNORE on the role_permissions primary key); existing curricula, versions and users are untouched.
-- database/ProvisionalRoles.php must match (tests/rbac-final-roles.php).
-- Apply only through the guarded, journaled migration process (database/deploy.php). Rollback: database/rollbacks/035_rollback.sql.
USE sms_db;

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.name = 'curriculum.create' WHERE r.name = 'staff';
