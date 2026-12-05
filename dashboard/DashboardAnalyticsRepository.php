<?php

require_once __DIR__ . '/../modules/curriculum/repositories/ComplianceDemo.php';

require_once __DIR__ . '/../modules/curriculum/repositories/RepositoryQuery.php';

/**
 * Read-only queries for the dashboard analytics. Every statement is prepared;
 * the only dynamic SQL is a generated list of '?' placeholders for id lists.
 * Program scope: $programId === null means all programs.
 */
final class DashboardAnalyticsRepository
{
    public function __construct(private mysqli $db)
    {
    }

    private function rows(string $sql, string $types = '', array $params = []): array
    {
        $stmt = RepositoryQuery::execute($this->db, $sql, $types, $params);
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
        $stmt->close();
        return $rows;
    }

    /** @param int[] $ids */
    private static function idList(array $ids): array
    {
        $ids = array_values(array_unique(array_map('intval', $ids)));
        return [implode(',', array_fill(0, count($ids), '?')), str_repeat('i', count($ids)), $ids];
    }

    private static function programClause(?int $programId, string $column): array
    {
        return $programId === null ? ['1=1', '', []] : ["$column = ?", 'i', [$programId]];
    }

    public function programs(): array
    {
        return $this->rows(
            'SELECT p.id, p.program_code, p.program_name, p.program_type, p.status,
                    COUNT(DISTINCT c.id) AS curricula
             FROM academic_programs AS p
             LEFT JOIN curricula AS c ON c.academic_program_id = p.id
             GROUP BY p.id, p.program_code, p.program_name, p.program_type, p.status
             ORDER BY p.program_code, p.id'
        );
    }

    public function programExists(int $programId): bool
    {
        return $this->rows('SELECT id FROM academic_programs WHERE id = ?', 'i', [$programId]) !== [];
    }

    /** All versions in scope with their curriculum/program context. */
    public function versions(?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT v.id, v.curriculum_id, v.version_label, v.effective_academic_year, v.status,
                    v.review_status, v.version_role, v.created_by, v.created_at, v.updated_at,
                    c.curriculum_code, c.curriculum_name, c.academic_program_id AS program_id,
                    p.program_code, p.program_name,
                    (SELECT COUNT(*) FROM curriculum_version_subjects AS pc WHERE pc.curriculum_version_id = v.id) AS placements
             FROM (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             WHERE $where
             ORDER BY p.program_code, c.curriculum_code, v.updated_at DESC, v.id DESC",
            $types,
            $params
        );
    }

    public function overallCounts(?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        $row = $this->rows(
            "SELECT COUNT(DISTINCT c.id) AS curricula, COUNT(DISTINCT v.id) AS versions,
                    COUNT(DISTINCT CASE WHEN v.status = 'active' THEN v.id END) AS active_versions
             FROM curricula AS c
             LEFT JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.curriculum_id = c.id
             WHERE $where",
            $types,
            $params
        )[0] ?? [];
        $other = $this->rows(
            'SELECT (SELECT COUNT(*) FROM academic_programs) AS programs,
                    (SELECT COUNT(*) FROM subjects WHERE record_source IS NULL AND archived_at IS NULL) AS subjects,
                    (SELECT COUNT(*) FROM curriculum_elective_groups) AS elective_groups,
                    (SELECT COUNT(*) FROM subject_equivalencies WHERE archived_at IS NULL) AS equivalencies'
        )[0] ?? [];
        return array_map('intval', $row + $other);
    }

    /** Units and subjects per version, split by required flag. @param int[] $versionIds */
    public function placementTotals(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        return $this->rows(
            "SELECT m.curriculum_version_id AS version_id,
                    COUNT(*) AS subjects,
                    SUM(CASE WHEN m.is_required = 1 THEN 1 ELSE 0 END) AS required_subjects,
                    COALESCE(SUM(CASE WHEN m.is_required = 1 THEN s.units ELSE 0 END), 0) AS required_units,
                    COALESCE(SUM(CASE WHEN m.is_required = 1 THEN 0 ELSE s.units END), 0) AS optional_units
             FROM curriculum_version_subjects AS m
             JOIN subjects AS s ON s.id = m.subject_id
             WHERE m.curriculum_version_id IN ($in)
             GROUP BY m.curriculum_version_id",
            $types,
            $ids
        );
    }

