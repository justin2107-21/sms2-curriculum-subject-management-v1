<?php
require_once __DIR__ . '/RepositoryQuery.php';
require_once __DIR__ . '/../validators/DomainValidator.php';
require_once __DIR__ . '/../services/CurriculumReadScope.php';

class ProgramSubjectAssignmentRepository
{
    public function __construct(private mysqli $db) {}

    public function search(string $type, string $query, string $contextType = '', int $contextId = 0, bool $availableOnly = false): array
    {
        $q = trim($query);
        $pattern = '%' . str_replace(['=', '%', '_'], ['==', '=%', '=_'], mb_strtolower($q, 'UTF-8')) . '%';
        $availability = '';
        if ($contextId > 0) {
            // Level rule: college programs and SHS strands are never mixed for one subject. Assign existing subject (inside a program)
            // lists only subjects that are unassigned or used at that program's level; Assign to program lists programs of the subject's level.
            $availability = $type === 'program'
                ? " AND NOT EXISTS (SELECT 1 FROM program_subject_assignments x WHERE x.academic_program_id=academic_programs.id AND x.subject_id=? AND x.status='active')
                    AND NOT EXISTS (SELECT 1 FROM program_subject_assignments y JOIN academic_programs yp ON yp.id=y.academic_program_id
                        WHERE y.subject_id=? AND y.status='active' AND " . self::shsSql('yp.program_type') . ' <> ' . self::shsSql('academic_programs.program_type') . ')'
                : " AND NOT EXISTS (SELECT 1 FROM program_subject_assignments x WHERE x.subject_id=subjects.id AND x.academic_program_id=? AND x.status='active')
                    AND NOT EXISTS (SELECT 1 FROM program_subject_assignments y JOIN academic_programs yp ON yp.id=y.academic_program_id
                        WHERE y.subject_id=subjects.id AND y.status='active' AND " . self::shsSql('yp.program_type') . ' <> (SELECT ' . self::shsSql('cp.program_type') . ' FROM academic_programs cp WHERE cp.id=?))';
        }
        if ($type === 'program') {
            $sql = "SELECT id, program_code, program_name, program_type, status FROM academic_programs
                    WHERE " . ($availableOnly ? "status = 'active' AND " : '') . "(? = '' OR LOWER(program_code) LIKE ? ESCAPE '=' OR LOWER(program_name) LIKE ? ESCAPE '=')
                    $availability
                    ORDER BY CASE WHEN LOWER(program_code)=LOWER(?) THEN 0 WHEN LOWER(program_code) LIKE CONCAT(LOWER(?),'%') THEN 1
                      WHEN LOWER(program_name) LIKE CONCAT(LOWER(?),'%') THEN 2 ELSE 3 END, program_code, id LIMIT 30";
        } else {
            $sql = "SELECT id, subject_code, subject_title, units, status FROM subjects
                    WHERE " . ($availableOnly ? "status = 'active' AND archived_at IS NULL AND record_source IS NULL AND " : '') . "(? = '' OR LOWER(subject_code) LIKE ? ESCAPE '=' OR LOWER(subject_title) LIKE ? ESCAPE '=')
                    $availability
                    ORDER BY CASE WHEN LOWER(subject_code)=LOWER(?) THEN 0 WHEN LOWER(subject_code) LIKE CONCAT(LOWER(?),'%') THEN 1
                      WHEN LOWER(subject_title) LIKE CONCAT(LOWER(?),'%') THEN 2 ELSE 3 END, subject_code, id LIMIT 30";
        }
        $stmt = $this->db->prepare($sql);
        if ($contextId > 0) $stmt->bind_param('sssiisss', $q, $pattern, $pattern, $contextId, $contextId, $q, $q, $q);
        else $stmt->bind_param('ssssss', $q, $pattern, $pattern, $q, $q, $q);
        $stmt->execute(); $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        if ($type === 'program') foreach ($rows as &$row) $row['level'] = self::programLevel($row['program_type'] ?? null);
        return $rows;
    }

    /** SQL twin of programLevel(): 1 for a Senior High School strand, 0 for a college program. $column is a constant column name. */
    public static function shsSql(string $column): string
    {
        return "(LOWER($column) LIKE '%senior high%' OR LOWER(TRIM($column)) = 'shs' OR LOWER($column) LIKE '%strand%')";
    }

    /** The levels ('college' / 'shs') of the programs a subject is actively assigned to, with one program code per level. */
    public function assignedLevels(int $subjectId): array
    {
        $stmt = $this->db->prepare("SELECT p.program_type, p.program_code FROM program_subject_assignments a JOIN academic_programs p ON p.id = a.academic_program_id
            WHERE a.subject_id = ? AND a.status = 'active' ORDER BY p.program_code");
        $stmt->bind_param('i', $subjectId); $stmt->execute(); $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        $levels = [];
        foreach ($rows as $row) $levels[self::programLevel($row['program_type'])] ??= $row['program_code'];
        return $levels;
    }

    /** 'shs' for a Senior High School strand, else 'college'; the same rule as the program cards (SubjectRepository::programCards). */
    public static function programLevel(?string $programType): string
    {
        $type = strtolower(trim((string)$programType));
        return str_contains($type, 'senior high') || $type === 'shs' || str_contains($type, 'strand') ? 'shs' : 'college';
    }

    public function record(string $type, int $id): ?array
    {
        $table = $type === 'program' ? 'academic_programs' : 'subjects';
        $stmt = $this->db->prepare("SELECT * FROM $table WHERE id = ?");
        $stmt->bind_param('i', $id); $stmt->execute(); $row = $stmt->get_result()->fetch_assoc(); $stmt->close();
        return $row ?: null;
    }

    public function summary(string $type, int $id, array $record, int $versionId = 0): array
    {
        if ($type === 'program') {
            $record = array_merge($record, $this->coverage($id, $versionId), ['version_id' => $versionId ?: null]);
        } else {
            $stmt = $this->db->prepare("SELECT COUNT(*) assigned_count FROM program_subject_assignments WHERE subject_id=? AND status='active'");
            $stmt->bind_param('i',$id);$stmt->execute();$record['assigned_count']=(int)$stmt->get_result()->fetch_assoc()['assigned_count'];$stmt->close();
            $stmt = $this->db->prepare('SELECT COUNT(DISTINCT c.id) usage_count FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id WHERE cvs.subject_id=? AND v.record_source IS NULL');
            $stmt->bind_param('i',$id);$stmt->execute();$record['usage_count']=(int)$stmt->get_result()->fetch_assoc()['usage_count'];$stmt->close();
        }
        return $record;
    }

    public function list(string $view, int $id, array $query): array
    {
        $query = DomainValidator::listQuery($query, ['active', 'archived']);
        $status = $query['status'] ?? '';
        $search = $query['search'] ?? '';
        $perPage = $query['per_page'];
        $page = min(100000, $query['page']);
        $pattern = '%' . str_replace(['=', '%', '_'], ['==', '=%', '=_'], mb_strtolower($search, 'UTF-8')) . '%';
        $filterColumn = $view === 'program' ? 's' : 'p';
        $searchColumns = $view === 'program' ? ['s.subject_code','s.subject_title'] : ['p.program_code','p.program_name'];
        $contextColumn = $view === 'program' ? 'a.academic_program_id' : 'a.subject_id';
        $where = "$contextColumn = ? AND (? = '' OR a.status = ?) AND (? = '' OR LOWER({$searchColumns[0]}) LIKE ? ESCAPE '=' OR LOWER({$searchColumns[1]}) LIKE ? ESCAPE '=')";
        $joins = ' FROM program_subject_assignments a JOIN academic_programs p ON p.id=a.academic_program_id JOIN subjects s ON s.id=a.subject_id';
        $stmt = $this->db->prepare('SELECT COUNT(*) total'.$joins.' WHERE '.$where);
        $stmt->bind_param('isssss', $id, $status, $status, $search, $pattern, $pattern); $stmt->execute(); $total=(int)$stmt->get_result()->fetch_assoc()['total']; $stmt->close();
        $offset = ($page-1)*$perPage;
        $order = $view === 'program' ? 's.subject_code, a.id' : 'p.program_code, a.id';
        $sql = 'SELECT a.id,a.status AS assignment_status,a.created_at,' .
            'p.id academic_program_id,p.program_code,p.program_name,p.program_type,p.status program_status,' .
            's.id subject_id,s.subject_code,s.subject_title,s.units,s.status subject_status,' .
            '(SELECT COUNT(DISTINCT c2.id) FROM curriculum_version_subjects cvs2 JOIN curriculum_versions v2 ON v2.id=cvs2.curriculum_version_id JOIN curricula c2 ON c2.id=v2.curriculum_id WHERE cvs2.subject_id=s.id AND c2.academic_program_id=p.id AND v2.record_source IS NULL) curriculum_usage_count' .
            $joins . ' WHERE '.$where.' ORDER BY '.$order.' LIMIT ? OFFSET ?';
        $stmt = $this->db->prepare($sql); $stmt->bind_param('isssssii', $id, $status, $status, $search, $pattern, $pattern, $perPage, $offset);
        $stmt->execute(); $rows=$stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        foreach ($rows as &$row) $row['placements'] = $this->placements((int)$row['academic_program_id'], (int)$row['subject_id']); unset($row);
        return ['assignments'=>$rows,'pagination'=>['page'=>$page,'per_page'=>$perPage,'total_records'=>$total,'total_pages'=>max(1,(int)ceil($total/$perPage))]];
    }

    /** Placed in the SELECTED version: constant SQL plus two parameters (program id, version id; 0 matches nothing). Read scope still applies. */
    private function placedSql(): string
    {
        // Only the one selected version (v.id=?) is matched, so the labelled CHED reference can be shown as "placed" when it is the
        // selection; every cross-version count elsewhere in this class keeps the BCP-only scope.
        $scope = CurriculumReadScope::sqlIncludingSample('v');
        return 'EXISTS (SELECT 1 FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id WHERE cvs.subject_id=s.id AND c.academic_program_id=? AND v.id=?' . ($scope !== '' ? " AND $scope" : '') . ')';
    }

    /** True when the version exists under the program (assignment itself never depends on a version). */
    public function versionBelongsToProgram(int $programId, int $versionId): bool
    {
        $stmt = $this->db->prepare('SELECT 1 FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.id=? AND c.academic_program_id=? LIMIT 1');
        $stmt->bind_param('ii', $versionId, $programId); $stmt->execute(); $found = (bool)$stmt->get_result()->fetch_row(); $stmt->close();
        return $found;
    }

    /** One row per subject with its assigned (program-level) and placed (selected version) flags. Parameters in SQL order: program id and version id (placed), then program id (assigned join). */
    private function unionSql(): string
    {
        return "SELECT s.id subject_id, s.subject_code, s.subject_title, s.units, s.status subject_status, a.id assignment_id,
                       (a.id IS NOT NULL) assigned, " . $this->placedSql() . " placed
                FROM subjects s LEFT JOIN program_subject_assignments a ON a.subject_id=s.id AND a.academic_program_id=? AND a.status='active'";
    }

    /** True when the curriculum belongs to the program and the version belongs to that curriculum. */
    public function chainValid(int $programId, int $curriculumId, int $versionId): bool
    {
        $stmt = $this->db->prepare('SELECT 1 FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.id=? AND c.id=? AND c.academic_program_id=? LIMIT 1');
        $stmt->bind_param('iii', $versionId, $curriculumId, $programId); $stmt->execute(); $found = (bool)$stmt->get_result()->fetch_row(); $stmt->close();
        return $found;
    }

    /** Serializes reconcile runs for one program inside a transaction. */
    /** The program a placement's version belongs to, with what auto-assignment needs (ProgramSubjectAssignmentService::assignPlaced). */
    public function placementContext(int $versionId, int $subjectId): ?array
    {
        $stmt = $this->db->prepare('SELECT v.record_source, v.version_label, c.curriculum_code, c.academic_program_id, ap.status AS program_status,
                (SELECT s.status FROM subjects s WHERE s.id = ?) AS subject_status
            FROM curriculum_versions v JOIN curricula c ON c.id = v.curriculum_id JOIN academic_programs ap ON ap.id = c.academic_program_id WHERE v.id = ?');
        $stmt->bind_param('ii', $subjectId, $versionId); $stmt->execute(); $row = $stmt->get_result()->fetch_assoc() ?: null; $stmt->close();
        return $row;
    }
    /**
     * Builder "Add subject" choices: the program's active assignments of active BCP subjects (no reference copies: record_source set
     * or CMO25- codes), searched by code or title. placed_year_level / placed_semester are set when the subject is already in $versionId.
     */
    public function placementOptions(int $programId, int $versionId, string $search, int $limit): array
    {
        $pattern = '%' . str_replace(['=', '%', '_'], ['==', '=%', '=_'], mb_strtolower($search, 'UTF-8')) . '%';
        $stmt = $this->db->prepare("SELECT s.id, s.subject_code, s.subject_title, s.units, s.status, p.year_level placed_year_level, p.semester placed_semester
            FROM program_subject_assignments a JOIN subjects s ON s.id = a.subject_id
            LEFT JOIN curriculum_version_subjects p ON p.subject_id = s.id AND p.curriculum_version_id = ?
            WHERE a.academic_program_id = ? AND a.status = 'active' AND s.status = 'active' AND s.record_source IS NULL AND s.subject_code NOT LIKE 'CMO25-%'
              AND (? = '' OR LOWER(s.subject_code) LIKE ? ESCAPE '=' OR LOWER(s.subject_title) LIKE ? ESCAPE '=')
            ORDER BY s.subject_code, s.id LIMIT ?");
        $stmt->bind_param('iisssi', $versionId, $programId, $search, $pattern, $pattern, $limit); $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        return $rows;
    }
    public function lockProgram(int $programId): void
    {
        $stmt = $this->db->prepare('SELECT id FROM academic_programs WHERE id=? FOR UPDATE'); $stmt->bind_param('i', $programId); $stmt->execute(); $stmt->get_result()->fetch_row(); $stmt->close();
    }

    /**
     * The program view: the program's assigned subjects, each flagged placed when it is in any BCP version of THIS program that the
     * reader may see. $filter: '' (all), 'placed', 'unplaced'. Counts cover the whole program, not the search.
     */
    public function programSubjects(int $programId, string $search, string $used, string $sort, int $page, int $perPage): array
    {
        // $used: '' (all), 'unplaced', or a curriculum version id of this program.
        if ($used !== '' && $used !== 'unplaced' && !preg_match('/^[1-9]\d{0,9}$/', $used)) throw new DomainValidationException('Invalid filter.');
        if (!in_array($sort, ['code', 'term'], true)) throw new DomainValidationException('Invalid sort.');
        $scope = CurriculumReadScope::sql('v');
        $base = "SELECT s.id subject_id, s.subject_code, s.subject_title, s.units, s.status subject_status, s.record_source, a.id assignment_id,
                    EXISTS (SELECT 1 FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id
                        WHERE cvs.subject_id=s.id AND c.academic_program_id=a.academic_program_id" . ($scope !== '' ? " AND $scope" : '') . ") placed
                 FROM program_subject_assignments a JOIN subjects s ON s.id=a.subject_id
                 WHERE a.academic_program_id=? AND a.status='active'";
        $stmt = $this->db->prepare("SELECT COUNT(*) total, COALESCE(SUM(placed),0) placed FROM ($base) t");
        $stmt->bind_param('i', $programId); $stmt->execute(); $c = $stmt->get_result()->fetch_assoc(); $stmt->close();
        $counts = ['all' => (int)$c['total'], 'unplaced' => (int)$c['total'] - (int)$c['placed']];
        $versionId = $used === 'unplaced' ? 0 : (int)$used;
        $pattern = '%' . str_replace(['=', '%', '_'], ['==', '=%', '=_'], mb_strtolower($search, 'UTF-8')) . '%';
        $where = "(? = '' OR LOWER(subject_code) LIKE ? ESCAPE '=' OR LOWER(subject_title) LIKE ? ESCAPE '=')" . ($used === 'unplaced' ? ' AND placed=0' : '')
            . ($versionId ? " AND placed=1 AND EXISTS (SELECT 1 FROM curriculum_version_subjects u WHERE u.curriculum_version_id=$versionId AND u.subject_id=t.subject_id)" : '');
        // A program's assigned subjects are few enough to order and page here (year and semester are free text in the database).
        $stmt = $this->db->prepare("SELECT * FROM ($base) t WHERE $where ORDER BY subject_code, subject_id");
        $stmt->bind_param('isss', $programId, $search, $pattern, $pattern); $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        $placements = $this->programPlacements($programId, array_column($rows, 'subject_id'));
        if ($sort === 'term') {
            // Earliest placement (of the chosen version, if one is chosen): year, then semester. Not placed last; ties keep the code order.
            $number = static fn($text): int => preg_match('/\d+/', (string)$text, $m) ? (int)$m[0] : 99;
            $keys = [];
            foreach ($rows as $row) {
                $terms = [];
                foreach ($placements[(int)$row['subject_id']] ?? [] as $p) if (!$versionId || (int)$p['version_id'] === $versionId) $terms[] = [0, $number($p['year_level']), $number($p['semester'])];
                $keys[(int)$row['subject_id']] = $terms ? min($terms) : [1, 0, 0];
            }
            usort($rows, static fn(array $a, array $b): int => $keys[(int)$a['subject_id']] <=> $keys[(int)$b['subject_id']]);
        }
        $total = count($rows);
        $pages = max(1, (int)ceil($total / $perPage));
        $page = max(1, min($page, $pages));
        $rows = array_slice($rows, ($page - 1) * $perPage, $perPage);
        foreach ($rows as &$row) {
            $row['subject_id'] = (int)$row['subject_id']; $row['assignment_id'] = (int)$row['assignment_id']; $row['placed'] = (bool)$row['placed'];
            $row['placements'] = $placements[$row['subject_id']] ?? [];
        }
        unset($row);
        return ['subjects' => $rows, 'counts' => $counts, 'versions' => $this->programVersions($programId), 'pagination' => ['page' => $page, 'per_page' => $perPage, 'total_records' => $total, 'total_pages' => $pages]];
    }

    /** Where the given subjects are placed in this program's curricula (every BCP version in read scope), keyed by subject id. */
    /** Every readable curriculum version of the program, with how many of its assigned subjects are placed in it. */
    public function programVersions(int $programId): array
    {
        $scope = CurriculumReadScope::sql('v');
        // Acad Faculty: archived (approved) versions stay listed, after the current ones and flagged so the page labels them Archived.
        $restricted = CurriculumReadScope::restricted(function_exists('current_user_id') ? current_user_id() : null);
        $stmt = $this->db->prepare("SELECT v.id version_id, c.curriculum_code, v.version_label, v.status, COUNT(DISTINCT a.subject_id) total
                FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id
                LEFT JOIN curriculum_version_subjects cvs ON cvs.curriculum_version_id=v.id
                LEFT JOIN program_subject_assignments a ON a.subject_id=cvs.subject_id AND a.academic_program_id=c.academic_program_id AND a.status='active'
                WHERE c.academic_program_id=?" . ($scope !== '' ? " AND $scope" : '') . '
                GROUP BY v.id, c.curriculum_code, v.version_label, v.status ORDER BY ' . ($restricted ? "(v.status = 'archived'), " : '') . 'c.curriculum_code, v.id DESC');
        $stmt->bind_param('i', $programId); $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        foreach ($rows as &$row) { $row['version_id'] = (int)$row['version_id']; $row['total'] = (int)$row['total']; $row['archived'] = $restricted && $row['status'] === 'archived'; unset($row['status']); }
        return $rows;
    }
    public function programPlacements(int $programId, array $subjectIds): array
    {
        $ids = array_values(array_unique(array_map('intval', $subjectIds)));
        if (!$ids) return [];
        $scope = CurriculumReadScope::sql('v');
        $stmt = $this->db->prepare('SELECT cvs.subject_id, c.id curriculum_id, c.curriculum_code, v.id version_id, v.version_label, cvs.year_level, cvs.semester
                FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id
                WHERE c.academic_program_id=? AND cvs.subject_id IN (' . implode(',', $ids) . ')' . ($scope !== '' ? " AND $scope" : '') . '
                ORDER BY c.curriculum_code, v.id DESC, cvs.year_level, cvs.semester, cvs.id');
        $stmt->bind_param('i', $programId); $stmt->execute();
        $out = [];
        foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) $out[(int)$row['subject_id']][] = $row;
        $stmt->close();
        return $out;
    }

    /** Subjects placed in any BCP version of the program with no active assignment (legacy data), one row per subject. */
    public function placedNotAssignedInProgram(int $programId): array
    {
        $scope = CurriculumReadScope::sql('v');
        $stmt = $this->db->prepare("SELECT s.id subject_id, s.subject_code, s.subject_title, s.units,
                    IF(s.archived_at IS NULL AND s.record_source IS NULL, s.status, 'inactive') subject_status
                FROM subjects s
                WHERE EXISTS (SELECT 1 FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id
                        WHERE cvs.subject_id=s.id AND c.academic_program_id=?" . ($scope !== '' ? " AND $scope" : '') . ")
                  AND NOT EXISTS (SELECT 1 FROM program_subject_assignments a WHERE a.academic_program_id=? AND a.subject_id=s.id AND a.status='active')
                ORDER BY s.subject_code, s.id");
        $stmt->bind_param('ii', $programId, $programId); $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        $used = $this->programPlacements($programId, array_column($rows, 'subject_id'));
        foreach ($rows as &$row) { $row['subject_id'] = (int)$row['subject_id']; $row['placements'] = $used[$row['subject_id']] ?? []; }
        return $rows;
    }

    /** Subjects placed in the version that have no active assignment to the program (read only; any version status). */
    public function placedNotAssigned(int $programId, int $versionId): array
    {
        $scope = CurriculumReadScope::sql('v');
        $sql = "SELECT s.id subject_id, s.subject_code, s.subject_title, s.units, s.status subject_status, cvs.year_level, cvs.semester
                FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id JOIN subjects s ON s.id=cvs.subject_id
                WHERE c.academic_program_id=? AND v.id=?" . ($scope !== '' ? " AND $scope" : '') . "
                  AND NOT EXISTS (SELECT 1 FROM program_subject_assignments a WHERE a.academic_program_id=c.academic_program_id AND a.subject_id=s.id AND a.status='active')
                ORDER BY cvs.year_level, cvs.semester, s.subject_code, s.id";
        $stmt = $this->db->prepare($sql); $stmt->bind_param('ii', $programId, $versionId); $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        foreach ($rows as &$row) $row['subject_id'] = (int)$row['subject_id'];
        return $rows;
    }

    /** Name, curriculum and status of a version (read only; used to label review findings). */
    public function versionInfo(int $versionId): ?array
    {
        $stmt = $this->db->prepare('SELECT v.id, v.version_label, v.status, c.curriculum_code FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.id=?');
        $stmt->bind_param('i', $versionId); $stmt->execute(); $row = $stmt->get_result()->fetch_assoc(); $stmt->close();
        return $row ?: null;
    }

    /** Every subject that is assigned to the program or placed in the selected version, with whether it is placed in ANY version of the program. */
    public function reviewRows(int $programId, int $versionId): array
    {
        $scope = CurriculumReadScope::sql('v');
        $any = 'EXISTS (SELECT 1 FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id WHERE cvs.subject_id=s.id AND c.academic_program_id=?' . ($scope !== '' ? " AND $scope" : '') . ')';
        $sql = "SELECT subject_id, subject_code, subject_title, subject_status, assigned, placed, placed_any FROM (
                  SELECT s.id subject_id, s.subject_code, s.subject_title, s.status subject_status, (a.id IS NOT NULL) assigned, " . $this->placedSql() . " placed, $any placed_any
                  FROM subjects s LEFT JOIN program_subject_assignments a ON a.subject_id=s.id AND a.academic_program_id=? AND a.status='active') t
                WHERE assigned=1 OR placed=1 ORDER BY subject_code, subject_id";
        // Placeholders in text order: placed (program, version), placed-anywhere (program), assignment join (program).
        $stmt = $this->db->prepare($sql); $stmt->bind_param('iiii', $programId, $versionId, $programId, $programId); $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        foreach ($rows as &$row) { $row['assigned'] = (bool)$row['assigned']; $row['placed'] = (bool)$row['placed']; $row['placed_any'] = (bool)$row['placed_any']; }
        return $rows;
    }

    public function coverage(int $programId, int $versionId = 0): array
    {
        $sql = 'SELECT COALESCE(SUM(assigned),0) assigned_count, COALESCE(SUM(placed),0) placed_count,
                       COALESCE(SUM(placed AND NOT assigned),0) placed_not_assigned, COALESCE(SUM(assigned AND NOT placed),0) assigned_not_placed,
                       COALESCE(SUM(placed AND NOT assigned AND subject_status = \'active\'),0) assignable_count
                FROM (' . $this->unionSql() . ') t WHERE assigned=1 OR placed=1';
        $stmt = $this->db->prepare($sql); $stmt->bind_param('iii', $programId, $versionId, $programId); $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc(); $stmt->close();
        return array_map('intval', $row);
    }

    public const COVERAGE_FILTERS = [
        '' => '1=1',
        'assigned' => 'assigned=1',
        'placed' => 'placed=1',
        'placed_not_assigned' => 'placed=1 AND assigned=0',
        'assigned_not_placed' => 'assigned=1 AND placed=0',
    ];

    /** The program's subjects: the union of assigned and placed, filtered, searched and paged on the server. */
    public function listCoverage(int $programId, array $query, string $filter, int $versionId = 0): array
    {
        $query = DomainValidator::listQuery($query);
        if (!array_key_exists($filter, self::COVERAGE_FILTERS)) throw new DomainValidationException('Invalid filter.');
        $search = $query['search'] ?? '';
        $perPage = $query['per_page'];
        $page = min(100000, $query['page']);
        $pattern = '%' . str_replace(['=', '%', '_'], ['==', '=%', '=_'], mb_strtolower($search, 'UTF-8')) . '%';
        $where = "(assigned=1 OR placed=1) AND (? = '' OR LOWER(subject_code) LIKE ? ESCAPE '=' OR LOWER(subject_title) LIKE ? ESCAPE '=') AND (" . self::COVERAGE_FILTERS[$filter] . ')';
        $base = ' FROM (' . $this->unionSql() . ') t WHERE ' . $where;
        $stmt = $this->db->prepare('SELECT COUNT(*) total, COALESCE(SUM(assigned),0) assigned_total' . $base);
        $stmt->bind_param('iiisss', $programId, $versionId, $programId, $search, $pattern, $pattern); $stmt->execute();
        $counts = $stmt->get_result()->fetch_assoc(); $stmt->close();
        $total = (int)$counts['total'];
        $offset = ($page - 1) * $perPage;
        $stmt = $this->db->prepare('SELECT subject_id, subject_code, subject_title, units, subject_status, assignment_id, assigned, placed' . $base . ' ORDER BY subject_code, subject_id LIMIT ? OFFSET ?');
        $stmt->bind_param('iiisssii', $programId, $versionId, $programId, $search, $pattern, $pattern, $perPage, $offset); $stmt->execute();
        $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        $byId = $this->placementsForSubjects($programId, $versionId, array_column($rows, 'subject_id'));
        // The CHED reference shows its courses as printed (printed code, title and units from the stored snapshot), not the internal CMO25- codes.
        $printed = [];
        if ($versionId > 0 && $rows && ($this->db->query('SELECT record_source FROM curriculum_versions WHERE id = ' . (int)$versionId)->fetch_row()[0] ?? null) !== null) {
            $in = implode(',', array_map('intval', array_column($rows, 'subject_id')));
            foreach ($this->db->query("SELECT cvs.subject_id, sn.subject_code_snapshot code, sn.subject_title_snapshot title, sn.units_snapshot units
                FROM curriculum_version_subjects cvs JOIN curriculum_version_subject_snapshots sn ON sn.curriculum_version_subject_id=cvs.id
                WHERE cvs.curriculum_version_id=" . (int)$versionId . " AND cvs.subject_id IN ($in)")->fetch_all(MYSQLI_ASSOC) as $p) $printed[(int)$p['subject_id']] = $p;
        }
        foreach ($rows as &$row) {
            if (isset($printed[(int)$row['subject_id']])) { $p = $printed[(int)$row['subject_id']]; $row['subject_code'] = $p['code']; $row['subject_title'] = $p['title']; $row['units'] = $p['units']; $row['printed_as_in_reference'] = true; }
            $row['subject_id'] = (int)$row['subject_id']; $row['assignment_id'] = $row['assignment_id'] === null ? null : (int)$row['assignment_id'];
            $row['assigned'] = (bool)$row['assigned']; $row['placed'] = (bool)$row['placed'];
            $row['placements'] = $byId[$row['subject_id']] ?? [];
        }
        unset($row);
        return ['assignments' => $rows, 'assigned_records' => (int)$counts['assigned_total'], 'pagination' => ['page' => $page, 'per_page' => $perPage, 'total_records' => $total, 'total_pages' => max(1, (int)ceil($total / $perPage))]];
    }

    /** Placements of the given subjects in the selected version (year and semester), in read scope, keyed by subject id. */
    public function placementsForSubjects(int $programId, int $versionId, array $subjectIds): array
    {
        $ids = array_values(array_unique(array_map('intval', $subjectIds)));
        if (!$ids) return [];
        $scope = CurriculumReadScope::sqlIncludingSample('v'); // the one selected version only (v.id=?), so the labelled CHED reference can show its terms
        $sql = 'SELECT cvs.subject_id, c.id curriculum_id, c.curriculum_code, v.id version_id, v.version_label, cvs.year_level, cvs.semester
                FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id
                WHERE c.academic_program_id=? AND v.id=? AND cvs.subject_id IN (' . implode(',', $ids) . ')' . ($scope !== '' ? " AND $scope" : '') . '
                ORDER BY c.curriculum_code, v.version_label, cvs.year_level, cvs.semester, cvs.id';
        $stmt = $this->db->prepare($sql); $stmt->bind_param('ii', $programId, $versionId); $stmt->execute();
        $out = [];
        foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) $out[(int)$row['subject_id']][] = $row;
        $stmt->close();
        return $out;
    }

    /** Where one subject is used: every program it is assigned to, and every curriculum term it is placed in (in read scope). */
    public function usage(int $subjectId): array
    {
        $stmt = $this->db->prepare("SELECT a.id assignment_id, p.id academic_program_id, p.program_code, p.program_name, p.status program_status, p.program_type FROM program_subject_assignments a JOIN academic_programs p ON p.id=a.academic_program_id WHERE a.subject_id=? AND a.status='active' ORDER BY p.program_code");
        $stmt->bind_param('i', $subjectId); $stmt->execute(); $assigned = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        $scope = CurriculumReadScope::sql('v');
        $sql = 'SELECT p.id academic_program_id, p.program_code, c.id curriculum_id, c.curriculum_code, v.id version_id, v.version_label, v.status version_status, cvs.year_level, cvs.semester
                FROM curriculum_version_subjects cvs JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id JOIN curricula c ON c.id=v.curriculum_id JOIN academic_programs p ON p.id=c.academic_program_id
                WHERE cvs.subject_id=?' . ($scope !== '' ? " AND $scope" : '') . ' ORDER BY p.program_code, c.curriculum_code, v.version_label, cvs.year_level, cvs.semester, cvs.id';
        $stmt = $this->db->prepare($sql); $stmt->bind_param('i', $subjectId); $stmt->execute(); $placed = $stmt->get_result()->fetch_all(MYSQLI_ASSOC); $stmt->close();
        return ['assigned' => $assigned, 'placements' => $placed];
    }

    public function reviewFacts(string $view, int $id): array
    {
        $contextColumn = $view === 'program' ? 'a.academic_program_id' : 'a.subject_id';
        $sql = "SELECT COUNT(*) assignment_count,
                       COALESCE(SUM(EXISTS(SELECT 1 FROM curriculum_version_subjects cvs
                           JOIN curriculum_versions v ON v.id=cvs.curriculum_version_id
                           JOIN curricula c ON c.id=v.curriculum_id
                           WHERE cvs.subject_id=a.subject_id AND c.academic_program_id=a.academic_program_id AND v.record_source IS NULL)),0) mapped_count
                FROM program_subject_assignments a WHERE a.status='active' AND $contextColumn=?";
        $stmt=$this->db->prepare($sql);$stmt->bind_param('i',$id);$stmt->execute();$facts=$stmt->get_result()->fetch_assoc();$stmt->close();
        $facts['assignment_count']=(int)$facts['assignment_count'];$facts['mapped_count']=(int)$facts['mapped_count'];
        $facts['unmapped_count']=$facts['assignment_count']-$facts['mapped_count'];
        return $facts;
    }

    public function assignment(int $id): ?array
    {
        $sql='SELECT a.id,a.status AS assignment_status,a.created_at,p.id academic_program_id,p.program_code,p.program_name,p.program_type,p.status program_status,s.id subject_id,s.subject_code,s.subject_title,s.units,s.status subject_status FROM program_subject_assignments a JOIN academic_programs p ON p.id=a.academic_program_id JOIN subjects s ON s.id=a.subject_id WHERE a.id=?';
        $stmt=$this->db->prepare($sql);$stmt->bind_param('i',$id);$stmt->execute();$row=$stmt->get_result()->fetch_assoc();$stmt->close();return $row ?: null;
    }
    public function placements(int $programId, int $subjectId): array
    {
        $sql='SELECT c.curriculum_code,curriculum_versions.version_label,curriculum_versions.effective_academic_year,cvs.year_level,cvs.semester FROM curriculum_version_subjects cvs JOIN curriculum_versions ON curriculum_versions.id=cvs.curriculum_version_id JOIN curricula c ON c.id=curriculum_versions.curriculum_id WHERE curriculum_versions.record_source IS NULL AND c.academic_program_id=? AND cvs.subject_id=? ORDER BY c.curriculum_code,curriculum_versions.version_label,cvs.year_level,cvs.semester';
        $stmt=$this->db->prepare($sql);$stmt->bind_param('ii',$programId,$subjectId);$stmt->execute();$rows=$stmt->get_result()->fetch_all(MYSQLI_ASSOC);$stmt->close();return $rows;
    }
    public function lockSubject(int $subjectId): void
    {
        $stmt=$this->db->prepare('SELECT id FROM subjects WHERE id=? FOR UPDATE');$stmt->bind_param('i',$subjectId);$stmt->execute();$stmt->get_result()->fetch_row();$stmt->close();
    }
    public function isAssigned(int $programId,int $subjectId): bool
    {
        $stmt=$this->db->prepare("SELECT id FROM program_subject_assignments WHERE academic_program_id=? AND subject_id=? AND status='active' LIMIT 1");$stmt->bind_param('ii',$programId,$subjectId);$stmt->execute();$found=(bool)$stmt->get_result()->fetch_row();$stmt->close();return $found;
    }
    public function activateOrCreate(int $programId,int $subjectId,int $actorId): int
    {
        $stmt=$this->db->prepare('SELECT id FROM program_subject_assignments WHERE academic_program_id=? AND subject_id=? LIMIT 1');$stmt->bind_param('ii',$programId,$subjectId);$stmt->execute();$old=$stmt->get_result()->fetch_assoc();$stmt->close();
        if($old){$id=(int)$old['id'];$update=$this->db->prepare("UPDATE program_subject_assignments SET status='active' WHERE id=?");$update->bind_param('i',$id);$update->execute();$update->close();return $id;}
        $stmt=$this->db->prepare("INSERT INTO program_subject_assignments (academic_program_id,subject_id,status,created_by) VALUES (?,?,'active',?)");$stmt->bind_param('iii',$programId,$subjectId,$actorId);$stmt->execute();$id=(int)$this->db->insert_id;$stmt->close();return $id;
    }
    public function archive(int $id): bool
    {
        $stmt=$this->db->prepare("UPDATE program_subject_assignments SET status='archived' WHERE id=? AND status='active'");$stmt->bind_param('i',$id);$stmt->execute();$changed=$stmt->affected_rows>0;$stmt->close();return $changed;
    }
    /** Active assignments of the given subjects, program code order. */
    public function assignedPrograms(array $subjectIds): array
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $subjectIds), static fn(int $id): bool => $id > 0)));
        if (!$ids) return [];
        $rows = $this->db->query("SELECT a.subject_id, p.id, p.program_code, p.program_name, p.status FROM program_subject_assignments a JOIN academic_programs p ON p.id=a.academic_program_id
            WHERE a.status='active' AND a.subject_id IN (" . implode(',', $ids) . ') ORDER BY p.program_code, p.id')->fetch_all(MYSQLI_ASSOC);
        $out = [];
        foreach ($rows as $r) $out[(int)$r['subject_id']][] = ['id' => (int)$r['id'], 'program_code' => $r['program_code'], 'program_name' => $r['program_name'], 'status' => $r['status']];
        return $out;
    }
}
