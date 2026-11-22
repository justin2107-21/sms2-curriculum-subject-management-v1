<?php
// CLI-only regression for the CHED CMO 25 s.2015 BSIT sample reference import.
//
//   CHED CMO 25 s.2015 sample - reference, not BCP data
//
// Part 1 (no database): no course data is hardcoded outside the source JSON and the importer's data file.
// Part 2 (database): needs a DISPOSABLE clone named sms_db_cmo25_* with migration 034 applied and the sample imported:
//   DB_NAME=sms_db_cmo25_x SMS_TEST_CONFIRM_DATABASE=sms_db_cmo25_x CSMS_CMO25_IMPORT_ACTOR=<super admin USERNAME, not an id> php tests/cmo25-sample-import.php
// It never runs against sms_db; it refuses any other schema name.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../shared/database_config.php';
require_once __DIR__ . '/../shared/ched_sample.php';
require_once __DIR__ . '/../modules/curriculum/validators/DomainExceptions.php';
require_once __DIR__ . '/../modules/curriculum/repositories/RepositoryQuery.php';
require_once __DIR__ . '/../modules/curriculum/services/CurriculumVersionEditPolicy.php';

$checks = 0;
function ok(bool $cond, string $label): void { global $checks; if (!$cond) { fwrite(STDERR, "FAIL: $label\n"); exit(1); } $checks++; }
$root = dirname(__DIR__);
$data = json_decode(file_get_contents($root . '/docs/source-data/ched-cmo25-2015-bsit-sample-map.json'), true, 512, JSON_THROW_ON_ERROR);
$courses = $data['courses'];

// ---- Part 1: no hardcoded CHED course data (requirement A) ----
$codes = array_column($courses, 'code');
$titles = [];
foreach ($courses as $c) foreach ([$c['title_list'] ?? null, $c['title_map'] ?? null] as $t) if ($t && strlen($t) > 24) $titles[$t] = true;
$scan = ['modules', 'js', 'shared', 'pages', 'dashboard', 'css', 'includes', 'auth', 'api'];
$hits = [];
foreach ($scan as $dir) {
    if (!is_dir("$root/$dir")) continue;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator("$root/$dir", FilesystemIterator::SKIP_DOTS));
    foreach ($it as $file) {
        if (!preg_match('/\.(php|js|cjs|html|css)$/i', $file->getFilename())) continue;
        $text = file_get_contents($file->getPathname());
        foreach ($codes as $code) if (preg_match('/(?<![A-Za-z0-9])' . preg_quote($code, '/') . '(?![A-Za-z0-9])/', $text)) $hits[] = $file->getPathname() . ' contains course code ' . $code;
        foreach (array_keys($titles) as $t) if (stripos($text, $t) !== false) $hits[] = $file->getPathname() . ' contains course title "' . $t . '"';
    }
}
ok($hits === [], 'No CMO course codes or titles outside the source JSON: ' . implode('; ', array_slice($hits, 0, 5)));
$importer = file_get_contents($root . '/database/seeds/import_cmo25_sample.php');
foreach ($codes as $code) ok(!preg_match('/(?<![A-Za-z0-9])' . preg_quote($code, '/') . '(?![A-Za-z0-9])/', $importer), "Importer does not contain $code");
ok(str_contains(file_get_contents($root . '/shared/ched_sample.php'), 'sample - reference, not BCP data'), 'Label constant present');

// Source JSON internal checks (no database): counts, unreadable cells excluded, inferred cells flagged.
$un = []; foreach ($data['unreadable'] as $u) { ok($u['imported'] === false, 'Unreadable cell flagged not imported'); $un[$u['course'] . ':' . $u['it']] = true; }
$cells = 0; $inferred = 0;
foreach ($courses as $c) foreach ($c['cells'] as $cell) {
    ok(!isset($un[$c['code'] . ':' . $cell['it']]), 'No unreadable cell in the importable set: ' . $c['code'] . ' ' . $cell['it']);
    ok(in_array($cell['level'], ['I', 'E', 'D'], true), 'Level is a printed CHED letter');
    $cells++; if ($cell['confidence'] === 'alphabet-inferred') { $inferred++; ok($cell['level'] === 'I', 'Inferred glyphs are only ever I'); }
}
ok($cells === 184 && $inferred === 13 && count($un) === 9, "Counts: $cells imported / $inferred inferred / " . count($un) . ' not imported');
ok($data['legend']['status'] === 'INTERPRETED' && $data['legend']['printed_in_cmo25'] === false, 'Legend is recorded as INTERPRETED');
echo "Part 1 passed ($checks checks).\n";

