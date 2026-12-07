<?php
// CLI-only HTTP regression: the CHED CMO 25 s.2015 reference version is selectable, labelled and read-only in EVERY module that has a version picker:
// Electives Manager, Academic Strand/Course Assignment, Subject Offering History, Grade Weighting Setup, Compliance Validator, Export Tool
// (the Subject Equivalency Tool compares subject pairs and has no version picker; a static check below says so).
//
//   CHED CMO 25 s.2015 sample - reference, not BCP data
//
// For each role, per module: (a) the picker lists the reference, (b) the module returns the reference's content or its honest empty state,
// (c) every write is refused (and a row-level fingerprint is unchanged), (d) BCP version 42 and its counts are unchanged.
// A role without the module's view permission is refused with 403 (no new permission is introduced).
// Disposable clone only (sms_db_cmo25_*). Run once per faculty read scope:
//   CSMS_FACULTY_READ_SCOPE=active_or_approved  (default)   or   CSMS_FACULTY_READ_SCOPE=approved
//   DB_NAME=sms_db_cmo25_x SMS_TEST_CONFIRM_DATABASE=sms_db_cmo25_x php tests/cmo25-modules-http.php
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
$checks = 0; $server = null; $uids = [];
$log = tempnam(sys_get_temp_dir(), 'cmo25-mod-'); $sessions = $log . '-sessions'; mkdir($sessions);
function check(bool $ok, string $label): void { global $checks; if (!$ok) throw new RuntimeException($label); $checks++; }
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
$fingerprint = static function () use ($db): string {
    $parts = [];
    foreach ([
        "SELECT * FROM curriculum_versions ORDER BY id",
        "SELECT * FROM curriculum_version_subjects ORDER BY id",
        "SELECT id,subject_code,subject_title,units,status,archived_at,record_source FROM subjects ORDER BY id",
        "SELECT * FROM curriculum_subject_requirements ORDER BY id",
        "SELECT * FROM curriculum_version_course_learning_outcomes ORDER BY id",
        "SELECT * FROM curriculum_version_subject_outcomes ORDER BY id",
        "SELECT * FROM curriculum_version_subject_snapshots ORDER BY curriculum_version_subject_id",
        "SELECT * FROM curriculum_elective_groups ORDER BY id",
        "SELECT * FROM curriculum_elective_group_subjects ORDER BY id",
        "SELECT * FROM grade_weighting_schemes ORDER BY id",
        "SELECT * FROM grade_weighting_components ORDER BY id",
        "SELECT * FROM program_subject_assignments ORDER BY id",
        "SELECT COUNT(*) FROM compliance_validation_runs",
        "SELECT COUNT(*) FROM compliance_validation_results",
        "SELECT COUNT(*) FROM compliance_library_results",
    ] as $sql) $parts[] = sha1(json_encode($db->query($sql)->fetch_all(MYSQLI_NUM)));
    return implode('|', $parts);
};
$roles = ['super_admin', 'admin', 'staff', 'acad_office', 'acad_faculty'];
try {
    $v48 = (int)$one("SELECT id FROM curriculum_versions WHERE record_source='" . CHED_SAMPLE_RECORD_SOURCE . "'");
    $cur = (int)$one("SELECT curriculum_id FROM curriculum_versions WHERE id=$v48");
    $prog = (int)$one("SELECT academic_program_id FROM curricula WHERE id=$cur");
    $bcp = (int)$one("SELECT MIN(id) FROM curriculum_versions WHERE record_source IS NULL AND curriculum_id=$cur");
    check($v48 > 0 && $bcp > 0, 'Fixture has the reference and a BCP version');
    $refPlacements = (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$v48");
    $printedElectives = (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$v48 AND is_required=0");
    $bcpPlacements = (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$bcp");
    $bcpUnits = $one("SELECT COALESCE(SUM(s.units),0) FROM curriculum_version_subjects p JOIN subjects s ON s.id=p.subject_id WHERE p.curriculum_version_id=$bcp");
    $bcpRequirements = (int)$one("SELECT COUNT(*) FROM curriculum_subject_requirements WHERE curriculum_version_id=$bcp");
    $bcpSubjects = (int)$one("SELECT COUNT(*) FROM subjects WHERE record_source IS NULL AND archived_at IS NULL");
    $placement = (int)$one("SELECT id FROM curriculum_version_subjects WHERE curriculum_version_id=$v48 ORDER BY id LIMIT 1");
    $pair = $db->query("SELECT a.subject_id a_id, b.subject_id b_id, a.year_level, a.semester FROM curriculum_version_subjects a
        JOIN curriculum_version_subjects b ON b.curriculum_version_id=a.curriculum_version_id AND b.year_level=a.year_level AND b.semester=a.semester AND b.id>a.id
        WHERE a.curriculum_version_id=$v48 ORDER BY a.id, b.id LIMIT 1")->fetch_assoc();
    $flaggedSubject = (int)$one("SELECT id FROM subjects WHERE record_source IS NOT NULL ORDER BY id LIMIT 1");
    check($refPlacements === 30 || $refPlacements > 0, 'The reference has placements');

    $password = bin2hex(random_bytes(24)); $hash = password_hash($password, PASSWORD_DEFAULT);
    foreach ($roles as $role) {
        $username = 'cmo25mod_' . $role; $email = $username . '@example.invalid';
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
    $lists = static fn(array $res, string $key): bool => in_array($GLOBALS['v48'], array_map('intval', array_column($res['json'][$key] ?? [], 'id')), true);
    $labelled = static function (array $res, string $key) use ($v48): bool {
        foreach ($res['json'][$key] ?? [] as $row) if ((int)$row['id'] === $v48) return ($row['record_source'] ?? null) === CHED_SAMPLE_RECORD_SOURCE;
        return false;
    };
    $before = $fingerprint();

    // Subject Equivalency Tool: it compares subject pairs and has no version picker, so there is nothing to make selectable.
    $eqPage = file_get_contents(__DIR__ . '/../modules/curriculum/pages/subject_equivalency.php') . file_get_contents(__DIR__ . '/../modules/curriculum/assets/subject-equivalency.js');
    check(!str_contains($eqPage, 'versionSearch') && !str_contains($eqPage, "'version_options'") && !str_contains($eqPage, 'createCascadingAutocomplete'), 'Subject Equivalency Tool has no version picker');

    // modules: [label, endpoint, view permission, shared-lookup action, extra picker [endpoint action, key] or null]
    $modules = [
        ['Electives Manager', 'elective_group', 'elective.view', null],
        ['Academic Strand/Course Assignment', 'program_assignment', 'program_assignment.view', null],
        ['Subject Offering History', 'subject_history', 'subject_history.view', ['version_options', 'versions']],
        ['Grade Weighting Setup', 'grade_weighting', 'grade_weighting.view', null],
        ['Compliance Validator', 'compliance', 'compliance.view', ['version_options', 'versions']],
        // The Export Tool's own version list is its picker; it lists only versions the role may export, never the reference.
        ['Export Tool', 'export', 'curriculum_export.view', null, false],
    ];
    foreach ($roles as $role) {
        $c = new FoundationHttpClient('http://' . $address);
        $c->request('auth/signin.php');
        $r = $c->request('shared/auth_actions.php', ['action' => 'login', 'username' => 'cmo25mod_' . $role, 'password' => $password], 'POST');
        check($r['status'] === 200, "$role login");
        $c->request('modules/curriculum/pages/subject_mapping.php'); // CSRF token
        $tag = "$role ($scopeSetting)";
        $ctx = ['program_id' => $prog, 'curriculum_id' => $cur];
        // Acad Faculty (no curriculum.view_unapproved) never sees the CHED reference, whatever the read-scope setting.
        $faculty = !$has($role, 'curriculum.view_unapproved');

        // (d) first read of version 42 through the modules the role may open, kept to compare after version 48 was used
        $bcpReads = static function () use ($c, $has, $role, $prog, $cur, $bcp): array {
            $out = [];
            if ($has($role, 'subject_history.view')) { $x = $c->api('subject_history', 'version_subjects', ['version_id' => $bcp, 'per_page' => 50]); $out['history'] = [$x['status'], $x['json']['pagination']['total_records'] ?? null, md5(json_encode($x['json']['subjects'] ?? []))]; }
            if ($has($role, 'program_assignment.view')) { $x = $c->api('program_assignment', 'context', ['type' => 'program', 'id' => $prog, 'version_id' => $bcp]); $out['assignment'] = [$x['status'], $x['json']['record']['placed_count'] ?? null, $x['json']['record']['assigned_count'] ?? null, $x['json']['record']['placed_not_assigned'] ?? null]; }
            if ($has($role, 'elective.view')) { $x = $c->api('elective_group', 'workspace', ['program_id' => $prog, 'curriculum_id' => $cur, 'curriculum_version_id' => $bcp]); $out['electives'] = [$x['status'], count($x['json']['groups'] ?? []), count($x['json']['placements'] ?? []), $x['json']['reference'] ?? 'none']; }
            if ($has($role, 'grade_weighting.view')) { $x = $c->api('grade_weighting', 'overview', ['program_id' => $prog, 'curriculum_id' => $cur, 'curriculum_version_id' => $bcp, 'per_page' => 50]); $out['grade'] = [$x['status'], md5(json_encode($x['json']['placements'] ?? []))]; }
            return $out;
        };
        $bcpBefore = $bcpReads();

        foreach ($modules as $module) {
            [$label, $endpoint, $permission, $extra] = $module; $shared = $module[4] ?? true;
            $held = $has($role, $permission);
            // (a) the shared Program / Curriculum / Version lookup
            $res = $shared ? $c->api($endpoint, 'context_options', $ctx + ['level' => 'version', 'search' => '']) : $c->api($endpoint, 'version_options', ['curriculum_id' => $cur]);
            if ($shared === false) $res = $res + [];
            if (!$held) { check($res['status'] === 403, "$tag $label: no $permission, picker refused (" . $res['status'] . ')'); continue; }
            $key = $shared ? 'options' : 'versions';
            if ($faculty) {
                check($res['status'] === 200 && !$lists($res, $key), "$tag $label: picker never lists the reference for Acad Faculty (" . $res['status'] . ')');
            } elseif ($endpoint === 'export') {
                check($res['status'] === 200 && !$lists($res, $key), "$tag $label: picker never lists the reference, which is never exported (" . $res['status'] . ')');
            } else {
                check($res['status'] === 200 && $lists($res, $key), "$tag $label: picker lists the reference (" . $res['status'] . ')');
                check($labelled($res, $key), "$tag $label: the picker item carries record_source (the shared bar shows 'Reference - CHED sample')");
            }
            $ids = array_map('intval', array_column($res['json'][$key], 'id'));
            // BCP version 42 is listed as before: always, except in the Export Tool where it needs the draft export key (a role without one has never been offered it).
            $restricted = !$has($role, 'curriculum.view_unapproved');
            $bcpRow = $db->query("SELECT status, review_status FROM curriculum_versions WHERE id=$bcp")->fetch_assoc();
            $bcpVisible = !$restricted || $bcpRow['review_status'] === 'approved' || ($scopeSetting === 'active_or_approved' && $bcpRow['status'] === 'active');
            $bcpListed = $bcpVisible && ($shared || $has($role, 'curriculum_export.draft'));
            check(in_array($bcp, $ids, true) === $bcpListed && (!$bcpListed || $endpoint === 'export' || array_search($bcp, $ids, true) < array_search($v48, $ids, true)), "$tag $label: BCP version 42 listing is unchanged (" . ($bcpListed ? 'listed, before the reference' : 'not offered to this role, as before') . ')');
            if ($extra && $faculty) {
                $own = $c->api($endpoint, $extra[0], ['curriculum_id' => $cur]);
                check($own['status'] === 200 && !$lists($own, $extra[1]), "$tag $label: the module's own version list never offers the reference to Acad Faculty");
            } elseif ($extra) {
                $own = $c->api($endpoint, $extra[0], ['curriculum_id' => $cur]);
                check($own['status'] === 200 && $lists($own, $extra[1]) && $labelled($own, $extra[1]), "$tag $label: the module's own version list offers the labelled reference");
            }
        }

        // (b) content per module. Acad Faculty: every read of the reference is refused (403), never its data.
        if ($faculty) {
            $refused = [];
            if ($has($role, 'elective.view')) $refused['Electives'] = $c->api('elective_group', 'workspace', $ctx + ['curriculum_version_id' => $v48]);
            if ($has($role, 'program_assignment.view')) $refused['Assignment'] = $c->api('program_assignment', 'context', ['type' => 'program', 'id' => $prog, 'version_id' => $v48]);
            if ($has($role, 'subject_history.view')) { $refused['History context'] = $c->api('subject_history', 'context', $ctx + ['version_id' => $v48]); $refused['History subjects'] = $c->api('subject_history', 'version_subjects', ['version_id' => $v48, 'per_page' => 50]); }
            if ($has($role, 'grade_weighting.view')) $refused['Grade Weighting'] = $c->api('grade_weighting', 'context', $ctx + ['curriculum_version_id' => $v48]);
            if ($has($role, 'compliance.view')) $refused['Compliance'] = $c->api('compliance', 'history_list', ['curriculum_version_id' => $v48]);
            foreach ($refused as $what => $x) check($x['status'] === 403 && !str_contains($x['body'], CHED_SAMPLE_LABEL), "$tag $what: the reference is refused (" . $x['status'] . ')');
        }
        if (!$faculty && $has($role, 'elective.view')) {
            $x = $c->api('elective_group', 'workspace', $ctx + ['curriculum_version_id' => $v48]);
            check($x['status'] === 200 && $x['json']['groups'] === [] && ($x['json']['reference']['label'] ?? '') === CHED_SAMPLE_LABEL && $x['json']['reference']['defines_groups'] === false, "$tag Electives: no groups, labelled reference");
            check(count($x['json']['reference']['printed_electives']) === $printedElectives && $printedElectives > 0, "$tag Electives: the $printedElectives courses printed as electives are listed as printed");
            check(!array_filter($x['json']['reference']['printed_electives'], fn($e) => str_starts_with((string)$e['subject_code'], 'CMO25-')), "$tag Electives: the printed CHED code is shown, not the internal CMO25- code");
        }
        if (!$faculty && $has($role, 'program_assignment.view')) {
            $x = $c->api('program_assignment', 'context', ['type' => 'program', 'id' => $prog, 'version_id' => $v48]);
            check($x['status'] === 200 && $x['json']['record']['version_reference'] === true && (int)$x['json']['record']['placed_count'] === $refPlacements, "$tag Assignment: the reference's $refPlacements placed courses are counted and flagged");
            $l = $c->api('program_assignment', 'list', ['type' => 'program', 'id' => $prog, 'version_id' => $v48, 'per_page' => 50]);
            check($l['status'] === 200 && count(array_filter($l['json']['assignments'], fn($a) => $a['placed'])) === $refPlacements, "$tag Assignment: the list shows the reference's placed courses");
            $plain = $c->api('program_assignment', 'context', ['type' => 'program', 'id' => $prog, 'version_id' => $bcp]);
            check($plain['json']['record']['version_reference'] === false, "$tag Assignment: a BCP version is not flagged as reference");
        }
        if (!$faculty && $has($role, 'subject_history.view')) {
            $x = $c->api('subject_history', 'context', $ctx + ['version_id' => $v48]);
            check($x['status'] === 200 && ($x['json']['record']['record_source'] ?? null) === CHED_SAMPLE_RECORD_SOURCE, "$tag History: the reference context opens and is labelled");
            $y = $c->api('subject_history', 'version_subjects', ['version_id' => $v48, 'per_page' => 50]);
            check($y['status'] === 200 && (int)$y['json']['pagination']['total_records'] === $refPlacements && $y['json']['version']['reference'] === true, "$tag History: the reference's $refPlacements placements are listed, flagged as reference (status " . $y['status'] . ' total ' . ($y['json']['pagination']['total_records'] ?? 'n/a') . ' ref ' . json_encode($y['json']['version']['reference'] ?? null) . ' ' . substr($y['body'], 0, 100) . ')');
            $t = $c->api('subject_history', 'timeline', ['placement_id' => $placement]);
            check($t['status'] === 200 && count($t['json']['timeline']) === 1 && $t['json']['timeline'][0]['is_reference'] === true && $t['json']['reported']['total'] === 0, "$tag History: a reference placement's timeline is the reference alone, with no BCP reported offerings");
        }
        if (!$faculty && $has($role, 'grade_weighting.view')) {
            $x = $c->api('grade_weighting', 'context', $ctx + ['curriculum_version_id' => $v48]);
            check($x['status'] === 200 && $x['json']['record']['version_role'] === 'reference' && $x['json']['record']['editable'] === false && $x['json']['record']['reason_code'] === ($has($role, 'grade_weighting.manage') ? 'reference' : 'role'), "$tag Grade Weighting: reference context, not editable (reason: reference for a manager, role otherwise)");
            $y = $c->api('grade_weighting', 'overview', $ctx + ['curriculum_version_id' => $v48, 'per_page' => 50]);
            check($y['status'] === 200 && !array_filter($y['json']['placements'], fn($p) => $p['status'] !== 'not_configured' || (float)$p['total_weight'] !== 0.0 || (int)$p['component_count'] !== 0), "$tag Grade Weighting: no weights exist for any reference course");
        }
        if (!$faculty && $has($role, 'compliance.view')) {
            $x = $c->api('compliance', 'history_list', ['curriculum_version_id' => $v48]);
            check($x['status'] === 200 && ($x['json']['runs'] ?? []) === [], "$tag Compliance: no stored run for the reference");
        }

        // (c) writes are refused with exact statuses; the fingerprint proves no row changed
        $writes = [
            ['elective_group', 'create', ['program_id' => $prog, 'curriculum_id' => $cur, 'curriculum_version_id' => $v48, 'group_name' => 'attempt', 'year_level' => $pair['year_level'], 'semester' => $pair['semester'], 'required_selections' => 1, 'subject_ids' => [(int)$pair['a_id'], (int)$pair['b_id']]], 'elective.manage', 409],
            ['program_assignment', 'reconcile', ['program_id' => $prog, 'curriculum_id' => $cur, 'version_id' => $v48], 'program_assignment.manage', 409],
            ['program_assignment', 'assign', ['view' => 'program', 'context_id' => $prog, 'record_ids' => json_encode([$flaggedSubject])], 'program_assignment.manage', 422],
            ['grade_weighting', 'configuration_save', ['curriculum_version_subject_id' => $placement, 'curriculum_version_id' => $v48, 'description' => 'attempt', 'components' => [['component_name' => 'Exam', 'weight_percentage' => 100, 'sequence_order' => 1]]], 'grade_weighting.manage', 409],
            ['grade_weighting', 'configuration_remove', ['curriculum_version_subject_id' => $placement, 'curriculum_version_id' => $v48], 'grade_weighting.manage', 409],
            ['compliance', 'validation_run', ['curriculum_version_id' => $v48], 'compliance.run', 409],
        ];
        foreach ($writes as [$endpoint, $action, $input, $permission, $want]) {
            $w = $c->api($endpoint, $action, $input, 'POST');
            $expect = $has($role, $permission) && !$faculty ? $want : 403;
            check($w['status'] === $expect, "$tag $endpoint/$action expected $expect, got " . $w['status'] . ' ' . substr($w['body'], 0, 120));
            if ($endpoint === 'compliance' && $expect === 409) check(str_contains($w['body'], 'Not available for the CHED reference sample'), "$tag Compliance run: the refusal says 'Not available for the CHED reference sample'");
        }
        // Export: the reference is selectable but nothing can be exported or previewed.
        if ($has($role, 'curriculum_export.view')) {
            $e = ['academic_program_id' => $prog, 'curriculum_id' => $cur, 'curriculum_version_id' => $v48, 'export_scope' => 'all'];
            foreach (['scope_options' => 'GET', 'preview' => 'GET', 'download_csv' => 'POST', 'download_pdf' => 'POST'] as $action => $method) {
                $w = $c->api('export', $action, $e, $method);
                // A role with the draft export key reaches the reference rule (409 + message); a role without any export key is refused earlier (403), as for every unapproved version.
                $hasKey = $has($role, 'curriculum_export.draft');
                check($hasKey ? ($w['status'] === 409 && str_contains($w['body'], 'Not available for the CHED reference sample')) : $w['status'] === 403, "$tag Export/$action refused (" . $w['status'] . ')');
                check(!str_contains($w['body'], 'PK') || $w['json'] !== null, "$tag Export/$action returned no file");
            }
        }
        check($fingerprint() === $before, "$tag: no reference, BCP, weighting, elective, assignment, compliance or export-related row changed");

        // (d) version 42 and the BCP counts are exactly as before
        check($bcpReads() === $bcpBefore, "$tag: version 42 reads through the modules are unchanged after the reference was used");
        check((int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$bcp") === $bcpPlacements
            && $one("SELECT COALESCE(SUM(s.units),0) FROM curriculum_version_subjects p JOIN subjects s ON s.id=p.subject_id WHERE p.curriculum_version_id=$bcp") === $bcpUnits
            && (int)$one("SELECT COUNT(*) FROM curriculum_subject_requirements WHERE curriculum_version_id=$bcp") === $bcpRequirements
            && (int)$one("SELECT COUNT(*) FROM subjects WHERE record_source IS NULL AND archived_at IS NULL") === $bcpSubjects, "$tag: version 42 placements, units, requirement rows and the BCP subject count are unchanged");
        $c->close();
    }
    echo "PASS: $checks module checks (faculty read scope: $scopeSetting; roles: " . implode(', ', $roles) . ")\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'FAIL: ' . $e->getMessage() . "\n"); $failed = true;
} finally {
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    foreach ($uids as $id) { $db->query("DELETE FROM user_roles WHERE user_id=$id"); $db->query("DELETE FROM user_preferences WHERE user_id=$id"); $db->query("DELETE FROM users WHERE id=$id"); }
    foreach (glob($sessions . '/sess_*') ?: [] as $f) @unlink($f); @rmdir($sessions); @unlink($log);
}
exit(isset($failed) ? 1 : 0);
