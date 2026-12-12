<?php

require_once __DIR__ . '/CurriculumService.php';
require_once __DIR__ . '/CurriculumVersionService.php';
require_once __DIR__ . '/CurriculumVersionEditPolicy.php';

/**
 * "Edit details" in the Builder: the curriculum's code and name and the selected version's name, effective year and description,
 * in one form and one transaction. Each part keeps its own rule (CurriculumVersionEditPolicy): curriculum fields the curriculum
 * lock, version fields the version lock (Draft/Returned). A locked part is simply not sent; sending it is refused with its reason.
 * Same audit, Review history lines and stale-form check as the two separate saves. Program and "Copy subjects from" belong to
 * New curriculum only and are refused here.
 */
final class CurriculumDetailsService
{
    private const CURRICULUM_FIELDS = ['curriculum_code', 'curriculum_name'];
    private const VERSION_FIELDS = ['version_label', 'effective_academic_year', 'description'];
    private const CREATE_ONLY = ['academic_program_id', 'copy_from_version_id', 'first_version_label'];

    public function __construct(private mysqli $db) {}

    /** What the form shows: the program as text, both parts with their tokens, and each part's lock reason (null when editable). */
    public function form(int $versionId): array
    {
        $version = (new CurriculumVersionService($this->db))->getForEdit($versionId);
        $curriculumId = (int)$version['curriculum_id'];
        $curriculum = (new CurriculumService($this->db))->getForEdit($curriculumId);
        $stmt = $this->db->prepare('SELECT * FROM curriculum_versions WHERE curriculum_id = ? ORDER BY id');
        $stmt->bind_param('i', $curriculumId);
        $stmt->execute();
        $siblings = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
        $stmt->close();
        $own = current(array_filter($siblings, static fn(array $row): bool => (int)$row['id'] === $versionId)) ?: $version;
        return [
            'program' => trim(($curriculum['program_code'] ?? '') . ' · ' . ($curriculum['program_name'] ?? ''), ' ·'),
            'curriculum' => ['id' => $curriculumId, 'curriculum_code' => $curriculum['curriculum_code'], 'curriculum_name' => $curriculum['curriculum_name'],
                'edit_token' => $curriculum['edit_token'], 'blocker' => CurriculumVersionEditPolicy::curriculumDetailsBlocker($siblings)],
            'version' => ['id' => $versionId, 'version_label' => $version['version_label'], 'effective_academic_year' => $version['effective_academic_year'],
                'description' => $version['description'], 'edit_token' => $version['edit_token'], 'blocker' => CurriculumVersionEditPolicy::versionDetailsBlocker($own)],
        ];
    }

    public function save(int $versionId, array $input, int $actorId): array
    {
        foreach (self::CREATE_ONLY as $field) {
            if (array_key_exists($field, $input)) throw new DomainValidationException('Program and Copy subjects from are set only when a curriculum is created.');
        }
        $sends = static fn(array $fields): bool => (bool)array_intersect($fields, array_keys($input));
        $curriculumPart = $sends(self::CURRICULUM_FIELDS);
        $versionPart = $sends(self::VERSION_FIELDS);
        if (!$curriculumPart && !$versionPart) throw new DomainValidationException('Nothing to save.');
        $curriculumData = $curriculumPart ? CurriculumService::detailsData($input) : null;
        $versionData = $versionPart ? CurriculumVersionService::detailsData($input) : null;
        $curricula = new CurriculumService($this->db);
        $versions = new CurriculumVersionService($this->db);
        $policy = new CurriculumVersionEditPolicy($this->db);
        $this->db->begin_transaction();
        try {
            // Both checks (rule and form token) run before anything is written.
            $version = $policy->loadVersion($versionId);
            $curriculum = $siblings = null;
            if ($curriculumPart) {
                [$curriculum, $siblings] = $policy->assertCurriculumDetailsEditable((int)$version['curriculum_id'], $input['curriculum_edit_token'] ?? null);
            }
            if ($versionPart) $version = $policy->assertVersionDetailsEditable($versionId, $input['version_edit_token'] ?? null);
            if ($curriculumPart) $curricula->applyDetails($curriculum, $siblings, $curriculumData, $actorId);
            if ($versionPart) $versions->applyDetails($version, $versionData, $actorId);
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return $this->form($versionId);
    }
}
