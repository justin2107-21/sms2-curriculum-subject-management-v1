<?php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
// Database-free checks for dashboard/DashboardShaper.php (envelopes, label
// normalization, representative-version rule, histograms, monthly series).
require_once __DIR__ . '/../dashboard/DashboardShaper.php';
$checks = 0;
function shapeCheck(bool $ok, string $label): void { global $checks; if (!$ok) throw new RuntimeException('FAIL: ' . $label); $checks++; }

// Envelopes never carry numbers unless ok.
foreach ([DashboardShaper::empty(), DashboardShaper::unavailable('reason')] as $envelope) {
    shapeCheck(array_keys($envelope) === ['status', 'reason', 'data'] && $envelope['data'] === [], 'Envelope shape and no data');
}
shapeCheck(DashboardShaper::unavailable('x')['status'] === 'unavailable' && DashboardShaper::empty()['reason'] === 'No data yet for this selection.', 'Envelope statuses');

// Label bug: '1st' and '1st Semester' (and '1st' / '1st Year') merge.
foreach (['1st', '1st Year', 'Year 1', '1', ' 1ST YEAR '] as $raw) shapeCheck(DashboardShaper::yearLabel($raw)['label'] === '1st Year', "Year label $raw");
foreach (['1st', '1st Semester', 'Semester 1', '1'] as $raw) shapeCheck(DashboardShaper::semesterLabel($raw)['label'] === '1st Semester', "Semester label $raw");
shapeCheck(DashboardShaper::yearLabel('2nd')['label'] === '2nd Year' && DashboardShaper::yearLabel('3rd Year')['label'] === '3rd Year', '2nd/3rd year');
shapeCheck(DashboardShaper::yearLabel('Grade 11')['label'] === 'Grade 11', 'SHS grade kept');
shapeCheck(DashboardShaper::yearLabel('Summer Bridge')['label'] === 'Summer Bridge', 'Unparseable raw value kept, not hidden');
shapeCheck(DashboardShaper::semesterLabel('')['label'] === 'Unspecified' && DashboardShaper::semesterLabel('Summer')['label'] === 'Summer', 'Blank and raw semester');

$load = DashboardShaper::termLoad([
    ['year_level' => '1st', 'semester' => '1st', 'units' => 3, 'is_required' => 1],
    ['year_level' => '1st Year', 'semester' => '1st Semester', 'units' => 3, 'is_required' => 1],
    ['year_level' => '1st Year', 'semester' => '2nd Semester', 'units' => 2, 'is_required' => 0],
    ['year_level' => '2nd Year', 'semester' => '1st Semester', 'units' => 3.5, 'is_required' => 1],
]);
shapeCheck($load['status'] === 'ok' && $load['data']['years'] === ['1st Year', '2nd Year'], 'Years merged and ordered');
shapeCheck(array_column($load['data']['series'], 'label') === ['1st Semester', '2nd Semester'], 'Semesters merged and ordered');
shapeCheck($load['data']['series'][0]['points'][0] === ['subjects' => 2, 'units' => 6.0], 'Merged cell counts both rows');
shapeCheck($load['data']['series'][1]['points'][1] === ['subjects' => 0, 'units' => 0.0], 'Missing cell is a real zero inside an ok chart');
shapeCheck($load['data']['totals'] === ['subjects' => 4, 'units' => 11.5, 'required' => 3, 'optional' => 1], 'Totals');
shapeCheck(count($load['data']['merged_labels']) === 2, 'Merged spellings reported for year and semester');
shapeCheck(DashboardShaper::termLoad([])['status'] === 'empty', 'No placements is empty, not zeros');

