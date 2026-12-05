<?php
// Curriculum Export document template (CurriculumDocument) and the PDF drawn from it. No database, no server.
// Run: php tests/curriculum-document.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../modules/curriculum/services/CurriculumPdfRenderer.php';
$checks = 0;
function ok(bool $cond, string $label): void { global $checks; if (!$cond) throw new RuntimeException('FAILED: ' . $label); $checks++; }

$subject = fn(int $id, string $code, string $title, int $required, string $year, string $sem) => ['placement_id' => $id, 'subject_id' => $id, 'subject_code' => $code, 'subject_title' => $title, 'units' => '3.00', 'is_required' => $required, 'year_level' => $year, 'semester' => $sem, 'placement_type' => 'Required'];
$subjects = [$subject(1, 'X1', 'One', 1, '1st Year', '1st Semester'), $subject(2, 'X2', 'Two', 0, '1st Year', '1st Semester'), $subject(3, 'X3', 'Three & <b>', 1, '2nd Year', '1st Semester')];
$outcome = fn(string $code, array $mappings) => ['outcome_code' => $code, 'outcome_text' => 'Outcome ' . $code, 'document_code' => 'CHED Memorandum Order No. 25, series of 2015', 'source_section' => "Section 6.3 \u{2013} Specific to the discipline (BSIT)", 'source_sha256' => 'AEB87088118DFFFFFFFF', 'mappings' => $mappings, 'coverage_status' => 'mapped'];
$clo = fn(int $placement, string $code, string $state, string $statement) => ['placement_id' => $placement, 'subject_code' => 'X' . $placement, 'subject_title' => 'S', 'clo_code' => $code, 'clo_statement' => $statement, 'record_state' => $state, 'review_state' => 'awaiting_review', 'sequence_order' => 1, 'origin' => 'user',
    'alignments' => [['outcome_code' => 'IT01', 'rationale' => 'r', 'record_state' => 'active', 'review_state' => 'x'], ['outcome_code' => 'IT09', 'rationale' => 'r', 'record_state' => 'withdrawn', 'review_state' => 'x']],
    'assessment_plans' => [['assessment_method' => 'Exam', 'planned_task' => 'Midterm', 'evidence_description' => '', 'performance_indicator' => '', 'rubric_or_standard' => '', 'record_state' => 'active', 'review_state' => 'x']]];
$events = [['action' => 'submit', 'created_at' => '2026-11-01 09:00:00', 'actor_name' => 'Old Submitter'], ['action' => 'return', 'created_at' => '2026-11-02 09:00:00', 'actor_name' => 'Rev One'],
    ['action' => 'submit', 'created_at' => '2026-11-03 09:00:00', 'actor_name' => 'Maria Santos'], ['action' => 'approve', 'created_at' => '2026-11-04 10:00:00', 'actor_name' => 'Jose Cruz']];
$dataset = fn(array $options = [], string $review = 'approved', array $ev = null) => [
    'context' => ['program_code' => 'BSIT', 'program_name' => 'Bachelor of Science in Information Technology', 'curriculum_code' => 'BSIT-2026', 'curriculum_name' => 'BSIT 2026', 'version_label' => 'V1', 'effective_academic_year' => '2026-2027', 'version_status' => 'draft', 'version_review_status' => $review],
    'scope' => ['label' => 'Entire Curriculum'], 'summary' => ['total_subjects' => 3, 'total_units' => '9.00'], 'subjects' => $subjects,
    'years' => [['year_level' => '1st Year', 'total_units' => '6.00', 'semesters' => [['semester' => '1st Semester', 'total_units' => '6.00', 'subjects' => [$subjects[0], $subjects[1]]]]],
                ['year_level' => '2nd Year', 'total_units' => '3.00', 'semesters' => [['semester' => '1st Semester', 'total_units' => '3.00', 'subjects' => [$subjects[2]]]]]],
    'graduate_outcomes' => [$outcome('IT01', [['placement_id' => 1, 'level' => 'I'], ['placement_id' => 3, 'level' => 'D']]), $outcome('IT02', [['placement_id' => 2, 'level' => 'E']])],
    'course_learning_outcomes' => [$clo(1, 'CLO1', 'active', 'Explain computing basics'), $clo(1, 'CLO2', 'withdrawn', 'WITHDRAWN-STATEMENT')],
    'options' => $options + ['outcome_map' => false, 'course_outcomes' => false],
    'signatures' => CurriculumDocument::signatures($ev ?? $events, $review),
    'generated_label' => 'Dec 5, 2026 9:00 AM (Asia/Manila)', 'disclaimer' => 'Generated from stored curriculum data.',
];

