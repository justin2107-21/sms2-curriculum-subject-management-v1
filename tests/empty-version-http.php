<?php
// A version with no placements (every new curriculum starts empty) loads in every module that reads a version, for every role,
// with no 4xx/5xx other than a role's missing view permission. sms_db_uitest only (seeded users from .env.uitest).
// Creates temporary curricula and versions (one non-BSIT, one BSIT when that program exists) and removes them again.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', $line, $m)) $creds[$m[1]] = $m[2];
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
$programs = array_filter(['non-BSIT' => (int)$one("SELECT id FROM academic_programs WHERE program_code='UITEST-PA'"), 'BSIT' => (int)$one("SELECT id FROM academic_programs WHERE UPPER(program_code)='BSIT' LIMIT 1")]);
if (!isset($programs['non-BSIT'])) { fwrite(STDERR, "Run tools/uitest/builder-fixtures.php first.\n"); exit(1); }

$port = 8097;
$log = tempnam(sys_get_temp_dir(), 'empty');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false';
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class EmptyClient {
    private array $cookies = []; public string $csrf = '';
    public function __construct(private int $port) {}
    public function req(string $path, ?array $post = null): array {
        $headers = []; if ($this->cookies) $headers[] = 'Cookie: ' . http_build_query($this->cookies, '', '; ');
        $opts = ['ignore_errors' => true, 'follow_location' => 0, 'method' => $post === null ? 'GET' : 'POST'];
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
}
$failures = 0; $checks = 0;
$check = static function (bool $ok, string $label) use (&$failures, &$checks): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$curricula = [];
$suffix = substr((string)time(), -6);

try {
    $versions = [];
    foreach ($programs as $label => $program) {
        $db->query("INSERT INTO curricula (curriculum_code, curriculum_name, academic_program_id) VALUES ('EV-$label-$suffix', 'Empty $label', $program)");
        $c = (int)$db->insert_id; $curricula[] = $c;
        $db->query("INSERT INTO curriculum_versions (curriculum_id, version_label, status, version_role, review_status) VALUES ($c, 'Empty', 'draft', 'unclassified', 'not_started')");
        $versions[$label] = [$program, $c, (int)$db->insert_id];
    }
    $who = [];
    foreach (['superadmin', 'admin', 'staff', 'acadoffice', 'acadfaculty'] as $key) {
        $c = new EmptyClient($port); $c->req('auth/signin.php');
        $up = strtoupper($key);
        [$s] = $c->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $c->csrf]);
        if ($s !== 200) throw new RuntimeException("login $key");
        $who[$key] = $c;
    }
    $h = 'modules/curriculum/http/';
    foreach ($versions as $label => [$p, $c, $v]) {
        $ctx = "program_id=$p&academic_program_id=$p&curriculum_id=$c&curriculum_version_id=$v";
        $reads = [
            'Subject Mapping outcomes' => $h . "outcome_mapping_actions.php?action=workspace&$ctx",
            'Subject Mapping placements' => $h . "assignment_actions.php?action=list&$ctx",
            'Pre-requisite workspace' => $h . "requirement_actions.php?action=workspace&$ctx",
            'Pre-requisite list' => $h . "requirement_actions.php?action=list&$ctx",
            'Grade Weighting context' => $h . "grade_weighting_actions.php?action=context&$ctx",
            'Grade Weighting overview' => $h . "grade_weighting_actions.php?action=overview&$ctx",
            'Electives workspace' => $h . "elective_group_actions.php?action=workspace&$ctx",
            'Electives list' => $h . "elective_group_actions.php?action=list&$ctx",
            'Compliance history' => $h . "compliance_actions.php?action=history_list&$ctx",
            'Export preview' => $h . "export_actions.php?action=preview&$ctx",
            'Dashboard analytics' => "dashboard/analytics.php?version_id=$v",
        ];
        foreach ($who as $role => $client) {
            foreach ($reads as $name => $url) {
                [$s, $body, $json] = $client->req($url);
                // 403 means the role has no view permission for that module: not an empty-version error.
                $check(in_array($s, [200, 403], true) && ($s === 403 || ($json['success'] ?? true) !== false), "$label $role $name: $s " . substr((string)($json['message'] ?? $body), 0, 140));
            }
        }
        $r = $who['staff']->req($h . "outcome_mapping_actions.php?action=workspace&$ctx")[2] ?? [];
        $check(($r['placements'] ?? null) === [] && ($r['mappings'] ?? null) === [] && ($r['catalog_available'] ?? null) === ($label === 'BSIT'), "$label outcome workspace: empty placements, catalog only for BSIT");
    }
} finally {
    if ($curricula) {
        $in = implode(',', $curricula);
        $db->query("DELETE FROM curriculum_versions WHERE curriculum_id IN ($in)");
        $db->query("DELETE FROM curricula WHERE id IN ($in)");
    }
    proc_terminate($server);
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks empty-version checks\n";
exit($failures ? 1 : 0);
