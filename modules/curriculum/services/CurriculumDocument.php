<?php

/**
 * The curriculum document shared by the Export preview, Print and the PDF. model() turns the export dataset
 * (CurriculumExportService::dataset) into the document's sections; html() is the one HTML template (preview and print),
 * and CurriculumPdfRenderer draws the same model, section for section. Shared by every program, curriculum and version.
 */
final class CurriculumDocument
{
    public const SCHOOL = 'Bestlink College of the Philippines, Inc.';
    public const ADDRESS = '#1071 Brgy. Kaligayahan, Quirino Highway, Novaliches, Quezon City';
    public const TITLE = 'CURRICULUM STRUCTURE';
    public const LOGO_FILE = __DIR__ . '/../../../images/BCP_LOGO.png';
    public const TIMEZONE = 'Asia/Manila';

    /** The single derived status of a version (the context bar's precedence; a reference is never exported). */
    public static function statusLabel(array $context): string
    {
        $status = (string)($context['version_status'] ?? '');
        $review = (string)($context['version_review_status'] ?? '');
        return match (true) {
            $status === 'archived' => 'Archived',
            $review === 'approved' => 'Approved',
            $review === 'under_review' => 'In review',
            $review === 'returned' => 'Returned',
            $status === 'active' => 'Active',
            default => 'Draft',
        };
    }

    /**
     * Signature names from the review history (oldest first). Prepared by: the latest submission. Approved by: the approval
     * that followed it, shown only while the version is approved. Missing entries stay null (blank signature lines).
     */
    public static function signatures(array $events, string $reviewStatus): array
    {
        $prepared = null;
        $approved = null;
        foreach ($events as $event) {
            if (($event['action'] ?? '') === 'submit') { $prepared = $event; $approved = null; }
            elseif (($event['action'] ?? '') === 'approve') $approved = $event;
        }
        if ($reviewStatus !== 'approved') $approved = null;
        $sign = static fn(?array $e): ?array => $e && trim((string)$e['actor_name']) !== ''
            ? ['name' => trim((string)$e['actor_name']), 'date' => self::date($e['created_at'] ?? null)] : null;
        return ['prepared' => $sign($prepared), 'approved' => $sign($approved)];
    }

    public static function date(mixed $value): string
    {
        $time = $value ? strtotime((string)$value) : false;
        return $time ? date('M j, Y', $time) : '';
    }

    public static function generatedLabel(?DateTimeImmutable $at = null): string
    {
        $at = ($at ?? new DateTimeImmutable('now'))->setTimezone(new DateTimeZone(self::TIMEZONE));
        return $at->format('M j, Y g:i A') . ' (' . self::TIMEZONE . ')';
    }

    public static function units(mixed $value): string
    {
        return rtrim(rtrim(number_format((float)$value, 2, '.', ''), '0'), '.');
    }

    /** "CHED Memorandum Order No. 25, series of 2015" + "Section 6.3 - ..." -> "CHED CMO No. 25, s. 2015, Sec. 6.3 · SHA-256 AEB87088118D…" */
    public static function sourceLine(array $outcome): string
    {
        $document = preg_replace(['/\bMemorandum Order\b/i', '/,?\s+series of\s+/i'], ['CMO', ', s. '], (string)($outcome['document_code'] ?? '')) ?? '';
        $section = trim((string)(preg_split('/\s+[\x{2013}\x{2014}-]\s+/u', (string)($outcome['source_section'] ?? ''))[0] ?? ''));
        $section = preg_replace('/^Section\b/i', 'Sec.', $section) ?? $section;
        $hash = substr((string)($outcome['source_sha256'] ?? ''), 0, 12);
        return implode(', ', array_filter([trim($document), $section])) . ($hash !== '' ? " \u{00B7} SHA-256 " . $hash . "\u{2026}" : '');
    }

