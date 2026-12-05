<?php
// Each role's dashboard payload holds only that role's cards. Read-only. DB_NAME must be sms_db_uitest.
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/bootstrap.php';
require_once __DIR__ . '/../dashboard/DashboardAnalyticsService.php';
$db = authorization_connection();
$failures = 0; $checks = 0;
$check = static function (bool $ok, string $label) use (&$failures, &$checks): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };

$expected = [
    'uitest.superadmin' => ['super_admin', ['active_accounts', 'programs_with_curriculum', 'awaiting', 'audit_7d'], ['needs_attention', 'accounts_by_role', 'curriculum_status', 'compliance_latest', 'signin_activity', 'activity_by_module', 'audit_weekly'], ['rbac_changes']],
    'uitest.admin' => ['admin', ['programs_with_curriculum', 'curricula', 'approved', 'managed_accounts'], ['program_coverage', 'accounts_managed', 'curriculum_status', 'completeness', 'audit_weekly'], ['recent_activity']],
    'uitest.staff' => ['staff', ['my_drafts', 'returned', 'waiting', 'failing'], ['term_load', 'readiness', 'outcome_coverage', 'compliance_working', 'prerequisite_health', 'needs_attention', 'my_versions'], []],
    'uitest.acadoffice' => ['acad_office', ['awaiting_mine', 'avg_days', 'approved_month', 'returned_month'], ['review_outcomes', 'curriculum_status', 'awaiting_review', 'approval_coverage', 'compliance_approved', 'equivalency_decisions'], ['my_decisions']],
    'uitest.acadfaculty' => ['acad_faculty', ['approved', 'approved_programs', 'approved_subjects', 'latest_approved'],
        (int)$db->query("SELECT COUNT(*) FROM curriculum_versions WHERE record_source IS NULL AND review_status='approved' AND status<>'archived'")->fetch_row()[0] > 0
            ? ['term_load', 'outcome_coverage', 'outcome_subjects', 'prerequisite_health', 'approved_curricula'] : ['no_approved'], []],
];
$forbidden = [
    'uitest.staff' => ['accounts_by_role', 'audit_weekly', 'rbac_changes', 'password_accounts', 'active_accounts', 'export_log', 'signin_activity', 'activity_by_module', 'curriculum_status', 'units_by_category', 'returned_list'],
    'uitest.acadfaculty' => ['my_drafts', 'accounts_by_role', 'rbac_changes', 'needs_attention', 'pipeline', 'compliance_under_review', 'export_log', 'units_by_category', 'my_subjects', 'recently_approved'],
    'uitest.admin' => ['rbac_changes', 'password_accounts', 'accounts_by_role', 'my_drafts', 'awaiting_review', 'signin_activity', 'activity_by_module', 'compliance_latest', 'pipeline', 'programs_by_level', 'no_curriculum', 'recently_approved', 'export_log'],
    'uitest.acadoffice' => ['accounts_by_role', 'rbac_changes', 'password_accounts', 'my_drafts', 'export_log', 'pipeline', 'compliance_under_review', 'audit_weekly', 'accounts_managed', 'decision_split'],
];
$service = new DashboardAnalyticsService($db, ['dashboard.show_pending_charts' => true]);
foreach ($expected as $username => [$profile, $stats, $charts, $lists]) {
    $id = (int)$db->query("SELECT id FROM users WHERE username='$username'")->fetch_row()[0];
    $can = [];
    foreach (DashboardAnalyticsService::PERMISSIONS as $p) $can[$p] = user_can($id, $p);
    $payload = $service->build($id, $can, null, null);
    $check($payload['profile'] === $profile, "$username profile");
    $check(array_column($payload['stats'], 'key') === $stats, "$username stats " . implode(',', array_column($payload['stats'], 'key')));
    $check(array_keys($payload['charts']) === $charts, "$username charts " . implode(',', array_keys($payload['charts'])));
    $check(array_keys($payload['lists']) === $lists, "$username lists " . implode(',', array_keys($payload['lists'])));
    $check(count($payload['stats']) <= 4, "$username at most 4 stats");
    $json = json_encode($payload);
    foreach ($forbidden[$username] ?? [] as $key) $check(!str_contains($json, '"' . $key . '"'), "$username payload has no $key");
    foreach (['required_optional', 'grade_weighting"', 'outcome_ipd', 'version_status', 'units_per_program'] as $dropped) $check(!str_contains($json, $dropped), "$username no dropped chart $dropped");
}
// Faculty read scope: drafts never reach the payload.
$faculty = (int)$db->query("SELECT id FROM users WHERE username='uitest.acadfaculty'")->fetch_row()[0];
$can = []; foreach (DashboardAnalyticsService::PERMISSIONS as $p) $can[$p] = user_can($faculty, $p);
$program = (int)$db->query("SELECT c.academic_program_id FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.status='draft' AND v.review_status='not_started' ORDER BY v.id LIMIT 1")->fetch_row()[0];
$draft = (int)$db->query("SELECT v.id FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.status='draft' AND v.review_status='not_started' AND c.academic_program_id=$program ORDER BY v.id LIMIT 1")->fetch_row()[0];
$payload = $service->build($faculty, $can, $program, null);
$check(!in_array($draft, array_column($payload['filter']['versions'], 'id'), true), 'Faculty version list has no draft');
$refused = false;
try { $service->build($faculty, $can, $program, $draft); } catch (DomainValidationException) { $refused = true; }
$check($refused, 'Faculty cannot select a draft by id');
// Faculty: no version picker; a program without an approved curriculum gets the one explaining card, and nothing says pending.
$none = (int)$db->query("SELECT p.id FROM academic_programs p WHERE NOT EXISTS (SELECT 1 FROM curricula c JOIN curriculum_versions v ON v.curriculum_id=c.id WHERE c.academic_program_id=p.id AND v.record_source IS NULL AND v.review_status='approved' AND v.status<>'archived') ORDER BY p.id LIMIT 1")->fetch_row()[0];
$empty = $service->build($faculty, $can, $none, null);
$card = $empty['charts']['no_approved'] ?? [];
$check(array_keys($empty['charts']) === ['no_approved'] && $card['title'] === 'No approved curriculum for this program yet' && $card['description'] === 'Approved curricula appear here once the Academic Office approves them.' && $card['module'] === null, 'Faculty: program without approval shows one card');
$check(array_column($empty['stats'], 'value') === [0, 0, 0, '-'] && $empty['filter']['versions'] === [], 'Faculty: empty KPIs and no version list');
$full = $service->build($faculty, $can, null, null);
foreach ([$empty, $full] as $p) $check(preg_match('/pending|not available/i', json_encode([$p['stats'], $p['charts'], $p['lists']])) === 0, 'Faculty page has no pending labels');
foreach ($full['charts']['approved_curricula']['data']['rows'] ?? [] as $r) {
    $follow = $service->build($faculty, $can, null, $r['id']);
    $check($follow['filter']['version_id'] === $r['id'] && str_contains($follow['charts']['term_load']['description'], $r['version']), 'Faculty charts follow row ' . $r['id']);
}
// Completeness: no rule means no target; the counted version is named.
$admin = (int)$db->query("SELECT id FROM users WHERE username='uitest.admin'")->fetch_row()[0];
$can = []; foreach (DashboardAnalyticsService::PERMISSIONS as $p) $can[$p] = user_can($admin, $p);
$rows = $service->build($admin, $can, null, null)['charts']['completeness']['data']['rows'] ?? [];
$rules = (int)$db->query("SELECT COUNT(*) FROM compliance_rules WHERE rule_type='MIN_TOTAL_UNITS' AND technical_status='active'")->fetch_row()[0];
$check($rows !== [], 'Completeness has rows');
if ($rules === 0) foreach ($rows as $r) $check($r['target'] === null, 'No rule, no target: ' . $r['label']);
$labels = array_column($rows, 'label');
// Admin: every curriculum card and KPI follows the program filter; account cards do not.
$adminAll = $service->build($admin, $can, null, null);
$bsit = (int)$db->query("SELECT id FROM academic_programs WHERE program_code='BSIT'")->fetch_row()[0];
$adminOne = $service->build($admin, $can, $bsit, null);
$check(array_column($adminOne['stats'], 'key') === ['curricula', 'versions', 'subjects_placed', 'approved'], 'Admin one-program KPIs');
$check($adminAll['charts']['accounts_managed'] === $adminOne['charts']['accounts_managed'] && $adminAll['charts']['audit_weekly'] === $adminOne['charts']['audit_weekly'], 'Admin account and audit cards ignore the program filter');
$bcpBsit = (int)$db->query("SELECT COUNT(*) FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.record_source IS NULL AND c.academic_program_id=$bsit")->fetch_row()[0];
$check(array_column($adminOne['stats'], 'value', 'key')['versions'] === $bcpBsit && ($adminOne['charts']['curriculum_status']['data']['total'] ?? 0) === $bcpBsit, 'Admin versions and status follow the program (BCP only)');
$check(!isset($adminOne['charts']['program_coverage']) && isset($adminOne['charts']['units_by_year']) && $adminOne['layout'][0] === 'units_by_year', 'Admin one program: Units per year level replaces Program coverage');
$check(isset($adminAll['charts']['program_coverage']) && !isset($adminAll['charts']['units_by_year']), 'Admin all programs keeps Program coverage');
$check(!isset($adminAll['version_rule']) && $adminAll['charts']['completeness']['info'] === DashboardAnalyticsService::VERSION_RULE_NOTE
    && array_column($adminOne['stats'], 'info', 'key')['subjects_placed'] === DashboardAnalyticsService::VERSION_RULE_NOTE, 'Admin version rule is a tooltip, not a separate line');
