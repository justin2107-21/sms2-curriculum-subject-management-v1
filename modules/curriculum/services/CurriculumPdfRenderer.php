<?php

require_once __DIR__ . '/../../../shared/lib/fpdf/fpdf.php';
require_once __DIR__ . '/CurriculumDocument.php';

/**
 * PDF of the curriculum export: CurriculumDocument::model() of the SAME dataset as the CSV, drawn with the layout of the shared
 * HTML template (preview and Print): header with logo, info grid, bordered semester tables, optional sections, signatures.
 * No encryption here: protected exports put the PDF inside the AES-256 ZIP.
 * FPDF's core fonts are Windows-1252; text is mapped from UTF-8 and anything unmappable becomes "?" (never an exception).
 */
final class CurriculumPdfRenderer extends FPDF
{
    private array $d = [];
    private const CODE_BLUE = [33, 99, 197];   // --csms-code-blue (#2163c5)
    private const INK = [31, 41, 55];
    private const MUTED = [100, 116, 139];

    /** UTF-8 to Windows-1252 for core fonts. Common typography is mapped first, the rest through mbstring; unknown characters become "?". */
    public static function latin1(mixed $value): string
    {
        $s = (string)$value;
        if ($s === '') return '';
        // Invalid UTF-8 bytes become "?" instead of making the next steps fail.
        $previousSub = mb_substitute_character();
        mb_substitute_character(0x3F);
        $s = mb_convert_encoding($s, 'UTF-8', 'UTF-8');
        mb_substitute_character($previousSub);
        $s = strtr($s, [
            "\u{2010}" => '-', "\u{2011}" => '-', "\u{2012}" => '-', "\u{2212}" => '-', "\u{00A0}" => ' ', "\u{2009}" => ' ', "\u{202F}" => ' ',
            "\u{200B}" => '', "\u{FEFF}" => '', "\u{2192}" => '->', "\u{2190}" => '<-', "\u{2264}" => '<=', "\u{2265}" => '>=', "\u{00B7}" => "\u{00B7}",
        ]);
        // Replace control characters (keep nothing that could break the content stream).
        $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', ' ', $s) ?? '';
        $previous = mb_substitute_character();
        mb_substitute_character(0x3F);   // "?"
        try {
            $converted = mb_convert_encoding($s, 'Windows-1252', 'UTF-8');
        } finally {
            mb_substitute_character($previous);
        }
        return is_string($converted) ? $converted : '?';
    }

    private array $m = [];
    private const W = 174.0;        // A4 width minus 18 mm margins
    private const LINE = [148, 163, 184];
    private const HEAD_FILL = [241, 245, 249];

    public static function render(array $dataset): string
    {
        $pdf = new self('P', 'mm', 'A4');
        $pdf->d = $dataset;
        $pdf->m = CurriculumDocument::model($dataset);
        $pdf->SetCompression(true);
        $pdf->SetTitle(self::latin1('Curriculum Structure - ' . ($dataset['context']['curriculum_code'] ?? '') . ' ' . ($dataset['context']['version_label'] ?? '')));
        $pdf->SetAuthor('Curriculum & Subject Management System');
        $pdf->SetCreator('CSMS');
        $pdf->SetMargins(18, 16, 18);
        $pdf->SetAutoPageBreak(true, 18);
        $pdf->AliasNbPages();
        $pdf->AddPage();
        $pdf->body();
        return $pdf->Output('S');
    }

    public function Header(): void
    {
        if ($this->PageNo() === 1) return;
        $c = $this->d['context'] ?? [];
        $this->SetFont('Helvetica', '', 7.5);
        $this->SetTextColor(...self::MUTED);
        $this->Cell(0, 5, self::latin1(CurriculumDocument::SCHOOL . ' | ' . ($c['program_code'] ?? '') . ' | ' . ($c['curriculum_code'] ?? '') . ' | ' . ($c['version_label'] ?? '') . ' | ' . ($this->d['scope']['label'] ?? '')), 0, 1, 'L');
        $this->SetDrawColor(226, 232, 240);
        $this->Line(18, $this->GetY(), 192, $this->GetY());
        $this->Ln(3);
        $this->SetTextColor(...self::INK);
    }

