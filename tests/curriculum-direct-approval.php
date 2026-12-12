<?php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
// Database-free checks for direct approval (client answer Q1b: no revisions; a changed curriculum becomes a new curriculum).
// The rules themselves: CurriculumReviewService::submitBlocker(), CurriculumVersionEditPolicy::isEditable(), the Faculty
// read scope and the export key (CurriculumReadScope), with the real role grants from database/ProvisionalRoles.php.
// The same flow over HTTP on sms_db_uitest: tests/curriculum-builder-http.php ("Direct approval").
require_once __DIR__ . '/../database/ProvisionalRoles.php';
// user_can() stand-in: users 1..5 hold the five roles' default grants.
const DIRECT_APPROVAL_USERS = [1 => 'super_admin', 2 => 'admin', 3 => 'staff', 4 => 'acad_office', 5 => 'acad_faculty'];
function user_can(int $userId, string $permission): bool
{
    $role = DIRECT_APPROVAL_USERS[$userId] ?? null;
    return $role !== null && in_array($permission, ProvisionalRoles::definitions()[$role]['permissions'], true);
}
require_once __DIR__ . '/../modules/curriculum/services/CurriculumReviewService.php';
require_once __DIR__ . '/../modules/curriculum/services/CurriculumVersionEditPolicy.php';
require_once __DIR__ . '/../modules/curriculum/services/CurriculumReadScope.php';

$checks = 0;
function approvalCheck(bool $ok, string $label): void { global $checks; if (!$ok) throw new RuntimeException('FAIL: ' . $label); $checks++; }
$version = static fn(array $over = []): array => $over + ['id' => 1, 'status' => 'draft', 'version_role' => 'unclassified', 'review_status' => 'not_started', 'baseline_version_id' => null, 'record_source' => null];
$blocker = static fn(array $over, int $placements = 3): ?string => CurriculumReviewService::submitBlocker($version($over), $placements);

// 1. Submit: any BCP version in Draft / Returned with a subject placed; no baseline, source, evidence or classification.
approvalCheck($blocker([]) === null, 'an unclassified draft (no baseline, no source, no evidence) can be submitted');
approvalCheck($blocker(['review_status' => 'draft']) === null, 'review state "draft" can be submitted');
approvalCheck($blocker(['review_status' => 'returned']) === null, 'a returned version can be submitted again');
approvalCheck($blocker(['status' => 'active']) === null, 'an active (not archived) version can be submitted');
approvalCheck($blocker(['version_role' => 'proposed', 'baseline_version_id' => 9]) === null, 'an existing proposed revision follows the same rule');
approvalCheck($blocker(['version_role' => 'proposed', 'baseline_version_id' => 9, 'review_status' => 'returned']) === null, 'a returned proposed revision can be resubmitted');
// ... and what cannot be submitted, with the message the user sees (409 from the handler).
$refused = [
    'the CHED sample' => [['record_source' => 'cmo25_import', 'version_role' => 'reference', 'status' => 'active'], 'The CHED sample is a reference, not BCP data, so it cannot be submitted for review.'],
    'an archived version' => [['status' => 'archived'], 'An archived version cannot be submitted for review.'],
    'an archived approved version' => [['status' => 'archived', 'review_status' => 'approved'], 'An archived version cannot be submitted for review.'],
    'a protected reference' => [['version_role' => 'reference', 'status' => 'active'], 'A protected reference cannot be submitted for review.'],
    'a version under review' => [['review_status' => 'under_review'], 'Only a draft or returned version can be submitted for review.'],
    'an approved version' => [['review_status' => 'approved'], 'Only a draft or returned version can be submitted for review.'],
];
foreach ($refused as $what => [$over, $message]) approvalCheck($blocker($over) === $message, "$what cannot be submitted: \"$message\"");
approvalCheck($blocker([], 0) === 'Add at least one subject before submitting for review.', 'a version with no subject placed cannot be submitted');
approvalCheck($blocker(['record_source' => 'cmo25_import', 'version_role' => 'reference'], 0) === $refused['the CHED sample'][1], 'the CHED sample reason comes first');