// ---- Part 2: database (disposable clone only) ----
$config = csms_database_config();
$name = $config['database'];
if (!preg_match('/^sms_db_cmo25_[a-z0-9_]+$/', $name) || getenv('SMS_TEST_CONFIRM_DATABASE') !== $name
    || !in_array($config['host'], ['localhost', '127.0.0.1'], true) || getenv('APP_ENV') === 'production') {
    echo "Part 2 skipped: set DB_NAME and SMS_TEST_CONFIRM_DATABASE to a disposable sms_db_cmo25_* clone.\n";
    echo "PASS: $checks checks (database part skipped)\n"; exit(0);
}
$db = csms_database_connect($config);
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0];
$fingerprint = static function () use ($db): string {
    $parts = [];
    foreach ([
        "SELECT id,subject_code,subject_title,units,status,archived_at FROM subjects WHERE record_source IS NULL ORDER BY id",
        "SELECT p.id,p.curriculum_version_id,p.subject_id,p.year_level,p.semester FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL ORDER BY p.id",
        "SELECT r.id,r.subject_id,r.required_subject_id FROM curriculum_subject_requirements r JOIN curriculum_versions v ON v.id=r.curriculum_version_id WHERE v.record_source IS NULL ORDER BY r.id",
        "SELECT id,version_label,status,version_role FROM curriculum_versions WHERE record_source IS NULL ORDER BY id",
    ] as $sql) $parts[] = sha1(json_encode($db->query($sql)->fetch_all(MYSQLI_NUM)));
    return implode('|', $parts);
};

$versions = $db->query("SELECT * FROM curriculum_versions WHERE record_source='" . CHED_SAMPLE_RECORD_SOURCE . "'")->fetch_all(MYSQLI_ASSOC);
ok(count($versions) === 1, 'Exactly one CHED sample version');
$v = $versions[0]; $vid = (int)$v['id'];
ok($v['version_role'] === 'reference' && $v['status'] === 'archived', 'Sample version is a reference, archived-style');
ok(str_contains($v['description'], CHED_SAMPLE_LABEL), 'Version description carries the label');
ok(strtoupper($v['source_sha256']) === strtoupper($data['source']['pdf_sha256']), 'Provenance: PDF SHA-256 recorded');

// Reference version cannot be edited as BCP data
ok(CurriculumVersionEditPolicy::isEditable($v) === false, 'Sample version is not editable');
$mysqli = $db; $threw = false;
try { (new CurriculumVersionEditPolicy($mysqli))->assertEditable($vid); } catch (DomainConflictException $e) { $threw = true; }
ok($threw, 'assertEditable refuses the sample version');

// BCP data unchanged, and importer idempotent (second run changes nothing)
$before = $fingerprint(); $counts = [];
foreach (['subjects', 'curriculum_versions', 'curriculum_version_subjects', 'curriculum_subject_requirements', 'curriculum_version_subject_outcomes', 'curriculum_version_course_learning_outcomes', 'curriculum_version_subject_snapshots'] as $t) $counts[$t] = (int)$one("SELECT COUNT(*) FROM $t");
$cmd = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg($root . '/database/seeds/import_cmo25_sample.php') . ' --confirm-database=' . escapeshellarg($name) . ' 2>&1';
exec($cmd, $out, $rc);
ok($rc === 0 && str_contains(implode("\n", $out), 'already imported'), 'Second importer run is a no-op: ' . implode(' ', $out));
foreach ($counts as $t => $n) ok((int)$one("SELECT COUNT(*) FROM $t") === $n, "Row count unchanged after re-run: $t");
ok($fingerprint() === $before, 'BCP-owned rows are unchanged');
ok((int)$one("SELECT COUNT(*) FROM subjects WHERE record_source IS NOT NULL") === 16, '16 reference-only subjects, all flagged');
ok((int)$one("SELECT COUNT(*) FROM subjects WHERE record_source IS NOT NULL AND status='inactive' AND archived_at IS NOT NULL") === 16, 'Flagged subjects are inactive and archived');
ok((int)$one("SELECT COUNT(*) FROM subjects WHERE record_source IS NOT NULL AND subject_code NOT LIKE 'CMO25-%'") === 0, 'Flagged subjects carry the CMO25- prefix');
ok((int)$one("SELECT COUNT(*) FROM subjects WHERE record_source IS NOT NULL AND description NOT LIKE '%" . $db->real_escape_string(CHED_SAMPLE_LABEL) . "%'") === 0, 'Every flagged subject carries the label');