    public function Footer(): void
    {
        $this->SetY(-12);
        $this->SetFont('Helvetica', '', 7.5);
        $this->SetTextColor(...self::MUTED);
        $this->Cell(0, 5, 'Page ' . $this->PageNo() . ' of {nb}', 0, 0, 'R');
    }

    private function body(): void
    {
        $m = $this->m;
        // Letterhead: logo on the left, school name and address to its right, centred as one group (as in the HTML template).
        $logoH = 15.0; $hasLogo = is_file(CurriculumDocument::LOGO_FILE); $logoW = $hasLogo ? $logoH * 220 / 237 : 0.0; $gap = $hasLogo ? 3.0 : 0.0;
        $school = self::latin1($m['school']); $address = self::latin1($m['address']);
        $this->SetFont('Helvetica', 'B', 13.5); $schoolW = $this->GetStringWidth($school);
        $this->SetFont('Helvetica', '', 8); $addressW = $this->GetStringWidth($address);
        $textW = max($schoolW, $addressW) + 1; $x0 = (210 - ($logoW + $gap + $textW)) / 2; $top = 12.0; $textH = 6.5 + 4.5;
        if ($hasLogo) $this->Image(CurriculumDocument::LOGO_FILE, $x0, $top, $logoW, $logoH);
        $this->SetXY($x0 + $logoW + $gap, $top + ($logoH - $textH) / 2);
        $this->SetTextColor(...self::INK);
        $this->SetFont('Helvetica', 'B', 13.5);
        $this->Cell($textW, 6.5, $school, 0, 2, 'L');
        $this->SetFont('Helvetica', '', 8);
        $this->SetTextColor(...self::MUTED);
        $this->Cell($textW, 4.5, $address, 0, 2, 'L');
        $this->SetXY(18, $top + max($logoH, $textH) + 5);
        $this->SetTextColor(...self::INK);
        $this->SetFont('Helvetica', 'B', 13);
        $spacing = 1.6;   // letter spacing in points (PDF Tc)
        $title = self::latin1($m['title']);
        $width = $this->GetStringWidth($title) + (strlen($title) - 1) * $spacing / $this->k;
        $this->SetX((210 - $width) / 2);
        $this->_out(sprintf('%.2F Tc', $spacing));
        $this->Cell($width, 7, $title, 0, 1, 'L');
        $this->_out('0 Tc');
        $this->SetFont('Helvetica', '', 10);
        $this->MultiCell(0, 5, self::latin1($m['program_name']), 0, 'C');
        $this->Ln(4);
        $this->infoGrid($m['info']);
        $this->Ln(5);

        if (!$m['years']) {
            $this->SetFont('Helvetica', 'I', 10);
            $this->Cell(0, 8, 'No mapped subjects were found for the selected export scope.', 0, 1);
        }
        foreach ($m['years'] as $year) {
            $first = $year['terms'][0] ?? null;
            $this->ensureSpace(9 + ($first ? min($this->termHeight($first), 40) : 0));
            $this->SetFont('Helvetica', 'B', 11);
            $this->SetTextColor(...self::INK);
            $this->Cell(0, 7, self::latin1($year['name']), 0, 1, 'L');
            $this->SetDrawColor(...self::INK);
            $this->Line(18, $this->GetY(), 192, $this->GetY());
            $this->Ln(2);
            foreach ($year['terms'] as $term) {
                // Keep a semester table on one page when it fits on a page at all (page-break-inside: avoid).
                $height = $this->termHeight($term);
                $this->ensureSpace($height <= $this->PageBreakTrigger - 30 ? $height : 24);
                $this->SetFont('Helvetica', 'B', 9.5);
                $this->Cell(0, 6, self::latin1($term['name']), 0, 1);
                $this->table([['Code', 28, 'L'], ['Subject title', 101, 'L'], ['Units', 17, 'R'], ['Type', 28, 'L']],
                    array_map(static fn(array $r): array => [$r['code'], $r['title'], $r['units'], $r['type']], $term['rows']), 8.5);
                $this->SetFont('Helvetica', 'B', 8.5);
                $this->Cell(0, 6, self::latin1('Total units: ' . $term['total']), 0, 1, 'R');
                $this->Ln(1.5);
            }
            $this->SetFont('Helvetica', 'B', 9.5);
            $this->Cell(0, 6, self::latin1('Year total: ' . $year['total']), 0, 1, 'R');
            $this->Ln(4);
        }

        if ($m['outcome_map'] !== null) {
            $map = $m['outcome_map'];
            $this->sectionHeading('Graduate outcome map');
            if (!$map['codes']) $this->note('No graduate outcome map is recorded for this curriculum version.');
            else {
                $cw = (self::W - 26) / count($map['codes']);
                $columns = [['Code', 26, 'L']];
                foreach ($map['codes'] as $code) $columns[] = [$code, $cw, 'C'];
                $this->table($columns, array_map(static fn(array $r): array => array_merge([$r['code']], $r['cells']), $map['rows']), 7.5, 4.5);
                $this->SetFont('Helvetica', '', 7.5);
                $this->SetTextColor(...self::MUTED);
                $this->MultiCell(0, 4.5, self::latin1($map['source']), 0, 'L');
                $this->SetTextColor(...self::INK);
            }
            $this->Ln(4);
        }
        if ($m['course_outcomes'] !== null) {
            $this->sectionHeading('Course outcomes');
            if (!$m['course_outcomes']) $this->note('No course outcomes are recorded for this scope.');
            else $this->table([['Code', 26, 'L'], ['CLO', 20, 'L'], ['Outcome', 128, 'L']], array_map(static function (array $c): array {
                $meta = array_filter([$c['aligned'] !== '' ? 'Aligned: ' . $c['aligned'] : '', $c['assessment'] !== '' ? 'Assessment: ' . $c['assessment'] : '']);
                return [$c['subject'], $c['clo'], $c['statement'] . ($meta ? "\n" . implode(" \u{00B7} ", $meta) : '')];
            }, $m['course_outcomes']), 8);
            $this->Ln(4);
        }

        // Footer of the document: totals, signatures, disclaimer, generation line.
        $this->ensureSpace(62);
        $this->SetDrawColor(...self::INK);
        $this->Line(18, $this->GetY(), 192, $this->GetY());
        $this->Ln(2);
        $this->SetFont('Helvetica', 'B', 10);
        $this->SetTextColor(...self::INK);
        $this->Cell(87, 7, 'Total subjects: ' . (int)$m['total_subjects'], 0, 0);
        $this->Cell(87, 7, self::latin1('Total units: ' . $m['total_units']), 0, 1, 'R');
        $this->Ln(10);
        $y = $this->GetY();
        foreach (['prepared' => 'Prepared by', 'approved' => 'Approved by'] as $i => $label) {
            $x = $i === 'prepared' ? 18 : 113;
            $s = $m['signatures'][$i] ?? null;
            $this->SetXY($x, $y);
            $this->SetFont('Helvetica', '', 8);
            $this->SetTextColor(...self::MUTED);
            $this->Cell(79, 4.5, $label, 0, 2);
            $this->SetFont('Helvetica', 'B', 10);
            $this->SetTextColor(...self::INK);
            $this->Cell(79, 9, $s ? self::latin1($s['name']) : '', 'B', 2, 'C', false);
            $this->SetFont('Helvetica', '', 8);
            $this->SetTextColor(...self::MUTED);
            $this->Cell(79, 5, self::latin1('Date: ' . ($s['date'] ?? '')), 0, 2, 'L');
        }
        $this->SetXY(18, $y + 24);
        $this->SetFont('Helvetica', '', 7);
        $this->MultiCell(0, 3.6, self::latin1($m['disclaimer']), 0, 'L');
        $this->Ln(1);
        $this->Cell(0, 4, self::latin1($m['generated']), 0, 1, 'L');
    }

