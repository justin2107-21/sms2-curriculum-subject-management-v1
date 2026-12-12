<?php
// Staff creates a curriculum with its first Draft version (migration 035), over HTTP, against sms_db_uitest.
// Allowed: Staff curriculum + first version (Draft, owned by Staff, audit entries). Denied (403): Staff program create /
// update / archive and review decide; Acad Office and Acad Faculty curriculum create. Pages: Staff sees "New curriculum" in the Builder
// only; Academic Programs is read-only for Staff and both Acad roles, with Open in Builder for everyone.
// Every row this test adds is deleted at the end (curriculum, version, review events, audit entries, preferences).
//   DB_NAME=sms_db_uitest php tests/staff-curriculum-create-http.php   (needs .env.uitest from tools/uitest/seed-users.php)
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(2); }
require_once __DIR__ . '/../shared/database_config.php';
require_once __DIR__ . '/FoundationHttpClient.php';
$config = csms_database_config();
if ($config['database'] !== 'sms_db_uitest' || !in_array($config['host'], ['localhost', '127.0.0.1'], true)) { fwrite(STDERR, "Refusing.\n"); exit(2); }
$db = csms_database_connect($config);
$env = [];
foreach (@file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) ?: [] as $line) if (preg_match('/^(\w+)=(.*)$/', $line, $m)) $env[$m[1]] = $m[2];
if (!isset($env['UITEST_STAFF_PASS'])) { fwrite(STDERR, "Run tools/uitest/seed-users.php first.\n"); exit(2); }

$checks = 0; $failures = 0;
$check = static function (bool $ok, string $label) use (&$checks, &$failures): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
$state = static fn() => implode('|', array_map(static fn($sql) => $db->query($sql)->fetch_row()[0], [
    'SELECT COUNT(*) FROM curricula', 'SELECT COUNT(*) FROM curriculum_versions', 'SELECT COUNT(*) FROM academic_programs',
    'SELECT MD5(GROUP_CONCAT(CONCAT_WS(",", id, program_code, program_name, status, archived_at) ORDER BY id)) FROM academic_programs',
    'SELECT COUNT(*) FROM curriculum_version_review_events', 'SELECT COUNT(*) FROM role_permissions']));
$before = $state();
$auditMax = (int)$one('SELECT COALESCE(MAX(id), 0) FROM audit_logs');
$prefs = $db->query('SELECT user_id, pref_key, pref_value FROM user_preferences')->fetch_all(MYSQLI_ASSOC);
$bsit = (int)$one("SELECT id FROM academic_programs WHERE program_code='BSIT' ORDER BY id LIMIT 1");
$staffId = (int)$one("SELECT id FROM users WHERE username='uitest.staff'");
$code = 'TEST-2027-' . bin2hex(random_bytes(3));

$socket = stream_socket_server('tcp://127.0.0.1:0'); $address = stream_socket_get_name($socket, false); fclose($socket);
$log = tempnam(sys_get_temp_dir(), 'staffcur-'); $sessions = $log . '-s'; mkdir($sessions);
$serverEnv = getenv(); $serverEnv['DB_NAME'] = 'sms_db_uitest'; $serverEnv['APP_ENV'] = 'development'; $serverEnv['SMS_SESSION_COOKIE_SECURE'] = '0';
$server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessions, '-S', $address, '-t', dirname(__DIR__)],
    [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $serverEnv);
fclose($pipes[0]);
for ($i = 0; $i < 60; $i++) { $r = @stream_socket_client('tcp://' . $address, $e1, $e2, .1); if ($r) { fclose($r); break; } usleep(100000); }

$login = static function (string $key) use ($env, $address): FoundationHttpClient {
    $c = new FoundationHttpClient('http://' . $address);
    $c->request('auth/signin.php');
    $r = $c->request('shared/auth_actions.php', ['action' => 'login', 'username' => $env['UITEST_' . $key . '_USER'], 'password' => $env['UITEST_' . $key . '_PASS']], 'POST');
    if ($r['status'] !== 200) throw new RuntimeException("$key login failed");
    $c->request('modules/curriculum/pages/academic_programs.php');
    return $c;
};
$chip = static fn(string $html) => preg_match('/id="pageAccessChip"[^>]*data-csms-access="(\w+)"/', $html, $m) ? $m[1] : '';

