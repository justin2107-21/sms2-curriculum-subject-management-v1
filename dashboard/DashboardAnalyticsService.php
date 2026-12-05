<?php

require_once __DIR__ . '/DashboardAnalyticsRepository.php';
require_once __DIR__ . '/DashboardShaper.php';
require_once __DIR__ . '/../modules/curriculum/services/OutcomeCoverageStatus.php';
require_once __DIR__ . '/../modules/curriculum/validators/DomainExceptions.php';
require_once __DIR__ . '/../database/ProvisionalRoles.php';

/**
 * Builds one role's dashboard. Read-only. The profile comes from the user's permissions; only that
 * profile's queries run and only its cards are returned, and each card also checks its own permission.
 */
final class DashboardAnalyticsService
{
    public const PERMISSIONS = ['rbac.manage', 'user.manage', 'audit.view', 'program.view', 'curriculum.view', 'subject.view',
        'prerequisite.view', 'compliance.view', 'grade_weighting.view', 'curriculum.update', 'curriculum.review.submit',
        'curriculum.review.decide', 'curriculum_export.official', 'equivalency.view', 'equivalency.manage'];
    public const VERSION_RULE_NOTE = 'Each curriculum counts one version: approved, otherwise active, otherwise the latest draft with subjects.';
    private const OUTCOME_SOURCE_KEY = 'CHED-CMO-25-2015-BSIT';
    private const OUTCOME_PROGRAM_CODE = 'BSIT';
    private const CURRICULA = 'modules/curriculum/pages/curriculum_builder.php';
    private const MAPPING = 'modules/curriculum/pages/subject_mapping.php';
    private const PROGRAMS = 'modules/curriculum/pages/academic_programs.php';
    private const VALIDATION = 'modules/curriculum/pages/validate_curriculum.php';
    private const COMPLIANCE = 'modules/curriculum/pages/compliance_validator.php';
    /** Long item lists show this many rows; the rest is behind the module's own page. */
    public const TOP = 10;

    private DashboardAnalyticsRepository $repo;
    private array $can = [];
    private int $userId = 0;
    private ?int $programId = null;
    /** Versions this user may read in the current filter. */
    private array $versions = [];
    private array $counted = [];

    public function __construct(mysqli $db, private array $config = [])
    {
        $this->repo = new DashboardAnalyticsRepository($db);
    }

    /** First match wins. */
    public static function profile(array $can): string
    {
        foreach (['rbac.manage' => 'super_admin', 'user.manage' => 'admin', 'curriculum.review.decide' => 'acad_office',
            'curriculum.review.submit' => 'staff', 'curriculum.view' => 'acad_faculty'] as $permission => $profile) {
            if (!empty($can[$permission])) return $profile;
        }
        return 'none';
    }

    /** @param array<string,bool> $can permission => granted */
    public function build(int $userId, array $can, ?int $programId, ?int $versionId): array
    {
        $this->can = $can;
        $this->userId = $userId;
        if ($programId !== null && !$this->repo->programExists($programId)) {
            throw new DomainNotFoundException('Program or strand not found.');
        }
        $profile = self::profile($can);
        // Super Admin has no program-scoped card, so the program filter does not apply to its page.
        if ($profile === 'super_admin') $programId = $versionId = null;
        $this->programId = $programId;
        $this->versions = $this->allow('curriculum.view') ? array_values(array_filter($this->repo->versions($programId),
            static fn(array $v): bool => CurriculumReadScope::allows($v, $userId))) : [];
        $this->counted = array_values(DashboardShaper::countedVersions($this->versions));

        $usesVersion = in_array($profile, ['staff', 'acad_faculty'], true);
        $selected = $usesVersion ? $this->selectVersion($versionId) : null;
        $cards = match ($profile) {
            'super_admin' => $this->superAdmin(),
            'admin' => $this->admin(),
            'staff' => $this->staff($selected),
            'acad_office' => $this->acadOffice(),
            'acad_faculty' => $this->acadFaculty($selected),
            default => ['stats' => [], 'charts' => [], 'lists' => []],
        };
        if (empty($this->config['dashboard.show_pending_charts'] ?? true)) {
            foreach (['charts', 'lists'] as $group) {
                $cards[$group] = array_filter($cards[$group], static fn($c) => $c['status'] !== DashboardShaper::UNAVAILABLE);
            }
        }
        return [
            'profile' => $profile,
            'filter' => [
                'program_id' => $programId,
                'version_id' => $selected !== null ? (int)$selected['id'] : null,
                'versions' => $usesVersion && $programId !== null ? array_map(static fn($v) => [
                    'id' => (int)$v['id'], 'label' => $v['version_label'], 'status' => $v['status'], 'curriculum_code' => $v['curriculum_code'],
                ], $this->versions) : [],
            ],
            'stats' => array_slice($cards['stats'], 0, 4),
            'charts' => $cards['charts'],
            'lists' => $cards['lists'],
            'layout' => $cards['layout'] ?? [],
            // Admin shows this rule as an ⓘ tooltip on the cards that use it, not as a separate line.
            'version_rule' => $profile !== 'admin' && (isset($cards['charts']['completeness']) || isset($cards['charts']['prerequisite_health'])) ? self::VERSION_RULE_NOTE : '',
            'show_pending_charts' => (bool)($this->config['dashboard.show_pending_charts'] ?? true),
        ];
    }