// 2. Editing: Draft and Returned are editable (edit, then resubmit); In review, Approved, archived, references are not.
approvalCheck(CurriculumVersionEditPolicy::isEditable($version()), 'a draft is editable');
approvalCheck(CurriculumVersionEditPolicy::isEditable($version(['review_status' => 'returned'])), 'a returned version is editable (Staff fixes it, then resubmits)');
approvalCheck(CurriculumVersionEditPolicy::isEditable($version(['review_status' => 'draft'])), 'review state "draft" is editable');
approvalCheck(!CurriculumVersionEditPolicy::isEditable($version(['review_status' => 'under_review'])), 'a version under review is locked');
approvalCheck(!CurriculumVersionEditPolicy::isEditable($version(['review_status' => 'approved'])), 'an approved version is locked');
approvalCheck(!CurriculumVersionEditPolicy::isEditable($version(['review_status' => 'returned', 'status' => 'archived'])), 'an archived version is locked');
approvalCheck(!CurriculumVersionEditPolicy::isEditable($version(['version_role' => 'reference'])), 'a reference stays read-only');
approvalCheck(!CurriculumVersionEditPolicy::isEditable($version(['baseline_version_id' => 4])), 'an unclassified row with a baseline is an invalid state, not editable');
approvalCheck(CurriculumVersionEditPolicy::isEditable($version(['version_role' => 'proposed', 'baseline_version_id' => 9, 'review_status' => 'returned'])), 'a returned proposed revision is still editable');
approvalCheck(!CurriculumVersionEditPolicy::isEditable($version(['version_role' => 'proposed', 'baseline_version_id' => 9, 'review_status' => 'approved'])), 'an approved proposed revision is still locked');
// Attaching a supporting document follows the edit rule; In review / Approved get one plain 409 message; classify keeps its own rule.
$refService = file_get_contents(__DIR__ . '/../modules/curriculum/services/CurriculumVersionReferenceService.php');
$policySource = file_get_contents(__DIR__ . '/../modules/curriculum/services/CurriculumVersionEditPolicy.php');
$attachBody = substr($refService, strpos($refService, 'public function attach('), 1400);
approvalCheck(str_contains($attachBody, '->assertAttachable(') && !str_contains($attachBody, 'requireUnclassified'), 'attach uses CurriculumVersionEditPolicy::assertAttachable(), not the unclassified-only gate');
approvalCheck(CurriculumVersionEditPolicy::ATTACH_LOCKED_MESSAGE === 'Supporting documents can only be attached while the version is a draft or returned for changes.', 'the attach refusal message');
approvalCheck(str_contains(substr($policySource, strpos($policySource, 'public function assertAttachable('), 600), 'return $this->assertEditable($id);'), 'assertAttachable ends in assertEditable (same rule as editing)');
approvalCheck(substr_count(substr($refService, strpos($refService, 'public function classifyReference(')), '$this->requireUnclassified($version);') === 1, 'classify keeps the unclassified, not-started rule');
$refHandler = file_get_contents(__DIR__ . '/../modules/curriculum/http/version_reference_actions.php');
approvalCheck(str_contains($refHandler, "curriculum_require_mutation('curriculum.reference.attach')"), 'attach keeps its permission + CSRF guard');
foreach (['super_admin' => true, 'admin' => false, 'staff' => true, 'acad_office' => false, 'acad_faculty' => false] as $role => $can) {
    approvalCheck(in_array('curriculum.reference.attach', ProvisionalRoles::definitions()[$role]['permissions'], true) === $can, "$role attach grant unchanged");
}
// Grade Weighting keeps its copy of the rule in step.
$gw = file_get_contents(__DIR__ . '/../modules/curriculum/repositories/GradeWeightingRepository.php');
approvalCheck(str_contains($gw, "versions.version_role = 'unclassified' AND versions.review_status IN ('not_started', 'draft', 'returned') AND versions.baseline_version_id IS NULL"), 'GradeWeightingRepository editable rule matches isEditable()');

// 3. Approved: Faculty may read it; export needs the official key, whatever the version role; drafts need the draft key.
approvalCheck(CurriculumReadScope::inRestrictedScope($version(['review_status' => 'approved'])), 'Acad Faculty may read a directly approved version');
approvalCheck(!CurriculumReadScope::inRestrictedScope($version(['review_status' => 'under_review'])), 'Acad Faculty may not read a draft under review');
approvalCheck(!CurriculumReadScope::allows($version(['review_status' => 'returned']), 5) && CurriculumReadScope::allows($version(['review_status' => 'returned']), 3), 'a returned draft: Staff yes, Faculty no');
foreach ([1 => true, 2 => true, 3 => false, 4 => true, 5 => false] as $user => $can) {
    approvalCheck(CurriculumReadScope::canExport($version(['review_status' => 'approved']), $user) === $can, DIRECT_APPROVAL_USERS[$user] . ' official export of an approved version: ' . ($can ? 'yes' : 'no'));
}
approvalCheck(CurriculumReadScope::canExport($version(), 3) && !CurriculumReadScope::canExport($version(), 4), 'a draft needs the draft export key (Staff yes, Acad Office no)');

// 4. Kept as they were: permissions on the handler (403), CSRF (mutations), the submitter-cannot-decide rule (409), a reason
//    for every decision, decisions only while under review, audit in the same transaction, the role grants.
$handler = file_get_contents(__DIR__ . '/../modules/curriculum/http/review_actions.php');
approvalCheck(str_contains($handler, "curriculum_require_mutation('curriculum.review.submit')") && str_contains($handler, "curriculum_require_mutation('curriculum.review.decide')"), 'submit and decide keep their permission + CSRF guard');
$service = file_get_contents(__DIR__ . '/../modules/curriculum/services/CurriculumReviewService.php');
approvalCheck(str_contains($service, "'You submitted this version, so another reviewer must decide it.'"), 'the submitter-cannot-decide message is unchanged');
approvalCheck(str_contains($service, "'Only a version under review can be approved or returned.'") && str_contains($service, "'Enter the reason for this decision.'"), 'decide only while under review, with a reason');
approvalCheck(str_contains($service, "audit_log_required('CURRICULUM_REVIEW_' . strtoupper(\$action)"), 'every transition is audited in its transaction');
approvalCheck(!preg_match('/baseline_version_id|proposed|compliance_reference|evidence/', substr($service, strpos($service, 'public static function submitBlocker'), 1200)), 'submit needs no baseline, revision, source or evidence');
$grants = ProvisionalRoles::definitions();
foreach (['super_admin' => [true, true], 'admin' => [false, false], 'staff' => [true, false], 'acad_office' => [false, true], 'acad_faculty' => [false, false]] as $role => [$submit, $decide]) {
    approvalCheck(in_array('curriculum.review.submit', $grants[$role]['permissions'], true) === $submit && in_array('curriculum.review.decide', $grants[$role]['permissions'], true) === $decide, "$role review grants unchanged");
}