try {
    // ---- Staff ----
    $c = $login('STAFF');
    $page = $c->request('modules/curriculum/pages/academic_programs.php')['body'];
    $check($chip($page) === 'readonly', 'Staff: Academic Programs is Read-only (program permissions only)');
    $check(!str_contains($page, 'programNewCurriculum') && !str_contains($page, 'builderCurriculumModal') && str_contains($page, 'id="programRecordCurricula"'), 'Staff: the program record lists curricula and creates none');
    $builder = $c->request('modules/curriculum/pages/curriculum_builder.php')['body'];
    $check(str_contains($builder, 'data-can-create-curriculum="1"') && str_contains($builder, 'id="builderCurriculumModal"') && $chip($builder) === 'edit', 'Staff: New curriculum is in the Builder');
    $check(!str_contains($page, 'id="newProgramButton"') && !str_contains($page, 'id="programDetailsEdit"') && !str_contains($page, 'id="programDetailsArchive"'), 'Staff: no New Program, Edit or Archive');
    $made = $c->api('curriculum', 'create', ['academic_program_id' => $bsit, 'curriculum_code' => $code, 'curriculum_name' => 'TEST 2027', 'first_version_label' => 'v1'], 'POST');
    $check(in_array($made['status'], [200, 201], true) && !empty($made['json']['curriculum']['id']), 'Staff creates curriculum TEST 2027 (' . $made['status'] . ' ' . ($made['json']['message'] ?? '') . ')');
    $curriculumId = (int)($made['json']['curriculum']['id'] ?? 0);
    // The first version comes with the curriculum, in the same request and transaction.
    $versionId = (int)($made['json']['curriculum']['first_version']['id'] ?? 0);
    $check($versionId > 0, 'Its first version is created with it');
    $row = $db->query("SELECT status, review_status, created_by FROM curriculum_versions WHERE id=$versionId")->fetch_assoc();
    $check(($row['status'] ?? '') === 'draft' && in_array($row['review_status'] ?? '', ['not_started', 'draft'], true) && (int)($row['created_by'] ?? 0) === $staffId, 'The new version is a Draft owned by Staff');
    $check((int)$one("SELECT created_by FROM curricula WHERE id=$curriculumId") === $staffId, 'Curriculum is owned by Staff');
    $check((int)$one("SELECT COUNT(*) FROM audit_logs WHERE id>$auditMax AND user_id=$staffId AND action='CURRICULUM_CREATE' AND entity_id=$curriculumId") === 1, 'Audit log records Staff as creator of the curriculum');
    $check((int)$one("SELECT COUNT(*) FROM audit_logs WHERE id>$auditMax AND user_id=$staffId AND action='CURRICULUM_VERSION_CREATE' AND entity_id=$versionId") === 1, 'Audit log records Staff as creator of the version');
    $listed = $c->api('version', 'list', ['curriculum_id' => $curriculumId]);
    $check(in_array($versionId, array_map('intval', array_column($listed['json']['versions'] ?? [], 'id')), true), 'The new version is listed for the Builder and context picker');
    // Separation of duties: the creator may submit (the blocker is the empty plan, not a 403) and may never decide.
    $submit = $c->api('review', 'submit', ['curriculum_version_id' => $versionId, 'version_id' => $versionId], 'POST');
    $check($submit['status'] !== 403, 'Staff may submit its own version (' . $submit['status'] . ')');
    $check($c->api('review', 'decide', ['curriculum_version_id' => $versionId, 'version_id' => $versionId, 'decision' => 'approve', 'reason' => 'x'], 'POST')['status'] === 403, 'Staff cannot approve (403)');
    foreach ([['create', ['program_code' => 'ZZTEST', 'program_name' => 'Test', 'program_type' => 'college']], ['update', ['id' => $bsit, 'program_code' => 'BSIT', 'program_name' => 'x']], ['archive', ['id' => $bsit]]] as [$action, $data])
        $check($c->api('program', $action, $data, 'POST')['status'] === 403, "Staff program $action is 403 (direct request)");
    $check($c->api('curriculum', 'create', ['academic_program_id' => $bsit, 'curriculum_code' => $code . 'X', 'curriculum_name' => 'x'], 'POST', '')['status'] >= 400, 'Staff create without a CSRF token is refused');
    $c->close();

    // ---- Acad roles: still read-only, still denied ----
    foreach (['ACADOFFICE' => 'Acad Office', 'ACADFACULTY' => 'Acad Faculty'] as $key => $label) {
        $c = $login($key);
        $page = $c->request('modules/curriculum/pages/academic_programs.php')['body'];
        $check($chip($page) === 'readonly', "$label: access chip is still Read-only for your role");
        $check(!str_contains($page, 'programNewCurriculum') && str_contains($c->request('modules/curriculum/pages/curriculum_builder.php')['body'], 'data-can-create-curriculum="0"'), "$label: no New curriculum, in the program record or the Builder");
        $check($c->api('curriculum', 'create', ['academic_program_id' => $bsit, 'curriculum_code' => $code . 'A', 'curriculum_name' => 'x'], 'POST')['status'] === 403, "$label curriculum create is 403");
        $c->close();
    }
    // ---- Admin: unchanged ----
    $c = $login('ADMIN');
    $page = $c->request('modules/curriculum/pages/academic_programs.php')['body'];
    $check($chip($page) === 'edit' && str_contains($page, 'id="newProgramButton"') && !str_contains($page, 'programNewCurriculum'), 'Admin: program actions unchanged, New curriculum moved out');
    $check(str_contains($c->request('modules/curriculum/pages/curriculum_builder.php')['body'], 'data-can-create-curriculum="1"'), 'Admin: New curriculum is in the Builder');
    $c->close();
} catch (Throwable $e) {
    $check(false, 'exception: ' . $e->getMessage());
} finally {
    proc_terminate($server);
    // Clean up every row this run added.
    if (!empty($versionId)) {
        $db->query("DELETE FROM curriculum_version_review_events WHERE curriculum_version_id=$versionId");
        $db->query("DELETE FROM curriculum_versions WHERE id=$versionId");
    }
    if (!empty($curriculumId)) { $db->query("DELETE FROM curriculum_versions WHERE curriculum_id=$curriculumId"); $db->query("DELETE FROM curricula WHERE id=$curriculumId"); }
    $db->query("DELETE FROM audit_logs WHERE id>$auditMax");
    $db->query('DELETE FROM user_preferences');
    foreach ($prefs as $p) { $s = $db->prepare('INSERT INTO user_preferences (user_id, pref_key, pref_value) VALUES (?, ?, ?)'); $s->bind_param('iss', $p['user_id'], $p['pref_key'], $p['pref_value']); $s->execute(); }
    $check($state() === $before, 'test database restored');
}
echo $failures === 0 ? "PASS $checks checks\n" : "FAILED $failures of $checks\n";
exit($failures === 0 ? 0 : 1);
