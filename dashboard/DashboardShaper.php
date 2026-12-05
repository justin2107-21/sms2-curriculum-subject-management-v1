<?php
require_once __DIR__ . '/../modules/curriculum/services/AcademicSequenceValidator.php';
require_once __DIR__ . '/../modules/curriculum/services/PrerequisiteGraph.php';
require_once __DIR__ . '/../modules/curriculum/services/OutcomeCoverageStatus.php';

require_once __DIR__ . '/../modules/curriculum/services/AcademicSequenceValidator.php';

/**
 * Pure shaping helpers for the dashboard (no database access, unit-tested in
 * tests/dashboard-shaping.php). Every chart is returned in one envelope:
 *   ['status' => 'ok'|'empty'|'unavailable', 'reason' => string, 'data' => array]
 * 'unavailable' means the backend cannot supply the data yet; 'empty' means the
 * data source exists but has no rows for the selection. Neither carries numbers.
 */
final class DashboardShaper
{
    public const OK = 'ok';
    public const EMPTY = 'empty';
    public const UNAVAILABLE = 'unavailable';

    public static function ok(array $data): array
    {
        return ['status' => self::OK, 'reason' => '', 'data' => $data];
    }

    public static function empty(string $reason = 'No data yet for this selection.'): array
    {
        return ['status' => self::EMPTY, 'reason' => $reason, 'data' => []];
    }

    public static function unavailable(string $reason): array
    {
        return ['status' => self::UNAVAILABLE, 'reason' => $reason, 'data' => []];
    }

    /** Counted version per curriculum: approved, then active, then draft with placements, then other draft; newest wins. */
    public static function countedVersions(array $versions): array
    {
        $picked = [];
        foreach ($versions as $version) {
            if (($version['status'] ?? '') === 'archived') continue;
            $curriculumId = (int)$version['curriculum_id'];
            $current = $picked[$curriculumId] ?? null;
            if ($current === null || self::versionRank($version) > self::versionRank($current)) $picked[$curriculumId] = $version;
        }
        ksort($picked);
        return $picked;
    }

    /** The strongest of several counted versions. */
    public static function bestVersion(array $versions): ?array
    {
        $best = null;
        foreach ($versions as $version) {
            if ($best === null || self::versionRank($version) > self::versionRank($best)) $best = $version;
        }
        return $best;
    }

    private static function versionRank(array $v): array
    {
        $state = match (true) {
            ($v['review_status'] ?? '') === 'approved' => 3,
            ($v['status'] ?? '') === 'active' => 2,
            (int)($v['placements'] ?? 0) > 0 => 1,
            default => 0,
        };
        return [$state, (string)($v['updated_at'] ?? ''), (int)$v['id']];
    }

    public static function isShs(?string $programType): bool
    {
        $type = strtolower(trim((string)$programType));
        return str_contains($type, 'senior high') || $type === 'shs' || str_contains($type, 'strand');
    }

    public const PIPELINE = ['draft' => 'Draft', 'active' => 'Active (not reviewed)', 'in_review' => 'In review', 'returned' => 'Returned', 'approved' => 'Approved', 'archived' => 'Archived'];

    public static function pipelineBucket(array $v): string
    {
        if (($v['status'] ?? '') === 'archived') return 'archived';
        return match ($v['review_status'] ?? '') {
            'approved' => 'approved',
            'under_review' => 'in_review',
            'returned' => 'returned',
            default => ($v['status'] ?? '') === 'active' ? 'active' : 'draft',
        };
    }

    /**
     * One row per program, busiest first, at most $top rows. Programs without a version are listed once
     * under no_curriculum when $listNone is true. total_rows counts every program that has versions.
     */
    public static function pipeline(array $programs, array $versions, int $top = 10, bool $listNone = true): array
    {
        $rows = []; $none = [];
        $byProgram = [];
        foreach ($versions as $v) $byProgram[(int)$v['program_id']][] = $v;
        foreach ($programs as $p) {
            $list = $byProgram[(int)$p['id']] ?? [];
            if ($list === []) { $none[] = (string)$p['program_code']; continue; }
            $counts = array_fill_keys(array_keys(self::PIPELINE), 0);
            foreach ($list as $v) $counts[self::pipelineBucket($v)]++;
            $rows[] = ['label' => (string)$p['program_code'], 'counts' => $counts, 'total' => array_sum($counts)];
        }
        if ($rows === [] && ($none === [] || !$listNone)) return self::empty($rows === [] && $none !== [] ? 'No versions yet.' : 'No data yet for this selection.');
        usort($rows, static fn($a, $b) => [$b['total'], $a['label']] <=> [$a['total'], $b['label']]);
        $totalRows = count($rows);
        return self::ok(['buckets' => self::PIPELINE, 'rows' => array_slice($rows, 0, $top), 'total_rows' => $totalRows,
            'no_curriculum' => $listNone ? $none : []]);
    }