echo "PASS: $checks direct approval checks (submit rule, edit after return, locked when approved, Faculty read scope, export keys, unchanged guards and grants); database-free part.\n";

// ---------------------------------------------------------------------------------------------------------------------
// 5. Real HTTP with real sessions, on the disposable sms_db_uitest only (DB_NAME=sms_db_uitest). Creates test rows there.
//    a) Lock check: In review and Approved refuse every edit action of every page; Returned accepts them again.
//    b) Full flow: submit, return, edit, resubmit, approve, locked, Faculty reads, official export, Admin refused.
//    No PHP warning/notice in the server error log; every JSON endpoint answers valid JSON.
if (getenv('DB_NAME') !== 'sms_db_uitest') { echo "SKIP HTTP lock and flow checks: run with DB_NAME=sms_db_uitest\n"; exit(0); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
$connected = (string)$db->query('SELECT DATABASE()')->fetch_row()[0];
echo "Connected database: $connected\n";
if ($connected !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: connected to $connected, not sms_db_uitest\n"); exit(1); }
// Notifications this test causes (migration 037) are removed at the end.
$notificationStart = (int)$db->query('SELECT COALESCE(MAX(id), 0) FROM notifications')->fetch_row()[0];

$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', trim($line), $m)) $creds[$m[1]] = $m[2];
$port = 8098;
$errorLog = tempnam(sys_get_temp_dir(), 'da-php-errors');
$accessLog = tempnam(sys_get_temp_dir(), 'da-access');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false';
$server = proc_open([PHP_BINARY, '-d', 'log_errors=1', '-d', 'error_log=' . $errorLog, '-d', 'error_reporting=' . E_ALL, '-d', 'display_errors=0',
    '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $accessLog, 'a'], 2 => ['file', $accessLog, 'a']], $pipes, dirname(__DIR__), $env, ['bypass_shell' => true]);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class ApprovalClient
{
    private array $cookies = []; public string $csrf = ''; public static array $badJson = []; public static array $serverErrors = [];
    public function __construct(private int $port, public string $who) {}
    public function req(string $path, ?array $post = null): array
    {
        $headers = $this->cookies ? ['Cookie: ' . http_build_query($this->cookies, '', '; ')] : [];
        $opts = ['ignore_errors' => true, 'follow_location' => 0, 'method' => $post === null ? 'GET' : 'POST'];
        if ($post !== null) { $headers[] = 'Content-Type: application/x-www-form-urlencoded'; $opts['content'] = http_build_query($post); }
        $opts['header'] = implode("\r\n", $headers);
        $body = (string)file_get_contents("http://127.0.0.1:{$this->port}/$path", false, stream_context_create(['http' => $opts]));
        $status = 0; $type = '';
        foreach ($http_response_header as $h) {
            if (preg_match('#^HTTP/\S+ (\d+)#', $h, $m)) $status = (int)$m[1];
            if (preg_match('/^Content-Type:\s*(.+)$/i', $h, $m)) $type = trim($m[1]);
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $h, $m)) $this->cookies[$m[1]] = urldecode($m[2]);
        }
        if (preg_match('/name="csrf-token" content="([^"]+)"/', $body, $m)) $this->csrf = $m[1];
        $json = json_decode($body, true);
        $action = $post['action'] ?? (preg_match('/action=(\w+)/', $path, $m) ? $m[1] : '');
        // Every /http/ endpoint answers JSON, except the CSV download itself.
        if (str_contains($path, '/http/') && $action !== 'download_csv' && (!is_array($json) || !str_starts_with($type, 'application/json'))) self::$badJson[] = "{$this->who} $path $action ($status, $type)";
        if ($status >= 500) self::$serverErrors[] = "{$this->who} $path $action ($status)";
        return [$status, $body, $json];
    }
    public function post(string $path, array $data): array { return $this->req($path, $data + ['_csrf_token' => $this->csrf]); }
}
$login = static function (string $key) use ($creds, $port): ApprovalClient {
    $c = new ApprovalClient($port, $key); $c->req('auth/signin.php');
    $up = strtoupper($key);
    [$s] = $c->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $c->csrf]);
    if ($s !== 200) throw new RuntimeException("login $key: $s");
    $c->req('dashboard/account.php');
    return $c;
};
$httpChecks = 0; $httpFailures = [];
$want = static function (bool $ok, string $label) use (&$httpChecks, &$httpFailures): void { $httpChecks++; if (!$ok) $httpFailures[] = $label; };
$status = static function (int $expected, array $res, string $label) use ($want): void {
    $want($res[0] === $expected, "$label: wanted $expected, got {$res[0]} " . substr((string)($res[2]['message'] ?? ''), 0, 120));
};
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;

