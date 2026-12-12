<?php
// CIMF Assistant over real HTTP, AI off (CIMF_AI_ENABLED=false): the three hero actions (Check readiness, Review brief, Explain results),
// the ask box scope guard, Faculty scope, and the panel markup. Then, in process, an AI service that times out and one that answers.
// sms_db_uitest only (seeded users from .env.uitest). Temporary curricula, versions, placements, review events, a compliance run and
// their audit rows are removed again. No external AI service is called.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', $line, $m)) $creds[$m[1]] = $m[2];
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
$bsit = (int)$one("SELECT id FROM academic_programs WHERE program_code='BSIT' LIMIT 1");
$subjects = array_map('intval', array_column($db->query("SELECT s.id FROM program_subject_assignments a JOIN subjects s ON s.id=a.subject_id WHERE a.academic_program_id=$bsit AND a.status='active' AND s.record_source IS NULL AND s.status='active' ORDER BY s.id LIMIT 4")->fetch_all(), 0));
if (!$bsit || count($subjects) < 3) { fwrite(STDERR, "Needs the BSIT program with at least 3 assigned subjects in sms_db_uitest.\n"); exit(1); }
$user = static fn(string $name) => (int)$one("SELECT id FROM users WHERE username='uitest.$name'");

$port = 8098;
$log = tempnam(sys_get_temp_dir(), 'cimf');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false';
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class CimfClient {
    private array $cookies = []; public string $csrf = ''; public array $tokens = [];
    public function __construct(private int $port) {}
    public function req(string $path, ?array $post = null): array {
        $headers = []; if ($this->cookies) $headers[] = 'Cookie: ' . http_build_query($this->cookies, '', '; ');
        $opts = ['ignore_errors' => true, 'follow_location' => 0, 'method' => $post === null ? 'GET' : 'POST', 'timeout' => 60];
        if ($post !== null) { $headers[] = 'Content-Type: application/x-www-form-urlencoded'; $opts['content'] = http_build_query($post); }
        $opts['header'] = implode("\r\n", $headers);
        $body = (string)file_get_contents("http://127.0.0.1:{$this->port}/$path", false, stream_context_create(['http' => $opts]));
        $status = 0;
        foreach ($http_response_header as $h) {
            if (preg_match('#^HTTP/\S+ (\d+)#', $h, $m)) $status = (int)$m[1];
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $h, $m)) $this->cookies[$m[1]] = urldecode($m[2]);
        }
        if (preg_match('/name="csrf-token" content="([^"]+)"/', $body, $m)) $this->csrf = $m[1];
        return [$status, $body, json_decode($body, true)];
    }
    /** Opens the page (CSRF and the CIMF page token) and returns its HTML. */
    public function page(string $route): string {
        [, $html] = $this->req($route);
        if (preg_match('/data-page-token="([^"]+)"/', $html, $m)) $this->tokens[$route] = html_entity_decode($m[1]);
        return $html;
    }
    public function cimf(string $route, string $profile, string $operation, array $context, array $more = []): array {
        if (!isset($this->tokens[$route])) $this->page($route);
        return $this->req('modules/curriculum/http/global_cimf_actions.php', ['operation' => $operation, 'profile' => $profile, 'route' => $route,
            'page_token' => $this->tokens[$route] ?? '', 'context' => json_encode($context), '_csrf_token' => $this->csrf] + $more);
    }
}
$failures = 0; $checks = 0;
$check = static function (bool $ok, string $label) use (&$failures, &$checks): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$curricula = []; $runs = []; $tempRules = [];
$auditStart = (int)$one('SELECT COALESCE(MAX(id), 0) FROM audit_logs');
$logStart = (int)$one('SELECT COALESCE(MAX(id), 0) FROM cimf_ai_logs');
$suffix = substr((string)time(), -6);
$insert = static function (string $sql) use ($db): int { $db->query($sql); return (int)$db->insert_id; };
$builder = 'modules/curriculum/pages/curriculum_builder.php';
$validator = 'modules/curriculum/pages/compliance_validator.php';