$managed = (int)$db->query("SELECT COUNT(*) FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id AND r.is_active=1 WHERE u.is_active=1 AND r.name IN ('staff','acad_office','acad_faculty')")->fetch_row()[0];
$check(array_column($adminAll['stats'], 'value', 'key')['managed_accounts'] === $managed, 'Admin active accounts count Staff, Acad Office and Acad Faculty only');
$check($adminAll['layout'] === ['program_coverage', 'accounts_managed', 'curriculum_status', 'completeness', 'audit_weekly', 'recent_activity'], 'Admin card order');
$check(count($labels) === count(array_unique($labels)), 'One row per curriculum');
// Super Admin has no program-scoped card: the program filter changes nothing on its page.
$sa = (int)$db->query("SELECT id FROM users WHERE username='uitest.superadmin'")->fetch_row()[0];
$can = []; foreach (DashboardAnalyticsService::PERMISSIONS as $p) $can[$p] = user_can($sa, $p);
$program = (int)$db->query("SELECT c.academic_program_id FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id GROUP BY c.academic_program_id ORDER BY COUNT(*) DESC LIMIT 1")->fetch_row()[0];
$all = $service->build($sa, $can, null, null); $one = $service->build($sa, $can, $program, null);
$check($all['stats'] === $one['stats'] && $all['charts'] === $one['charts'] && $all['lists'] === $one['lists'] && $one['filter']['program_id'] === null, 'Super Admin page ignores the program filter');
$check($all['layout'] === ['accounts_by_role', 'curriculum_status', 'compliance_latest', 'signin_activity', 'activity_by_module', 'needs_attention', 'audit_weekly', 'rbac_changes'], 'Super Admin card order');
$checksByKey = array_column($all['charts']['needs_attention']['data']['checks'] ?? [], 'count', 'key');
$check(array_keys($checksByKey) === ['password', 'awaiting', 'returned', 'not_met', 'sources'], 'Needs attention checks');
$check($checksByKey['password'] === (int)$db->query('SELECT COUNT(*) FROM users WHERE is_active=1 AND must_change_password=1')->fetch_row()[0], 'Needs attention: password count');
$check($checksByKey['sources'] === (int)$db->query("SELECT COUNT(*) FROM compliance_references WHERE verification_status NOT IN ('verified','inactive')")->fetch_row()[0], 'Needs attention: sources count');
$bcp = (int)$db->query('SELECT COUNT(*) FROM curriculum_versions WHERE record_source IS NULL')->fetch_row()[0];
$check(($all['charts']['curriculum_status']['data']['total'] ?? 0) === $bcp, 'Curriculum status counts every BCP version, CHED sample excluded');
foreach (['signin_activity', 'activity_by_module', 'compliance_latest', 'curriculum_status'] as $key) $check(in_array($all['charts'][$key]['status'], ['ok', 'empty'], true) && ($all['charts'][$key]['status'] === 'ok' || $all['charts'][$key]['reason'] !== ''), "$key is ok or a short empty state");
// Staff: card order, the version rule as a tooltip, readiness of the working version.
$st = (int)$db->query("SELECT id FROM users WHERE username='uitest.staff'")->fetch_row()[0];
$can = []; foreach (DashboardAnalyticsService::PERMISSIONS as $p) $can[$p] = user_can($st, $p);
foreach ([null, $bsit] as $scope) {
    $s = $service->build($st, $can, $scope, null);
    $check($s['layout'] === ['term_load', 'readiness', 'outcome_coverage', 'compliance_working', 'prerequisite_health', 'needs_attention', 'my_versions'], 'Staff card order');
    $check($s['charts']['term_load']['info'] === DashboardAnalyticsService::VERSION_RULE_NOTE && $s['charts']['readiness']['info'] === DashboardAnalyticsService::VERSION_RULE_NOTE && !isset($s['version_rule']), 'Staff version rule is a tooltip');
    $check(($s['charts']['my_versions']['wide'] ?? false) === true, 'My versions is full width');
    $bars = $s['charts']['readiness']['data']['bars'] ?? [];
    $check($s['filter']['version_id'] === null ? $s['charts']['readiness']['reason'] === 'Pick a program and version' : array_column($bars, 'key') === ['placed', 'weighting', 'outcomes', 'check'], 'Readiness bars');
    foreach ($bars as $b) $check(str_contains($b['href'], 'version_id=') && ($b['total'] > 0 ? $b['done'] <= $b['total'] : $b['note'] !== ''), 'Readiness bar ' . $b['key']);
    foreach ($s['charts']['my_versions']['data']['rows'] ?? [] as $r) $check(in_array($r['status'], ['Draft', 'Returned'], true) && ($r['status'] === 'Returned') === ($r['note'] !== null), 'My versions row');
}
// Staff version picker: only with a program, never empty while a draft exists, and the default is a draft or a returned version.
$one = $service->build($st, $can, $bsit, null);
$check($service->build($st, $can, null, null)['filter']['versions'] === [] && $one['filter']['versions'] !== [], 'Staff versions only with a program');
foreach ($one['filter']['versions'] as $o) $check(str_starts_with($o['short'], $o['label']) && $o['status_label'] !== '', 'Version option texts ' . $o['id']);
$hasDraft = (int)$db->query("SELECT COUNT(*) FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.record_source IS NULL AND c.academic_program_id=$bsit AND v.status='draft' AND v.review_status NOT IN ('under_review','approved','returned')")->fetch_row()[0];
if ($hasDraft) {
    $picked = $one['filter']['version_id'] === null ? null : $db->query('SELECT status, review_status FROM curriculum_versions WHERE id=' . (int)$one['filter']['version_id'])->fetch_assoc();
    $check($picked !== null && ($picked['status'] === 'draft' || $picked['review_status'] === 'returned') && !in_array($picked['review_status'], ['under_review', 'approved'], true), 'Staff default is a draft or returned version');
}
// Acad Office: card order under the KPI row; the program filter switches Approval coverage to one program.
$ao = (int)$db->query("SELECT id FROM users WHERE username='uitest.acadoffice'")->fetch_row()[0];
$can = []; foreach (DashboardAnalyticsService::PERMISSIONS as $p) $can[$p] = user_can($ao, $p);
$aoAll = $service->build($ao, $can, null, null); $aoOne = $service->build($ao, $can, $bsit, null);
$check($aoAll['layout'] === ['review_outcomes', 'curriculum_status', 'awaiting_review', 'approval_coverage', 'compliance_approved', 'my_decisions', 'equivalency_decisions'], 'Acad Office card order');
$check($aoAll['charts']['curriculum_status']['type'] === 'donut' && ($aoAll['charts']['curriculum_status']['data']['total'] ?? 0) === $bcp, 'Acad Office status donut counts every BCP version');
$check($aoAll['charts']['approval_coverage']['type'] === 'donut' && ($aoAll['charts']['approval_coverage']['data']['total'] ?? 0) === (int)$db->query('SELECT COUNT(*) FROM academic_programs')->fetch_row()[0], 'Approval coverage counts every program');
$check($aoOne['charts']['approval_coverage']['type'] === 'facts' && $aoOne['charts']['approval_coverage']['info'] === DashboardAnalyticsService::VERSION_RULE_NOTE, 'One program: Approval coverage shows the counted version');
$check(($aoAll['charts']['awaiting_review']['wide'] ?? false) === true, 'Review queue has its own full-width row');
$check($aoAll['charts']['curriculum_status']['description'] === 'Every BCP curriculum version by its status.' && $aoAll['charts']['approval_coverage']['description'] === 'Programs and strands that have an approved curriculum.', 'Status and coverage subtitles');
$eq = (int)$db->query('SELECT COUNT(*) FROM subject_equivalencies')->fetch_row()[0];
$check(($aoAll['charts']['equivalency_decisions']['data']['total'] ?? 0) === $eq, 'Equivalency decisions count every pair');
$detail = array_column($aoAll['stats'], 'detail', 'key')['awaiting_mine'];
$check(array_column($aoAll['stats'], 'value', 'key')['awaiting_mine'] === 0 ? $detail === 'Nothing waiting' : str_starts_with($detail, 'Oldest waiting'), 'Awaiting KPI subtitle');
foreach ($aoAll['charts']['awaiting_review']['data']['rows'] ?? [] as $r) $check(str_contains($r['href'], 'version_id=') && in_array($r['check'], [null, 'Met', 'Not met', 'Cannot determine'], true), 'Queue row links to the version and carries a check result');
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks checks\n";
exit($failures ? 1 : 0);
