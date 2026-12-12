<?php
// Edit details (curriculum and version details, each with its own lock; the separate update actions too) over real HTTP. sms_db_uitest only (seeded users from .env.uitest).
// Creates temporary curricula, versions, placements, review events and audit rows, and removes them all again.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
// Notifications this test causes (migration 037) are removed at the end.
$notificationStart = (int)$db->query('SELECT COALESCE(MAX(id), 0) FROM notifications')->fetch_row()[0];
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', $line, $m)) $creds[$m[1]] = $m[2];
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
$programA = (int)$one("SELECT id FROM academic_programs WHERE program_code='UITEST-PA'");
$programB = (int)$one("SELECT id FROM academic_programs WHERE program_code='UITEST-PB'");
$subject = (int)$one('SELECT id FROM subjects WHERE record_source IS NULL ORDER BY id LIMIT 1');
if (!$programA || !$programB || !$subject) { fwrite(STDERR, "Run tools/uitest/builder-fixtures.php first.\n"); exit(1); }

$port = 8096;
$log = tempnam(sys_get_temp_dir(), 'det');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false';
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class DetailsClient {
    private array $cookies = []; public string $csrf = '';
    public function __construct(private int $port) {}
    public function req(string $path, ?array $post = null): array {
        $headers = []; if ($this->cookies) $headers[] = 'Cookie: ' . http_build_query($this->cookies, '', '; ');
        $opts = ['ignore_errors' => true, 'follow_location' => 0, 'method' => $post === null ? 'GET' : 'POST'];
        if ($post !== null) { $headers[] = 'Content-Type: application/x-www-form-urlencoded'; $opts['content'] = http_build_query($post); }
        $opts['header'] = implode("\r\n", $headers);
        $body = (string)file_get_contents("http://127.0.0.1:{$this->port}/$path", false, stream_context_create(['http' => $opts]));
        $status = 0;
        foreach ($http_response_header as $h) {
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
$capi = 'modules/curriculum/http/curriculum_actions.php';
$vapi = 'modules/curriculum/http/version_actions.php';
$rapi = 'modules/curriculum/http/review_actions.php';
$auditStart = (int)$one('SELECT COALESCE(MAX(id), 0) FROM audit_logs');
$curricula = [];
$suffix = substr((string)time(), -6);
$insert = static function (string $sql) use ($db): int { $db->query($sql); return (int)$db->insert_id; };
// One temporary curriculum with versions given as [label, status, review_status, record_source|null].
$fixture = static function (string $code, int $program, array $versions) use ($insert, &$curricula, $db): array {
    $c = $insert("INSERT INTO curricula (curriculum_code, curriculum_name, academic_program_id) VALUES ('$code', '$code name', $program)");
    $curricula[] = $c;
    $ids = [];
    foreach ($versions as [$label, $status, $review, $source]) {
        $role = $source === null ? 'unclassified' : 'reference';
        $src = $source === null ? 'NULL' : "'" . $db->real_escape_string($source) . "'";
        $ids[] = $insert("INSERT INTO curriculum_versions (curriculum_id, version_label, status, version_role, review_status, record_source) VALUES ($c, '$label', '$status', '$role', '$review', $src)");
    }
    return [$c, $ids];
};

try {
    $who = [];
    foreach (['superadmin', 'admin', 'staff', 'acadoffice', 'acadfaculty'] as $key) {
        $c = new DetailsClient($port); $c->req('auth/signin.php');
        $up = strtoupper($key);
        [$s] = $c->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $c->csrf]);
        if ($s !== 200) throw new RuntimeException("login $key");
        $c->req('modules/curriculum/pages/curriculum_builder.php');   // a page carries the CSRF token
        $who[$key] = $c;
    }
    $token = static fn(DetailsClient $c, string $kind, int $id): string => (string)($c->req(($kind === 'curriculum' ? $capi : $vapi) . "?action=get&id=$id")[2][$kind]['edit_token'] ?? '');
    $editVersion = static fn(DetailsClient $c, int $id, array $fields, ?string $tok = null) => $c->post($vapi, ['action' => 'update', 'id' => $id, 'edit_token' => $tok ?? $token($c, 'version', $id)] + $fields);
    $editCurriculum = static fn(DetailsClient $c, int $id, array $fields, ?string $tok = null) => $c->post($capi, ['action' => 'update', 'id' => $id, 'edit_token' => $tok ?? $token($c, 'curriculum', $id)] + $fields);
    $history = static fn(int $version): array => $who['staff']->req("$rapi?action=history&curriculum_version_id=$version")[2]['events'] ?? [];
    $versionLocked = "This version is in review, approved or archived and can't be changed.";
    $curriculumLocked = static fn(string $why): string => "Version $why, so this curriculum's details can't be changed. Create a new curriculum to make changes.";
    $stale = 'This was changed by someone else. Reload and try again.';

    // 1. All Draft: Staff renames a version and the curriculum; audit (old and new per field) and a history line on each version.
    [$c1, [$v1, $v2]] = $fixture("DT1-$suffix", $programA, [['DT v1', 'draft', 'not_started', null], ['DT v2', 'draft', 'draft', null]]);
    $db->query("INSERT INTO curriculum_version_subjects (curriculum_version_id, subject_id, year_level, semester) VALUES ($v1, $subject, '1st Year', '1st Semester')");
    $r = $editVersion($who['staff'], $v1, ['version_label' => '  DT v1 Revised  ', 'effective_academic_year' => '2027-2028', 'description' => 'Notes']);
    $check($r[0] === 200 && $one("SELECT version_label FROM curriculum_versions WHERE id=$v1") === 'DT v1 Revised', 'Staff saves Draft version details (trimmed)');
    $audit = json_decode((string)$one("SELECT metadata_json FROM audit_logs WHERE id > $auditStart AND action='CURRICULUM_VERSION_RENAME' AND entity_id=$v1 ORDER BY id DESC LIMIT 1"), true);
    $check(($audit['changes']['version_label'] ?? null) === ['old' => 'DT v1', 'new' => 'DT v1 Revised'] && isset($audit['changes']['effective_academic_year'], $audit['changes']['description']), 'the audit entry has old and new values per changed field');
    $line = $history($v1)[0] ?? [];
    $check(($line['details_change'] ?? false) === true && str_starts_with((string)$line['comments'], 'Version details changed by ') && str_contains((string)$line['comments'], '(Staff)') && str_contains((string)$line['comments'], 'Name: DT v1 → DT v1 Revised'), 'the version gets a Review history line naming the user and role');
    $r = $editCurriculum($who['staff'], $c1, ['curriculum_code' => "DT1-$suffix", 'curriculum_name' => 'DT renamed']);
    $check($r[0] === 200 && ($r[2]['curriculum']['curriculum_name'] ?? '') === 'DT renamed', 'Staff renames a curriculum whose versions are all Draft');
    $text = "Curriculum renamed by ";
    $check(str_starts_with((string)($history($v1)[0]['comments'] ?? ''), $text) && str_starts_with((string)($history($v2)[0]['comments'] ?? ''), $text) && str_contains((string)$history($v2)[0]['comments'], "DT1-$suffix name → DT renamed"), 'a curriculum rename adds a history line to each of its versions');
    $check((int)$one("SELECT COUNT(*) FROM audit_logs WHERE id > $auditStart AND action='CURRICULUM_UPDATE' AND entity_id=$c1 AND JSON_EXTRACT(metadata_json, '$.changes.curriculum_name.new')='DT renamed'") === 1, 'the curriculum rename is audited with old and new values');
    $check((int)$one("SELECT academic_program_id FROM curricula WHERE id=$c1") === $programA, 'the program is not a detail and stays');

    // 2. Stale form: a token from before another change is refused.
    $old = $token($who['staff'], 'curriculum', $c1);
    $check($editCurriculum($who['admin'], $c1, ['curriculum_code' => "DT1-$suffix", 'curriculum_name' => 'DT by admin'])[0] === 200, 'Admin saves curriculum details');
    $r = $editCurriculum($who['staff'], $c1, ['curriculum_code' => "DT1-$suffix", 'curriculum_name' => 'DT stale'], $old);
    $check($r[0] === 409 && ($r[2]['message'] ?? '') === $stale && $one("SELECT curriculum_name FROM curricula WHERE id=$c1") === 'DT by admin', 'a stale curriculum form is refused (409)');
    $oldV = $token($who['staff'], 'version', $v2);
    $editVersion($who['admin'], $v2, ['version_label' => 'DT v2 admin']);
    $check($editVersion($who['staff'], $v2, ['version_label' => 'DT v2 stale'], $oldV)[0] === 409, 'a stale version form is refused (409)');
    $check($who['staff']->post($vapi, ['action' => 'update', 'id' => $v2, 'version_label' => 'No token'])[0] === 409, 'a form without a token is refused');

    // 3. Validation: required, max length, code unique in the program (case-insensitive); another program's code (global UNIQUE index).
    [$c2] = $fixture("DT2-$suffix", $programA, [['DT2 v1', 'draft', 'not_started', null]]);
    [$c3] = $fixture("DT3-$suffix", $programB, [['DT3 v1', 'draft', 'not_started', null]]);
    $check($editCurriculum($who['staff'], $c1, ['curriculum_code' => '  ', 'curriculum_name' => 'x'])[0] === 422 && $editCurriculum($who['staff'], $c1, ['curriculum_code' => 'x', 'curriculum_name' => ''])[0] === 422, 'code and name are required');
    $check($editCurriculum($who['staff'], $c1, ['curriculum_code' => str_repeat('x', 81), 'curriculum_name' => 'x'])[0] === 422, 'the code keeps the create max length (80)');
    $r = $editCurriculum($who['staff'], $c1, ['curriculum_code' => strtolower("DT2-$suffix"), 'curriculum_name' => 'x']);
    $check($r[0] === 422 && ($r[2]['message'] ?? '') === 'Another curriculum of UITEST-PA already uses this code.', 'a duplicate code in the same program is refused (422, case-insensitive)');
    $r = $editCurriculum($who['staff'], $c1, ['curriculum_code' => "DT3-$suffix", 'curriculum_name' => 'x']);
    $check($r[0] === 422 && str_contains((string)($r[2]['message'] ?? ''), 'UITEST-PB'), "another program's code is refused too (global UNIQUE index, migration 004)");
    $check($editVersion($who['staff'], $v1, ['version_label' => 'DT v2 admin'])[0] === 422, 'a duplicate version name in the curriculum is refused');

    // 4. Acad Office and Faculty: 403 on direct POST.
    foreach (['acadoffice', 'acadfaculty'] as $role) {
        $check($who[$role]->post($capi, ['action' => 'update', 'id' => $c1, 'curriculum_code' => 'x', 'curriculum_name' => 'x', 'edit_token' => 'x'])[0] === 403
            && $who[$role]->post($vapi, ['action' => 'update', 'id' => $v1, 'version_label' => 'x', 'edit_token' => 'x'])[0] === 403, "$role gets 403 on both direct POSTs");
    }

    // 5. Submit (In review): both blocked, and the summary tells the menu why.
    $check($who['staff']->post($rapi, ['action' => 'submit', 'curriculum_version_id' => $v1, 'comment' => ''])[0] === 200, 'Staff submits v1');
    $r = $editVersion($who['staff'], $v1, ['version_label' => 'In review']);
    $check($r[0] === 409 && ($r[2]['message'] ?? '') === $versionLocked, 'a version in review is blocked (409)');
    $r = $editCurriculum($who['staff'], $c1, ['curriculum_code' => "DT1-$suffix", 'curriculum_name' => 'In review']);
    $check($r[0] === 409 && ($r[2]['message'] ?? '') === $curriculumLocked('DT v1 Revised is in review'), 'its curriculum is blocked (409), naming the version and why');
    $summary = $who['staff']->req("$vapi?action=builder_summary&curriculum_version_id=$v1")[2]['summary']['details'] ?? [];
    $check(($summary['version_blocker'] ?? '') === $versionLocked && ($summary['curriculum_blocker'] ?? '') === $curriculumLocked('DT v1 Revised is in review'), 'builder_summary carries both reasons for the disabled menu items');

    // 6. Returned: the version can be edited again; the change is marked "Changed since return".
    $check($who['acadoffice']->post($rapi, ['action' => 'decide', 'curriculum_version_id' => $v1, 'decision' => 'return', 'reason' => 'Fix the name'])[0] === 200, 'Acad Office returns v1');
    $check($editVersion($who['staff'], $v1, ['version_label' => 'DT v1 Fixed', 'effective_academic_year' => '2027-2028', 'description' => 'Notes'])[0] === 200, 'a Returned version can be renamed');
    $events = $history($v1);
    $check(($events[0]['changed_since_return'] ?? false) === true && !array_filter(array_slice($events, 1), static fn($e) => $e['changed_since_return']), 'only the change after the return is marked "Changed since return"');

    // 7. Approved, archived approved and Active versions block the curriculum for Staff, Admin and Super Admin.
    $why = ['Approved' => 'a is approved', 'archived approved' => 'a was approved (now archived)', 'Active' => 'a is active'];
    $blocked = [
        'Approved' => $fixture("DT4-$suffix", $programA, [['a', 'draft', 'approved', null], ['b', 'draft', 'not_started', null]]),
        'archived approved' => $fixture("DT5-$suffix", $programA, [['a', 'archived', 'approved', null], ['b', 'draft', 'not_started', null]]),
        'Active' => $fixture("DT6-$suffix", $programA, [['a', 'active', 'not_started', null], ['b', 'draft', 'not_started', null]]),
    ];
    foreach ($blocked as $label => [$cid, $vids]) {
        foreach (['staff', 'admin', 'superadmin'] as $role) {
            $r = $editCurriculum($who[$role], $cid, ['curriculum_code' => "X$cid", 'curriculum_name' => 'x']);
            $check($r[0] === 409 && ($r[2]['message'] ?? '') === $curriculumLocked($why[$label]), "$label version: $role cannot change the curriculum");
        }
        $check($editVersion($who['staff'], $vids[1], ['version_label' => 'b2'])[0] === 200, "$label version: its Draft sibling can still be renamed");
    }
    $check($editVersion($who['superadmin'], $blocked['Approved'][1][0], ['version_label' => 'x'])[0] === 409 && $editVersion($who['staff'], $blocked['archived approved'][1][0], ['version_label' => 'x'])[0] === 409, 'approved and archived versions are blocked');

    // 8. The CHED sample (record_source set): the sample version is never editable, but it does not freeze its curriculum.
    [$c7, [$v7draft, $v7]] = $fixture("DT7-$suffix", $programA, [['DT7 draft', 'draft', 'draft', null], ['sample', 'archived', 'not_started', 'cmo25_sample']]);
    foreach (['staff', 'superadmin'] as $role) {
        $check($editVersion($who[$role], $v7, ['version_label' => 'x'])[0] === 409, "$role cannot change the CHED sample version");
    }
    $summary = $who['staff']->req("$vapi?action=builder_summary&curriculum_version_id=$v7draft")[2]['summary']['details'] ?? [];
    $check(array_key_exists('curriculum_blocker', $summary) && $summary['curriculum_blocker'] === null, 'a draft curriculum holding the CHED sample: the curriculum part of Edit details is enabled');
    $check($editCurriculum($who['staff'], $c7, ['curriculum_code' => "DT7-$suffix", 'curriculum_name' => 'DT7 renamed'])[0] === 200, 'a draft curriculum holding the CHED sample can be renamed');
    $db->query("UPDATE curriculum_versions SET review_status='approved' WHERE id=$v7draft");
    $r = $editCurriculum($who['staff'], $c7, ['curriculum_code' => "DT7-$suffix", 'curriculum_name' => 'x']);
    $check($r[0] === 409 && ($r[2]['message'] ?? '') === $curriculumLocked('DT7 draft is approved'), 'once its BCP version is approved, the 409 names that version, not the sample');

    // 9. Edit details (one form): curriculum code/name and the selected version's details in one save, each part with its own lock.
    [$c9, [$v9a, $v9b]] = $fixture("DT9-$suffix", $programA, [['DT9 a', 'draft', 'draft', null], ['DT9 b', 'draft', 'not_started', null]]);
    $form = static fn(int $v): array => $who['staff']->req("$vapi?action=details&curriculum_version_id=$v")[2]['details'] ?? [];
    $f = $form($v9a);
    $check(array_key_exists('blocker', $f['curriculum'] ?? []) && $f['curriculum']['blocker'] === null && array_key_exists('blocker', $f['version'] ?? []) && $f['version']['blocker'] === null && str_starts_with((string)($f['program'] ?? ''), 'UITEST-PA · '), 'details form: both parts editable, program shown as text');
    $save = static fn(DetailsClient $c, int $v, array $fields): array => $c->post($vapi, ['action' => 'update_details', 'curriculum_version_id' => $v] + $fields);
    $tokens = static fn(array $f): array => ['curriculum_edit_token' => $f['curriculum']['edit_token'], 'version_edit_token' => $f['version']['edit_token']];
    $r = $save($who['staff'], $v9a, ['curriculum_code' => "DT9-$suffix", 'curriculum_name' => 'DT9 renamed', 'version_label' => 'DT9 a2', 'effective_academic_year' => '2027-2028', 'description' => ''] + $tokens($f));
    $check($r[0] === 200 && $one("SELECT curriculum_name FROM curricula WHERE id=$c9") === 'DT9 renamed' && $one("SELECT version_label FROM curriculum_versions WHERE id=$v9a") === 'DT9 a2', 'one save changes the curriculum and the version');
    $check((int)$one("SELECT COUNT(*) FROM curriculum_version_review_events WHERE curriculum_version_id=$v9a AND action='comment'") === 2 && (int)$one("SELECT COUNT(*) FROM curriculum_version_review_events WHERE curriculum_version_id=$v9b AND action='comment'") === 1, 'same Review history lines as the two separate saves');
    // All or nothing: a duplicate version name refuses the whole save, the curriculum part too.
    $f = $form($v9a);
    $r = $save($who['staff'], $v9a, ['curriculum_code' => "DT9-$suffix", 'curriculum_name' => 'Not saved', 'version_label' => 'DT9 b'] + $tokens($f));
    $check($r[0] === 422 && $one("SELECT curriculum_name FROM curricula WHERE id=$c9") === 'DT9 renamed', 'one transaction: a refused version name saves nothing');
    $r = $save($who['staff'], $v9a, ['curriculum_code' => "DT9-$suffix", 'curriculum_name' => 'x', 'curriculum_edit_token' => 'stale', 'version_label' => 'DT9 a2', 'version_edit_token' => $f['version']['edit_token']]);
    $check($r[0] === 409 && ($r[2]['message'] ?? '') === $stale, 'stale curriculum form: 409, nothing saved');
    foreach (['academic_program_id' => $programA, 'copy_from_version_id' => $v9b] as $field => $value) {
        $check($save($who['staff'], $v9a, ['curriculum_code' => "DT9-$suffix", 'curriculum_name' => 'x', $field => $value] + $tokens($f))[0] === 422, "$field is refused by Edit details");
    }
    // Per-field locks: v9b In review freezes the curriculum; v9a (Draft) keeps its version fields.
    $db->query("UPDATE curriculum_versions SET review_status='under_review' WHERE id=$v9b");
    $f = $form($v9a);
    $check(str_contains((string)$f['curriculum']['blocker'], 'DT9 b is in review') && $f['version']['blocker'] === null, 'In-review sibling: curriculum part locked with its reason, version part editable');
    $check($save($who['staff'], $v9a, ['version_label' => 'DT9 a3', 'version_edit_token' => $f['version']['edit_token']])[0] === 200 && $one("SELECT version_label FROM curriculum_versions WHERE id=$v9a") === 'DT9 a3', 'the unlocked part still saves');
    $f = $form($v9a);
    $r = $save($who['staff'], $v9a, ['curriculum_code' => "DT9-$suffix", 'curriculum_name' => 'x', 'curriculum_edit_token' => $f['curriculum']['edit_token']]);
    $check($r[0] === 409 && str_contains($r[2]['message'] ?? '', 'DT9 b is in review'), 'sending a locked part is refused with its reason');
    $f = $form($v9b);
    $check($f['curriculum']['blocker'] !== null && $f['version']['blocker'] === $versionLocked, 'an In-review version: both parts locked (the menu item is disabled)');
    $summary = $who['staff']->req("$vapi?action=builder_summary&curriculum_version_id=$v9b")[2]['summary']['details'] ?? [];
    $check(($summary['version_blocker'] ?? '') === $versionLocked && str_contains((string)($summary['curriculum_blocker'] ?? ''), 'is in review'), 'builder_summary carries both reasons for the tooltip');
} finally {
    $db->query("DELETE FROM notifications WHERE id > $notificationStart");
    if ($curricula) {
        $in = implode(',', $curricula);
        $versions = "SELECT id FROM curriculum_versions WHERE curriculum_id IN ($in)";
        $db->query("DELETE FROM curriculum_version_review_events WHERE curriculum_version_id IN ($versions)");
        $db->query("DELETE FROM curriculum_version_subjects WHERE curriculum_version_id IN ($versions)");
        $db->query("DELETE FROM audit_logs WHERE id > $auditStart AND ((entity_type='curriculum' AND entity_id IN ($in)) OR (entity_type='curriculum_version' AND entity_id IN ($versions)))");
        $db->query("DELETE FROM curriculum_versions WHERE curriculum_id IN ($in)");
        $db->query("DELETE FROM curricula WHERE id IN ($in)");
    }
    proc_terminate($server);
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks checks\n";
exit($failures ? 1 : 0);
