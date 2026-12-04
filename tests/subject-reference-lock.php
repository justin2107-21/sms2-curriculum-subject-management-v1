<?php
// The CHED sample reference (curriculum_versions.record_source set) never locks BCP's own subjects; only BCP versions that cannot be
// edited (In review, Approved, Archived, a BCP reference) lock a subject's master details, for Edit and Archive alike. Wherever the
// sample is shown or exported it keeps the code, title and units of its placement snapshots, so editing the live subject leaves it as
// imported. CLI only. Run with DB_NAME=sms_db_uitest as the structure source: the test copies its table structure into a disposable
// schema, works there and drops it; no row is written to sms_db or sms_db_uitest.
//   DB_NAME=sms_db_uitest php tests/subject-reference-lock.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/db.php';
require_once __DIR__ . '/../modules/curriculum/services/SubjectService.php';
require_once __DIR__ . '/../modules/curriculum/services/ArchiveCenterService.php';
require_once __DIR__ . '/../modules/curriculum/repositories/SubjectRepository.php';
require_once __DIR__ . '/../modules/curriculum/repositories/CurriculumExportRepository.php';
if (!in_array(DB_HOST, ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') throw new RuntimeException('Local development only.');
if (DB_NAME === 'sms_db') throw new RuntimeException('Never run against sms_db; use DB_NAME=sms_db_uitest.');
$source = DB_NAME;
if (!preg_match('/^[A-Za-z0-9_]+$/D', $source)) throw new RuntimeException('Unsafe source schema');
echo "Structure source: $source\n";
$name = 'csms_reflock_test_' . bin2hex(random_bytes(8)); $created = false; $checks = 0;
function ok(bool $cond, string $label): void { global $checks; if (!$cond) throw new RuntimeException('FAILED: ' . $label); $checks++; }
function refused(callable $fn, string $label): string
{
    try { $fn(); } catch (DomainConflictException $e) { ok(true, $label); return $e->getMessage(); }
    throw new RuntimeException('FAILED (not refused): ' . $label);
}
try {
    $conn->query("CREATE DATABASE `$name`"); $created = true;
    foreach (array_column($conn->query('SHOW TABLES')->fetch_all(MYSQLI_NUM), 0) as $table) {
        if (!preg_match('/^[A-Za-z0-9_]+$/D', $table)) throw new RuntimeException('Unsafe table name');
        $conn->query("CREATE TABLE `$name`.`$table` LIKE `$source`.`$table`");
    }
    $conn->select_db($name);
    $q = static fn(string $sql) => $conn->query($sql);
    $q("INSERT INTO users(id,username,email,first_name,last_name,password_hash,role) VALUES(1,'reflock','reflock@example.invalid','Test','Only','unused','admin')");
    $q("INSERT INTO academic_programs(id,program_code,program_name,program_type) VALUES(1,'RP','Reference Program','Bachelor''s Degree')");
    $q("INSERT INTO curricula(id,curriculum_code,curriculum_name,academic_program_id) VALUES(1,'BCP','BCP Curriculum',1),(2,'CMO','CHED sample',1)");
    // 1 BCP draft (editable); 2 BCP approved (locks); 3 the CHED sample: archived reference with record_source, as the importer writes it.
    $q("INSERT INTO curriculum_versions(id,curriculum_id,version_label,status,review_status,version_role,baseline_version_id,record_source) VALUES
        (1,1,'DRAFT1','draft','not_started','unclassified',NULL,NULL),(2,1,'APPROVED2','active','approved','unclassified',NULL,NULL),
        (3,2,'CHED-SAMPLE','archived','not_started','reference',NULL,'ched_cmo25_2015_sample')");
    // S1 draft + sample (edit); S2 approved + sample (locked); S3 draft + sample (archive); S4 approved only (archive locked); S5 sample only.
    foreach ([1 => 'CC101', 2 => 'CC102', 3 => 'CC103', 4 => 'CC104', 5 => 'CC105'] as $id => $code)
        $q("INSERT INTO subjects(id,subject_code,subject_title,units,lecture_units,laboratory_units,status) VALUES($id,'$code','Title $code',3,2,1,'active')");
    $place = static function (int $version, int $subject, int $order) use ($q): int { $q("INSERT INTO curriculum_version_subjects(curriculum_version_id,subject_id,year_level,semester,sequence_order,is_required) VALUES($version,$subject,'1st Year','1st Semester',$order,1)"); return (int)$GLOBALS['conn']->insert_id; };
    foreach ([[1, 1], [1, 3], [2, 2], [2, 4]] as $i => [$v, $s]) $place($v, $s, $i + 1);
    foreach ([1, 2, 3, 5] as $s) {
        $pid = $place(3, $s, $s);
        $q("INSERT INTO curriculum_version_subject_snapshots(curriculum_version_subject_id,subject_code_snapshot,subject_title_snapshot,units_snapshot,lecture_units_snapshot,laboratory_units_snapshot,description_snapshot,capture_method,snapshot_complete)
            VALUES($pid,'CC10$s','Title CC10$s',3,2,1,'CHED sample','reference_capture',1)");
    }
    $service = new SubjectService($conn); $repo = new SubjectRepository($conn); $export = new CurriculumExportRepository($conn); $archives = new ArchiveCenterService($conn);
    $input = static fn(int $s, string $units) => ['subject_code' => "CC10$s", 'subject_title' => "Renamed CC10$s", 'units' => $units, 'lecture_units' => '4', 'laboratory_units' => '1', 'status' => 'active'];

    // 1. Draft BCP version + CHED sample: editable; "Used in" lists the sample marked Reference.
    $d = $service->detail(1, true);
    ok($d['editable'] === true && $d['reason_code'] === null, 'S1 (draft + sample) is editable');
    $refs = array_column($d['placements'], 'reference', 'version_label');
    ok(($refs['CHED-SAMPLE'] ?? null) === true && ($refs['DRAFT1'] ?? null) === false, 'Used in: sample listed and marked Reference, BCP draft not');
    $service->update(1, $input(1, '5'));
    ok((float)$repo->findById(1)['units'] === 5.0, 'S1 units edited to 5');

    // 2. The sample still shows the snapshot code, title and units; BCP versions show the live subject.
    $sample = array_column($repo->versionPlacements(3, ['search' => null, 'status' => null]), null, 'id');
    ok((float)$sample[1]['units'] === 3.0 && $sample[1]['subject_title'] === 'Title CC101', 'Subjects program view: sample keeps snapshot units and title');
    ok(count($repo->versionPlacements(3, ['search' => 'Title CC101', 'status' => null])) === 1 && count($repo->versionPlacements(3, ['search' => 'Renamed', 'status' => null])) === 0, 'program view search reads the snapshot');
    ok((float)$repo->versionTotals(3)['units'] === 12.0, 'program view totals: sample snapshot units (4 x 3)');
    $draft = array_column($repo->versionPlacements(1, ['search' => null, 'status' => null]), null, 'id');
    ok((float)$draft[1]['units'] === 5.0 && $draft[1]['subject_title'] === 'Renamed CC101', 'BCP draft shows the live subject');
    $ex = array_column($export->subjects(3), null, 'subject_id');
    ok((float)$ex[1]['units'] === 3.0 && $ex[1]['subject_title'] === 'Title CC101' && (float)$ex[1]['lecture_units'] === 2.0, 'Export: sample keeps snapshot units, title and lecture units');
    ok((float)$export->unitSummary(3)['total_units'] === 12.0 && (float)$export->unitSummary(1)['total_units'] === 8.0, 'Export totals: sample snapshot, BCP live (5 + 3)');
    ok((float)array_column($export->subjects(1), null, 'subject_id')[1]['units'] === 5.0, 'Export: BCP draft shows live units');
    $q("INSERT INTO curriculum_subject_requirements(curriculum_version_id,subject_id,required_subject_id,requirement_type) VALUES(3,2,1,'prerequisite'),(1,3,1,'prerequisite')");
    $req = $export->requirements(3)[0]; $bcpReq = $export->requirements(1)[0];
    ok($req['required_subject_title'] === 'Title CC101' && $req['subject_title'] === 'Title CC102' && $bcpReq['required_subject_title'] === 'Renamed CC101', 'Export requirements: sample snapshot titles, BCP live');

    // 3. Approved BCP version + sample: locked; the message names only the BCP version.
    $d = $service->detail(2, true);
    ok($d['editable'] === false && $d['reason_code'] === 'protected_version' && str_contains($d['reason_text'], 'APPROVED2') && !str_contains($d['reason_text'], 'CHED-SAMPLE'), 'S2 locked by APPROVED2 only');
    refused(fn() => $service->update(2, $input(2, '4')), 'S2 edit refused');
    ok((float)$repo->findById(2)['units'] === 3.0, 'S2 unchanged');
    ok($service->detail(5, true)['editable'] === true, 'S5 (sample only) is editable');

    // A subject the importer created for the sample (record_source on the subject, archived) is still not BCP data: refused.
    $q("INSERT INTO subjects(id,subject_code,subject_title,units,status,archived_at,archive_previous_status,record_source) VALUES(6,'CMO25-CC106','Sample only',3,'inactive',UTC_TIMESTAMP(),'active','ched_cmo25_2015_sample')");
    $place(3, 6, 6);
    ok($service->detail(6, true)['editable'] === false, 'CMO25- sample copy: not editable');
    refused(fn() => $service->update(6, ['subject_code' => 'CMO25-CC106', 'subject_title' => 'edited', 'units' => '3', 'status' => 'active']), 'CMO25- sample copy: edit refused');

    // 4. Archive follows the same rule.
    $archives->archive('subject', 3, 1);
    ok($repo->findById(3)['archived_at'] !== null, 'S3 (draft + sample) archived');
    refused(fn() => $archives->archive('subject', 4, 1), 'S4 (approved) archive refused');
    $archives->archive('subject', 5, 1);
    ok($repo->findById(5)['archived_at'] !== null, 'S5 (sample only) archived');
    ok((float)array_column($repo->versionPlacements(3, ['search' => null, 'status' => null]), null, 'id')[3]['units'] === 3.0, 'sample still lists the archived subject from its snapshot');
    echo "PASS: subject reference lock ($checks checks)\n";
} finally {
    if ($created) { $conn->select_db($source); $conn->query("DROP DATABASE IF EXISTS `$name`"); }
    echo 'Dropped disposable schema; database now: ' . $conn->query('SELECT DATABASE()')->fetch_row()[0] . "\n";
}
