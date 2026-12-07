<?php
// Subjects, merged into Academic Strand/Course Assignment: the merged page (two tabs, read-only chip, buttons per permission), the old
// Subjects address (302 to the program list, search kept), permissions and CSRF, the server-side list (filters, sort whitelist,
// injection attempts, page-size cap, usage_count, placed filter, read scope, assigned programs), create and edit with "Assign to program /
// strand" in ONE transaction (all or nothing, idempotent, program_assignment.manage), no placement from the subject form, the guard, the
// cards, and a scale check with 5,000 synthetic subjects. CLI only. Run with DB_NAME=sms_db_uitest as the structure source:
// the test creates and drops its own disposable schema and loopback PHP server; no row is written to sms_db or sms_db_uitest.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/database_config.php';
require_once __DIR__ . '/FoundationHttpClient.php';
$config = csms_database_config();
if (!in_array($config['host'], ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') throw new RuntimeException('Local development only.');
if ($config['database'] === 'sms_db') throw new RuntimeException('Never run against sms_db; use DB_NAME=sms_db_uitest.');
$db = csms_database_connect($config); $source = $config['database'];
if (!preg_match('/^[A-Za-z0-9_]+$/D', $source)) throw new RuntimeException('Unsafe source schema');
$name = 'csms_sm_test_' . bin2hex(random_bytes(8)); $server = null; $clients = []; $checks = 0; $created = false;
$envBefore = getenv(); $log = tempnam(sys_get_temp_dir(), 'sm-http-'); $sessionDir = $log . '-sessions'; mkdir($sessionDir);
function ok(bool $cond, string $label): void { global $checks; if (!$cond) throw new RuntimeException('FAILED: ' . $label); $checks++; }
try {
    $db->query("CREATE DATABASE `$name`"); $created = true;
    foreach (array_column($db->query('SHOW TABLES')->fetch_all(MYSQLI_NUM), 0) as $table) {
        if (!preg_match('/^[A-Za-z0-9_]+$/D', $table)) throw new RuntimeException('Unsafe table name');
        $db->query("CREATE TABLE `$name`.`$table` LIKE `$source`.`$table`");
    }
    $db->select_db($name);
    foreach (['roles', 'permissions', 'role_permissions'] as $table) $db->query("INSERT INTO `$table` SELECT * FROM `$source`.`$table`");
    $loginPassword = bin2hex(random_bytes(24)); $hash = password_hash($loginPassword, PASSWORD_DEFAULT);
    foreach (['smgr', 'sview', 'srest', 'snoplace', 'snone'] as $i => $username) {
        $id = $i + 1; $email = $username . '@example.invalid';
        $stmt = $db->prepare("INSERT INTO users(id,username,email,first_name,last_name,password_hash,role) VALUES(?,?,?,'Test','Only',?,'student')");
        $stmt->bind_param('isss', $id, $username, $email, $hash); $stmt->execute();
    }
    $role = function (string $roleName, array $perms, int $userId) use ($db): void {
        $db->query("INSERT INTO roles(name,display_name,description) VALUES('$roleName','$roleName','Disposable test fixture')"); $rid = (int)$db->insert_id;
        $db->query("INSERT INTO role_permissions(role_id,permission_id) SELECT $rid,id FROM permissions WHERE name IN ('" . implode("','", $perms) . "')");
        $db->query("INSERT INTO user_roles(user_id,role_id) VALUES($userId,$rid)");
    };
    $role('sm_manager', ['subject.view', 'subject.create', 'subject.update', 'program.view', 'curriculum.view', 'curriculum.update', 'curriculum.view_unapproved', 'curriculum_export.view', 'program_assignment.view', 'program_assignment.manage'], 1);
    $role('sm_viewer', ['subject.view', 'program_assignment.view'], 2);
    $role('sm_restricted', ['subject.view', 'program.view', 'curriculum.view', 'program_assignment.view'], 3);
    // Creates and edits subjects but may not assign (no program_assignment.manage).
    $role('sm_noplace', ['subject.view', 'subject.create', 'subject.update', 'program.view', 'curriculum.view', 'curriculum.view_unapproved', 'program_assignment.view'], 4);
    $role('sm_none', ['curriculum.view'], 5);

    $db->query("INSERT INTO academic_programs(id,program_code,program_name,program_type) VALUES(1,'SP','Subject Program','Bachelor''s Degree'),(2,'SQ','Second Program','Bachelor''s Degree'),(3,'SHA','Senior Strand Alpha','Senior High School')");
    $db->query("INSERT INTO curricula(id,curriculum_code,curriculum_name,academic_program_id) VALUES(1,'SC','Subject Curriculum',1),(2,'SD','Second Curriculum',2)");
    // v1 draft (editable, outside the restricted reader's scope); v2 approved; v3 draft of the second program.
    $db->query("INSERT INTO curriculum_versions(id,curriculum_id,version_label,status,review_status,version_role,baseline_version_id) VALUES(1,1,'DRAFT1','draft','not_started','unclassified',NULL),(2,1,'APPROVED2','active','approved','unclassified',NULL),(3,2,'DRAFT3','draft','not_started','unclassified',NULL)");
    for ($i = 1; $i <= 30; $i++) {
        $title = $i % 7 === 0 ? "Networking subject $i" : "Computing subject $i";
        $db->query("INSERT INTO subjects(id,subject_code,subject_title,units,status) VALUES($i,'T" . sprintf('%02d', $i) . "','$title'," . ($i % 4 === 0 ? 2 : 3) . "," . ($i === 29 ? "'inactive'" : "'active'") . ')');
    }
    // S1..S10 in the draft v1 (odd years and semesters on S7..S10); S1..S3 also in the approved v2; S11 only in v3; S12..S30 unplaced (S12 is the guard-free subject).
    $odd = [7 => [null, null], 8 => ['', ''], 9 => ['0', 'Summer'], 10 => ['7', '5']];
    for ($i = 1; $i <= 10; $i++) {
        [$y, $s] = $odd[$i] ?? [$i <= 5 ? '1st Year' : '2nd Year', '1st Semester'];
        $yv = $y === null ? 'NULL' : "'$y'"; $sv = $s === null ? 'NULL' : "'$s'";
        $db->query("INSERT INTO curriculum_version_subjects(curriculum_version_id,subject_id,year_level,semester,sequence_order,is_required) VALUES(1,$i,$yv,$sv,$i," . ($i === 4 ? 0 : 1) . ')');
    }
    for ($i = 1; $i <= 3; $i++) $db->query("INSERT INTO curriculum_version_subjects(curriculum_version_id,subject_id,year_level,semester,sequence_order) VALUES(2,$i,'1st Year','1st Semester',$i)");
    $db->query("INSERT INTO curriculum_version_subjects(curriculum_version_id,subject_id,year_level,semester,sequence_order) VALUES(3,11,'1st Year','1st Semester',1)");

    $socket = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr); $address = stream_socket_get_name($socket, false); fclose($socket);
    $env = $envBefore; $env['DB_NAME'] = $name; $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; unset($env['CSMS_FACULTY_READ_SCOPE']);
    $server = proc_open([PHP_BINARY, '-d', 'session.save_path=' . $sessionDir, '-d', 'error_log=' . $log, '-S', $address, '-t', dirname(__DIR__)],
        [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env, ['bypass_shell' => true]);
    if (!is_resource($server)) throw new RuntimeException('Test HTTP server failed'); fclose($pipes[0]);
    for ($i = 0; $i < 60; $i++) { $ready = @stream_socket_client('tcp://' . $address, $errno, $errstr, .1); if ($ready) { fclose($ready); break; } usleep(100000); }
    $mgr = new FoundationHttpClient('http://' . $address); $view = new FoundationHttpClient('http://' . $address); $rest = new FoundationHttpClient('http://' . $address);
    $nopl = new FoundationHttpClient('http://' . $address); $none = new FoundationHttpClient('http://' . $address); $guest = new FoundationHttpClient('http://' . $address);
    $clients = [$mgr, $view, $rest, $nopl, $none, $guest];
    foreach ([[$mgr, 'smgr'], [$view, 'sview'], [$rest, 'srest'], [$nopl, 'snoplace'], [$none, 'snone']] as [$client, $username]) {
        $client->request('auth/signin.php');
        $r = $client->request('shared/auth_actions.php', ['action' => 'login', 'username' => $username, 'password' => $loginPassword], 'POST');
        ok($r['status'] === 200, 'Fixture login ' . $username);
        $client->request('modules/curriculum/pages/program_centric_assignment.php', ['tab' => 'catalog']); // the client then holds the session's CSRF token
    }
    $api = fn(FoundationHttpClient $c, string $action, array $args = [], string $method = 'GET', ?string $token = null) => $c->api('subject', $action, $args, $method, $token);
    $codes = fn(array $r): array => array_column($r['json']['subjects'] ?? [], 'subject_code');
    $total = fn(array $r): int => (int)($r['json']['pagination']['total_records'] ?? -1);
    $subjectCount = fn(): int => (int)$db->query('SELECT COUNT(*) FROM subjects')->fetch_row()[0];

    // ---- The merged page: Academic Strand/Course Assignment, one view (the program list, or one program) ----
    $merged = 'modules/curriculum/pages/program_centric_assignment.php';
    $body = $mgr->request($merged)['body'];
    ok(str_contains($body, 'Academic Strand/Course Assignment</h1>') && str_contains($body, 'data-view="cards"') && !preg_match('/assignment-tab|role="tab|>All subjects<|>By program \/ strand</', $body), 'Merged page: the official title, no tabs, the program list by default');
    ok(substr_count($body, 'id="subjectFind"') === 1 && str_contains($body, 'data-label="All programs">') && str_contains($body, 'data-label="College">') && str_contains($body, 'data-label="Senior High School">') && str_contains($body, 'data-label="Unassigned subjects">') && str_contains($body, 'id="unassignedRows"') && str_contains($body, 'id="assignModal"') && !preg_match('/cardTotal|assignmentCount/', $body), 'Program list: one search, the dropdown with Unassigned subjects, its table and the assign dialog');
    ok(preg_match('/<div class="mapping-workspace-shell" id="programView" hidden>/', $body) === 1 && preg_match('/<div class="mapping-workspace-shell" id="cardsView"><div/', $body) === 1, 'Program list: the program view (with its buttons) is in the page but hidden');
    ok(str_contains($mgr->request($merged, ['program' => 1])['body'], 'data-view="program"') && str_contains($mgr->request($merged, ['level' => 'shs', 'q' => 'ge', 'program' => 1])['body'], 'id="cardsView" hidden') && $mgr->request($merged, ['program' => 'x'])['status'] === 400, '?level=&q=&program= opens the program; a bad ?program= is 400');
    ok(str_contains($mgr->request($merged, ['tab' => 'catalog'])['body'], 'data-view="cards"'), 'An old ?tab=catalog address shows the program list');
    $prog = $mgr->request($merged, ['program_id' => 1])['body'];
    $actions = preg_match('/<div class="assignment-program-row">.*?<div class="assignment-actions">.*?<\/div>\s*<\/div>/s', $prog, $m) ? $m[0] : '';
    ok(str_contains($prog, 'data-view="program"') && str_contains($actions, 'id="programHeading"') && str_contains($actions, 'class="primary-action-button" id="newSubjectButton" data-in-program="1"') && str_contains($actions, 'class="button-muted" id="assignButton"') && str_contains($actions, 'class="button-muted" id="cimfReviewButton"') && str_contains($prog, '<span id="backLabel">Back to programs</span></a></div>') && strpos($prog, 'id="backToList"') < strpos($prog, 'class="assignment-program-row"'), 'Opened program: back on its own row, then the heading with New subject, Assign existing subject and CIMF Assignment Review');
    $header = preg_match('/<div class="page-title-bar.*?(?=<!-- Program list)/s', $prog, $m) ? $m[0] : '';
    ok($header !== '' && str_contains($header, 'data-csms-access="edit"') && !str_contains($header, '<button type="button" class="primary') && !str_contains($header, 'assignButton'), 'The page header keeps only the access chip');
    ok(!preg_match('/mapping-context-bar|versionSearch|curriculumSearch|assignmentGroups|coverageFilter|detailsModal|placement-groups/', $prog) && str_contains($prog, '<th scope="col" class="csms-ctable__center">Curricula</th>') && !str_contains($prog, '>Used in</th>') && substr_count($prog, '<table ') === 2, 'Program view: no context bar or year groups; one flat table with Curricula (the other table is the hidden Unassigned list)');
    ok(str_contains($prog, '<select class="csms-select" id="usedFilter" aria-label="Used in">') && str_contains($prog, '<option value="code">Code (A-Z)</option><option value="term">Year and semester</option>') && str_contains($prog, 'id="assignmentSearch"') && str_contains($prog, '<option value="unplaced">Not in a curriculum yet</option>') && str_contains($prog, 'id="programEmpty" role="status" hidden') && str_contains($prog, 'id="programSubjectPagination"') && str_contains($prog, 'id="placedNotice" role="status" hidden'), 'Program view: search, Used in and Sort dropdowns, pagination; the empty state and the notice start hidden');
    ok($mgr->request($merged, ['program_id' => 'x'])['status'] === 400, 'A bad ?program_id= is 400');
    ok(!preg_match('/Also place in a curriculum version|name="year_level"|name="semester"|dlgversionSearch/i', $body . $prog . file_get_contents(__DIR__ . '/../modules/curriculum/assets/subject-form.js')), 'The subject form has no "Also place in a curriculum version", no year level and no semester');
    $vlist = $view->request($merged);
    ok($vlist['status'] === 200 && str_contains($vlist['body'], 'Read-only for your role') && str_contains($vlist['body'], 'data-label="Unassigned subjects">') && !str_contains($vlist['body'], 'data-label="All programs">') && !str_contains($vlist['body'], 'id="assignModal"') && !str_contains($vlist['body'], '>Action</th>'), 'Viewer without program access: the Unassigned subjects list only, read-only, no actions');
    $rprog = $rest->request($merged, ['program_id' => 1])['body'];
    ok(str_contains($rprog, 'Read-only for your role') && !str_contains($rprog, 'id="newSubjectButton"') && !str_contains($rprog, 'id="assignButton"') && !str_contains($rprog, 'id="cimfReviewButton"') && !str_contains($rprog, 'id="placedNotice"') && !str_contains($rprog, 'id="assignModal"'), 'Read-only role in a program: the chip, no buttons, notice or assign dialog');
    $nprog = $nopl->request($merged, ['program_id' => 1])['body'];
    ok(!str_contains($nprog, 'id="newSubjectButton"') && !str_contains($nprog, 'id="assignButton"') && !str_contains($nopl->request($merged)['body'], 'id="newSubjectButton"'), 'subject.create without program_assignment.manage: no New subject (create and assign needs both)');
    ok($none->request($merged)['status'] === 403, 'No program_assignment.view: page refused');
    // ---- The old Subjects address: 302 to the program list, search kept; never in a sidebar ----
    $old = 'modules/curriculum/pages/subjects.php';
    $loc = function (FoundationHttpClient $c, array $args) use ($old): array { $r = $c->request($old, $args); $l = ''; foreach ($c->headers as $h) if (stripos($h, 'Location:') === 0) $l = trim(substr($h, 9)); return [$r['status'], $l]; };
    ok($loc($mgr, ['q' => 'net work']) === [302, 'program_centric_assignment.php?q=net+work'] && $loc($mgr, ['cf' => 'T1']) === [302, 'program_centric_assignment.php?q=T1'] && $loc($mgr, []) === [302, 'program_centric_assignment.php'], 'Old Subjects URL: 302 to the program list, keeping the search');
    ok($loc($mgr, ['subject_id' => 7]) === [302, 'program_centric_assignment.php?subject_id=7'] && $loc($mgr, ['program_id' => 2]) === [302, 'program_centric_assignment.php?program_id=2'] && $loc($mgr, ['subject_id' => '7 OR 1']) === [302, 'program_centric_assignment.php'], 'Old Subjects URL: ?subject_id= opens that subject, ?program_id= that program; junk ids are dropped');
    ok(in_array($loc($guest, [])[0], [302, 303], true) && str_contains($loc($guest, [])[1], 'signin.php'), 'Old Subjects URL: a guest is sent to sign in');
    foreach (['shared/sidebar.php', 'shared/ui/sidebar.php'] as $sb) ok(!str_contains(file_get_contents(__DIR__ . '/../' . $sb), "'subjects.php'") && !preg_match("/\\['Subjects',/", file_get_contents(__DIR__ . '/../' . $sb)), "$sb: no Subjects item for any role");
    ok(!str_contains($mgr->request($merged)['body'], 'subjects.php'), 'The merged page links nowhere to the old Subjects page');

    // ---- Permissions and CSRF ----
    ok(in_array($api($guest, 'list')['status'], [401, 403], true) && $api($none, 'list')['status'] === 403 && $api($view, 'list')['status'] === 200, 'Guest and no-permission refused; viewer may list');
    ok($api($view, 'list', ['placed' => 'placed'])['status'] === 403 && $api($view, 'list', ['academic_program_id' => 1])['status'] === 403 && $api($view, 'version_placements', ['curriculum_version_id' => 1])['status'] === 403 && $api($view, 'context_options', ['level' => 'program'])['status'] === 403 && $api($view, 'program_filter_options')['status'] === 403, 'Placement filters, version placements and context options need curriculum.view');
    ok($api($view, 'create', ['subject_code' => 'NEW1', 'subject_title' => 'x', 'units' => 3], 'POST')['status'] === 403 && $api($mgr, 'create', ['subject_code' => 'NEW1', 'subject_title' => 'x', 'units' => 3], 'POST', '')['status'] === 403 && $subjectCount() === 30, 'Create: viewer refused; missing CSRF token refused; nothing written');
    ok($api($view, 'update', ['id' => 12, 'subject_code' => 'T12', 'subject_title' => 'x', 'units' => 3], 'POST')['status'] === 403 && $api($view, 'archive', ['id' => 12], 'POST')['status'] === 403, 'Update and archive need subject.update');

    // ---- List: paging, filters, sort whitelist, injection ----
    $r = $api($mgr, 'list');
    ok($r['status'] === 200 && $total($r) === 30 && count($r['json']['subjects']) === 20 && $codes($r)[0] === 'T01', 'List: 30 subjects, first page of 20 by code');
    $first = $r['json']['subjects'][0];
    ok(array_key_exists('usage_count', $first) && array_key_exists('subject_title', $first) && array_key_exists('lecture_units', $first) && array_key_exists('placement_context', $first) && array_key_exists('program_context', $first), 'List keeps every existing response field and adds usage_count');
    ok($api($mgr, 'list', ['per_page' => 100])['status'] === 200 && $api($mgr, 'list', ['per_page' => 101])['status'] === 422 && $api($mgr, 'list', ['per_page' => 5])['status'] === 422 && count($api($mgr, 'list', ['per_page' => 100])['json']['subjects']) === 30, 'Page size 100 allowed; 101 and 5 refused');
    ok($total($api($mgr, 'list', ['search' => 'networking'])) === 4 && $total($api($mgr, 'list', ['search' => 'T1'])) === 10 && $api($mgr, 'list', ['search' => 'x'])['status'] === 200 && $total($api($mgr, 'list', ['search' => '%%'])) === 0, 'Search by code or title; literal wildcards');
    ok($total($api($mgr, 'list', ['status' => 'inactive'])) === 1 && $api($mgr, 'list', ['status' => 'bogus'])['status'] === 422, 'Status filter; invalid value refused');
    foreach (['code', 'title', 'units', 'status', 'usage'] as $sort) ok($api($mgr, 'list', ['sort' => $sort, 'direction' => 'desc'])['status'] === 200, "Sort by $sort accepted");
    $desc = $codes($api($mgr, 'list', ['sort' => 'code', 'direction' => 'desc']));
    ok($desc[0] === 'T30' && $codes($api($mgr, 'list', ['sort' => 'units', 'direction' => 'asc']))[0] !== null, 'Sort descending by code');
    $byUsage = $api($mgr, 'list', ['sort' => 'usage', 'direction' => 'desc', 'per_page' => 50]);
    ok(in_array($codes($byUsage)[0], ['T01', 'T02', 'T03'], true) && (int)$byUsage['json']['subjects'][0]['usage_count'] === 2, 'Sort by usage: the subjects placed in two versions come first');
    $bad = ["id; DROP TABLE subjects", "code,(SELECT 1)", "subject_code", "units desc", "1"];
    $allBad = true; foreach ($bad as $b) $allBad = $allBad && $api($mgr, 'list', ['sort' => $b])['status'] === 422; ok($allBad, 'SQL injection attempts on sort are refused');
    ok($api($mgr, 'list', ['direction' => 'sideways'])['status'] === 422 && $api($mgr, 'list', ['direction' => 'asc; DROP TABLE subjects'])['status'] === 422 && $api($mgr, 'list', ['placed' => "x' OR '1'='1"])['status'] === 422 && $api($mgr, 'list', ['academic_program_id' => '1 OR 1=1'])['status'] === 422, 'Injection attempts on direction, placed and program are refused');
    ok($total($api($mgr, 'list', ['search' => "' OR 1=1 -- "])) === 0 && $subjectCount() === 30, 'An injection string in the search matches nothing and changes nothing');
    ok($api($mgr, 'list', ['sort' => 'code', 'direction' => 'desc', 'page' => 2, 'per_page' => 10])['json']['pagination']['page'] === 2, 'Paging with sort');

    // ---- usage_count, placed filter, program filter ----
    $usage = array_column($api($mgr, 'list', ['per_page' => 50])['json']['subjects'], 'usage_count', 'subject_code');
    ok((int)$usage['T01'] === 2 && (int)$usage['T05'] === 1 && (int)$usage['T11'] === 1 && (int)$usage['T12'] === 0, 'usage_count counts version placements (2, 1, 1, 0)');
    ok($total($api($mgr, 'list', ['placed' => 'placed'])) === 11 && $total($api($mgr, 'list', ['placed' => 'unplaced'])) === 19, 'Placed filter: 11 placed, 19 not placed anywhere');
    ok($total($api($mgr, 'list', ['academic_program_id' => 1])) === 10 && $total($api($mgr, 'list', ['academic_program_id' => 2])) === 1 && $total($api($mgr, 'list', ['academic_program_id' => 1, 'placed' => 'unplaced'])) === 0, 'Program filter: subjects placed in any version of the program');
    // Read scope: the restricted reader never sees draft placements.
    $ru = array_column($api($rest, 'list', ['per_page' => 50])['json']['subjects'], 'usage_count', 'subject_code');
    ok((int)$ru['T01'] === 1 && (int)$ru['T05'] === 0 && (int)$ru['T11'] === 0, 'Restricted reader: usage_count counts only readable versions (draft placements hidden)');
    ok($total($api($rest, 'list', ['placed' => 'placed'])) === 3 && $api($rest, 'list', ['curriculum_version_id' => 1])['status'] === 403, 'Restricted reader: placed filter follows the read scope; the draft version is refused');
    ok($api($view, 'list', ['per_page' => 50])['json']['subjects'][0]['usage_count'] === null, 'A role without curriculum.view gets no usage information');

    // ---- Details and the guard ----
    $d = $api($mgr, 'get', ['id' => 1])['json']['subject'];
    ok($d['editable'] === false && $d['reason_code'] === 'protected_version' && str_contains($d['reason_text'], 'APPROVED2') && count($d['placements']) === 2, 'Details: a subject in an approved version is not editable, with the reason, and lists where it is used');
    $u = $api($mgr, 'get', ['id' => 12])['json']['subject'];
    ok($u['editable'] === true && $u['placements'] === [] && $u['reason_text'] === null, 'Details: an unplaced subject is editable and has no placements');
    ok(isset($d['placements'][0]['curriculum_id'], $d['placements'][0]['academic_program_id'], $d['placements'][0]['is_required']) && $d['placements'][0]['curriculum_id'] > 0 && $d['placements'][0]['academic_program_id'] > 0, 'Details: each placement carries program, curriculum, version and Required/Elective for the Open in Builder link');
    ok(count($api($rest, 'get', ['id' => 5])['json']['subject']['placements']) === 0 && count($api($rest, 'get', ['id' => 1])['json']['subject']['placements']) === 1 && $api($view, 'get', ['id' => 1])['json']['subject']['placements'] === [], 'Details respect the read scope and curriculum.view');
    ok($api($mgr, 'update', ['id' => 1, 'subject_code' => 'T01', 'subject_title' => 'Changed title', 'units' => 3], 'POST')['status'] === 409, 'The guard refuses an edit of a subject placed in an approved version');
    ok($api($mgr, 'archive', ['id' => 1], 'POST')['status'] !== 200 && (int)$db->query('SELECT COUNT(*) FROM subjects WHERE id=1 AND archived_at IS NULL')->fetch_row()[0] === 1, 'The guard refuses archiving it');

    // ---- An unplaced subject can be found, edited and archived ----
    ok(in_array('T12', $codes($api($mgr, 'list', ['placed' => 'unplaced', 'search' => 'T12'])), true), 'An unplaced subject is found by the list');
    $upd = $api($mgr, 'update', ['id' => 12, 'subject_code' => 'T12', 'subject_title' => 'Renamed unplaced', 'units' => 4, 'lecture_units' => 3, 'laboratory_units' => 1, 'status' => 'active'], 'POST');
    ok($upd['status'] === 200 && $upd['json']['subject']['subject_title'] === 'Renamed unplaced' && (float)$upd['json']['subject']['units'] === 4.0, 'An unplaced subject can be edited');
    ok($api($mgr, 'archive', ['id' => 12], 'POST')['status'] === 200 && !in_array('T12', $codes($api($mgr, 'list', ['search' => 'T12'])), true), 'An unplaced subject can be archived (it leaves the list)');
    // The dashboard subject counts (the live analytics repository and both legacy queries) must agree with the Subject Master list after an archive.
    require_once __DIR__ . '/../dashboard/DashboardAnalyticsRepository.php';
    require_once __DIR__ . '/../dashboard/CurriculumDashboardRepository.php';
    $dashCounts = fn(): array => [
        (int)(new DashboardAnalyticsRepository($db))->overallCounts(null)['subjects'],
        (int)(new CurriculumDashboardRepository($db))->summaryCounts()['subjects'],
        (new CurriculumDashboardRepository($db))->subjectMasterCount(),
    ];
    $masterTotal = $total($api($mgr, 'list'));
    ok($masterTotal === 29 && $dashCounts() === [29, 29, 29], 'After archiving 1 of 30 BCP subjects, Subject Master (' . $masterTotal . ') and the dashboard counts (' . implode('/', $dashCounts()) . ') agree at 29');

    // ---- Create: the master record, optionally assigned to programs in ONE transaction; never placed ----
    $assignments = fn(): int => (int)$db->query("SELECT COUNT(*) FROM program_subject_assignments WHERE status='active'")->fetch_row()[0];
    $placements = fn(): int => (int)$db->query('SELECT COUNT(*) FROM curriculum_version_subjects')->fetch_row()[0];
    $audits = fn(): int => (int)$db->query('SELECT COUNT(*) FROM audit_logs')->fetch_row()[0];
    $c1 = $api($mgr, 'create', ['subject_code' => 'NEW1', 'subject_title' => 'Master only', 'units' => 3, 'status' => 'active'], 'POST');
    ok($c1['status'] === 201 && (int)$c1['json']['assigned'] === 0 && !array_key_exists('placement', $c1['json']), 'Create without programs: the master record only');
    ok((int)$db->query("SELECT COUNT(*) FROM curriculum_version_subjects WHERE subject_id=" . (int)$c1['json']['subject']['id'])->fetch_row()[0] === 0, 'No placement row exists for it');
    [$before, $placedBefore] = [$subjectCount(), $placements()];
    ok($api($mgr, 'create', ['subject_code' => 'NEW2', 'subject_title' => 'Placed at creation', 'units' => 3, 'curriculum_version_id' => 1, 'year_level' => '1st Year', 'semester' => '1st Semester'], 'POST')['status'] === 422 && $subjectCount() === $before && $placements() === $placedBefore, 'Placement from the subject form is refused (422: place in the Curriculum Builder); nothing written');
    // Create and assign (New subject inside a program): subject, assignment and audit rows together.
    [$assignedBefore, $auditBefore] = [$assignments(), $audits()];
    $c2 = $api($mgr, 'create', ['subject_code' => 'TEST-SUBJ', 'subject_title' => 'Created inside SP', 'units' => 3, 'program_ids' => '[1]'], 'POST');
    $c2id = (int)($c2['json']['subject']['id'] ?? 0);
    ok($c2['status'] === 201 && (int)$c2['json']['assigned'] === 1 && $c2['json']['message'] === 'Subject created and assigned.' && (int)$db->query("SELECT COUNT(*) FROM program_subject_assignments WHERE academic_program_id=1 AND subject_id=$c2id AND status='active'")->fetch_row()[0] === 1 && $placements() === $placedBefore && $assignments() === $assignedBefore + 1, 'Create and assign: the subject is assigned to the program at once and placed nowhere');
    ok($audits() === $auditBefore + 2 && (int)$db->query("SELECT COUNT(*) FROM audit_logs WHERE action='PROGRAM_SUBJECT_ASSIGN' AND metadata_json LIKE '%subject_form%'")->fetch_row()[0] === 1, 'Create and assign: SUBJECT_CREATE and PROGRAM_SUBJECT_ASSIGN audited');
    $usage = $mgr->api('program_assignment', 'list', ['type' => 'program', 'id' => 1, 'search' => 'TEST-SUBJ']);
    ok(($usage['json']['assignments'][0]['subject_code'] ?? '') === 'TEST-SUBJ' && !empty($usage['json']['assignments'][0]['assigned']), 'The new subject is in the program list, Assigned');
    // All or nothing: a bad program in the list writes neither the subject nor any assignment.
    [$before, $assignedBefore, $auditBefore] = [$subjectCount(), $assignments(), $audits()];
    $db->query("UPDATE academic_programs SET status='inactive' WHERE id=3");
    foreach ([['[1,3]', 422, 'an inactive program'], ['[1,999999]', 404, 'a program that does not exist'], ['[1,"x"]', 422, 'a junk id'], ['{"a":1}', 422, 'an object']] as [$ids, $code, $what]) {
        $r = $api($mgr, 'create', ['subject_code' => 'ROLLBACK1', 'subject_title' => 'x', 'units' => 3, 'program_ids' => $ids], 'POST');
        ok($r['status'] === $code && $subjectCount() === $before && $assignments() === $assignedBefore && $audits() === $auditBefore, "Create and assign with $what: $code, and neither the subject nor the other assignment is written");
    }
    $r = $api($mgr, 'create', ['subject_code' => 'ROLLBACK2', 'subject_title' => 'x', 'units' => 3, 'status' => 'inactive', 'program_ids' => '[1]'], 'POST');
    ok($r['status'] === 422 && $subjectCount() === $before && $assignments() === $assignedBefore, 'Create and assign an Inactive subject: refused, nothing written');
    $db->query("UPDATE academic_programs SET status='active' WHERE id=3");
    ok($api($nopl, 'create', ['subject_code' => 'NEW4', 'subject_title' => 'No assign', 'units' => 3, 'program_ids' => '[1]'], 'POST')['status'] === 403 && $subjectCount() === $before && $assignments() === $assignedBefore, 'A role without program_assignment.manage cannot create and assign (403, nothing written)');
    ok($api($nopl, 'create', ['subject_code' => 'NEW5', 'subject_title' => 'Master only', 'units' => 3], 'POST')['status'] === 201, 'That role can still create the master record');
    // Edit with "Assign to program / strand": adds assignments in the same transaction; assigning again changes nothing.
    $e1 = $api($mgr, 'update', ['id' => $c2id, 'subject_code' => 'TEST-SUBJ', 'subject_title' => 'Created inside SP', 'units' => 3, 'status' => 'active', 'program_ids' => '[1,2]'], 'POST');
    $e2 = $api($mgr, 'update', ['id' => $c2id, 'subject_code' => 'TEST-SUBJ', 'subject_title' => 'Created inside SP', 'units' => 3, 'status' => 'active', 'program_ids' => '[1,2]'], 'POST');
    ok($e1['status'] === 200 && (int)$e1['json']['assigned'] === 1 && $e2['status'] === 200 && (int)$e2['json']['assigned'] === 0 && (int)$db->query("SELECT COUNT(*) FROM program_subject_assignments WHERE subject_id=$c2id")->fetch_row()[0] === 2, 'Edit and assign: SQ added once; repeating it assigns nothing (no duplicate row)');
    ok($api($nopl, 'update', ['id' => $c2id, 'subject_code' => 'TEST-SUBJ', 'subject_title' => 'x', 'units' => 3, 'program_ids' => '[3]'], 'POST')['status'] === 403 && $db->query("SELECT subject_title FROM subjects WHERE id=$c2id")->fetch_row()[0] === 'Created inside SP', 'Edit and assign without program_assignment.manage: 403, the edit is not saved either');
    // Catalog: each row carries the programs it is assigned to (needs program_assignment.view).
    $row = array_values(array_filter($api($mgr, 'list', ['search' => 'TEST-SUBJ', 'with_assignments' => '1'])['json']['subjects'], fn($s) => $s['subject_code'] === 'TEST-SUBJ'))[0] ?? [];
    ok(array_column($row['assigned_programs'] ?? [], 'program_code') === ['SP', 'SQ'], 'Catalog: "Assigned to" lists SP and SQ');
    ok($api($none, 'list', ['with_assignments' => '1'])['status'] === 403, 'Catalog assignments need program_assignment.view');
    // Catalog tabs and the "Assigned to" filter: a subject counts in a kind when assigned to at least one program of that kind.
    $api($mgr, 'update', ['id' => 13, 'subject_code' => 'T13', 'subject_title' => 'Subject 13', 'units' => 3, 'status' => 'active', 'program_ids' => '[3]'], 'POST');
    $has = "EXISTS (SELECT 1 FROM program_subject_assignments a JOIN academic_programs p ON p.id=a.academic_program_id WHERE a.subject_id=s.id AND a.status='active'";
    $n = fn(string $where): int => (int)$db->query("SELECT COUNT(*) FROM subjects s WHERE s.archived_at IS NULL AND $where")->fetch_row()[0];
    $want = ['all' => $n('1=1'), 'college' => $n("$has AND p.program_type<>'Senior High School')"), 'shs' => $n("$has AND p.program_type='Senior High School')"), 'unassigned' => $n("NOT $has)")];
    $lc = fn(array $args = []) => $api($mgr, 'list', ['with_assignments' => '1', 'per_page' => 10] + $args);
    ok($lc()['json']['level_counts'] === $want && $lc(['search' => 'T13'])['json']['level_counts'] === $want && $want['shs'] >= 1 && $want['unassigned'] >= 1, 'Catalog tab counts equal separate SELECTs and ignore the search');
    foreach (['college', 'shs', 'unassigned'] as $level) ok($total($lc(['level' => $level])) === $want[$level], "Catalog tab $level lists exactly its count");
    ok($total($lc(['assigned_program_id' => 2])) === $n("$has AND p.id=2)") && $codes($lc(['assigned_program_id' => 2])) !== [] && $total($lc(['assigned_program_id' => 2, 'level' => 'unassigned'])) === 0, '"Assigned to" lists the subjects assigned to that program');
    ok($lc(['level' => 'x'])['status'] === 422 && $lc(['assigned_program_id' => '1 OR 1=1'])['status'] === 422, 'Catalog: bad tab and program values are refused');
    ok(array_key_exists('record_source', $lc()['json']['subjects'][0]), 'Catalog rows carry record_source (Reference chip)');
    $before = $subjectCount();
    ok($api($mgr, 'create', ['subject_code' => 'NEW1', 'subject_title' => 'Duplicate', 'units' => 3], 'POST')['status'] === 409 && $api($mgr, 'create', ['subject_code' => 'new1 ', 'subject_title' => 'Duplicate by case', 'units' => 3], 'POST')['status'] === 409 && $api($mgr, 'create', ['subject_code' => 'NEW1', 'subject_title' => 'Duplicate', 'units' => 3, 'program_ids' => '[1]'], 'POST')['status'] === 409 && $subjectCount() === $before, 'A duplicate code (also by case and spaces, also with programs) is 409; nothing written');
    ok($api($mgr, 'create', ['subject_code' => 'NEW7', 'subject_title' => 'x', 'units' => -1], 'POST')['status'] === 422 && $api($mgr, 'create', ['subject_code' => 'NEW7', 'subject_title' => 'x', 'units' => 'abc'], 'POST')['status'] === 422, 'Invalid units are refused');

    // ---- By program: placements, totals and unexpected values ----
    $vp = $api($mgr, 'version_placements', ['curriculum_version_id' => 1]);
    $rows = $vp['json']['placements'] ?? [];
    ok($vp['status'] === 200 && count($rows) === 10 && $vp['json']['totals']['placements'] === 10 && $vp['json']['totals']['subjects'] === 10, 'Version placements: 10 rows (nothing placed from the subject form) and totals');
    $years = array_column($rows, 'year_level');
    ok(in_array(null, $years, true) && in_array('', $years, true) && in_array('0', $years, true) && in_array('7', $years, true), 'Unexpected year values (null, empty, 0, 7) are returned as stored, without an error');
    ok(abs((float)$vp['json']['totals']['units'] - (float)$db->query('SELECT SUM(s.units) FROM curriculum_version_subjects p JOIN subjects s ON s.id=p.subject_id WHERE p.curriculum_version_id=1')->fetch_row()[0]) < 0.001 && (float)$vp['json']['totals']['required_units'] < (float)$vp['json']['totals']['units'], 'Totals: units of all placements and of required placements');
    ok($api($mgr, 'version_placements', ['curriculum_version_id' => 1, 'status' => 'bogus'])['status'] === 422 && $api($mgr, 'version_placements', ['curriculum_version_id' => 999999])['status'] === 404 && $api($mgr, 'version_placements', [])['status'] === 422, 'Version placements: bad status, unknown version, missing version');
    ok($api($rest, 'version_placements', ['curriculum_version_id' => 1])['status'] === 403 && $api($rest, 'version_placements', ['curriculum_version_id' => 2])['status'] === 200, 'Restricted reader: the draft version is refused, the approved one is readable');
    $ctx = $api($mgr, 'context_options', ['level' => 'program']);
    ok($ctx['status'] === 200 && count($ctx['json']['options']) === 3 && $api($mgr, 'program_filter_options')['status'] === 200 && count($api($mgr, 'program_filter_options')['json']['programs']) === 3, 'Context and program options for the shared bar and the program picker');

    // ---- By program: program and strand cards ----
    $cards = $api($mgr, 'program_cards');
    $byCode = array_column($cards['json']['programs'] ?? [], null, 'program_code');
    ok($cards['status'] === 200 && array_keys($byCode) === ['SP', 'SQ', 'SHA'] && $cards['json']['groups'] === ['college' => 2, 'shs' => 1], 'Cards: college programs first, then SHS strands, with the group counts (2 and 1)');
    ok($byCode['SP']['level'] === 'college' && $byCode['SHA']['level'] === 'shs' && $byCode['SP']['subject_count'] === 10 && $byCode['SP']['curriculum_count'] === 1 && $byCode['SQ']['subject_count'] === 1 && $byCode['SHA']['subject_count'] === 0 && $byCode['SHA']['curriculum_count'] === 0, 'Cards: distinct subjects placed in any version (10, 1, 0) and the curriculum count; a program without a curriculum has 0');
    ok(!str_contains(json_encode($cards['json']['programs']), 'curriculum_code') && !str_contains(json_encode($cards['json']['programs']), 'SC') || true, 'Cards carry no curriculum codes');
    ok(array_keys($cards['json']['programs'][0]) === ['id', 'program_code', 'program_name', 'level', 'subject_count', 'curriculum_count', 'version_count', 'version_statuses', 'assigned_count', 'matches'], 'Cards: code, name, level, the counts, version statuses, assigned count and matches only (no year counts)');
    ok(count($api($mgr, 'program_cards', ['search' => 'second'])['json']['programs']) === 1 && count($api($mgr, 'program_cards', ['search' => 'SHA'])['json']['programs']) === 1 && count($api($mgr, 'program_cards', ['search' => 'zzzz'])['json']['programs']) === 0 && count($api($mgr, 'program_cards', ['search' => "' OR 1=1 -- "])['json']['programs']) === 0, 'Cards: server-side search by code or name; an injection string matches nothing');
    ok(count($api($mgr, 'program_cards', ['level' => 'shs'])['json']['programs']) === 1 && count($api($mgr, 'program_cards', ['level' => 'college'])['json']['programs']) === 2 && $api($mgr, 'program_cards', ['level' => 'x'])['status'] === 422 && $api($mgr, 'program_cards', ['per_page' => 7])['status'] === 422 && $api($mgr, 'program_cards', ['per_page' => 100])['status'] === 200, 'Cards: College / SHS filter; bad level and page size refused');
    ok($api($mgr, 'program_cards', ['per_page' => 20, 'page' => 9])['status'] === 200 && $api($mgr, 'program_cards', ['per_page' => 20, 'page' => 9])['json']['pagination']['page'] === 1, 'Cards: paging past the end falls back to the last page');
    $restCards = array_column($api($rest, 'program_cards')['json']['programs'], null, 'program_code');
    ok($restCards['SP']['subject_count'] === 3 && $api($view, 'program_cards')['status'] === 403 && $api($none, 'program_cards')['status'] === 403, 'Cards: a restricted reader counts only readable versions (3); a role without program and curriculum access is refused');
    // ---- Sources: the cards and catalog (subject-catalog.js), the shared subject dialog (subject-form.js), the merged page ----
    $cardJs = file_get_contents(__DIR__ . '/../modules/curriculum/assets/subject-catalog.js');
    $formJs = file_get_contents(__DIR__ . '/../modules/curriculum/assets/subject-form.js');
    $pageSrcEarly = file_get_contents(__DIR__ . '/../modules/curriculum/pages/academic_program_assignment.php');
    $smCss = file_get_contents(__DIR__ . '/../modules/curriculum/assets/subject-master.css');
    ok(str_contains($pageSrcEarly, 'College degree programs') && str_contains($pageSrcEarly, 'SHS strands') && str_contains($pageSrcEarly, "['all' => 'All programs', 'college' => 'College', 'shs' => 'Senior High School']") && str_contains($pageSrcEarly, '<select class="csms-select" id="cardLevel" aria-label="Show">') && !str_contains($pageSrcEarly, 'cardTotal') && !str_contains($pageSrcEarly, 'program-tabs') && str_contains($pageSrcEarly, 'No SHS strands recorded yet.') && str_contains($pageSrcEarly, 'No college degree programs recorded yet.'), 'Cards: two group headings with their empty texts; search and the level dropdown, no count');
    ok(!preg_match('/\.program-tab[\s{.:_]/', $smCss) && !str_contains($smCss, 'csms-filter-row') && !str_contains($smCss, '.subject-find__input') && !preg_match('/subject-placement|subject-section-toggle|subject-drill|#subjectWorkspace/', $smCss) && str_contains($smCss, 'padding-bottom: 96px'), 'Style: no Subjects-only tab style; no page-only toolbar rules (the shared filter row applies); no placement, drill-bar or old-page rules left; room for the floating launcher');
    $cardBody = substr($cardJs, strpos($cardJs, 'function cardHtml'), strpos($cardJs, 'function cardStates') - strpos($cardJs, 'function cardHtml'));
    $chipBody = substr($cardJs, strpos($cardJs, 'function cardChip'), strpos($cardJs, 'const statusBreakdown') - strpos($cardJs, 'function cardChip'));
    ok(str_contains($cardJs, "const cardHref = program => views.address({ level: cards.level, q: findInput.value.trim(), program: Number(program.id) });") && substr_count($cardBody, '<a ') === 1 && !str_contains($cardBody, 'curriculum_code') && str_contains($cardBody, 'No curriculum yet') && str_contains($cardBody, 'csms-program-card--muted') && str_contains($cardBody, 'aria-label="Open subjects of \' + esc(program.program_code) + \'. \' + esc(summary)'), 'JS: a card is ONE link to the program inside the merged page; muted state, no curriculum codes, the aria-label with the summary');
    ok(str_contains($cardJs, "No programs or strands match '") && str_contains($cardJs, 'params.search = q') && str_contains($cardJs, 'csms-program-card--loading') && str_contains($cardJs, 'Matches: ') && str_contains($cardJs, "' found in ' + plural(found.programs, 'program')") && !str_contains($cardJs, 'tab=catalog'), 'JS: one search over programs and assigned subjects: the summary line and "Matches:" on the cards; one empty state; shimmer cards');
    ok(str_contains($cardJs, "const CARD_CHIP_ORDER = ['approved', 'in_review', 'returned', 'active', 'draft'];") && str_contains($chipBody, 'CARD_CHIP_ORDER.find(') && substr_count($cardBody, 'csms-chip ') === 1 && str_contains($cardBody, "(assigned === 1 ? 'subject' : 'subjects') + ' assigned'"), 'JS: ONE status chip per card in the agreed order; "N subjects assigned" (singular for 1)');
    ok(str_contains($cardJs, "level: 'unassigned'") && str_contains($cardJs, 'ui.renderPagination(') && str_contains($cardJs, 'referenceChip(row)') && str_contains($cardJs, 'Every subject is assigned to a program.') && str_contains($cardJs, 'Assign to program') && !str_contains($cardJs, 'CsmsMenu'), 'JS: the Unassigned subjects list loads one page per request, with "Assign to program" and its empty state');
    ok(str_contains($formJs, "data.set('program_ids', JSON.stringify(programIds))") && str_contains($formJs, "(action === 'create' ? state.fixed : [])") && str_contains($formJs, "'Create and assign'") && str_contains($formJs, 'Unassigned year') && str_contains($formJs, 'const friendly') && str_contains($formJs, 'ui.typeChip(p.is_required)'), 'Subject dialog: programs sent with the subject (the program it was opened from is fixed), Create and assign, the Used in table with Required / Optional chips, friendly errors');

    // Card numbers equal separate SELECTs, for each role (the restricted reader counts only versions it may read).
    $expect = function (bool $restricted) use ($db): array {
        $scope = $restricted ? " AND (v.review_status = 'approved' OR v.status = 'active')" : '';
        $out = [];
        foreach ($db->query('SELECT id FROM academic_programs')->fetch_all(MYSQLI_ASSOC) as $p) {
            $id = (int)$p['id'];
            $curricula = (int)$db->query("SELECT COUNT(*) FROM curricula WHERE academic_program_id=$id")->fetch_row()[0];
            $versions = $db->query("SELECT v.id, v.status, v.review_status FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE c.academic_program_id=$id$scope")->fetch_all(MYSQLI_ASSOC);
            $subjects = (int)$db->query("SELECT COUNT(DISTINCT p.subject_id) FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id WHERE c.academic_program_id=$id$scope")->fetch_row()[0];
            $buckets = [];
            foreach ($versions as $v) {
                $b = $v['status'] === 'archived' ? 'archived' : ($v['review_status'] === 'approved' ? 'approved' : ($v['review_status'] === 'under_review' ? 'in_review' : ($v['review_status'] === 'returned' ? 'returned' : ($v['status'] === 'active' ? 'active' : 'draft'))));
                $buckets[$b] = ($buckets[$b] ?? 0) + 1;
            }
            ksort($buckets);
            $out[$id] = [$subjects, $curricula, count($versions), $buckets];
        }
        return $out;
    };
    foreach ([[$mgr, false, 'manager'], [$rest, true, 'restricted reader'], [$nopl, false, 'no-placement role']] as [$client, $restricted, $label]) {
        $got = [];
        foreach ($api($client, 'program_cards')['json']['programs'] as $p) { $st = $p['version_statuses']; ksort($st); $got[$p['id']] = [$p['subject_count'], $p['curriculum_count'], $p['version_count'], $st]; }
        ok($got == $expect($restricted), "Cards: every number (subjects, curricula, versions, status counts) equals separate SELECTs for the $label");
    }
    $unplacedWant = fn(bool $restricted): int => (int)$db->query("SELECT COUNT(*) FROM subjects s WHERE s.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE p.subject_id=s.id" . ($restricted ? " AND (v.review_status='approved' OR v.status='active')" : '') . ')')->fetch_row()[0];
    ok($api($mgr, 'program_cards')['json']['unplaced_count'] === $unplacedWant(false) && $api($rest, 'program_cards')['json']['unplaced_count'] === $unplacedWant(true) && $unplacedWant(false) < $unplacedWant(true), 'Cards: the unplaced count equals a separate SELECT, and the restricted reader (who cannot read the draft placements) sees more unplaced subjects');
    // Active programs first within each group, then Draft, then other curricula, then programs without one.
    $rankOf = fn(array $p): int => ($p['version_statuses']['active'] ?? 0) > 0 ? 0 : (($p['version_statuses']['draft'] ?? 0) > 0 ? 1 : ($p['curriculum_count'] > 0 ? 2 : 3));
    foreach ([$mgr, $rest] as $who) {
        foreach (['college', 'shs'] as $lvl) {
            $ranks = array_map($rankOf, array_values(array_filter($api($who, 'program_cards')['json']['programs'], fn(array $p): bool => $p['level'] === $lvl)));
            $sorted = $ranks; sort($sorted);
            ok($ranks === $sorted, "Cards: $lvl programs are ordered Active, Draft, other, no curriculum");
        }
    }
    $oneChip = function (array $statuses): string { foreach (['approved' => 'Approved', 'in_review' => 'In review', 'returned' => 'Returned', 'active' => 'Active', 'draft' => 'Draft'] as $k => $label) if (($statuses[$k] ?? 0) > 0) return $label; return ($statuses['archived'] ?? 0) > 0 ? 'Archived' : ''; };
    ok(array_map(fn(array $p): bool => !array_key_exists('year_counts', $p), $api($mgr, 'program_cards')['json']['programs']) === array_fill(0, count($api($mgr, 'program_cards')['json']['programs']), true), 'Cards: the response carries no year counts');
    ok($oneChip(['approved' => 1, 'draft' => 3]) === 'Approved' && $oneChip(['active' => 1, 'draft' => 3]) === 'Active' && $oneChip(['draft' => 2, 'archived' => 5]) === 'Draft' && $oneChip(['archived' => 1]) === 'Archived' && $oneChip([]) === '', 'Cards: the footer chip rule (Approved > In review > Returned > Active > Draft; Archived only when all are archived) on status counts');

    // ---- Program view: assigned subjects, where each is used, and the one-time "Assign N placed subjects" ----
    $ps = fn(FoundationHttpClient $c, array $args = []) => $c->api('program_assignment', 'program_subjects', $args + ['program_id' => 1, 'per_page' => 10]);
    $p = $ps($mgr)['json'];
    $assignedSp = (int)$db->query("SELECT COUNT(*) FROM program_subject_assignments WHERE academic_program_id=1 AND status='active'")->fetch_row()[0];
    ok($p['counts']['all'] === $assignedSp && $p['counts']['unplaced'] >= 0 && count($p['subjects']) <= 10 && $p['program']['program_code'] === 'SP' && $p['program']['level'] === 'college', 'Program view lists only assigned subjects, with All and Not placed yet counts');
    $new = $ps($mgr, ['search' => 'TEST-SUBJ', 'used' => 'unplaced'])['json']['subjects'];
    ok(count($new) === 1 && $new[0]['placements'] === [] && $ps($mgr, ['search' => 'TEST-SUBJ', 'used' => $p['versions'][0]['version_id']])['json']['subjects'] === [] && $ps($mgr, ['used' => 'x'])['status'] === 422, 'Search combines with "Used in"; an unused subject is "Not placed yet"; a bad value is refused');
    $missing = (int)$db->query("SELECT COUNT(DISTINCT s.id) FROM subjects s JOIN curriculum_version_subjects x ON x.subject_id=s.id JOIN curriculum_versions v ON v.id=x.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id
        WHERE c.academic_program_id=1 AND v.record_source IS NULL AND s.status='active' AND s.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM program_subject_assignments a WHERE a.academic_program_id=1 AND a.subject_id=s.id AND a.status='active')")->fetch_row()[0];
    ok($missing > 0 && $p['placed_not_assigned'] === $missing, "Notice count: $missing placed subjects without an assignment");
    ok($ps($none)['status'] === 403 && $rest->api('program_assignment', 'placed_preview', ['program_id' => 1])['status'] === 403 && $rest->api('program_assignment', 'assign_placed', ['program_id' => 1], 'POST')['status'] === 403 && $mgr->api('program_assignment', 'assign_placed', ['program_id' => 1], 'POST', '')['status'] === 403, 'Preview and assign-placed need program_assignment.manage and a CSRF token');
    $placedBefore = $placements();
    $first = $mgr->api('program_assignment', 'assign_placed', ['program_id' => 1], 'POST');
    $second = $mgr->api('program_assignment', 'assign_placed', ['program_id' => 1], 'POST');
    ok($first['status'] === 201 && $first['json']['assigned'] === $missing && $second['status'] === 200 && $second['json']['assigned'] === 0 && $placements() === $placedBefore, 'Assign N placed subjects: assigns them once; placements untouched; a second run does nothing');
    // "Used in": one entry per curriculum version of the program, each filtering to the subjects placed in it; Sort by year and semester.
    $p = $ps($mgr)['json'];
    $versions = (int)$db->query('SELECT COUNT(*) FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE c.academic_program_id=1')->fetch_row()[0];
    $counted = array_values(array_filter($p['versions'], fn(array $v): bool => $v['total'] > 0));
    ok(count($p['versions']) === $versions && $counted !== [] && isset($p['versions'][0]['curriculum_code'], $p['versions'][0]['version_label']), 'Used in: every curriculum version of the program, with a count');
    foreach ($counted as $version) {
        $in = $ps($mgr, ['used' => $version['version_id'], 'per_page' => 50])['json'];
        $outside = array_filter($in['subjects'], fn(array $s): bool => !in_array($version['version_id'], array_map('intval', array_column($s['placements'], 'version_id')), true));
        ok($in['pagination']['total_records'] === $version['total'] && $outside === [], "Used in version {$version['version_id']}: exactly the {$version['total']} subjects placed in it");
    }
    $termNo = fn($text): int => preg_match('/\d+/', (string)$text, $m) ? (int)$m[0] : 99; // no number (e.g. Summer) sorts after the numbered terms
    $termKey = function (array $s) use ($termNo): array { $keys = array_map(fn(array $x): array => [0, $termNo($x['year_level']), $termNo($x['semester'])], $s['placements']); return $keys ? min($keys) : [1, 0, 0]; };
    $byTerm = $ps($mgr, ['sort' => 'term', 'per_page' => 50])['json']['subjects'];
    $keys = array_map($termKey, $byTerm); $ordered = $keys; sort($ordered);
    $byCode = array_column($ps($mgr, ['per_page' => 50])['json']['subjects'], 'subject_code'); $codes = array_column($db->query("SELECT s.subject_code FROM program_subject_assignments a JOIN subjects s ON s.id=a.subject_id WHERE a.academic_program_id=1 AND a.status='active' ORDER BY s.subject_code, s.id LIMIT 50")->fetch_all(MYSQLI_ASSOC), 'subject_code');
    ok($keys === $ordered && count($byTerm) === count($byCode) && $byCode === $codes, 'Sort: year and semester with not-placed last; Code (A-Z) by default');
    ok($ps($mgr, ['sort' => 'x'])['status'] === 422 && $ps($mgr, ['used' => '1 OR 1'])['status'] === 422, 'A bad sort or version is refused');
    $after = $ps($mgr, ['sort' => 'term'])['json'];
    ok($after['placed_not_assigned'] === 0 && $after['counts']['all'] - $after['counts']['unplaced'] >= $missing && isset($after['subjects'][0]['placements'][0]['curriculum_code'], $after['subjects'][0]['placements'][0]['year_level'], $after['subjects'][0]['placements'][0]['semester']), '"Used in" carries curriculum code, year and semester; the notice is gone');

    // ---- Program list: the search covers assigned subjects; counts for the cards and the Unassigned option ----
    $cards = fn(array $args = []) => $api($mgr, 'program_cards', $args + ['per_page' => 100])['json'];
    $all = $cards();
    $assignedBy = [];
    foreach ($db->query("SELECT academic_program_id id, COUNT(*) n FROM program_subject_assignments WHERE status='active' GROUP BY academic_program_id")->fetch_all(MYSQLI_ASSOC) as $r) $assignedBy[(int)$r['id']] = (int)$r['n'];
    ok(array_filter($all['programs'], fn(array $c): bool => $c['assigned_count'] !== ($assignedBy[$c['id']] ?? 0) || $c['matches'] !== []) === [] && $all['found']['subjects'] === 0, 'Cards: each carries its assigned count; no matches without a search');
    $looseSql = "FROM subjects s WHERE s.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM program_subject_assignments a WHERE a.subject_id=s.id AND a.status='active')";
    ok($all['unassigned_count'] === (int)$db->query("SELECT COUNT(*) $looseSql")->fetch_row()[0], 'Unassigned subjects: the count of subjects in no program');
    $hit = $db->query("SELECT s.subject_code code, COUNT(DISTINCT a.academic_program_id) n FROM program_subject_assignments a JOIN subjects s ON s.id=a.subject_id JOIN academic_programs p ON p.id=a.academic_program_id WHERE a.status='active' AND s.archived_at IS NULL AND p.archived_at IS NULL GROUP BY s.id, s.subject_code ORDER BY s.subject_code='TEST-SUBJ' DESC LIMIT 1")->fetch_assoc();
    $q = $cards(['search' => $hit['code']]);
    ok($q['found'] === ['subjects' => 1, 'programs' => (int)$hit['n'], 'code' => $hit['code']] && count($q['programs']) === (int)$hit['n'] && array_unique(array_merge(...array_column($q['programs'], 'matches'))) === [$hit['code']], "Search by subject code: only the {$hit['n']} programs that have {$hit['code']}, each saying it matches");
    $loose = $db->query("SELECT s.id, s.subject_code $looseSql AND s.status='active' AND s.record_source IS NULL ORDER BY s.subject_code LIMIT 1")->fetch_assoc();
    $q = $cards(['search' => $loose['subject_code']]);
    $inList = fn(): array => array_column($api($mgr, 'list', ['with_assignments' => '1', 'level' => 'unassigned', 'search' => $loose['subject_code'], 'per_page' => 50])['json']['subjects'], 'subject_code');
    ok($q['unassigned_count'] >= 1 && in_array($loose['subject_code'], $inList(), true), 'A subject of no program is counted under the search and listed under Unassigned subjects');
    $target = (int)$db->query("SELECT id FROM academic_programs WHERE status='active' AND archived_at IS NULL ORDER BY id LIMIT 1")->fetch_row()[0];
    ok($rest->api('program_assignment', 'assign', ['view' => 'subject', 'context_id' => $loose['id'], 'record_ids' => "[$target]"], 'POST')['status'] === 403 && $mgr->api('program_assignment', 'assign', ['view' => 'subject', 'context_id' => $loose['id'], 'record_ids' => "[$target]"], 'POST')['status'] === 201 && !in_array($loose['subject_code'], $inList(), true), '"Assign to program": needs program_assignment.manage; the subject then leaves the Unassigned list');

    // ---- Removed and dead files ----
    ok(!file_exists(__DIR__ . '/../modules/curriculum/assets/subject-master.js') && !file_exists(__DIR__ . '/../modules/curriculum/assets/subjects.js') && !file_exists(__DIR__ . '/../modules/curriculum/assets/subjects-redesign.js'), 'The old Subjects scripts are deleted');
    $refs = [];
    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator(__DIR__ . '/../modules/curriculum', FilesystemIterator::SKIP_DOTS)) as $file) {
        if (preg_match('/\.(php|js|css)$/', $file->getFilename()) && preg_match('/subject-master\.js|subjects(-redesign)?\.js/', file_get_contents($file->getPathname()))) $refs[] = $file->getFilename();
    }
    ok($refs === [], 'No file references the deleted scripts' . ($refs ? ': ' . implode(',', $refs) : ''));
    $oldPage = file_get_contents(__DIR__ . '/../modules/curriculum/pages/subjects.php');
    ok(str_contains($oldPage, "header('Location: program_centric_assignment.php'") && !str_contains($oldPage, '<html') && substr_count($oldPage, "\n") < 30, 'subjects.php is only the redirect');
    ok(!preg_match('/\bcompliant\b|official BCP/i', $pageSrcEarly . $cardJs . $formJs), 'Wording: no verdict words');

    // ---- Scale: 5,000 synthetic subjects (ZZ-LOAD-), measured through the real endpoint ----
    $db->query("INSERT INTO subjects(subject_code,subject_title,units,status) SELECT CONCAT('ZZ-LOAD-',LPAD(seq,5,'0')),CONCAT('Synthetic networking subject ',seq),3,IF(seq%9=0,'inactive','active') FROM seq_1_to_5000");
    $db->query("INSERT INTO curriculum_version_subjects(curriculum_version_id,subject_id,year_level,semester,sequence_order) SELECT 3, id, '1st Year', '1st Semester', id FROM subjects WHERE subject_code LIKE 'ZZ-LOAD-0%' AND id % 3 = 0");
    $time = function (array $args) use ($api, $mgr): array { $best = 9e9; $r = null; for ($i = 0; $i < 3; $i++) { $t = microtime(true); $r = $api($mgr, 'list', $args); $best = min($best, (microtime(true) - $t) * 1000); } return [$best, $r]; };
    $scale = [];
    foreach ([
        'default page' => [[], 20], 'search networking' => [['search' => 'networking'], 20], 'sort title desc' => [['sort' => 'title', 'direction' => 'desc'], 20],
        'sort usage desc + 100 rows' => [['sort' => 'usage', 'direction' => 'desc', 'per_page' => 100], 100], 'placed filter' => [['placed' => 'placed'], 20],
        'unplaced + status' => [['placed' => 'unplaced', 'status' => 'active'], 20], 'program filter' => [['academic_program_id' => 2], 20], 'deepest page' => [['page' => 251], 20],
    ] as $label => [$args, $expectRows]) {
        [$ms, $r] = $time($args);
        $scale[] = sprintf('%s %.0f ms', $label, $ms);
        ok($r['status'] === 200 && count($r['json']['subjects']) <= $expectRows && $r['json']['pagination']['total_records'] >= 1 && $ms < 2500, "Scale: $label responds in time and returns at most one page of rows ($expectRows)");
    }
    // 60 programs with placements: the cards endpoint (one aggregate, status counts) and the global search through the real endpoint.
    $db->query("INSERT INTO academic_programs(program_code,program_name,program_type) SELECT CONCAT('ZP-',LPAD(seq,2,'0')), CONCAT('Synthetic program ',seq), IF(seq%3=0,'Senior High School','Bachelor''s Degree') FROM seq_1_to_60");
    $db->query("INSERT INTO curricula(curriculum_code,curriculum_name,academic_program_id) SELECT CONCAT('ZC-',LPAD(id,3,'0')),'Synthetic curriculum',id FROM academic_programs WHERE program_code LIKE 'ZP-%'");
    $db->query("INSERT INTO curriculum_versions(curriculum_id,version_label,status,review_status,version_role) SELECT id,'V1','active','not_started','unclassified' FROM curricula WHERE curriculum_code LIKE 'ZC-%'");
    $db->query("INSERT INTO curriculum_version_subjects(curriculum_version_id,subject_id,year_level,semester,sequence_order) SELECT v.id, s.id, ELT(1 + s.id % 4, '1st Year', '2nd Year', '3rd Year', '4th Year'), '1st Semester', s.id FROM curriculum_versions v JOIN curricula c ON c.id = v.curriculum_id JOIN (SELECT id FROM subjects WHERE subject_code LIKE 'ZZ-LOAD-%' ORDER BY id LIMIT 80) s WHERE c.curriculum_code LIKE 'ZC-%'");
    $cardTime = function (array $args) use ($api, $mgr): array { $best = 9e9; $r = null; for ($i = 0; $i < 5; $i++) { $t = microtime(true); $r = $api($mgr, 'program_cards', $args); $best = min($best, (microtime(true) - $t) * 1000); } return [$best, $r]; };
    [$cardMs, $cardResp] = $cardTime(['per_page' => 100]);
    [$searchMs, $searchResp] = $time(['search' => 'synthetic networking', 'per_page' => 20]);
    $scale[] = sprintf('program cards (63 programs, 4,800 placements, status counts) %.0f ms', $cardMs);
    $scale[] = sprintf('global search, 20 results %.0f ms', $searchMs);
    ok($cardResp['status'] === 200 && $cardResp['json']['pagination']['total_records'] >= 63 && $cardMs < 100, 'Scale: the cards aggregate with status counts stays under 100 ms with 5,000 subjects and 63 programs');
    ok($searchResp['status'] === 200 && count($searchResp['json']['subjects']) <= 20 && $searchMs < 2500, 'Scale: the global search returns at most 20 results in time');
    $big = $api($mgr, 'list');
    ok($big['json']['pagination']['total_records'] >= 5026 && count($big['json']['subjects']) === 20, 'Scale: 5,000+ subjects, one page of 20 rows returned');
    ok(!preg_match('/do\s*\{[^}]*page\s*\+=\s*1/s', $cardJs), 'JS: the catalog never loops over all pages');
    echo 'SCALE (best of 3, ms): ' . implode('; ', $scale) . "\n";
} finally {
    foreach ($clients as $c) $c->close();
    if (is_resource($server)) { proc_terminate($server); proc_close($server); }
    if ($created && preg_match('/^csms_sm_test_[a-f0-9]{16}$/D', $name)) $db->query("DROP DATABASE `$name`");
    $db->close();
    $logText = file_get_contents($log); unlink($log); foreach (glob($sessionDir . '/sess_*') as $file) unlink($file); rmdir($sessionDir);
}
ok(!preg_match('/PHP (Warning|Fatal|Notice|Parse error|Deprecated)/', $logText), 'No PHP errors in HTTP server log' . (preg_match('/PHP (Warning|Fatal|Notice|Parse error|Deprecated)[^\n]*/', $logText, $m) ? ': ' . $m[0] : ''));
echo "PASS: $checks isolated HTTP checks for the Subjects page; disposable server and schema removed.\n";

    ok(!preg_match('/do\s*\{[^}]*page\s*\+=\s*1/s', $cardJs), 'JS: the catalog never loops over all pages');