    public function programs(): array
    {
        $programs = array_map(static function (array $p): array {
            $isShs = DashboardShaper::isShs($p['program_type'] ?? null);
            return [
                'id' => (int)$p['id'], 'code' => (string)$p['program_code'], 'name' => (string)$p['program_name'],
                'group' => $isShs ? 'Senior High School strands' : 'College programs', 'curricula' => (int)$p['curricula'],
                'level' => $isShs ? 'shs' : 'college', 'inactive' => strtolower((string)($p['status'] ?? 'active')) !== 'active',
            ];
        }, $this->repo->programs());
        usort($programs, static fn(array $a, array $b): int => [$a['inactive'], $a['code']] <=> [$b['inactive'], $b['code']]);
        return $programs;
    }

    private function allow(string ...$permissions): bool
    {
        foreach ($permissions as $permission) if (empty($this->can[$permission])) return false;
        return true;
    }

    // ---- Role card sets ----

    private function superAdmin(): array
    {
        $accounts = $this->allow('user.manage') ? $this->repo->accountCounts() : ['active' => 0, 'must_change' => 0];
        $programs = $this->allow('program.view') ? $this->repo->programs() : [];
        $withCurriculum = count(array_filter($programs, static fn($p) => (int)$p['curricula'] > 0));
        $audit = $this->allow('audit.view');
        $stats = [
            $this->stat('active_accounts', 'Active accounts', $accounts['active'], 'admin/users.php'),
            $this->stat('programs_with_curriculum', 'Programs with a curriculum', $withCurriculum . ' of ' . count($programs), self::PROGRAMS),
            $this->stat('awaiting', 'Awaiting review', $this->countReview('under_review'), self::CURRICULA),
            $this->stat('audit_7d', 'Audit events, 7 days', $audit ? $this->repo->auditCountSince($this->daysAgo(7)) : 0, 'admin/audit_logs.php'),
        ];

        // BCP versions only: CHED reference versions (record_source set) never reach $this->versions.
        $current = array_values(array_filter($this->versions, static fn($v) => $v['status'] !== 'archived'));
        $runs = $this->allow('compliance.view') ? $this->repo->latestComplianceRuns(array_map(static fn($v) => (int)$v['id'], $current)) : [];
        $checks = [];
        if ($this->allow('user.manage')) $checks[] = ['key' => 'password', 'label' => 'Accounts needing a password change', 'count' => $accounts['must_change'], 'module' => 'admin/users.php', 'module_label' => 'Users'];
        if ($this->allow('curriculum.view')) {
            $checks[] = ['key' => 'awaiting', 'label' => 'Versions awaiting review', 'count' => $this->countReview('under_review'), 'module' => self::CURRICULA, 'module_label' => 'Curriculum Builder'];
            $checks[] = ['key' => 'returned', 'label' => 'Versions returned for changes', 'count' => $this->countReview('returned'), 'module' => self::CURRICULA, 'module_label' => 'Curriculum Builder'];
        }
        if ($this->allow('compliance.view')) {
            $checks[] = ['key' => 'not_met', 'label' => 'Compliance rules not met in the latest check of each version', 'count' => array_sum(array_map(static fn($r) => (int)$r['failed_count'], $runs)), 'module' => self::COMPLIANCE, 'module_label' => 'Compliance Validator'];
            $checks[] = ['key' => 'sources', 'label' => 'Sources not yet confirmed', 'count' => $this->repo->unconfirmedSourceCount(), 'module' => self::COMPLIANCE . '?view=sources', 'module_label' => 'Compliance Validator → Sources'];
        }

        $roles = $this->allow('user.manage') ? array_map(static fn($r) => ['label' => $r['display_name'], 'value' => (int)$r['accounts']], $this->repo->accountsByRole()) : [];
        $since30 = $this->daysAgo(29);
        $signIns = ['Successful' => [], 'Failed' => []];
        if ($audit) foreach ($this->repo->signInsPerDay($since30) as $r) $signIns[$r['action'] === 'AUTH_LOGIN_SUCCESS' ? 'Successful' : 'Failed'][] = $r;
        $signInData = DashboardShaper::daily($signIns, 30);
        $signInTotal = array_sum(array_map(static fn($s) => array_sum($s['values']), $signInData['series']));
        $results = ['Met' => 0, 'Not met' => 0, 'Cannot determine' => 0];
        foreach ($runs as $r) { $results['Met'] += (int)$r['passed_count']; $results['Not met'] += (int)$r['failed_count']; $results['Cannot determine'] += (int)$r['not_evaluated_count']; }

        $charts = [
            'needs_attention' => $this->meta('Needs attention', 'checks', null, '', $checks === [] ? DashboardShaper::empty() : DashboardShaper::ok(['checks' => $checks])),
            'accounts_by_role' => $this->meta('Accounts by role', 'donut', 'admin/users.php', 'Active accounts in each current role.',
                $this->donut($roles, 'No active accounts.')),
            'curriculum_status' => $this->meta('Curriculum status', 'bar', self::CURRICULA, 'Every BCP curriculum version by its status.',
                $this->allow('curriculum.view') ? DashboardShaper::statusBar($this->versions) : DashboardShaper::empty()),
            'compliance_latest' => $this->meta('Latest compliance results', 'bar', self::COMPLIANCE,
                'Latest check of each current BCP version: ' . count($runs) . ' of ' . count($current) . ' checked.',
                !$this->allow('compliance.view') ? DashboardShaper::empty() : (array_sum($results) === 0 ? DashboardShaper::empty('No checks yet. Run Check now in the Compliance Validator.')
                    : DashboardShaper::ok(['segments' => array_map(static fn($k, $v) => ['key' => $k, 'label' => $k, 'value' => $v], array_keys($results), $results), 'total' => array_sum($results)]))),
            'signin_activity' => $this->meta('Sign-in activity, last 30 days', 'line', 'admin/audit_logs.php', 'Successful and failed sign-ins per day.',
                !$audit ? DashboardShaper::empty() : ($signInTotal === 0 ? DashboardShaper::empty('No sign-ins in the last 30 days.') : DashboardShaper::ok($signInData))),
            'activity_by_module' => $this->meta('Activity by module, last 30 days', 'bar', 'admin/audit_logs.php', 'Audit events grouped by module.',
                $audit ? DashboardShaper::activityByModule($this->repo->auditActionCounts($since30)) : DashboardShaper::empty()),
            'audit_weekly' => $this->meta('Audit events per week', 'bar', 'admin/audit_logs.php', 'All logged events, last 12 weeks.',
                $audit ? DashboardShaper::buckets(['Events' => $this->repo->auditPerDay($this->daysAgo(90))], 'week') : DashboardShaper::empty()),
        ];
        $lists = [
            'rbac_changes' => $this->meta('Recent role and permission changes', 'list', 'admin/audit_logs.php', '', $this->listOf(array_map(function ($r) {
                $sentence = DashboardShaper::rbacSentence($r, $this->person($r));
                return $sentence !== null ? ['primary' => $sentence, 'secondary' => '', 'meta' => $r['created_at']] : [
                    'primary' => $r['action'] === 'RBAC_ROLE_ASSIGNMENT' ? 'Role assigned' : 'Permissions changed',
                    'secondary' => $r['description'] . ' · ' . $this->person($r), 'meta' => $r['created_at']];
            }, $audit ? $this->repo->rbacChanges(5) : []), 'No recent changes.')),
        ];
        // Card order on the page (two per row): the lists sit beside charts.
        $layout = ['accounts_by_role', 'curriculum_status', 'compliance_latest', 'signin_activity', 'activity_by_module', 'needs_attention', 'audit_weekly', 'rbac_changes'];
        return compact('stats', 'charts', 'lists', 'layout');
    }