$created = [];
try {
    $sa = $login('superadmin'); $admin = $login('admin'); $staff = $login('staff'); $office = $login('acadoffice'); $faculty = $login('acadfaculty');
    $api = 'modules/curriculum/http/review_actions.php'; $vapi = 'modules/curriculum/http/version_actions.php'; $xapi = 'modules/curriculum/http/export_actions.php';
    $am = 'modules/curriculum/http/assignment_actions.php'; $rq = 'modules/curriculum/http/requirement_actions.php'; $eg = 'modules/curriculum/http/elective_group_actions.php';
    $gw = 'modules/curriculum/http/grade_weighting_actions.php'; $om = 'modules/curriculum/http/outcome_mapping_actions.php'; $clo = 'modules/curriculum/http/clo_assessment_actions.php';

    // The BSIT demo curriculum (outcome mapping accepts BSIT versions only). Subjects come from its PREORAL version.
    $curriculum = (int)$one("SELECT c.id FROM curricula c JOIN academic_programs p ON p.id=c.academic_program_id WHERE p.program_code='BSIT' ORDER BY c.id LIMIT 1");
    $program = (int)$one("SELECT academic_program_id FROM curricula WHERE id=$curriculum");
    $source = (int)$one("SELECT v.id FROM curriculum_versions v WHERE v.curriculum_id=$curriculum AND (SELECT COUNT(*) FROM curriculum_version_subjects p WHERE p.curriculum_version_id=v.id) > 10 ORDER BY v.id LIMIT 1");
    $code = static fn(string $c): int => (int)$one("SELECT p.subject_id FROM curriculum_version_subjects p JOIN subjects s ON s.id=p.subject_id WHERE p.curriculum_version_id=$source AND s.subject_code='$c'");
    $s = ['GE1' => $code('GE1'), 'GE2' => $code('GE2'), 'GE3' => $code('GE3'), 'GE4' => $code('GE4'), 'GE5' => $code('GE5'), 'GE6' => $code('GE6'), 'GE7' => $code('GE7')];
    $want($curriculum > 0 && $source > 0 && !in_array(0, $s, true), "BSIT fixture source found (curriculum $curriculum, version $source)");
    $outcome1 = (int)$one("SELECT id FROM curriculum_outcome_catalog WHERE outcome_code='IT01' ORDER BY id LIMIT 1");
    $outcome2 = (int)$one("SELECT id FROM curriculum_outcome_catalog WHERE outcome_code='IT02' ORDER BY id LIMIT 1");
    $suffix = bin2hex(random_bytes(3));
    $ctx = static fn(int $v): array => ['program_id' => $program, 'academic_program_id' => $program, 'curriculum_id' => $curriculum, 'curriculum_version_id' => $v];
    $placementOf = static fn(int $v, int $subject): int => (int)$one("SELECT id FROM curriculum_version_subjects WHERE curriculum_version_id=$v AND subject_id=$subject");

    // A fresh BCP draft with six subjects and one row of every child kind, all made through the real endpoints.
    $build = static function (string $label) use ($db, $sa, $curriculum, $s, $suffix, $ctx, $placementOf, $am, $rq, $eg, $gw, $om, $clo, $outcome1, $status, &$created): array {
        $db->query("INSERT INTO curriculum_versions(curriculum_id,version_label,status,version_role,review_status) VALUES($curriculum,'da-$label-$suffix','draft','unclassified','not_started')");
        $v = (int)$db->insert_id; $created[] = $v;
        foreach (['GE1', 'GE2', 'GE3', 'GE4'] as $c) $status(201, $sa->post($am, ['action' => 'map_subject', 'subject_id' => $s[$c], 'year_level' => '1st Year', 'semester' => '1st Semester', 'is_required' => '1'] + $ctx($v)), "$label fixture: place $c");
        foreach (['GE5', 'GE6'] as $c) $status(201, $sa->post($am, ['action' => 'map_subject', 'subject_id' => $s[$c], 'year_level' => '1st Year', 'semester' => '2nd Semester', 'is_required' => '1'] + $ctx($v)), "$label fixture: place $c");
        $p1 = $placementOf($v, $s['GE1']);
        $status(201, $sa->post($rq, ['action' => 'create', 'curriculum_version_id' => $v, 'subject_id' => $s['GE5'], 'required_subject_id' => $s['GE1'], 'requirement_type' => 'prerequisite']), "$label fixture: prerequisite");
        $status(201, $sa->post($eg, ['action' => 'create', 'group_name' => "Electives $suffix", 'year_level' => '1st Year', 'semester' => '1st Semester', 'required_selections' => '1', 'subject_ids' => [$s['GE3'], $s['GE4']]] + $ctx($v)), "$label fixture: elective group");
        $status(200, $sa->post($gw, ['action' => 'configuration_save', 'curriculum_version_subject_id' => $p1, 'curriculum_version_id' => $v, 'components' => json_encode([['component_name' => 'Exams', 'weight_percentage' => '60'], ['component_name' => 'Projects', 'weight_percentage' => '40']])]), "$label fixture: grade weighting");
        $map = $sa->post($om, ['action' => 'add', 'curriculum_version_id' => $v, 'placement_id' => $p1, 'outcome_id' => $outcome1, 'rationale' => 'Fixture mapping']);
        $status(201, $map, "$label fixture: outcome mapping");
        $cloRes = $sa->post($clo, ['action' => 'clo_create', 'placement_id' => $p1, 'clo_code' => 'CLO1', 'clo_statement' => 'Explain the fixture.', 'sequence_order' => '1']);
        $status(201, $cloRes, "$label fixture: CLO");
        $align = $sa->post($clo, ['action' => 'alignment_add', 'placement_id' => $p1, 'clo_id' => (int)($cloRes[2]['clo_id'] ?? 0), 'parent_mapping_id' => (int)($map[2]['mapping_id'] ?? 0), 'rationale' => 'Fixture alignment']);
        $status(201, $align, "$label fixture: CLO alignment");
        $plan = $sa->post($clo, ['action' => 'plan_add', 'placement_id' => $p1, 'clo_id' => (int)($cloRes[2]['clo_id'] ?? 0), 'assessment_method' => 'Quiz', 'performance_indicator' => '75% pass']);
        $status(201, $plan, "$label fixture: assessment plan");
        return ['version' => $v, 'placement' => $p1, 'moved' => $placementOf($v, $s['GE2']),
            'requirement' => (int)$db->query("SELECT id FROM curriculum_subject_requirements WHERE curriculum_version_id=$v")->fetch_row()[0],
            'group' => (int)$db->query("SELECT id FROM curriculum_elective_groups WHERE curriculum_version_id=$v")->fetch_row()[0],
            'mapping' => (int)($map[2]['mapping_id'] ?? 0), 'clo' => (int)($cloRes[2]['clo_id'] ?? 0),
            'alignment' => (int)($align[2]['alignment_id'] ?? 0), 'plan' => (int)($plan[2]['plan_id'] ?? 0)];
    };
    // Everything a version owns, for "nothing changed".
    $fingerprint = static function (int $v) use ($db): string {
        $p = "SELECT id FROM curriculum_version_subjects WHERE curriculum_version_id=$v";
        $out = [];
        foreach (["SELECT * FROM curriculum_versions WHERE id=$v", "SELECT * FROM curriculum_version_subjects WHERE curriculum_version_id=$v",
            "SELECT * FROM curriculum_subject_requirements WHERE curriculum_version_id=$v", "SELECT * FROM curriculum_elective_groups WHERE curriculum_version_id=$v",
            "SELECT * FROM curriculum_elective_group_subjects WHERE curriculum_version_id=$v", "SELECT * FROM grade_weighting_schemes WHERE curriculum_version_subject_id IN ($p)",
            "SELECT c.* FROM grade_weighting_components c JOIN grade_weighting_schemes s ON s.id=c.scheme_id WHERE s.curriculum_version_subject_id IN ($p)",
            "SELECT * FROM curriculum_version_subject_outcomes WHERE curriculum_version_subject_id IN ($p)", "SELECT * FROM curriculum_version_outcome_coverage WHERE curriculum_version_id=$v",
            "SELECT * FROM curriculum_version_course_learning_outcomes WHERE curriculum_version_subject_id IN ($p)", "SELECT * FROM curriculum_version_clo_outcome_alignments WHERE curriculum_version_subject_id IN ($p)",
            "SELECT * FROM curriculum_version_clo_assessment_plans WHERE curriculum_version_subject_id IN ($p)"] as $sql) $out[] = $db->query("$sql ORDER BY 1")->fetch_all(MYSQLI_ASSOC);
        return md5(json_encode($out));
    };
    // Every edit action of every page, in an order that also succeeds on an editable version. Rows created on the way
    // (editable version) replace the fixture ids for the later update/remove steps.
    $edits = static function (array $f) use ($s, $ctx, $placementOf, $db, $suffix, $am, $rq, $eg, $gw, $om, $clo, $outcome1, $outcome2): array {
        $v = $f['version']; $p2 = $placementOf($v, $s['GE2']);
        return [
            ['Builder: add subject', $am, fn() => ['action' => 'map_subject', 'subject_id' => $s['GE7'], 'year_level' => '1st Year', 'semester' => '2nd Semester', 'is_required' => '1'] + $ctx($v), 201],
            ['Builder: move subject', $am, fn() => ['action' => 'update_mapping', 'id' => $f['moved'], 'year_level' => '1st Year', 'semester' => '2nd Semester', 'is_required' => '1'], 200],
            ['Builder: remove subject', $am, fn() => ['action' => 'remove', 'id' => $placementOf($v, $s['GE7']) ?: $f['moved']], 200],
            ['Subject Mapping: assign', $am, fn() => ['action' => 'assign', 'curriculum_version_id' => $v, 'subject_id' => $s['GE7'], 'year_level' => '1st Year', 'semester' => '2nd Semester', 'is_required' => '1'], 201],
            ['Subject Mapping: update', $am, fn() => ['action' => 'update', 'id' => $placementOf($v, $s['GE7']) ?: $f['moved'], 'curriculum_version_id' => $v, 'subject_id' => $s['GE7'], 'year_level' => '1st Year', 'semester' => '1st Semester', 'is_required' => '0'], 200],
            ['Subject Mapping: remove', $am, fn() => ['action' => 'remove', 'id' => $placementOf($v, $s['GE7']) ?: $f['moved']], 200],
            ['Prerequisites: add', $rq, fn() => ['action' => 'create', 'curriculum_version_id' => $v, 'subject_id' => $s['GE6'], 'required_subject_id' => $s['GE1'], 'requirement_type' => 'prerequisite'], 201],
            ['Prerequisites: remove', $rq, fn() => ['action' => 'remove', 'id' => (int)($db->query("SELECT id FROM curriculum_subject_requirements WHERE curriculum_version_id=$v AND subject_id={$s['GE6']}")->fetch_row()[0] ?? $f['requirement'])], 200],
            ['Prerequisites: save rule', $rq, fn() => ['action' => 'update_rule', 'curriculum_version_id' => $v, 'subject_id' => $s['GE5'], 'required_subject_ids' => [$s['GE1'], $s['GE3']], 'expected_ids' => [$f['requirement']]], 200],
            ['Electives: create group', $eg, fn() => ['action' => 'create', 'group_name' => "More $suffix", 'year_level' => '1st Year', 'semester' => '2nd Semester', 'required_selections' => '1', 'subject_ids' => [$s['GE5'], $s['GE6']]] + $ctx($v), 201],
            ['Electives: edit group', $eg, fn() => ['action' => 'update', 'id' => $f['group'], 'group_name' => "Renamed $suffix", 'year_level' => '1st Year', 'semester' => '1st Semester', 'required_selections' => '1', 'subject_ids' => [$s['GE3'], $s['GE4']]] + $ctx($v), 200],
            ['Electives: archive group', $eg, fn() => ['action' => 'archive', 'id' => $f['group']] + $ctx($v), 200],
            ['Grade Weighting: save', $gw, fn() => ['action' => 'configuration_save', 'curriculum_version_subject_id' => $f['placement'], 'curriculum_version_id' => $v, 'components' => json_encode([['component_name' => 'Exams', 'weight_percentage' => '50'], ['component_name' => 'Projects', 'weight_percentage' => '50']])], 200],
            ['Grade Weighting: remove', $gw, fn() => ['action' => 'configuration_remove', 'curriculum_version_subject_id' => $f['placement'], 'curriculum_version_id' => $v], 200],
            ['Outcome mapping: add', $om, fn() => ['action' => 'add', 'curriculum_version_id' => $v, 'placement_id' => $p2, 'outcome_id' => $outcome2, 'rationale' => 'Lock check'], 201],
            ['Outcome mapping: coverage', $om, fn() => ['action' => 'assess', 'curriculum_version_id' => $v, 'outcome_id' => $outcome1, 'assessment_state' => 'incomplete', 'rationale' => 'Lock check'], 200],
            ['Outcome mapping: remove', $om, fn() => ['action' => 'remove', 'curriculum_version_id' => $v, 'mapping_id' => (int)($db->query("SELECT id FROM curriculum_version_subject_outcomes WHERE curriculum_version_subject_id=$p2")->fetch_row()[0] ?? $f['mapping'])], 200],
            ['CLO: add', $clo, fn() => ['action' => 'clo_create', 'placement_id' => $f['placement'], 'clo_code' => 'CLO2', 'clo_statement' => 'Lock check.', 'sequence_order' => '2'], 201],
            ['CLO: edit', $clo, fn() => ['action' => 'clo_update', 'placement_id' => $f['placement'], 'clo_id' => $f['clo'], 'clo_code' => 'CLO1', 'clo_statement' => 'Edited.', 'sequence_order' => '1'], 200],
            ['CLO: edit alignment', $clo, fn() => ['action' => 'alignment_update', 'placement_id' => $f['placement'], 'alignment_id' => $f['alignment'], 'rationale' => 'Edited alignment'], 200],
            ['Assessment plan: add', $clo, fn() => ['action' => 'plan_add', 'placement_id' => $f['placement'], 'clo_id' => $f['clo'], 'assessment_method' => 'Project', 'performance_indicator' => 'Rubric 3+'], 201],
            ['Assessment plan: edit', $clo, fn() => ['action' => 'plan_update', 'placement_id' => $f['placement'], 'clo_id' => $f['clo'], 'plan_id' => $f['plan'], 'assessment_method' => 'Quiz', 'performance_indicator' => '80% pass'], 200],
            ['Assessment plan: withdraw', $clo, fn() => ['action' => 'plan_withdraw', 'placement_id' => $f['placement'], 'clo_id' => $f['clo'], 'plan_id' => $f['plan']], 200],
            ['CLO: withdraw alignment', $clo, fn() => ['action' => 'alignment_withdraw', 'placement_id' => $f['placement'], 'alignment_id' => $f['alignment']], 200],
            ['CLO: add alignment', $clo, fn() => ['action' => 'alignment_add', 'placement_id' => $f['placement'], 'clo_id' => $f['clo'], 'parent_mapping_id' => $f['mapping'], 'rationale' => 'Aligned again'], 201],
            ['CLO: withdraw', $clo, fn() => ['action' => 'clo_withdraw', 'placement_id' => $f['placement'], 'clo_id' => (int)($db->query("SELECT id FROM curriculum_version_course_learning_outcomes WHERE curriculum_version_subject_id={$f['placement']} AND clo_code='CLO2'")->fetch_row()[0] ?? $f['clo'])], 200],
        ];
    };
    $submit = static fn(ApprovalClient $c, int $v, string $comment = ''): array => $c->post($api, ['action' => 'submit', 'curriculum_version_id' => $v, 'comment' => $comment]);
    $decide = static fn(ApprovalClient $c, int $v, string $d, string $reason): array => $c->post($api, ['action' => 'decide', 'decision' => $d, 'reason' => $reason, 'curriculum_version_id' => $v]);
    $review = static fn(int $v): string => (string)$one("SELECT review_status FROM curriculum_versions WHERE id=$v");
    $lockMessage = 'This curriculum version is protected or has an invalid lifecycle state.';

    // a) Lock check. In review (Staff submitted) and Approved (Acad Office approved): every edit refused by the server
    //    with the lock message, and the version's data byte-for-byte unchanged. Staff tries too, then Super Admin.
    $inReview = $build('inreview'); $status(200, $submit($staff, $inReview['version'], 'lock check'), 'In review fixture submitted');
    $approved = $build('approved'); $status(200, $submit($staff, $approved['version']), 'Approved fixture submitted');
    $status(200, $decide($office, $approved['version'], 'approve', 'Lock check'), 'Approved fixture approved');
    $returned = $build('returned'); $status(200, $submit($staff, $returned['version']), 'Returned fixture submitted');
    $status(200, $decide($office, $returned['version'], 'return', 'Fix the units'), 'Returned fixture returned');
    $want($review($inReview['version']) === 'under_review' && $review($approved['version']) === 'approved' && $review($returned['version']) === 'returned', 'fixtures in In review / Approved / Returned');
    $lockRows = [];
    foreach (['In review' => $inReview, 'Approved' => $approved] as $state => $f) {
        $before = $fingerprint($f['version']);
        foreach ($edits($f) as [$label, $endpoint, $payload]) foreach (['Staff' => $staff, 'Super Admin' => $sa] as $who => $client) {
            $res = $client->post($endpoint, $payload());
            $ok = $res[0] === 409 && ($res[2]['message'] ?? '') === $lockMessage;
            $want($ok, "$state, $who, $label refused (409 lock): got {$res[0]} " . substr((string)($res[2]['message'] ?? ''), 0, 120));
            if ($who === 'Super Admin') $lockRows[] = sprintf('%-10s %-28s %d', $state, $label, $res[0]);
        }
        $want($fingerprint($f['version']) === $before, "$state: no row of the version changed");
    }
    // Returned: the same actions succeed again (Super Admin holds every manage key; Staff edits placements), then resubmit.
    foreach ($edits($returned) as [$label, $endpoint, $payload, $code]) $status($code, $sa->post($endpoint, $payload()), "Returned, $label accepted");
    $status(200, $staff->post($am, ['action' => 'update_mapping', 'id' => $returned['moved'], 'year_level' => '1st Year', 'semester' => '1st Semester', 'is_required' => '1']), 'Returned, Staff moves a subject back');
    $status(200, $submit($staff, $returned['version'], 'fixed'), 'Returned version resubmitted after the edits');

    // b) Full flow on a fresh draft, every step a real request with its own session.
    $flow = $build('flow'); $v = $flow['version'];
    $status(403, $admin->post($api, ['action' => 'submit', 'curriculum_version_id' => $v]), 'Flow: Admin submit refused');
    $status(200, $submit($staff, $v, 'Ready for review'), 'Flow: Staff submits');
    $want($review($v) === 'under_review', 'Flow: In review');
    $staffApprove = $decide($staff, $v, 'approve', 'self');
    $status(403, $staffApprove, 'Flow: Staff tries to approve (Staff has no decide permission: 403)');
    $status(403, $decide($admin, $v, 'approve', 'x'), 'Flow: Admin decide refused');
    $status(403, $decide($faculty, $v, 'approve', 'x'), 'Flow: Faculty decide refused');
    $status(422, $decide($office, $v, 'return', '   '), 'Flow: Return without a reason refused');
    $status(200, $decide($office, $v, 'return', 'Move GE2 to the second semester'), 'Flow: Acad Office returns with a reason');
    $want($review($v) === 'returned', 'Flow: Returned');
    $status(200, $staff->post($am, ['action' => 'update_mapping', 'id' => $flow['moved'], 'year_level' => '1st Year', 'semester' => '2nd Semester', 'is_required' => '1']), 'Flow: Staff edits the returned version');
    $status(200, $submit($staff, $v, 'Moved GE2'), 'Flow: Staff resubmits');
    $status(409, $submit($staff, $v), 'Flow: second submit while in review refused');
    $status(200, $decide($office, $v, 'approve', 'Matches the board resolution'), 'Flow: Acad Office approves');
    $want($review($v) === 'approved', 'Flow: Approved');
    $locked = $staff->post($am, ['action' => 'update_mapping', 'id' => $flow['moved'], 'year_level' => '1st Year', 'semester' => '1st Semester', 'is_required' => '1']);
    $want($locked[0] === 409 && ($locked[2]['message'] ?? '') === $lockMessage, 'Flow: approved version is locked (409)');
    $status(409, $submit($staff, $v), 'Flow: approved version cannot be resubmitted');
    $status(403, $admin->post($api, ['action' => 'submit', 'curriculum_version_id' => $v]), 'Flow: Admin submit refused (approved)');
    $status(403, $decide($admin, $v, 'return', 'x'), 'Flow: Admin decide refused (approved)');
    $status(200, $faculty->req("$vapi?action=get&id=$v"), 'Flow: Acad Faculty opens the approved version');
    $status(200, $faculty->req("modules/curriculum/http/assignment_actions.php?action=list&curriculum_version_id=$v"), 'Flow: Acad Faculty reads its subjects');
    $hist = $staff->req("$api?action=history&curriculum_version_id=$v");
    $status(200, $hist, 'Flow: review history loads');
    $events = array_column($hist[2]['events'] ?? $hist[2]['history']['events'] ?? [], 'action');
    $want($events !== [] && count($events) === 4, 'Flow: four review events (submit, return, submit, approve): ' . json_encode($events));
    $preview = $office->req("$xapi?action=preview&" . http_build_query($ctx($v)));
    $status(200, $preview, 'Flow: Acad Office official export preview');
    $csv = $office->post($xapi, ['action' => 'download_csv'] + $ctx($v));
    $want($csv[0] === 200 && str_contains($csv[1], 'GE1') && !str_starts_with(ltrim($csv[1]), '{'), 'Flow: Acad Office downloads the official CSV');
    $status(403, $faculty->req("$xapi?action=preview&" . http_build_query($ctx($v))), 'Flow: Acad Faculty has no export');
    $status(403, $staff->req("$xapi?action=preview&" . http_build_query($ctx($v))), 'Flow: Staff cannot export an approved version (draft key only)');
    // Separation of duties: Super Admin holds both permissions but neither workflow role, so both steps are 403 with the reason.
    $own = $build('own');
    $r = $submit($sa, $own['version']);
    $want($r[0] === 403 && ($r[2]['message'] ?? '') === 'Only Staff submits curricula for review.', 'Super Admin cannot submit (403, "Only Staff submits")');
    $status(200, $submit($staff, $own['version']), 'Staff submits');
    $r = $decide($sa, $own['version'], 'approve', 'x');
    $want($r[0] === 403 && ($r[2]['message'] ?? '') === 'Only the Academic Office decides on curricula.', 'Super Admin cannot decide (403, "Only the Academic Office decides")');
    $r = $decide($admin, $own['version'], 'approve', 'x');
    $want($r[0] === 403, 'Admin cannot decide (403)');
    $history = $office->req("$api?action=history&curriculum_version_id=" . $own['version'])[2] ?? [];
    $saHistory = $sa->req("$api?action=history&curriculum_version_id=" . $own['version'])[2] ?? [];
    $want(($history['can_decide'] ?? null) === true && ($saHistory['can_decide'] ?? null) === false, 'history: can_decide only for the Academic Office');
    // The submitter-cannot-decide rule (409) stays: the submit event is made the Acad Office user's own.
    $officeId = (int)$db->query("SELECT id FROM users WHERE username='" . $db->real_escape_string($creds['UITEST_ACADOFFICE_USER']) . "'")->fetch_row()[0];
    $db->query("UPDATE curriculum_version_review_events SET actor_user_id=$officeId WHERE curriculum_version_id=" . (int)$own['version'] . " AND action='submit'");
    $own409 = $decide($office, $own['version'], 'approve', 'mine');
    $want($own409[0] === 409 && ($own409[2]['message'] ?? '') === 'You submitted this version, so another reviewer must decide it.', 'Submitter cannot decide own submission (409)');
} catch (Throwable $e) {
    $httpFailures[] = 'Exception: ' . $e->getMessage() . ' @' . $e->getLine();
} finally {
    proc_terminate($server);
    $db->query("DELETE FROM notifications WHERE id > $notificationStart");
}
foreach (ApprovalClient::$badJson as $bad) $httpFailures[] = "Not valid JSON: $bad";
foreach (ApprovalClient::$serverErrors as $bad) $httpFailures[] = "Server error: $bad";
$logText = (string)@file_get_contents($errorLog);
$problems = preg_grep('/PHP (Warning|Notice|Deprecated|Fatal|Parse)|\[API\] category=INTERNAL|Uncaught/i', explode("\n", $logText));
$want($problems === [], 'PHP error log has no warning, notice, deprecation or fatal: ' . implode(' | ', array_slice($problems, 0, 5)));
echo "Lock check (Super Admin result per action):\n  " . implode("\n  ", $lockRows ?? []) . "\n";
echo 'Test versions created in sms_db_uitest: ' . implode(', ', $created) . "\n";
echo 'PHP error log: ' . ($logText === '' ? 'empty' : strlen($logText) . " bytes at $errorLog") . "\n";
if ($httpFailures) { echo 'FAIL: ' . count($httpFailures) . " of $httpChecks HTTP checks\n  " . implode("\n  ", $httpFailures) . "\n"; exit(1); }
echo "PASS: $httpChecks HTTP checks (lock check on every edit action, edit after return, full flow, JSON and error log)\n";