    public function placements(int $versionId): array
    {
        return $this->rows(
            'SELECT m.year_level, m.semester, m.is_required, s.units
             FROM curriculum_version_subjects AS m
             JOIN subjects AS s ON s.id = m.subject_id
             WHERE m.curriculum_version_id = ?
             ORDER BY m.year_level, m.semester, m.sequence_order, m.id',
            'i',
            [$versionId]
        );
    }

    /** Placed subjects with their stored prerequisite count. @param int[] $versionIds */
    public function prerequisiteCounts(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        return $this->rows(
            "SELECT m.curriculum_version_id AS version_id, s.subject_code, s.subject_title,
                    COUNT(r.id) AS prerequisite_count
             FROM curriculum_version_subjects AS m
             JOIN subjects AS s ON s.id = m.subject_id
             LEFT JOIN curriculum_subject_requirements AS r
                    ON r.curriculum_version_id = m.curriculum_version_id
                   AND r.subject_id = m.subject_id
                   AND r.requirement_type = 'prerequisite'
             WHERE m.curriculum_version_id IN ($in)
             GROUP BY m.id, m.curriculum_version_id, s.subject_code, s.subject_title",
            $types,
            $ids
        );
    }

    /** Graduate outcomes of one catalog source with mapped-subject counts for a version. */
    public function outcomeCoverage(int $versionId, string $sourceKey): array
    {
        return $this->rows(
            'SELECT o.outcome_code, o.outcome_text, o.source_order,
                    COALESCE(mc.mapped_subjects, 0) AS mapped_subjects, c.assessment_state
             FROM curriculum_outcome_catalog AS o
             LEFT JOIN curriculum_version_outcome_coverage AS c
                    ON c.outcome_id = o.id AND c.curriculum_version_id = ?
             LEFT JOIN (SELECT m.outcome_id, COUNT(DISTINCT p.subject_id) AS mapped_subjects
                        FROM curriculum_version_subject_outcomes AS m
                        JOIN curriculum_version_subjects AS p ON p.id = m.curriculum_version_subject_id
                        WHERE p.curriculum_version_id = ?
                        GROUP BY m.outcome_id) AS mc ON mc.outcome_id = o.id
             WHERE o.source_key = ?
             ORDER BY o.source_order',
            'iis',
            [$versionId, $versionId, $sourceKey]
        );
    }

    /** Monthly counts since $since. The FROM clause comes only from this fixed map. */
    public function monthly(string $series, ?int $programId, string $since): array
    {
        $map = [
            'versions' => '(SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS x JOIN curricula AS c ON c.id = x.curriculum_id',
            'placements' => 'curriculum_version_subjects AS x JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = x.curriculum_version_id JOIN curricula AS c ON c.id = v.curriculum_id',
            'runs' => 'compliance_validation_runs AS x JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = x.curriculum_version_id JOIN curricula AS c ON c.id = v.curriculum_id',
        ];
        if (!isset($map[$series])) throw new InvalidArgumentException('Unknown activity series.');
        $from = $map[$series];
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        // Runs that evaluated non-production rules are not counted.
        if ($series === 'runs') $where .= ' AND NOT ' . ComplianceDemo::runIsDemo('x');
        return $this->rows(
            "SELECT DATE_FORMAT(x.created_at, '%Y-%m') AS month, COUNT(*) AS total
             FROM $from
             WHERE $where AND x.created_at >= ?
             GROUP BY DATE_FORMAT(x.created_at, '%Y-%m')",
            $types . 's',
            [...$params, $since]
        );
    }