    /** CHED minimum total units by program code (upper case) from library rows; the first rule of a program wins, unreadable ones are skipped. */
    public static function chedMinimums(array $rules): array
    {
        $out = [];
        foreach ($rules as $rule) {
            $code = strtoupper(trim((string)($rule['program_code'] ?? '')));
            $params = json_decode((string)($rule['parameters_json'] ?? ''), true);
            $value = is_array($params) && is_numeric($params['min_units'] ?? null) ? (float)$params['min_units'] : null;
            if ($code === '' || $value === null || isset($out[$code])) continue;
            $out[$code] = ['value' => $value, 'name' => (string)($rule['title'] ?? '')];
        }
        return $out;
    }

    /** Units and subjects per year level of one version (1st Year … or Grade 11/12), in year order. */
    public static function unitsByYear(array $placements): array
    {
        if ($placements === []) return self::empty('This version has no subject placements yet.');
        $years = [];
        foreach ($placements as $row) {
            $year = self::yearLabel($row['year_level'] ?? null);
            $years[$year['key']] ??= ['label' => $year['label'], 'order' => $year['order'], 'units' => 0.0, 'subjects' => 0];
            $years[$year['key']]['units'] = round($years[$year['key']]['units'] + (float)($row['units'] ?? 0), 2);
            $years[$year['key']]['subjects']++;
        }
        uasort($years, static fn($a, $b) => [$a['order'], $a['label']] <=> [$b['order'], $b['label']]);
        return self::ok(['years' => array_values(array_map(static fn($y) => ['label' => $y['label'], 'units' => $y['units'], 'subjects' => $y['subjects']], $years))]);
    }

    /** Programs with and without a curriculum per level (College, Senior High); up to $list codes without one per level. */
    public static function programCoverage(array $programs, int $list = 10): array
    {
        if ($programs === []) return self::empty('No programs yet.');
        $levels = ['College' => ['with' => 0, 'without' => 0, 'missing' => []], 'Senior High' => ['with' => 0, 'without' => 0, 'missing' => []]];
        foreach ($programs as $p) {
            $level = self::isShs($p['program_type'] ?? null) ? 'Senior High' : 'College';
            if ((int)$p['curricula'] > 0) { $levels[$level]['with']++; continue; }
            $levels[$level]['without']++;
            if (count($levels[$level]['missing']) < $list) $levels[$level]['missing'][] = (string)$p['program_code'];
        }
        $rows = [];
        foreach ($levels as $label => $l) if ($l['with'] + $l['without'] > 0) $rows[] = ['label' => $label] + $l;
        return self::ok(['rows' => $rows]);
    }

    public static function prerequisiteHealthRow(string $label, array $placements, array $edges): array
    {
        $review = PrerequisiteGraph::review($placements, $edges);
        $withPrerequisite = [];
        foreach ($edges as $e) $withPrerequisite[(int)$e['subject_id']] = true;
        $upper = 0; $covered = 0;
        foreach ($placements as $p) {
            $position = AcademicSequenceValidator::position($p);
            if ($position === null || $position <= 2) continue;
            $upper++;
            if (isset($withPrerequisite[(int)$p['subject_id']])) $covered++;
        }
        return ['label' => $label, 'placements' => count($placements), 'later_term' => count($review['sequencing']), 'circular' => count($review['cycles']),
            'upper_subjects' => $upper, 'upper_with_prerequisite' => $covered, 'percent' => $upper > 0 ? (int)round($covered / $upper * 100) : null];
    }

    /** Average days from each submit to its decision, or null when there are no decisions. */
    public static function averageDaysInReview(array $events): ?float
    {
        $open = []; $durations = [];
        foreach ($events as $e) {
            $id = (int)$e['version_id'];
            if ($e['action'] === 'submit') { $open[$id] = strtotime((string)$e['created_at']); continue; }
            if (isset($open[$id])) { $durations[] = (strtotime((string)$e['created_at']) - $open[$id]) / 86400; unset($open[$id]); }
        }
        return $durations === [] ? null : round(array_sum($durations) / count($durations), 1);
    }

