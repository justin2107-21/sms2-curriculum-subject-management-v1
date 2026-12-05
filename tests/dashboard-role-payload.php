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
    'uitest.staff' => ['staff', ['my_drafts', 'returned', 'waiting', 'failing'], ['term_load', 'prerequisite_health', 'compliance_working', 'units_by_category'], ['returned_list', 'my_drafts', 'needs_attention']],
    'uitest.acadoffice' => ['acad_office', ['awaiting_mine', 'avg_days', 'approved_month', 'returned_month'], ['review_outcomes', 'curriculum_status', 'awaiting_review', 'approval_coverage', 'compliance_approved', 'equivalency_decisions'], ['my_decisions']],
    'uitest.acadfaculty' => ['acad_faculty', ['approved', 'outcomes', 'my_subjects'], ['outcome_coverage', 'term_load', 'units_by_category'], ['approved_curricula', 'recently_approved']],
];
$forbidden = [
    'uitest.staff' => ['accounts_by_role', 'audit_weekly', 'rbac_changes', 'password_accounts', 'active_accounts', 'export_log', 'signin_activity', 'activity_by_module', 'curriculum_status'],
    'uitest.acadfaculty' => ['my_drafts', 'accounts_by_role', 'rbac_changes', 'needs_attention', 'pipeline', 'compliance_under_review', 'export_log'],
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
$check($adminAll['version_rule'] === '' && $adminOne['version_rule'] === '' && $adminAll['charts']['completeness']['info'] === DashboardAnalyticsService::VERSION_RULE_NOTE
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