    /** Latest validation run per version. @param int[] $versionIds */
    public function latestComplianceRuns(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        return $this->rows(
            "SELECT r.curriculum_version_id AS version_id, r.rules_evaluated, r.passed_count,
                    r.failed_count, r.not_evaluated_count, r.created_at
             FROM compliance_validation_runs AS r
             JOIN (SELECT curriculum_version_id, MAX(id) AS id
                   FROM compliance_validation_runs
                   WHERE curriculum_version_id IN ($in) AND NOT " . ComplianceDemo::runIsDemo('compliance_validation_runs') . "
                   GROUP BY curriculum_version_id) AS latest ON latest.id = r.id",
            $types,
            $ids
        );
    }

    public function runCounts(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        $rows = $this->rows(
            "SELECT curriculum_version_id AS version_id, COUNT(*) AS runs
             FROM compliance_validation_runs WHERE curriculum_version_id IN ($in) AND NOT " . ComplianceDemo::runIsDemo('compliance_validation_runs') . "
             GROUP BY curriculum_version_id",
            $types,
            $ids
        );
        return array_column($rows, 'runs', 'version_id');
    }

    /** Grade-weighting configured/complete counts per version (same logic as analytics.php). */
    public function gradeWeighting(int $versionId): array
    {
        return $this->rows(
            'SELECT COUNT(m.id) AS placements, COUNT(DISTINCT g.id) AS configured,
                    COALESCE(SUM(CASE WHEN (SELECT COALESCE(SUM(c.weight_percentage), 0)
                                            FROM grade_weighting_components AS c WHERE c.scheme_id = g.id) = 100
                                      THEN 1 ELSE 0 END), 0) AS complete
             FROM curriculum_version_subjects AS m
             LEFT JOIN grade_weighting_schemes AS g ON g.curriculum_version_subject_id = m.id
             WHERE m.curriculum_version_id = ?',
            'i',
            [$versionId]
        )[0] ?? ['placements' => 0, 'configured' => 0, 'complete' => 0];
    }

    /** Placements and complete grade-weighting schemes (components total 100) per version, one query. @param int[] $versionIds */
    public function gradeWeightingForVersions(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        $rows = $this->rows(
            "SELECT m.curriculum_version_id AS version_id, COUNT(DISTINCT m.id) AS placements,
                    COUNT(DISTINCT CASE WHEN t.total = 100 THEN m.id END) AS complete
             FROM curriculum_version_subjects AS m
             LEFT JOIN grade_weighting_schemes AS g ON g.curriculum_version_subject_id = m.id
             LEFT JOIN (SELECT scheme_id, SUM(weight_percentage) AS total FROM grade_weighting_components GROUP BY scheme_id) AS t ON t.scheme_id = g.id
             WHERE m.curriculum_version_id IN ($in)
             GROUP BY m.curriculum_version_id",
            $types,
            $ids
        );
        $out = [];
        foreach ($rows as $r) $out[(int)$r['version_id']] = ['placements' => (int)$r['placements'], 'complete' => (int)$r['complete']];
        return $out;
    }

    public function electiveGroupCount(int $versionId): int
    {
        return (int)($this->rows('SELECT COUNT(*) AS total FROM curriculum_elective_groups WHERE curriculum_version_id = ?', 'i', [$versionId])[0]['total'] ?? 0);
    }

    /** Review workflow evidence: events written and versions past 'not_started'. */
    public function reviewWorkflowUsage(): array
    {
        return array_map('intval', $this->rows(
            "SELECT (SELECT COUNT(*) FROM curriculum_version_review_events) AS events,
                    (SELECT COUNT(*) FROM curriculum_versions WHERE review_status <> 'not_started' AND record_source IS NULL) AS versions_in_workflow,
                    (SELECT COUNT(*) FROM curriculum_version_personnel WHERE is_active = 1) AS personnel"
        )[0] ?? []);
    }