    /**
     * Discrete counts per week or month. Series rows are {day, total}. Without a forced size, history under
     * 3 months uses weeks. Empty periods stay as real zeros between the first event and now.
     * @param array<string,array> $seriesRows label => rows
     */
    public static function buckets(array $seriesRows, ?string $force = null, ?DateTimeImmutable $now = null): array
    {
        $now ??= new DateTimeImmutable('today');
        $days = [];
        foreach ($seriesRows as $rows) foreach ($rows as $r) $days[] = (string)$r['day'];
        if ($days === []) return self::empty();
        $first = new DateTimeImmutable(min($days));
        $size = $force ?? ($first > $now->modify('-3 months') ? 'week' : 'month');
        $key = static fn(DateTimeImmutable $d): string => $size === 'week' ? $d->modify('monday this week')->format('Y-m-d') : $d->format('Y-m');
        $keys = [];
        $cursor = $size === 'week' ? $first->modify('monday this week') : $first->modify('first day of this month');
        while ($cursor <= $now) { $keys[] = $key($cursor); $cursor = $cursor->modify($size === 'week' ? '+7 days' : '+1 month'); }
        $keys = array_slice($keys, -12);
        $index = array_flip($keys);
        $series = [];
        foreach ($seriesRows as $label => $rows) {
            $values = array_fill(0, count($keys), 0);
            foreach ($rows as $r) {
                $k = $key(new DateTimeImmutable((string)$r['day']));
                if (isset($index[$k])) $values[$index[$k]] += (int)$r['total'];
            }
            $series[] = ['label' => $label, 'values' => $values];
        }
        return self::ok(['size' => $size, 'periods' => $keys, 'series' => $series]);
    }

    /** Canonical year label; raw value kept when it cannot be parsed. */
    public static function yearLabel(?string $raw): array
    {
        $value = trim((string)$raw);
        if ($value === '') return ['key' => 'zz-unspecified', 'label' => 'Unspecified', 'order' => PHP_INT_MAX];
        if (preg_match('/^grade\s*(11|12)$/i', $value, $m)) {
            return ['key' => 'g' . $m[1], 'label' => 'Grade ' . $m[1], 'order' => (int)$m[1] - 10];
        }
        $position = AcademicSequenceValidator::position(['year_level' => $value, 'semester' => '1']);
        if ($position !== null) {
            $year = intdiv($position - 1, 2) + 1;
            return ['key' => 'y' . $year, 'label' => self::ordinal($year) . ' Year', 'order' => $year];
        }
        return ['key' => 'raw:' . mb_strtolower($value), 'label' => $value, 'order' => PHP_INT_MAX - 1];
    }

    /** Canonical semester label; raw value kept when it cannot be parsed. */
    public static function semesterLabel(?string $raw): array
    {
        $value = trim((string)$raw);
        if ($value === '') return ['key' => 'zz-unspecified', 'label' => 'Unspecified', 'order' => PHP_INT_MAX];
        $position = AcademicSequenceValidator::position(['year_level' => '1', 'semester' => $value]);
        if ($position !== null) {
            return ['key' => 's' . $position, 'label' => self::ordinal($position) . ' Semester', 'order' => $position];
        }
        return ['key' => 'raw:' . mb_strtolower($value), 'label' => $value, 'order' => PHP_INT_MAX - 1];
    }

    private static function ordinal(int $n): string
    {
        $suffix = in_array($n % 100, [11, 12, 13], true) ? 'th' : (['th', 'st', 'nd', 'rd'][$n % 10] ?? 'th');
        return $n . $suffix;
    }