// Counted-version rule.
$versions = [
    ['id' => 1, 'curriculum_id' => 10, 'status' => 'draft', 'review_status' => 'not_started', 'placements' => 5, 'updated_at' => '2026-05-01 00:00:00'],
    ['id' => 2, 'curriculum_id' => 10, 'status' => 'active', 'review_status' => 'not_started', 'placements' => 1, 'updated_at' => '2026-01-01 00:00:00'],
    ['id' => 3, 'curriculum_id' => 10, 'status' => 'active', 'review_status' => 'not_started', 'placements' => 1, 'updated_at' => '2026-03-01 00:00:00'],
    ['id' => 4, 'curriculum_id' => 20, 'status' => 'draft', 'review_status' => 'not_started', 'placements' => 52, 'updated_at' => '2026-02-01 00:00:00'],
    ['id' => 7, 'curriculum_id' => 20, 'status' => 'draft', 'review_status' => 'not_started', 'placements' => 0, 'updated_at' => '2026-04-01 00:00:00'],
    ['id' => 5, 'curriculum_id' => 20, 'status' => 'archived', 'review_status' => 'approved', 'placements' => 9, 'updated_at' => '2026-09-01 00:00:00'],
    ['id' => 6, 'curriculum_id' => 30, 'status' => 'archived', 'review_status' => 'not_started', 'placements' => 9, 'updated_at' => '2026-09-01 00:00:00'],
    ['id' => 8, 'curriculum_id' => 40, 'status' => 'active', 'review_status' => 'not_started', 'placements' => 9, 'updated_at' => '2026-09-01 00:00:00'],
    ['id' => 9, 'curriculum_id' => 40, 'status' => 'draft', 'review_status' => 'approved', 'placements' => 2, 'updated_at' => '2026-01-01 00:00:00'],
];
$picked = DashboardShaper::countedVersions($versions);
shapeCheck(array_keys($picked) === [10, 20, 40], 'Archived-only curriculum skipped');
shapeCheck($picked[10]['id'] === 3, 'Latest active beats newer draft');
shapeCheck($picked[20]['id'] === 4, 'Draft with placements beats newer empty draft, archived approved ignored');
shapeCheck($picked[40]['id'] === 9, 'Approved beats active');

// Pipeline: six buckets, every version once.
$pipeline = DashboardShaper::pipeline([['id' => 1, 'program_code' => 'A'], ['id' => 2, 'program_code' => 'B']], [
    ['program_id' => 1, 'status' => 'active', 'review_status' => 'not_started'], ['program_id' => 1, 'status' => 'draft', 'review_status' => 'not_started'],
    ['program_id' => 1, 'status' => 'draft', 'review_status' => 'under_review'], ['program_id' => 1, 'status' => 'draft', 'review_status' => 'returned'],
    ['program_id' => 1, 'status' => 'draft', 'review_status' => 'approved'], ['program_id' => 1, 'status' => 'archived', 'review_status' => 'approved'],
]);
shapeCheck(array_values($pipeline['data']['rows'][0]['counts']) === [1, 1, 1, 1, 1, 1] && $pipeline['data']['no_curriculum'] === ['B'], 'Pipeline buckets and programs without a curriculum');

