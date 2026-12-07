<?php
// CLI-only HTTP regression for the CHED CMO 25 s.2015 BSIT sample reference.
//
//   CHED CMO 25 s.2015 sample - reference, not BCP data
//
// Needs a DISPOSABLE clone named sms_db_cmo25_* with migration 034 applied and the sample imported.
// It adds two temporary users (removed in finally) and starts a loopback PHP server. Never run against sms_db.
//   DB_NAME=sms_db_cmo25_x SMS_TEST_CONFIRM_DATABASE=sms_db_cmo25_x php tests/cmo25-sample-http.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/database_config.php';
require_once __DIR__ . '/../shared/ched_sample.php';
require_once __DIR__ . '/FoundationHttpClient.php';
$config = csms_database_config();
$name = $config['database'];
if (!preg_match('/^sms_db_cmo25_[a-z0-9_]+$/', $name) || getenv('SMS_TEST_CONFIRM_DATABASE') !== $name
    || !in_array($config['host'], ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') {
    fwrite(STDERR, "Refusing: use a disposable sms_db_cmo25_* clone and SMS_TEST_CONFIRM_DATABASE.\n"); exit(2);
}
$db = csms_database_connect($config);
$data = json_decode(file_get_contents(__DIR__ . '/../docs/source-data/ched-cmo25-2015-bsit-sample-map.json'), true, 512, JSON_THROW_ON_ERROR);
$checks = 0; $server = null; $uids = []; $roleIds = [];
function check(bool $ok, string $label): void { global $checks; if (!$ok) throw new RuntimeException($label); $checks++; }
function ok200(array $r, string $label): array { check($r['status'] === 200 && ($r['json']['success'] ?? false) === true, $label . ' -> ' . $r['status'] . ' ' . substr($r['body'], 0, 160)); return $r['json'] ?? []; }
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
$log = tempnam(sys_get_temp_dir(), 'cmo25-http-'); $sessions = $log . '-sessions'; mkdir($sessions);
try {
    $sampleId = (int)$one("SELECT id FROM curriculum_versions WHERE record_source='" . CHED_SAMPLE_RECORD_SOURCE . "'");
    $curriculumId = (int)$one("SELECT curriculum_id FROM curriculum_versions WHERE id=$sampleId");
    $programId = (int)$one("SELECT academic_program_id FROM curricula WHERE id=$curriculumId");
    $bcpVersionId = (int)$one("SELECT MIN(id) FROM curriculum_versions WHERE record_source IS NULL AND curriculum_id=$curriculumId");
    check($sampleId > 0 && $bcpVersionId > 0, 'Fixtures present');
    $subjectsBcp = (int)$one('SELECT COUNT(*) FROM subjects WHERE record_source IS NULL');

    // Temporary users: a super admin and a restricted viewer (curriculum.view only; no view_unapproved).
    $password = bin2hex(random_bytes(24)); $hash = password_hash($password, PASSWORD_DEFAULT);
    foreach (['cmo25admin' => 'super_admin', 'cmo25viewer' => null] as $username => $roleName) {
        $stmt = $db->prepare("INSERT INTO users(username,email,first_name,last_name,password_hash,role) VALUES(?,?,'Test','Only',?,'student')");
        $email = $username . '@example.invalid'; $stmt->bind_param('sss', $username, $email, $hash); $stmt->execute(); $uids[$username] = (int)$db->insert_id;
    }
    $db->query("INSERT INTO user_roles(user_id,role_id) SELECT {$uids['cmo25admin']},id FROM roles WHERE name='super_admin'");
    $db->query("INSERT INTO roles(name,display_name,description) VALUES('cmo25_test_viewer','CMO25 test viewer','Disposable test fixture')"); $viewerRole = (int)$db->insert_id; $roleIds[] = $viewerRole;
    $db->query("INSERT INTO role_permissions(role_id,permission_id) SELECT $viewerRole,id FROM permissions WHERE name IN ('curriculum.view','subject.view','program.view')");
    $db->query("INSERT INTO user_roles(user_id,role_id) VALUES({$uids['cmo25viewer']},$viewerRole)");
    // The mapping-management permission is deliberately granted to no role: give it to the temporary admin so the version protection itself is what refuses.
    $db->query("INSERT INTO roles(name,display_name,description) VALUES('cmo25_test_mapper','CMO25 test mapper','Disposable test fixture')"); $mapperRole = (int)$db->insert_id; $roleIds[] = $mapperRole;
    $db->query("INSERT INTO role_permissions(role_id,permission_id) SELECT $mapperRole,id FROM permissions WHERE name='curriculum.outcome_mapping.manage'");
    $db->query("INSERT INTO user_roles(user_id,role_id) VALUES({$uids['cmo25admin']},$mapperRole)");

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); $address = stream_socket_get_name($socket, false); fclose($socket);
    $env = getenv(); $env['DB_NAME'] = $name; $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0';
    $server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessions, '-d', 'error_log=' . $log, '-S', $address, '-t', dirname(__DIR__)],
        [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
    check(is_resource($server), 'Server started'); fclose($pipes[0]);
    for ($i = 0; $i < 60; $i++) { $r = @stream_socket_client('tcp://' . $address, $e1, $e2, .1); if ($r) { fclose($r); break; } usleep(100000); }
    $admin = new FoundationHttpClient('http://' . $address); $viewer = new FoundationHttpClient('http://' . $address); $guest = new FoundationHttpClient('http://' . $address);
    foreach ([[$admin, 'cmo25admin'], [$viewer, 'cmo25viewer']] as [$c, $u]) {
        $c->request('auth/signin.php');
        $r = $c->request('shared/auth_actions.php', ['action' => 'login', 'username' => $u, 'password' => $password], 'POST');
        check($r['status'] === 200, 'Fixture login ' . $u . ' ' . $r['status']);
        $c->request('modules/curriculum/pages/subject_mapping.php'); // picks up the session CSRF token
    }

    // RBAC unchanged: guests are refused, the restricted viewer cannot read the sample or draft BCP versions.
    check($guest->api('outcome_mapping', 'workspace', ['curriculum_version_id' => $sampleId])['status'] === 401, 'Guest refused');
    // A restricted reader (Acad Faculty: no curriculum.view_unapproved) never sees the CHED reference, whatever the read-scope setting;
    // BCP drafts stay hidden from restricted readers too. Roles that read every version keep reading the labelled reference (below).
    $vr = $viewer->api('outcome_mapping', 'workspace', ['curriculum_version_id' => $sampleId]);
    check($vr['status'] === 403 && !str_contains($vr['body'], CHED_SAMPLE_LABEL), 'Restricted viewer cannot read the reference (' . $vr['status'] . ')');
    check($viewer->api('outcome_mapping', 'workspace', ['curriculum_version_id' => $bcpVersionId])['status'] === 403, 'Restricted viewer cannot read the draft BCP version either');
    check($viewer->api('outcome_mapping', 'add', ['curriculum_version_id' => $sampleId, 'placement_id' => 1, 'outcome_id' => 1, 'rationale' => 'x'], 'POST')['status'] === 403, 'Viewer cannot add mappings');

    // Selector: the sample is listed, flagged, sorted after BCP versions; never the default.
    $list = ok200($admin->api('version', 'list', ['curriculum_id' => $curriculumId, 'per_page' => 50]), 'Version list');
    check(isset($list['versions']), 'Version list shape: ' . substr(json_encode($list), 0, 300));
    $ids = array_column($list['versions'], 'id'); $flags = array_column($list['versions'], 'record_source', 'id');
    check(in_array((string)$sampleId, array_map('strval', $ids), true), 'Sample is selectable in the version list');
    check($flags[$sampleId] === CHED_SAMPLE_RECORD_SOURCE, 'Version list flags the sample');
    check((int)end($ids) === $sampleId, 'Sample is sorted after BCP versions');
    $label = null; foreach ($list['versions'] as $row) if ((int)$row['id'] === $sampleId) $label = $row['version_label'];
    check(str_contains($label, 'Reference'), 'Selector label marks it as a reference');
    $ctx = ok200($admin->request('modules/curriculum/http/working_context_actions.php', ['action' => 'read', 'module' => 'builder', 'program_id' => $programId]), 'Default context (program only)');
    check((int)($ctx['context']['version']['id'] ?? $ctx['context']['version_id'] ?? 0) !== $sampleId, 'Default context is not the sample');
    $ctx = ok200($admin->request('modules/curriculum/http/working_context_actions.php', ['action' => 'read', 'module' => 'builder', 'curriculum_id' => $curriculumId]), 'Default context (curriculum only)');
    check((int)($ctx['context']['version']['id'] ?? $ctx['context']['version_id'] ?? 0) !== $sampleId, 'Default context under a curriculum is not the sample');

    // Subject Mapping workspace for the sample: labelled, read-only, printed level letters, printed code and units
    $ws = ok200($admin->api('outcome_mapping', 'workspace', ['curriculum_version_id' => $sampleId]), 'Sample workspace');
    check(($ws['context']['editable'] ?? true) === false, 'Sample workspace is read-only');
    check(($ws['sample']['label'] ?? '') === CHED_SAMPLE_LABEL, 'Workspace carries the CHED label');
    check(($ws['sample']['level_label'] ?? '') === CHED_SAMPLE_LEVEL_LABEL && ($ws['sample']['level_tooltip'] ?? '') === CHED_SAMPLE_LEVEL_TOOLTIP, 'Workspace carries the level label and tooltip');
    check(str_contains($ws['sample']['alignment_note'] ?? '', 'not measured attainment'), 'Workspace says planned/sample alignment, not measured attainment');
    check(count($ws['mappings']) === 184 && count($ws['placements']) === 30, 'Workspace returns 184 mappings and 30 placements');
    foreach ($ws['mappings'] as $m) check(in_array($m['level'], ['I', 'E', 'D'], true) && $m['mapping_origin'] === 'ched_sample', 'Mapping carries the printed level');
    $printed = array_column($data['courses'], 'code');
    foreach ($ws['placements'] as $p) check(in_array($p['subject_code'], $printed, true), 'Placement shows the printed code ' . $p['subject_code']);
    $sum = 0.0; foreach ($ws['placements'] as $p) $sum += (float)$p['units'];
    $expected = 0.0; foreach ($data['courses'] as $c) $expected += (float)($c['units_list'] ?? $c['units_map']);
    check(abs($sum - $expected) < 0.001, "Workspace units total the printed $expected");
    $pracUnits = null; foreach ($ws['placements'] as $p) if ($p['subject_code'] === 'PRAC101') $pracUnits = (float)$p['units'];
    check($pracUnits === 6.0, 'The practicum shows 6 units as printed (not the map\'s 3)');

    // Read-only enforcement at the server
    $placementId = (int)$ws['placements'][0]['placement_id']; $outcomeId = (int)$ws['outcomes'][0]['id'];
    $r = $admin->api('outcome_mapping', 'add', ['curriculum_version_id' => $sampleId, 'placement_id' => $placementId, 'outcome_id' => $outcomeId, 'rationale' => 'attempt'], 'POST');
    check($r['status'] === 409, 'Even a super admin cannot add a mapping to the sample (' . $r['status'] . ')');
    $mapId = (int)$ws['mappings'][0]['id'];
    check($admin->api('outcome_mapping', 'remove', ['curriculum_version_id' => $sampleId, 'mapping_id' => $mapId], 'POST')['status'] === 409, 'Cannot remove a sample mapping');
    check((int)$one("SELECT COUNT(*) FROM curriculum_version_subject_outcomes WHERE mapping_origin='ched_sample'") === 184, 'Sample mappings unchanged after write attempts');

    // Not exported, not validated, not cloned
    $r = $admin->api('export', 'preview', ['academic_program_id' => $programId, 'curriculum_id' => $curriculumId, 'curriculum_version_id' => $sampleId]);
    check($r['status'] === 409 && str_contains($r['body'], 'sample'), 'Export of the sample is refused with the label (' . $r['status'] . ')');
    $exportVersions = ok200($admin->api('export', 'version_options', ['curriculum_id' => $curriculumId, 'per_page' => 50]), 'Export version options');
    // The picker lists only versions the role may export, so never the reference; every export action for it stays refused too.
    $listed = array_values(array_filter($exportVersions['versions'], fn($v) => (string)$v['id'] === (string)$sampleId || ($v['record_source'] ?? null) !== null));
    check($listed === [], 'Export version picker never lists the sample (it is never exported)');
    // Nor is it ever the Export Tool's automatic selection: not as the saved context, not from a link.
    $admin->api('working_context', 'save', ['module' => 'builder', 'program_id' => $programId, 'curriculum_id' => $curriculumId, 'version_id' => $sampleId], 'POST');
    foreach ([[], ['program_id' => $programId, 'curriculum_id' => $curriculumId, 'version_id' => $sampleId]] as $linked) {
        $read = ok200($admin->api('working_context', 'read', ['module' => 'export'] + $linked), 'Export working context');
        check(($read['context']['version']['id'] ?? null) !== (string)$sampleId, 'Export never opens on the sample (' . ($linked ? 'link' : 'saved context') . ')');
    }
    check(str_contains($r['body'], 'Not available for the CHED reference sample'), 'The export refusal says: Not available for the CHED reference sample');
    $r = $admin->api('compliance', 'validation_run', ['curriculum_version_id' => $sampleId], 'POST');
    check($r['status'] === 409, 'Compliance validation of the sample is refused (' . $r['status'] . ')');
    check((int)$one("SELECT COUNT(*) FROM compliance_validation_runs WHERE curriculum_version_id=$sampleId") === 0, 'No compliance run exists for the sample');

    // Hidden subjects (requirement F): flagged subjects never appear in BCP subject lists, search, assignment or archive
    $all = ok200($admin->api('subject', 'list', ['per_page' => 100, 'search' => 'CMO25']), 'Subject Master search for the prefix');
    check(count($all['subjects'] ?? $all['records'] ?? []) === 0, 'Subject Master search does not find reference-only subjects');
    foreach (['Capstone', 'Practicum', 'Networking', 'Systems'] as $term) {
        $res = ok200($admin->api('subject', 'list', ['per_page' => 100, 'search' => $term]), "Subject Master search '$term'");
        foreach ($res['subjects'] ?? $res['records'] ?? [] as $s) check(!str_starts_with($s['subject_code'], 'CMO25-'), "Search '$term' hides flagged subjects");
    }
    $full = ok200($admin->api('subject', 'list', ['per_page' => 100]), 'Subject Master list');
    $pag = $full['pagination'] ?? []; check((int)($pag['total'] ?? -1) === $subjectsBcp - 0 || (int)($pag['total'] ?? -1) <= $subjectsBcp, 'Subject Master total excludes flagged subjects');
    $r = $admin->request('dashboard/archive_actions.php', ['action' => 'list', 'per_page' => 100]);
    check(!str_contains($r['body'], 'CMO25-'), 'Archive Center does not list flagged subjects');
    $flaggedId = (int)$one("SELECT id FROM subjects WHERE record_source IS NOT NULL ORDER BY id LIMIT 1");
    $r = $admin->request('dashboard/archive_actions.php', ['action' => 'restore', 'module' => 'subject', 'id' => $flaggedId], 'POST');
    check(in_array($r['status'], [400, 409, 422], true) && str_contains($r['body'], 'cannot be restored'), 'Archive Center refuses to restore a flagged subject with the CHED message (' . $r['status'] . ' ' . substr($r['body'], 0, 200) . ')');
    check((int)$one("SELECT COUNT(*) FROM subjects WHERE id=$flaggedId AND status='inactive' AND archived_at IS NOT NULL") === 1, 'Flagged subject stays inactive and archived');
    $r = $admin->api('subject', 'update', ['id' => $flaggedId, 'subject_title' => 'edited', 'status' => 'active'], 'POST');
    check($r['status'] >= 400, 'A flagged subject cannot be edited as BCP data');
    $r = $admin->api('subject', 'get', ['id' => $flaggedId]);
    $pa = $admin->api('program_assignment', 'list', ['academic_program_id' => $programId, 'per_page' => 100]);
    check(!str_contains($pa['body'], 'CMO25-') && !str_contains($pa['body'], CHED_SAMPLE_RECORD_SOURCE), 'Program assignment lists exclude the sample');
    $eq = $admin->api('equivalency', 'subject_search', ['search' => 'Capstone']);
    check(!str_contains($eq['body'], 'CMO25-'), 'Equivalency subject search excludes flagged subjects');

    // Dashboard KPIs do not count the sample as a BCP curriculum
    $dash = $admin->request('dashboard/dashboard_data.php');
    check($dash['status'] === 200, 'Dashboard data loads');
    $body = $dash['body'];
    $versionsBcp = (int)$one('SELECT COUNT(*) FROM curriculum_versions WHERE record_source IS NULL');
    $versionsAll = (int)$one('SELECT COUNT(*) FROM curriculum_versions');
    check($versionsAll === $versionsBcp + 1, 'Fixture: exactly one extra (sample) version exists');
    check(!str_contains($body, 'CHED CMO 25 s.2015 Sample') && !str_contains($body, 'CMO25-'), 'Dashboard payload never lists the sample');
    $p = $admin->request('dashboard/analytics.php', ['view' => 'overview']);
    check(!str_contains($p['body'], 'CHED CMO 25 s.2015 Sample'), 'Dashboard analytics never lists the sample');

    // Pages render with the label wiring (no redesign): selector text and matrix label are served from the scripts/PHP
    $page = $admin->request('modules/curriculum/pages/subject_mapping.php'); check($page['status'] === 200, 'Subject Mapping page renders');
    $js = $admin->request('modules/curriculum/assets/subject-mapping-matrix.js'); check(str_contains($js['body'], 'CHED sample level'), 'Matrix script shows the CHED sample level');
    $js2 = $admin->request('modules/curriculum/assets/curriculum-builder.js'); check(str_contains($js2['body'], 'sample - reference, not BCP data'), 'Builder selector carries the label');
    echo "PASS: $checks HTTP checks\n";
} catch (Throwable $e) {
    fwrite(STDERR, 'FAIL: ' . $e->getMessage() . "\n"); $failed = true;
} finally {
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    foreach ($uids as $id) { $db->query("DELETE FROM user_roles WHERE user_id=$id"); $db->query("DELETE FROM user_preferences WHERE user_id=$id"); $db->query("DELETE FROM users WHERE id=$id"); }
    foreach ($roleIds as $id) { $db->query("DELETE FROM role_permissions WHERE role_id=$id"); $db->query("DELETE FROM roles WHERE id=$id"); }
    @unlink($log);
}
exit(isset($failed) ? 1 : 0);