// ---- Template sections ----
$html = CurriculumDocument::html($dataset(), '../../../images/BCP_LOGO.png');
ok(str_contains($html, 'class="export-sheet"') && str_contains($html, 'src="../../../images/BCP_LOGO.png"') && is_file(CurriculumDocument::LOGO_FILE), 'Header: the existing BCP logo asset');
ok(str_contains($html, 'Bestlink College of the Philippines, Inc.') && str_contains($html, '#1071 Brgy. Kaligayahan, Quirino Highway, Novaliches, Quezon City') && str_contains($html, '>CURRICULUM STRUCTURE</h1>') && str_contains($html, 'Bachelor of Science in Information Technology'), 'Header: school, address, title and full program name');
foreach (['Program', 'Curriculum', 'Version', 'Effective AY', 'Status', 'Scope'] as $label) ok(str_contains($html, '<dt>' . $label . '</dt>'), "Info grid: $label");
ok(str_contains($html, '<dt>Status</dt><dd>Approved</dd>') && str_contains($html, '<dd>Entire Curriculum</dd>'), 'Info grid: one derived status and the scope');
ok(!str_contains(CurriculumDocument::html(array_replace_recursive($dataset(), ['context' => ['effective_academic_year' => null]]), 'x'), 'Effective AY'), 'Effective AY only when stored');
ok(substr_count($html, '<th scope="col">Code</th><th scope="col">Subject title</th><th scope="col" class="num">Units</th><th scope="col">Type</th>') === 2, 'One bordered table per semester with Code, Subject title, Units, Type');
ok(str_contains($html, '<td>Required</td>') && str_contains($html, '<td>Optional</td>') && str_contains($html, '<td class="num">3</td>'), 'Type is Required / Optional; units right-aligned');
ok(str_contains($html, 'Total units: <strong>6</strong>') && str_contains($html, 'Year total: <strong>6</strong>') && str_contains($html, 'Year total: <strong>3</strong>'), 'Semester and year totals');
ok(str_contains($html, 'Total subjects: <strong>3</strong>') && str_contains($html, 'Total units: <strong>9</strong>'), 'Footer totals');
ok(str_contains($html, 'Three &amp; &lt;b&gt;') && !str_contains($html, '<b>'), 'Text is escaped');
ok(str_contains($html, 'Generated from CSMS · Dec 5, 2026 9:00 AM (Asia/Manila)') && str_contains($html, 'Generated from stored curriculum data.'), 'Disclaimer and generation line (Asia/Manila)');
$css = file_get_contents(__DIR__ . '/../modules/curriculum/assets/curriculum-export.css');
ok(preg_match('/\.export-doc-term \{[^}]*page-break-inside: avoid/', $css) === 1 && preg_match('/\.export-sheet \{[^}]*max-width: 820px/s', $css) === 1, 'CSS: no page break inside a semester table; sheet max-width 820px');

// ---- Optional sections: off by default ----
ok(!str_contains($html, 'export-doc-outcome-map') && !str_contains($html, 'export-doc-clos') && !str_contains($html, 'CLO1'), 'Outcome map and course outcomes are off by default');
$full = CurriculumDocument::html($dataset(['outcome_map' => true, 'course_outcomes' => true]), 'x');
ok(substr_count($full, 'export-doc-map') === 1 && str_contains($full, '<th scope="col">IT01</th><th scope="col">IT02</th>'), 'Outcome map: ONE table, outcomes as columns');
ok(str_contains($full, '<tr><th scope="row">X1</th><td>I</td><td></td></tr>') && str_contains($full, '<tr><th scope="row">X2</th><td></td><td>E</td></tr>') && str_contains($full, '<tr><th scope="row">X3</th><td>D</td><td></td></tr>'), 'Outcome map: subject codes × outcomes with I / E / D or blank');
ok(str_contains($full, 'CHED CMO No. 25, s. 2015, Sec. 6.3 · SHA-256 AEB87088118D…') && !str_contains($full, 'Outcome IT01'), 'Outcome map: one source line, no per-outcome blocks');
ok(str_contains($full, 'CLO1') && str_contains($full, 'Explain computing basics') && str_contains($full, 'Aligned: IT01') && str_contains($full, 'Assessment: Exam - Midterm'), 'Course outcomes: compact rows');
ok(!str_contains($full, 'CLO2') && !str_contains($full, 'WITHDRAWN-STATEMENT') && !str_contains($full, 'IT09'), 'Withdrawn CLOs (and withdrawn alignments) are never printed');