    private function admin(): array
    {
        // Every curriculum card and KPI follows the Program / Strand filter; account cards always count all accounts.
        $allPrograms = $this->repo->programs();
        $counts = $this->repo->overallCounts($this->programId);
        $managed = [];
        foreach ($this->allow('user.manage') ? $this->repo->accountsByRole() : [] as $r) {
            if (in_array($r['name'], ProvisionalRoles::LIMITED_ROLES, true)) $managed[$r['name']] = $r;
        }
        $segments = [];
        foreach (ProvisionalRoles::LIMITED_ROLES as $name) {
            $segments[] = ['label' => ProvisionalRoles::definitions()[$name]['label'] ?? $name, 'value' => (int)($managed[$name]['accounts'] ?? 0)];
        }
        $activeManaged = array_sum(array_column($segments, 'value'));
        $mustChange = array_sum(array_map(static fn($r) => (int)$r['must_change'], $managed));

        if ($this->programId === null) {
            $stats = [
                $this->stat('programs_with_curriculum', 'Programs with a curriculum', count(array_filter($allPrograms, static fn($p) => (int)$p['curricula'] > 0)) . ' of ' . count($allPrograms), self::PROGRAMS),
                $this->stat('curricula', 'Curricula', $counts['curricula'], self::CURRICULA),
                $this->stat('approved', 'Approved versions', $this->countReview('approved'), self::CURRICULA),
                $this->stat('managed_accounts', 'Active accounts', $activeManaged, 'admin/users.php', 'All accounts · Staff, Acad Office, Acad Faculty'),
            ];
        } else {
            $placed = [];
            foreach ($this->repo->placementsForVersions(array_map(static fn($v) => (int)$v['id'], $this->counted)) as $p) $placed[(int)$p['subject_id']] = true;
            $stats = [
                $this->stat('curricula', 'Curricula', $counts['curricula'], self::CURRICULA),
                $this->stat('versions', 'Versions', count($this->versions), self::CURRICULA, 'BCP only'),
                $this->stat('subjects_placed', 'Subjects placed', count($placed), self::MAPPING, 'In the counted version of each curriculum') + ['info' => self::VERSION_RULE_NOTE],
                $this->stat('approved', 'Approved versions', $this->countReview('approved'), self::CURRICULA),
            ];
        }

        // All programs: coverage per level. One program: units per year level of its counted version (the KPIs' version rule).
        $first = $this->programId === null ? 'program_coverage' : 'units_by_year';
        if ($this->programId === null) {
            $firstCard = $this->meta('Program coverage', 'bar', self::PROGRAMS, 'Programs and strands with a curriculum, per level.', DashboardShaper::programCoverage($allPrograms));
        } else {
            $best = DashboardShaper::bestVersion($this->counted);
            $firstCard = $this->meta('Units per year level', 'bar', self::CURRICULA,
                $best === null ? 'Units placed in the counted version.' : 'Units placed in ' . $this->versionName($best) . '.',
                $best === null ? DashboardShaper::empty('No curriculum version with subjects yet.') : DashboardShaper::unitsByYear($this->repo->placements((int)$best['id']))) + ['info' => self::VERSION_RULE_NOTE];
        }
        $charts = [
            $first => $firstCard,
            'accounts_managed' => $this->meta('Accounts I manage', 'donut', 'admin/users.php', 'All accounts: active Staff, Acad Office and Acad Faculty.',
                $activeManaged > 0 ? DashboardShaper::ok(['segments' => $segments, 'total' => $activeManaged, 'must_change' => $mustChange]) : DashboardShaper::empty('No active accounts you manage.')),
            'curriculum_status' => $this->meta('Curriculum status', 'bar', self::CURRICULA, 'Every BCP curriculum version by its status.',
                $this->allow('curriculum.view') ? DashboardShaper::statusBar($this->versions) : DashboardShaper::empty()),
            'completeness' => $this->completeness() + ['info' => self::VERSION_RULE_NOTE],
            'audit_weekly' => $this->meta('Audit events per week', 'bar', 'admin/audit_logs.php', 'All logged events, last 12 weeks.',
                $this->allow('audit.view') ? DashboardShaper::buckets(['Events' => $this->repo->auditPerDay($this->daysAgo(90))], 'week') : DashboardShaper::empty()),
        ];

        $readable = array_flip(array_map(static fn($v) => (int)$v['id'], $this->versions));
        $events = [];
        foreach ($this->repo->recentlyApproved($this->programId, 10) as $r) {
            if (isset($readable[(int)$r['id']])) $events[] = ['icon' => 'circle-check', 'primary' => $this->versionName($r), 'secondary' => 'Approved by ' . $this->person($r), 'meta' => $r['created_at']];
        }
        if ($this->allow('audit.view', 'curriculum_export.official')) foreach ($this->repo->officialExports($this->programId, 5) as $r) {
            $events[] = ['icon' => 'file-export', 'primary' => $r['program_code'] . ' · ' . $r['curriculum_code'] . ' · ' . ($r['stored_label'] ?: $r['version_label']),
                'secondary' => 'Official export by ' . $this->person($r), 'meta' => $r['created_at']];
        }
        usort($events, static fn($a, $b) => strcmp((string)$b['meta'], (string)$a['meta']));
        $lists = [
            'recent_activity' => $this->meta('Recent curriculum activity', 'list', self::CURRICULA, '', $this->listOf(array_slice($events, 0, 5), 'No approvals or official exports yet.')),
        ];
        $layout = [$first, 'accounts_managed', 'curriculum_status', 'completeness', 'audit_weekly', 'recent_activity'];
        return compact('stats', 'charts', 'lists', 'layout');
    }