    /** The document's content. Optional sections are null unless their option is on. */
    public static function model(array $d): array
    {
        $c = $d['context'];
        $options = $d['options'] ?? [];
        $info = [['Program', (string)$c['program_code']], ['Curriculum', $c['curriculum_code'] . ' - ' . $c['curriculum_name']], ['Version', (string)$c['version_label']]];
        if (trim((string)($c['effective_academic_year'] ?? '')) !== '') $info[] = ['Effective AY', (string)$c['effective_academic_year']];
        $info[] = ['Status', self::statusLabel($c)];
        $info[] = ['Scope', (string)$d['scope']['label']];

        $years = [];
        foreach ($d['years'] as $year) {
            $terms = [];
            foreach ($year['semesters'] as $semester) {
                $terms[] = ['name' => (string)$semester['semester'], 'total' => self::units($semester['total_units']), 'rows' => array_map(static fn(array $s): array => [
                    'code' => (string)$s['subject_code'], 'title' => (string)$s['subject_title'], 'units' => self::units($s['units']),
                    'type' => (int)($s['is_required'] ?? 1) === 1 ? 'Required' : 'Optional', 'group' => (string)($s['elective_group'] ?? '')], $semester['subjects'])];
            }
            $years[] = ['name' => (string)$year['year_level'], 'total' => self::units($year['total_units']), 'terms' => $terms];
        }

        $inScope = [];
        foreach ($d['subjects'] as $subject) $inScope[(int)$subject['placement_id']] = (string)$subject['subject_code'];

        $outcomeMap = null;
        if (!empty($options['outcome_map'])) {
            $outcomes = $d['graduate_outcomes'] ?? [];
            $codes = array_map(static fn(array $o): string => (string)$o['outcome_code'], $outcomes);
            $levels = [];
            foreach ($outcomes as $outcome) foreach ($outcome['mappings'] as $m) {
                $levels[(int)$m['placement_id']][(string)$outcome['outcome_code']] = strtoupper(trim((string)($m['level'] ?? ''))) ?: "\u{2022}";
            }
            $rows = [];
            if ($codes) foreach ($inScope as $placementId => $code) {
                $rows[] = ['code' => $code, 'cells' => array_map(static fn(string $o): string => $levels[$placementId][$o] ?? '', $codes)];
            }
            $outcomeMap = ['codes' => $codes, 'rows' => $rows, 'source' => $outcomes ? self::sourceLine($outcomes[0]) : ''];
        }

        $courseOutcomes = null;
        if (!empty($options['course_outcomes'])) {
            $courseOutcomes = [];
            foreach ($d['course_learning_outcomes'] ?? [] as $clo) {
                if (($clo['record_state'] ?? '') === 'withdrawn' || !isset($inScope[(int)$clo['placement_id']])) continue;   // never print withdrawn CLOs
                $aligned = array_values(array_unique(array_map(static fn(array $a): string => (string)$a['outcome_code'],
                    array_filter($clo['alignments'] ?? [], static fn(array $a): bool => ($a['record_state'] ?? '') !== 'withdrawn'))));
                $plans = array_map(static fn(array $p): string => implode(' - ', array_filter([trim((string)$p['assessment_method']), trim((string)$p['planned_task'])])),
                    array_filter($clo['assessment_plans'] ?? [], static fn(array $p): bool => ($p['record_state'] ?? '') !== 'withdrawn'));
                $courseOutcomes[] = ['subject' => (string)$clo['subject_code'], 'clo' => (string)$clo['clo_code'], 'statement' => (string)$clo['clo_statement'],
                    'aligned' => implode(', ', $aligned), 'assessment' => implode('; ', array_filter($plans))];
            }
        }

        return [
            'school' => self::SCHOOL, 'address' => self::ADDRESS, 'title' => self::TITLE, 'program_name' => (string)$c['program_name'],
            'info' => $info, 'years' => $years,
            'total_subjects' => (int)$d['summary']['total_subjects'], 'total_units' => self::units($d['summary']['total_units']),
            'outcome_map' => $outcomeMap, 'course_outcomes' => $courseOutcomes,
            'signatures' => $d['signatures'] ?? ['prepared' => null, 'approved' => null],
            'disclaimer' => (string)$d['disclaimer'],
            'generated' => "Generated from CSMS \u{00B7} " . ($d['generated_label'] ?? self::generatedLabel()),
        ];
    }

