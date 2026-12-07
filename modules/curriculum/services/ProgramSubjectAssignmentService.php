<?php
require_once __DIR__ . '/../validators/DomainExceptions.php';
require_once __DIR__ . '/../validators/DomainValidator.php';
require_once __DIR__ . '/../repositories/ProgramSubjectAssignmentRepository.php';
require_once __DIR__ . '/../../../shared/audit.php';
require_once __DIR__ . '/../../../shared/ched_sample.php';

class ProgramSubjectAssignmentService
{
    /** Refusal of an unassign while the subject is placed in a curriculum of the program (any BCP version; the CHED sample never blocks). */
    public const UNASSIGN_BLOCKED = 'This subject is placed in a curriculum of this program. Remove it from the curriculum first.';
    private ProgramSubjectAssignmentRepository $repository;
    public function __construct(private mysqli $db) { $this->repository = new ProgramSubjectAssignmentRepository($db); }

    public function search(string $type, string $query, string $contextType = '', int $contextId = 0, bool $availableOnly = false): array
    {
        if (!in_array($type, ['program', 'subject'], true)) throw new DomainValidationException('Invalid record type.');
        if ($contextType !== '' && (!in_array($contextType, ['program','subject'], true) || $contextId < 1)) throw new DomainValidationException('Invalid assignment context.');
        return $this->repository->search($type, $query, $contextType, $contextId, $availableOnly);
    }
    /** The selected curriculum version (0 = none). It only scopes the Placed columns; it must belong to the program. */
    private function selectedVersion(int $programId, mixed $value): int
    {
        if ($value === null || $value === '') return 0;
        $id = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        if ($id === false) throw new DomainValidationException('Curriculum version is invalid.');
        if (!$this->repository->versionBelongsToProgram($programId, (int)$id)) throw new DomainValidationException('Select a curriculum version belonging to the selected program.');
        return (int)$id;
    }
    public function context(string $type, int $id, mixed $versionId = null): array
    {
        if (!in_array($type, ['program', 'subject'], true)) throw new DomainValidationException('Invalid assignment view.');
        $record = $this->repository->record($type, $id);
        if (!$record) throw new DomainNotFoundException(ucfirst($type) . ' not found.');
        $version = $type === 'program' ? $this->selectedVersion($id, $versionId) : 0;
        $summary = $this->repository->summary($type, $id, $record, $version);
        // True when the selected version is the labelled CHED reference: its placed courses are shown read-only and Assign / reconcile stay unavailable.
        $summary['version_reference'] = $version > 0 && (($this->db->query('SELECT record_source FROM curriculum_versions WHERE id = ' . $version)->fetch_row()[0] ?? null) !== null);
        return $summary;
    }
    public function list(int $id, string $type, array $query): array
    {
        $this->context($type, $id);
        if ($type === 'program') return $this->repository->listCoverage($id, $query, is_string($query['filter'] ?? null) ? $query['filter'] : '', $this->selectedVersion($id, $query['version_id'] ?? null));
        return $this->repository->list($type, $id, $query);
    }
    /** The program view: the program's assigned subjects with where each is used, plus how many placed subjects still lack an assignment. */
    public function programSubjects(int $programId, array $input): array
    {
        $program = $this->repository->record('program', $programId);
        if (!$program) throw new DomainNotFoundException('Program not found.');
        $query = DomainValidator::listQuery(array_merge($input, ['status' => '', 'sort' => '']));
        $used = is_string($input['used'] ?? null) ? $input['used'] : '';
        $sort = is_string($input['sort'] ?? null) && $input['sort'] !== '' ? $input['sort'] : 'code';
        $placedMissing = self::splitActive($this->repository->placedNotAssignedInProgram($programId))[0];
        return $this->repository->programSubjects($programId, (string)($query['search'] ?? ''), $used, $sort, (int)$query['page'], (int)$query['per_page'])
            + ['program' => ['id' => (int)$program['id'], 'program_code' => $program['program_code'], 'program_name' => $program['program_name'], 'status' => $program['status'],
                    'level' => ProgramSubjectAssignmentRepository::programLevel($program['program_type'] ?? null)],
               'placed_not_assigned' => count($placedMissing)];
    }
    /** Where a subject is used: its assignments and its curriculum placements. */
    public function usage(int $subjectId): array
    {
        $subject = $this->repository->record('subject', $subjectId);
        if (!$subject) throw new DomainNotFoundException('Subject not found.');
        return ['subject' => ['id' => (int)$subject['id'], 'subject_code' => $subject['subject_code'], 'subject_title' => $subject['subject_title'], 'units' => $subject['units'], 'status' => $subject['status']]]
            + $this->repository->usage($subjectId);
    }
    public function details(int $assignmentId): array
    {
        $record = $this->repository->assignment($assignmentId);
        if (!$record) throw new DomainNotFoundException('Subject assignment not found.');
        $record['placements'] = $this->repository->placements((int)$record['academic_program_id'], (int)$record['subject_id']);
        return $record;
    }
    public function reviewFacts(string $view, int $id): array
    {
        $this->context($view, $id);
        return $this->repository->reviewFacts($view, $id);
    }
    public function assign(string $view, int $contextId, array $ids, int $actorId): array
    {
        if (!in_array($view, ['program', 'subject'], true)) throw new DomainValidationException('Invalid assignment view.');
        if (!$ids || count($ids) > 100) throw new DomainValidationException('Select between 1 and 100 records.');
        $ids = array_values(array_unique(array_map(static function ($id): int {
            if (!is_scalar($id) || !ctype_digit((string)$id) || (int)$id < 1) throw new DomainValidationException('Invalid selected record.');
            return (int)$id;
        }, $ids)));
        $context = $this->repository->record($view, $contextId);
        if (!$context) throw new DomainNotFoundException(ucfirst($view) . ' not found.');
        if (($context['status'] ?? '') !== 'active') throw new DomainValidationException('Inactive or archived ' . $view . ' records cannot receive new assignments.');
        $programId = $view === 'program' ? $contextId : null;
        $subjectId = $view === 'subject' ? $contextId : null;
        $resolved = [];
        foreach ($ids as $id) {
            $record = $this->repository->record($view === 'program' ? 'subject' : 'program', $id);
            if (!$record) throw new DomainNotFoundException('A selected ' . ($view === 'program' ? 'subject' : 'program') . ' no longer exists.');
            self::assertAssignable($view === 'program' ? 'subject' : 'program', $record);
            $resolved[] = $record;
        }
        if ($view === 'subject') self::assertAssignable('subject', $context);
        // Level rule, checked for every subject before anything is written (all or nothing).
        if ($view === 'program') foreach ($resolved as $record) $this->assertSameLevel((int)$record['id'], [$context]);
        else $this->assertSameLevel($subjectId, $resolved);
        // Idempotent: a pair that is already assigned is skipped (no error, no write, no audit entry).
        $this->db->begin_transaction();
        $count = 0;
        try {
            foreach ($resolved as $record) {
                $p = $view === 'program' ? $programId : (int)$record['id'];
                $s = $view === 'program' ? (int)$record['id'] : $subjectId;
                if ($this->assignPair($p, $s, $actorId, 'Subject associated with academic program.')) $count++;
            }
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
        return ['count' => $count, 'requested' => count($resolved), 'context' => $context];
    }
    /**
     * Level rule: one subject is either for college programs or for Senior High School strands, never both. Refuses (422) when the
     * subject's active assignments plus $programs would mix the two. Existing data is never changed; a subject that is already mixed
     * cannot receive another assignment until someone decides.
     */
    public function assertSameLevel(int $subjectId, array $programs): void
    {
        $existing = $this->repository->assignedLevels($subjectId);
        $levels = array_keys($existing);
        foreach ($programs as $program) $levels[] = ProgramSubjectAssignmentRepository::programLevel($program['program_type'] ?? null);
        $levels = array_values(array_unique($levels));
        if (count($levels) < 2) return;
        // The subject's level: what it is already assigned to, else the first program chosen.
        $own = $existing ? array_key_first($existing) : ProgramSubjectAssignmentRepository::programLevel($programs[0]['program_type'] ?? null);
        throw new DomainValidationException($own === 'shs'
            ? "This subject is for Senior High School. It can't be assigned to a college program."
            : "This subject is for College. It can't be assigned to a strand.");
    }
    /** Active, BCP (not a reference-only CHED copy) and not archived: the only records that may be newly assigned. */
    private static function assertAssignable(string $type, array $record): void
    {
        if (($record['status'] ?? '') !== 'active' || ($record['archived_at'] ?? null) !== null) throw new DomainValidationException('Inactive or archived records cannot be assigned.');
        if ($type === 'subject' && ($record['record_source'] ?? null) !== null) throw new DomainValidationException('Reference-only CHED subjects cannot be assigned to a BCP program.');
    }
    /** One assignment, inside the caller's transaction. False when the pair is already assigned (nothing written). */
    private function assignPair(int $programId, int $subjectId, int $actorId, string $note, array $extra = []): bool
    {
        $this->repository->lockProgram($programId);
        if ($this->repository->isAssigned($programId, $subjectId)) return false;
        $assignmentId = $this->repository->activateOrCreate($programId, $subjectId, $actorId);
        audit_log_required('PROGRAM_SUBJECT_ASSIGN', 'program_subject_assignment', $assignmentId, $note,
            ['academic_program_id' => $programId, 'subject_id' => $subjectId] + $extra);
        return true;
    }
    /**
     * Subject form (New subject / Edit subject): assigns one subject to the chosen programs inside the caller's transaction (it never
     * commits), so "create and assign" or "save and assign" is all or nothing. Idempotent. Returns how many pairs were newly assigned.
     */
    public function assignSubjectWithin(int $subjectId, array $programIds, int $actorId): int
    {
        if (count($programIds) > 100) throw new DomainValidationException('Select at most 100 programs or strands.');
        $subject = $this->repository->record('subject', $subjectId);
        if (!$subject) throw new DomainNotFoundException('Subject not found.');
        if ($programIds) self::assertAssignable('subject', $subject);
        $count = 0;
        $programs = [];
        foreach (array_values(array_unique(array_map('intval', $programIds))) as $programId) {
            if ($programId < 1) throw new DomainValidationException('Invalid selected program.');
            $program = $this->repository->record('program', $programId);
            if (!$program) throw new DomainNotFoundException('A selected program or strand no longer exists.');
            if (($program['status'] ?? '') !== 'active') throw new DomainValidationException('Inactive or archived programs cannot receive new assignments.');
            $programs[] = $program;
        }
        $this->assertSameLevel($subjectId, $programs);
        foreach ($programs as $program) {
            $programId = (int)$program['id'];
            if ($this->assignPair($programId, $subjectId, $actorId, 'Subject associated with academic program (subject form).', ['source' => 'subject_form'])) $count++;
        }
        return $count;
    }
    /** Active assignments of the given subjects: [subject_id => [[program id, code, name], ...]] (subject list chips). */
    public function assignedPrograms(array $subjectIds): array
    {
        return $this->repository->assignedPrograms($subjectIds);
    }
    /**
     * Placement => assignment. Called inside the transaction that creates a placement (Builder add, New subject with a placement,
     * revision copy); it never commits. Assigns the subject to the version's program unless it already is: no duplicate, no error.
     * Never for the CHED sample (record_source set): reference data does not change BCP's catalog. Inactive subjects and programs
     * are skipped, as in "Assign placed subjects". Moving or removing a placement never calls this, so it never unassigns.
     * Returns the assignment id, or null when nothing was assigned.
     */
    public function assignPlaced(int $versionId, int $subjectId, int $actorId): ?int
    {
        $row = $this->repository->placementContext($versionId, $subjectId);
        if (!$row || $row['record_source'] !== null || $row['program_status'] !== 'active' || $row['subject_status'] !== 'active') return null;
        $programId = (int)$row['academic_program_id'];
        $this->repository->lockProgram($programId);
        if ($this->repository->isAssigned($programId, $subjectId)) return null;
        $id = $this->repository->activateOrCreate($programId, $subjectId, $actorId);
        audit_log_required('PROGRAM_SUBJECT_ASSIGN', 'program_subject_assignment', $id,
            'Subject auto-assigned because placed in ' . $row['curriculum_code'] . ' / ' . $row['version_label'] . '.',
            ['academic_program_id' => $programId, 'subject_id' => $subjectId, 'source' => 'placement', 'curriculum_version_id' => $versionId]);
        return $id;
    }
    /** The curricula and versions that block an unassign, in words: "Placed in C / v1, 4th Year 2nd Semester; ..." (first five). */
    public static function placementBlockMessage(string $subjectCode, array $placements): string
    {
        $lines = array_map(static fn(array $p): string => trim($p['curriculum_code'] . ' / ' . $p['version_label'] . ', ' . trim(($p['year_level'] ?? '') . ' ' . ($p['semester'] ?? '')), ' ,'), array_slice($placements, 0, 5));
        $more = count($placements) - count($lines);
        return self::UNASSIGN_BLOCKED . ' ' . $subjectCode . ' is placed in ' . implode('; ', $lines) . ($more > 0 ? " and $more more" : '') . '.';
    }
    /**
     * The facts behind CIMF Assignment Review, computed from stored records only. Read only; the AI never produces or changes them.
     * Placed findings need a selected version; "assigned but placed nowhere" does not.
     */
    public function reviewFindings(int $programId, mixed $versionId = null): array
    {
        $program = $this->repository->record('program', $programId);
        if (!$program) throw new DomainNotFoundException('Program not found.');
        $version = $this->selectedVersion($programId, $versionId);
        $rows = $this->repository->reviewRows($programId, $version);
        $active = static fn(array $r): bool => $r['subject_status'] === 'active';
        $defs = [
            ['placed_not_assigned_active', 'Placed in this version, not assigned (active)', 'Review, then use "Assign placed subjects".', fn($r) => $version && $r['placed'] && !$r['assigned'] && $active($r)],
            ['placed_not_assigned_inactive', 'Placed in this version, not assigned (inactive)', 'Inactive subjects are never assigned automatically. Review them in Subjects.', fn($r) => $version && $r['placed'] && !$r['assigned'] && !$active($r)],
            ['assigned_not_placed', 'Assigned to the program, not placed in this version', 'May be intentional if another version places them.', fn($r) => $version && $r['assigned'] && !$r['placed']],
            ['inactive_placed', 'Inactive subjects placed in this version', 'Review the subject status in Subjects or the plan in the Curriculum Builder.', fn($r) => $version && $r['placed'] && !$active($r)],
            ['assigned_placed_nowhere', 'Assigned, but placed in no version of this program', 'Confirm the assignment is still wanted.', fn($r) => $r['assigned'] && !$r['placed_any']],
        ];
        $findings = [];
        foreach ($defs as [$key, $label, $hint, $test]) {
            $subjects = array_values(array_filter($rows, $test));
            $findings[] = ['key' => $key, 'label' => $label, 'hint' => $hint, 'count' => count($subjects),
                'subjects' => array_map(static fn($r) => ['id' => (int)$r['subject_id'], 'code' => $r['subject_code'], 'title' => $r['subject_title']], array_slice($subjects, 0, 100))];
        }
        $info = $version ? $this->repository->versionInfo($version) : null;
        return ['program' => ['code' => $program['program_code'], 'name' => $program['program_name'], 'type' => $program['program_type'] ?? null, 'status' => $program['status']],
            'version' => $info ? ['label' => $info['version_label'], 'curriculum' => $info['curriculum_code'], 'status' => $info['status']] : null,
            'totals' => ['assigned' => count(array_filter($rows, fn($r) => $r['assigned'])), 'placed_in_version' => count(array_filter($rows, fn($r) => $r['placed']))],
            'findings' => $findings,
            'notice' => $version ? null : 'No curriculum version is selected, so only assignments can be reviewed. Choose a version to compare with its placements.'];
    }

    /** Program, curriculum and version must belong together; returns the program. */
    private function reconcileProgram(int $programId, int $curriculumId, int $versionId): array
    {
        $program = $this->repository->record('program', $programId);
        if (!$program) throw new DomainNotFoundException('Program not found.');
        $sampleRow = $this->db->query('SELECT record_source FROM curriculum_versions WHERE id = ' . (int)$versionId)->fetch_row();
        if ($sampleRow && $sampleRow[0] !== null) throw new DomainConflictException(CHED_SAMPLE_LABEL . '. Its subjects are never assigned to a BCP program.');
        if (!$this->repository->chainValid($programId, $curriculumId, $versionId)) throw new DomainValidationException('Select a curriculum version belonging to the selected program and curriculum.');
        return $program;
    }
    private static function splitActive(array $rows): array
    {
        $active = []; $inactive = [];
        foreach ($rows as $row) { if ($row['subject_status'] === 'active') $active[] = $row; else $inactive[] = $row; }
        return [$active, $inactive];
    }
    /** Read-only preview: what "Assign all placed" would assign, and which inactive subjects it would skip. */
    public function reconcilePreview(int $programId, int $curriculumId, int $versionId): array
    {
        $program = $this->reconcileProgram($programId, $curriculumId, $versionId);
        [$active, $inactive] = self::splitActive($this->repository->placedNotAssigned($programId, $versionId));
        return ['program_status' => $program['status'], 'assignable' => $active, 'skipped_inactive' => $inactive];
    }
    /**
     * Assigns every active subject that is placed in the version and not yet assigned, at program level, in one transaction.
     * Never writes to curriculum_version_subjects or any curriculum version. Idempotent: a second run finds nothing.
     */
    public function reconcile(int $programId, int $curriculumId, int $versionId, int $actorId): array
    {
        $program = $this->reconcileProgram($programId, $curriculumId, $versionId);
        if ($program['status'] !== 'active') throw new DomainValidationException('Inactive or archived program records cannot receive new assignments.');
        $this->db->begin_transaction();
        try {
            $this->repository->lockProgram($programId);
            // Read again inside the lock so a concurrent run or manual assign is never repeated.
            [$active, $inactive] = self::splitActive($this->repository->placedNotAssigned($programId, $versionId));
            foreach ($active as $row) {
                $assignmentId = $this->repository->activateOrCreate($programId, $row['subject_id'], $actorId);
                audit_log_required('PROGRAM_SUBJECT_ASSIGN', 'program_subject_assignment', $assignmentId,
                    'Subject associated with academic program (assign all placed).',
                    ['academic_program_id' => $programId, 'subject_id' => $row['subject_id'], 'source' => 'reconcile', 'curriculum_version_id' => $versionId]);
            }
            if ($active) {
                audit_log_required('PROGRAM_SUBJECT_RECONCILE', 'academic_program', $programId, 'Assigned all active placed subjects of a curriculum version to the program.',
                    ['academic_program_id' => $programId, 'curriculum_id' => $curriculumId, 'curriculum_version_id' => $versionId, 'assigned' => count($active), 'skipped_inactive' => count($inactive)]);
            }
            $this->db->commit();
        } catch (Throwable $error) { $this->db->rollback(); throw $error; }
        return ['assigned' => count($active), 'skipped_inactive' => count($inactive)];
    }
    private function activeProgram(int $programId): array
    {
        $program = $this->repository->record('program', $programId);
        if (!$program) throw new DomainNotFoundException('Program not found.');
        return $program;
    }
    /** What "Assign N placed subjects" would assign for the whole program (every curriculum), and which inactive ones it would skip. */
    public function placedPreview(int $programId): array
    {
        $program = $this->activeProgram($programId);
        [$active, $inactive] = self::splitActive($this->repository->placedNotAssignedInProgram($programId));
        return ['program_status' => $program['status'], 'assignable' => $active, 'skipped_inactive' => $inactive];
    }
    /** The one-time fix for legacy data: assigns those subjects in one transaction. Placements are never written; a second run does nothing. */
    public function assignAllPlaced(int $programId, int $actorId): array
    {
        $program = $this->activeProgram($programId);
        if ($program['status'] !== 'active') throw new DomainValidationException('Inactive or archived program records cannot receive new assignments.');
        $this->db->begin_transaction();
        try {
            $this->repository->lockProgram($programId);
            [$active, $inactive] = self::splitActive($this->repository->placedNotAssignedInProgram($programId));
            foreach ($active as $row) $this->assignPair($programId, $row['subject_id'], $actorId, 'Subject associated with academic program (assign all placed).', ['source' => 'reconcile']);
            if ($active) audit_log_required('PROGRAM_SUBJECT_RECONCILE', 'academic_program', $programId, 'Assigned all active placed subjects of the program.',
                ['academic_program_id' => $programId, 'assigned' => count($active), 'skipped_inactive' => count($inactive)]);
            $this->db->commit();
        } catch (Throwable $error) { $this->db->rollback(); throw $error; }
        return ['assigned' => count($active), 'skipped_inactive' => count($inactive)];
    }
    public function remove(int $id): void
    {
        $assignment = $this->details($id);
        $this->db->begin_transaction();
        try {
            // The subject row lock serializes this check against concurrent FK-backed mapping inserts.
            $this->repository->lockSubject((int)$assignment['subject_id']);
            if ($blocking = $this->repository->placements((int)$assignment['academic_program_id'], (int)$assignment['subject_id']))
                throw new DomainConflictException(self::placementBlockMessage((string)$assignment['subject_code'], $blocking));
            if (!$this->repository->archive($id)) throw new DomainNotFoundException('Subject assignment not found.');
            audit_log_required('PROGRAM_SUBJECT_ASSIGNMENT_ARCHIVE', 'program_subject_assignment', $id,
                'Program and subject assignment archived.', ['academic_program_id' => (int)$assignment['academic_program_id'], 'subject_id' => (int)$assignment['subject_id']]);
            $this->db->commit();
        } catch (Throwable $error) { $this->db->rollback(); throw $error; }
    }
}
