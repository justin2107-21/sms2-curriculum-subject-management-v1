<?php
// Academic Strand/Course Assignment: New subject placement + level rule. College programs and SHS strands are never mixed for one
// subject: create-and-assign, assign existing (both views) and the edit form refuse it (422, nothing written); Assign existing subject
// lists only same-level or unassigned subjects. New subject on the program list needs at least one program / strand; a failing
// assignment rolls the whole create back. CLI only. Run with DB_NAME=sms_db_uitest as the structure source: the test copies its table
// structure into a disposable schema, works there through a loopback PHP server and drops it; nothing is written to sms_db or sms_db_uitest.
//   DB_NAME=sms_db_uitest php tests/assignment-level-rule-http.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/db.php';
require_once __DIR__ . '/FoundationHttpClient.php';
if (!in_array(DB_HOST, ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') throw new RuntimeException('Local development only.');
if (DB_NAME === 'sms_db') throw new RuntimeException('Never run against sms_db; use DB_NAME=sms_db_uitest.');
$source = DB_NAME; $db = $conn;
if (!preg_match('/^[A-Za-z0-9_]+$/D', $source)) throw new RuntimeException('Unsafe source schema');
echo "Structure source: $source\n";
$name = 'csms_levelrule_test_' . bin2hex(random_bytes(8)); $server = null; $clients = []; $checks = 0; $created = false;
$envBefore = getenv(); $log = tempnam(sys_get_temp_dir(), 'lr-http-'); $sessionDir = $log . '-sessions'; mkdir($sessionDir);
function ok(bool $cond, string $label): void { global $checks; if (!$cond) throw new RuntimeException('FAILED: ' . $label); $checks++; }
try {
    $db->query("CREATE DATABASE `$name`"); $created = true;
    foreach (array_column($db->query('SHOW TABLES')->fetch_all(MYSQLI_NUM), 0) as $table) {
        if (!preg_match('/^[A-Za-z0-9_]+$/D', $table)) throw new RuntimeException('Unsafe table name');
        $db->query("CREATE TABLE `$name`.`$table` LIKE `$source`.`$table`");
    }
    $db->select_db($name);
    foreach (['roles', 'permissions', 'role_permissions'] as $table) $db->query("INSERT INTO `$table` SELECT * FROM `$source`.`$table`");
    $one = fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
    $loginPassword = bin2hex(random_bytes(24)); $hash = password_hash($loginPassword, PASSWORD_DEFAULT);
    foreach (['lrmgr', 'lrview'] as $i => $username) {
        $id = $i + 1; $email = $username . '@example.invalid';
        $stmt = $db->prepare("INSERT INTO users(id,username,email,first_name,last_name,password_hash,role,is_active) VALUES(?,?,?,'Test','Only',?,'student',1)");
        $stmt->bind_param('isss', $id, $username, $email, $hash); $stmt->execute();
    }
    $role = function (string $roleName, array $perms, int $userId) use ($db): void {
        $db->query("INSERT INTO roles(name,display_name,description) VALUES('$roleName','$roleName','Disposable test fixture')"); $rid = (int)$db->insert_id;
        $db->query("INSERT INTO role_permissions(role_id,permission_id) SELECT $rid,id FROM permissions WHERE name IN ('" . implode("','", $perms) . "')");
        $db->query("INSERT INTO user_roles(user_id,role_id) VALUES($userId,$rid)");
    };
    $role('lr_manager', ['subject.view', 'subject.create', 'subject.update', 'program.view', 'curriculum.view', 'program_assignment.view', 'program_assignment.manage'], 1);
    $role('lr_viewer', ['subject.view', 'program.view', 'curriculum.view', 'program_assignment.view'], 2);
    // 1 BSIT and 3 BSCS college; 2 STEM strand; 4 BSHM college but inactive (an assignment that fails).
    $db->query("INSERT INTO academic_programs(id,program_code,program_name,program_type,status) VALUES(1,'BSIT','BS Information Technology','Bachelor''s Degree','active'),
        (2,'STEM','Science, Technology, Engineering and Mathematics','Senior High School','active'),(3,'BSCS','BS Computer Science','Bachelor''s Degree','active'),
        (4,'BSHM','BS Hospitality Management','Bachelor''s Degree','inactive')");
    // S1 college (BSIT); S2 SHS (STEM); S3 unassigned.
    $db->query("INSERT INTO subjects(id,subject_code,subject_title,units,status) VALUES(1,'LR101','College One',3,'active'),(2,'LR102','Strand Two',3,'active'),(3,'LR103','Free Three',3,'active')");
    $db->query("INSERT INTO program_subject_assignments(academic_program_id,subject_id,status,created_by) VALUES(1,1,'active',1),(2,2,'active',1)");
    $pairs = fn(): int => (int)$one("SELECT COUNT(*) FROM program_subject_assignments");
    $subjects = fn(string $code): int => (int)$one("SELECT COUNT(*) FROM subjects WHERE subject_code='$code'");

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); $address = stream_socket_get_name($socket, false); fclose($socket);
    $env = $envBefore; $env['DB_NAME'] = $name; $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; unset($env['CSMS_FACULTY_READ_SCOPE']);
    $server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessionDir, '-d', 'error_log=' . $log, '-S', $address, '-t', dirname(__DIR__)],
        [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env, ['bypass_shell' => true]);
    if (!is_resource($server)) throw new RuntimeException('Test HTTP server failed'); fclose($pipes[0]);
    for ($i = 0; $i < 60; $i++) { $ready = @stream_socket_client('tcp://' . $address, $errno, $errstr, .1); if ($ready) { fclose($ready); break; } usleep(100000); }
    $mgr = new FoundationHttpClient('http://' . $address); $view = new FoundationHttpClient('http://' . $address); $clients = [$mgr, $view];
    foreach ([[$mgr, 'lrmgr'], [$view, 'lrview']] as [$client, $username]) {
        $client->request('auth/signin.php');
        $r = $client->request('shared/auth_actions.php', ['action' => 'login', 'username' => $username, 'password' => $loginPassword], 'POST');
        ok($r['status'] === 200, 'Fixture login ' . $username);
        $client->request('modules/curriculum/pages/academic_programs.php');
    }
    $msg = fn(array $r): string => (string)($r['json']['message'] ?? '');
    $toStrand = "This subject is for College. It can't be assigned to a strand.";
    $toCollege = "This subject is for Senior High School. It can't be assigned to a college program.";
    $create = fn(string $code, array $programs, bool $required = true) => $mgr->api('subject', 'create', ['subject_code' => $code, 'subject_title' => 'Level ' . $code,
        'units' => '3', 'status' => 'active', 'program_ids' => json_encode($programs)] + ($required ? ['require_programs' => '1'] : []), 'POST');

    // 1. Main-page New subject: at least one program / strand.
    $before = $pairs();
    $r = $mgr->api('subject', 'create', ['subject_code' => 'LR201', 'subject_title' => 'No Program', 'units' => '3', 'status' => 'active', 'require_programs' => '1'], 'POST');
    ok($r['status'] === 422 && $msg($r) === 'Choose at least one program or strand.' && $subjects('LR201') === 0, 'Required programs: 422 (' . $r['status'] . ')');
    $r = $create('LR201', []);
    ok($r['status'] === 422 && $subjects('LR201') === 0, 'Empty program list: 422');
    // 2. Create-and-assign mixing levels: 422, no subject, no assignment (one transaction).
    $r = $create('LR202', [1, 2]);
    ok($r['status'] === 422 && $msg($r) === $toStrand && $subjects('LR202') === 0 && $pairs() === $before, 'Create BSIT+STEM: 422 college message, nothing written (' . $msg($r) . ')');
    $r = $create('LR202', [2, 1]);
    ok($r['status'] === 422 && $msg($r) === $toCollege && $subjects('LR202') === 0 && $pairs() === $before, 'Create STEM+BSIT: 422 SHS message, nothing written');
    // 3. Rollback when one assignment fails (inactive BSHM): the subject and the BSIT pair are not kept.
    $r = $create('LR203', [1, 4]);
    ok($r['status'] === 422 && $subjects('LR203') === 0 && $pairs() === $before, 'One failing assignment rolls the create back (' . $r['status'] . ')');
    // Same level, several programs: created and assigned to all.
    $r = $create('LR204', [1, 3]); $new = (int)($r['json']['subject']['id'] ?? 0);
    ok($r['status'] === 201 && ($r['json']['assigned'] ?? 0) === 2 && (int)$one("SELECT COUNT(*) FROM program_subject_assignments WHERE subject_id=$new AND status='active'") === 2, 'Create BSIT+BSCS: assigned to both');
    // Inside a program (no require_programs): one program, as before.
    $r = $create('LR205', [2], false);
    ok($r['status'] === 201 && ($r['json']['assigned'] ?? 0) === 1, 'Create inside STEM: assigned');
    $before = $pairs();
    // 4. Assign existing subject, both views.
    $r = $mgr->api('program_assignment', 'assign', ['view' => 'program', 'context_id' => 2, 'record_ids' => '[1]'], 'POST');
    ok($r['status'] === 422 && $msg($r) === $toStrand && $pairs() === $before, 'Assign college S1 inside STEM: 422');
    $r = $mgr->api('program_assignment', 'assign', ['view' => 'program', 'context_id' => 2, 'record_ids' => '[3,1]'], 'POST');
    ok($r['status'] === 422 && $pairs() === $before, 'Assign S3+S1 inside STEM: 422, S3 not assigned either');
    $r = $mgr->api('program_assignment', 'assign', ['view' => 'subject', 'context_id' => 2, 'record_ids' => '[3]'], 'POST');
    ok($r['status'] === 422 && $msg($r) === $toCollege && $pairs() === $before, 'Assign SHS S2 to BSCS: 422');
    $r = $mgr->api('program_assignment', 'assign', ['view' => 'subject', 'context_id' => 3, 'record_ids' => '[1,2]'], 'POST');
    ok($r['status'] === 422 && $msg($r) === $toStrand && $pairs() === $before, 'Assign free S3 to BSIT+STEM: 422');
    $r = $mgr->api('program_assignment', 'assign', ['view' => 'subject', 'context_id' => 1, 'record_ids' => '[3]'], 'POST');
    ok($r['status'] === 201 && $pairs() === $before + 1, 'Assign college S1 to BSCS works (' . $r['status'] . ')');
    $before = $pairs();
    // 5. Edit form adding a strand to a college subject: 422 and the subject edit is rolled back.
    $r = $mgr->api('subject', 'update', ['id' => 1, 'subject_code' => 'LR101', 'subject_title' => 'Renamed', 'units' => '3', 'status' => 'active', 'program_ids' => '[2]'], 'POST');
    ok($r['status'] === 422 && $msg($r) === $toStrand && $one('SELECT subject_title FROM subjects WHERE id=1') === 'College One' && $pairs() === $before, 'Edit adding STEM to S1: 422, edit rolled back');
    // 6. Search: Assign existing subject inside STEM lists unassigned or SHS subjects only; inside BSIT, unassigned or college ones.
    $codes = fn(int $program) => array_column($mgr->api('program_assignment', 'search', ['type' => 'subject', 'search' => 'LR', 'context_type' => 'program', 'context_id' => $program, 'available' => '1'])['json']['records'] ?? [], 'subject_code');
    $stem = $codes(2); $bsit = $codes(1);
    ok(!in_array('LR101', $stem, true) && !in_array('LR204', $stem, true) && in_array('LR103', $stem, true) && !in_array('LR205', $codes(3), true), 'STEM list has no college subjects: ' . implode(',', $stem));
    ok(!in_array('LR102', $bsit, true) && !in_array('LR205', $bsit, true) && !in_array('LR101', $bsit, true), 'BSIT list has no SHS subjects: ' . implode(',', $bsit));
    $db->query("INSERT INTO subjects(id,subject_code,subject_title,units,status) VALUES(9,'LR109','Free Nine',3,'active')");
    ok(in_array('LR109', $codes(2), true) && in_array('LR109', $codes(1), true), 'Unassigned subject listed at both levels');
    $progs = array_column($mgr->api('program_assignment', 'search', ['type' => 'program', 'search' => '', 'context_type' => 'subject', 'context_id' => 2, 'available' => '1'])['json']['records'] ?? [], 'program_code');
    ok($progs === [], 'Programs offered for SHS S2: no college program (' . implode(',', $progs) . ')');
    // 7. Page: New subject button on the program list for a manager only; the form has no program field inside a card (shared JS).
    $page = $mgr->request('modules/curriculum/pages/academic_program_assignment.php')['body'];
    ok(str_contains($page, 'id="newSubjectMainButton"'), 'Manager sees New subject on the program list');
    ok(!str_contains($view->request('modules/curriculum/pages/academic_program_assignment.php')['body'], 'id="newSubjectMainButton"'), 'Read-only role: no New subject button');
    $js = file_get_contents(__DIR__ . '/../modules/curriculum/assets/subject-form.js');
    ok(str_contains($js, "state.assignMode === 'none' ? ''") && str_contains($js, "state.assignMode = program ? 'none' : 'required'") && str_contains($js, "data.set('require_programs', '1')"), 'Form: no field inside a card, required on the program list');
    echo "PASS: assignment level rule ($checks checks)\n";
} finally {
    foreach ($clients as $c) $c->close();
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    if ($created && preg_match('/^csms_levelrule_test_[a-f0-9]{16}$/D', $name)) { $db->select_db($source); $db->query("DROP DATABASE `$name`"); }
    echo 'Dropped disposable schema; database now: ' . $db->query('SELECT DATABASE()')->fetch_row()[0] . "\n";
    $logText = file_get_contents($log); unlink($log); foreach (glob($sessionDir . '/sess_*') as $file) unlink($file); rmdir($sessionDir);
}
if (preg_match('/PHP (Warning|Fatal|Notice|Parse error|Deprecated)[^\n]*/', $logText, $m)) throw new RuntimeException('PHP error in server log: ' . $m[0]);