// Importer refuses on a tampered source (checksum) or a wrong PDF SHA-256
$tmp = sys_get_temp_dir() . '/cmo25-' . bin2hex(random_bytes(6));
foreach (['database/seeds', 'shared', 'docs/source-data'] as $d) mkdir("$tmp/$d", 0777, true);
copy("$root/database/seeds/import_cmo25_sample.php", "$tmp/database/seeds/import_cmo25_sample.php");
foreach (['database_config.php', 'ched_sample.php'] as $f) copy("$root/shared/$f", "$tmp/shared/$f");
foreach (glob("$root/docs/source-data/ched-cmo25-2015-bsit*.json*") as $f) copy($f, "$tmp/docs/source-data/" . basename($f));
$run = static function () use ($tmp, $name): array { $o = []; exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg("$tmp/database/seeds/import_cmo25_sample.php") . ' --confirm-database=' . escapeshellarg($name) . ' 2>&1', $o, $rc); return [$rc, implode(' ', $o)]; };
[$rc, $msg] = $run(); ok($rc === 0, 'Untouched copy runs (no-op): ' . $msg);
// The actor must be named explicitly, whatever the number of super admins; the importer never picks one itself.
$superAdmins = (int)$one("SELECT COUNT(DISTINCT u.id) FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.is_active=1 AND r.name='super_admin'");
$actorBefore = getenv('CSMS_CMO25_IMPORT_ACTOR');
putenv('CSMS_CMO25_IMPORT_ACTOR');
[$rc, $msg] = $run(); ok($rc === 2 && str_contains($msg, 'is required'), "No actor named ($superAdmins active super admins here): refused: " . $msg);
putenv('CSMS_CMO25_IMPORT_ACTOR=csms_no_such_super_admin');
[$rc, $msg] = $run(); ok($rc === 2 && str_contains($msg, 'exactly one active super admin'), 'An unknown actor name is refused: ' . $msg);
putenv('CSMS_CMO25_IMPORT_ACTOR=' . $actorBefore);
$jsonCopy = "$tmp/docs/source-data/ched-cmo25-2015-bsit-sample-map.json";
file_put_contents($jsonCopy, str_replace('"level": "E"', '"level": "D"', file_get_contents($jsonCopy), $n));
[$rc, $msg] = $run(); ok($rc === 2 && str_contains($msg, 'checksum'), 'Tampered JSON is refused by checksum: ' . $msg);
$tampered = json_decode(file_get_contents("$root/docs/source-data/ched-cmo25-2015-bsit-sample-map.json"), true);
$tampered['source']['pdf_sha256'] = str_repeat('0', 64);
$text = json_encode($tampered, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
file_put_contents($jsonCopy, $text); file_put_contents($jsonCopy . '.sha256', hash('sha256', $text) . "\n");
[$rc, $msg] = $run(); ok($rc === 2 && str_contains($msg, 'PDF SHA-256'), 'Wrong PDF SHA-256 is refused: ' . $msg);
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($tmp, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST) as $f) $f->isDir() ? rmdir($f->getPathname()) : unlink($f->getPathname());
rmdir($tmp);
ok($fingerprint() === $before, 'Refused runs wrote nothing');

