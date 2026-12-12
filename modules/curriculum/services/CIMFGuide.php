<?php

/**
 * Answers "how does CSMS work" questions by quoting the system's Page Guide. Nothing is generated: either a passage of the
 * guide matches the question well enough, or the answer is that the guide does not cover it.
 */
final class CIMFGuide
{
    public const NOT_COVERED = 'The system guide does not cover this.';
    public const FILE = '/docs/CSMS-SMS2_Page_Guide_Taglish.md';
    private const MIN_COVERAGE = 0.65;

    private const STOP = ['a', 'an', 'and', 'any', 'are', 'about', 'at', 'be', 'by', 'can', 'could', 'csms', 'do', 'does', 'for', 'from', 'happen', 'happens', 'has', 'have', 'how', 'i', 'in', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'please', 'should', 'system', 'tell', 'that', 'the', 'there', 'this', 'to', 'us', 'use', 'used', 'was', 'we', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with', 'work', 'works', 'you', 'button', 'module', 'page', 'mean', 'means', 'explain', 'someone', 'one'];

    /** Guide section => page the "Open" link goes to. */
    private const PAGES = [
        'Dashboard' => 'dashboard/dashboard.php', 'Academic Programs' => 'modules/curriculum/pages/academic_programs.php',
        'Subjects' => 'modules/curriculum/pages/academic_program_assignment.php', 'Curriculum Builder' => 'modules/curriculum/pages/curriculum_builder.php',
        'Subject Mapping' => 'modules/curriculum/pages/subject_mapping.php', 'Pre-requisite' => 'modules/curriculum/pages/prerequisite_configuration.php',
        'Electives' => 'modules/curriculum/pages/electives_manager.php', 'Assignment' => 'modules/curriculum/pages/academic_program_assignment.php',
        'History' => 'modules/curriculum/pages/subject_history_view.php', 'Compare Curriculum' => 'modules/curriculum/pages/curriculum_history_view.php',
        'Equivalency' => 'modules/curriculum/pages/subject_equivalency.php', 'Grade Weighting' => 'modules/curriculum/pages/grade_weighting_setup.php',
        'Compliance' => 'modules/curriculum/pages/compliance_validator.php', 'Export' => 'modules/curriculum/pages/curriculum_export.php',
        'Users' => 'admin/users.php', 'Permissions' => 'admin/permissions.php', 'Audit' => 'admin/audit_logs.php',
        'Account' => 'dashboard/account.php',
    ];

    public function __construct(private ?string $path = null)
    {
        $this->path ??= dirname(__DIR__, 3) . self::FILE;
    }

    /** @return array<int,array{section:string,text:string}> quotable passages */
    public function passages(): array
    {
        if (!is_file($this->path)) return [];
        $out = [];
        $section = '';
        $skip = false;
        $open = null;
        $group = '';
        $flush = static function () use (&$open, &$out): void {
            if ($open !== null) $out[] = $open;
            $open = null;
        };
        foreach (preg_split('/\r?\n/', (string)file_get_contents($this->path)) ?: [] as $line) {
            if (preg_match('/^#{2,4}\s+(.*)$/', $line, $m)) {
                $flush();
                $section = trim((string)preg_replace('/^\d+\.\s*/', '', $m[1]));
                $group = '';
                // Developer-only parts of the guide are never quoted.
                $skip = (bool)preg_match('/Main folders|Paano gumagana ang isang page|mag-demo|na-cover|hindi ma-verify|wala sa sidebar|Iba pang page/i', $section);
                continue;
            }
            if ($skip || trim($line) === '') continue;
            if (preg_match('/^- \*\*(Mga files|Saan galing ang data|Konektado sa)/', $line)) { $flush(); continue; }
            if (preg_match('/^\|\s*(.+?)\s*\|\s*$/', $line)) {
                $flush();
                $cells = array_map('trim', explode('|', trim($line, "| \t")));
                if (preg_match('/^-+$/', $cells[0]) || in_array($cells[0], ['Folder', 'Role', 'Module'], true)) continue;
                $out[] = ['section' => $section, 'text' => count($cells) === 3 ? $cells[0] . ': pwede - ' . $cells[1] . '; hindi pwede - ' . $cells[2] : implode(': ', $cells)];
                continue;
            }
            // A question keeps its indented answer lines.
            if (preg_match('/^\s*-\s+\*[^*].*\?\*\s*$/', $line) || preg_match('/^\d+\.\s+\*\*.*\*\*\s*$/', $line)) { $flush(); $open = ['section' => $section, 'text' => $line]; continue; }
            if ($open !== null && preg_match('/^\s{3,}-\s+/', $line)) { $open['text'] .= ' ' . $line; continue; }
            $flush();
            // "- **Ano ang pwede mong gawin:**" opens a group of items (the page's steps); "- **Ano ito:** ..." is its own group.
            if (preg_match('/^- \*\*([^*]+):\*\*\s*(.*)$/', $line, $h)) { $group = trim($h[1]); if (trim($h[2]) === '') continue; }
            elseif (!preg_match('/^\s+-\s+/', $line)) $group = '';
            $out[] = ['section' => $section, 'text' => $line, 'group' => $group];
        }
        $flush();
        return array_map(static fn($p) => ['section' => $p['section'], 'text' => self::plain($p['text']), 'group' => $p['group'] ?? ''], $out);
    }

    private static function plain(string $text): string
    {
        $text = (string)preg_replace(['/^\s*(?:-|\d+\.)\s+/', '/\s{2,}-\s+/', '/\*\*|`|(?<![\w])\*|\*(?![\w])/', '/\s+/'], ['', ' ', '', ' '], $text);
        return trim($text);
    }

    /** Word stems; English role and workflow words also match the guide's Taglish. */
    private static function terms(string $text): array
    {
        $words = preg_split('/[^a-z0-9]+/', mb_strtolower($text), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        $out = [];
        foreach ($words as $word) {
            if (in_array($word, self::STOP, true) || strlen($word) < 2) continue;
            $out[] = self::stem($word);
        }
        return array_values(array_unique($out));
    }

    /** English words the Taglish guide writes differently (matched as substrings: gumawa, gumagawa, ginagawa). */
    private const SYNONYMS = ['create' => 'gawa', 'creates' => 'gawa', 'make' => 'gawa', 'made' => 'gawa', 'remove' => 'tanggal'];

    private static function stem(string $word): string
    {
        if (isset(self::SYNONYMS[$word])) return self::SYNONYMS[$word];
        foreach (['approv', 'submi', 'return', 'review', 'prerequisit', 'equivalen', 'complian', 'validat', 'curricul', 'permiss', 'weight', 'export', 'archiv', 'assign', 'outcome', 'elective', 'subject', 'version', 'program', 'role', 'check', 'rule', 'password', 'edit'] as $root) {
            if (str_starts_with($word, $root)) return $root;
        }
        return strlen($word) > 4 ? rtrim($word, 's') : $word;
    }

    /** @return array{covered:bool,matches:array<int,array{section:string,text:string,href:string}>} */
    public function search(string $question, int $limit = 3): array
    {
        $terms = self::terms($question);
        $passages = $this->passages();
        if ($terms === [] || $passages === []) return ['covered' => false, 'matches' => []];
        $who = (bool)preg_match('/^\s*who\b/i', $question);
        $bags = array_map(static fn($p) => ['text' => ' ' . mb_strtolower($p['text']) . ' ', 'section' => mb_strtolower($p['section'])], $passages);
        $weights = [];
        foreach ($terms as $term) {
            $seen = 0;
            foreach ($bags as $bag) if (str_contains($bag['text'], $term)) $seen++;
            $weights[$term] = log(1 + count($bags) / (1 + $seen));
        }
        $total = array_sum($weights);
        // A quoted button or label ("Check now") must appear as written.
        $phrase = preg_match('/\b(check now|submit for review|return for changes|past checks)\b/i', $question, $m) ? mb_strtolower($m[1]) : '';
        $scored = [];
        foreach ($bags as $i => $bag) {
            if ($phrase !== '' && !str_contains($bag['text'], $phrase)) continue;
            $score = 0.0; $inText = 0.0; $hits = 0.0;
            foreach ($weights as $term => $weight) {
                if (str_contains($bag['text'], $term)) { $score += $weight; $hits += $weight; $inText += $weight; }
                elseif (str_contains($bag['section'], $term)) { $score += $weight * 0.5; $hits += $weight; }
            }
            if ($total <= 0 || $inText <= 0 || $hits / $total < self::MIN_COVERAGE) continue;
            if (str_contains($bag['text'], '?')) $score *= 1.15;
            if ($who && preg_match('/\bsino\b/', $bag['text'])) $score *= 1.4;
            if ($phrase !== '' && str_starts_with(ltrim($bag['text']), $phrase)) $score *= 2;
            // Shorter passages that say the same thing read better.
            $score /= 1 + strlen($bag['text']) / 2000;
            $scored[$i] = $score;
        }
        if ($scored === []) return ['covered' => false, 'matches' => []];
        arsort($scored);
        $best = reset($scored);
        $matches = [];
        foreach ($scored as $i => $score) {
            if (count($matches) >= $limit || $score < $best * 0.75) break;
            $matches[] = $passages[$i] + ['href' => self::href($passages[$i]['section'])];
        }
        return ['covered' => true, 'matches' => $matches];
    }

    /** The steps the guide lists under "Ano ang pwede mong gawin" for the page whose section name contains $page. */
    public function steps(string $page, int $limit = 4): array
    {
        $out = [];
        foreach ($this->passages() as $p) {
            if (count($out) < $limit && $p['group'] === 'Ano ang pwede mong gawin' && stripos($p['section'], $page) !== false) $out[] = ['section' => $p['section'], 'text' => $p['text'], 'href' => self::href($p['section'])];
        }
        return $out;
    }

    /** Guide section name => page path, for the chat's module links. */
    public static function pages(): array
    {
        return self::PAGES;
    }

    /** The guide's "Ano ito" line for a page title (the section sharing the most words with it), or ''. */
    public function purpose(string $pageTitle): string
    {
        $want = self::terms($pageTitle);
        $best = ''; $score = 0;
        foreach ($this->passages() as $p) {
            if (!str_starts_with($p['text'], 'Ano ito:')) continue;
            $hits = count(array_intersect($want, self::terms($p['section'])));
            if ($hits > $score) { $score = $hits; $best = trim(substr($p['text'], 8)); }
        }
        return mb_strimwidth($best, 0, 400, '...');
    }

    private static function href(string $section): string
    {
        foreach (self::PAGES as $name => $path) if (stripos($section, $name) !== false) return $path;
        return 'dashboard/dashboard.php';
    }
}