// Targets come only from rules.
$ched = DashboardShaper::chedMinimums([['program_code' => 'bsit', 'title' => 'BSIT minimum', 'parameters_json' => '{"min_units":146}'], ['program_code' => 'BSIT', 'title' => 'later', 'parameters_json' => '{"min_units":1}'], ['program_code' => 'BSBA', 'parameters_json' => 'not json']]);
shapeCheck($ched === ['BSIT' => ['value' => 146.0, 'name' => 'BSIT minimum']], 'CHED minimum per program code; first rule wins, unreadable skipped');
$coverage = DashboardShaper::programCoverage([['program_code' => 'A', 'program_type' => "Bachelor's Degree", 'curricula' => 1], ['program_code' => 'B', 'program_type' => "Bachelor's Degree", 'curricula' => 0], ['program_code' => 'S1', 'program_type' => 'Senior High School Strand', 'curricula' => 0], ['program_code' => 'S2', 'program_type' => 'SHS', 'curricula' => 0]], 1);
shapeCheck($coverage['data']['rows'] === [['label' => 'College', 'with' => 1, 'without' => 1, 'missing' => ['B']], ['label' => 'Senior High', 'with' => 0, 'without' => 2, 'missing' => ['S1']]], 'Program coverage per level, codes without a curriculum capped');
shapeCheck(DashboardShaper::programCoverage([])['status'] === 'empty', 'Program coverage empty without programs');
$byYear = DashboardShaper::unitsByYear([['year_level' => '2nd Year', 'units' => 3], ['year_level' => '1st Year', 'units' => 3], ['year_level' => '1', 'units' => 2.5]]);
shapeCheck($byYear['data']['years'] === [['label' => '1st Year', 'units' => 5.5, 'subjects' => 2], ['label' => '2nd Year', 'units' => 3.0, 'subjects' => 1]], 'Units per year level: merged labels, year order, totals');
shapeCheck(array_column(DashboardShaper::unitsByYear([['year_level' => 'Grade 12', 'units' => 2], ['year_level' => 'Grade 11', 'units' => 1]])['data']['years'], 'label') === ['Grade 11', 'Grade 12'], 'Units per year level: SHS grades in order');
shapeCheck(DashboardShaper::unitsByYear([])['status'] === 'empty', 'Units per year level empty without placements');

// Prerequisite health.
$health = DashboardShaper::prerequisiteHealthRow('X', [
    ['subject_id' => 1, 'year_level' => '1st Year', 'semester' => '1st Semester'], ['subject_id' => 2, 'year_level' => '2nd Year', 'semester' => '1st Semester'],
    ['subject_id' => 3, 'year_level' => '2nd Year', 'semester' => '2nd Semester'], ['subject_id' => 4, 'year_level' => '3rd Year', 'semester' => '1st Semester'],
], [['subject_id' => 2, 'required_subject_id' => 3], ['subject_id' => 4, 'required_subject_id' => 1]]);
shapeCheck($health['later_term'] === 1 && $health['circular'] === 0 && $health['upper_subjects'] === 3 && $health['upper_with_prerequisite'] === 2 && $health['percent'] === 67, 'Prerequisite health counts');

// Average days and discrete buckets.
shapeCheck(DashboardShaper::averageDaysInReview([['version_id' => 1, 'action' => 'submit', 'created_at' => '2026-01-01 00:00:00'], ['version_id' => 1, 'action' => 'return', 'created_at' => '2026-01-03 00:00:00']]) === 2.0, 'Average days');
shapeCheck(DashboardShaper::averageDaysInReview([['version_id' => 1, 'action' => 'submit', 'created_at' => '2026-01-01 00:00:00']]) === null, 'No decision means no average');
$now = new DateTimeImmutable('2026-11-05');
$weekly = DashboardShaper::buckets(['E' => [['day' => '2026-10-20', 'total' => 2], ['day' => '2026-11-04', 'total' => 1]]], null, $now);
shapeCheck($weekly['data']['size'] === 'week' && array_sum($weekly['data']['series'][0]['values']) === 3 && in_array(0, $weekly['data']['series'][0]['values'], true), 'Under 3 months uses weeks, empty week is a real zero');
shapeCheck(DashboardShaper::buckets(['E' => [['day' => '2026-01-20', 'total' => 2]]], null, $now)['data']['size'] === 'month', 'Longer history uses months');

// Prerequisite histogram.
$hist = DashboardShaper::prerequisiteHistogram([
    ['subject_code' => 'A', 'subject_title' => 'A', 'prerequisite_count' => 0],
    ['subject_code' => 'B', 'subject_title' => 'B', 'prerequisite_count' => 1],
    ['subject_code' => 'C', 'subject_title' => 'C', 'prerequisite_count' => 4],
    ['subject_code' => 'D', 'subject_title' => 'D', 'prerequisite_count' => 3],
]);
shapeCheck(array_column($hist['data']['bins'], 'subjects') === [1, 1, 0, 2], 'Histogram bins 0/1/2/3+');
shapeCheck(array_column($hist['data']['top'], 'subject_code') === ['C', 'D', 'B'], 'Top list excludes zero and sorts by count');
shapeCheck(DashboardShaper::prerequisiteHistogram([])['status'] === 'empty', 'Histogram empty');

