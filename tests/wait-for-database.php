<?php
// CLI-only, no database: checks the bounded connection wait used by the container entrypoint.
//   php tests/wait-for-database.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../database/wait_for_database.php';
$checks = 0;
function check(bool $ok, string $label): void { global $checks; if (!$ok) { fwrite(STDERR, "FAIL: $label\n"); exit(1); } $checks++; echo "PASS: $label\n"; }

// Fake clock: sleeping advances time, so the test is instant and deterministic.
function run(array $codes, int $max = 60, int $step = 2): array {
    $t = 0.0; $slept = 0; $lines = []; $i = 0;
    $ok = csms_wait_for_database(
        function () use (&$i, $codes) { return $codes[min($i++, count($codes) - 1)]; },
        function () use (&$t) { return $t; },
        function (int $s) use (&$t, &$slept) { $t += $s; $slept += $s; },
        function (string $l) use (&$lines) { $lines[] = $l; }, $max, $step);
    return ['ok' => $ok, 'attempts' => $i, 'slept' => $slept, 'lines' => $lines];
}

$r = run([null]);
check($r['ok'] && $r['attempts'] === 1 && $r['slept'] === 0, 'Reachable at once: one attempt, no waiting');
$r = run([2002, 2002, 2002, null]);
check($r['ok'] && $r['attempts'] === 4 && $r['slept'] === 6, 'Recovers after a short outage');
$r = run([2002]);
check(!$r['ok'] && $r['slept'] <= 60 && $r['slept'] >= 58 && $r['attempts'] === 31, 'Never reachable: gives up at the 60 s bound (31 attempts)');
$r = run([2002], 0);
check(!$r['ok'] && $r['attempts'] === 1 && $r['slept'] === 0, 'Zero limit: one attempt, no waiting');
$r = run([2002, 2002, null], 2, 2);
check(!$r['ok'] && $r['attempts'] === 2 && $r['slept'] === 2, 'The limit is never exceeded (2 s limit, 2 s step)');
$text = implode("\n", run([2002, 2002, null])['lines']);
check(substr_count($text, 'attempt 1,') === 1 && str_contains($text, 'driver code 2002') && str_contains($text, 'Database reachable after attempt 3'), 'One log line per attempt, with the driver code');
check(!preg_match('/host|password|user|database name|mysql:|@/i', preg_replace('/Database (not )?(reachable|still unreachable)/', '', $text)), 'Log lines carry no connection values');
echo "Wait checks passed: $checks. No database connection was opened.\n";