// Mappings: course level, printed letters, no unreadable cell, inferred note on exactly the inferred cells
$maps = $db->query("SELECT o.level,o.rationale,o.mapping_origin,c.outcome_code,s.subject_code_snapshot code FROM curriculum_version_subject_outcomes o
    JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id JOIN curriculum_outcome_catalog c ON c.id=o.outcome_id
    JOIN curriculum_version_subject_snapshots s ON s.curriculum_version_subject_id=p.id WHERE p.curriculum_version_id=$vid")->fetch_all(MYSQLI_ASSOC);
ok(count($maps) === 184, '184 mappings imported');
$byKey = []; foreach ($maps as $m) { $byKey[$m['code'] . ':' . $m['outcome_code']] = $m; ok($m['mapping_origin'] === 'ched_sample' && in_array($m['level'], ['I', 'E', 'D'], true), 'Mapping origin and level letter'); ok(str_contains($m['rationale'], CHED_SAMPLE_LABEL) && preg_match('/printed p\.\d+/', $m['rationale']) === 1, 'Rationale carries label and page'); }
foreach ($un as $key => $_) ok(!isset($byKey[$key]), "Unreadable cell $key is not imported");
$inf = 0; foreach ($maps as $m) if (str_contains($m['rationale'], CHED_SAMPLE_INFERRED_NOTE)) { $inf++; ok($m['level'] === 'I', 'Inferred note only on I'); }
ok($inf === 13, 'Exactly 13 mappings carry the inferred-glyph note');
foreach ($courses as $c) foreach ($c['cells'] as $cell) { $m = $byKey[$c['code'] . ':' . $cell['it']] ?? null; ok($m !== null && $m['level'] === $cell['level'], 'Level as printed: ' . $c['code'] . ' ' . $cell['it']); }
ok((int)$one("SELECT COUNT(*) FROM curriculum_version_clo_outcome_alignments a JOIN curriculum_version_subjects p ON p.id=a.curriculum_version_subject_id WHERE p.curriculum_version_id=$vid") === 0, 'Sample CLOs are not aligned to any outcome');
ok((int)$one("SELECT COUNT(*) FROM curriculum_version_course_learning_outcomes c JOIN curriculum_version_subjects p ON p.id=c.curriculum_version_subject_id WHERE p.curriculum_version_id=$vid AND c.origin='ched_sample'") === 70, '70 sample CLOs');
ok((int)$one("SELECT COUNT(*) FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id WHERE p.curriculum_version_id=$vid AND o.curriculum_version_subject_id IS NULL") === 0, 'Mappings hang on placements (course level)');

// Printed units (requirement B): totals and display come from the CHED snapshot, not BCP subjects.units
$expectedUnits = 0.0; foreach ($courses as $c) $expectedUnits += (float)($c['units_list'] ?? $c['units_map']);
ok(abs((float)$one("SELECT SUM(units_snapshot) FROM curriculum_version_subject_snapshots s JOIN curriculum_version_subjects p ON p.id=s.curriculum_version_subject_id WHERE p.curriculum_version_id=$vid") - $expectedUnits) < 0.001, 'Snapshot units total equals printed units');
$prac = $db->query("SELECT s.units_snapshot u FROM curriculum_version_subject_snapshots s JOIN curriculum_version_subjects p ON p.id=s.curriculum_version_subject_id WHERE p.curriculum_version_id=$vid AND s.subject_code_snapshot='" . $db->real_escape_string(array_column(array_filter($courses, fn($c) => $c['units_list'] !== null && $c['units_map'] !== null && (float)$c['units_list'] !== (float)$c['units_map']), 'code')[0]) . "'")->fetch_row()[0];
ok((float)$prac === 6.0, 'The course whose list and map units differ is stored as the printed list value (6)');
require_once __DIR__ . '/../modules/curriculum/services/CurriculumVersionService.php';
$totals = $db->prepare('SELECT COALESCE(SUM(COALESCE(sn.units_snapshot, s.units)), 0) FROM curriculum_version_subjects m JOIN subjects s ON s.id = m.subject_id JOIN curriculum_versions cv ON cv.id = m.curriculum_version_id LEFT JOIN curriculum_version_subject_snapshots sn ON sn.curriculum_version_subject_id = m.id AND cv.record_source IS NOT NULL WHERE m.curriculum_version_id = ?');
// Drift check inside a rolled-back transaction: a BCP edit to a reused subject must not change the reference totals.
$db->begin_transaction();
$reusedId = (int)$one("SELECT s.id FROM curriculum_version_subjects p JOIN subjects s ON s.id=p.subject_id WHERE p.curriculum_version_id=$vid AND s.record_source IS NULL LIMIT 1");
$db->query("UPDATE subjects SET units = 9 WHERE id = $reusedId");
$totals->bind_param('i', $vid); $totals->execute(); $total = (float)$totals->get_result()->fetch_row()[0];
$db->rollback();
ok(abs($total - $expectedUnits) < 0.001, "Reference total stays at printed $expectedUnits even if a reused BCP subject's units change");

// Prerequisites live only inside the reference version and match the printed codes
$expectedReq = 0; foreach ($courses as $c) $expectedReq += count($c['prerequisite_codes']);
ok((int)$one("SELECT COUNT(*) FROM curriculum_subject_requirements WHERE curriculum_version_id=$vid") === $expectedReq, 'Printed prerequisites imported');
ok((int)$one("SELECT COUNT(*) FROM curriculum_subject_requirements r JOIN curriculum_version_subjects a ON a.curriculum_version_id=r.curriculum_version_id AND a.subject_id=r.subject_id WHERE r.curriculum_version_id=$vid AND a.curriculum_version_id<>$vid") === 0, 'Requirements stay inside the reference version');

// Placements: printed terms only; Summer stored; unplaced stay NULL
$placed = (int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$vid AND year_level IS NOT NULL");
$expectedPlaced = count(array_filter($courses, fn($c) => $c['placement_printed'] !== null));
ok($placed === $expectedPlaced && $expectedPlaced === 25, "$placed of 30 courses placed (printed)");
ok((int)$one("SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id=$vid AND semester='Summer'") === 2, 'Two courses printed under Summer');

// Latest/active selection never picks the sample (requirement C)
ok((int)$one("SELECT COUNT(*) FROM curriculum_versions v JOIN curricula c ON c.id=v.curriculum_id WHERE v.id=$vid AND v.status='active'") === 0, 'Sample is never status active');
require_once __DIR__ . '/../modules/curriculum/services/CurriculumReadScope.php';
ok(str_contains(CurriculumReadScope::sql('v', null), 'v.record_source IS NULL'), 'BCP read scope excludes the sample');
ok(!str_contains(CurriculumReadScope::sqlIncludingSample('v', null), 'record_source'), 'Selector scope can include the sample');
echo "PASS: $checks checks\n";