    /**
     * Term load for one version: years x semesters with subjects and units, using
     * normalized labels. 'merged' lists raw stored spellings that were combined.
     * @param array<int,array<string,mixed>> $placements rows with year_level, semester, units, is_required
     */
    public static function termLoad(array $placements): array
    {
        if ($placements === []) return self::empty('This version has no subject placements yet.');
        $years = [];
        $semesters = [];
        $cells = [];
        $merged = ['years' => [], 'semesters' => []];
        $required = 0;
        foreach ($placements as $row) {
            $year = self::yearLabel($row['year_level'] ?? null);
            $semester = self::semesterLabel($row['semester'] ?? null);
            $years[$year['key']] = $year;
            $semesters[$semester['key']] = $semester;
            $merged['years'][$year['label']][trim((string)($row['year_level'] ?? ''))] = true;
            $merged['semesters'][$semester['label']][trim((string)($row['semester'] ?? ''))] = true;
            $cell = &$cells[$year['key']][$semester['key']];
            $cell ??= ['subjects' => 0, 'units' => 0.0];
            $cell['subjects']++;
            $cell['units'] += (float)($row['units'] ?? 0);
            unset($cell);
            $required += (int)($row['is_required'] ?? 0);
        }
        $sort = static fn(array $a, array $b): int => [$a['order'], $a['label']] <=> [$b['order'], $b['label']];
        uasort($years, $sort);
        uasort($semesters, $sort);
        $series = [];
        foreach ($semesters as $sKey => $semester) {
            $points = [];
            foreach ($years as $yKey => $year) {
                $points[] = [
                    'subjects' => $cells[$yKey][$sKey]['subjects'] ?? 0,
                    'units' => round($cells[$yKey][$sKey]['units'] ?? 0, 2),
                ];
            }
            $series[] = ['label' => $semester['label'], 'points' => $points];
        }
        $mergedOut = [];
        foreach (['years', 'semesters'] as $axis) {
            foreach ($merged[$axis] as $label => $raw) {
                $spellings = array_keys($raw);
                if (count($spellings) > 1) $mergedOut[] = ['label' => $label, 'stored_values' => $spellings];
            }
        }
        return self::ok([
            'years' => array_values(array_map(static fn($y) => $y['label'], $years)),
            'series' => $series,
            'totals' => [
                'subjects' => count($placements),
                'units' => round(array_sum(array_map(static fn($r) => (float)($r['units'] ?? 0), $placements)), 2),
                'required' => $required,
                'optional' => count($placements) - $required,
            ],
            'merged_labels' => $mergedOut,
        ]);
    }

    /**
     * Histogram of prerequisite counts per placed subject (bins 0,1,2,3+) and the
     * five subjects with the most prerequisites.
     * @param array<int,array<string,mixed>> $rows subject_code, subject_title, prerequisite_count
     */
    public static function prerequisiteHistogram(array $rows): array
    {
        if ($rows === []) return self::empty('No subject placements for this selection.');
        $bins = ['0' => 0, '1' => 0, '2' => 0, '3+' => 0];
        foreach ($rows as $row) {
            $count = (int)$row['prerequisite_count'];
            $bins[$count >= 3 ? '3+' : (string)$count]++;
        }
        $withRules = array_values(array_filter($rows, static fn($r) => (int)$r['prerequisite_count'] > 0));
        usort($withRules, static fn($a, $b) => [(int)$b['prerequisite_count'], (string)$a['subject_code']]
            <=> [(int)$a['prerequisite_count'], (string)$b['subject_code']]);
        return self::ok([
            'bins' => array_map(static fn($label, $value) => ['label' => $label, 'subjects' => $value], array_keys($bins), $bins),
            'top' => array_map(static fn($r) => [
                'subject_code' => (string)$r['subject_code'],
                'subject_title' => (string)$r['subject_title'],
                'prerequisites' => (int)$r['prerequisite_count'],
            ], array_slice($withRules, 0, 5)),
            'subjects' => count($rows),
            'with_prerequisites' => count($withRules),
        ]);
    }

    /** Last N calendar months (oldest first) as 'YYYY-MM', ending with $now's month. */
    public static function months(int $count, ?DateTimeImmutable $now = null): array
    {
        $cursor = ($now ?? new DateTimeImmutable('now'))->modify('first day of this month');
        $months = [];
        for ($i = $count - 1; $i >= 0; $i--) {
            $months[] = $cursor->modify("-{$i} months")->format('Y-m');
        }
        return $months;
    }

    /**
     * Fill monthly series. $seriesRows: ['Versions created' => [['month'=>'2026-01','total'=>3], ...], ...]
     */
    public static function monthlySeries(array $seriesRows, array $months): array
    {
        $series = [];
        $grand = 0;
        foreach ($seriesRows as $label => $rows) {
            $byMonth = [];
            foreach ($rows as $row) $byMonth[(string)$row['month']] = (int)$row['total'];
            $values = array_map(static fn($m) => $byMonth[$m] ?? 0, $months);
            $grand += array_sum($values);
            $series[] = ['label' => $label, 'values' => $values];
        }
        if ($grand === 0) return self::empty('No activity recorded in the last ' . count($months) . ' months.');
        return self::ok(['months' => $months, 'series' => $series]);
    }