// Monthly series.
$months = DashboardShaper::months(3, new DateTimeImmutable('2026-11-15'));
shapeCheck($months === ['2026-09', '2026-10', '2026-11'], 'Month window');
$series = DashboardShaper::monthlySeries(['Versions created' => [['month' => '2026-10', 'total' => 2]]], $months);
shapeCheck($series['status'] === 'ok' && $series['data']['series'][0]['values'] === [0, 2, 0], 'Monthly fill');
shapeCheck(DashboardShaper::monthlySeries(['Versions created' => []], $months)['status'] === 'empty', 'No activity is empty');

// Activity wording and next steps.
$label = DashboardShaper::activityLabel('CURRICULUM_VERSION_CREATE', 'curriculum_version');
shapeCheck($label['label'] === 'Created curriculum version' && $label['link'] === 'modules/curriculum/pages/curriculum_builder.php', 'Human activity wording');
shapeCheck(!str_contains(DashboardShaper::activityLabel('SUBJECT_UPDATE', 'subject')['label'], '#'), 'No internal ids');
shapeCheck(DashboardShaper::activityLabel('ODD_THING', 'mystery')['label'] === 'Odd thing' && DashboardShaper::activityLabel('ODD_THING', 'mystery')['link'] === null, 'Unknown action fallback');
shapeCheck(DashboardShaper::draftNextStep(0, 0) === 'Add subject placements' && DashboardShaper::draftNextStep(5, 0) === 'Run compliance validation' && DashboardShaper::draftNextStep(5, 1) === 'Review and update', 'Draft next step');

// Super Admin: one status bar, daily sign-ins, activity by module, role-change sentences.
$bar = DashboardShaper::statusBar([['status' => 'draft', 'review_status' => 'not_started'], ['status' => 'draft', 'review_status' => 'under_review'], ['status' => 'archived', 'review_status' => 'approved'], ['status' => 'active', 'review_status' => 'returned']]);
shapeCheck(array_column($bar['data']['segments'], 'value', 'key') === ['draft' => 1, 'in_review' => 1, 'returned' => 1, 'approved' => 0, 'archived' => 1] && $bar['data']['total'] === 4, 'Status bar: one derived status per version, no empty Active');
shapeCheck(in_array('active', array_column(DashboardShaper::statusBar([['status' => 'active', 'review_status' => 'not_started']])['data']['segments'], 'key'), true), 'Status bar shows Active only when a version has it');
shapeCheck(DashboardShaper::statusBar([])['status'] === 'empty', 'Status bar empty without versions');
$daily = DashboardShaper::daily(['Successful' => [['day' => '2026-03-10', 'total' => 3]], 'Failed' => [['day' => '2026-03-01', 'total' => 9]]], 3, new DateTimeImmutable('2026-03-10'));
shapeCheck($daily['days'] === ['2026-03-08', '2026-03-09', '2026-03-10'] && $daily['series'][0]['values'] === [0, 0, 3] && $daily['series'][1]['values'] === [0, 0, 0], 'Daily series zero-filled, out-of-range days dropped');
shapeCheck(DashboardShaper::moduleOf('SUBJECT_REQUIREMENT_CREATE') === 'Prerequisites' && DashboardShaper::moduleOf('SUBJECT_CREATE') === 'Subjects' && DashboardShaper::moduleOf('AUTH_LOGIN_FAILURE') === 'Sign-in' && DashboardShaper::moduleOf('ODD') === 'Other', 'Module from audit action');
$mods = DashboardShaper::activityByModule([['action' => 'AUTH_LOGIN_SUCCESS', 'total' => 5], ['action' => 'SUBJECT_CREATE', 'total' => 2], ['action' => 'PROGRAM_CREATE', 'total' => 1], ['action' => 'ODD', 'total' => 1]], 2);
shapeCheck(array_column($mods['data']['rows'], 'value', 'label') === ['Sign-in' => 5, 'Subjects' => 2, 'Other' => 2] && $mods['data']['total'] === 9, 'Activity by module: top N then Other');
shapeCheck(DashboardShaper::activityByModule([])['status'] === 'empty', 'Activity by module empty');
$rbac = ['action' => 'RBAC_ROLE_ASSIGNMENT', 'entity_type' => 'user', 'role_id' => 44, 'role_name' => 'Staff', 'target_first_name' => 'Ana', 'target_last_name' => 'Cruz'];
shapeCheck(DashboardShaper::rbacSentence($rbac + ['metadata_json' => '{"role_id":44,"previous_role_ids":[]}'], 'Ben') === 'Ben assigned Staff to Ana Cruz', 'Role assigned sentence');
shapeCheck(DashboardShaper::rbacSentence($rbac + ['metadata_json' => '{"role_id":44,"previous_role_ids":[6,44]}'], 'Ben') === "Ben changed Ana Cruz's role to Staff", 'Role changed sentence');
shapeCheck(DashboardShaper::rbacSentence(['action' => 'RBAC_PERMISSION_CHANGE', 'entity_type' => 'role', 'role_name' => 'Staff'], 'Ben') === 'Ben changed the permissions of Staff', 'Permission change sentence');
shapeCheck(DashboardShaper::rbacSentence(['action' => 'RBAC_PERMISSION_CHANGE', 'entity_type' => 'role', 'role_name' => null], 'Ben') === null && DashboardShaper::rbacSentence(['role_name' => 'Staff', 'action' => 'RBAC_ROLE_ASSIGNMENT'], 'Ben') === null, 'No sentence when the role or target is not stored');