    private function staff(?array $selected): array
    {
        $mine = $this->repo->myVersions($this->userId, $this->programId);
        $drafts = array_values(array_filter($mine, static fn($v) => $v['status'] === 'draft' && !in_array($v['review_status'], ['under_review', 'approved', 'returned'], true)));
        $returned = array_values(array_filter($mine, static fn($v) => $v['review_status'] === 'returned'));
        $waiting = array_filter($mine, static fn($v) => $v['review_status'] === 'under_review');
        $failing = $this->allow('compliance.view') ? array_values(array_filter($mine, static fn($v) => (int)$v['failed_count'] > 0)) : [];
        $stats = [
            $this->stat('my_drafts', 'My drafts', count($drafts), self::CURRICULA),
            $this->stat('returned', 'Returned to me', count($returned), self::CURRICULA),
            $this->stat('waiting', 'Awaiting decision', count($waiting), self::CURRICULA),
            $this->stat('failing', 'Not met checks', count($failing), 'modules/curriculum/pages/validation_history.php'),
        ];
        $charts = ['term_load' => $this->termLoad($selected), 'prerequisite_health' => $this->prerequisiteHealth(),
            'compliance_working' => $this->complianceWorking($selected)];
        $charts['units_by_category'] = $this->unitsByCategory();

        $attention = [];
        foreach ($failing as $v) {
            $attention[] = ['primary' => $this->versionName($v), 'secondary' => (int)$v['failed_count'] . ' not met checks', 'meta' => ''];
        }
        if ($this->allow('grade_weighting.view')) {
            $ids = [];
            foreach ($mine as $v) if ($v['status'] !== 'archived' && (int)$v['placements'] > 0) $ids[(int)$v['id']] = $v;
            $weights = $this->repo->gradeWeightingForVersions(array_keys($ids));
            foreach ($ids as $id => $v) {
                $w = $weights[$id] ?? ['placements' => 0, 'complete' => 0];
                $incomplete = $w['placements'] - $w['complete'];
                if ($w['placements'] > 0 && $incomplete > 0) {
                    $attention[] = ['primary' => $this->versionName($v), 'secondary' => $incomplete . ' of ' . $w['placements'] . ' placements with incomplete grade weighting', 'meta' => ''];
                }
            }
        }
        $lists = [
            'returned_list' => $this->meta('Returned for changes', 'list', self::CURRICULA, '', $this->listOf(array_map(fn($v) => [
                'primary' => $this->versionName($v), 'secondary' => 'Reason: ' . ($v['last_reason'] ?: 'none recorded'), 'meta' => $v['updated_at'],
            ], array_slice($returned, 0, 5)), 'Nothing returned.')),
            'my_drafts' => $this->meta('My drafts', 'list', self::CURRICULA, '', $this->listOf(array_map(fn($v) => [
                'primary' => $this->versionName($v),
                'secondary' => (int)$v['placements'] . ' placements · Next: ' . DashboardShaper::draftNextStep((int)$v['placements'], (int)$v['runs']),
                'meta' => $v['updated_at'],
            ], array_slice($drafts, 0, 5)), 'No drafts.')),
            'needs_attention' => $this->meta('Needs attention', 'list', self::CURRICULA, 'Not met checks and incomplete grade weighting in your versions.',
                $this->listOf(array_slice($attention, 0, 8), 'Nothing needs attention.')),
        ];
        return compact('stats', 'charts', 'lists');
    }

