<?php

require_once __DIR__ . '/CurriculumVersionEditPolicy.php';
require_once __DIR__ . '/WorkingContextService.php';
require_once __DIR__ . '/CurriculumReviewService.php';

require_once __DIR__ . '/../validators/DomainValidator.php';
require_once __DIR__ . '/../repositories/CurriculumRepository.php';
require_once __DIR__ . '/../repositories/CurriculumVersionRepository.php';
require_once __DIR__ . '/../../../shared/audit.php';

class CurriculumVersionService
{
    private CurriculumRepository $curricula;
    private CurriculumVersionRepository $versions;

    public function __construct(private mysqli $db)
    {
        $this->curricula = new CurriculumRepository($db);
        $this->versions = new CurriculumVersionRepository($db);
    }

    public function get(int $id): array
    {
        $version = $this->versions->findById($id);
        if (!$version) {
            throw new DomainNotFoundException('Curriculum version not found.');
        }
        return $version;
    }

    /** Read-only header figures for the Builder: placed units and the unit target, if a rule sets one. */
    public function builderSummary(int $versionId): array
    {
        $stmt = $this->db->prepare('SELECT v.id, v.curriculum_id, c.academic_program_id FROM curriculum_versions v JOIN curricula c ON c.id = v.curriculum_id WHERE v.id = ?');
        $stmt->bind_param('i', $versionId);
        $stmt->execute();
        $version = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if (!$version) throw new DomainNotFoundException('Curriculum version not found.');
        $stmt = $this->db->prepare('SELECT COUNT(*) AS placements, COALESCE(SUM(COALESCE(sn.units_snapshot, s.units)), 0) AS units FROM curriculum_version_subjects m JOIN subjects s ON s.id = m.subject_id JOIN curriculum_versions cv ON cv.id = m.curriculum_version_id LEFT JOIN curriculum_version_subject_snapshots sn ON sn.curriculum_version_subject_id = m.id AND cv.record_source IS NOT NULL WHERE m.curriculum_version_id = ?');
        $stmt->bind_param('i', $versionId);
        $stmt->execute();
        $placed = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        // The curriculum's own MIN_TOTAL_UNITS rule beats its program's; no active rule means no target.
        $curriculumId = (int)$version['curriculum_id'];
        $programId = (int)$version['academic_program_id'];
        $stmt = $this->db->prepare("SELECT rules.rule_name, rules.numeric_value, (rules.curriculum_id IS NOT NULL) AS curriculum_scoped FROM compliance_rules AS rules
            INNER JOIN compliance_references AS refs ON refs.id = rules.compliance_reference_id
            WHERE rules.rule_type = 'MIN_TOTAL_UNITS' AND rules.technical_status = 'active' AND refs.verification_status = 'verified'
            AND COALESCE(rules.rule_name, '') NOT LIKE 'DEV-DEMO%' AND COALESCE(refs.reference_code, '') NOT LIKE 'DEV-DEMO%'
            AND (rules.curriculum_id = ? OR (rules.academic_program_id = ? AND rules.curriculum_id IS NULL)) ORDER BY (rules.curriculum_id = ?) DESC, rules.id LIMIT 1");
        $stmt->bind_param('iii', $curriculumId, $programId, $curriculumId);
        $stmt->execute();
        $rule = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        // A curriculum's own rule wins. Otherwise the library total-units rule for the program, but only when its source is verified; else the program's custom rule.
        if (!$rule || !(int)$rule['curriculum_scoped']) {
            $library = $this->libraryTarget($programId);
            if ($library) $rule = ['rule_name' => $library['rule_name'], 'numeric_value' => $library['value']];
        }
        // What the ⋮ menu shows: the server's own refusal text for Edit version details / Edit curriculum details, or null.
        $stmt = $this->db->prepare('SELECT * FROM curriculum_versions WHERE curriculum_id = ? ORDER BY id');
        $stmt->bind_param('i', $curriculumId);
        $stmt->execute();
        $siblings = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
        $stmt->close();
        $own = current(array_filter($siblings, static fn(array $row): bool => (int)$row['id'] === $versionId));
        $details = ['version_blocker' => CurriculumVersionEditPolicy::versionDetailsBlocker($own),
            'curriculum_blocker' => CurriculumVersionEditPolicy::curriculumDetailsBlocker($siblings)];
        return ['version_id' => $versionId, 'details' => $details, 'last_edit' => $this->lastContentEdit($versionId), 'placements' => (int)$placed['placements'], 'placed_units' => round((float)$placed['units'], 2),
            'target' => $rule ? ['value' => (float)$rule['numeric_value'], 'rule_name' => (string)$rule['rule_name']] : null];
    }

    private function libraryTarget(int $programId): ?array
    {
        if ($this->db->query("SHOW TABLES LIKE 'compliance_library_rules'")->num_rows === 0) return null;
        $stmt = $this->db->prepare("SELECT lib.title, lib.parameters_json FROM compliance_library_rules AS lib
            INNER JOIN compliance_references AS refs ON refs.id = lib.compliance_reference_id
            INNER JOIN academic_programs AS p ON p.id = ? AND lib.applies_to_kind = 'program_code' AND lib.applies_to_value = p.program_code
            WHERE lib.computation_key = 'MIN_TOTAL_UNITS' AND lib.evaluation_mode = 'evaluate' AND lib.active = 1 AND refs.verification_status = 'verified'
            ORDER BY lib.id LIMIT 1");
        $stmt->bind_param('i', $programId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $units = $row ? (json_decode((string)$row['parameters_json'], true)['min_units'] ?? null) : null;
        return $units === null ? null : ['rule_name' => (string)$row['title'], 'value' => (float)$units];
    }

    /** Latest audit entry that changed this version's content (the same actions the working context counts), or null. */
    private function lastContentEdit(int $versionId): ?array
    {
        $actions = WorkingContextService::CONTENT_ACTIONS;
        $marks = implode(',', array_fill(0, count($actions), '?'));
        $stmt = $this->db->prepare(
            "SELECT a.created_at, TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))) AS full_name, u.username
             FROM audit_logs a
             LEFT JOIN users u ON u.id = a.user_id
             LEFT JOIN curriculum_version_subjects placement ON placement.id = COALESCE(
                 CAST(JSON_VALUE(a.metadata_json, '$.curriculum_version_subject_id') AS UNSIGNED),
                 CASE WHEN a.entity_type = 'curriculum_version_subject' THEN a.entity_id END)
             LEFT JOIN curriculum_elective_groups elective ON elective.id = COALESCE(
                 CAST(JSON_VALUE(a.metadata_json, '$.elective_group_id') AS UNSIGNED),
                 CASE WHEN a.entity_type = 'curriculum_elective_group' THEN a.entity_id END)
             LEFT JOIN grade_weighting_components component ON a.entity_type = 'grade_weighting_component' AND component.id = a.entity_id
             LEFT JOIN grade_weighting_schemes scheme ON scheme.id = COALESCE(
                 CAST(JSON_VALUE(a.metadata_json, '$.scheme_id') AS UNSIGNED),
                 component.scheme_id,
                 CASE WHEN a.entity_type = 'grade_weighting_scheme' THEN a.entity_id END)
             LEFT JOIN curriculum_version_subjects scheme_placement ON scheme_placement.id = scheme.curriculum_version_subject_id
             WHERE a.action IN ($marks) AND COALESCE(
                 CASE WHEN a.entity_type = 'curriculum_version' THEN a.entity_id END,
                 CAST(JSON_VALUE(a.metadata_json, '$.curriculum_version_id') AS UNSIGNED),
                 CAST(JSON_VALUE(a.metadata_json, '$.version_id') AS UNSIGNED),
                 placement.curriculum_version_id,
                 elective.curriculum_version_id,
                 scheme_placement.curriculum_version_id) = ?
             ORDER BY a.id DESC LIMIT 1");
        $stmt->bind_param(str_repeat('s', count($actions)) . 'i', ...[...$actions, $versionId]);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if (!$row) return null;
        $name = trim((string)$row['full_name']) !== '' ? trim((string)$row['full_name']) : (string)($row['username'] ?? '');
        return ['by' => $name !== '' ? $name : null, 'at' => (string)$row['created_at']];
    }

    public function list(int $curriculumId, array $input): array
    {
        $curriculum=$this->curricula->findById($curriculumId);
        if (!$curriculum) {
            throw new DomainNotFoundException('Curriculum not found.');
        }
        $program=DomainValidator::optionalPositiveId($input['academic_program_id']??null,'Academic program');
        if ($program!==null && $program!==(int)$curriculum['academic_program_id']) {
            throw new DomainValidationException('The selected curriculum does not belong to this program.');
        }
        $query = DomainValidator::listQuery($input, ['draft', 'active', 'archived']);
        $query['scope_sql'] = CurriculumReadScope::sqlIncludingSample('curriculum_versions');
        $result = $this->versions->paginateByCurriculum($curriculumId, $query);
        return ['versions' => $result['records'], 'pagination' => $result['pagination']];
    }

    public function create(array $input, int $createdBy): array
    {
        $data = DomainValidator::curriculumVersion($input);
        $this->db->begin_transaction();
        try {
            $id = $this->insert($data, $createdBy);
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->get($id);
    }

    /** Checks, stores and audits one validated version inside the caller's transaction (New version; New curriculum's first version). */
    public function insert(array $data, int $createdBy): int
    {
        if (!$this->curricula->findById($data['curriculum_id'])) {
            throw new DomainNotFoundException('Curriculum not found.');
        }
        if ($this->versions->labelExists($data['curriculum_id'], $data['version_label'])) {
            throw new DomainConflictException('Version label already exists for this curriculum.');
        }
        $id = $this->versions->create($data, $createdBy);
        audit_log_required(
            'CURRICULUM_VERSION_CREATE',
            'curriculum_version',
            $id,
            'Curriculum version record created.',
            [
                'curriculum_id' => $data['curriculum_id'],
                'version_label' => $data['version_label'],
                'status' => $data['status'],
            ]
        );
        return $id;
    }

    /** The version with the token its details form sends back (CurriculumVersionEditPolicy::assertVersionDetailsEditable()). */
    public function getForEdit(int $id): array
    {
        $version = $this->get($id);
        return $version + ['edit_token' => CurriculumVersionEditPolicy::editToken($version)];
    }

    /** Version details: label, effective academic year and description. Draft or Returned only; see CurriculumVersionEditPolicy. */
    public function updateDetails(int $id, array $input, int $actorId): array
    {
        $data = self::detailsData($input);
        $this->db->begin_transaction();
        try {
            $existing = (new CurriculumVersionEditPolicy($this->db))->assertVersionDetailsEditable($id, $input['edit_token'] ?? null);
            $this->applyDetails($existing, $data, $actorId);
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->getForEdit($id);
    }

    /** The version details a form may change: name, effective academic year and description. */
    public static function detailsData(array $input): array
    {
        return [
            'version_label' => DomainValidator::requiredString($input, 'version_label', 'Version name', 100),
            'effective_academic_year' => DomainValidator::optionalString($input, 'effective_academic_year', 'Effective academic year', 50),
            'description' => DomainValidator::optionalString($input, 'description', 'Description', 60000),
        ];
    }

    /** Saves version details inside the caller's transaction, after assertVersionDetailsEditable() (its locked row is passed in). */
    public function applyDetails(array $existing, array $data, int $actorId): void
    {
        $id = (int)$existing['id'];
        $changes = self::changes($existing, $data);
        if (!$changes) return;
        if (isset($changes['version_label']) && $this->versions->labelExists((int)$existing['curriculum_id'], $data['version_label'], $id)) {
            throw new DomainValidationException('Another version of this curriculum already uses this name.');
        }
        $this->versions->updateDetails($id, $data);
        audit_log_required('CURRICULUM_VERSION_RENAME', 'curriculum_version', $id, 'Curriculum version details updated.',
            ['curriculum_id' => (int)$existing['curriculum_id'], 'changes' => $changes, 'actor_id' => $actorId]);
        $review = new CurriculumReviewService($this->db);
        $review->recordDetailsChange([$existing], $actorId, self::historyText('Version', $changes, $review->actorLabel($actorId),
            ['version_label' => 'Name', 'effective_academic_year' => 'Effective year', 'description' => 'Description']));
    }

    /** Label only, keeping the other details (scripts and CLI tests). The HTTP form sends its own token to updateDetails(). */
    public function rename(int $id, array $input, int $actorId): array
    {
        $current = $this->getForEdit($id);
        return $this->updateDetails($id, ['version_label' => $input['version_label'] ?? null, 'effective_academic_year' => $current['effective_academic_year'],
            'description' => $current['description'], 'edit_token' => $current['edit_token']], $actorId);
    }

    /** Changed fields as [field => ['old' => ..., 'new' => ...]]; empty and null count as the same. */
    public static function changes(array $old, array $new): array
    {
        $changes = [];
        foreach ($new as $field => $value) {
            $before = $old[$field] ?? null;
            if ((string)($before ?? '') !== (string)($value ?? '')) $changes[$field] = ['old' => $before, 'new' => $value];
        }
        return $changes;
    }

    /**
     * "Version renamed by Ana Cruz (Staff): v1 → v1 Revised" when only the name changed (the name is the field labelled Name),
     * otherwise "... details changed by ...: Code: a → b; Description changed".
     */
    public static function historyText(string $what, array $changes, string $actor, array $labels): string
    {
        $nameField = array_search('Name', $labels, true);
        if (array_keys($changes) === [$nameField]) {
            return $what . ' renamed by ' . $actor . ': ' . $changes[$nameField]['old'] . ' → ' . $changes[$nameField]['new'];
        }
        $parts = [];
        foreach ($changes as $field => $change) {
            $parts[] = $field === 'description' ? 'Description changed'
                : $labels[$field] . ': ' . (($change['old'] ?? '') === '' ? '(none)' : $change['old']) . ' → ' . (($change['new'] ?? '') === '' ? '(none)' : $change['new']);
        }
        return $what . ' details changed by ' . $actor . ': ' . implode('; ', $parts);
    }
}
