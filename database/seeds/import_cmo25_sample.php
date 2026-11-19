<?php
declare(strict_types=1);

/**
 * Imports the CHED CMO 25 s.2015 BSIT sample curriculum map as a labelled, read-only reference version.
 *
 *   CHED CMO 25 s.2015 sample - reference, not BCP data
 *
 * All course data comes from docs/source-data/ched-cmo25-2015-bsit-sample-map.json; nothing is hardcoded here.
 * Idempotent, one transaction, refuses on any source mismatch, never changes BCP-owned rows.
 *
 *   CSMS_CMO25_IMPORT_ACTOR=<existing super admin username> php database/seeds/import_cmo25_sample.php --confirm-database=<name>
 * Exit codes: 0 imported or already imported (no-op), 1 failed (rolled back), 2 blocked before any write.
 */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../../shared/database_config.php';
require_once __DIR__ . '/../../shared/ched_sample.php';

function cmo25_log(string $line): void { echo '[cmo25-import] ' . $line . PHP_EOL; }
function cmo25_block(string $why) { fwrite(STDERR, '[cmo25-import] BLOCKED: ' . $why . PHP_EOL); exit(2); }

$confirm = null;
foreach ($argv as $arg) if (str_starts_with($arg, '--confirm-database=')) $confirm = substr($arg, 19);
$config = csms_database_config();
if ($confirm === null || $confirm === '' || $confirm !== $config['database']) cmo25_block('--confirm-database must equal the configured database.');
$actorName = getenv('CSMS_CMO25_IMPORT_ACTOR');
if (!is_string($actorName) || trim($actorName) === '') cmo25_block('CSMS_CMO25_IMPORT_ACTOR (an existing super admin username) is required.');

$root = dirname(__DIR__, 2);
$jsonPath = $root . '/docs/source-data/ched-cmo25-2015-bsit-sample-map.json';
$sidecar = $jsonPath . '.sha256';
$earlierPath = $root . '/docs/source-data/ched-cmo25-2015-bsit.json';
$raw = @file_get_contents($jsonPath);
$expectedJsonSha = is_file($sidecar) ? strtolower(trim((string)file_get_contents($sidecar))) : '';
if ($raw === false || $expectedJsonSha === '') cmo25_block('Source JSON or its checksum file is missing.');
if (!hash_equals($expectedJsonSha, hash('sha256', str_replace("\r\n", "\n", $raw)))) cmo25_block('Source JSON checksum does not match; refusing to import.');
try { $data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR); $earlier = json_decode((string)file_get_contents($earlierPath), true, 512, JSON_THROW_ON_ERROR); }
catch (Throwable) { cmo25_block('Source JSON is not valid.'); }
$pdfSha = strtoupper((string)($data['source']['pdf_sha256'] ?? ''));
if ($pdfSha === '' || $pdfSha !== strtoupper((string)($earlier['source']['sha256'] ?? '')) || (int)($data['source']['pdf_pages'] ?? 0) !== 57) {
    cmo25_block('PDF SHA-256 in the source JSON does not match the protected CMO 25 package.');
}
$target = $data['target'] ?? [];
foreach (['program_code', 'version_label', 'record_source', 'subject_code_prefix', 'catalog_source_key'] as $k) if (($target[$k] ?? '') === '') cmo25_block('Source JSON target block is incomplete.');
if ($target['record_source'] !== CHED_SAMPLE_RECORD_SOURCE) cmo25_block('Source JSON record_source does not match the application constant.');
$courses = $data['courses'] ?? [];
$itColumns = $data['it_columns'] ?? [];
if (!$courses || count($itColumns) !== 13) cmo25_block('Source JSON has no courses or IT columns.');