// Pipeline: busiest first, top N only, "no curriculum" listed once and only when asked.
$many = []; $versionsMany = [];
for ($i = 1; $i <= 14; $i++) {
    $many[] = ['id' => $i, 'program_code' => sprintf('P%02d', $i)];
    for ($j = 0; $j < $i; $j++) $versionsMany[] = ['program_id' => $i, 'status' => 'draft', 'review_status' => 'not_started'];
}
$many[] = ['id' => 99, 'program_code' => 'EMPTY'];
$top = DashboardShaper::pipeline($many, $versionsMany, 10, true);
shapeCheck(count($top['data']['rows']) === 10 && $top['data']['total_rows'] === 14, 'Pipeline shows the top 10 of 14 programs');
shapeCheck($top['data']['rows'][0]['label'] === 'P14' && $top['data']['rows'][9]['label'] === 'P05', 'Pipeline rows are sorted by version count, busiest first');
shapeCheck($top['data']['no_curriculum'] === ['EMPTY'], 'Pipeline lists programs without versions when asked');
shapeCheck(DashboardShaper::pipeline($many, $versionsMany, 10, false)['data']['no_curriculum'] === [], 'Pipeline omits "no curriculum" when another card owns that fact');
shapeCheck(DashboardShaper::pipeline([['id' => 99, 'program_code' => 'EMPTY']], [], 10, false)['status'] === DashboardShaper::EMPTY, 'A program with no versions gives an empty pipeline when not listed');
// No hard-coded chart values in the dashboard data layer (no sample/demo arrays).
foreach (['DashboardShaper.php', 'DashboardAnalyticsService.php', 'DashboardAnalyticsRepository.php'] as $file) {
    $source = file_get_contents(__DIR__ . '/../dashboard/' . $file);
    shapeCheck(!preg_match('/\b(sample|demo|fake|mock|lorem)\b/i', $source), "No sample data markers in $file");
}