    private const ACTION_VERBS = [
        'CREATE' => 'Created', 'UPDATE' => 'Updated', 'ARCHIVE' => 'Archived', 'RESTORE' => 'Restored',
        'DELETE' => 'Deleted', 'ASSIGN' => 'Assigned', 'REMOVE' => 'Removed', 'CLONE' => 'Cloned',
        'RUN' => 'Ran', 'VALIDATE' => 'Validated', 'ACTIVATE' => 'Activated', 'EXPORT' => 'Exported',
    ];
    private const ENTITY_LINKS = [
        'academic_program' => 'modules/curriculum/pages/academic_programs.php',
        'curriculum' => 'modules/curriculum/pages/curriculum_builder.php',
        'curriculum_version' => 'modules/curriculum/pages/curriculum_builder.php',
        'curriculum_version_subject' => 'modules/curriculum/pages/subject_mapping.php',
        'subject' => 'modules/curriculum/pages/subjects.php',
        'curriculum_subject_requirement' => 'modules/curriculum/pages/prerequisite_configuration.php',
        'curriculum_elective_group' => 'modules/curriculum/pages/electives_manager.php',
        'grade_weighting_scheme' => 'modules/curriculum/pages/grade_weighting_setup.php',
        'compliance_validation_run' => 'modules/curriculum/pages/validation_history.php',
        'compliance_rule' => 'modules/curriculum/pages/compliance_rules.php',
        'compliance_reference' => 'modules/curriculum/pages/compliance_references.php',
        'subject_equivalency' => 'modules/curriculum/pages/subject_equivalency.php',
    ];

    /**
     * Human wording for an audit row: "Created curriculum version" + stored description.
     * Never exposes "#47"-style internal ids.
     */
    public static function activityLabel(string $action, string $entityType): array
    {
        $parts = explode('_', strtoupper(trim($action)));
        $verb = null;
        foreach (array_reverse($parts) as $part) {
            if (isset(self::ACTION_VERBS[$part])) { $verb = self::ACTION_VERBS[$part]; break; }
        }
        $entity = trim(str_replace('_', ' ', strtolower($entityType)));
        $sentence = $verb !== null
            ? $verb . ($entity !== '' ? ' ' . $entity : '')
            : ucfirst(strtolower(str_replace('_', ' ', $action)));
        return ['label' => $sentence, 'link' => self::ENTITY_LINKS[strtolower($entityType)] ?? null];
    }

    /**
     * One derived status per version (the shared chip precedence: archived > approved > in review > returned > active > draft).
     * Active appears only when a version has it, so nothing is hidden or re-labelled.
     */
    public static function statusBar(array $versions): array
    {
        if ($versions === []) return self::empty('No BCP curriculum versions yet.');
        $counts = array_fill_keys(array_keys(self::PIPELINE), 0);
        foreach ($versions as $v) $counts[self::pipelineBucket($v)]++;
        $segments = [];
        foreach (self::PIPELINE as $key => $label) {
            if ($key === 'active' && $counts[$key] === 0) continue;
            $segments[] = ['key' => $key, 'label' => $key === 'active' ? 'Active' : $label, 'value' => $counts[$key]];
        }
        return self::ok(['segments' => $segments, 'total' => count($versions)]);
    }

    /** One value per day for the last $days days (today included), zero-filled. @param array<string,array> $seriesRows label => [{day,total}] */
    public static function daily(array $seriesRows, int $days, ?DateTimeImmutable $now = null): array
    {
        $now ??= new DateTimeImmutable('today');
        $keys = [];
        for ($i = $days - 1; $i >= 0; $i--) $keys[] = $now->modify("-$i days")->format('Y-m-d');
        $index = array_flip($keys);
        $series = [];
        foreach ($seriesRows as $label => $rows) {
            $values = array_fill(0, $days, 0);
            foreach ($rows as $r) if (isset($index[(string)$r['day']])) $values[$index[(string)$r['day']]] += (int)$r['total'];
            $series[] = ['label' => $label, 'values' => $values];
        }
        return ['days' => $keys, 'series' => $series];
    }