$expected = ['placements' => count($courses), 'mappings' => 0, 'clos' => 0, 'requirements' => 0, 'units' => 0.0];
$codes = array_column($courses, 'code');
if (count($codes) !== count(array_unique($codes))) cmo25_block('Duplicate course codes in the source JSON.');
foreach ($courses as $c) {
    $expected['mappings'] += count($c['cells']);
    $expected['clos'] += count($c['learning_outcomes']);
    foreach ($c['prerequisite_codes'] as $req) {
        if (!in_array($req, $codes, true)) cmo25_block('A printed prerequisite refers to a course that is not in the source JSON.');
        $expected['requirements']++;
    }
    $expected['units'] += (float)($c['units_list'] ?? $c['units_map']);
}

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$db = null;
try {
    $db = csms_database_connect($config);
    if ($db->query('SELECT DATABASE()')->fetch_row()[0] !== $confirm) cmo25_block('Connected database does not match the confirmation.');
    $q = static function (string $sql, string $types = '', array $params = []) use ($db): array {
        $stmt = $db->prepare($sql);
        if ($types !== '') $stmt->bind_param($types, ...$params);
        $stmt->execute();
        $res = $stmt->get_result();
        $rows = $res ? $res->fetch_all(MYSQLI_ASSOC) : [];
        $stmt->close();
        return $rows;
    };
    $x = static function (string $sql, string $types = '', array $params = []) use ($db): int {
        $stmt = $db->prepare($sql);
        if ($types !== '') $stmt->bind_param($types, ...$params);
        $stmt->execute();
        $id = (int)$db->insert_id;
        $stmt->close();
        return $id;
    };

    // Preconditions: migration 034 and the protected outcome catalog (loaded by load_ched_bsit_outcomes.php).
    foreach ([['subjects', 'record_source'], ['curriculum_versions', 'record_source'], ['curriculum_version_subject_outcomes', 'level']] as [$t, $col]) {
        if (!$q('SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', 'ss', [$t, $col])) {
            cmo25_block("Migration 034 has not been applied ($t.$col is missing).");
        }
    }
    $catalog = [];
    foreach ($q('SELECT id, outcome_code, source_sha256 FROM curriculum_outcome_catalog WHERE source_key=? ORDER BY source_order', 's', [$target['catalog_source_key']]) as $r) {
        if (strtoupper($r['source_sha256']) !== $pdfSha) cmo25_block('Outcome catalog row was not loaded from this PDF.');
        $catalog[$r['outcome_code']] = (int)$r['id'];
    }
    if (array_keys($catalog) !== $itColumns) cmo25_block('The protected outcome catalog (IT01-IT13) is missing or differs; run database/seeds/load_ched_bsit_outcomes.php first.');

    // Authorization comes from RBAC role membership, never from users.role.
    $actor = $q('SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.username=? AND u.is_active=1 AND r.name=\'super_admin\'', 's', [trim($actorName)]);
    if (count($actor) !== 1) cmo25_block('CSMS_CMO25_IMPORT_ACTOR does not name exactly one active super admin account.');
    $actorId = (int)$actor[0]['id'];

    $curricula = $q('SELECT c.id FROM curricula c JOIN academic_programs p ON p.id=c.academic_program_id WHERE p.program_code=? AND c.archived_at IS NULL', 's', [$target['program_code']]);
    $override = getenv('CSMS_CMO25_TARGET_CURRICULUM');
    if ($override !== false && $override !== '') $curricula = $q('SELECT id FROM curricula WHERE curriculum_code=? AND archived_at IS NULL', 's', [$override]);
    if (count($curricula) !== 1) cmo25_block('Target curriculum is ambiguous; set CSMS_CMO25_TARGET_CURRICULUM to a curriculum code.');
    $curriculumId = (int)$curricula[0]['id'];

    $bcpCounts = static fn(): array => [
        'subjects' => (int)$q('SELECT COUNT(*) n FROM subjects WHERE record_source IS NULL')[0]['n'],
        'versions' => (int)$q('SELECT COUNT(*) n FROM curriculum_versions WHERE record_source IS NULL')[0]['n'],
        'placements' => (int)$q('SELECT COUNT(*) n FROM curriculum_version_subjects p JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL')[0]['n'],
        'requirements' => (int)$q('SELECT COUNT(*) n FROM curriculum_subject_requirements r JOIN curriculum_versions v ON v.id=r.curriculum_version_id WHERE v.record_source IS NULL')[0]['n'],
        'mappings' => (int)$q('SELECT COUNT(*) n FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id JOIN curriculum_versions v ON v.id=p.curriculum_version_id WHERE v.record_source IS NULL')[0]['n'],
    ];
    $stats = static function (int $versionId) use ($q): array {
        return [
            'placements' => (int)$q('SELECT COUNT(*) n FROM curriculum_version_subjects WHERE curriculum_version_id=?', 'i', [$versionId])[0]['n'],
            'mappings' => (int)$q('SELECT COUNT(*) n FROM curriculum_version_subject_outcomes o JOIN curriculum_version_subjects p ON p.id=o.curriculum_version_subject_id WHERE p.curriculum_version_id=? AND o.mapping_origin=\'ched_sample\'', 'i', [$versionId])[0]['n'],
            'clos' => (int)$q('SELECT COUNT(*) n FROM curriculum_version_course_learning_outcomes c JOIN curriculum_version_subjects p ON p.id=c.curriculum_version_subject_id WHERE p.curriculum_version_id=? AND c.origin=\'ched_sample\'', 'i', [$versionId])[0]['n'],
            'requirements' => (int)$q('SELECT COUNT(*) n FROM curriculum_subject_requirements WHERE curriculum_version_id=?', 'i', [$versionId])[0]['n'],
            'units' => (float)$q('SELECT COALESCE(SUM(s.units_snapshot),0) n FROM curriculum_version_subject_snapshots s JOIN curriculum_version_subjects p ON p.id=s.curriculum_version_subject_id WHERE p.curriculum_version_id=?', 'i', [$versionId])[0]['n'],
        ];
    };

    $db->begin_transaction();
    $existing = $q('SELECT id, source_sha256, version_role, status FROM curriculum_versions WHERE curriculum_id=? AND record_source=? FOR UPDATE', 'is', [$curriculumId, CHED_SAMPLE_RECORD_SOURCE]);
    if ($existing) {
        $have = $stats((int)$existing[0]['id']);
        $same = count($existing) === 1 && strtoupper((string)$existing[0]['source_sha256']) === $pdfSha && $existing[0]['version_role'] === 'reference'
            && $have['placements'] === $expected['placements'] && $have['mappings'] === $expected['mappings'] && $have['clos'] === $expected['clos']
            && $have['requirements'] === $expected['requirements'] && abs($have['units'] - $expected['units']) < 0.001;
        if (!$same) throw new RuntimeException('An existing CHED sample version differs from the source data; refusing to modify it.');
        $db->rollback();
        cmo25_log('already imported; nothing changed.');
        exit(0);
    }
    $before = $bcpCounts();

    $normalise = static fn(string $s): string => strtolower(trim(preg_replace('/\s+/', ' ', $s)));
    $ordinal = static fn(int $n): string => $n . (in_array($n % 100, [11, 12, 13], true) ? 'th' : ([1 => 'st', 2 => 'nd', 3 => 'rd'][$n % 10] ?? 'th'));
    $label = CHED_SAMPLE_LABEL;
    $description = $label . '. Source: ' . $data['source']['cmo_number'] . ', ' . $data['source']['cmo_series']
        . '; PDF SHA-256 ' . $pdfSha . '; course list printed pp.17-18, program of study pp.20-21, curriculum map pp.28-34. Not BCP data.';
    $versionId = $x("INSERT INTO curriculum_versions (curriculum_id, version_label, description, status, created_by, version_role, review_status, record_source, source_sha256)
                     VALUES (?, ?, ?, 'archived', ?, 'reference', 'not_started', ?, ?)", 'ississ', [$curriculumId, $target['version_label'], $description, $actorId, CHED_SAMPLE_RECORD_SOURCE, $pdfSha]);

    $reused = 0; $created = 0; $placementIds = []; $subjectIds = [];
    foreach ($courses as $c) {
        $title = (string)($c['title_list'] ?? $c['title_map']);
        $units = (float)($c['units_list'] ?? $c['units_map']);
        $ka = $c['knowledge_area_list'] ?? $c['knowledge_area_map'];
        $found = $q('SELECT id, subject_title FROM subjects WHERE subject_code=? AND record_source IS NULL', 's', [$c['code']]);
        if ($found && $normalise($found[0]['subject_title']) === $normalise($title)) {
            $subjectId = (int)$found[0]['id'];
            $reused++;
        } else {
            $storedCode = $target['subject_code_prefix'] . $c['code'];
            $own = $q('SELECT id FROM subjects WHERE subject_code=?', 's', [$storedCode]);
            if ($own) throw new RuntimeException('A reference-only subject code is already taken by another record.');
            $note = $label . '. Printed code ' . $c['code'] . ($ka ? ', knowledge area ' . $ka : '') . '.';
            $subjectId = $x("INSERT INTO subjects (subject_code, subject_title, description, units, status, created_by, archived_at, archived_by, archive_previous_status, record_source)
                             VALUES (?, ?, ?, ?, 'inactive', ?, UTC_TIMESTAMP(), ?, 'active', ?)", 'sssdiis', [$storedCode, $title, $note, $units, $actorId, $actorId, CHED_SAMPLE_RECORD_SOURCE]);
            $created++;
        }
        $subjectIds[$c['code']] = $subjectId;
        $pl = $c['placement_printed'] ?? null;
        $year = $pl ? $ordinal((int)$pl['year']) . ' Year' : null;
        $term = $pl ? (['1' => '1st Semester', '2' => '2nd Semester', 'summer' => 'Summer'][(string)$pl['term']] ?? throw new RuntimeException('Unknown printed term.')) : null;
        $required = ($c['list_section'] ?? 'professional') === 'elective' ? 0 : 1;
        $pid = $x('INSERT INTO curriculum_version_subjects (curriculum_version_id, subject_id, year_level, semester, is_required, created_by) VALUES (?,?,?,?,?,?)', 'iissii', [$versionId, $subjectId, $year, $term, $required, $actorId]);
        $placementIds[$c['code']] = $pid;
        $x("INSERT INTO curriculum_version_subject_snapshots (curriculum_version_subject_id, subject_code_snapshot, subject_title_snapshot, units_snapshot, description_snapshot, capture_method, snapshot_complete)
            VALUES (?, ?, ?, ?, ?, 'reference_capture', 1)", 'issds', [$pid, $c['code'], $title, $units, trim($label . ($c['note'] !== '' ? ' ' . $c['note'] : ''))]);
    }
    foreach ($courses as $c) {
        foreach ($c['prerequisite_codes'] as $req) {
            $x("INSERT INTO curriculum_subject_requirements (curriculum_version_id, subject_id, required_subject_id, requirement_type, created_by) VALUES (?,?,?,'prerequisite',?)",
                'iiii', [$versionId, $subjectIds[$c['code']], $subjectIds[$req], $actorId]);
        }
        foreach ($c['cells'] as $cell) {
            $rationale = $label . '. CHED CMO 25 s.2015 sample curriculum map, printed p.' . (int)$c['pages']['marks_read_on'] . '.'
                . ($cell['confidence'] === 'alphabet-inferred' ? ' ' . CHED_SAMPLE_INFERRED_NOTE : '');
            $x("INSERT INTO curriculum_version_subject_outcomes (curriculum_version_subject_id, outcome_id, rationale, level, mapping_origin, created_by) VALUES (?,?,?,?, 'ched_sample', ?)",
                'iissi', [$placementIds[$c['code']], $catalog[$cell['it']] ?? throw new RuntimeException('Unknown IT column.'), $rationale, $cell['level'], $actorId]);
        }
        foreach ($c['learning_outcomes'] as $i => $lo) {
            $x("INSERT INTO curriculum_version_course_learning_outcomes (curriculum_version_subject_id, clo_code, clo_statement, sequence_order, origin, created_by) VALUES (?,?,?,?, 'ched_sample', ?)",
                'issii', [$placementIds[$c['code']], $lo['lo'], $lo['text'], $i + 1, $actorId]);
        }
    }

    $have = $stats($versionId);
    if ($have['placements'] !== $expected['placements'] || $have['mappings'] !== $expected['mappings'] || $have['clos'] !== $expected['clos']
        || $have['requirements'] !== $expected['requirements'] || abs($have['units'] - $expected['units']) > 0.001) {
        throw new RuntimeException('Imported counts do not match the source data.');
    }
    if ($bcpCounts() !== $before) throw new RuntimeException('BCP-owned rows changed during the import; rolling back.');
    $db->commit();
    cmo25_log(sprintf('imported: version=%d courses=%d (reused subjects %d, reference-only %d) mappings=%d CLOs=%d prerequisites=%d units=%.1f',
        $versionId, $have['placements'], $reused, $created, $have['mappings'], $have['clos'], $have['requirements'], $have['units']));
    exit(0);
} catch (Throwable $e) {
    if ($db instanceof mysqli) { try { $db->rollback(); } catch (Throwable) {} }
    // No connection values, SQL or stack traces in the log line.
    fwrite(STDERR, '[cmo25-import] FAILED and rolled back: ' . ($e instanceof RuntimeException ? $e->getMessage() : 'database error ' . (int)$e->getCode()) . PHP_EOL);
    exit(1);
}
