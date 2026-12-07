-- Subjects merge into Academic Strand/Course Assignment. Two grants only:
--   program_assignment.manage to the staff role (create-and-assign, assign existing, unassign);
--   program_assignment.view to the acad_faculty role (the merged page, read-only).
-- acad_office already holds program_assignment.view (migration 027), so it gets nothing. No schema change, no other role.
-- Repeat-safe (INSERT IGNORE on the role_permissions primary key); existing subjects, assignments and placements are untouched.
-- database/ProvisionalRoles.php must match (tests/rbac-final-roles.php).
-- Apply only through the guarded, journaled migration process (database/deploy.php). Rollback: database/rollbacks/036_rollback.sql.
USE sms_db;

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.name = 'program_assignment.manage' WHERE r.name = 'staff';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.name = 'program_assignment.view' WHERE r.name = 'acad_faculty';