    /** Audit action prefix => module. Longest prefix first; anything else is "Other". */
    private const ACTION_MODULES = [
        'CURRICULUM_EXPORT_' => 'Curriculum Export', 'CURRICULUM_OUTCOME_' => 'Subject Mapping', 'CURRICULUM_CLO_' => 'Subject Mapping',
        'CURRICULUM_SUBJECT_' => 'Subject Mapping', 'SUBJECT_EQUIVALENCY_' => 'Equivalency', 'SUBJECT_REQUIREMENT_' => 'Prerequisites',
        'ACADEMIC_SEQUENCE_' => 'Prerequisites', 'PROGRAM_SUBJECT_' => 'Academic Programs', 'GRADE_WEIGHTING_' => 'Grade Weighting',
        'COMPLIANCE_' => 'Compliance Validator', 'CURRICULUM_' => 'Curriculum Builder', 'ELECTIVE_' => 'Electives',
        'PROGRAM_' => 'Academic Programs', 'SUBJECT_' => 'Subjects', 'AUTH_' => 'Sign-in', 'ACCOUNT_' => 'Accounts and roles',
        'USER_' => 'Accounts and roles', 'RBAC_' => 'Accounts and roles', 'STUDENT_' => 'Students',
    ];

    public static function moduleOf(string $action): string
    {
        $action = strtoupper($action);
        foreach (self::ACTION_MODULES as $prefix => $module) if (str_starts_with($action, $prefix)) return $module;
        return 'Other';
    }

    /** Events per module, most first; the first $top modules and the rest as "Other". @param array $rows [{action,total}] */
    public static function activityByModule(array $rows, int $top = 8): array
    {
        $byModule = [];
        foreach ($rows as $r) $byModule[self::moduleOf((string)$r['action'])] = ($byModule[self::moduleOf((string)$r['action'])] ?? 0) + (int)$r['total'];
        if (array_sum($byModule) === 0) return self::empty('No audit events in the last 30 days.');
        $other = $byModule['Other'] ?? 0;
        unset($byModule['Other']);
        $list = [];
        foreach ($byModule as $label => $value) $list[] = ['label' => $label, 'value' => $value];
        usort($list, static fn($a, $b) => [$b['value'], $a['label']] <=> [$a['value'], $b['label']]);
        foreach (array_slice($list, $top) as $rest) $other += $rest['value'];
        $list = array_slice($list, 0, $top);
        if ($other > 0) $list[] = ['label' => 'Other', 'value' => $other];
        return self::ok(['rows' => $list, 'total' => array_sum(array_column($list, 'value'))]);
    }

    /**
     * "<actor> assigned <role> to <user>" from the stored audit details. An assignment replaces the account's roles, so it reads
     * "changed <user>'s role to <role>" when the account had other roles before. Null when the target or role is not stored.
     */
    public static function rbacSentence(array $r, string $actor): ?string
    {
        $role = trim((string)($r['role_name'] ?? ''));
        if ($role === '') return null;
        if (($r['action'] ?? '') === 'RBAC_PERMISSION_CHANGE') return ($r['entity_type'] ?? '') === 'role' ? "$actor changed the permissions of $role" : null;
        $target = trim(trim((string)($r['target_first_name'] ?? '')) . ' ' . trim((string)($r['target_last_name'] ?? ''))) ?: trim((string)($r['target_username'] ?? ''));
        if ($target === '') return null;
        $meta = json_decode((string)($r['metadata_json'] ?? ''), true);
        $before = array_map('intval', is_array($meta['previous_role_ids'] ?? null) ? $meta['previous_role_ids'] : []);
        $before = array_values(array_diff($before, [(int)($r['role_id'] ?? 0)]));
        return $before === [] ? "$actor assigned $role to $target" : "$actor changed {$target}'s role to $role";
    }

    /** A draft that is still being written: not under review, approved or returned. */
    public static function isOpenDraft(array $v): bool
    {
        return ($v['status'] ?? '') === 'draft' && !in_array($v['review_status'] ?? '', ['under_review', 'approved', 'returned'], true);
    }

