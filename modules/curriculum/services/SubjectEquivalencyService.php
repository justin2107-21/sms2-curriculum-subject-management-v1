<?php

require_once __DIR__ . '/../validators/DomainValidator.php';
require_once __DIR__ . '/../repositories/SubjectRepository.php';
require_once __DIR__ . '/../repositories/SubjectEquivalencyRepository.php';
require_once __DIR__ . '/../../../shared/audit.php';
require_once __DIR__ . '/CurriculumReadScope.php';
require_once __DIR__ . '/../../../dashboard/DashboardShaper.php';

class SubjectEquivalencyService
{
    private SubjectRepository $subjects;
    private SubjectEquivalencyRepository $equivalencies;

    public function __construct(private mysqli $db)
    {
        $this->subjects = new SubjectRepository($db);
        $this->equivalencies = new SubjectEquivalencyRepository($db);
    }

    public function list(array $input): array
    {
        $query = DomainValidator::subjectEquivalencyQuery($input);
        // The Program filter respects the read scope: a restricted reader matches placements in approved versions only.
        $result = $this->equivalencies->paginate($query, CurriculumReadScope::sql('versions'));
        return ['equivalencies' => $result['records'], 'pagination' => $result['pagination']];
    }

    /**
     * Program picker data (grouped exactly like the Dashboard: DashboardShaper::isShs decides programs vs Senior High strands)
     * and, when the URL names a reviewer, that reviewer's label.
     */
    public function filterOptions(array $input = []): array
    {
        $programs = array_map(static function (array $program): array {
            $isShs = DashboardShaper::isShs($program['program_type'] ?? null);
            return [
                'id' => (int)$program['id'], 'code' => (string)$program['program_code'], 'name' => (string)$program['program_name'],
                'group' => $isShs ? 'Senior High School strands' : 'College programs', 'level' => $isShs ? 'shs' : 'college',
                'inactive' => strtolower((string)($program['status'] ?? 'active')) !== 'active',
            ];
        }, $this->equivalencies->programOptions());
        usort($programs, static fn(array $a, array $b): int => [$a['inactive'], $a['code']] <=> [$b['inactive'], $b['code']]);
        $reviewer = null;
        $reviewerId = trim((string)($input['reviewed_by'] ?? ''));
        if ($reviewerId !== '') {
            $found = $this->equivalencies->reviewers(null, DomainValidator::positiveId($reviewerId, 'Reviewed by'));
            $reviewer = $found[0] ?? null;
        }
        return ['programs' => $programs, 'reviewer' => $reviewer];
    }