    private function infoGrid(array $info): void
    {
        $this->SetDrawColor(...self::LINE);
        $this->SetFillColor(248, 250, 252);
        foreach (array_chunk($info, 2) as $pair) {
            $this->SetFont('Helvetica', '', 9);
            $h = 5.5 * max(array_map(fn(array $p): int => $this->lineCount(65, self::latin1($p[1])), $pair));
            $x = 18; $y = $this->GetY();
            foreach ([0, 1] as $i) {
                $this->Rect($x + $i * 87, $y, 87, $h + 1, 'DF');
                if (!isset($pair[$i])) continue;
                $this->SetXY($x + $i * 87, $y + .5);
                $this->SetFont('Helvetica', '', 7.5);
                $this->SetTextColor(...self::MUTED);
                $this->Cell(22, 5.5, self::latin1($pair[$i][0]), 0, 0);
                $this->SetFont('Helvetica', 'B', 9);
                $this->SetTextColor(...self::INK);
                $this->MultiCell(65, 5.5, self::latin1($pair[$i][1]), 0, 'L');
            }
            $this->SetXY($x, $y + $h + 1);
        }
    }

    private function sectionHeading(string $text): void
    {
        $this->ensureSpace(24);
        $this->SetFont('Helvetica', 'B', 11);
        $this->SetTextColor(...self::INK);
        $this->Cell(0, 7, self::latin1($text), 0, 1);
        $this->Ln(1);
    }

