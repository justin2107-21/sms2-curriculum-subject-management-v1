<?php

require_once __DIR__ . '/CurriculumVersionEditPolicy.php';
require_once __DIR__ . '/CurriculumVersionService.php';
require_once __DIR__ . '/CurriculumReviewService.php';

require_once __DIR__ . '/../validators/DomainValidator.php';
require_once __DIR__ . '/../repositories/AcademicProgramRepository.php';
require_once __DIR__ . '/../repositories/CurriculumRepository.php';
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
            ? DomainValidator::requiredString($input, 'first_version_label', 'First version name', 100) : null;
        $versions = new CurriculumVersionService($this->db);
        $versionId = null;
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
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->get($id) + ($versionId === null ? [] : ['first_version' => $versions->get($versionId)]);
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
        $data = [
            'curriculum_code' => DomainValidator::requiredString($input, 'curriculum_code', 'Curriculum code', 80),
            'curriculum_name' => DomainValidator::requiredString($input, 'curriculum_name', 'Curriculum name', 255),
        ];
        $this->db->begin_transaction();
        try {
            [$existing, $versions] = (new CurriculumVersionEditPolicy($this->db))->assertCurriculumDetailsEditable($id, $input['edit_token'] ?? null);
            $changes = CurriculumVersionService::changes($existing, $data);
            if ($changes) {
                if (isset($changes['curriculum_code'])) $this->assertCodeFree($data['curriculum_code'], (int)$existing['academic_program_id'], $id);
                $this->curricula->update($id, $data + ['academic_program_id' => (int)$existing['academic_program_id'], 'status' => $existing['status']]);
                audit_log_required('CURRICULUM_UPDATE', 'curriculum', $id, 'Curriculum details updated.',
                    ['academic_program_id' => (int)$existing['academic_program_id'], 'changes' => $changes, 'actor_id' => $actorId,
                     'curriculum_version_ids' => array_map('intval', array_column($versions, 'id'))]);
                $review = new CurriculumReviewService($this->db);
                $review->recordDetailsChange($versions, $actorId, CurriculumVersionService::historyText('Curriculum', $changes, $review->actorLabel($actorId),
                    ['curriculum_code' => 'Code', 'curriculum_name' => 'Name']));
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->getForEdit($id);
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
