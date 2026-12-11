<?php

require_once __DIR__ . '/CurriculumVersionEditPolicy.php';
require_once __DIR__ . '/WorkingContextService.php';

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
        return ['version_id' => $versionId, 'last_edit' => $this->lastContentEdit($versionId), 'placements' => (int)$placed['placements'], 'placed_units' => round((float)$placed['units'], 2),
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

    public function rename(int $id, array $input, int $actorId): array
    {
        $label = DomainValidator::requiredString($input, 'version_label', 'Version label', 100);
        $this->db->begin_transaction();
        try {
            (new CurriculumVersionEditPolicy($this->db))->assertEditable($id);
            $existing = $this->versions->findById($id);
            if (!$existing) {
                throw new DomainNotFoundException('Curriculum version not found.');
            }
            if ($this->versions->labelExists((int)$existing['curriculum_id'], $label, $id)) {
                throw new DomainConflictException('Version label already exists for this curriculum.');
            }
            $this->versions->rename($id, $label);
            audit_log_required(
                'CURRICULUM_VERSION_RENAME',
                'curriculum_version',
                $id,
                'Curriculum version label updated.',
                [
                    'curriculum_id' => (int)$existing['curriculum_id'],
                    'old_version_label' => $existing['version_label'],
                    'version_label' => $label,
                    'actor_id' => $actorId,
                ]
            );
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->get($id);
    }
}
