<?php
// Curriculum Builder over real HTTP, sms_db_uitest only: separation of duties on review (Super Admin / Admin 403, Staff submits,
// Acad Office decides), "Add subjects" (several into one term, one transaction, one audit entry, all or nothing) and
// New curriculum "Copy subjects from" (placements copied; unassigned subjects skipped and named). Removes what it creates.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
if ((string)$db->query('SELECT DATABASE()')->fetch_row()[0] !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: not sms_db_uitest\n"); exit(1); }
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', trim($line), $m)) $creds[$m[1]] = $m[2];
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;

$port = 8097;
$log = tempnam(sys_get_temp_dir(), 'bbc');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false';
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class BulkClient {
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
$page = 'modules/curriculum/pages/curriculum_builder.php';
$aapi = 'modules/curriculum/http/assignment_actions.php';
$capi = 'modules/curriculum/http/curriculum_actions.php';
$rapi = 'modules/curriculum/http/review_actions.php';
$curricula = [];
$auditStart = (int)$one('SELECT COALESCE(MAX(id), 0) FROM audit_logs');
// Notifications this test causes (migration 037) are removed at the end.
$notificationStart = (int)$db->query('SELECT COALESCE(MAX(id), 0) FROM notifications')->fetch_row()[0];
try {
    $who = [];
    foreach (['superadmin', 'admin', 'staff', 'acadoffice'] as $key) {
        $c = new BulkClient($port); $c->req('auth/signin.php');
        $up = strtoupper($key);
        [$s] = $c->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $c->csrf]);
        if ($s !== 200) throw new RuntimeException("login $key");
        $c->req($page);
        $who[$key] = $c;
    }
    $bsit = (int)$one("SELECT id FROM academic_programs WHERE program_code='BSIT' LIMIT 1");
    $suffix = substr((string)time(), -6);
    $db->query("INSERT INTO curricula (curriculum_code, curriculum_name, academic_program_id) VALUES ('BB-$suffix', 'Bulk test', $bsit)");
    $curriculum = (int)$db->insert_id; $curricula[] = $curriculum;
    $db->query("INSERT INTO curriculum_versions (curriculum_id, version_label, status, version_role, review_status) VALUES ($curriculum, 'BB v1', 'draft', 'unclassified', 'draft')");
    $version = (int)$db->insert_id;
    $ctx = ['curriculum_version_id' => $version, 'academic_program_id' => $bsit, 'curriculum_id' => $curriculum, 'year_level' => '2nd Year', 'semester' => '1st Semester'];
    $assigned = array_map('intval', array_column($db->query("SELECT s.id FROM program_subject_assignments a JOIN subjects s ON s.id=a.subject_id
        WHERE a.academic_program_id=$bsit AND a.status='active' AND s.status='active' AND s.record_source IS NULL
          AND s.subject_code NOT LIKE 'CMO25-%' ORDER BY s.id LIMIT 6")->fetch_all(), 0));
    $unassigned = (int)$one("SELECT s.id FROM subjects s WHERE s.status='active' AND s.record_source IS NULL AND s.id NOT IN (SELECT subject_id FROM program_subject_assignments WHERE academic_program_id=$bsit AND status='active') ORDER BY s.id LIMIT 1");
    if (count($assigned) < 6 || !$unassigned) throw new RuntimeException('fixture: need 6 assigned and 1 unassigned subject for BSIT');
    $placed = static fn(): int => (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$version");
    $items = static fn(array $ids, array $optional = []): string => json_encode(array_map(static fn($id) => ['subject_id' => $id, 'is_required' => in_array($id, $optional, true) ? 0 : 1], $ids));

    // 1. Add subjects: a forced failure on one (not assigned to BSIT) rolls all back.
    $five = array_slice($assigned, 0, 5);
    $r = $who['staff']->post($aapi, ['action' => 'map_subjects', 'subjects' => $items([$five[0], $five[1], $five[2], $five[3], $unassigned])] + $ctx);
    $check($r[0] === 422 && str_contains($r[2]['message'] ?? '', 'not assigned to BSIT') && $placed() === 0, 'one unassigned subject: 422 naming it, nothing added (all or nothing)');
    $audit = static fn(): int => (int)$one("SELECT COUNT(*) FROM audit_logs WHERE id>$auditStart AND action='CURRICULUM_SUBJECT_ASSIGN' AND JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.curriculum_version_id'))='$version'");
    $check($audit() === 0, 'the refused save leaves no audit entry');
    // 5 subjects into Y2 S1, 2 of them Optional: one transaction, one audit entry listing them.
    $r = $who['staff']->post($aapi, ['action' => 'map_subjects', 'subjects' => $items($five, [$five[1], $five[3]])] + $ctx);
    $check($r[0] === 201 && count($r[2]['added'] ?? []) === 5 && $placed() === 5, 'Staff adds 5 subjects in one save');
    $check((int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$version AND year_level='2nd Year' AND semester='1st Semester'") === 5
        && (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$version AND is_required=0") === 2, 'all in Y2 S1, 2 Optional');
    $entry = json_decode((string)$one("SELECT metadata_json FROM audit_logs WHERE id>$auditStart AND action='CURRICULUM_SUBJECT_ASSIGN' AND entity_type='curriculum_version' AND entity_id=$version"), true);
    $check($audit() === 1 && count($entry['subjects'] ?? []) === 5, 'one audit entry lists the 5 subjects');
    $r = $who['staff']->post($aapi, ['action' => 'map_subjects', 'subjects' => $items([$assigned[5], $five[0]])] + $ctx);
    $check($r[0] === 409 && str_contains($r[2]['message'] ?? '', 'already placed') && $placed() === 5, 'a subject already in the version: 409, nothing added');
    $check($who['acadoffice']->post($aapi, ['action' => 'map_subjects', 'subjects' => $items([$assigned[5]])] + $ctx)[0] === 403, 'Acad Office cannot add subjects');
    $optRes = $who['staff']->req("$aapi?action=placement_subject_options&curriculum_version_id=$version&academic_program_id=$bsit&curriculum_id=$curriculum&page=1&per_page=100&search=&status="); $options = $optRes[2]['subjects'] ?? [];
    $mine = current(array_filter($options, static fn($o) => (int)$o['id'] === $five[0]));
    $check($mine && $mine['placed_year_level'] === '2nd Year', 'the checklist lists placed subjects with where they are ("Already in Y2 S1")');

    // 2. Separation of duties on this version.
    foreach (['superadmin' => 'Super Admin', 'admin' => 'Admin'] as $role => $label) {
        $html = $who[$role]->req($page . "?program_id=$bsit&curriculum_id=$curriculum&version_id=$version")[1];
        $check(str_contains($html, 'data-can-submit="0"') && str_contains($html, 'data-can-decide="0"'), "$label: no Submit or Approve button");
        $r = $who[$role]->post($rapi, ['action' => 'submit', 'curriculum_version_id' => $version]);
        $check($r[0] === 403 && ($r[2]['message'] ?? '') === 'Only Staff submits curricula for review.', "$label: direct submit POST is 403");
    }
    $check($who['staff']->post($rapi, ['action' => 'submit', 'curriculum_version_id' => $version])[0] === 200, 'Staff submits');
    foreach (['superadmin' => 'Super Admin', 'admin' => 'Admin'] as $role => $label) {
        $r = $who[$role]->post($rapi, ['action' => 'decide', 'decision' => 'approve', 'reason' => 'x', 'curriculum_version_id' => $version]);
        $check($r[0] === 403 && ($r[2]['message'] ?? '') === 'Only the Academic Office decides on curricula.', "$label: direct approve POST is 403");
    }
    $check($who['acadoffice']->post($rapi, ['action' => 'decide', 'decision' => 'approve', 'reason' => 'Fine', 'curriculum_version_id' => $version])[0] === 200
        && $one("SELECT review_status FROM curriculum_versions WHERE id=$version") === 'approved', 'Acad Office approves');

    // 3. New curriculum, copying from that version. One placement of a subject not assigned to BSIT is skipped and named.
    $db->query("INSERT INTO curriculum_version_subjects (curriculum_version_id, subject_id, year_level, semester, is_required) VALUES ($version, $unassigned, '3rd Year', '2nd Semester', 1)");
    $unassignedCode = (string)$one("SELECT subject_code FROM subjects WHERE id=$unassigned");
    $sources = $who['staff']->req("$capi?action=copy_sources&academic_program_id=$bsit")[2]['versions'] ?? [];
    $check(in_array($version, array_column($sources, 'id'), true) && !array_filter($sources, static fn($v) => (int)$one('SELECT record_source IS NOT NULL FROM curriculum_versions WHERE id=' . (int)$v['id'])), 'copy sources: BCP versions of the program, never the CHED sample');
    $r = $who['staff']->post($capi, ['action' => 'create', 'academic_program_id' => $bsit, 'curriculum_code' => "BC-$suffix", 'curriculum_name' => 'Copy test', 'first_version_label' => 'v1', 'copy_from_version_id' => $version]);
    $newCurriculum = (int)($r[2]['curriculum']['id'] ?? 0); if ($newCurriculum) $curricula[] = $newCurriculum;
    $newVersion = (int)($r[2]['curriculum']['first_version']['id'] ?? 0);
    $check($r[0] === 201 && str_contains($r[2]['message'] ?? '', '1 subject was not copied because it is not assigned to BSIT: ' . $unassignedCode), 'created; the message names the subject not copied');
    $plan = static fn(int $v): array => $db->query("SELECT subject_id, year_level, semester, is_required FROM curriculum_version_subjects WHERE curriculum_version_id=$v AND subject_id<>$unassigned ORDER BY subject_id")->fetch_all(MYSQLI_ASSOC);
    $check($newVersion > 0 && $plan($newVersion) === $plan($version) && $one("SELECT review_status FROM curriculum_versions WHERE id=$newVersion") !== 'approved'
        && (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$newVersion AND subject_id=$unassigned") === 0, 'the new Draft has the same placements (year, semester, Required/Optional)');
    $sample = (int)$one("SELECT id FROM curriculum_versions WHERE record_source IS NOT NULL LIMIT 1");
    if ($sample) {
        $r = $who['staff']->post($capi, ['action' => 'create', 'academic_program_id' => $bsit, 'curriculum_code' => "BD-$suffix", 'curriculum_name' => 'No', 'first_version_label' => 'v1', 'copy_from_version_id' => $sample]);
        if (!empty($r[2]['curriculum']['id'])) $curricula[] = (int)$r[2]['curriculum']['id'];
        $check(in_array($r[0], [404, 422], true) && !$one("SELECT id FROM curricula WHERE curriculum_code='BD-$suffix'"), 'copying from the CHED sample is refused and nothing is created');
    }
} catch (Throwable $e) {
    $failures++; echo 'FAIL exception: ' . $e->getMessage() . ' @' . $e->getLine() . "\n";
} finally {
    proc_terminate($server);
    $db->query("DELETE FROM notifications WHERE id > $notificationStart");
    if ($curricula) {
        $in = implode(',', $curricula);
        $versions = "SELECT id FROM curriculum_versions WHERE curriculum_id IN ($in)";
        $ids = implode(',', array_map('intval', array_column($db->query($versions)->fetch_all(), 0))) ?: '0';
        $db->query("DELETE FROM curriculum_version_review_events WHERE curriculum_version_id IN ($ids)");
        $db->query("DELETE FROM curriculum_version_subjects WHERE curriculum_version_id IN ($ids)");
        $db->query("DELETE FROM audit_logs WHERE id > $auditStart AND ((entity_type='curriculum' AND entity_id IN ($in)) OR (entity_type IN ('curriculum_version','curriculum_version_subject') AND (entity_id IN ($ids) OR JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.curriculum_version_id')) IN ($ids))))");
        $db->query("DELETE FROM curriculum_versions WHERE id IN ($ids)");
        $db->query("DELETE FROM curricula WHERE id IN ($in)");
    }
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks bulk add, copy-from and review-role checks\n";
exit($failures ? 1 : 0);