    private function acadOffice(): array
    {
        $awaiting = $this->repo->awaitingReview($this->userId, $this->programId);
        $events = $this->repo->reviewEvents($this->programId, $this->daysAgo(365));
        $thisMonth = date('Y-m');
        $since90 = $this->daysAgo(90);
        $inMonth = static fn(string $action): int => count(array_filter($events, static fn($e) => $e['action'] === $action && str_starts_with((string)$e['created_at'], $thisMonth)));
        $average = DashboardShaper::averageDaysInReview(array_filter($events, static fn($e) => (string)$e['created_at'] >= $since90 || $e['action'] === 'submit'));
        $now = time();
        $waitDays = static fn(array $r): int => max(0, intdiv($now - (int)strtotime((string)$r['submitted_at']), 86400));
        $oldest = $awaiting === [] ? null : max(array_map($waitDays, $awaiting));
        $stats = [
            $this->stat('awaiting_mine', 'Awaiting my review', count($awaiting), self::CURRICULA, DashboardShaper::waitingDetail($oldest)),
            $this->stat('avg_days', 'Average days in review', $average, self::CURRICULA, $average === null ? 'No decisions in the last 90 days' : 'Last 90 days'),
            $this->stat('approved_month', 'Approved this month', $inMonth('approve'), self::CURRICULA),
            $this->stat('returned_month', 'Returned this month', $inMonth('return'), self::CURRICULA),
        ];
        $series = ['Submitted' => [], 'Approved' => [], 'Returned' => []];
        $names = ['submit' => 'Submitted', 'approve' => 'Approved', 'return' => 'Returned'];
        foreach ($events as $e) {
            if (isset($names[$e['action']])) $series[$names[$e['action']]][] = ['day' => substr((string)$e['created_at'], 0, 10), 'total' => 1];
        }
        $approved = array_values(array_filter($this->versions, static fn($v) => $v['review_status'] === 'approved' && $v['status'] !== 'archived'));
        $canCheck = $this->allow('compliance.view');
        $runs = [];
        if ($canCheck) foreach ($this->repo->latestComplianceRuns(array_merge(array_map(static fn($r) => (int)$r['id'], $awaiting), array_map(static fn($v) => (int)$v['id'], $this->counted))) as $r) $runs[(int)$r['version_id']] = $r;

        $queue = array_map(fn($r) => [
            'program' => (string)$r['program_code'], 'curriculum' => (string)$r['curriculum_code'], 'version' => (string)$r['version_label'],
            'submitted_by' => $this->person($r), 'submitted_at' => (string)$r['submitted_at'], 'days_waiting' => $waitDays($r),
            'href' => self::CURRICULA . '?program_id=' . (int)$r['program_id'] . '&curriculum_id=' . (int)$r['curriculum_id'] . '&version_id=' . (int)$r['id'],
        ] + ($canCheck ? ['check' => DashboardShaper::checkResult($runs[(int)$r['id']] ?? null)] : []), array_slice($awaiting, 0, self::TOP));

        $charts = [
            'review_outcomes' => $this->meta('Review outcomes per month', 'bar', self::CURRICULA, 'Versions submitted, approved and returned.',
                $events === [] ? DashboardShaper::empty('No reviews yet.') : DashboardShaper::buckets($series, 'month')),
            'curriculum_status' => $this->meta('Curriculum status', 'donut', self::CURRICULA, 'Every BCP curriculum version by its status.',
                $this->allow('curriculum.view') ? DashboardShaper::statusBar($this->versions) : DashboardShaper::empty()),
            'awaiting_review' => $this->meta('Awaiting my review', 'queue', self::CURRICULA, 'Versions submitted by others, oldest first.',
                $queue === [] ? DashboardShaper::empty('Nothing is waiting for your review.') : DashboardShaper::ok(['rows' => $queue, 'total_rows' => count($awaiting)])) + ['wide' => true],
            'approval_coverage' => $this->approvalCoverage($runs),
            'compliance_approved' => $this->meta('Compliance results of approved versions', 'bar', self::COMPLIANCE, 'Latest Check now of each approved version.',
                $canCheck ? $this->compliance($approved, 'No approved versions yet.', 'No approved version has been checked yet. Run Check now in the Compliance Validator.') : DashboardShaper::empty()),
            'equivalency_decisions' => $this->equivalencyDecisions(),
        ];
        $lists = [
            'my_decisions' => $this->meta('My recent decisions', 'list', self::CURRICULA, '', $this->listOf(array_map(fn($r) => [
                'icon' => $r['action'] === 'approve' ? 'circle-check' : 'rotate-left',
                'primary' => ($r['action'] === 'approve' ? 'Approved' : 'Returned') . ' · ' . $this->versionName($r),
                'secondary' => 'Note: ' . ($r['comments'] ?: 'none recorded'), 'meta' => $r['created_at'],
            ], $this->repo->myDecisions($this->userId, $this->programId, 5)), 'No decisions yet.')),
        ];
        // Two per row under the KPI row; the review queue has a row of its own.
        $layout = ['review_outcomes', 'curriculum_status', 'awaiting_review', 'approval_coverage', 'compliance_approved', 'my_decisions', 'equivalency_decisions'];
        return compact('stats', 'charts', 'lists', 'layout');
    }

