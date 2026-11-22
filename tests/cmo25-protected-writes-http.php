<?php
// CLI-only HTTP regression: the CHED CMO 25 s.2015 reference version (record_source set) refuses these writes with 409, sent with VALID parameters:
// clo_assessment alignment_add/update/withdraw and plan_add/update/withdraw, elective_group update/archive, elective_membership add,
// program_assignment assign (both directions). Nothing may change: a row-level fingerprint is compared before and after.
//
//   CHED CMO 25 s.2015 sample - reference, not BCP data
//
// Disposable clone only (sms_db_cmo25_*). The reference holds no alignment, plan or elective group, so the test seeds one of each into the clone
// (removed in finally) to give update/archive/withdraw real ids. Run once per faculty read scope:
//   CSMS_FACULTY_READ_SCOPE=active_or_approved  (default)   or   CSMS_FACULTY_READ_SCOPE=approved
//   DB_NAME=sms_db_cmo25_x SMS_TEST_CONFIRM_DATABASE=sms_db_cmo25_x php tests/cmo25-protected-writes-http.php
// A role holding the permission must get exactly 409 (the version protection). A role without it gets 403 (RBAC).
// Exception: elective_membership/add is a retired endpoint that answers 422 for every version (membership is saved through elective_group/update).
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/database_config.php';
require_once __DIR__ . '/../shared/ched_sample.php';
require_once __DIR__ . '/FoundationHttpClient.php';
$config = csms_database_config(); $name = $config['database'];
if (!preg_match('/^sms_db_cmo25_[a-z0-9_]+$/', $name) || getenv('SMS_TEST_CONFIRM_DATABASE') !== $name
    || !in_array($config['host'], ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') {
    fwrite(STDERR, "Refusing: use a disposable sms_db_cmo25_* clone and SMS_TEST_CONFIRM_DATABASE.\n"); exit(2);
}
$scopeSetting = getenv('CSMS_FACULTY_READ_SCOPE') ?: 'active_or_approved';
$db = csms_database_connect($config);
$checks = 0; $server = null; $uids = []; $seeded = ['plan' => 0, 'alignment' => 0, 'member' => 0, 'group' => 0];
$log = tempnam(sys_get_temp_dir(), 'cmo25-pw-'); $sessions = $log . '-sessions'; mkdir($sessions);
function check(bool $ok, string $label): void { global $checks; if (!$ok) throw new RuntimeException($label); $checks++; }
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
$all = static fn(string $sql): array => $db->query($sql)->fetch_all(MYSQLI_ASSOC);
$fingerprint = static function () use ($db): string {
    $parts = [];
    foreach ([
        "SELECT * FROM curriculum_versions WHERE record_source IS NOT NULL ORDER BY id",
        "SELECT p.* FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL ORDER BY p.id",
        "SELECT c.* FROM curriculum_version_course_learning_outcomes c JOIN curriculum_version_subjects p ON p.id=c.curriculum_version_subject_id JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL ORDER BY c.id",
        "SELECT * FROM curriculum_version_clo_outcome_alignments ORDER BY id",
        "SELECT * FROM curriculum_version_clo_assessment_plans ORDER BY id",
        "SELECT * FROM curriculum_elective_groups ORDER BY id",
        "SELECT * FROM curriculum_elective_group_subjects ORDER BY id",
        "SELECT * FROM program_subject_assignments ORDER BY id",
        "SELECT id,subject_code,status,archived_at,record_source FROM subjects ORDER BY id",
    ] as $sql) $parts[] = sha1(json_encode($db->query($sql)->fetch_all(MYSQLI_NUM)));
    return implode('|', $parts);
};
$roles = ['super_admin', 'admin', 'staff', 'acad_office', 'acad_faculty'];
try {
    $sampleId = (int)$one("SELECT id FROM curriculum_versions WHERE record_source='" . CHED_SAMPLE_RECORD_SOURCE . "'");
    $curriculumId = (int)$one("SELECT curriculum_id FROM curriculum_versions WHERE id=$sampleId");
    $programId = (int)$one("SELECT academic_program_id FROM curricula WHERE id=$curriculumId");
    $flaggedSubject = (int)$one("SELECT id FROM subjects WHERE record_source IS NOT NULL ORDER BY id LIMIT 1");
    $mapping = $all("SELECT o.id mapping_id, o.outcome_id, o.curriculum_version_subject_id placement_id, c.id clo_id
        FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id
        JOIN curriculum_version_course_learning_outcomes c ON c.curriculum_version_subject_id=p.id AND c.record_state='active'
        WHERE p.curriculum_version_id=$sampleId ORDER BY o.id LIMIT 1")[0] ?? null;
    check($mapping !== null, 'The reference has a placement with both a CLO and a graduate-outcome mapping');
    $pair = $all("SELECT a.subject_id a_id, b.subject_id b_id, a.year_level, a.semester FROM curriculum_version_subjects a
        JOIN curriculum_version_subjects b ON b.curriculum_version_id=a.curriculum_version_id AND b.year_level=a.year_level AND b.semester=a.semester AND b.id>a.id
        WHERE a.curriculum_version_id=$sampleId ORDER BY a.id, b.id LIMIT 1")[0] ?? null;
    check($pair !== null, 'The reference has two placements in the same year and semester');
    $placementId = (int)$mapping['placement_id']; $cloId = (int)$mapping['clo_id']; $mappingId = (int)$mapping['mapping_id'];

    $password = bin2hex(random_bytes(24)); $hash = password_hash($password, PASSWORD_DEFAULT);
    foreach ($roles as $role) {
        $username = 'cmo25pw_' . $role; $email = $username . '@example.invalid';
        $stmt = $db->prepare("INSERT INTO users(username,email,first_name,last_name,password_hash,role) VALUES(?,?,'Test','Only',?,'student')");
        $stmt->bind_param('sss', $username, $email, $hash); $stmt->execute(); $uids[$role] = (int)$db->insert_id;
        $db->query("INSERT INTO user_roles(user_id,role_id) SELECT {$uids[$role]},id FROM roles WHERE name='$role'");
    }
    $creator = $uids['super_admin'];
    // Seed one alignment, one plan and one elective group (with one member) inside the reference, in the clone only.
    $db->query("INSERT INTO curriculum_version_clo_outcome_alignments(clo_id,curriculum_version_subject_id,parent_mapping_id,source_mapping_id_snapshot,outcome_id,rationale,created_by)
        VALUES($cloId,$placementId,$mappingId,$mappingId,{$mapping['outcome_id']},'seeded for the protection test',$creator)"); $seeded['alignment'] = (int)$db->insert_id;
    $db->query("INSERT INTO curriculum_version_clo_assessment_plans(clo_id,curriculum_version_subject_id,assessment_method,created_by) VALUES($cloId,$placementId,'Seeded method',$creator)"); $seeded['plan'] = (int)$db->insert_id;
    $db->query("INSERT INTO curriculum_elective_groups(curriculum_version_id,group_name,year_level,semester,required_selections) VALUES($sampleId,'Seeded protection group','{$pair['year_level']}','{$pair['semester']}',1)"); $seeded['group'] = (int)$db->insert_id;
    $db->query("INSERT INTO curriculum_elective_group_subjects(elective_group_id,curriculum_version_id,subject_id) VALUES({$seeded['group']},$sampleId,{$pair['a_id']})"); $seeded['member'] = (int)$db->insert_id;

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); $address = stream_socket_get_name($socket, false); fclose($socket);
    $env = getenv(); $env['DB_NAME'] = $name; $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CSMS_FACULTY_READ_SCOPE'] = $scopeSetting;
    $server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessions, '-d', 'error_log=' . $log, '-S', $address, '-t', dirname(__DIR__)],
        [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
    check(is_resource($server), 'Server started'); fclose($pipes[0]);
    for ($i = 0; $i < 60; $i++) { $r = @stream_socket_client('tcp://' . $address, $e1, $e2, .1); if ($r) { fclose($r); break; } usleep(100000); }
    $has = static function (string $role, string $permission) use ($db): bool {
        return (int)$db->query("SELECT COUNT(*) FROM roles r JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id WHERE r.name='$role' AND p.name='$permission'")->fetch_row()[0] > 0;
    };

    $writes = [
        ['clo_assessment', 'alignment_add', ['placement_id' => $placementId, 'clo_id' => $cloId, 'parent_mapping_id' => $mappingId, 'rationale' => 'A valid alignment rationale.'], 'curriculum.clo.manage'],
        ['clo_assessment', 'alignment_update', ['placement_id' => $placementId, 'alignment_id' => $seeded['alignment'], 'rationale' => 'A changed rationale.'], 'curriculum.clo.manage'],
        ['clo_assessment', 'alignment_withdraw', ['placement_id' => $placementId, 'alignment_id' => $seeded['alignment']], 'curriculum.clo.manage'],
        ['clo_assessment', 'plan_add', ['placement_id' => $placementId, 'clo_id' => $cloId, 'assessment_method' => 'Written exam', 'planned_task' => 'Midterm'], 'curriculum.assessment_plan.manage'],
        ['clo_assessment', 'plan_update', ['placement_id' => $placementId, 'clo_id' => $cloId, 'plan_id' => $seeded['plan'], 'assessment_method' => 'Practical exam', 'planned_task' => 'Final'], 'curriculum.assessment_plan.manage'],
        ['clo_assessment', 'plan_withdraw', ['placement_id' => $placementId, 'clo_id' => $cloId, 'plan_id' => $seeded['plan']], 'curriculum.assessment_plan.manage'],
        ['elective_group', 'update', ['id' => $seeded['group'], 'program_id' => $programId, 'curriculum_id' => $curriculumId, 'curriculum_version_id' => $sampleId,
            'group_name' => 'Renamed group', 'year_level' => $pair['year_level'], 'semester' => $pair['semester'], 'required_selections' => 1, 'status' => 'active',
            'subject_ids' => [(int)$pair['a_id'], (int)$pair['b_id']]], 'elective.manage'],
        ['elective_group', 'archive', ['id' => $seeded['group'], 'program_id' => $programId, 'curriculum_id' => $curriculumId, 'curriculum_version_id' => $sampleId], 'elective.manage'],
        ['elective_membership', 'add', ['curriculum_version_id' => $sampleId, 'elective_group_id' => $seeded['group'], 'subject_id' => (int)$pair['b_id']], 'elective.manage'],
        // record_ids is a JSON string, as the endpoint requires (an array is refused with 422 before any protection runs).
        ['program_assignment', 'assign', ['view' => 'program', 'context_id' => $programId, 'record_ids' => json_encode([$flaggedSubject])], 'program_assignment.manage'],
        ['program_assignment', 'assign', ['view' => 'subject', 'context_id' => $flaggedSubject, 'record_ids' => json_encode([$programId])], 'program_assignment.manage'],
        // the version-scoped sibling of assign: refused by the protection
        ['program_assignment', 'reconcile', ['program_id' => $programId, 'curriculum_id' => $curriculumId, 'version_id' => $sampleId], 'program_assignment.manage'],
    ];
    // Not refused by the version protection: elective_membership add is retired (422 for every version); program_assignment assign links a subject to a
    // program, not to a version, and the reference subjects are archived (422 "Inactive or archived records cannot be assigned").
    $retiredOrUnscoped = ["elective_membership/add" => 422, "program_assignment/assign" => 422];
    $before = $fingerprint();
    $statuses = [];
    foreach ($roles as $role) {
        $c = new FoundationHttpClient('http://' . $address);
        $c->request('auth/signin.php');
        $r = $c->request('shared/auth_actions.php', ['action' => 'login', 'username' => 'cmo25pw_' . $role, 'password' => $password], 'POST');
        check($r['status'] === 200, "$role login");
        $c->request('modules/curriculum/pages/subject_mapping.php'); // CSRF token
        foreach ($writes as [$endpoint, $action, $input, $permission]) {
            $w = $c->api($endpoint, $action, $input, 'POST');
            $held = $has($role, $permission);
            $want = $held ? ($retiredOrUnscoped[$endpoint . "/" . $action] ?? 409) : 403; // elective_membership add/remove is retired: 422 for every version, never reaching the protection
            check($w['status'] === $want, "$role ($scopeSetting) $endpoint/$action expected $want, got " . $w['status'] . ' ' . substr($w['body'], 0, 140));
            $statuses[$endpoint . '/' . $action . ($action === 'assign' ? ':' . $input['view'] : '')][$role] = $w['status'];
        }
        check($fingerprint() === $before, "$role: no reference, CLO, alignment, plan, elective, assignment or subject row changed");
        $c->close();
    }
    foreach ($statuses as $key => $byRole) echo sprintf("  %-38s %s\n", $key, implode(' ', array_map(fn($r, $s) => "$r=$s", array_keys($byRole), $byRole)));
    echo "PASS: $checks protected-write checks (faculty read scope: $scopeSetting; roles: " . implode(', ', $roles) . ")\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'FAIL: ' . $e->getMessage() . "\n"); $failed = true;
} finally {
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    if ($seeded['member']) $db->query("DELETE FROM curriculum_elective_group_subjects WHERE elective_group_id=" . (int)$seeded['group']);
    if ($seeded['group']) $db->query("DELETE FROM curriculum_elective_groups WHERE id=" . (int)$seeded['group']);
    if ($seeded['plan']) $db->query("DELETE FROM curriculum_version_clo_assessment_plans WHERE id=" . (int)$seeded['plan']);
    if ($seeded['alignment']) $db->query("DELETE FROM curriculum_version_clo_outcome_alignments WHERE id=" . (int)$seeded['alignment']);
    foreach ($uids as $id) { $db->query("DELETE FROM user_roles WHERE user_id=$id"); $db->query("DELETE FROM user_preferences WHERE user_id=$id"); $db->query("DELETE FROM users WHERE id=$id"); }
    @unlink($log);
}
exit(isset($failed) ? 1 : 0);