    /** The one HTML template: the Export page preview and Print. $logoSrc is the logo URL relative to the page. */
    public static function html(array $dataset, string $logoSrc): string
    {
        $m = self::model($dataset);
        $e = static fn(mixed $v): string => htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
        $out = '<article class="export-sheet" aria-label="Curriculum document">'
            . '<header class="export-doc-head"><div class="export-doc-letterhead"><img class="export-doc-logo" src="' . $e($logoSrc) . '" alt="BCP logo" width="56" height="60"/>'
            . '<div class="export-doc-letterhead__text"><p class="export-doc-school">' . $e($m['school']) . '</p><p class="export-doc-address">' . $e($m['address']) . '</p></div></div>'
            . '<h1 class="export-doc-title">' . $e($m['title']) . '</h1><p class="export-doc-program">' . $e($m['program_name']) . '</p></header>'
            . '<dl class="export-doc-info">';
        foreach ($m['info'] as [$label, $value]) $out .= '<div><dt>' . $e($label) . '</dt><dd>' . $e($value) . '</dd></div>';
        $out .= '</dl>';
        if (!$m['years']) $out .= '<p class="export-doc-empty">No mapped subjects were found for the selected export scope.</p>';
        foreach ($m['years'] as $year) {
            $out .= '<section class="export-doc-year"><h2>' . $e($year['name']) . '</h2>';
            foreach ($year['terms'] as $term) {
                $out .= '<section class="export-doc-term"><h3>' . $e($term['name']) . '</h3><table class="export-doc-table"><colgroup><col class="c-code"/><col/><col class="c-units"/><col class="c-type"/></colgroup>'
                    . '<thead><tr><th scope="col">Code</th><th scope="col">Subject title</th><th scope="col" class="num">Units</th><th scope="col">Type</th></tr></thead><tbody>';
                foreach ($term['rows'] as $r) $out .= '<tr><td>' . $e($r['code']) . '</td><td>' . $e($r['title']) . '</td><td class="num">' . $e($r['units']) . '</td><td>' . $e($r['type']) . '</td></tr>';
                $out .= '</tbody></table><p class="export-doc-subtotal">Total units: <strong>' . $e($term['total']) . '</strong></p></section>';
            }
            $out .= '<p class="export-doc-yeartotal">Year total: <strong>' . $e($year['total']) . '</strong></p></section>';
        }
        if ($m['outcome_map'] !== null) {
            $map = $m['outcome_map'];
            $out .= '<section class="export-doc-extra export-doc-outcome-map"><h2>Graduate outcome map</h2>';
            if (!$map['codes']) $out .= '<p class="export-doc-note">No graduate outcome map is recorded for this curriculum version.</p>';
            else {
                $out .= '<table class="export-doc-table export-doc-map"><thead><tr><th scope="col">Code</th>';
                foreach ($map['codes'] as $code) $out .= '<th scope="col">' . $e($code) . '</th>';
                $out .= '</tr></thead><tbody>';
                foreach ($map['rows'] as $row) {
                    $out .= '<tr><th scope="row">' . $e($row['code']) . '</th>';
                    foreach ($row['cells'] as $cell) $out .= '<td>' . $e($cell) . '</td>';
                    $out .= '</tr>';
                }
                $out .= '</tbody></table><p class="export-doc-source">' . $e($map['source']) . '</p>';
            }
            $out .= '</section>';
        }
        if ($m['course_outcomes'] !== null) {
            $out .= '<section class="export-doc-extra export-doc-clos"><h2>Course outcomes</h2>';
            if (!$m['course_outcomes']) $out .= '<p class="export-doc-note">No course outcomes are recorded for this scope.</p>';
            else {
                $out .= '<table class="export-doc-table"><colgroup><col class="c-code"/><col class="c-clo"/><col/></colgroup><thead><tr><th scope="col">Code</th><th scope="col">CLO</th><th scope="col">Outcome</th></tr></thead><tbody>';
                foreach ($m['course_outcomes'] as $clo) {
                    $meta = array_filter([$clo['aligned'] !== '' ? 'Aligned: ' . $clo['aligned'] : '', $clo['assessment'] !== '' ? 'Assessment: ' . $clo['assessment'] : '']);
                    $out .= '<tr><td>' . $e($clo['subject']) . '</td><td>' . $e($clo['clo']) . '</td><td>' . $e($clo['statement']) . ($meta ? '<small>' . $e(implode(" \u{00B7} ", $meta)) . '</small>' : '') . '</td></tr>';
                }
                $out .= '</tbody></table>';
            }
            $out .= '</section>';
        }
        $out .= '<footer class="export-doc-foot"><p class="export-doc-totals"><span>Total subjects: <strong>' . (int)$m['total_subjects'] . '</strong></span><span>Total units: <strong>' . $e($m['total_units']) . '</strong></span></p><div class="export-doc-signatures">';
        foreach (['prepared' => 'Prepared by', 'approved' => 'Approved by'] as $key => $label) {
            $s = $m['signatures'][$key] ?? null;
            $out .= '<div class="export-doc-sign" data-sign="' . $key . '"><span class="export-doc-sign__label">' . $label . '</span><span class="export-doc-sign__name">' . ($s ? $e($s['name']) : '&nbsp;') . '</span>'
                . '<span class="export-doc-sign__date">Date: ' . ($s ? $e($s['date']) : '') . '</span></div>';
        }
        $out .= '</div><p class="export-doc-disclaimer">' . $e($m['disclaimer']) . '</p><p class="export-doc-generated">' . $e($m['generated']) . '</p></footer></article>';
        return $out;
    }
}