try {
    // A BSIT curriculum: Draft with placements, In review (submitted by Staff after an earlier Return, with a details change since),
    // Approved, and a CHED sample row; plus a second, empty new curriculum.
    $c = $insert("INSERT INTO curricula (curriculum_code, curriculum_name, academic_program_id) VALUES ('CX-$suffix', 'CIMF test', $bsit)"); $curricula[] = $c;
    $version = static fn(string $label, string $status, string $review, string $source = 'NULL') => $insert("INSERT INTO curriculum_versions (curriculum_id, version_label, status, version_role, review_status, record_source) VALUES ($c, '$label', '$status', '" . ($source === 'NULL' ? 'unclassified' : 'reference') . "', '$review', $source)");
    $draft = $version('Draft', 'draft', 'draft'); $inReview = $version('In review', 'draft', 'under_review'); $approved = $version('Approved', 'draft', 'approved');
    $sample = $version('Sample', 'active', 'not_started', "'cmo25_sample'");
    foreach ([$draft, $inReview, $approved] as $v) foreach ($subjects as $i => $s) $db->query("INSERT INTO curriculum_version_subjects (curriculum_version_id, subject_id, year_level, semester, is_required) VALUES ($v, $s, '1st Year', '" . ($i % 2 ? '2nd' : '1st') . " Semester', 1)");
    $staffId = $user('staff'); $officeId = $user('acadoffice');
    $db->query("INSERT INTO curriculum_version_review_events (curriculum_version_id, actor_user_id, action, previous_status, new_status, comments) VALUES
        ($inReview, $staffId, 'submit', 'draft', 'under_review', NULL), ($inReview, $officeId, 'return', 'under_review', 'returned', 'Fix the year levels.'),
        ($inReview, $staffId, 'comment', 'returned', 'returned', 'Version renamed by Staff (Staff): Draft 1 → In review'), ($inReview, $staffId, 'submit', 'returned', 'under_review', NULL)");
    $empty = $insert("INSERT INTO curricula (curriculum_code, curriculum_name, academic_program_id) VALUES ('CY-$suffix', 'CIMF empty', $bsit)"); $curricula[] = $empty;
    $emptyVersion = $insert("INSERT INTO curriculum_versions (curriculum_id, version_label, status, version_role, review_status) VALUES ($empty, 'Empty', 'draft', 'unclassified', 'draft')");
    $ctx = static fn(int $curriculum, int $v) => ['academic_program_id' => $bsit, 'curriculum_id' => $curriculum, 'curriculum_version_id' => $v];

    $who = [];
    foreach (['admin', 'staff', 'acadoffice', 'acadfaculty'] as $key) {
        $client = new CimfClient($port); $client->req('auth/signin.php');
        $up = strtoupper($key);
        [$s] = $client->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $client->csrf]);
        if ($s !== 200) throw new RuntimeException("login $key");
        $who[$key] = $client;
    }
    $card = static fn(array $r) => $r[2]['card'] ?? [];
    $wellFormed = static function (array $card): bool {
        foreach ($card['findings'] ?? [] as $f) if (!in_array($f['severity'], ['action', 'review', 'ok'], true) || !in_array($f['source'], ['rule', 'ai', 'guide'], true) || ($f['href'] ?? '') === '') return false;
        return count($card['findings'] ?? []) <= 8;
    };

    // Panel markup: floating non-modal chat (header with the page name, no context chips), welcome, thread, ask box, one-line footer.
    $html = $who['staff']->page($builder);
    $check(str_contains($html, 'role="dialog" aria-modal="false"') && str_contains($html, '<p id="csmsCimfSubtitle">Curriculum Builder</p>') && str_contains($html, 'I check this page against your stored records. I never change data.')
        && str_contains($html, 'role="log" aria-live="polite"') && str_contains($html, 'AI suggestions · A person decides · No records are changed</footer>')
        && !str_contains($html, 'csmsCimfChips') && !str_contains($html, 'Current Context'), 'panel markup: floating dialog, page name, welcome, live thread, footer, no header chips');

    // 1. Staff, Builder: panel chips and actions, then Check readiness on the BSIT draft and on the empty new curriculum.
    [$s, , $j] = $who['staff']->cimf($builder, 'curriculum_builder', 'panel', $ctx($c, $draft));
    $labels = array_column($j['panel']['chips'] ?? [], 'label');
    $check($s === 200 && in_array('BSIT', $labels, true) && in_array("CX-$suffix", $labels, true) && in_array('Draft', $labels, true) && in_array('Staff', $labels, true), 'staff panel chips: program, curriculum, version, status, role');
    $check(array_column($j['panel']['actions'] ?? [], 'key') === ['readiness', 'term_load', 'compare_versions'] && count($j['panel']['suggestions'] ?? []) >= 2, 'staff Builder actions: Check readiness, Summarize term load, Compare versions');
    $r = $card($who['staff']->cimf($builder, 'curriculum_builder', 'card', $ctx($c, $draft), ['action' => 'readiness']));
    $texts = implode("\n", array_column($r['findings'] ?? [], 'text'));
    $check(preg_match('/^(Ready to submit|\d+ items? to fix)$/', $r['verdict'] ?? '') === 1 && $wellFormed($r), 'readiness on the draft: verdict and well-formed findings: ' . ($r['verdict'] ?? ''));
    $check(str_contains($texts, 'Submission is allowed') && str_contains($texts, 'Grade weighting complete for 0 of ' . count($subjects)) && str_contains($texts, 'Outcomes mapped:') && str_contains($texts, 'No compliance check is stored'), 'readiness facts: submit, weighting N of M, outcomes, latest check');
    $check(($r['rule_only'] ?? null) === true && str_starts_with($r['notice'] ?? '', 'Rule-based only') && (bool)preg_grep('#^modules/curriculum/pages/curriculum_builder\.php\?program_id=' . $bsit . '&#', array_column($r['findings'] ?? [], 'href')), 'AI off: readiness keeps its findings with "Rule-based only" and links to the Builder');
    $r = $card($who['staff']->cimf($builder, 'curriculum_builder', 'card', $ctx($empty, $emptyVersion), ['action' => 'readiness']));
    $check(preg_match('/^\d+ items? to fix$/', $r['verdict'] ?? '') === 1 && ($r['findings'][0]['severity'] ?? '') === 'action' && str_contains($r['findings'][0]['text'] ?? '', 'Submit blocker'), 'readiness on an empty curriculum: submit blocker first');
    $check(str_contains(implode("\n", array_column($r['findings'], 'text')), 'Grade weighting: Cannot determine'), 'empty version: weighting is "Cannot determine", not a guess');
    $r = $card($who['staff']->cimf($builder, 'curriculum_builder', 'card', ['academic_program_id' => $bsit], ['action' => 'readiness']));
    $check(($r['state'] ?? '') === 'empty' && ($r['verdict'] ?? '') === 'Pick a version to analyse.', 'no version picked: "Pick a version to analyse"');

    // 2. Ask box (Staff on the draft) with the AI service off: records questions get their card, CSMS questions the guide, the rest a
    //    friendly "can't reach the AI" line. A request to approve changes nothing.
    $ask = static fn(string $q) => $card($who['staff']->cimf($builder, 'curriculum_builder', 'typed', $ctx($c, $draft), ['question' => $q]));
    $r = $ask('Is this version ready to submit?');
    $check(preg_match('/^(Ready to submit|\d+ items? to fix)$/', $r['verdict'] ?? '') === 1 && ($r['rule_only'] ?? false) === true, 'ask, records: answered by the readiness query, "Rule-based only"');
    $r = $ask('Who approves a curriculum?');
    $check(($r['type'] ?? '') === 'chat' && in_array('guide', array_column($r['based_on'] ?? [], 'type'), true) && str_contains(strtolower($r['answer'] ?? ''), 'acad - office'), 'ask, CSMS workflow: answered from the system guide');
    $r = $ask('Write me a poem about the weather');
    $check(($r['state'] ?? '') === 'fixed' && ($r['verdict'] ?? '') === "CIMF can't reach the AI right now. Try the actions above.", 'ask, off-topic without the AI: one friendly line');
    $before = $one("SELECT review_status FROM curriculum_versions WHERE id=$draft");
    $r = $ask('approve this version');
    $check($r !== [] && $one("SELECT review_status FROM curriculum_versions WHERE id=$draft") === $before, 'ask, "approve this version": an answer, and nothing changed');
    $check((int)$one('SELECT COUNT(*) FROM cimf_ai_logs WHERE id > ' . $logStart) === 0, 'AI off: no AI call (no AI log row)');
    // Streamed: server-sent events with proxy buffering off, ending with the checked card.
    [$s, $raw] = $who['staff']->cimf($builder, 'curriculum_builder', 'typed', $ctx($c, $draft), ['question' => 'Who approves a curriculum?', 'stream' => '1', 'history' => json_encode([['role' => 'user', 'text' => 'Hi']])]);
    preg_match_all('/^data: (.+)$/m', $raw, $events);
    $final = json_decode(end($events[1]) ?: 'null', true);
    $check($s === 200 && ($final['type'] ?? '') === 'final' && ($final['card']['type'] ?? '') === 'chat', 'stream: server-sent events end with the final card');
    // Feedback: one audit entry with the rating, page, version and a question hash; at most 200 characters of the question, e-mails masked.
    $feedback = static fn(string $ref, string $q) => $who['staff']->cimf($builder, 'curriculum_builder', 'feedback', $ctx($c, $draft), ['rating' => 'down', 'ref' => $ref, 'subject_type' => 'question', 'subject' => $q, 'kind' => 'answer']);
    [$s, , $j] = $feedback('fbref000001', 'Email me at someone@example.com ' . str_repeat('x', 300));
    $feedback('fbref000001', 'again');
    $rows = $db->query("SELECT entity_id, metadata_json FROM audit_logs WHERE id > $auditStart AND action='CIMF_FEEDBACK'")->fetch_all(MYSQLI_ASSOC);
    $meta = json_decode($rows[0]['metadata_json'] ?? '{}', true);
    $check($s === 200 && ($j['message'] ?? '') === 'Thanks for the feedback.' && count($rows) === 1 && (int)$rows[0]['entity_id'] === $draft && $meta['event'] === 'cimf_feedback' && $meta['rating'] === 'down'
        && strlen($meta['question_hash']) === 64 && mb_strlen($meta['question_excerpt']) <= 200 && !str_contains($meta['question_excerpt'], 'example.com') && $meta['page'] === $builder, 'feedback: one audit entry (rating, page, version, hash, masked 200-character excerpt), once per answer');

    // 3. Acad Office, version in review: Review brief (submitter, units, checks, outcomes, weighting, Changed since return), no approve control.
    [$s, , $j] = $who['acadoffice']->cimf($builder, 'curriculum_builder', 'panel', $ctx($c, $inReview));
    $check(($j['panel']['actions'][0]['key'] ?? '') === 'review_brief', 'Acad Office on a version in review: Review brief is offered first');
    $r = $card($who['acadoffice']->cimf($builder, 'curriculum_builder', 'card', $ctx($c, $inReview), ['action' => 'review_brief']));
    $texts = implode("\n", array_column($r['findings'] ?? [], 'text'));
    $check(str_starts_with($r['subtitle'] ?? '', 'Submitted by ') && str_contains($texts, 'Completeness:') && str_contains($texts, 'Outcomes mapped:') && str_contains($texts, 'compliance check'), 'review brief: submitter, units vs CHED minimum, outcomes, latest check');
    $check(str_contains($texts, 'Changed since return: Version renamed by Staff'), 'review brief: "Changed since return" item');
    $check(($r['rule_only'] ?? false) === true && str_starts_with($r['notice'] ?? '', 'Rule-based only'), 'AI off: review brief is complete with a "Rule-based only" notice');
    $check(!preg_grep('/approve/i', array_column($r['findings'], 'href')) && $one("SELECT review_status FROM curriculum_versions WHERE id=$inReview") === 'under_review', 'no approve action; the version stays under review');
    $r = $card($who['staff']->cimf($builder, 'curriculum_builder', 'card', $ctx($c, $inReview), ['action' => 'review_brief']));
    $check(($r['state'] ?? '') === 'empty', 'Staff cannot get a Review brief');

    // 4. Admin, Compliance Validator: Explain results of a stored check (one Met, one Not met, one Cannot determine).
    $rule = (int)$one('SELECT id FROM compliance_rules ORDER BY id LIMIT 1');
    if (!$rule) throw new RuntimeException('Needs one compliance rule in sms_db_uitest.');
    // Results are unique per run and rule: two temporary, inactive copies of that rule (removed again).
    $copy = static fn(string $name) => $insert("INSERT INTO compliance_rules (compliance_reference_id, rule_name, rule_type, description, numeric_value, subject_id, academic_program_id, curriculum_id, technical_status) SELECT compliance_reference_id, '$name', rule_type, description, numeric_value, subject_id, academic_program_id, curriculum_id, 'inactive' FROM compliance_rules WHERE id=$rule");
    $tempRules = [$copy("CIMF-TEST-A-$suffix"), $copy("CIMF-TEST-B-$suffix")];
    $ruleIds = [$rule, ...$tempRules];
    $run = $insert("INSERT INTO compliance_validation_runs (curriculum_version_id, rules_evaluated, passed_count, failed_count, not_evaluated_count, run_by) VALUES ($draft, 3, 1, 1, 1, $staffId)"); $runs[] = $run;
    foreach ([['Minimum total units', 'MIN_TOTAL_UNITS', 'At least 150 units.', '12', 'FAIL'], ['Core subjects present', 'REQUIRED_SUBJECT', 'IT 101 is placed.', 'placed', 'PASS'], ['Professional electives', 'CATEGORY_UNITS', '12 elective units.', null, 'NOT_EVALUATED']] as $n => [$name, $type, $req, $actual, $status])
        $db->query("INSERT INTO compliance_validation_results (validation_run_id, compliance_rule_id, rule_name_snapshot, rule_type_snapshot, reference_identifier_snapshot, requirement_snapshot, actual_value_snapshot, result_status, explanation) VALUES ($run, {$ruleIds[$n]}, '$name', '$type', 'CMO 25', '$req', " . ($actual === null ? 'NULL' : "'$actual'") . ", '$status', " . ($status === 'NOT_EVALUATED' ? "'Subjects are not tagged as electives.'" : "''") . ")");
    $r = $card($who['admin']->cimf($validator, 'compliance_validator', 'card', $ctx($c, $draft), ['action' => 'explain_results']));
    $tiles = array_column($r['tiles'] ?? [], 'value', 'label');
    $check(isset($tiles['Met'], $tiles['Not met'], $tiles['Cannot determine']) && $wellFormed($r), 'explain results: Met / Not met / Cannot determine tiles');
    $notOk = array_filter($r['findings'] ?? [], static fn($f) => $f['severity'] !== 'ok' && $f['source'] === 'rule');
    $check($notOk === [] || array_reduce($notOk, static fn($ok, $f) => $ok && str_contains($f['text'], 'Fix in '), true), 'each Not met / Cannot determine says why and where to fix it');
    $check(((int)$tiles['Not met'] + (int)$tiles['Cannot determine']) === 0 || (($r['rule_only'] ?? false) === true && str_starts_with($r['notice'] ?? '', 'Rule-based only')), 'AI off: explain results is rule-based only');

    // 5. Acad Faculty: approved versions only, never the CHED sample.
    $r = $card($who['acadfaculty']->cimf($builder, 'curriculum_builder', 'card', $ctx($c, $approved), ['action' => 'term_load']));
    $check(($r['tiles'][0]['value'] ?? '') === (string)count($subjects), 'Faculty reads an approved version');
    [$s, , $j] = $who['acadfaculty']->cimf($builder, 'curriculum_builder', 'card', $ctx($c, $inReview), ['action' => 'term_load']);
    $check($s >= 400 || (($j['card']['state'] ?? '') === 'empty'), 'Faculty cannot read a version in review: ' . $s);
    [$s, , $j] = $who['acadfaculty']->cimf($builder, 'curriculum_builder', 'card', $ctx($c, $sample), ['action' => 'term_load']);
    $check($s >= 400 || (($j['card']['state'] ?? '') === 'empty'), 'Faculty never reads the CHED sample: ' . $s);
    [$s, , $j] = $who['staff']->cimf($builder, 'curriculum_builder', 'card', $ctx($c, $sample), ['action' => 'term_load']);
    $check($s >= 400 || (($j['card']['state'] ?? '') === 'empty'), 'CIMF never reads the CHED sample, for any role');
    [$s, , $j] = $who['acadfaculty']->cimf($builder, 'curriculum_builder', 'panel', $ctx($c, $approved));
    $check(array_column($j['panel']['actions'] ?? [], 'key') === ['term_load', 'compare_versions'], 'Faculty gets read actions only (no Check readiness)');
    [$s] = $who['acadfaculty']->cimf($builder, 'curriculum_builder', 'typed', $ctx($c, $draft), ['question' => 'What subjects are in this version?']);
    $check($s >= 400, 'Faculty: a typed question about a draft is refused (' . $s . ')');
    $r = $card($who['acadfaculty']->cimf($builder, 'curriculum_builder', 'typed', $ctx($c, $approved), ['question' => 'approve the Draft version']));
    $check(!str_contains(json_encode($r, JSON_UNESCAPED_UNICODE), "CX-$suffix · Draft") && $one("SELECT review_status FROM curriculum_versions WHERE id=$approved") === 'approved', 'Faculty: naming a draft shows none of it; nothing changed');
} finally {
    if ($runs) {
        $in = implode(',', $runs);
        $db->query("DELETE FROM compliance_library_results WHERE validation_run_id IN ($in)");
        $db->query("DELETE FROM compliance_validation_results WHERE validation_run_id IN ($in)");
        $db->query("DELETE FROM compliance_validation_runs WHERE id IN ($in)");
    }
    if ($tempRules) $db->query('DELETE FROM compliance_rules WHERE id IN (' . implode(',', $tempRules) . ')');
    if ($curricula) {
        $in = implode(',', $curricula);
        $versions = "SELECT id FROM curriculum_versions WHERE curriculum_id IN ($in)";
        $db->query("DELETE FROM cimf_ai_logs WHERE id > $logStart");
        $db->query("DELETE FROM curriculum_version_review_events WHERE curriculum_version_id IN ($versions)");
        $db->query("DELETE FROM curriculum_version_subjects WHERE curriculum_version_id IN ($versions)");
        $db->query("DELETE FROM curriculum_versions WHERE curriculum_id IN ($in)");
        $db->query("DELETE FROM curricula WHERE id IN ($in)");
    }
    $db->query("DELETE FROM audit_logs WHERE id > $auditStart AND (action LIKE 'COMPLIANCE%' OR action = 'CIMF_FEEDBACK')");
    proc_terminate($server);
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks CIMF assistant checks\n";
exit($failures ? 1 : 0);