    public function reviewEventsMonthly(?int $programId, string $since): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT DATE_FORMAT(e.created_at, '%Y-%m') AS month, e.action, COUNT(*) AS total
             FROM curriculum_version_review_events AS e
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = e.curriculum_version_id
             JOIN curricula AS c ON c.id = v.curriculum_id
             WHERE $where AND e.created_at >= ? AND e.action IN ('submit', 'approve', 'return')
             GROUP BY DATE_FORMAT(e.created_at, '%Y-%m'), e.action",
            $types . 's',
            [...$params, $since]
        );
    }

    /** Versions under review where the user is an active reviewer or approver. */
    public function reviewQueue(int $userId, ?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT DISTINCT v.id, v.version_label, v.updated_at, c.curriculum_code, p.program_code, pr.responsibility
             FROM curriculum_version_personnel AS pr
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = pr.curriculum_version_id
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             WHERE pr.user_id = ? AND pr.is_active = 1 AND pr.responsibility IN ('reviewer', 'approver')
               AND v.review_status = 'under_review' AND $where
             ORDER BY v.updated_at ASC
             LIMIT 5",
            'i' . $types,
            [$userId, ...$params]
        );
    }

    public function myDrafts(int $userId, ?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT v.id, v.version_label, v.updated_at, c.curriculum_code, c.curriculum_name, p.program_code,
                    (SELECT COUNT(*) FROM curriculum_version_subjects AS m WHERE m.curriculum_version_id = v.id) AS placements,
                    (SELECT COUNT(*) FROM compliance_validation_runs AS r WHERE r.curriculum_version_id = v.id AND NOT " . ComplianceDemo::runIsDemo('r') . ") AS runs
             FROM (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             WHERE v.created_by = ? AND v.status = 'draft' AND $where
             ORDER BY v.updated_at DESC
             LIMIT 5",
            'i' . $types,
            [$userId, ...$params]
        );
    }

    public function complianceFailures(?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT v.id, v.version_label, c.curriculum_code, p.program_code,
                    r.failed_count, r.passed_count, r.not_evaluated_count, r.created_at
             FROM compliance_validation_runs AS r
             JOIN (SELECT curriculum_version_id, MAX(id) AS id FROM compliance_validation_runs WHERE NOT " . ComplianceDemo::runIsDemo('compliance_validation_runs') . "
                   GROUP BY curriculum_version_id) AS latest ON latest.id = r.id
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = r.curriculum_version_id
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             WHERE r.failed_count > 0 AND v.status <> 'archived' AND $where
             ORDER BY r.failed_count DESC, r.created_at DESC
             LIMIT 5",
            $types,
            $params
        );
    }

    public function complianceFailureCount(?int $programId): int
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return (int)($this->rows(
            "SELECT COUNT(*) AS total
             FROM compliance_validation_runs AS r
             JOIN (SELECT curriculum_version_id, MAX(id) AS id FROM compliance_validation_runs WHERE NOT " . ComplianceDemo::runIsDemo('compliance_validation_runs') . "
                   GROUP BY curriculum_version_id) AS latest ON latest.id = r.id
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = r.curriculum_version_id
             JOIN curricula AS c ON c.id = v.curriculum_id
             WHERE r.failed_count > 0 AND v.status <> 'archived' AND $where",
            $types,
            $params
        )[0]['total'] ?? 0);
    }

    public function activeCurricula(?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT v.id, v.version_label, v.effective_academic_year, v.updated_at,
                    c.curriculum_code, c.curriculum_name, p.program_code
             FROM (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             WHERE v.status = 'active' AND $where
             ORDER BY v.updated_at DESC
             LIMIT 5",
            $types,
            $params
        );
    }

    public function recentActivity(int $limit = 5): array
    {
        $safeLimit = max(1, min(10, $limit));
        return $this->rows(
            "SELECT a.action, a.entity_type, a.description, a.created_at,
                    u.username, u.first_name, u.last_name
             FROM audit_logs AS a
             LEFT JOIN users AS u ON u.id = a.user_id
             WHERE a.action LIKE 'PROGRAM\\_%' OR a.action LIKE 'SUBJECT\\_%' OR a.action LIKE 'CURRICULUM\\_%'
                OR a.action LIKE 'ELECTIVE\\_%' OR a.action LIKE 'GRADE\\_WEIGHTING\\_%' OR a.action LIKE 'COMPLIANCE\\_%'
             ORDER BY a.created_at DESC, a.id DESC
             LIMIT ?",
            'i',
            [$safeLimit]
        );
    }

    public function accountCounts(): array
    {
        return array_map('intval', $this->rows("SELECT COALESCE(SUM(is_active = 1), 0) AS active, COALESCE(SUM(is_active = 1 AND must_change_password = 1), 0) AS must_change FROM users")[0]);
    }

    public function accountsByRole(): array
    {
        return $this->rows(
            "SELECT r.name, r.display_name, COUNT(*) AS accounts, COALESCE(SUM(u.must_change_password = 1), 0) AS must_change
             FROM user_roles AS ur
             JOIN roles AS r ON r.id = ur.role_id AND r.is_active = 1
             JOIN users AS u ON u.id = ur.user_id AND u.is_active = 1
             GROUP BY r.id, r.name, r.display_name ORDER BY accounts DESC, r.display_name"
        );
    }

    public function auditCountSince(string $since): int
    {
        return (int)($this->rows('SELECT COUNT(*) AS total FROM audit_logs WHERE created_at >= ?', 's', [$since])[0]['total'] ?? 0);
    }

    public function auditPerDay(string $since): array
    {
        return $this->rows('SELECT DATE(created_at) AS day, COUNT(*) AS total FROM audit_logs WHERE created_at >= ? GROUP BY DATE(created_at)', 's', [$since]);
    }

    /** Successful and failed sign-ins per day since $since. */
    public function signInsPerDay(string $since): array
    {
        return $this->rows(
            "SELECT DATE(created_at) AS day, action, COUNT(*) AS total FROM audit_logs
             WHERE action IN ('AUTH_LOGIN_SUCCESS', 'AUTH_LOGIN_FAILURE') AND created_at >= ?
             GROUP BY DATE(created_at), action", 's', [$since]);
    }

    /** Audit events per action since $since. */
    public function auditActionCounts(string $since): array
    {
        return $this->rows('SELECT action, COUNT(*) AS total FROM audit_logs WHERE created_at >= ? GROUP BY action', 's', [$since]);
    }

    /** Documentary sources still in Draft: neither confirmed nor withdrawn. */
    public function unconfirmedSourceCount(): int
    {
        return (int)($this->rows("SELECT COUNT(*) AS total FROM compliance_references WHERE verification_status NOT IN ('verified', 'inactive')")[0]['total'] ?? 0);
    }

    /** Role and permission changes with the actor, the target account and the role named in the stored details. */
    public function rbacChanges(int $limit): array
    {
        return $this->rows(
            "SELECT a.action, a.entity_type, a.description, a.metadata_json, a.created_at, u.username, u.first_name, u.last_name,
                    t.username AS target_username, t.first_name AS target_first_name, t.last_name AS target_last_name,
                    r.id AS role_id, r.display_name AS role_name
             FROM audit_logs AS a
             LEFT JOIN users AS u ON u.id = a.user_id
             LEFT JOIN users AS t ON a.entity_type = 'user' AND t.id = a.entity_id
             LEFT JOIN roles AS r ON r.id = CASE WHEN a.entity_type = 'role' THEN a.entity_id
                                                 WHEN JSON_VALID(a.metadata_json) THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(a.metadata_json, '$.role_id')) AS UNSIGNED) END
             WHERE a.action IN ('RBAC_ROLE_ASSIGNMENT', 'RBAC_PERMISSION_CHANGE')
             ORDER BY a.id DESC LIMIT ?", 'i', [$limit]);
    }

    /** All review events in scope, oldest first. */
    public function reviewEvents(?int $programId, string $since): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT e.curriculum_version_id AS version_id, e.action, e.created_at
             FROM curriculum_version_review_events AS e
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = e.curriculum_version_id
             JOIN curricula AS c ON c.id = v.curriculum_id
             WHERE $where AND e.created_at >= ? AND e.action IN ('submit', 'approve', 'return')
             ORDER BY e.id", $types . 's', [...$params, $since]);
    }

    /** Versions under review that this user did not submit. */
    public function awaitingReview(int $userId, ?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT v.id, v.version_label, v.curriculum_id, c.academic_program_id AS program_id, c.curriculum_code, p.program_code, e.created_at AS submitted_at, u.username, u.first_name, u.last_name
             FROM (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             JOIN curriculum_version_review_events AS e ON e.id = (SELECT MAX(s.id) FROM curriculum_version_review_events AS s WHERE s.curriculum_version_id = v.id AND s.action = 'submit')
             LEFT JOIN users AS u ON u.id = e.actor_user_id
             WHERE v.review_status = 'under_review' AND e.actor_user_id <> ? AND $where
             ORDER BY e.id", 'i' . $types, [$userId, ...$params]);
    }

    /**
     * Subject equivalency decisions by status. With a program, only pairs where either subject is placed in one of
     * that program's BCP versions. pending is stored for undecided pairs and counts as needs_review.
     */
    public function equivalencyDecisions(?int $programId): array
    {
        $where = $programId === null ? '1=1' : 'EXISTS (SELECT 1 FROM curriculum_version_subjects AS pc
              JOIN curriculum_versions AS v ON v.id = pc.curriculum_version_id AND v.record_source IS NULL
              JOIN curricula AS c ON c.id = v.curriculum_id
              WHERE c.academic_program_id = ? AND pc.subject_id IN (e.subject_id, e.equivalent_subject_id))';
        return $this->rows("SELECT e.decision_status, COUNT(*) AS total FROM subject_equivalencies AS e WHERE $where GROUP BY e.decision_status",
            $programId === null ? '' : 'i', $programId === null ? [] : [$programId]);
    }

    public function myDecisions(int $userId, ?int $programId, int $limit): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT e.action, e.comments, e.created_at, v.version_label, c.curriculum_code, p.program_code
             FROM curriculum_version_review_events AS e
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = e.curriculum_version_id
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             WHERE e.actor_user_id = ? AND e.action IN ('approve', 'return') AND $where
             ORDER BY e.id DESC LIMIT ?", 'i' . $types . 'i', [$userId, ...$params, $limit]);
    }

    public function recentlyApproved(?int $programId, int $limit): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT v.id, v.version_label, v.effective_academic_year, c.curriculum_code, p.program_code, e.created_at, u.username, u.first_name, u.last_name
             FROM curriculum_version_review_events AS e
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = e.curriculum_version_id AND v.review_status = 'approved'
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             LEFT JOIN users AS u ON u.id = e.actor_user_id
             WHERE e.action = 'approve' AND $where
             ORDER BY e.id DESC LIMIT ?", $types . 'i', [...$params, $limit]);
    }

    /** Exports whose audit entry stored review_status = approved. Older entries without it are not listed. */
    public function officialExports(?int $programId, int $limit): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT a.created_at, JSON_UNQUOTE(JSON_EXTRACT(a.metadata_json, '$.version_label')) AS stored_label,
                    v.version_label, c.curriculum_code, p.program_code, u.username, u.first_name, u.last_name
             FROM audit_logs AS a
             JOIN (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v ON v.id = a.entity_id
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             LEFT JOIN users AS u ON u.id = a.user_id
             WHERE a.action = 'CURRICULUM_EXPORT_GENERATE' AND a.entity_type = 'curriculum_version'
               AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata_json, '$.review_status')) = 'approved' AND $where
             ORDER BY a.id DESC LIMIT ?", $types . 'i', [...$params, $limit]);
    }

    /** Versions this user owns: last submitter, otherwise creator. */
    public function myVersions(int $userId, ?int $programId): array
    {
        [$where, $types, $params] = self::programClause($programId, 'c.academic_program_id');
        return $this->rows(
            "SELECT v.id, v.version_label, v.status, v.review_status, v.updated_at, v.curriculum_id, c.academic_program_id AS program_id, c.curriculum_code, p.program_code,
                    (SELECT COUNT(*) FROM curriculum_version_subjects AS m WHERE m.curriculum_version_id = v.id) AS placements,
                    (SELECT COUNT(*) FROM compliance_validation_runs AS r WHERE r.curriculum_version_id = v.id AND NOT " . ComplianceDemo::runIsDemo('r') . ") AS runs,
                    COALESCE((SELECT r.failed_count FROM compliance_validation_runs AS r WHERE r.curriculum_version_id = v.id AND NOT " . ComplianceDemo::runIsDemo('r') . " ORDER BY r.id DESC LIMIT 1), 0) AS failed_count,
                    (SELECT e.comments FROM curriculum_version_review_events AS e WHERE e.curriculum_version_id = v.id AND e.action = 'return' ORDER BY e.id DESC LIMIT 1) AS last_reason
             FROM (SELECT * FROM curriculum_versions WHERE record_source IS NULL) AS v
             JOIN curricula AS c ON c.id = v.curriculum_id
             JOIN academic_programs AS p ON p.id = c.academic_program_id
             WHERE COALESCE((SELECT e.actor_user_id FROM curriculum_version_review_events AS e WHERE e.curriculum_version_id = v.id AND e.action = 'submit' ORDER BY e.id DESC LIMIT 1), v.created_by) = ?
               AND $where
             ORDER BY v.updated_at DESC, v.id DESC", 'i' . $types, [$userId, ...$params]);
    }

    /** Subjects actively assigned to a program. @return int[] */
    public function assignedSubjectIds(int $programId): array
    {
        return array_map(static fn($r) => (int)$r['subject_id'], $this->rows("SELECT subject_id FROM program_subject_assignments WHERE academic_program_id = ? AND status = 'active'", 'i', [$programId]));
    }

    /** Latest approval event per version. @param int[] $versionIds @return array<int,string> */
    public function approvalDates(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        $out = [];
        foreach ($this->rows("SELECT curriculum_version_id AS version_id, MAX(created_at) AS approved_at FROM curriculum_version_review_events WHERE action = 'approve' AND curriculum_version_id IN ($in) GROUP BY curriculum_version_id", $types, $ids) as $r) $out[(int)$r['version_id']] = (string)$r['approved_at'];
        return $out;
    }

    /** @param int[] $versionIds */
    public function placementsForVersions(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        return $this->rows("SELECT curriculum_version_id AS version_id, subject_id, year_level, semester FROM curriculum_version_subjects WHERE curriculum_version_id IN ($in)", $types, $ids);
    }

    /** @param int[] $versionIds */
    public function prerequisiteEdges(array $versionIds): array
    {
        if ($versionIds === []) return [];
        [$in, $types, $ids] = self::idList($versionIds);
        return $this->rows("SELECT curriculum_version_id AS version_id, subject_id, required_subject_id FROM curriculum_subject_requirements WHERE requirement_type = 'prerequisite' AND curriculum_version_id IN ($in)", $types, $ids);
    }

    /** Active CHED minimum-total-units rules of the Compliance library, one per program code, in force today. */
    public function chedMinimumUnitRules(): array
    {
        return $this->rows(
            "SELECT applies_to_value AS program_code, title, parameters_json FROM compliance_library_rules
             WHERE computation_key = 'MIN_TOTAL_UNITS' AND applies_to_kind = 'program_code' AND active = 1
               AND (valid_from IS NULL OR valid_from <= CURDATE()) AND (valid_to IS NULL OR valid_to >= CURDATE())
             ORDER BY id");
    }

    public function workingVersionId(int $userId): ?int
    {
        $row = $this->rows("SELECT pref_value FROM user_preferences WHERE user_id = ? AND pref_key = 'working_context'", 'i', [$userId])[0] ?? null;
        $value = $row ? json_decode((string)$row['pref_value'], true) : null;
        $id = is_array($value) ? (int)($value['version_id'] ?? 0) : 0;
        return $id > 0 ? $id : null;
    }
}
