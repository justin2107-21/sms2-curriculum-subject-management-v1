<?php
// Migration 038 (password reset): run on sms_db_uitest where it is already applied.
// (1) The CREATE TABLE part runs again without change (the ALTER is guarded by the schema_migrations journal, like 034).
// (2) The rollback removes exactly password_reset_tokens and users.temp_password_expires_at. (3) Re-applying restores both
// identically. Ends with the schema as it started.
//   DB_NAME=sms_db_uitest php tests/migration-038-password-reset.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(2); }
require_once __DIR__ . '/../shared/database_config.php';
$config = csms_database_config();
if ($config['database'] !== 'sms_db_uitest' || !in_array($config['host'], ['localhost', '127.0.0.1'], true)) { fwrite(STDERR, "Refusing.\n"); exit(2); }
$db = csms_database_connect($config);
$checks = 0; $failures = 0;
$check = static function (bool $ok, string $label) use (&$checks, &$failures): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$runSql = static function (string $sql) use ($db): void {
    $db->multi_query($sql);
    do { if ($r = $db->store_result()) $r->free(); } while ($db->more_results() && $db->next_result());
    if ($db->errno) throw new RuntimeException($db->error);
};
$read = static fn(string $file): string => preg_replace('/^USE sms_db;\s*$/m', '', str_replace("\r\n", "\n", (string)file_get_contents($file)));
$migration = $read(__DIR__ . '/../database/migrations/038_password_reset.sql');
$rollback = $read(__DIR__ . '/../database/rollbacks/038_rollback.sql');
$createOnly = (string)preg_replace('/ALTER TABLE users[^;]*;/', '', $migration);
$tables = static fn(): array => array_column($db->query('SHOW TABLES')->fetch_all(MYSQLI_NUM), 0);
$table = static fn(): string => preg_replace('/ AUTO_INCREMENT=\d+/', '', (string)($db->query("SHOW TABLES LIKE 'password_reset_tokens'")->num_rows ? $db->query('SHOW CREATE TABLE password_reset_tokens')->fetch_row()[1] : ''));
$users = static fn(): string => preg_replace('/ AUTO_INCREMENT=\d+/', '', (string)$db->query('SHOW CREATE TABLE users')->fetch_row()[1]);

$startTables = $tables(); $start = $table(); $startUsers = $users();
$check($start !== '', '038 is applied on sms_db_uitest (run deploy.php first)');
$check((string)($db->query("SELECT status FROM schema_migrations WHERE migration='038_password_reset.sql'")->fetch_row()[0] ?? '') === 'applied', '038 recorded in schema_migrations');
foreach (['`token_hash` char(64) NOT NULL', '`created_by_user_id` int(10) unsigned DEFAULT NULL', '`used_at` datetime DEFAULT NULL', '`ip` varchar(45) DEFAULT NULL',
    'UNIQUE KEY `uq_password_reset_token_hash` (`token_hash`)', 'FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE',
    'FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL'] as $part) $check(str_contains($start, $part), "table has $part");
$check(str_contains($startUsers, '`temp_password_expires_at` datetime DEFAULT NULL') && str_contains($startUsers, '`must_change_password`'), 'users has must_change_password and temp_password_expires_at');
$pending = (int)$db->query('SELECT COUNT(*) FROM password_reset_tokens')->fetch_row()[0] + (int)$db->query('SELECT COUNT(*) FROM users WHERE temp_password_expires_at IS NOT NULL')->fetch_row()[0];
$check($pending === 0, 'no reset data on sms_db_uitest before the rollback test (it would delete it)');
if ($pending === 0) {
    try {
        $runSql($createOnly);
        $check($table() === $start && $users() === $startUsers, 'Running the CREATE part again changes nothing');
        $runSql($rollback);
        $check(array_values(array_diff($startTables, $tables())) === ['password_reset_tokens'] && !str_contains($users(), 'temp_password_expires_at') && str_contains($users(), '`must_change_password`'), 'Rollback removes exactly the table and the new column');
        $runSql($migration);
        $check($table() === $start && $users() === $startUsers, 'Re-applying 038 restores both identically');
    } finally {
        if (!str_contains($users(), 'temp_password_expires_at')) $runSql($migration); // never leave sms_db_uitest without 038
        else $runSql($createOnly);
    }
}
$check($table() === $start && $users() === $startUsers && $tables() === $startTables, 'sms_db_uitest ends exactly as it started');
$sql = preg_replace(['/^--.*$/m', '/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/'], '', $migration);
$check(substr_count($sql, 'CREATE TABLE IF NOT EXISTS password_reset_tokens') === 1 && preg_match_all('/\b(DELETE|UPDATE|DROP|INSERT)\b/i', $sql) === 0 && substr_count($sql, 'ALTER TABLE') === 1, '038 only creates the table and adds one nullable column');
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks checks\n";
exit($failures ? 1 : 0);