    /** All programs: programs with an approved curriculum against without. One program: facts about its counted version. */
    private function approvalCoverage(array $runs): array
    {
        $title = 'Approval coverage';
        if (!$this->allow('curriculum.view')) return $this->meta($title, 'donut', self::PROGRAMS, '', DashboardShaper::empty());
        if ($this->programId === null) {
            $approved = [];
            foreach ($this->versions as $v) if ($v['review_status'] === 'approved' && $v['status'] !== 'archived') $approved[(int)$v['program_id']] = true;
            return $this->meta($title, 'donut', self::PROGRAMS, 'Programs and strands that have an approved curriculum.',
                DashboardShaper::approvalCoverage($this->repo->programs(), $approved));
        }
        $best = DashboardShaper::bestVersion($this->counted);
        if ($best === null) return $this->meta($title, 'facts', self::CURRICULA, 'The counted version of this program.', DashboardShaper::empty('No curriculum version yet.')) + ['info' => self::VERSION_RULE_NOTE];
        $total = 0.0;
        foreach ($this->repo->placementTotals([(int)$best['id']]) as $row) $total = round((float)$row['required_units'] + (float)$row['optional_units'], 2);
        $minimum = DashboardShaper::chedMinimums($this->repo->chedMinimumUnitRules())[strtoupper((string)$best['program_code'])] ?? null;
        $run = $runs[(int)$best['id']] ?? null;
        return $this->meta($title, 'facts', self::CURRICULA, 'The counted version of this program.', DashboardShaper::ok([
            'version' => $this->versionName($best), 'status_key' => DashboardShaper::pipelineBucket($best),
            'status' => DashboardShaper::PIPELINE[DashboardShaper::pipelineBucket($best)],
            'units' => $total, 'minimum' => $minimum['value'] ?? null, 'minimum_name' => $minimum['name'] ?? null,
        ] + ($this->allow('compliance.view') ? ['check' => DashboardShaper::checkResult($run), 'checked_at' => $run['created_at'] ?? null,
            'counts' => $run === null ? null : ['Met' => (int)$run['passed_count'], 'Not met' => (int)$run['failed_count'], 'Cannot determine' => (int)$run['not_evaluated_count']]] : []))) + ['info' => self::VERSION_RULE_NOTE];
    }

    private function equivalencyDecisions(): array
    {
        $title = 'Equivalency decisions';
        $module = 'modules/curriculum/pages/subject_equivalency.php';
        if (!$this->allow('equivalency.view')) return $this->meta($title, 'donut', $module, '', DashboardShaper::empty());
        $counts = ['Equivalent' => 0, 'Not equivalent' => 0, 'Needs review' => 0];
        foreach ($this->repo->equivalencyDecisions($this->programId) as $r) {
            $label = match ((string)$r['decision_status']) { 'equivalent' => 'Equivalent', 'not_equivalent' => 'Not equivalent', default => 'Needs review' };
            $counts[$label] += (int)$r['total'];
        }
        return $this->meta($title, 'donut', $module, 'Subject pairs by decision.', $this->donut(array_map(static fn($k, $v) => ['label' => $k, 'value' => $v], array_keys($counts), $counts),
            $this->programId === null ? 'No equivalency decisions yet.' : 'No equivalency decisions for subjects in this program.'))
            + ($this->programId === null ? [] : ['info' => 'Pairs where either subject is placed in a curriculum of this program.']);
    }

    private function acadFaculty(?array $selected): array
    {
        $outcomes = $this->outcomeCoverage($selected);
        $stats = [
            $this->stat('approved', 'Approved curricula', $this->countReview('approved'), self::CURRICULA),
        ];
        $stats[] = $outcomes['status'] === DashboardShaper::OK
            ? $this->stat('outcomes', 'Outcomes covered', count(array_filter($outcomes['data']['outcomes'], static fn($o) => $o['mapped_subjects'] > 0)), self::MAPPING, 'of ' . count($outcomes['data']['outcomes']) . ' · ' . $selected['version_label'])
            : ['key' => 'outcomes', 'label' => 'Outcomes covered', 'value' => null, 'detail' => 'Not available yet', 'module' => self::MAPPING];
        $stats[] = ['key' => 'my_subjects', 'label' => 'My subjects', 'value' => null, 'detail' => 'Pending: no faculty-subject link', 'module' => null];
        $charts = [
            'outcome_coverage' => $this->meta('Outcome coverage', 'radar', self::MAPPING,
                $selected === null ? 'Subjects mapped to each graduate outcome.' : 'Subjects mapped to each graduate outcome in ' . $this->versionName($selected) . '.', $outcomes),
            'term_load' => $this->termLoad($selected),
            'units_by_category' => $this->unitsByCategory(),
        ];
        $approved = array_values(array_filter($this->versions, static fn($v) => $v['review_status'] === 'approved' && $v['status'] !== 'archived'));
        $lists = [
            'approved_curricula' => $this->meta('Approved curricula', 'list', self::CURRICULA, '', $this->listOf(array_map(fn($v) => [
                'primary' => $this->labelledRow($v), 'secondary' => $v['curriculum_name'], 'meta' => '',
            ], array_slice($approved, 0, 5)), 'None approved yet.')),
            'recently_approved' => $this->approvedList('Recently approved'),
        ];
        return compact('stats', 'charts', 'lists');
    }

    // ---- Cards ----

