<?php
// CLI-only: a failed CHED importer stage is non-fatal at container start-up; a failed migration is still fatal.
//
// Needs a DISPOSABLE clone named sms_db_cmo25_* with migration 034 applied and NO reference imported yet:
//   DB_NAME=sms_db_cmo25_x SMS_TEST_CONFIRM_DATABASE=sms_db_cmo25_x CSMS_CMO25_IMPORT_ACTOR=<super admin USERNAME> php tests/cmo25-startup-nonfatal.php
// It runs database/startup.php from a temporary copy of the code (database/, shared/, docs/source-data/), so no tracked file is
// changed (students.sql is the migration runner's baseline). It creates one temporary trigger (dropped in finally) and, last, a failing migration in the copy only; that last
// scenario leaves a 'running' marker in the journal of the disposable clone, so the clone must be thrown away afterwards.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/database_config.php';
$config = csms_database_config();
$name = $config['database'];
if (!preg_match('/^sms_db_cmo25_[a-z0-9_]+$/', $name) || getenv('SMS_TEST_CONFIRM_DATABASE') !== $name
    || !in_array($config['host'], ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') {
    fwrite(STDERR, "Refusing: use a disposable sms_db_cmo25_* clone and SMS_TEST_CONFIRM_DATABASE.\n"); exit(2);
}
$actor = getenv('CSMS_CMO25_IMPORT_ACTOR');
if (!is_string($actor) || $actor === '') { fwrite(STDERR, "Set CSMS_CMO25_IMPORT_ACTOR to a super admin username.\n"); exit(2); }
$db = csms_database_connect($config);
$checks = 0;
function check(bool $ok, string $label): void { global $checks; if (!$ok) { throw new RuntimeException($label); } $checks++; }
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
check((int)$one("SELECT COUNT(*) FROM curriculum_versions WHERE record_source IS NOT NULL") === 0, 'Clone starts with no reference rows');
$bcp = static function () use ($db): string {
    $parts = [];
    foreach ([
        "SELECT id,subject_code,subject_title,units,status FROM subjects WHERE record_source IS NULL ORDER BY id",
        "SELECT p.id,p.curriculum_version_id,p.subject_id,p.year_level,p.semester FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL ORDER BY p.id",
        "SELECT id,version_label,status FROM curriculum_versions WHERE record_source IS NULL ORDER BY id",
        "SELECT COUNT(*) FROM curricula", "SELECT COUNT(*) FROM users",
    ] as $sql) { $parts[] = sha1(json_encode($db->query($sql)->fetch_all(MYSQLI_NUM))); }
    return implode('|', $parts);
};
$refRows = static fn(): int => (int)$one("SELECT (SELECT COUNT(*) FROM curriculum_versions WHERE record_source IS NOT NULL)+(SELECT COUNT(*) FROM subjects WHERE record_source IS NOT NULL)");

// Temporary code tree.
$tmp = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'cmo25-startup-' . bin2hex(random_bytes(4));
function copy_tree(string $from, string $to): void {
    mkdir($to, 0777, true);
    foreach (new DirectoryIterator($from) as $f) {
        if ($f->isDot()) continue;
        $f->isDir() ? copy_tree($f->getPathname(), "$to/" . $f->getFilename()) : copy($f->getPathname(), "$to/" . $f->getFilename());
    }
}
function remove_tree(string $p): void {
    if (!is_dir($p)) return;
    foreach (new DirectoryIterator($p) as $f) { if ($f->isDot()) continue; $f->isDir() ? remove_tree($f->getPathname()) : @unlink($f->getPathname()); }
    @rmdir($p);
}
$root = dirname(__DIR__);
copy_tree("$root/database", "$tmp/database"); copy_tree("$root/shared", "$tmp/shared"); copy_tree("$root/docs/source-data", "$tmp/docs/source-data"); copy("$root/students.sql", "$tmp/students.sql");

function run_startup(string $tmp, array $env): array {
    $base = array_filter(getenv(), 'is_string');
    $p = proc_open([PHP_BINARY, "$tmp/database/startup.php"], [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, array_merge($base, $env));
    fclose($pipes[0]); $out = stream_get_contents($pipes[1]); $err = stream_get_contents($pipes[2]); fclose($pipes[1]); fclose($pipes[2]);
    return ['code' => proc_close($p), 'out' => $out, 'err' => $err];
}
$common = ['CSMS_RUN_MIGRATIONS' => '1', 'CSMS_MIGRATION_CONFIRM_DATABASE' => $name, 'CSMS_IMPORT_CMO25_SAMPLE' => '1', 'CSMS_CMO25_IMPORT_ACTOR' => $actor];
$secretish = [$config['password'], $actor];
function nonfatal(array $r, int $importerCode, string $label, array $secretish, string $name): void {
    check($r['code'] === 0, "$label: start-up exits 0 (Apache would start); got {$r['code']} / {$r['err']}");
    check(str_contains($r['out'], 'Startup migrations: completed and verified.'), "$label: migrations still verified first");
    check(substr_count($r['err'], 'CHED reference import failed (exit code ' . $importerCode . ':') === 1, "$label: one clear failure line with exit code $importerCode: {$r['err']}");
    check(str_contains($r['err'], 'start-up continues without the reference'), "$label: says start-up continues");
    check(!str_contains($r['err'], 'Apache will not start'), "$label: no fatal message");
    foreach ($secretish as $s) { if ($s !== '') check(!str_contains($r['err'] . $r['out'], $s), "$label: no actor or password in the log"); }
}
$before = $bcp();
try {
    // 1. Wrong actor.
    $r = run_startup($tmp, array_merge($common, ['CSMS_CMO25_IMPORT_ACTOR' => 'no_such_user_xyz']));
    nonfatal($r, 2, 'wrong actor', ['no_such_user_xyz'], $name);
    check($refRows() === 0 && $bcp() === $before, 'wrong actor: no reference rows, BCP unchanged');

    // 2. Missing source JSON (in the copy only).
    unlink("$tmp/docs/source-data/ched-cmo25-2015-bsit-sample-map.json");
    $r = run_startup($tmp, $common);
    nonfatal($r, 2, 'missing JSON', [], $name);
    check($refRows() === 0 && $bcp() === $before, 'missing JSON: no reference rows, BCP unchanged');
    copy("$root/docs/source-data/ched-cmo25-2015-bsit-sample-map.json", "$tmp/docs/source-data/ched-cmo25-2015-bsit-sample-map.json");

    // 3. Forced database error: a temporary trigger refuses the importer's first insert (rolled back, exit 1).
    $db->query("DROP TRIGGER IF EXISTS cmo25_force_import_error");
    $db->query("CREATE TRIGGER cmo25_force_import_error BEFORE INSERT ON curriculum_versions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced test error'");
    $r = run_startup($tmp, $common);
    $db->query("DROP TRIGGER IF EXISTS cmo25_force_import_error");
    nonfatal($r, 1, 'forced database error', [], $name);
    check($refRows() === 0 && $bcp() === $before, 'database error: rolled back, no reference rows, BCP unchanged');

    // 4. Control: flag unset behaves as before (migrations only, exit 0, no importer output).
    $r = run_startup($tmp, array_merge($common, ['CSMS_IMPORT_CMO25_SAMPLE' => '']));
    check($r['code'] === 0 && $r['err'] === '' && !str_contains($r['out'], 'cmo25-import') && $refRows() === 0, 'flag unset: unchanged behaviour');

    // 5. A failed migration is still fatal (last: it leaves a journal marker in the disposable clone).
    file_put_contents("$tmp/database/migrations/900_forced_failure.sql", "USE sms_db;\nALTER TABLE no_such_table_cmo25 ADD COLUMN x INT;\n");
    $r = run_startup($tmp, $common);
    check($r['code'] !== 0, 'failed migration: start-up still exits non-zero (got ' . $r['code'] . ')');
    check(str_contains($r['err'], 'Apache will not start'), 'failed migration: fatal message kept: ' . $r['err']);
    check($refRows() === 0 && $bcp() === $before, 'failed migration: importer never ran, BCP unchanged');
    echo "PASS: $checks checks\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'FAIL: ' . $e->getMessage() . "\n"); $code = 1;
} finally {
    @$db->query("DROP TRIGGER IF EXISTS cmo25_force_import_error");
    remove_tree($tmp);
}
exit($code ?? 0);