    /** Words left out of the similar-title rule: stop words and roman numerals (numbers are dropped separately). */
    private const SIMILAR_IGNORED_WORDS = ['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with',
        'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
    public const SIMILAR_MIN_SHARE = 0.6;

    /**
     * Find possible equivalents (read-only, rule-based; nothing is saved). Active BCP subjects only (never CHED reference subjects);
     * pairs that already have a decision are left out.
     * exact: same title and units, or a code inside a combined code. A pair matched by both rules is one row with both rules.
     * similar: equal units and at least 60% of the significant title words shared (share = shared words / words of the longer title),
     * leaving out pairs already in exact. The page pre-fills Record decision from suggested_decision and suggested_reason.
     */
    public function suggestions(): array
    {
        $subject = static fn(array $row, string $side): array => ['id' => (int)$row[$side . '_id'], 'code' => (string)$row[$side . '_code'], 'title' => (string)$row[$side . '_title'], 'units' => (float)$row[$side . '_units']];
        $key = static fn(int $x, int $y): string => min($x, $y) . ':' . max($x, $y);
        $exact = [];
        foreach ($this->equivalencies->suggestedPairs() as $row) {
            $k = $key((int)$row['first_id'], (int)$row['second_id']);
            $exact[$k] ??= ['first' => $subject($row, 'first'), 'second' => $subject($row, 'second'), 'rules' => [], 'reasons' => [], 'suggested_decision' => 'equivalent'];
            $sameTitle = $row['rule_id'] === 'same_title_units';
            $exact[$k]['rules'][] = ['id' => $row['rule_id'], 'label' => $sameTitle ? 'Same title and units' : 'Code inside combined code'];
            $exact[$k]['reasons'][] = $sameTitle ? 'Same title and units, different code.' : 'Code ' . $row['first_code'] . ' is part of combined code ' . $row['second_code'] . '.';
        }
        foreach ($exact as &$pair) { $pair['suggested_reason'] = implode(' ', $pair['reasons']); unset($pair['reasons']); }
        unset($pair);

        // Similar titles: words indexed once, so only subjects that share a word are compared.
        $subjects = $this->equivalencies->activeBcpSubjects();
        $decided = array_flip(array_map(static fn(array $p): string => $key((int)$p[0], (int)$p[1]), $this->equivalencies->decidedPairs()));
        $words = []; $index = [];
        foreach ($subjects as $i => $s) {
            $words[$i] = self::significantWords((string)$s['subject_title']);
            foreach ($words[$i] as $word) $index[$word][] = $i;
        }
        $similar = [];
        foreach ($subjects as $i => $s) {
            $candidates = [];
            foreach ($words[$i] as $word) foreach ($index[$word] as $j) if ($j > $i) $candidates[$j] = true;
            foreach (array_keys($candidates) as $j) {
                $t = $subjects[$j];
                $k = $key((int)$s['id'], (int)$t['id']);
                if ((float)$s['units'] !== (float)$t['units'] || isset($decided[$k]) || isset($exact[$k])) continue;
                $shared = array_values(array_intersect($words[$i], $words[$j]));
                $share = count($shared) / max(count($words[$i]), count($words[$j]));
                if ($share + 1e-9 < self::SIMILAR_MIN_SHARE) continue;
                [$first, $second] = strcmp((string)$s['subject_code'], (string)$t['subject_code']) <= 0 ? [$s, $t] : [$t, $s];
                $similar[] = [
                    'first' => ['id' => (int)$first['id'], 'code' => (string)$first['subject_code'], 'title' => (string)$first['subject_title'], 'units' => (float)$first['units']],
                    'second' => ['id' => (int)$second['id'], 'code' => (string)$second['subject_code'], 'title' => (string)$second['subject_title'], 'units' => (float)$second['units']],
                    'rules' => [['id' => 'similar_title', 'label' => 'Similar']], 'share' => round($share, 2),
                    'suggested_decision' => 'needs_review',
                    'suggested_reason' => 'Similar titles (shared words: ' . implode(', ', $shared) . ') and the same units.',
                ];
            }
        }
        usort($similar, static fn(array $x, array $y): int => [$y['share'], $x['first']['code'], $x['second']['code']] <=> [$x['share'], $y['first']['code'], $y['second']['code']]);
        $exact = array_values($exact);
        return ['exact' => $exact, 'exact_total' => count($exact), 'similar' => $similar, 'similar_total' => count($similar)];
    }

    /** Significant title words: lower-case words without numbers, roman numerals and stop words, each once. */
    private static function significantWords(string $title): array
    {
        $words = preg_split('/[^a-z0-9]+/', strtolower($title), -1, PREG_SPLIT_NO_EMPTY);
        return array_values(array_unique(array_filter($words, static fn(string $w): bool => !ctype_digit($w) && !in_array($w, self::SIMILAR_IGNORED_WORDS, true))));
    }

    /** Reviewed-by search: two characters minimum, at most 20 users. */
    public function reviewerSearch(array $input): array
    {
        $search = DomainValidator::optionalString($input, 'search', 'Search', 100);
        if ($search === null || mb_strlen($search, 'UTF-8') < DomainValidator::EQUIVALENCY_SEARCH_MIN) {
            return ['reviewers' => [], 'needs_more_characters' => true];
        }
        return ['reviewers' => $this->equivalencies->reviewers($search), 'needs_more_characters' => false];
    }
    public function get(int $id): array
    {
        $record = $this->equivalencies->findById($id);
        if (!$record) {
            throw new DomainNotFoundException('Subject equivalency record not found.');
        }
        return $record;
    }

    public function searchSubjects(array $input): array
    {
        // Picker search: never preloads the Subject Master. Fewer than two characters returns nothing; at most 20 rows.
        $query = DomainValidator::listQuery(['search' => $input['search'] ?? null, 'page' => 1, 'per_page' => 20], ['active', 'inactive']);
        if ($query['search'] === null || mb_strlen($query['search'], 'UTF-8') < DomainValidator::EQUIVALENCY_SEARCH_MIN) {
            return ['subjects' => [], 'pagination' => ['page' => 1, 'per_page' => 20, 'total_records' => 0, 'total_pages' => 1], 'needs_more_characters' => true];
        }
        $result = $this->subjects->paginate($query);
        return ['subjects' => $result['records'], 'pagination' => $result['pagination'], 'needs_more_characters' => false];
    }

    public function compare(array $input): array
    {
        $pair = DomainValidator::subjectEquivalencyPair($input);
        $subjectA = $this->subjects->findById($pair['subject_a_id']);
        $subjectB = $this->subjects->findById($pair['subject_b_id']);
        if (!$subjectA || !$subjectB) {
            throw new DomainNotFoundException('One or both Subject Master records were not found.');
        }
        if (($subjectA['archived_at'] ?? null) !== null || ($subjectB['archived_at'] ?? null) !== null) {
            throw new DomainValidationException('Archived subjects cannot be compared in the current workspace.');
        }
        [$lowerId, $higherId] = $this->canonicalPair(
            $pair['subject_a_id'],
            $pair['subject_b_id']
        );
        // Same read scope as Assignment / Electives: a reader without curriculum.view_unapproved sees usage and
        // prerequisites from approved (or, by setting, active) versions only. CIMF receives this same scoped payload.
        $scope = CurriculumReadScope::sql('versions');
        return [
            'subject_a' => $subjectA,
            'subject_b' => $subjectB,
            'differences' => $this->objectiveDifferences($subjectA, $subjectB),
            'usage' => [
                'subject_a' => $this->equivalencies->usageContext($pair['subject_a_id'], $scope),
                'subject_b' => $this->equivalencies->usageContext($pair['subject_b_id'], $scope),
            ],
            'prerequisites' => [
                'subject_a' => $this->equivalencies->prerequisites($pair['subject_a_id'], $scope),
                'subject_b' => $this->equivalencies->prerequisites($pair['subject_b_id'], $scope),
            ],
            // Soft warning data only (advisory, never blocks): one subject is a prerequisite / corequisite of the other.
            'requirement_links' => array_map(static fn(array $row): array => [
                'subject_id' => (int)$row['subject_id'], 'required_subject_id' => (int)$row['required_subject_id'],
                'requirement_type' => $row['requirement_type'], 'versions' => $row['versions'],
            ], $this->equivalencies->requirementBetween($pair['subject_a_id'], $pair['subject_b_id'], $scope)),
            'scope_restricted' => CurriculumReadScope::sqlIncludingSample('versions') !== '',
            'existing_equivalency' => $this->equivalencies->findByPair($lowerId, $higherId),
        ];
    }

    public function create(array $input, int $actorId): array
    {
        $pair = DomainValidator::subjectEquivalencyPair($input);
        $review = DomainValidator::subjectEquivalencyReview($input);
        [$subjectId, $equivalentSubjectId] = $this->canonicalPair(
            $pair['subject_a_id'],
            $pair['subject_b_id']
        );
        $data = $review + [
            'subject_id' => $subjectId,
            'equivalent_subject_id' => $equivalentSubjectId,
        ];
        $isFinal = true;
        $this->db->begin_transaction();
        try {
            $subjectA = $this->subjects->findById($subjectId);
            $subjectB = $this->subjects->findById($equivalentSubjectId);
            if (!$subjectA || !$subjectB) {
                throw new DomainNotFoundException('One or both Subject Master records were not found.');
            }
            if (($subjectA['archived_at'] ?? null) !== null || ($subjectB['archived_at'] ?? null) !== null) {
                throw new DomainValidationException('Archived subjects cannot receive a current equivalency decision.');
            }
            $existingPair = $this->equivalencies->findByPair($subjectId, $equivalentSubjectId);
            if ($existingPair) {
                throw new DomainConflictException($existingPair['archived_at'] !== null
                    ? 'An archived equivalency record already exists for these subjects. Restore it to change the decision.'
                    : 'An equivalency record already exists for these subjects. Edit that record instead.');
            }
            $id = $this->equivalencies->create(
                $data,
                $actorId,
                $isFinal ? $actorId : null,
                $isFinal
            );
            audit_log_required(
                'SUBJECT_EQUIVALENCY_CREATE',
                'subject_equivalency',
                $id,
                'Human-reviewed subject equivalency record created.',
                [
                    'subject_id' => $subjectId,
                    'equivalent_subject_id' => $equivalentSubjectId,
                    'decision_status' => $review['decision_status'],
                ]
            );
            $record = $this->equivalencies->findById($id);
            if (!$record) {
                throw new RuntimeException('Created equivalency record could not be loaded.');
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            if ($error instanceof mysqli_sql_exception && (int)$error->getCode() === 1062) {
                throw new DomainConflictException(
                    'An equivalency record already exists for these subjects.'
                );
            }
            throw $error;
        }
        return $record;
    }

    public function update(int $id, array $input, int $actorId): array
    {
        $review = DomainValidator::subjectEquivalencyReview($input);
        $isFinal = true;
        $this->db->begin_transaction();
        try {
            $existing = $this->equivalencies->findByIdForUpdate($id);
            if (!$existing) {
                throw new DomainNotFoundException('Subject equivalency record not found.');
            }
            if (($existing['archived_at'] ?? null) !== null) {
                throw new DomainConflictException('Archived equivalency records cannot be edited.');
            }
            $this->equivalencies->update(
                $id,
                $review,
                $isFinal ? $actorId : null,
                $isFinal
            );
            audit_log_required(
                'SUBJECT_EQUIVALENCY_UPDATE',
                'subject_equivalency',
                $id,
                'Human-reviewed subject equivalency decision updated.',
                [
                    'subject_id' => (int)$existing['subject_id'],
                    'equivalent_subject_id' => (int)$existing['equivalent_subject_id'],
                    'old_decision_status' => (string)$existing['decision_status'],
                    'decision_status' => $review['decision_status'],
                    // Only whether the reason changed; the reason text itself is not copied into the audit log.
                    'remarks_changed' => trim((string)($existing['remarks'] ?? '')) !== $review['remarks'],
                ]
            );
            $record = $this->equivalencies->findById($id);
            if (!$record) {
                throw new RuntimeException('Updated equivalency record could not be loaded.');
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $record;
    }

    public function archive(int $id, int $actorId): void
    {
        $this->db->begin_transaction();
        try {
            $existing = $this->equivalencies->findByIdForUpdate($id);
            if (!$existing) throw new DomainNotFoundException('Subject equivalency record not found.');
            $this->equivalencies->archive($id, $actorId);
            audit_log_required(
                'SUBJECT_EQUIVALENCY_ARCHIVE', 'subject_equivalency', $id,
                'Human-reviewed subject equivalency record archived.',
                ['subject_id' => (int)$existing['subject_id'],
                 'equivalent_subject_id' => (int)$existing['equivalent_subject_id']]
            );
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
    }

    public function restore(int $id, int $actorId): array
    {
        $this->db->begin_transaction();
        try {
            $existing = $this->equivalencies->findByIdForUpdate($id);
            if (!$existing) throw new DomainNotFoundException('Subject equivalency record not found.');
            $this->equivalencies->restore($id);
            audit_log_required(
                'SUBJECT_EQUIVALENCY_RESTORE', 'subject_equivalency', $id,
                'Archived subject equivalency record restored.',
                ['subject_id' => (int)$existing['subject_id'],
                 'equivalent_subject_id' => (int)$existing['equivalent_subject_id'],
                 'decision_status' => (string)$existing['decision_status']]
            );
            $record = $this->equivalencies->findById($id);
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $record;
    }

    private function canonicalPair(int $subjectAId, int $subjectBId): array
    {
        return $subjectAId < $subjectBId
            ? [$subjectAId, $subjectBId]
            : [$subjectBId, $subjectAId];
    }

    private function objectiveDifferences(array $subjectA, array $subjectB): array
    {
        $fields = [
            'subject_code' => ['Subject Code', 'text'],
            'subject_title' => ['Subject Title', 'text'],
            'description' => ['Description', 'text'],
            'units' => ['Total Units', 'number'],
            'lecture_units' => ['Lecture Units', 'number'],
            'laboratory_units' => ['Laboratory Units', 'number'],
            'status' => ['Technical Status', 'text'],
        ];
        $differences = [];
        foreach ($fields as $field => [$label, $type]) {
            $valueA = $subjectA[$field] ?? null;
            $valueB = $subjectB[$field] ?? null;
            $missing = $valueA === null || $valueA === '' || $valueB === null || $valueB === '';
            if ($missing) {
                $result = 'not_available';
            } elseif ($type === 'number') {
                $result = (float)$valueA === (float)$valueB ? 'same' : 'different';
            } else {
                $result = trim((string)$valueA) === trim((string)$valueB) ? 'same' : 'different';
            }
            $differences[] = [
                'field' => $field,
                'label' => $label,
                'subject_a' => $valueA,
                'subject_b' => $valueB,
                'result' => $result,
            ];
        }
        return $differences;
    }
}
