<?php

require_once __DIR__ . '/CurriculumVersionEditPolicy.php';
require_once __DIR__ . '/CurriculumVersionService.php';
require_once __DIR__ . '/CurriculumReviewService.php';

require_once __DIR__ . '/../validators/DomainValidator.php';
require_once __DIR__ . '/../repositories/AcademicProgramRepository.php';
require_once __DIR__ . '/../repositories/CurriculumRepository.php';
require_once __DIR__ . '/../repositories/CurriculumRevisionRepository.php';
require_once __DIR__ . '/../repositories/ProgramSubjectAssignmentRepository.php';
require_once __DIR__ . '/CurriculumReadScope.php';
require_once __DIR__ . '/../../../shared/audit.php';

class CurriculumService
{
    private AcademicProgramRepository $programs;
    private CurriculumRepository $curricula;

    public function __construct(private mysqli $db)
    {
        $this->programs = new AcademicProgramRepository($db);
        $this->curricula = new CurriculumRepository($db);
    }

    public function get(int $id): array
    {
        $curriculum = $this->curricula->findDetailById($id);
        if (!$curriculum) {
            throw new DomainNotFoundException('Curriculum not found.');
        }
        return $curriculum;
    }

    public function list(array $input): array
    {
        $query = DomainValidator::listQuery($input, ['active', 'inactive'], true);
        $result = $this->curricula->paginate($query);
        return ['curricula' => $result['records'], 'pagination' => $result['pagination']];
    }