    private function completeness(): array
    {
        $totals = [];
        foreach ($this->repo->placementTotals(array_map(static fn($v) => (int)$v['id'], $this->counted)) as $row) {
            $totals[(int)$row['version_id']] = round((float)$row['required_units'] + (float)$row['optional_units'], 2);
        }
        $rows = [];
        $minimums = DashboardShaper::chedMinimums($this->repo->chedMinimumUnitRules());
        foreach ($this->counted as $v) {
            $target = $minimums[strtoupper((string)$v['program_code'])] ?? null;
            $rows[] = ['label' => $v['program_code'] . ' · ' . $v['curriculum_code'] . ' · ' . $v['version_label'],
                'units' => $totals[(int)$v['id']] ?? 0.0, 'target' => $target['value'] ?? null, 'target_name' => $target['name'] ?? null];
        }
        usort($rows, static fn($a, $b) => [$b['units'], $a['label']] <=> [$a['units'], $b['label']]);
        $total = count($rows);
        return $this->meta('Curriculum completeness', 'bar', self::CURRICULA, 'Placed units of each counted version against the CHED minimum total units, largest first.',
            $rows === [] ? DashboardShaper::empty('No curriculum with subjects yet.') : DashboardShaper::ok(['rows' => array_slice($rows, 0, self::TOP), 'total_rows' => $total]));
    }

    private function prerequisiteHealth(): array
    {
        $title = 'Prerequisite health';
        $module = 'modules/curriculum/pages/prerequisite_configuration.php';
        if (!$this->allow('curriculum.view', 'prerequisite.view')) return $this->meta($title, 'bar', $module, '', DashboardShaper::empty());
        $ids = array_map(static fn($v) => (int)$v['id'], $this->counted);
        $byVersionPlacements = [];
        foreach ($this->repo->placementsForVersions($ids) as $p) $byVersionPlacements[(int)$p['version_id']][] = $p;
        $byVersionEdges = [];
        foreach ($this->repo->prerequisiteEdges($ids) as $e) $byVersionEdges[(int)$e['version_id']][] = $e;
        $rows = [];
        foreach ($this->counted as $v) {
            $id = (int)$v['id'];
            if (empty($byVersionPlacements[$id])) continue;
            $rows[] = DashboardShaper::prerequisiteHealthRow($v['program_code'] . ' · ' . $v['curriculum_code'] . ' · ' . $v['version_label'],
                $byVersionPlacements[$id], $byVersionEdges[$id] ?? []);
        }
        if ($rows === []) return $this->meta($title, 'bar', $module, '', DashboardShaper::empty('No placed subjects to check yet.'));
        // Curricula with the most conflicts first, then the lowest prerequisite coverage.
        usort($rows, static fn($a, $b) => [-($a['later_term'] + $a['circular']), $a['percent'] ?? 101, $a['label']] <=> [-($b['later_term'] + $b['circular']), $b['percent'] ?? 101, $b['label']]);
        $data = ['total_rows' => count($rows), 'rows' => array_slice($rows, 0, self::TOP)];
        if ($this->programId !== null) {
            $histogram = DashboardShaper::prerequisiteHistogram($this->repo->prerequisiteCounts($ids));
            if ($histogram['status'] === DashboardShaper::OK) $data['histogram'] = $histogram['data'];
        }
        return $this->meta($title, 'bar', $module, 'Share of Year 2–4 subjects that have a prerequisite, and sequence conflicts.', DashboardShaper::ok($data));
    }

    private function termLoad(?array $selected): array
    {
        $title = 'Term load by year and semester';
        return $this->meta($title, 'bar', self::MAPPING, $selected === null ? 'Subjects or units per term.' : 'Version: ' . $this->versionName($selected) . '.',
            $selected === null ? DashboardShaper::empty('Choose a version in the picker or the filter above.') : DashboardShaper::termLoad($this->repo->placements((int)$selected['id'])));
    }

    private function outcomeCoverage(?array $selected): array
    {
        if ($selected === null) return DashboardShaper::empty('No version available yet.');
        if (strtoupper((string)$selected['program_code']) !== self::OUTCOME_PROGRAM_CODE) {
            return DashboardShaper::unavailable('Graduate outcomes are loaded only for BSIT (CHED CMO 25, s. 2015).');
        }
        $rows = $this->repo->outcomeCoverage((int)$selected['id'], self::OUTCOME_SOURCE_KEY);
        if ($rows === []) return DashboardShaper::unavailable('The BSIT graduate-outcome catalog has not been loaded yet.');
        if (array_sum(array_map(static fn($r) => (int)$r['mapped_subjects'], $rows)) === 0) {
            return DashboardShaper::empty('No subjects are mapped to graduate outcomes for this version yet.');
        }
        return DashboardShaper::ok(['outcomes' => array_map(static fn($r) => [
            'code' => (string)$r['outcome_code'], 'text' => (string)$r['outcome_text'],
            'mapped_subjects' => (int)$r['mapped_subjects'], 'assessment_state' => $r['assessment_state'] ?: null,
            'coverage_status' => OutcomeCoverageStatus::of($r['assessment_state'] ?: null, (int)$r['mapped_subjects']),
        ], $rows)]);
    }