    /** The Staff default version: the draft they last edited, else their returned version, else the newest draft (theirs first). */
    public static function staffDefaultVersion(?int $lastEdited, array $returned, array $myDrafts, array $drafts): ?int
    {
        if ($lastEdited !== null) return $lastEdited;
        if ($returned !== []) return (int)reset($returned)['id'];
        $pool = $myDrafts !== [] ? $myDrafts : $drafts;
        if ($pool === []) return null;
        usort($pool, static fn($a, $b) => [(string)($b['created_at'] ?? ''), (int)$b['id']] <=> [(string)($a['created_at'] ?? ''), (int)$a['id']]);
        return (int)$pool[0]['id'];
    }

    /**
     * Options of the dashboard Version picker. 'short' is the closed-picker text: the version name, with the status added
     * only when another version in the list has the same name.
     */
    public static function versionOptions(array $versions): array
    {
        $names = array_count_values(array_map(static fn($v) => (string)$v['version_label'], $versions));
        return array_values(array_map(static function (array $v) use ($names): array {
            $key = self::pipelineBucket($v);
            $status = $key === 'active' ? 'Active' : self::PIPELINE[$key];
            $label = (string)$v['version_label'];
            return ['id' => (int)$v['id'], 'label' => $label, 'status' => $v['status'], 'curriculum_code' => $v['curriculum_code'],
                'status_key' => $key === 'in_review' ? 'under_review' : $key, 'status_label' => $status,
                'short' => $names[$label] > 1 ? $label . ' · ' . $status : $label];
        }, $versions));
    }

    /** One version per curriculum, the latest approved, newest approval first. @param array $versions approved versions with 'approved_at' */
    public static function latestApproved(array $versions): array
    {
        usort($versions, static fn($a, $b) => [(string)$b['approved_at'], (int)$b['id']] <=> [(string)$a['approved_at'], (int)$a['id']]);
        $picked = [];
        foreach ($versions as $v) $picked[(int)$v['curriculum_id']] ??= $v;
        return array_values($picked);
    }

    /** Graduate outcomes per coverage status (OutcomeCoverageStatus). @param array $rows [{assessment_state, mapped_subjects}] */
    public static function outcomeStatusCounts(array $rows): array
    {
        $counts = ['Mapped' => 0, 'Unmapped' => 0, 'Incomplete' => 0, 'Not assessed' => 0];
        $labels = ['mapped' => 'Mapped', 'unmapped' => 'Unmapped', 'incomplete' => 'Incomplete', 'not_assessed' => 'Not assessed'];
        foreach ($rows as $r) $counts[$labels[OutcomeCoverageStatus::of(($r['assessment_state'] ?? null) ?: null, (int)$r['mapped_subjects'])]]++;
        return $counts;
    }

    /** KPI subtitle for the review queue: the longest wait in whole days. */
    public static function waitingDetail(?int $oldestDays): string
    {
        if ($oldestDays === null) return 'Nothing waiting';
        if ($oldestDays < 1) return 'Oldest waiting less than 1 day';
        return 'Oldest waiting ' . $oldestDays . ($oldestDays === 1 ? ' day' : ' days');
    }

    /** Overall result of a validation run: any rule not met wins, then any undetermined; null when never checked. */
    public static function checkResult(?array $run): ?string
    {
        if ($run === null) return null;
        if ((int)$run['failed_count'] > 0) return 'Not met';
        if ((int)$run['not_evaluated_count'] > 0 || (int)$run['passed_count'] === 0) return 'Cannot determine';
        return 'Met';
    }

    /** Programs with an approved curriculum against without; the codes of each group go to the data table only. @param array<int,true> $approvedPrograms */
    public static function approvalCoverage(array $programs, array $approvedPrograms): array
    {
        if ($programs === []) return self::empty('No programs yet.');
        $with = []; $without = [];
        foreach ($programs as $p) {
            if (isset($approvedPrograms[(int)$p['id']])) $with[] = (string)$p['program_code'];
            else $without[] = (string)$p['program_code'];
        }
        return self::ok(['segments' => [
            ['key' => 'approved', 'label' => 'With an approved curriculum', 'value' => count($with), 'programs' => $with],
            ['key' => 'none', 'label' => 'Without one', 'value' => count($without), 'programs' => $without],
        ], 'total' => count($programs)]);
    }

    /** "Next step" for a draft version, derived from real counts only. */
    public static function draftNextStep(int $placements, int $validationRuns): string
    {
        if ($placements === 0) return 'Add subject placements';
        if ($validationRuns === 0) return 'Run compliance validation';
        return 'Review and update';
    }
}
