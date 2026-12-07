<?php
// Migration 036 (Subjects merged into Academic Strand/Course Assignment): run on sms_db_uitest where it is already applied.
// (1) Running its SQL again adds nothing. (2) The rollback removes exactly the two 036 grants (staff program_assignment.manage,
// acad_faculty program_assignment.view) and nothing else; acad_office keeps its 027 grant. (3) Re-applying restores the same grants.
// Ends with role_permissions exactly as it started.   DB_NAME=sms_db_uitest php tests/migration-036-grants.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(2); }
require_once __DIR__ . '/../shared/database_config.php';
$config = csms_database_config();
if ($config['database'] !== 'sms_db_uitest' || !in_array($config['host'], ['localhost', '127.0.0.1'], true)) { fwrite(STDERR, "Refusing.\n"); exit(2); }
$db = csms_database_connect($config);
$checks = 0; $failures = 0;
$check = static function (bool $ok, string $label) use (&$checks, &$failures): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$grants = static fn(): array => array_map(static fn(array $r): string => $r[0] . ':' . $r[1], $db->query('SELECT r.name, p.name FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id ORDER BY r.name, p.name')->fetch_all(MYSQLI_NUM));
$run = static function (string $file) use ($db): void {
    $sql = preg_replace('/^USE sms_db;\s*$/m', '', str_replace("\r\n", "\n", (string)file_get_contents($file)), -1, $uses);
    $db->multi_query($sql);
    do { if ($r = $db->store_result()) $r->free(); } while ($db->more_results() && $db->next_result());
    if ($db->errno) throw new RuntimeException($db->error);
};
$migration = __DIR__ . '/../database/migrations/036_program_assignment_grants.sql';
$rollback = __DIR__ . '/../database/rollbacks/036_rollback.sql';
$ours = ['acad_faculty:program_assignment.view', 'staff:program_assignment.manage']; // in grants() order

$start = $grants();
$check(array_diff($ours, $start) === [], '036 is applied on sms_db_uitest (run deploy.php first)');
$check(in_array('acad_office:program_assignment.view', $start, true), 'acad_office already had program_assignment.view (027), so 036 does not grant it');
$check((string)$db->query("SELECT status FROM schema_migrations WHERE migration='036_program_assignment_grants.sql'")->fetch_row()[0] === 'applied', '036 recorded in schema_migrations');
try {
    $run($migration);
    $check($grants() === $start, 'Running 036 again adds nothing');
    $run($rollback);
    $after = $grants();
    $check(array_values(array_diff($start, $after)) === $ours && array_diff($after, $start) === [], 'Rollback removes exactly the two 036 grants: ' . implode(', ', array_diff($start, $after)));
    $check(in_array('acad_office:program_assignment.view', $after, true) && in_array('staff:program_assignment.view', $after, true), 'Rollback keeps acad_office and staff program_assignment.view (027)');
    $run($migration);
    $check($grants() === $start, 'Re-applying 036 restores exactly the same grants');
} finally {
    $run($migration); // never leave sms_db_uitest without the applied grants
}
$check($grants() === $start, 'role_permissions ends exactly as it started');
$sql = (string)file_get_contents($migration);
$check(substr_count($sql, 'INSERT IGNORE INTO role_permissions') === 2 && !preg_match('/\b(DELETE|UPDATE|ALTER|DROP|CREATE)\b/i', preg_replace('/^--.*$/m', '', $sql)), '036 only inserts (repeat-safe) the two grants');
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks checks\n";
exit($failures ? 1 : 0);