    private function compliance(array $versions, string $none, string $unchecked): array
    {
        if ($versions === []) return DashboardShaper::empty($none);
        $runs = [];
        foreach ($this->repo->latestComplianceRuns(array_map(static fn($v) => (int)$v['id'], $versions)) as $r) $runs[(int)$r['version_id']] = $r;
        if ($runs === []) return DashboardShaper::empty($unchecked);
        $bars = [];
        foreach ($versions as $v) {
            $r = $runs[(int)$v['id']] ?? null;
            $label = $this->versionName($v);
            $bars[] = $r === null ? ['label' => $label, 'validated' => false]
                : ['label' => $label, 'validated' => true, 'pass' => (int)$r['passed_count'], 'fail' => (int)$r['failed_count'], 'not_evaluated' => (int)$r['not_evaluated_count']];
        }
        $validated = array_values(array_filter($bars, static fn($b) => $b['validated']));
        usort($validated, static fn($a, $b) => [$b['fail'], $a['label']] <=> [$a['fail'], $b['label']]);
        $pending = array_values(array_filter($bars, static fn($b) => !$b['validated']));
        return DashboardShaper::ok(['bars' => array_slice($validated, 0, self::TOP), 'total_rows' => count($validated), 'pending' => array_column($pending, 'label')]);
    }

    private function complianceWorking(?array $selected): array
    {
        $title = 'Checks of working version';
        $module = self::VALIDATION;
        if (!$this->allow('compliance.view')) return $this->meta($title, 'donut', $module, '', DashboardShaper::empty());
        if ($selected === null) return $this->meta($title, 'donut', $module, 'Latest validation run.', DashboardShaper::empty('Choose a version in the picker or the filter above.'));
        $run = $this->repo->latestComplianceRuns([(int)$selected['id']])[0] ?? null;
        $description = 'Latest validation run of ' . $this->versionName($selected) . '.';
        if ($run === null) return $this->meta($title, 'donut', $module, $description, DashboardShaper::empty('This version has not been validated yet.'));
        return $this->meta($title, 'donut', $module, $description, $this->donut([
            ['label' => 'Met', 'value' => (int)$run['passed_count']],
            ['label' => 'Not met', 'value' => (int)$run['failed_count']],
            ['label' => 'Cannot determine', 'value' => (int)$run['not_evaluated_count']],
        ], 'The latest run evaluated no rules.'));
    }

    private function unitsByCategory(): array
    {
        return $this->meta('Units by subject category', 'donut', 'modules/curriculum/pages/subjects.php', 'Units per subject category.',
            DashboardShaper::unavailable('Subjects do not have a category yet. This chart starts working when that field is added.'));
    }

    /** Part of a whole, at most six fixed categories. Zero categories stay in the legend. */
    private function donut(array $segments, string $emptyReason): array
    {
        $total = array_sum(array_column($segments, 'value'));
        return $total > 0 ? DashboardShaper::ok(['segments' => array_values($segments), 'total' => $total]) : DashboardShaper::empty($emptyReason);
    }

    private function approvedList(string $title): array
    {
        $readable = array_flip(array_map(static fn($v) => (int)$v['id'], $this->versions));
        $rows = array_filter($this->repo->recentlyApproved($this->programId, 10), static fn($r) => isset($readable[(int)$r['id']]));
        return $this->meta($title, 'list', self::CURRICULA, '', $this->listOf(array_map(fn($r) => [
            'primary' => $this->labelledRow($r), 'secondary' => 'Approved by ' . $this->person($r), 'meta' => $r['created_at'],
        ], array_slice(array_values($rows), 0, 5)), 'None approved yet.'));
    }

    // ---- Helpers ----

    /** Explicit filter, else the working context when in reach, else the best counted version. */
    private function selectVersion(?int $versionId): ?array
    {
        $byId = [];
        foreach ($this->versions as $v) $byId[(int)$v['id']] = $v;
        if ($versionId !== null) {
            if (isset($byId[$versionId])) return $byId[$versionId];
            throw new DomainValidationException('The selected version does not belong to this program or strand.');
        }
        $working = $this->repo->workingVersionId($this->userId);
        if ($working !== null && isset($byId[$working])) return $byId[$working];
        return DashboardShaper::bestVersion($this->counted);
    }

    private function countReview(string $state): int
    {
        return count(array_filter($this->versions, static fn($v) => $v['review_status'] === $state && $v['status'] !== 'archived'));
    }

    private function versionName(array $v): string
    {
        return $v['program_code'] . ' · ' . $v['curriculum_code'] . ' · ' . $v['version_label'];
    }

    private function labelledRow(array $v): string
    {
        return 'Curriculum ' . $v['curriculum_code'] . ' · Version ' . $v['version_label'] . ' · '
            . (($v['effective_academic_year'] ?? '') !== '' && $v['effective_academic_year'] !== null ? 'Effective ' . $v['effective_academic_year'] : 'Effective date not set');
    }

    private function person(array $r): string
    {
        $name = trim(trim((string)($r['first_name'] ?? '')) . ' ' . trim((string)($r['last_name'] ?? '')));
        return $name !== '' ? $name : ((string)($r['username'] ?? '') ?: 'System');
    }

    private function daysAgo(int $days): string
    {
        return (new DateTimeImmutable("-$days days"))->format('Y-m-d 00:00:00');
    }

    private function stat(string $key, string $label, int|float|string|null $value, ?string $module, string $detail = ''): array
    {
        return ['key' => $key, 'label' => $label, 'value' => $value, 'detail' => $detail, 'module' => $module];
    }

    private function meta(string $title, string $type, ?string $module, string $description, array $envelope): array
    {
        return ['title' => $title, 'type' => $type, 'module' => $module, 'description' => $description] + $envelope;
    }

    private function listOf(array $items, string $emptyReason): array
    {
        return $items === [] ? DashboardShaper::empty($emptyReason) : DashboardShaper::ok(['items' => $items]);
    }
}
