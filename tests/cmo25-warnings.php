<?php
// CLI-only regression for the sequence warnings on the CHED CMO 25 s.2015 sample reference and on BCP versions.
//
//   CHED CMO 25 s.2015 sample - reference, not BCP data
//
// Disposable clone only (sms_db_cmo25_*) with migration 034 applied and the sample imported:
//   DB_NAME=sms_db_cmo25_x SMS_TEST_CONFIRM_DATABASE=sms_db_cmo25_x php tests/cmo25-warnings.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/database_config.php';
require_once __DIR__ . '/../shared/ched_sample.php';
$config = csms_database_config(); $name = $config['database'];
if (!preg_match('/^sms_db_cmo25_[a-z0-9_]+$/', $name) || getenv('SMS_TEST_CONFIRM_DATABASE') !== $name
    || !in_array($config['host'], ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') {
    fwrite(STDERR, "Refusing: use a disposable sms_db_cmo25_* clone and SMS_TEST_CONFIRM_DATABASE.\n"); exit(2);
}
$_SERVER['REQUEST_METHOD'] = 'GET';
$db = csms_database_connect($config);
require_once __DIR__ . '/../shared/audit.php';
require_once __DIR__ . '/../modules/curriculum/validators/DomainExceptions.php';
require_once __DIR__ . '/../modules/curriculum/services/CurriculumSubjectRequirementService.php';
require_once __DIR__ . '/../modules/curriculum/services/ComplianceValidationService.php';
$checks = 0;
function ok(bool $c, string $l): void { global $checks; if (!$c) { fwrite(STDERR, "FAIL: $l\n"); exit(1); } $checks++; }
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
$sampleId = (int)$one("SELECT id FROM curriculum_versions WHERE record_source='" . CHED_SAMPLE_RECORD_SOURCE . "'");
$bcpId = (int)$one("SELECT MIN(id) FROM curriculum_versions WHERE record_source IS NULL");
$service = new CurriculumSubjectRequirementService($db);

// ---- the reference ----
$ws = $service->workspace($sampleId);
ok(($ws['version']['sample'] ?? null) === CHED_SAMPLE_LABEL && $ws['version']['editable'] === false, 'Reference workspace says it is the labelled sample and read-only');
ok(count($ws['placements']) === 30 && count($ws['relationships']) === 27, 'Reference workspace: 30 placements, 27 prerequisites');
ok(count($ws['review']['sequencing']) === 0, 'Summer no longer produces sequencing warnings on the reference (' . count($ws['review']['sequencing']) . ' left)');
$unplaced = array_values(array_filter($ws['placements'], fn($p) => $p['year_level'] === null || $p['semester'] === null));
ok(count($unplaced) === 5, 'Five placements have no printed term');
$codes = array_column($unplaced, 'subject_code'); sort($codes);
ok($codes === ['HCI102', 'IPT102', 'SP102', 'WS101', 'WS102'], 'They are the five courses the CHED sample does not place: ' . implode(',', $codes));
ok(count($ws['review']['missing']) === 3, 'The three prerequisites that touch an unplaced course are the only "missing" findings');
$unplacedIds = array_map('intval', array_column($unplaced, 'subject_id'));
foreach ($ws['review']['missing'] as $e) ok(in_array((int)$e['subject_id'], $unplacedIds, true) || in_array((int)$e['required_subject_id'], $unplacedIds, true), 'Every "missing" finding involves an unplaced course');
ok(count($ws['review']['cycles']) === 0 && count($ws['review']['duplicates']) === 0, 'No cycles or duplicates');
$summer = array_values(array_filter($ws['placements'], fn($p) => $p['semester'] === 'Summer'));
ok(count($summer) === 2, 'Two Summer placements (IAS102, CAP101)');
foreach ($summer as $p) ok($p['period_position'] !== null, $p['subject_code'] . ' Summer has an order position');
$byCode = array_column($ws['placements'], null, 'subject_code');
ok($byCode['IAS101']['period_position'] < $byCode['IAS102']['period_position'] && $byCode['IAS102']['period_position'] < $byCode['SA101']['period_position'], '3rd Year 2nd Semester < Summer < 4th Year 1st Semester');
ok($byCode['CAP101']['period_position'] < $byCode['CAP102']['period_position'], 'CAP101 (3rd Year Summer) precedes CAP102 (4th Year 1st Semester)');

// ---- BCP version: unchanged behaviour ----
$bcp = $service->workspace($bcpId);
ok($bcp['version']['sample'] === null && $bcp['version']['editable'] === true, 'BCP version is editable and not labelled');
$bcpWarnings = count($bcp['review']['sequencing']) + count($bcp['review']['missing']) + count($bcp['review']['cycles']) + count($bcp['review']['duplicates']);
ok($bcpWarnings === 0 && count($bcp['relationships']) === 12, "BCP version shows $bcpWarnings warnings over " . count($bcp['relationships']) . ' prerequisites (expected 0 over 12)');

// ---- BCP validator still Met 4 / Not met 0 / Cannot determine 2 ----
$actor = (int)$one("SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE r.name='super_admin' AND u.is_active=1 ORDER BY u.id LIMIT 1");
$run = (new ComplianceValidationService($db))->run($bcpId, $actor);
$r = $run['run'] ?? $run;
ok((int)($r['passed_count'] ?? -1) === 4 && (int)($r['failed_count'] ?? -1) === 0 && (int)($r['not_evaluated_count'] ?? -1) === 2, 'BCP validator: Met ' . ($r['passed_count'] ?? '?') . ', Not met ' . ($r['failed_count'] ?? '?') . ', Cannot determine ' . ($r['not_evaluated_count'] ?? '?'));
echo "PASS: $checks checks\n";