    private function note(string $text): void
    {
        $this->SetFont('Helvetica', 'I', 8.5);
        $this->SetTextColor(...self::MUTED);
        $this->Cell(0, 6, self::latin1($text), 0, 1);
        $this->SetTextColor(...self::INK);
    }

    private function termHeight(array $term): float
    {
        $this->SetFont('Helvetica', '', 8.5);
        $h = 6 + 6 + 6 + 1.5;
        foreach ($term['rows'] as $r) $h += $this->rowHeight([[$r['code'], 28], [$r['title'], 101], [$r['type'], 28]], 4.6);
        return $h;
    }

    private function rowHeight(array $cells, float $line): float
    {
        $lines = 1;
        foreach ($cells as [$text, $width]) {
            $cellLines = 0;
            foreach (explode("\n", self::latin1($text)) as $part) $cellLines += $this->lineCount($width, $part);
            $lines = max($lines, $cellLines);
        }
        return $line * $lines + 1.4;
    }

    /** Bordered table; the header row repeats after a page break. $columns: [label, width, align]. */
    private function table(array $columns, array $rows, float $size, float $line = 4.6): void
    {
        $head = function () use ($columns, $size): void {
            $this->SetFont('Helvetica', 'B', $size - .5);
            $this->SetFillColor(...self::HEAD_FILL);
            $this->SetDrawColor(...self::LINE);
            $this->SetTextColor(...self::INK);
            foreach ($columns as [$label, $width, $align]) $this->Cell($width, 6, self::latin1($label), 1, 0, $align === 'C' ? 'C' : $align, true);
            $this->Ln();
        };
        $head();
        foreach ($rows as $row) {
            $this->SetFont('Helvetica', '', $size);
            $cells = [];
            foreach ($columns as $i => [, $width]) $cells[] = [(string)($row[$i] ?? ''), $width];
            $h = $this->rowHeight($cells, $line);
            if ($this->GetY() + $h > $this->PageBreakTrigger) { $this->AddPage(); $head(); $this->SetFont('Helvetica', '', $size); }
            $x = 18; $y = $this->GetY();
            $this->SetDrawColor(...self::LINE);
            $this->SetTextColor(...self::INK);
            foreach ($columns as $i => [, $width, $align]) {
                $this->Rect($x, $y, $width, $h);
                $this->SetXY($x, $y + .7);
                $this->MultiCell($width, $line, self::latin1($cells[$i][0]), 0, $align);
                $x += $width;
            }
            $this->SetXY(18, $y + $h);
        }
    }

    private function ensureSpace(float $needed): void
    {
        if ($this->GetY() + $needed > $this->PageBreakTrigger) $this->AddPage();
    }

    /** Number of lines a text needs in a cell of the given width (FPDF tutorial algorithm, simplified for word wrap). */
    private function lineCount(float $width, string $text): int
    {
        $max = $width - 2 * $this->cMargin;
        $lines = 1; $current = 0.0;
        foreach (preg_split('/(\s+)/', $text, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY) as $token) {
            $w = $this->GetStringWidth($token);
            if ($current + $w > $max && $current > 0 && trim($token) !== '') { $lines++; $current = 0.0; }
            while ($w > $max) {   // a single very long word: break it
                $lines++; $w -= $max;
            }
            $current += $w;
        }
        return $lines;
    }
}
