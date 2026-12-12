<?php
// Migration 037 (notifications table): run on sms_db_uitest where it is already applied.
// (1) Running its SQL again changes nothing. (2) The rollback removes exactly the notifications table. (3) Re-applying restores
// the identical table (columns, indexes, foreign keys). Ends with the table as it started.
//   DB_NAME=sms_db_uitest php tests/migration-037-notifications.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(2); }
require_once __DIR__ . '/../shared/database_config.php';
$config = csms_database_config();
if ($config['database'] !== 'sms_db_uitest' || !in_array($config['host'], ['localhost', '127.0.0.1'], true)) { fwrite(STDERR, "Refusing.\n"); exit(2); }
$db = csms_database_connect($config);
$checks = 0; $failures = 0;
$check = static function (bool $ok, string $label) use (&$checks, &$failures): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$run = static function (string $file) use ($db): void {
    $sql = preg_replace('/^USE sms_db;\s*$/m', '', str_replace("\r\n", "\n", (string)file_get_contents($file)));
    $db->multi_query($sql);
    do { if ($r = $db->store_result()) $r->free(); } while ($db->more_results() && $db->next_result());
    if ($db->errno) throw new RuntimeException($db->error);
};
$tables = static fn(): array => array_column($db->query('SHOW TABLES')->fetch_all(MYSQLI_NUM), 0);
$shape = static fn(): string => preg_replace('/ AUTO_INCREMENT=\d+/', '', (string)($db->query("SHOW TABLES LIKE 'notifications'")->num_rows ? $db->query('SHOW CREATE TABLE notifications')->fetch_row()[1] : ''));
$migration = __DIR__ . '/../database/migrations/037_notifications.sql';
$rollback = __DIR__ . '/../database/rollbacks/037_rollback.sql';

$startTables = $tables();
$start = $shape();
$check($start !== '', '037 is applied on sms_db_uitest (run deploy.php first)');
$check((string)$db->query("SELECT status FROM schema_migrations WHERE migration='037_notifications.sql'")->fetch_row()[0] === 'applied', '037 recorded in schema_migrations');
foreach (['`user_id` int(10) unsigned NOT NULL', '`read_at` datetime DEFAULT NULL', 'KEY `idx_notifications_user_read` (`user_id`,`read_at`)', 'KEY `idx_notifications_user_created` (`user_id`,`created_at`)',
    'FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE', 'FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL'] as $part) {
    $check(str_contains($start, $part), "table has $part");
}
$pending = (int)$db->query('SELECT COUNT(*) FROM notifications')->fetch_row()[0];
$check($pending === 0, 'no notifications on sms_db_uitest before the rollback test (it would delete them)');
if ($pending === 0) {
    try {
        $run($migration);
        $check($shape() === $start, 'Running 037 again changes nothing');
        $run($rollback);
        $after = $tables();
        $check(!in_array('notifications', $after, true) && array_values(array_diff($startTables, $after)) === ['notifications'], 'Rollback removes exactly the notifications table');
        $run($migration);
        $check($shape() === $start, 'Re-applying 037 restores the identical table');
    } finally {
        $run($migration); // never leave sms_db_uitest without the table
    }
}
$check($shape() === $start && $tables() === $startTables, 'sms_db_uitest ends exactly as it started');
$sql = preg_replace(['/^--.*$/m', '/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/'], '', (string)file_get_contents($migration));
$check(substr_count($sql, 'CREATE TABLE IF NOT EXISTS notifications') === 1 && !preg_match('/\b(DELETE|UPDATE|ALTER|DROP|INSERT)\b/i', $sql), '037 only creates the table (repeat-safe)');
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks checks\n";
exit($failures ? 1 : 0);