    /**
     * With first_version_label (New curriculum in the Builder) the curriculum and its first Draft version are created in one
     * transaction: both or neither. The version is returned as first_version.
     */
    public function create(array $input, int $createdBy): array
    {
        $data = DomainValidator::curriculum($input);
        $firstLabel = array_key_exists('first_version_label', $input)
            ? DomainValidator::requiredString($input, 'first_version_label', 'Version name', 100) : null;
        $copyFrom = DomainValidator::optionalPositiveId(($input['copy_from_version_id'] ?? '') === '' ? null : $input['copy_from_version_id'], 'Version to copy from');
        if ($copyFrom !== null && $firstLabel === null) throw new DomainValidationException('Subjects are copied into the new version: enter the version name.');
        $versions = new CurriculumVersionService($this->db);
        $versionId = null;
        $copied = null;
        $this->db->begin_transaction();
        try {
            if (!$this->programs->findById($data['academic_program_id'])) {
                throw new DomainNotFoundException('Academic program not found.');
            }
            if ($this->curricula->codeExists($data['curriculum_code'])) {
                throw new DomainConflictException('Curriculum code already exists.');
            }
            $id = $this->curricula->create($data, $createdBy);
            audit_log_required(
                'CURRICULUM_CREATE',
                'curriculum',
                $id,
                'Curriculum master record created.',
                [
                    'curriculum_code' => $data['curriculum_code'],
                    'academic_program_id' => $data['academic_program_id'],
                    'status' => $data['status'],
                ]
            );
            if ($firstLabel !== null) {
                $versionId = $versions->insert(DomainValidator::curriculumVersion(['curriculum_id' => $id, 'version_label' => $firstLabel]), $createdBy);
                if ($copyFrom !== null) $copied = $this->copyPlacements($copyFrom, $versionId, $data['academic_program_id'], $createdBy);
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->get($id) + ($versionId === null ? [] : ['first_version' => $versions->get($versionId)]) + ($copied === null ? [] : ['copied' => $copied]);
    }

    /**
     * "Copy subjects from": the BCP versions of a program this user may read. Never the CHED sample (record_source set) or a
     * protected reference. Newest first.
     */
    public function copySources(int $programId, int $userId): array
    {
        $scope = CurriculumReadScope::sql('v', $userId);
        $stmt = $this->db->prepare("SELECT v.id, v.version_label, v.review_status, v.status, c.curriculum_code,
                (SELECT COUNT(*) FROM curriculum_version_subjects p WHERE p.curriculum_version_id = v.id) AS placements
            FROM curriculum_versions v JOIN curricula c ON c.id = v.curriculum_id
            WHERE c.academic_program_id = ? AND c.archived_at IS NULL AND v.version_role <> 'reference' AND $scope
            ORDER BY c.curriculum_code DESC, v.id DESC");
        $stmt->bind_param('i', $programId);
        $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
        $stmt->close();
        return array_map(static fn($r) => ['id' => (int)$r['id'], 'curriculum_code' => $r['curriculum_code'], 'version_label' => $r['version_label'],
            'review_status' => $r['review_status'], 'status' => $r['status'], 'placements' => (int)$r['placements']], $rows);
    }

    /**
     * Copies the source version's placements (subject, year, semester, order, Required/Optional) into the new Draft, inside the
     * caller's transaction, with the placement copy of the revision clone (CurriculumRevisionRepository::copy()). Placements only:
     * that clone copies prerequisites, outcome mappings and weights only from a protected reference into the same curriculum, so
     * they are not copied here. A subject not assigned (active) to the program, or no longer an active BCP subject, is skipped
     * and named; nothing is auto-assigned.
     */
    private function copyPlacements(int $sourceId, int $targetId, int $programId, int $actor): array
    {
        $source = (new CurriculumRevisionRepository($this->db))->rows('SELECT v.*, c.academic_program_id FROM curriculum_versions v JOIN curricula c ON c.id = v.curriculum_id WHERE v.id = ? LOCK IN SHARE MODE', 'i', [$sourceId])[0] ?? null;
        if (!$source || !CurriculumReadScope::allows($source, $actor)) throw new DomainNotFoundException('The version to copy from was not found.');
        if (($source['record_source'] ?? null) !== null || $source['version_role'] === 'reference') {
            throw new DomainValidationException('Subjects can only be copied from a BCP curriculum version, not from the CHED sample or a reference.');
        }
        if ((int)$source['academic_program_id'] !== $programId) throw new DomainValidationException('Copy subjects from a version of the same program.');
        $repo = new CurriculumRevisionRepository($this->db);
        $assignments = new ProgramSubjectAssignmentRepository($this->db);
        $rows = $repo->rows("SELECT p.*, s.subject_code, s.status AS subject_status, s.record_source AS subject_source FROM curriculum_version_subjects p JOIN subjects s ON s.id = p.subject_id
            WHERE p.curriculum_version_id = ? ORDER BY p.year_level, p.semester, p.sequence_order, s.subject_code LOCK IN SHARE MODE", 'i', [$sourceId]);
        $copied = []; $skipped = [];
        foreach ($rows as $row) {
            if ($row['subject_status'] !== 'active' || $row['subject_source'] !== null || !$assignments->isAssigned($programId, (int)$row['subject_id'])) { $skipped[] = $row['subject_code']; continue; }
            $repo->copy('placement', $row, ['curriculum_version_id' => $targetId, 'created_by' => $actor]);
            $copied[] = $row['subject_code'];
        }
        audit_log_required('CURRICULUM_SUBJECT_ASSIGN', 'curriculum_version', $targetId, count($copied) . ' subjects copied into the new curriculum version.', [
            'event' => 'placement.copied', 'curriculum_version_id' => $targetId, 'source_version_id' => $sourceId, 'copied' => $copied, 'skipped' => $skipped]);
        return ['source_version_id' => $sourceId, 'count' => count($copied), 'skipped' => $skipped];
    }

    /** The curriculum with the token its details form sends back (CurriculumVersionEditPolicy::assertCurriculumDetailsEditable()). */
    public function getForEdit(int $id): array
    {
        $row = $this->curricula->findById($id);
        if (!$row) throw new DomainNotFoundException('Curriculum not found.');
        return $this->get($id) + ['edit_token' => CurriculumVersionEditPolicy::editToken($row)];
    }

    /**
     * Curriculum details: code and name. The program and status are not details (they stay as stored). Refused once any version
     * is In review, Approved or Active, and for the CHED sample, for every role; see CurriculumVersionEditPolicy.
     */
    public function update(int $id, array $input, int $actorId): array
    {
        $data = self::detailsData($input);
        $this->db->begin_transaction();
        try {
            [$existing, $versions] = (new CurriculumVersionEditPolicy($this->db))->assertCurriculumDetailsEditable($id, $input['edit_token'] ?? null);
            $this->applyDetails($existing, $versions, $data, $actorId);
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->getForEdit($id);
    }

    /** The curriculum details a form may change: code and name. */
    public static function detailsData(array $input): array
    {
        return [
            'curriculum_code' => DomainValidator::requiredString($input, 'curriculum_code', 'Curriculum code', 80),
            'curriculum_name' => DomainValidator::requiredString($input, 'curriculum_name', 'Curriculum name', 255),
        ];
    }

    /**
     * Saves curriculum details inside the caller's transaction, after CurriculumVersionEditPolicy::assertCurriculumDetailsEditable()
     * (its locked rows are passed in): audit, and one Review history line per version. Nothing happens when nothing changed.
     */
    public function applyDetails(array $existing, array $versions, array $data, int $actorId): void
    {
        $id = (int)$existing['id'];
        $changes = CurriculumVersionService::changes($existing, $data);
        if (!$changes) return;
        if (isset($changes['curriculum_code'])) $this->assertCodeFree($data['curriculum_code'], (int)$existing['academic_program_id'], $id);
        $this->curricula->update($id, $data + ['academic_program_id' => (int)$existing['academic_program_id'], 'status' => $existing['status']]);
        audit_log_required('CURRICULUM_UPDATE', 'curriculum', $id, 'Curriculum details updated.',
            ['academic_program_id' => (int)$existing['academic_program_id'], 'changes' => $changes, 'actor_id' => $actorId,
             'curriculum_version_ids' => array_map('intval', array_column($versions, 'id'))]);
        $review = new CurriculumReviewService($this->db);
        $review->recordDetailsChange($versions, $actorId, CurriculumVersionService::historyText('Curriculum', $changes, $review->actorLabel($actorId),
            ['curriculum_code' => 'Code', 'curriculum_name' => 'Name']));
    }

    /** Codes are compared without case. curricula.curriculum_code is UNIQUE across all programs (migration 004), so a code of another program is refused too. */
    private function assertCodeFree(string $code, int $programId, int $exceptId): void
    {
        $stmt = $this->db->prepare('SELECT c.academic_program_id, p.program_code FROM curricula c JOIN academic_programs p ON p.id = c.academic_program_id
            WHERE LOWER(c.curriculum_code) = LOWER(?) AND c.id <> ? LIMIT 1');
        $stmt->bind_param('si', $code, $exceptId);
        $stmt->execute();
        $other = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if (!$other) return;
        if ((int)$other['academic_program_id'] === $programId) {
            throw new DomainValidationException('Another curriculum of ' . $other['program_code'] . ' already uses this code.');
        }
        throw new DomainValidationException('Another program (' . $other['program_code'] . ') already uses this curriculum code. Curriculum codes are unique across programs.');
    }
}
