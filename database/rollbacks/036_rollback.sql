-- Reverses migration 036: Staff can no longer assign or unassign subjects; Acad Faculty can no longer open
-- Academic Strand/Course Assignment. Assignments already made by Staff stay. acad_office keeps its 027 grant.
-- Run against one chosen database: mysql --default-character-set=utf8mb4 -u root <database> < 036_rollback.sql
-- Kept outside database/migrations so deploy.php never runs it. After it, remove the 036 row from schema_migrations
-- (DELETE FROM schema_migrations WHERE migration = '036_program_assignment_grants.sql';) and revert database/ProvisionalRoles.php.
DELETE rp FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
WHERE (r.name = 'staff' AND p.name = 'program_assignment.manage')
   OR (r.name = 'acad_faculty' AND p.name = 'program_assignment.view');
