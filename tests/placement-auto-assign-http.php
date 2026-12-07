<?php
// Placement => assignment. Placing a subject in a BCP curriculum version assigns it to that version's program in the same
// transaction (Builder add, revision copy); idempotent; audit-logged. The subject form never places (422); its New subject inside a
// program assigns without placing. The CHED sample importer
// assigns nothing. Moving or removing a placement never unassigns; unassign stays blocked while placed; a role that may not place
// still gets 403. CLI only. Run with DB_NAME=sms_db_uitest as the structure source: the test copies its table structure into a
// disposable schema, works there through a loopback PHP server and drops it; no row is written to sms_db or sms_db_uitest.
//   DB_NAME=sms_db_uitest php tests/placement-auto-assign-http.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/db.php';
require_once __DIR__ . '/FoundationHttpClient.php';
require_once __DIR__ . '/curriculum-revision-fixture.php';
require_once __DIR__ . '/../modules/curriculum/validators/DomainValidator.php';
if (!in_array(DB_HOST, ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') throw new RuntimeException('Local development only.');
if (DB_NAME === 'sms_db') throw new RuntimeException('Never run against sms_db; use DB_NAME=sms_db_uitest.');
$source = DB_NAME; $db = $conn;
if (!preg_match('/^[A-Za-z0-9_]+$/D', $source)) throw new RuntimeException('Unsafe source schema');
echo "Structure source: $source\n";
$name = 'csms_autoassign_test_' . bin2hex(random_bytes(8)); $server = null; $clients = []; $checks = 0; $created = false;
$envBefore = getenv(); $log = tempnam(sys_get_temp_dir(), 'aa-http-'); $sessionDir = $log . '-sessions'; mkdir($sessionDir);
function ok(bool $cond, string $label): void { global $checks; if (!$cond) throw new RuntimeException('FAILED: ' . $label); $checks++; }
try {
    $db->query("CREATE DATABASE `$name`"); $created = true;
    foreach (array_column($db->query('SHOW TABLES')->fetch_all(MYSQLI_NUM), 0) as $table) {
        if (!preg_match('/^[A-Za-z0-9_]+$/D', $table)) throw new RuntimeException('Unsafe table name');
        $db->query("CREATE TABLE `$name`.`$table` LIKE `$source`.`$table`");
    }
    $db->select_db($name);
    foreach (['roles', 'permissions', 'role_permissions'] as $table) $db->query("INSERT INTO `$table` SELECT * FROM `$source`.`$table`");
    // The importer needs the protected outcome catalog (IT01-IT13) loaded from the PDF; copied as reference rows.
    $db->query("INSERT INTO curriculum_outcome_catalog SELECT * FROM `$source`.curriculum_outcome_catalog WHERE source_key='CHED-CMO-25-2015-BSIT'");
    $one = fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
    $loginPassword = bin2hex(random_bytes(24)); $hash = password_hash($loginPassword, PASSWORD_DEFAULT);
    foreach (['aamgr', 'aaview', 'aaroot'] as $i => $username) {
        $id = $i + 1; $email = $username . '@example.invalid';
        $stmt = $db->prepare("INSERT INTO users(id,username,email,first_name,last_name,password_hash,role,is_active) VALUES(?,?,?,'Test','Only',?,'student',1)");
        $stmt->bind_param('isss', $id, $username, $email, $hash); $stmt->execute();
    }
    $role = function (string $roleName, array $perms, int $userId) use ($db): void {
        $db->query("INSERT INTO roles(name,display_name,description) VALUES('$roleName','$roleName','Disposable test fixture')"); $rid = (int)$db->insert_id;
        $db->query("INSERT INTO role_permissions(role_id,permission_id) SELECT $rid,id FROM permissions WHERE name IN ('" . implode("','", $perms) . "')");
        $db->query("INSERT INTO user_roles(user_id,role_id) VALUES($userId,$rid)");
    };
    $role('aa_manager', ['subject.view', 'subject.create', 'program.view', 'curriculum.view', 'curriculum.update', 'curriculum.view_unapproved', 'program_assignment.view', 'program_assignment.manage'], 1);
    $role('aa_viewer', ['subject.view', 'program.view', 'curriculum.view', 'curriculum.view_unapproved'], 2);
    $db->query("INSERT INTO user_roles(user_id,role_id) SELECT 3,id FROM roles WHERE name='super_admin'");

    $db->query("INSERT INTO academic_programs(id,program_code,program_name,program_type,status) VALUES(1,'BSIT','BS Information Technology','Bachelor''s Degree','active')");
    $db->query("INSERT INTO curricula(id,curriculum_code,curriculum_name,academic_program_id) VALUES(1,'BSIT-C','BSIT Curriculum',1)");
    // 1 draft (editable); 2 approved reference in the same curriculum (a revision source).
    $db->query("INSERT INTO curriculum_versions(id,curriculum_id,version_label,status,review_status,version_role,baseline_version_id) VALUES
        (1,1,'DRAFT1','draft','not_started','unclassified',NULL),(2,1,'REF2','active','approved','reference',NULL)");
    // S1 unassigned; S2 assigned already; S3 inactive; S4 only in the reference (for the revision copy); S5 matches a CHED course
    // (code and title), so the importer reuses it in the sample.
    $db->query("INSERT INTO subjects(id,subject_code,subject_title,units,status) VALUES(1,'AA101','Auto One',3,'active'),(2,'AA102','Auto Two',3,'active'),
        (3,'AA103','Auto Inactive',3,'inactive'),(4,'AA104','Auto Four',3,'active'),(5,'CC101','Introduction to Computing',3,'active')");
    $db->query("INSERT INTO program_subject_assignments(academic_program_id,subject_id,status,created_by) VALUES(1,2,'active',1)");
    $db->query("INSERT INTO curriculum_version_subjects(curriculum_version_id,subject_id,year_level,semester,sequence_order,is_required) VALUES(2,4,'1st Year','1st Semester',1,1)");
    $assigned = fn(int $subject): int => (int)$one("SELECT COUNT(*) FROM program_subject_assignments WHERE academic_program_id=1 AND subject_id=$subject AND status='active'");
    $rows = fn(int $subject): int => (int)$one("SELECT COUNT(*) FROM program_subject_assignments WHERE academic_program_id=1 AND subject_id=$subject");
    $autoAudits = fn(int $subject): int => (int)$one("SELECT COUNT(*) FROM audit_logs WHERE action='PROGRAM_SUBJECT_ASSIGN' AND description LIKE 'Subject auto-assigned because placed in %' AND JSON_EXTRACT(metadata_json,'$.subject_id')=$subject");

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); $address = stream_socket_get_name($socket, false); fclose($socket);
    $env = $envBefore; $env['DB_NAME'] = $name; $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; unset($env['CSMS_FACULTY_READ_SCOPE']);
    $server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessionDir, '-d', 'error_log=' . $log, '-S', $address, '-t', dirname(__DIR__)],
        [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env, ['bypass_shell' => true]);
    if (!is_resource($server)) throw new RuntimeException('Test HTTP server failed'); fclose($pipes[0]);
    for ($i = 0; $i < 60; $i++) { $ready = @stream_socket_client('tcp://' . $address, $errno, $errstr, .1); if ($ready) { fclose($ready); break; } usleep(100000); }
    $mgr = new FoundationHttpClient('http://' . $address); $view = new FoundationHttpClient('http://' . $address); $clients = [$mgr, $view];
    foreach ([[$mgr, 'aamgr'], [$view, 'aaview']] as [$client, $username]) {
        $client->request('auth/signin.php');
        $r = $client->request('shared/auth_actions.php', ['action' => 'login', 'username' => $username, 'password' => $loginPassword], 'POST');
        ok($r['status'] === 200, 'Fixture login ' . $username);
        $client->request('modules/curriculum/pages/academic_programs.php'); // any page: the client then holds the CSRF token
    }
    $place = fn(FoundationHttpClient $c, int $subject, string $sem = '1st Semester') => $c->api('assignment', 'map_subject', ['academic_program_id' => 1, 'curriculum_id' => 1,
        'curriculum_version_id' => 1, 'subject_id' => $subject, 'year_level' => '1st Year', 'semester' => $sem, 'is_required' => '1'], 'POST');

    // 1. Builder add needs the subject assigned to the version's program: an unassigned subject is refused (422), nothing written.
    //    (Before this rule, placing auto-assigned it; assignPlaced stays and is now a no-op for new placements.)
    ok($assigned(1) === 0, 'S1 starts unassigned');
    $r = $place($mgr, 1);
    ok($r['status'] === 422 && ($r['json']['message'] ?? '') === 'This subject is not assigned to BSIT. Assign it first in Academic Strand/Course Assignment.'
        && $assigned(1) === 0 && (int)$one('SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=1 AND subject_id=1') === 0, 'Placing unassigned S1: 422 (' . $r['status'] . ')');
    // Picker: only BSIT-assigned active BCP subjects; a BSCRIM-only subject, an unassigned one and a CMO25- copy are not listed.
    $db->query("INSERT INTO academic_programs(id,program_code,program_name,program_type,status) VALUES(9,'BSCRIM','BS Criminology','Bachelor''s Degree','active')");
    $db->query("INSERT INTO subjects(id,subject_code,subject_title,units,status) VALUES(6,'CR101','Crim Only',3,'active'),(7,'CMO25-X1','Reference Copy',3,'active')");
    $db->query("INSERT INTO program_subject_assignments(academic_program_id,subject_id,status,created_by) VALUES(9,6,'active',1),(1,7,'active',1)");
    $options = fn(string $q = '') => $mgr->api('assignment', 'placement_subject_options', ['curriculum_version_id' => 1, 'academic_program_id' => 1, 'curriculum_id' => 1, 'page' => 1, 'per_page' => 50, 'search' => $q, 'status' => '']);
    $r = $options(); $codes = array_column($r['json']['subjects'] ?? [], 'subject_code');
    ok($r['status'] === 200 && $codes === ['AA102'] && ($r['json']['program']['program_code'] ?? '') === 'BSIT', 'Picker lists only assigned BCP subjects: ' . implode(',', $codes));
    // Assign S1 in Academic Strand/Course Assignment; the next picker search lists it, and placing it works.
    $r = $mgr->api('program_assignment', 'assign', ['view' => 'program', 'context_id' => 1, 'record_ids' => '[1]'], 'POST');
    ok($r['status'] === 201 && $assigned(1) === 1, 'S1 assigned in Academic Strand/Course Assignment (' . $r['status'] . ')');
    ok(array_column($options('aa101')['json']['subjects'] ?? [], 'subject_code') === ['AA101'], 'Assigned S1 is listed on the next search');
    $r = $place($mgr, 1);
    ok($r['status'] === 201 && $rows(1) === 1 && $assigned(1) === 1, 'Placing assigned S1 works (' . $r['status'] . ')');
    $placedOpt = array_values(array_filter($options('aa101')['json']['subjects'] ?? [], fn($s) => $s['subject_code'] === 'AA101'))[0] ?? [];
    ok(($placedOpt['placed_year_level'] ?? '') === '1st Year' && ($placedOpt['placed_semester'] ?? '') === '1st Semester', 'Already-placed subject is listed with its position');
    $r = $place($mgr, 1, '2nd Semester');
    ok($r['status'] === 409 && $rows(1) === 1, 'Duplicate placement in the same version still refused (' . $r['status'] . ')');
    // 2. Already assigned: no duplicate row, no error, no new audit.
    $r = $place($mgr, 2);
    ok($r['status'] === 201 && $rows(2) === 1 && $assigned(2) === 1 && $autoAudits(2) === 0, 'Placing an assigned subject creates no duplicate');
    // Inactive, unassigned subjects are refused like any unassigned subject.
    $r = $place($mgr, 3);
    ok($r['status'] === 422 && $assigned(3) === 0, 'Inactive unassigned subject: 422 (' . $r['status'] . ')');
    $r = $place($mgr, 6);
    ok($r['status'] === 422 && str_contains($r['body'], 'not assigned to BSIT'), 'BSCRIM-only subject in a BSIT version: 422 (' . $r['status'] . ')');
    // 3. Move within the version changes nothing; unassign is blocked while placed; removing the placement does not unassign.
    $pid = (int)$one('SELECT id FROM curriculum_version_subjects WHERE curriculum_version_id=1 AND subject_id=1');
    $r = $mgr->api('assignment', 'update_mapping', ['id' => $pid, 'year_level' => '1st Year', 'semester' => '2nd Semester', 'is_required' => '1'], 'POST');
    ok($r['status'] === 200 && $rows(1) === 1 && $assigned(1) === 1 && $autoAudits(1) === 0, 'Moving a placement changes no assignment (no auto-assign)');
    $aid = (int)$one('SELECT id FROM program_subject_assignments WHERE academic_program_id=1 AND subject_id=1');
    $r = $mgr->api('program_assignment', 'remove', ['id' => $aid], 'POST');
    ok($r['status'] === 409 && str_contains($r['body'], 'This subject is placed in a curriculum of this program. Remove it from the curriculum first.') && $assigned(1) === 1, 'Unassign still blocked while placed (' . $r['status'] . ')');
    $r = $mgr->api('assignment', 'remove', ['id' => $pid], 'POST');
    ok($r['status'] === 200 && $assigned(1) === 1, 'Removing the placement keeps the assignment');
    // 4. No permission to place: 403, nothing placed or assigned.
    $r = $place($view, 4);
    ok($r['status'] === 403 && (int)$one('SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=1 AND subject_id=4') === 0 && $assigned(4) === 0, 'Role without curriculum.update: 403 (' . $r['status'] . ')');
    // 5. The subject form never places (placement is the Builder's); New subject inside a program assigns it without placing it.
    $r = $mgr->api('subject', 'create', ['subject_code' => 'AA106', 'subject_title' => 'Auto New', 'units' => '3', 'status' => 'active',
        'curriculum_version_id' => 1, 'year_level' => '1st Year', 'semester' => '1st Semester', 'is_required' => '1'], 'POST');
    ok($r['status'] === 422 && (int)$one("SELECT COUNT(*) FROM subjects WHERE subject_code='AA106'") === 0, 'Subject form with a placement: 422, nothing written (' . $r['status'] . ')');
    $r = $mgr->api('subject', 'create', ['subject_code' => 'AA106', 'subject_title' => 'Auto New', 'units' => '3', 'status' => 'active', 'program_ids' => '[1]'], 'POST');
    $new = (int)($r['json']['subject']['id'] ?? 0);
    ok($r['status'] === 201 && $new > 0 && $assigned($new) === 1 && (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE subject_id=$new") === 0, 'New subject inside the program: assigned, placed nowhere (' . $r['status'] . ')');
    // 6. Revision copy: the reference's placements are assigned to the program (fixture: tests/curriculum-revision-fixture.php).
    $f = revisionFixture($conn, 1, 'aa' . bin2hex(random_bytes(3)), false, assigned: false);
    $fixtureAssigned = fn(): int => (int)$one("SELECT COUNT(*) FROM program_subject_assignments WHERE status='active' AND academic_program_id=" . (int)$f['program']);
    ok($fixtureAssigned() === 0, 'reference subjects start unassigned');
    (new CurriculumRevisionService($conn))->create(revisionInput($f, 'REV-AA'), 1);
    ok($fixtureAssigned() === count(array_unique($f['subjects'])) && (int)$one("SELECT COUNT(*) FROM audit_logs WHERE action='PROGRAM_SUBJECT_ASSIGN' AND description LIKE '%/ REV-AA.'") === count(array_unique($f['subjects'])), 'Revision copy assigns its placed subjects');

    // 7. The CHED sample importer assigns nothing, also for a BCP subject it reuses (S5).
    $before = (int)$one('SELECT COUNT(*) FROM program_subject_assignments');
    $ienv = $envBefore; $ienv['DB_NAME'] = $name; $ienv['CSMS_CMO25_IMPORT_ACTOR'] = 'aaroot';
    $proc = proc_open([PHP_BINARY, __DIR__ . '/../database/seeds/import_cmo25_sample.php', '--confirm-database=' . $name], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $ipipes, dirname(__DIR__), $ienv, ['bypass_shell' => true]);
    $out = stream_get_contents($ipipes[1]) . stream_get_contents($ipipes[2]); fclose($ipipes[1]); fclose($ipipes[2]); $code = proc_close($proc);
    $sample = (int)$one("SELECT id FROM curriculum_versions WHERE record_source IS NOT NULL");
    ok($code === 0 && $sample > 0 && (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$sample AND subject_id=5") === 1, 'Sample imported and reuses S5: ' . trim($out));
    ok((int)$one('SELECT COUNT(*) FROM program_subject_assignments') === $before && $assigned(5) === 0, 'The CHED sample import assigns nothing');
    ok((new ProgramSubjectAssignmentService($conn))->assignPlaced($sample, 5, 1) === null && $assigned(5) === 0, 'assignPlaced refuses the CHED sample');
    // The page: the "Assign N placed subjects" notice starts hidden and shows only when N > 0 (program-assignment.js).
    $page = $mgr->request('modules/curriculum/pages/academic_program_assignment.php', ['program_id' => 1])['body']; // one program open
    ok(str_contains($page, 'id="placedNotice" role="status" hidden'), 'Assign placed subjects starts hidden');
    echo "PASS: placement auto-assign ($checks checks)\n";
} finally {
    foreach ($clients as $c) $c->close();
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    if ($created && preg_match('/^csms_autoassign_test_[a-f0-9]{16}$/D', $name)) { $db->select_db($source); $db->query("DROP DATABASE `$name`"); }
    echo 'Dropped disposable schema; database now: ' . $db->query('SELECT DATABASE()')->fetch_row()[0] . "\n";
    $logText = file_get_contents($log); unlink($log); foreach (glob($sessionDir . '/sess_*') as $file) unlink($file); rmdir($sessionDir);
}
if (preg_match('/PHP (Warning|Fatal|Notice|Parse error|Deprecated)[^\n]*/', $logText, $m)) throw new RuntimeException('PHP error in server log: ' . $m[0]);
