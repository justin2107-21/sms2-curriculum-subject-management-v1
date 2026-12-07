<?php
// CLI-only per-role HTTP regression for the CHED CMO 25 s.2015 sample reference.
//
//   CHED CMO 25 s.2015 sample - reference, not BCP data
//
// Disposable clone only (sms_db_cmo25_*). For each of super_admin, admin, staff, acad_office and acad_faculty it logs in
// over HTTP, opens the pages, reads the reference version (labelled, read-only) and tries every write endpoint against
// it. Run once per faculty read scope:
//   CSMS_FACULTY_READ_SCOPE=active_or_approved  (default)   or   CSMS_FACULTY_READ_SCOPE=approved
//   DB_NAME=sms_db_cmo25_x SMS_TEST_CONFIRM_DATABASE=sms_db_cmo25_x php tests/cmo25-roles-http.php
// Roles holding curriculum.view_unapproved read every version; acad_faculty is the restricted reader whose scope the setting changes.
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
$checks = 0; $server = null; $uids = []; $log = tempnam(sys_get_temp_dir(), 'cmo25-roles-'); $sessions = $log . '-sessions'; mkdir($sessions);
function check(bool $ok, string $label): void { global $checks; if (!$ok) throw new RuntimeException($label); $checks++; }
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
$fingerprint = static function () use ($db): string {
    $parts = [];
    foreach ([
        "SELECT p.id,p.subject_id,p.year_level,p.semester,p.is_required FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL ORDER BY p.id",
        "SELECT o.id,o.curriculum_version_subject_id,o.outcome_id,o.level FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL ORDER BY o.id",
        "SELECT r.id,r.subject_id,r.required_subject_id FROM curriculum_subject_requirements r JOIN curriculum_versions v ON v.id=r.curriculum_version_id WHERE v.record_source IS NOT NULL ORDER BY r.id",
        "SELECT c.id,c.clo_code,c.record_state FROM curriculum_version_course_learning_outcomes c JOIN curriculum_version_subjects p ON p.id=c.curriculum_version_subject_id JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NOT NULL ORDER BY c.id",
        "SELECT id,version_label,status,review_status,version_role FROM curriculum_versions WHERE record_source IS NOT NULL",
        "SELECT COUNT(*) FROM curriculum_versions",
        "SELECT COUNT(*) FROM program_subject_assignments",
        "SELECT COUNT(*) FROM curriculum_elective_groups",
        "SELECT COUNT(*) FROM curriculum_elective_group_subjects",
        "SELECT COUNT(*) FROM grade_weighting_schemes",
        "SELECT COUNT(*) FROM curriculum_version_subjects",
        "SELECT COUNT(*) FROM curriculum_subject_requirements",
    ] as $sql) $parts[] = sha1(json_encode($db->query($sql)->fetch_all(MYSQLI_NUM)));
    return implode('|', $parts);
};
$roles = ['super_admin', 'admin', 'staff', 'acad_office', 'acad_faculty'];
$summary = [];
try {
    $sampleId = (int)$one("SELECT id FROM curriculum_versions WHERE record_source='" . CHED_SAMPLE_RECORD_SOURCE . "'");
    $curriculumId = (int)$one("SELECT curriculum_id FROM curriculum_versions WHERE id=$sampleId");
    $programId = (int)$one("SELECT academic_program_id FROM curricula WHERE id=$curriculumId");
    $bcpId = (int)$one("SELECT MIN(id) FROM curriculum_versions WHERE record_source IS NULL AND curriculum_id=$curriculumId");
    $placements = $db->query("SELECT id,subject_id FROM curriculum_version_subjects WHERE curriculum_version_id=$sampleId ORDER BY id LIMIT 2")->fetch_all(MYSQLI_ASSOC);
    $placement = (int)$placements[0]['id']; $subjectA = (int)$placements[0]['subject_id']; $subjectB = (int)$placements[1]['subject_id'];
    $outcomeId = (int)$one("SELECT id FROM curriculum_outcome_catalog ORDER BY source_order LIMIT 1");
    $mappingId = (int)$one("SELECT o.id FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id WHERE p.curriculum_version_id=$sampleId ORDER BY o.id LIMIT 1");
    $requirementId = (int)$one("SELECT id FROM curriculum_subject_requirements WHERE curriculum_version_id=$sampleId ORDER BY id LIMIT 1");
    $freeSubject = (int)$one("SELECT id FROM subjects WHERE record_source IS NULL AND id NOT IN (SELECT subject_id FROM curriculum_version_subjects WHERE curriculum_version_id=$sampleId) ORDER BY id LIMIT 1");
    $cloId = (int)$one("SELECT c.id FROM curriculum_version_course_learning_outcomes c JOIN curriculum_version_subjects p ON p.id=c.curriculum_version_subject_id WHERE p.curriculum_version_id=$sampleId ORDER BY c.id LIMIT 1");
    $cloPlacement = (int)$one("SELECT curriculum_version_subject_id FROM curriculum_version_course_learning_outcomes WHERE id=$cloId");
    $flaggedSubject = (int)$one("SELECT id FROM subjects WHERE record_source IS NOT NULL ORDER BY id LIMIT 1");
    $expectedPlacements = (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$sampleId");
    $expectedMappings = (int)$one("SELECT COUNT(*) FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id WHERE p.curriculum_version_id=$sampleId");

    $password = bin2hex(random_bytes(24)); $hash = password_hash($password, PASSWORD_DEFAULT);
    foreach ($roles as $role) {
        $username = 'cmo25r_' . $role; $email = $username . '@example.invalid';
        $stmt = $db->prepare("INSERT INTO users(username,email,first_name,last_name,password_hash,role) VALUES(?,?,'Test','Only',?,'student')");
        $stmt->bind_param('sss', $username, $email, $hash); $stmt->execute(); $uids[$role] = (int)$db->insert_id;
        $db->query("INSERT INTO user_roles(user_id,role_id) SELECT {$uids[$role]},id FROM roles WHERE name='$role'");
    }
    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); $address = stream_socket_get_name($socket, false); fclose($socket);
    $env = getenv(); $env['DB_NAME'] = $name; $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CSMS_FACULTY_READ_SCOPE'] = $scopeSetting;
    $server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessions, '-d', 'error_log=' . $log, '-S', $address, '-t', dirname(__DIR__)],
        [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
    check(is_resource($server), 'Server started'); fclose($pipes[0]);
    for ($i = 0; $i < 60; $i++) { $r = @stream_socket_client('tcp://' . $address, $e1, $e2, .1); if ($r) { fclose($r); break; } usleep(100000); }

    $has = static function (string $role, string $permission) use ($db): bool {
        return (int)$db->query("SELECT COUNT(*) FROM roles r JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id WHERE r.name='$role' AND p.name='$permission'")->fetch_row()[0] > 0;
    };
    $before = $fingerprint();
    foreach ($roles as $role) {
        $c = new FoundationHttpClient('http://' . $address);
        $c->request('auth/signin.php');
        $r = $c->request('shared/auth_actions.php', ['action' => 'login', 'username' => 'cmo25r_' . $role, 'password' => $password], 'POST');
        check($r['status'] === 200, "$role login");
        $restricted = !$has($role, 'curriculum.view_unapproved');

        // Pages open
        foreach (['curriculum_builder.php', 'subject_mapping.php'] as $page) {
            $p = $c->request('modules/curriculum/pages/' . $page);
            check($p['status'] === 200 && !str_contains($p['body'], 'Fatal error'), "$role opens $page (" . $p['status'] . ')');
        }
        $c->request('modules/curriculum/pages/subject_mapping.php'); // CSRF token

        // The reference version is offered and readable, labelled and read-only
        $list = $c->api('version', 'list', ['curriculum_id' => $curriculumId, 'per_page' => 50]);
        check($list['status'] === 200, "$role version list");
        $rows = $list['json']['versions'] ?? [];
        $sample = null; foreach ($rows as $row) if ((int)$row['id'] === $sampleId) $sample = $row;
        // Acad Faculty (restricted) never sees the CHED reference, whatever the read-scope setting: not listed, not readable (403).
        if ($restricted) {
            check($sample === null, "$role ($scopeSetting) does not see the reference in the version list");
            $ws = $c->api('outcome_mapping', 'workspace', ['curriculum_version_id' => $sampleId]);
            check($ws['status'] === 403 && !str_contains($ws['body'], CHED_SAMPLE_LABEL), "$role: reference workspace refused (" . $ws['status'] . ')');
            $summary[$role] = ['restricted' => true, 'reference_visible' => false];
        } else {
        check($sample !== null && $sample['record_source'] === CHED_SAMPLE_RECORD_SOURCE, "$role ($scopeSetting) sees the reference in the version list");
        $ws = $c->api('outcome_mapping', 'workspace', ['curriculum_version_id' => $sampleId]);
        check($ws['status'] === 200 && ($ws['json']['sample']['label'] ?? '') === CHED_SAMPLE_LABEL, "$role reads the reference workspace with the label (" . $ws['status'] . ')');
        check(($ws['json']['context']['editable'] ?? true) === false, "$role: reference is read-only");
        check(count($ws['json']['placements']) === $expectedPlacements && count($ws['json']['mappings']) === $expectedMappings, "$role: reference workspace returns its own placements and mappings only");
        $inferred = count(array_filter($ws['json']['mappings'], fn($m) => (int)$m['level_inferred'] === 1));
        check($inferred === 13, "$role: 13 mappings are flagged as inferred ($inferred)");
        $ids = array_column($ws['json']['placements'], 'placement_id');
        $bcpPlacementIds = array_column($db->query("SELECT p.id FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL")->fetch_all(MYSQLI_NUM), 0);
        check(array_intersect(array_map('strval', $ids), array_map('strval', $bcpPlacementIds)) === [], "$role: no BCP placement appears in the reference workspace");
        $summary[$role] = ['restricted' => $restricted, 'reference_visible' => true];
        }

        // BCP draft visibility is unchanged: restricted readers still cannot read it, unrestricted readers can.
        $bcp = $c->api('outcome_mapping', 'workspace', ['curriculum_version_id' => $bcpId]);
        check($bcp['status'] === ($restricted ? 403 : 200), "$role: BCP draft version stays " . ($restricted ? 'hidden' : 'readable') . ' (' . $bcp['status'] . ')');
        if (!$restricted) {
            check(count($bcp['json']['mappings']) === 0 && count($bcp['json']['placements']) === (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$bcpId"), "$role: BCP version returns its own placements unchanged");
            check(($bcp['json']['sample'] ?? null) === null, "$role: BCP version carries no CHED label");
        }

        // Every write is refused. A role that holds the permission is refused by the version protection (409); one that
        // does not hold it is refused by RBAC (403).
        $writes = [
            ['outcome_mapping', 'add', ['curriculum_version_id' => $sampleId, 'placement_id' => $placement, 'outcome_id' => $outcomeId, 'rationale' => 'attempt'], 'curriculum.outcome_mapping.manage'],
            ['outcome_mapping', 'remove', ['curriculum_version_id' => $sampleId, 'mapping_id' => $mappingId], 'curriculum.outcome_mapping.manage'],
            ['outcome_mapping', 'assess', ['curriculum_version_id' => $sampleId, 'outcome_id' => $outcomeId, 'assessment_state' => 'complete', 'rationale' => 'attempt'], 'curriculum.outcome_mapping.manage'],
            ['assignment', 'update_mapping', ['id' => $placement, 'year_level' => '4th Year', 'semester' => '2nd Semester', 'is_required' => '1'], 'curriculum.update'],
            ['assignment', 'remove', ['id' => $placement], 'curriculum.update'],
            ['requirement', 'create', ['curriculum_version_id' => $sampleId, 'subject_id' => $subjectB, 'required_subject_id' => $subjectA, 'requirement_type' => 'corequisite'], 'prerequisite.manage'],
            ['requirement', 'remove', ['id' => $requirementId], 'prerequisite.manage'],
            ['clo_assessment', 'clo_create', ['placement_id' => $placement, 'clo_code' => 'LOX', 'clo_statement' => 'attempt', 'sequence_order' => 99], 'curriculum.clo.manage'],
            ['version', 'rename', ['id' => $sampleId, 'version_label' => 'renamed'], 'curriculum.update'],
            ['review', 'submit', ['curriculum_version_id' => $sampleId, 'comment' => 'attempt'], 'curriculum.review.submit'],
            // prerequisite and placement writes that name a version (or a row of it)
            ['requirement', 'update_rule', ['curriculum_version_id' => $sampleId, 'subject_id' => $subjectB, 'required_subject_ids' => [$subjectA], 'expected_ids' => []], 'prerequisite.manage'],
            ['assignment', 'assign', ['curriculum_version_id' => $sampleId, 'subject_id' => $freeSubject, 'year_level' => '1st Year', 'semester' => '1st Semester', 'is_required' => '1'], 'curriculum.update'],
            ['assignment', 'map_subject', ['curriculum_version_id' => $sampleId, 'subject_id' => $freeSubject, 'year_level' => '1st Year', 'semester' => '1st Semester', 'is_required' => '1'], 'curriculum.update'],
            ['assignment', 'update', ['id' => $placement, 'year_level' => '4th Year', 'semester' => '2nd Semester', 'is_required' => '1'], 'curriculum.update'],
            ['grade_weighting', 'configuration_save', ['curriculum_version_subject_id' => $placement, 'curriculum_version_id' => $sampleId, 'description' => 'attempt', 'components' => [['component_name' => 'Exam', 'weight_percentage' => 100, 'sequence_order' => 1]]], 'grade_weighting.manage'],
            ['grade_weighting', 'configuration_remove', ['curriculum_version_subject_id' => $placement, 'curriculum_version_id' => $sampleId], 'grade_weighting.manage'],
            ['elective_group', 'create', ['curriculum_version_id' => $sampleId, 'group_name' => 'attempt', 'year_level' => '1st Year', 'semester' => '1st Semester', 'required_selections' => 1, 'subject_ids' => [$subjectA, $subjectB]], 'elective.manage'],
            ['elective_membership', 'add', ['curriculum_version_id' => $sampleId, 'elective_group_id' => 1, 'subject_id' => $subjectA], 'elective.manage'],
            ['program_assignment', 'reconcile', ['program_id' => $programId, 'curriculum_id' => $curriculumId, 'version_id' => $sampleId], 'program_assignment.manage'],
            ['clo_assessment', 'clo_update', ['placement_id' => $cloPlacement, 'clo_id' => $cloId, 'clo_code' => 'LO1', 'clo_statement' => 'attempt', 'sequence_order' => 1], 'curriculum.clo.manage'],
            ['clo_assessment', 'clo_withdraw', ['placement_id' => $cloPlacement, 'clo_id' => $cloId], 'curriculum.clo.manage'],
            ['program_assignment', 'assign', ['view' => 'program', 'context_id' => $programId, 'record_ids' => [$flaggedSubject]], 'program_assignment.manage'],
            ['subject', 'update', ['id' => $flaggedSubject, 'subject_code' => 'CMO25-EDIT', 'subject_title' => 'edited', 'units' => 3, 'status' => 'active'], 'subject.update'],
            ['version', 'clone_reference', ['source_version_id' => $sampleId, 'curriculum_id' => $curriculumId, 'version_label' => 'copy of sample', 'confirm_reference_unchanged' => '1'], 'curriculum.version.clone'],
        ];
        foreach ($writes as [$endpoint, $action, $input, $permission]) {
            $w = $c->api($endpoint, $action, $input, 'POST');
            if (getenv('CMO25_VERBOSE') === '1' && $role === 'super_admin') echo sprintf("  %-20s %-26s -> %d %s
", $endpoint, $action, $w['status'], substr((string)($w['json']['message'] ?? ''), 0, 90));
            $held = $has($role, $permission);
            check($w['status'] >= 400 && $w['status'] < 500, "$role $endpoint/$action refused (" . $w['status'] . ')');
            if (!$held) check($w['status'] === 403, "$role lacks $permission: $endpoint/$action is an RBAC refusal (" . $w['status'] . ')');
            else check(in_array($w['status'], $restricted ? [403, 409, 422] : [409, 422], true), "$role holds $permission: $endpoint/$action is refused by the protection (" . $w['status'] . ' ' . substr($w['body'], 0, 120) . ')');
        }
        check($fingerprint() === $before, "$role: no reference row and no version changed after every write attempt");
        $c->close();
    }
    echo "PASS: $checks per-role HTTP checks (faculty read scope: $scopeSetting; roles: " . implode(', ', $roles) . ")\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'FAIL: ' . $e->getMessage() . "\n"); $failed = true;
} finally {
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    foreach ($uids as $id) { $db->query("DELETE FROM user_roles WHERE user_id=$id"); $db->query("DELETE FROM user_preferences WHERE user_id=$id"); $db->query("DELETE FROM users WHERE id=$id"); }
    @unlink($log);
}
exit(isset($failed) ? 1 : 0);
