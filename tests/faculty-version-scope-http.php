<?php
// Acad Faculty version scope over real HTTP. Faculty (no curriculum.view_unapproved) never sees the CHED reference, and an approved
// version that is now archived stays readable but is never picked automatically while a current approved version exists:
//   (a) partial address, saved context and newest-version fallbacks open the current version, not the archived one;
//   (b) version lists keep the archived one after the current ones (Assignment "Used in" flags it Archived);
//   (c) a link naming the archived version opens it; a curriculum whose only approved version is archived opens it.
// Other roles are unchanged (they keep the reference and the archived version as before).
// CLI only. Run with DB_NAME=sms_db_uitest as the structure source: the test copies its table structure into a disposable
// schema, works there through a loopback PHP server and drops it; no row is written to sms_db or sms_db_uitest.
//   DB_NAME=sms_db_uitest php tests/faculty-version-scope-http.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/db.php';
require_once __DIR__ . '/FoundationHttpClient.php';
if (!in_array(DB_HOST, ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') throw new RuntimeException('Local development only.');
if (DB_NAME === 'sms_db') throw new RuntimeException('Never run against sms_db; use DB_NAME=sms_db_uitest.');
$source = DB_NAME; $db = $conn;
if (!preg_match('/^[A-Za-z0-9_]+$/D', $source)) throw new RuntimeException('Unsafe source schema');
$name = 'csms_facscope_test_' . bin2hex(random_bytes(8)); $server = null; $clients = []; $checks = 0; $created = false;
$envBefore = getenv(); $log = tempnam(sys_get_temp_dir(), 'fs-http-'); $sessionDir = $log . '-sessions'; mkdir($sessionDir);
function ok(bool $cond, string $label): void { global $checks; if (!$cond) throw new RuntimeException('FAILED: ' . $label); $checks++; }
try {
    $db->query("CREATE DATABASE `$name`"); $created = true;
    foreach (array_column($db->query('SHOW TABLES')->fetch_all(MYSQLI_NUM), 0) as $table) {
        if (!preg_match('/^[A-Za-z0-9_]+$/D', $table)) throw new RuntimeException('Unsafe table name');
        $db->query("CREATE TABLE `$name`.`$table` LIKE `$source`.`$table`");
    }
    $db->select_db($name);
    foreach (['roles', 'permissions', 'role_permissions'] as $table) $db->query("INSERT INTO `$table` SELECT * FROM `$source`.`$table`");
    $password = bin2hex(random_bytes(24)); $hash = password_hash($password, PASSWORD_DEFAULT);
    foreach (['fsfaculty', 'fsoffice'] as $i => $username) {
        $id = $i + 1; $email = $username . '@example.invalid';
        $stmt = $db->prepare("INSERT INTO users(id,username,email,first_name,last_name,password_hash,role,is_active) VALUES(?,?,?,'Test','Only',?,'student',1)");
        $stmt->bind_param('isss', $id, $username, $email, $hash); $stmt->execute();
    }
    $db->query("INSERT INTO user_roles(user_id,role_id) SELECT 1,id FROM roles WHERE name='acad_faculty'");
    $db->query("INSERT INTO user_roles(user_id,role_id) SELECT 2,id FROM roles WHERE name='acad_office'");
    $one = fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
    ok((int)$one("SELECT COUNT(*) FROM user_roles ur JOIN role_permissions rp ON rp.role_id=ur.role_id JOIN permissions p ON p.id=rp.permission_id WHERE ur.user_id=1 AND p.name='curriculum.view_unapproved'") === 0, 'Faculty role is the restricted reader');

    // Program 1 / curriculum 1: 10 archived approved (older), 11 active approved (current), 12 draft, 13 CHED-style reference.
    // Program 1 / curriculum 2: 20 archived approved only.
    $db->query("INSERT INTO academic_programs(id,program_code,program_name,program_type,status) VALUES(1,'FSP','Faculty Scope Program','Bachelor''s Degree','active')");
    $db->query("INSERT INTO curricula(id,curriculum_code,curriculum_name,academic_program_id) VALUES(1,'FSP-C1','Current curriculum',1),(2,'FSP-C2','Old curriculum',1)");
    $db->query("INSERT INTO curriculum_versions(id,curriculum_id,version_label,status,review_status,version_role,record_source,updated_at) VALUES
        (10,1,'OLD-APPROVED','archived','approved','unclassified',NULL,'2026-01-01 00:00:00'),
        (11,1,'CURRENT-APPROVED','active','approved','unclassified',NULL,'2025-01-01 00:00:00'),
        (12,1,'DRAFT','draft','not_started','unclassified',NULL,'2026-06-01 00:00:00'),
        (13,1,'REF Sample (Reference)','archived','not_started','reference','fs_test_reference','2026-06-01 00:00:00'),
        (20,2,'ONLY-ARCHIVED','archived','approved','unclassified',NULL,'2026-01-01 00:00:00')");

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); $address = stream_socket_get_name($socket, false); fclose($socket);
    $env = $envBefore; $env['DB_NAME'] = $name; $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CSMS_FACULTY_READ_SCOPE'] = 'active_or_approved';
    $server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessionDir, '-d', 'error_log=' . $log, '-S', $address, '-t', dirname(__DIR__)],
        [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env, ['bypass_shell' => true]);
    if (!is_resource($server)) throw new RuntimeException('Test HTTP server failed'); fclose($pipes[0]);
    for ($i = 0; $i < 60; $i++) { $ready = @stream_socket_client('tcp://' . $address, $errno, $errstr, .1); if ($ready) { fclose($ready); break; } usleep(100000); }
    $fac = new FoundationHttpClient('http://' . $address); $office = new FoundationHttpClient('http://' . $address); $clients = [$fac, $office];
    foreach ([[$fac, 'fsfaculty'], [$office, 'fsoffice']] as [$client, $username]) {
        $client->request('auth/signin.php');
        $r = $client->request('shared/auth_actions.php', ['action' => 'login', 'username' => $username, 'password' => $password], 'POST');
        ok($r['status'] === 200, 'Fixture login ' . $username);
        $client->request('modules/curriculum/pages/subject_mapping.php'); // CSRF token
    }
    $resolve = fn(FoundationHttpClient $c, array $q = []) => $c->api('working_context', 'read', ['module' => 'context'] + $q);
    $vid = fn(array $r) => (int)($r['json']['context']['version']['id'] ?? 0);
    $save = function (int $user, int $program, int $curriculum, int $version) use ($db): void {
        $value = json_encode(['program_id' => $program, 'curriculum_id' => $curriculum, 'version_id' => $version, 'recent' => []]);
        $stmt = $db->prepare("INSERT INTO user_preferences(user_id,pref_key,pref_value) VALUES(?,'working_context',?) ON DUPLICATE KEY UPDATE pref_value=VALUES(pref_value)");
        $stmt->bind_param('is', $user, $value); $stmt->execute();
    };

    // (a) Faculty: no automatic rule lands on the archived version while the current approved one exists.
    $r = $resolve($fac, ['program_id' => 1, 'curriculum_id' => 1]);
    ok($r['status'] === 200 && $vid($r) === 11, 'Faculty, address program+curriculum: current approved version (' . $vid($r) . ')');
    $r = $resolve($fac, ['program_id' => 1]);
    ok($vid($r) === 11, 'Faculty, address program only: current approved version (' . $vid($r) . ')');
    $save(1, 1, 1, 10);
    $r = $resolve($fac);
    ok($vid($r) === 11 && ($r['json']['rule'] ?? '') === 'saved', 'Faculty, saved context on the archived version: current approved version instead (' . $vid($r) . ')');
    $db->query('DELETE FROM user_preferences WHERE user_id=1');
    $r = $resolve($fac);
    ok(in_array($vid($r), [11], true), 'Faculty, no saved context: newest fallback is the current approved version (' . $vid($r) . ')');
    // (c) A link naming the archived version opens it; a curriculum with only an archived approved version opens it.
    $r = $resolve($fac, ['program_id' => 1, 'curriculum_id' => 1, 'version_id' => 10]);
    ok($vid($r) === 10 && $r['json']['context']['version']['status'] === 'archived', 'Faculty, link to the archived version opens it, status archived');
    $r = $resolve($fac, ['program_id' => 1, 'curriculum_id' => 2]);
    ok($vid($r) === 20, 'Faculty, curriculum with only an archived approved version opens it (' . $vid($r) . ')');
    // Reference and draft never reach Faculty.
    foreach ([12, 13] as $hidden) {
        $r = $resolve($fac, ['program_id' => 1, 'curriculum_id' => 1, 'version_id' => $hidden]);
        ok($r['json']['context'] === null && ($r['json']['rule'] ?? '') === 'no_visible_version', "Faculty, link to version $hidden: empty state, no other version");
        ok($fac->api('version', 'get', ['id' => $hidden])['status'] === 403, "Faculty, direct read of version $hidden refused");
    }

    // (b) Version lists: Faculty gets 11 and 10 (no draft, no reference); the bar orders by status (active first, archived last).
    $list = $fac->api('version', 'list', ['curriculum_id' => 1, 'per_page' => 50]);
    $rows = array_column($list['json']['versions'] ?? [], 'status', 'id');
    ok($list['status'] === 200 && count($rows) === 2 && isset($rows[11], $rows[10]),'Faculty version list = current + archived approved only: ' . json_encode($rows));
    ok(($rows[10] ?? '') === 'archived' && ($rows[11] ?? '') === 'active', 'Faculty version list carries the status the bar sorts and labels by');
    $a = $fac->api('program_assignment', 'program_subjects', ['program_id' => 1, 'per_page' => 50]);
    $used = array_map(fn($v) => [(int)$v['version_id'], (bool)$v['archived']], $a['json']['versions'] ?? []);
    ok($a['status'] === 200 && array_map(fn($u) => $u[0], $used) === [11, 10, 20] && $used[1][1] === true && $used[2][1] === true && $used[0][1] === false,
        'Assignment "Used in" for Faculty: current first, archived after and flagged: ' . json_encode($used));

    // Other roles unchanged: Acad Office reads everything, the saved archived version is kept, the reference is listed.
    $save(2, 1, 1, 10);
    $r = $resolve($office);
    ok($vid($r) === 10, 'Acad Office, saved archived version is kept (' . $vid($r) . ')');
    $ids = array_map('intval', array_column($office->api('version', 'list', ['curriculum_id' => 1, 'per_page' => 50])['json']['versions'] ?? [], 'id'));
    sort($ids);
    ok($ids === [10, 11, 12, 13], 'Acad Office version list unchanged (draft and reference included): ' . json_encode($ids));
    $a = $office->api('program_assignment', 'program_subjects', ['program_id' => 1, 'per_page' => 50]);
    ok(!array_filter($a['json']['versions'] ?? [], fn($v) => $v['archived']), 'Acad Office "Used in" carries no Archived flag');
    echo "PASS: faculty version scope ($checks checks)\n";
} finally {
    foreach ($clients as $c) $c->close();
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    if ($created && preg_match('/^csms_facscope_test_[a-f0-9]{16}$/D', $name)) { $db->select_db($source); $db->query("DROP DATABASE `$name`"); }
    echo 'Dropped disposable schema; database now: ' . $db->query('SELECT DATABASE()')->fetch_row()[0] . "\n";
    $logText = file_get_contents($log); unlink($log); foreach (glob($sessionDir . '/sess_*') as $file) unlink($file); rmdir($sessionDir);
}
if (preg_match('/PHP (Warning|Fatal|Notice|Parse error|Deprecated)[^\n]*/', $logText, $m)) throw new RuntimeException('PHP error in server log: ' . $m[0]);
