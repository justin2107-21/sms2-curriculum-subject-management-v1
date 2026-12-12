<?php
// Curriculum Builder workspace over real HTTP. sms_db_uitest only, with the scenario from tools/uitest/builder-fixtures.php.
// Creates only disposable rule rows, which it removes again.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', $line, $m)) $creds[$m[1]] = $m[2];
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
$id = static fn(string $label): int => (int)$one("SELECT id FROM curriculum_versions WHERE version_label='$label'");
$ref = $id('UITEST-REF'); $rev = $id('UITEST-REV'); $review = $id('UITEST-REVIEW'); $plain = $id('UITEST-B'); $active = $id('UITEST-C');
if (!$ref || !$rev || !$review) { fwrite(STDERR, "Run tools/uitest/builder-fixtures.php first (on a freshly rebuilt test database).\n"); exit(1); }

$port = 8095;
$log = tempnam(sys_get_temp_dir(), 'bld');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false';
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class BuilderClient {
    private array $cookies = []; public string $csrf = ''; public string $location = '';
    public function __construct(private int $port) {}
    public function req(string $path, ?array $post = null): array {
        $headers = []; if ($this->cookies) $headers[] = 'Cookie: ' . http_build_query($this->cookies, '', '; ');
        $opts = ['ignore_errors' => true, 'follow_location' => 0, 'method' => $post === null ? 'GET' : 'POST'];
        if ($post !== null) { $headers[] = 'Content-Type: application/x-www-form-urlencoded'; $opts['content'] = http_build_query($post); }
        $opts['header'] = implode("\r\n", $headers);
        $body = (string)file_get_contents("http://127.0.0.1:{$this->port}/$path", false, stream_context_create(['http' => $opts]));
        $status = 0; $this->location = '';
        foreach ($http_response_header as $h) {
            if (preg_match('/^Location: (.*)$/i', $h, $m)) $this->location = trim($m[1]);
            if (preg_match('#^HTTP/\S+ (\d+)#', $h, $m)) $status = (int)$m[1];
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $h, $m)) $this->cookies[$m[1]] = urldecode($m[2]);
        }
        if (preg_match('/name="csrf-token" content="([^"]+)"/', $body, $m)) $this->csrf = $m[1];
        return [$status, $body, json_decode($body, true)];
    }
    public function post(string $path, array $data): array { return $this->req($path, $data + ['_csrf_token' => $this->csrf]); }
}
$failures = 0; $checks = 0;
$check = static function (bool $ok, string $label) use (&$failures, &$checks): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$page = 'modules/curriculum/pages/curriculum_builder.php';
$vapi = 'modules/curriculum/http/version_actions.php';
$ruleIds = [];
try {
    $who = [];
    foreach (['superadmin', 'admin', 'staff', 'acadoffice', 'acadfaculty'] as $key) {
        $c = new BuilderClient($port); $c->req('auth/signin.php');
        $up = strtoupper($key);
        [$s] = $c->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $c->csrf]);
        if ($s !== 200) throw new RuntimeException("login $key");
        $who[$key] = $c;
    }
    $flags = [
        'superadmin' => ['submit' => 0, 'decide' => 0, 'attach' => 1, 'edit-plan' => 1, 'create-curriculum' => 1],
        'admin' => ['submit' => 0, 'decide' => 0, 'attach' => 0, 'edit-plan' => 1, 'create-curriculum' => 1],
        'staff' => ['submit' => 1, 'decide' => 0, 'attach' => 1, 'edit-plan' => 1, 'create-curriculum' => 1],
        'acadoffice' => ['submit' => 0, 'decide' => 1, 'attach' => 0, 'edit-plan' => 0, 'create-curriculum' => 0],
        'acadfaculty' => ['submit' => 0, 'decide' => 0, 'attach' => 0, 'edit-plan' => 0, 'create-curriculum' => 0],
    ];
    foreach ($who as $key => $c) {
        [$status, $body] = $c->req($page);
        $check($status === 200 && str_contains($body, 'id="builderRoot"') && !str_contains($body, 'id="versionWorkspace"'), "$key opens the Builder page without a redirect");
        $check($c->req("$page?program_id=1&curriculum_id=1&version_id=$rev")[0] === 200, "$key opens the Builder with context in the address");
        foreach ($flags[$key] as $name => $expected) $check(str_contains($body, 'data-can-' . $name . '="' . $expected . '"'), "$key flag $name = $expected");
        // Direct approval: no classify / revision dialog, flag or Path to approval panel for anyone (the endpoints stay, unused).
        $check(!str_contains($body, 'id="builderClassifyModal"') && !str_contains($body, 'id="builderCloneModal"') && !str_contains($body, 'id="builderPath"') && !str_contains($body, 'data-can-classify') && !str_contains($body, 'data-can-clone'), "$key gets no classify / revision UI");
        $check(str_contains($body, 'id="builderAttachModal"') === (bool)$flags[$key]['attach'], "$key gets the optional Attach dialog only with the permission");
        // Edit details is its own dialog (code, name, version details only); New curriculum keeps Program, Version name and Copy subjects from.
        $editDialog = preg_match('#<div class="curriculum-modal" id="builderDetailsModal".*?</section>#s', $body, $m) ? $m[0] : '';
        $check(($editDialog !== '') === (bool)$flags[$key]['edit-plan'] && ($editDialog === '' || (str_contains($editDialog, 'name="curriculum_code"') && str_contains($editDialog, 'name="version_label"')
            && !str_contains($editDialog, 'academic_program_id') && !str_contains($editDialog, 'copy_from_version_id'))), "$key: Edit details dialog without Program or Copy subjects from");
        if ($flags[$key]['create-curriculum']) $check(str_contains($body, '<span>Version name <strong>*</strong></span><input name="first_version_label"') && !str_contains($body, 'First version name')
            && str_contains($body, 'name="copy_from_version_id"') && str_contains($body, 'The curriculum starts with this version as a Draft.'), "$key: New curriculum asks for the Version name");
        if ($flags[$key]['edit-plan']) $check(str_contains($body, 'id="builderAddAll"') && str_contains($body, 'id="builderAddShowPlaced"') && str_contains($body, 'id="builderAddTotal" aria-live="polite">Selected: 0 subjects'), "$key: Add subjects has Select all shown, the already-placed toggle and the Selected footer");
        if ($flags[$key]['edit-plan']) $check(str_contains($body, '<label class="form-field builder-add-search"><span class="sr-only">Search code or title</span><input type="search" id="builderAddSearch"'), "$key: Add subjects search uses the shared form-field control");
    }
    // Every search box inside a modal uses the shared form-field control, with no one-off input styling.
    $root = __DIR__ . '/../';
    $src = static fn(string $p): string => (string)file_get_contents($root . $p);
    $check(str_contains($src('modules/curriculum/pages/electives_manager.php'), '<div class="form-field"><div class="record-autocomplete"><input type="search" id="subjectSearch"')
        && str_contains($src('modules/curriculum/pages/subject_equivalency.php'), '<span class="form-field"><span class="record-autocomplete" id="subject<?= $side ?>Pick"><input type="search"')
        && substr_count($src('modules/curriculum/pages/subject_history_view.php'), '<label class="form-field usage-search"><span class="sr-only">') === 2
        && !preg_match('/input\[type="search"\] \{[^}]*border/', $src('modules/curriculum/assets/subject-equivalency.css'))
        && !preg_match('/\.usage-search\{[^}]*border/', $src('css/csms-components.css'))
        && !str_contains($src('modules/curriculum/assets/builder-workspace.css'), '.builder-add-search input'), 'Modal searches (Add subjects, Electives pool, Equivalency pickers, Subject history) use the shared form-field control');
    $addJs = $src('modules/curriculum/assets/builder-workspace.js');
    $check(str_contains($addJs, "'<div class=\"csms-empty\">' + empty + '</div>'") && str_contains($addJs, 'all.disabled = !boxes.length'), 'JS: Add subjects empty state uses csms-empty; Select all shown is disabled when nothing is selectable');
    foreach ($who as $key => $c) $check(str_contains($c->req($page)[1], 'id="builderCurriculumForm"') === (bool)$flags[$key]['edit-plan'], "$key gets the curriculum dialog only when it may create or edit its details");
    $builderJs = (string)file_get_contents(__DIR__ . '/../modules/curriculum/assets/builder-workspace.js');
    $check(str_contains($builderJs, "footer: can.createCurriculum ? { label: '+ New curriculum'") && str_contains($builderJs, "'No curriculum for ' + program.program_code + ' yet.'") && str_contains($builderJs, 'cascade.setContext([program, record, record.first_version]);'), 'JS: + New curriculum at the foot of the Curriculum list, the empty state, and the switch without a reload');
    $check(str_contains($builderJs, "Math.max.apply(null, years) + 1 : new Date().getFullYear()") && str_contains($builderJs, "{ code: code + '-' + year, name: code + ' ' + year }"), 'JS: New curriculum suggests program code + next start year');
    // Slice 5: the Curricula list is retired; every old address redirects with its context.
    $redirect = static function (BuilderClient $c, string $path): array { $status = $c->req($path)[0]; return [$status, $c->location]; };
    $old = 'modules/curriculum/pages/curricula.php';
    foreach (['staff', 'acadoffice'] as $key) {
        $check($redirect($who[$key], $old) === [302, 'curriculum_builder.php'], "$key: the old Curricula address redirects to the Builder");
        $check($redirect($who[$key], "$old?program_id=7") === [302, 'curriculum_builder.php?program_id=7'], "$key: a program address keeps its program");
        $check($redirect($who[$key], "$old?curriculum_id=5&program_id=7&version_id=9") === [302, 'curriculum_builder.php?program_id=7&curriculum_id=5&version_id=9'], "$key: curriculum, program and version are kept");
        $check($redirect($who[$key], "$old?id=5") === [302, 'curriculum_builder.php?curriculum_id=5'], "$key: the old ?id= becomes curriculum_id");
        $check($redirect($who[$key], "$old?program_id=abc&version_id=-1&x=<script>") === [302, 'curriculum_builder.php'], "$key: invalid values are dropped");
    }
    // Sidebar: plain links in the approved order, no Curriculum Builder dropdown. Subjects is merged into Academic Strand/Course Assignment.
    [, $dash] = $who['staff']->req('dashboard/dashboard.php');
    $check(!str_contains($dash, 'data-sidebar-menu-toggle') && !str_contains($dash, 'curricula.php'), 'the sidebar has no dropdowns and no Curricula link');
    $order = ['Dashboard', 'Academic Programs', 'Curriculum Builder', 'Subject Mapping', 'Pre-requisite Configuration', 'Electives Manager', 'Academic Strand/<wbr>Course Assignment', 'Subject Offering History', 'Subject Equivalency Tool', 'Grade Weighting Setup', 'CHED / DepEd Compliance Validator', 'Curriculum Export Tool'];
    $nav = substr($dash, (int)strpos($dash, '<nav class="sidebar-nav"'), 20000);
    $positions = array_map(static fn(string $label) => strpos($nav, '>' . $label . '<'), $order);
    $check(!in_array(false, $positions, true) && $positions === (static function (array $p): array { sort($p); return $p; })($positions), 'the sidebar lists Main, Records and the ten Curriculum modules in order');
    $guest = new BuilderClient($port);
    $check($guest->req($page)[0] !== 200, 'a guest does not get the Builder');
    $check($guest->req("$vapi?action=builder_summary&curriculum_version_id=$rev")[0] === 401, 'a guest gets 401 from builder_summary');

    // builder_summary: figures, target, read scope.
    $sum = static fn(string $who, int $v) => $GLOBALS['who'][$who]->req("$GLOBALS[vapi]?action=builder_summary&curriculum_version_id=$v");
    $units = (float)$one("SELECT COALESCE(SUM(s.units),0) FROM curriculum_version_subjects m JOIN subjects s ON s.id=m.subject_id WHERE m.curriculum_version_id=$rev");
    $count = (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$rev");
    $r = $sum('staff', $rev);
    $check($r[0] === 200 && (float)$r[2]['summary']['placed_units'] === $units && $r[2]['summary']['placements'] === $count, 'summary counts placements and units');
    $check(isset($r[2]['summary']['target']) && abs((float)$r[2]['summary']['target']['value'] - 20) < 0.001 && ($r[2]['summary']['target']['rule_name'] ?? '') === 'UITEST minimum units', 'the program rule is the target');
    $program = (int)$one("SELECT c.academic_program_id FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.id=$rev");
    $curriculum = (int)$one("SELECT curriculum_id FROM curriculum_versions WHERE id=$rev");
    $source = (int)$one('SELECT id FROM compliance_references LIMIT 1');
    $db->query("INSERT INTO compliance_rules(compliance_reference_id,rule_name,rule_type,numeric_value,academic_program_id,curriculum_id,technical_status) VALUES($source,'curriculum rule','MIN_TOTAL_UNITS',30,NULL,$curriculum,'active')");
    $ruleIds[] = (int)$db->insert_id;
    $check(abs((float)($sum('staff', $rev)[2]['summary']['target']['value'] ?? 0) - 30) < 0.001, "the curriculum's own rule beats the program's");
    $db->query("INSERT INTO compliance_rules(compliance_reference_id,rule_name,rule_type,numeric_value,academic_program_id,curriculum_id,technical_status) VALUES($source,'inactive rule','MIN_TOTAL_UNITS',99,NULL,$curriculum,'inactive')");
    $ruleIds[] = (int)$db->insert_id;
    $check(abs((float)($sum('staff', $rev)[2]['summary']['target']['value'] ?? 0) - 30) < 0.001, 'an inactive rule is ignored');
    $db->query('DELETE FROM compliance_rules WHERE id IN (' . implode(',', $ruleIds) . ')');
    $ruleIds = [];
    $other = (int)$one("SELECT v.id FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE c.academic_program_id<>$program LIMIT 1");
    $noRule = $sum('staff', $other);
    $check($noRule[0] === 200 && array_key_exists('target', $noRule[2]['summary']) && $noRule[2]['summary']['target'] === null, 'no rule means no target');
    $check($sum('acadfaculty', $rev)[0] === 403, 'Faculty cannot read a draft version summary');
    $check($sum('acadfaculty', $active)[0] === 200, 'Faculty reads an active version summary');
    $check($sum('staff', 999999999)[0] === 404, 'a missing version is 404');
    $check($sum('staff', 0)[0] === 422, 'an invalid id is 422');
    $check(!str_contains(json_encode($sum('staff', 999999999)[2]), 'mysqli'), 'refusals do not leak internals');

    // Last content edit: real audit data only. UITEST-REVIEW has no content edits; a placement audit entry on UITEST-REV shows up.
    $noEdit = $sum('staff', $review)[2]['summary'] ?? [];
    $check(array_key_exists('last_edit', $noEdit) && $noEdit['last_edit'] === null, 'a version with no content audit entry reports no last edit');
    $staffId = (int)$one("SELECT id FROM users WHERE username='uitest.staff'");
    $firstPlacement = (int)$one("SELECT id FROM curriculum_version_subjects WHERE curriculum_version_id=$rev LIMIT 1");
    $db->query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,description,metadata_json) VALUES($staffId,'CURRICULUM_SUBJECT_UPDATE','curriculum_version_subject',$firstPlacement,'test','{\"curriculum_version_id\":$rev}')");
    $auditId = (int)$db->insert_id;
    $edit = $sum('staff', $rev)[2]['summary']['last_edit'] ?? null;
    $check($edit !== null && str_contains((string)$edit['by'], 'UI') && $edit['at'] !== '', 'the latest content audit entry gives the last edit');
    $db->query("DELETE FROM audit_logs WHERE id=$auditId");
    $reviewSummary = $sum('staff', $review)[2]['summary'];
    $check(array_key_exists('last_edit', $reviewSummary) && $reviewSummary['last_edit'] === null, 'review events are not content edits');

    // What the header needs from the existing endpoints.
    $hist = $who['staff']->req("modules/curriculum/http/review_actions.php?action=history&curriculum_version_id=$rev");
    $check($hist[0] === 200 && $hist[2]['can_submit'] === true && $hist[2]['can_decide'] === false, 'a not-started revision can be submitted, not decided');
    $hist = $who['acadoffice']->req("modules/curriculum/http/review_actions.php?action=history&curriculum_version_id=$review");
    $check($hist[0] === 200 && $hist[2]['can_decide'] === true && ($hist[2]['events'][0]['action'] ?? '') === 'submit', 'an under-review version can be decided, with its submit event');
    $ws = $who['staff']->req("modules/curriculum/http/version_actions.php?action=get&id=$plain");
    $check($ws[0] === 200, 'Staff reads the unclassified version');
    // Direct approval: an unclassified draft can be submitted as soon as it has a subject placed.
    $plainPlaced = (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$plain");
    $hist = $who['staff']->req("modules/curriculum/http/review_actions.php?action=history&curriculum_version_id=$plain");
    $check($hist[0] === 200 && $hist[2]['can_submit'] === ($plainPlaced > 0) && ($hist[2]['submit_blocker'] === null) === ($plainPlaced > 0), 'an unclassified draft with a subject can be submitted (no classification needed)');
    $hist = $who['staff']->req("modules/curriculum/http/review_actions.php?action=history&curriculum_version_id=$ref");
    $check($hist[0] === 200 && $hist[2]['can_submit'] === false && $hist[2]['submit_blocker'] === 'A protected reference cannot be submitted for review.', 'a reference says why it cannot be submitted');
    $refWs = $who['staff']->req("modules/curriculum/http/version_reference_actions.php?action=workspace&curriculum_version_id=$ref");
    $check($refWs[0] === 200 && isset($refWs[2]['workspace']['academic_program_id']) && $refWs[2]['workspace']['version_role'] === 'reference' && $refWs[2]['workspace']['editable'] === false, 'the workspace carries the program id and says a reference is protected');
    $graph = $who['staff']->req("modules/curriculum/http/requirement_actions.php?action=workspace&curriculum_version_id=$rev");
    $check($graph[0] === 200 && count($graph[2]['review']['sequencing']) === 1, 'the prerequisite review reports the one scenario conflict');
    $check($who['acadfaculty']->req("modules/curriculum/http/requirement_actions.php?action=workspace&curriculum_version_id=$rev")[0] === 403, 'Faculty cannot read prerequisite data of a draft');

    // Existing rules still hold from this page's point of view.
    $check($who['staff']->post('modules/curriculum/http/review_actions.php', ['action' => 'submit', 'curriculum_version_id' => $ref])[0] === 409, 'a reference cannot be submitted');
    $check($who['acadoffice']->post('modules/curriculum/http/review_actions.php', ['action' => 'decide', 'decision' => 'approve', 'reason' => '', 'curriculum_version_id' => $review])[0] === 422, 'approving needs a reason');
    $check($who['acadfaculty']->post('modules/curriculum/http/review_actions.php', ['action' => 'submit', 'curriculum_version_id' => $rev])[0] === 403, 'Faculty cannot submit');

    // Attach a supporting document: same rule as editing (Draft or Returned). In review / Approved: 409 with one plain message.
    // UITEST-B's review state is set here and put back; the link rows made here are removed again.
    $rapi = 'modules/curriculum/http/version_reference_actions.php';
    $srcId = (int)$one("SELECT id FROM compliance_references WHERE reference_code='UITEST-SRC'");
    $attachTo = static fn(string $role, int $version, string $purpose = 'institutional_policy') => $GLOBALS['who'][$role]->post($GLOBALS['rapi'], ['action' => 'attach', 'curriculum_version_id' => $version, 'compliance_reference_id' => $GLOBALS['srcId'], 'reference_purpose' => $purpose]);
    $linked = static fn(int $version): int => (int)$one("SELECT COUNT(*) FROM curriculum_version_references WHERE curriculum_version_id=$version");
    $lockedMessage = 'Supporting documents can only be attached while the version is a draft or returned for changes.';
    try {
        foreach (['admin', 'acadoffice', 'acadfaculty'] as $role) {
            $check($attachTo($role, $plain)[0] === 403 && $linked($plain) === 0, "$role (no curriculum.reference.attach) gets 403 and nothing is attached");
        }
        $r = $attachTo('staff', $plain);
        $check($r[0] === 201 && $linked($plain) === 1, 'Staff attaches to a Draft');
        $check(in_array($srcId, array_map('intval', array_column($r[2]['workspace']['references'] ?? [], 'compliance_reference_id')), true), 'the attachment is in the returned workspace');
        $check($attachTo('staff', $plain)[0] === 409, 'the same source for the same purpose twice is refused');
        $db->query("UPDATE curriculum_versions SET review_status='returned' WHERE id=$plain");
        $check($attachTo('superadmin', $plain, 'other')[0] === 201 && $linked($plain) === 2, 'Super Admin attaches to a Returned version');
        foreach (['under_review' => 'In review', 'approved' => 'Approved'] as $state => $label) {
            $db->query("UPDATE curriculum_versions SET review_status='$state' WHERE id=$plain");
            foreach (['staff', 'superadmin'] as $role) {
                $r = $attachTo($role, $plain, 'regulatory');
                $check($r[0] === 409 && ($r[2]['message'] ?? '') === $lockedMessage && $linked($plain) === 2, "$role gets 409 \"$lockedMessage\" on $label");
            }
            $ws = $who['staff']->req("$rapi?action=workspace&curriculum_version_id=$plain");
            $check($ws[0] === 200 && $ws[2]['workspace']['editable'] === false, "the workspace says $label is not editable (no Attach button)");
        }
        $check($attachTo('staff', $review)[0] === 409 && $linked($review) === 0, 'a proposed version In review is refused too');
        $r = $attachTo('staff', $ref);
        $check($r[0] === 409 && ($r[2]['message'] ?? '') !== $lockedMessage && $linked($ref) === 0, 'a protected reference keeps its own refusal');
        // A draft proposed revision of a reference: its own attachment shows after the inherited ones.
        $r = $attachTo('staff', $rev);
        $own = array_values(array_filter($r[2]['workspace']['references'] ?? [], static fn($x) => empty($x['inherited'])));
        $check($r[0] === 201 && $linked($rev) === 1 && count($own) === 1 && (int)$own[0]['compliance_reference_id'] === $srcId, 'a draft proposed revision takes an attachment and shows it');
    } finally {
        $db->query("UPDATE curriculum_versions SET review_status='not_started' WHERE id=$plain");
        $db->query("DELETE FROM curriculum_version_references WHERE curriculum_version_id IN ($plain, $rev, $review, $ref) AND compliance_reference_id=$srcId");
    }

    // Slice 3: plan editing goes through the same endpoints and rules as Subject Mapping.
    $aapi = 'modules/curriculum/http/assignment_actions.php';
    $placementOf = static fn(int $version, string $code): int => (int)$one("SELECT p.id FROM curriculum_version_subjects p JOIN subjects s ON s.id=p.subject_id WHERE p.curriculum_version_id=$version AND s.subject_code='$code'");
    $termOf = static fn(int $placement): string => (string)$one("SELECT CONCAT(year_level,'|',semester) FROM curriculum_version_subjects WHERE id=$placement");
    $free = (int)$one("SELECT s.id FROM subjects s WHERE s.status='active' AND s.id NOT IN (SELECT subject_id FROM curriculum_version_subjects WHERE curriculum_version_id=$rev) ORDER BY s.id LIMIT 1");
    $addBody = ['action' => 'map_subject', 'curriculum_version_id' => $rev, 'academic_program_id' => $program, 'curriculum_id' => $curriculum, 'subject_id' => $free, 'year_level' => '2nd Year', 'semester' => '1st Semester', 'is_required' => '1'];
    $options = $who['staff']->req("$aapi?action=placement_subject_options&curriculum_version_id=$rev&academic_program_id=$program&curriculum_id=$curriculum&page=1&per_page=50&search=&status=");
    $check($options[0] === 200 && !in_array($placementOf($rev, 'GE1'), array_column($options[2]['subjects'], 'id'), true) && !in_array('GE1', array_column($options[2]['subjects'], 'subject_code'), true), 'the subject picker leaves out subjects already placed');
    foreach (['acadoffice', 'acadfaculty'] as $role) {
        $check($who[$role]->post($aapi, $addBody)[0] === 403, "$role cannot add a placement");
        $check($who[$role]->post($aapi, ['action' => 'update_mapping', 'id' => $placementOf($rev, 'GE1'), 'year_level' => '2nd Year', 'semester' => '1st Semester', 'is_required' => '1'])[0] === 403, "$role cannot move a placement");
        $check($who[$role]->post($aapi, ['action' => 'remove', 'id' => $placementOf($rev, 'GE2')])[0] === 403, "$role cannot remove a placement");
    }
    $added = $who['staff']->post($aapi, $addBody);
    $check($added[0] === 201 && (int)($added[2]['assignment']['subject_id'] ?? 0) === $free, 'Staff adds a subject to a term');
    $newId = (int)($added[2]['assignment']['id'] ?? 0);
    $check($who['staff']->post($aapi, $addBody)[0] === 409, 'adding the same subject twice is refused');
    $moved = $who['staff']->post($aapi, ['action' => 'update_mapping', 'id' => $newId, 'year_level' => '3rd Year', 'semester' => '2nd Semester', 'is_required' => '1']);
    $check($moved[0] === 200 && $termOf($newId) === '3rd Year|2nd Semester', 'Staff moves it to another term');
    // Edit placement dialog: the type (Required / Optional) is changed through the same update_mapping action, with its own audit detail.
    $typed = $who['staff']->post($aapi, ['action' => 'update_mapping', 'id' => $newId, 'year_level' => '3rd Year', 'semester' => '2nd Semester', 'is_required' => '0']);
    $check($typed[0] === 200 && (int)$one("SELECT is_required FROM curriculum_version_subjects WHERE id=$newId") === 0 && $termOf($newId) === '3rd Year|2nd Semester', 'Staff changes the type to Optional without moving it');
    $check((int)$one("SELECT COUNT(*) FROM audit_logs WHERE action='CURRICULUM_SUBJECT_UPDATE' AND entity_id=$newId AND metadata_json LIKE '%\"previous_is_required\":1%' AND metadata_json LIKE '%\"is_required\":0%'") >= 1, 'the audit entry records the previous and the new type');
    $badType = $who['staff']->post($aapi, ['action' => 'update_mapping', 'id' => $newId, 'year_level' => '3rd Year', 'semester' => '2nd Semester', 'is_required' => '7']);
    $check($badType[0] === 422 && (int)$one("SELECT is_required FROM curriculum_version_subjects WHERE id=$newId") === 0, 'an invalid type is refused and nothing changes');
    foreach (['acadoffice', 'acadfaculty'] as $role) $check($who[$role]->post($aapi, ['action' => 'update_mapping', 'id' => $newId, 'year_level' => '3rd Year', 'semester' => '2nd Semester', 'is_required' => '1'])[0] === 403 && (int)$one("SELECT is_required FROM curriculum_version_subjects WHERE id=$newId") === 0, "$role cannot change the type");
    $check($who['staff']->post($aapi, ['action' => 'remove', 'id' => $newId])[0] === 200 && (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE id=$newId") === 0, 'Staff removes it');
    // GE4 is the prerequisite of GE1 in the scenario: moving it later is a sequence conflict, with details for the dialog.
    $ge4 = $placementOf($rev, 'GE4');
    $before = $termOf($ge4);
    $refused = $who['staff']->post($aapi, ['action' => 'update_mapping', 'id' => $ge4, 'year_level' => '2nd Year', 'semester' => '1st Semester', 'is_required' => '1']);
    $check($refused[0] === 422 && !empty($refused[2]['validation']['conflicts'][0]['message']) && isset($refused[2]['validation']['conflicts'][0]['prerequisite_code']), 'a move that breaks the sequence is refused with the conflict details');
    $check($termOf($ge4) === $before, 'the refused move changed nothing');
    $linked = $who['staff']->post($aapi, ['action' => 'remove', 'id' => $ge4]);
    $check($linked[0] === 409 && str_contains($linked[2]['message'], 'prerequisite'), 'a subject with prerequisite links cannot be removed, and the reason is given');
    foreach ([$ref => 'a reference', $review => 'a version under review'] as $locked => $label) {
        $code = $one("SELECT s.subject_code FROM curriculum_version_subjects p JOIN subjects s ON s.id=p.subject_id WHERE p.curriculum_version_id=$locked ORDER BY p.id LIMIT 1");
        $lockedId = $placementOf($locked, $code);
        $check($who['staff']->post($aapi, ['action' => 'update_mapping', 'id' => $lockedId, 'year_level' => '4th Year', 'semester' => '2nd Semester', 'is_required' => '1'])[0] === 409, "moving in $label is refused");
        $check($who['staff']->post($aapi, ['action' => 'update_mapping', 'id' => $lockedId, 'year_level' => (string)$one("SELECT year_level FROM curriculum_version_subjects WHERE id=$lockedId"), 'semester' => (string)$one("SELECT semester FROM curriculum_version_subjects WHERE id=$lockedId"), 'is_required' => '0'])[0] === 409, "changing the type in $label is refused");
        $check($who['staff']->post($aapi, ['action' => 'remove', 'id' => $lockedId])[0] === 409, "removing from $label is refused");
    }
    $wsProgram = $who['staff']->req("modules/curriculum/http/version_reference_actions.php?action=workspace&curriculum_version_id=$rev");
    $check(array_key_exists('program_type', $wsProgram[2]['workspace'] ?? []), 'the workspace carries the program type for the term choices');

    // Partial addresses open the newest active version under them (shared working context).
    $partial = $who['staff']->req("modules/curriculum/http/working_context_actions.php?action=read&module=builder&curriculum_id=$curriculum&program_id=$program");
    $check($partial[0] === 200 && ($partial[2]['rule'] ?? '') === 'url' && (string)($partial[2]['context']['curriculum']['id'] ?? '') === (string)$curriculum, 'a curriculum address without a version opens a version of that curriculum');
    $partialProgram = $who['staff']->req("modules/curriculum/http/working_context_actions.php?action=read&module=builder&program_id=$program");
    $check($partialProgram[0] === 200 && ($partialProgram[2]['rule'] ?? '') === 'url' && (string)($partialProgram[2]['context']['program']['id'] ?? '') === (string)$program, 'a program address without a version opens a version under that program');
    $bare = (int)$one("SELECT p.id FROM academic_programs p WHERE p.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM curricula c WHERE c.academic_program_id=p.id) ORDER BY p.id LIMIT 1");
    foreach (['staff' => 'no_curriculum', 'acadoffice' => 'no_curriculum', 'acadfaculty' => 'no_visible_version'] as $role => $rule) {
        $empty = $who[$role]->req("modules/curriculum/http/working_context_actions.php?action=read&module=builder&program_id=$bare");
        $check($bare > 0 && ($empty[2]['rule'] ?? '') === $rule && $empty[2]['context'] === null && (int)($empty[2]['partial']['program']['id'] ?? 0) === $bare && ($empty[2]['partial']['curriculum'] ?? null) === null, "$role: the address of a program without a curriculum stays on that program (empty state)");
    }
    $otherModule = $who['staff']->req("modules/curriculum/http/working_context_actions.php?action=read&module=subject_mapping&program_id=$bare");
    $check(($otherModule[2]['rule'] ?? '') !== 'no_curriculum', 'other modules keep their own fallback');
    $mismatch = $who['staff']->req("modules/curriculum/http/working_context_actions.php?action=read&module=builder&curriculum_id=$curriculum&program_id=999999");
    $check(($mismatch[2]['rule'] ?? '') !== 'url', 'a curriculum that does not belong to the program is not opened');
    $facultyPartial = $who['acadfaculty']->req("modules/curriculum/http/working_context_actions.php?action=read&module=builder&curriculum_id=$curriculum");
    $check(($facultyPartial[2]['rule'] ?? '') === 'url' && (int)($facultyPartial[2]['context']['version']['id'] ?? 0) === $ref, 'Faculty is only offered a version it may read');
    // Slice 4: versions list, new curriculum, new version, renames. Same endpoints and rules as before.
    $capi = 'modules/curriculum/http/curriculum_actions.php';
    $list = $who['staff']->req("$vapi?action=list&curriculum_id=$curriculum&page=1&per_page=50&search=");
    $rows = $list[2]['versions'] ?? [];
    $check($list[0] === 200 && count($rows) >= 4 && isset($rows[0]['version_role'], $rows[0]['review_status'], $rows[0]['status']), 'the version list carries role, review state and status for the drawer');
    $facultyList = $who['acadfaculty']->req("$vapi?action=list&curriculum_id=$curriculum&page=1&per_page=50&search=");
    $check($facultyList[0] === 200 && !in_array('UITEST-REV', array_column($facultyList[2]['versions'], 'version_label'), true), 'Faculty never sees draft versions in the list');
    $code = 'S4' . substr((string)time(), -6);
    $newCurr = ['action' => 'create', 'curriculum_code' => $code, 'curriculum_name' => 'Slice four test', 'academic_program_id' => $program];
    foreach (['acadoffice', 'acadfaculty'] as $role) {
        $check($who[$role]->post($capi, $newCurr)[0] === 403 && $who[$role]->post($capi, $newCurr + ['first_version_label' => 'v1'])[0] === 403, "$role cannot create a curriculum");
    }
    $check((int)$one("SELECT COUNT(*) FROM curricula WHERE curriculum_code='$code'") === 0, 'the refused creates stored nothing');
    // New curriculum in the Builder: the curriculum and its first Draft in one request, both or neither (Staff since migration 035).
    foreach (['', str_repeat('x', 101)] as $badLabel) {
        $check($who['staff']->post($capi, $newCurr + ['first_version_label' => $badLabel])[0] === 422 && (int)$one("SELECT COUNT(*) FROM curricula WHERE curriculum_code='$code'") === 0, 'an invalid first version name creates no curriculum');
    }
    $both = $who['staff']->post($capi, ['curriculum_code' => $code . 'B', 'first_version_label' => 'First draft'] + $newCurr);
    $bothId = (int)($both[2]['curriculum']['id'] ?? 0); $firstId = (int)($both[2]['curriculum']['first_version']['id'] ?? 0);
    try {
        $first = $db->query("SELECT curriculum_id, version_label, status, review_status, created_by FROM curriculum_versions WHERE id=$firstId")->fetch_assoc();
        $check($both[0] === 201 && $bothId > 0 && $first === ['curriculum_id' => (string)$bothId, 'version_label' => 'First draft', 'status' => 'draft', 'review_status' => 'not_started', 'created_by' => (string)$staffId], 'Staff creates a curriculum with its first Draft version in one request');
        $check((int)$one("SELECT COUNT(*) FROM audit_logs WHERE user_id=$staffId AND ((action='CURRICULUM_CREATE' AND entity_id=$bothId) OR (action='CURRICULUM_VERSION_CREATE' AND entity_id=$firstId))") === 2, 'both creates are audited once');
        $opts = $who['staff']->req("$aapi?action=placement_subject_options&curriculum_version_id=$firstId&academic_program_id=$program&curriculum_id=$bothId&page=1&per_page=50&search=&status=");
        $check($opts[0] === 200 && is_array($opts[2]['subjects'] ?? null), 'Add subject works on the new Draft');
    } finally {
        $db->query("DELETE FROM curriculum_versions WHERE curriculum_id=$bothId");
        $db->query("DELETE FROM curricula WHERE id=$bothId");
    }
    $made = $who['admin']->post($capi, $newCurr);
    $newCurrId = (int)($made[2]['curriculum']['id'] ?? 0);
    $check($made[0] === 201 && $newCurrId > 0, 'Admin creates a curriculum under a program');
    try {
        $check($who['admin']->post($capi, $newCurr)[0] === 409, 'a duplicate curriculum code is refused');
        $check($who['admin']->post($capi, ['action' => 'create', 'curriculum_code' => '', 'curriculum_name' => 'x', 'academic_program_id' => $program])[0] === 422, 'an empty curriculum code is refused');
        $token = static fn(BuilderClient $c, string $api, int $id, string $key): string => (string)($c->req("$api?action=get&id=$id")[2][$key]['edit_token'] ?? '');
        $renamed = $who['admin']->post($capi, ['action' => 'update', 'id' => $newCurrId, 'curriculum_code' => $code, 'curriculum_name' => 'Slice four renamed', 'edit_token' => $token($who['admin'], $capi, $newCurrId, 'curriculum')]);
        $check($renamed[0] === 200 && $one("SELECT curriculum_name FROM curricula WHERE id=$newCurrId") === 'Slice four renamed', 'Admin renames the curriculum');
        $check($who['acadoffice']->post($capi, ['action' => 'update', 'id' => $newCurrId, 'curriculum_code' => $code, 'curriculum_name' => 'No', 'academic_program_id' => $program, 'status' => 'active'])[0] === 403, 'Acad Office cannot rename a curriculum');
        foreach (['acadoffice', 'acadfaculty'] as $role) {
            $check($who[$role]->post($vapi, ['action' => 'create', 'curriculum_id' => $newCurrId, 'version_label' => 'V-NO'])[0] === 403, "$role cannot create a version");
        }
        $ver = $who['staff']->post($vapi, ['action' => 'create', 'curriculum_id' => $newCurrId, 'version_label' => 'V1', 'effective_academic_year' => '2027-2028']);
        $verId = (int)($ver[2]['version']['id'] ?? 0);
        $check($ver[0] === 201 && $verId > 0 && ($ver[2]['version']['version_role'] ?? '') === 'unclassified', 'Staff creates a version, unclassified and editable');
        $check($who['staff']->post($vapi, ['action' => 'create', 'curriculum_id' => $newCurrId, 'version_label' => 'V1'])[0] === 409, 'a duplicate version label is refused');
        $check($who['staff']->post($vapi, ['action' => 'update', 'id' => $verId, 'version_label' => 'V1-renamed', 'edit_token' => $token($who['staff'], $vapi, $verId, 'version')])[0] === 200 && $one("SELECT version_label FROM curriculum_versions WHERE id=$verId") === 'V1-renamed', 'Staff renames an editable version');
        $check($one("SELECT effective_academic_year FROM curriculum_versions WHERE id=$verId") === null, 'a details save stores the fields the form sends (no year sent: cleared)');
        $check($who['staff']->post($vapi, ['action' => 'rename', 'id' => $verId, 'version_label' => ''])[0] === 422, 'renaming to an empty label is refused');
        $check($who['acadoffice']->post($vapi, ['action' => 'rename', 'id' => $verId, 'version_label' => 'No'])[0] === 403, 'Acad Office cannot rename a version');
        $check($who['staff']->post($vapi, ['action' => 'rename', 'id' => $ref, 'version_label' => 'Renamed reference'])[0] === 409, 'a protected reference cannot be renamed');
        $check($who['staff']->post($vapi, ['action' => 'rename', 'id' => $review, 'version_label' => 'Renamed in review'])[0] === 409, 'a version under review cannot be renamed');
        $check($who['staff']->post($vapi, ['action' => 'archive', 'id' => $verId])[0] === 400, 'there is still no version archive');
    } finally {
        $db->query("DELETE FROM curriculum_version_review_events WHERE curriculum_version_id IN (SELECT id FROM curriculum_versions WHERE curriculum_id=$newCurrId)");
        $db->query("DELETE FROM curriculum_versions WHERE curriculum_id=$newCurrId");
        $db->query("DELETE FROM curricula WHERE id=$newCurrId");
    }

    // Working context for the new module.
    $ctx = 'modules/curriculum/http/working_context_actions.php';
    $saved = $who['staff']->post($ctx, ['action' => 'save', 'module' => 'builder', 'program_id' => $program, 'curriculum_id' => $curriculum, 'version_id' => $rev]);
    $read = $who['staff']->req("$ctx?action=read&module=builder");
    $check($saved[0] === 200 && $read[0] === 200 && (int)($read[2]['context']['version']['id'] ?? 0) === $rev, 'the Builder saves and restores the working context');
    $check($who['staff']->post($ctx, ['action' => 'save', 'module' => 'nonsense', 'program_id' => $program, 'curriculum_id' => $curriculum, 'version_id' => $rev])[0] === 422, 'an unknown module is refused');
} finally {
    if ($ruleIds) $db->query('DELETE FROM compliance_rules WHERE id IN (' . implode(',', $ruleIds) . ')');
    proc_terminate($server);
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks checks\n";
exit($failures ? 1 : 0);