shapeCheck(DashboardShaper::outcomeStatusCounts([['assessment_state' => null, 'mapped_subjects' => 0], ['assessment_state' => 'complete', 'mapped_subjects' => 2], ['assessment_state' => 'incomplete', 'mapped_subjects' => 1], ['assessment_state' => null, 'mapped_subjects' => 1]])
    === ['Mapped' => 1, 'Unmapped' => 1, 'Incomplete' => 1, 'Not assessed' => 1], 'Outcome status counts');
$approval = static fn(int $id, int $curriculum, string $at): array => ['id' => $id, 'curriculum_id' => $curriculum, 'approved_at' => $at];
shapeCheck(array_column(DashboardShaper::latestApproved([$approval(1, 10, '2026-01-01'), $approval(2, 10, '2026-03-01'), $approval(3, 11, '2026-02-01')]), 'id') === [2, 3], 'One approved version per curriculum, newest first');
// Staff version default and picker texts.
$draft = static fn(int $id, string $created): array => ['id' => $id, 'created_at' => $created];
shapeCheck(DashboardShaper::staffDefaultVersion(7, [$draft(2, 'x')], [], []) === 7 && DashboardShaper::staffDefaultVersion(null, [$draft(2, 'x')], [$draft(3, 'x')], []) === 2
    && DashboardShaper::staffDefaultVersion(null, [], [$draft(3, '2026-01-01'), $draft(4, '2026-02-01')], [$draft(9, '2027-01-01')]) === 4
    && DashboardShaper::staffDefaultVersion(null, [], [], [$draft(9, '2026-01-01')]) === 9 && DashboardShaper::staffDefaultVersion(null, [], [], []) === null, 'Staff default: last edited, returned, newest draft');
$option = static fn(int $id, string $label, string $status, string $review = 'not_started'): array => ['id' => $id, 'version_label' => $label, 'status' => $status, 'review_status' => $review, 'curriculum_code' => 'C' . $id];
shapeCheck(array_column(DashboardShaper::versionOptions([$option(1, 'A', 'draft'), $option(2, 'B', 'draft'), $option(3, 'B', 'draft', 'returned')]), 'short') === ['A', 'B · Draft', 'B · Returned'], 'Version picker adds the status only to repeated names');
// Acad Office helpers.
shapeCheck(DashboardShaper::waitingDetail(null) === 'Nothing waiting' && DashboardShaper::waitingDetail(0) === 'Oldest waiting less than 1 day'
    && DashboardShaper::waitingDetail(1) === 'Oldest waiting 1 day' && DashboardShaper::waitingDetail(9) === 'Oldest waiting 9 days', 'Awaiting KPI subtitle');
$run = static fn(int $p, int $f, int $n): array => ['passed_count' => $p, 'failed_count' => $f, 'not_evaluated_count' => $n];
shapeCheck(DashboardShaper::checkResult(null) === null && DashboardShaper::checkResult($run(5, 1, 2)) === 'Not met' && DashboardShaper::checkResult($run(5, 0, 2)) === 'Cannot determine'
    && DashboardShaper::checkResult($run(5, 0, 0)) === 'Met' && DashboardShaper::checkResult($run(0, 0, 0)) === 'Cannot determine', 'Latest check result');
$cov = DashboardShaper::approvalCoverage([['id' => 1, 'program_code' => 'A'], ['id' => 2, 'program_code' => 'B'], ['id' => 3, 'program_code' => 'C']], [2 => true]);
shapeCheck(array_column($cov['data']['segments'], 'value') === [1, 2] && $cov['data']['segments'][1]['programs'] === ['A', 'C'] && $cov['data']['total'] === 3, 'Approval coverage with and without');
shapeCheck(DashboardShaper::approvalCoverage([], [])['status'] === DashboardShaper::EMPTY, 'Approval coverage without programs is empty');

echo "PASS: $checks dashboard shaping checks (envelopes, label normalization, representative version, histogram, monthly series, activity wording); no database opened.\n";