// ---- Signatures from the review history ----
$sig = $dataset()['signatures'];
ok($sig['prepared'] === ['name' => 'Maria Santos', 'date' => 'Nov 3, 2026'] && $sig['approved'] === ['name' => 'Jose Cruz', 'date' => 'Nov 4, 2026'], 'Prepared by = latest submitter, Approved by = approver (names and dates from the review history)');
ok(str_contains($html, '<span class="export-doc-sign__label">Prepared by</span><span class="export-doc-sign__name">Maria Santos</span><span class="export-doc-sign__date">Date: Nov 3, 2026</span>'), 'Signature block shows the submitter');
ok(str_contains($html, '<span class="export-doc-sign__label">Approved by</span><span class="export-doc-sign__name">Jose Cruz</span>'), 'Signature block shows the approver');
$draft = CurriculumDocument::html($dataset([], 'not_started', []), 'x');
ok(str_contains($draft, 'Prepared by</span><span class="export-doc-sign__name">&nbsp;</span><span class="export-doc-sign__date">Date: </span>') && str_contains($draft, 'Approved by</span><span class="export-doc-sign__name">&nbsp;</span>') && str_contains($draft, '<dd>Draft</dd>'), 'No review history: blank signature lines with their labels');
ok(CurriculumDocument::signatures($events, 'under_review')['approved'] === null && CurriculumDocument::signatures(array_merge($events, [['action' => 'submit', 'created_at' => '2026-11-05', 'actor_name' => 'New Sub']]), 'approved')['approved'] === null, 'No approver unless the version is approved after its latest submission');
ok(CurriculumDocument::statusLabel(['version_status' => 'active', 'version_review_status' => 'under_review']) === 'In review' && CurriculumDocument::statusLabel(['version_status' => 'archived', 'version_review_status' => 'approved']) === 'Archived' && CurriculumDocument::statusLabel(['version_status' => 'draft', 'version_review_status' => 'returned']) === 'Returned', 'Single derived status (archived > approved > in review > returned > active > draft)');

// ---- PDF: same sections, same options ----
$text = static function (string $pdf): string { $out = ''; if (preg_match_all('/stream\r?\n(.*?)\r?\nendstream/s', $pdf, $m)) foreach ($m[1] as $s) { $x = @gzuncompress($s); $out .= $x === false ? '' : $x; } return preg_replace('/\\\\([()\\\\])/', '$1', $out); };
$pdf = CurriculumPdfRenderer::render($dataset());
$t = $text($pdf);
ok(str_starts_with($pdf, '%PDF-') && str_contains($pdf, '/Subtype /Image'), 'PDF is valid and carries the logo image');
foreach (['Bestlink College of the Philippines, Inc.', 'CURRICULUM STRUCTURE', 'Effective AY', 'Approved', 'Total units: 6', 'Year total: 3', 'Total subjects: 3', 'Total units: 9', 'Prepared by', 'Maria Santos', 'Jose Cruz', 'Generated from CSMS'] as $s) ok(str_contains($t, CurriculumPdfRenderer::latin1($s)), "PDF: $s");
ok(!str_contains($t, 'Graduate outcome map') && !str_contains($t, 'CLO1'), 'PDF: optional sections off by default');
$t = $text(CurriculumPdfRenderer::render($dataset(['outcome_map' => true, 'course_outcomes' => true])));
ok(str_contains($t, 'Graduate outcome map') && str_contains($t, '(IT02)') && str_contains($t, 'CLO1') && !str_contains($t, 'WITHDRAWN-STATEMENT') && !str_contains($t, 'CLO2'), 'PDF: options add the outcome map and course outcomes; withdrawn CLOs excluded');
echo "PASS: $checks curriculum document checks\n";
