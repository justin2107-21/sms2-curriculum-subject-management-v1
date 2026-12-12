<?php
// Notifications over real HTTP, sms_db_uitest only (migration 037). Staff submits -> Acad Office notified with a Builder link on that
// version; Acad Office approves -> Staff "Approved" (with the reason), Acad Faculty "New approved curriculum"; return -> Staff gets the
// reason; a role or activation change -> that user. The actor never gets their own. Own notifications only (403 for someone else's),
// since_id, mark one / all read, CSRF on writes, bodies at most 140 characters. Removes everything it creates.
//   DB_NAME=sms_db_uitest php tests/notifications-http.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
if ((string)$db->query('SELECT DATABASE()')->fetch_row()[0] !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: not sms_db_uitest\n"); exit(1); }
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', trim($line), $m)) $creds[$m[1]] = $m[2];
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;

$port = 8096;
$log = tempnam(sys_get_temp_dir(), 'ntf');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false';
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class NotifyClient {
    private array $cookies = []; public string $csrf = '';
    public function __construct(private int $port) {}
    public function req(string $path, ?array $post = null): array {
        $headers = ['Accept: application/json, text/html']; if ($this->cookies) $headers[] = 'Cookie: ' . http_build_query($this->cookies, '', '; ');
        $opts = ['ignore_errors' => true, 'follow_location' => 0, 'method' => $post === null ? 'GET' : 'POST'];
        if ($post !== null) { $headers[] = 'Content-Type: application/x-www-form-urlencoded'; $opts['content'] = http_build_query($post); }
        $opts['header'] = implode("\r\n", $headers);
        $body = (string)file_get_contents("http://127.0.0.1:{$this->port}/$path", false, stream_context_create(['http' => $opts]));
        $status = 0;
        foreach ($http_response_header as $h) {
            if (preg_match('#^HTTP/\S+ (\d+)#', $h, $m)) $status = (int)$m[1];
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $h, $m)) $this->cookies[$m[1]] = urldecode($m[2]);
        }
        if (preg_match('/(?:name="csrf-token" content|data-csrf-token)="([^"]+)"/', $body, $m)) $this->csrf = $m[1];
        return [$status, $body, json_decode($body, true)];
    }
    public function post(string $path, array $data): array { return $this->req($path, $data + ['_csrf_token' => $this->csrf]); }
    public function sessionId(): string { return (string)($this->cookies[session_name()] ?? ''); }
}
$failures = 0; $checks = 0;
$check = static function (bool $ok, string $label) use (&$failures, &$checks): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$api = 'shared/notification_actions.php';
$rapi = 'modules/curriculum/http/review_actions.php';
$builder = 'modules/curriculum/pages/curriculum_builder.php';
$start = (int)$one('SELECT COALESCE(MAX(id), 0) FROM notifications');
$auditStart = (int)$one('SELECT COALESCE(MAX(id), 0) FROM audit_logs');
$curricula = []; $tempUser = 0;
$rows = static fn(int $user, string $extra = '') => $db->query("SELECT * FROM notifications WHERE id > $start AND user_id = $user $extra ORDER BY id")->fetch_all(MYSQLI_ASSOC);
try {
    $who = []; $ids = [];
    foreach (['staff', 'acadoffice', 'acadfaculty', 'superadmin'] as $key) {
        $up = strtoupper($key);
        $c = new NotifyClient($port); $c->req('auth/signin.php');
        [$s] = $c->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $c->csrf]);
        if ($s !== 200) throw new RuntimeException("login $key");
        $c->req('dashboard/dashboard.php');
        $who[$key] = $c;
        $ids[$key] = (int)$one("SELECT id FROM users WHERE username = '" . $db->real_escape_string($creds["UITEST_{$up}_USER"]) . "'");
    }
    // The bell is on every page for every role, left of the avatar; the clock has no icon.
    foreach ($who as $key => $c) {
        $page = $c->req('dashboard/dashboard.php')[1];
        $html = preg_match('#<header class="topbar">.*?</header>#s', $page, $m) ? $m[0] : '';
        $bell = strpos($html, 'id="topbarBell"'); $avatar = strpos($html, 'id="topbarUserButton"');
        $check($bell !== false && $avatar !== false && $bell < $avatar && str_contains($html, 'aria-label="Notifications (0 unread)"') && str_contains($page, 'js/notifications.js') && str_contains($page, 'id="topbarBellPopup"') && !str_contains($html, 'fa-clock'), "$key: bell left of the avatar, no clock icon");
    }
    foreach ($who as $c) $c->post($api, ['action' => 'read_all']);

    $bsit = (int)$one("SELECT id FROM academic_programs WHERE program_code='BSIT' LIMIT 1");
    $subject = (int)$one("SELECT s.id FROM program_subject_assignments a JOIN subjects s ON s.id=a.subject_id WHERE a.academic_program_id=$bsit AND a.status='active' AND s.status='active' AND s.record_source IS NULL ORDER BY s.id LIMIT 1");
    $suffix = substr((string)time(), -6);
    $db->query("INSERT INTO curricula (curriculum_code, curriculum_name, academic_program_id) VALUES ('NT-$suffix', 'Notify test', $bsit)");
    $curriculum = (int)$db->insert_id; $curricula[] = $curriculum;
    $version = static function (string $label) use ($db, $curriculum, $subject): int {
        $db->query("INSERT INTO curriculum_versions (curriculum_id, version_label, status, version_role, review_status) VALUES ($curriculum, '$label', 'draft', 'unclassified', 'draft')");
        $id = (int)$db->insert_id;
        $db->query("INSERT INTO curriculum_version_subjects (curriculum_version_id, subject_id, year_level, semester, is_required) VALUES ($id, $subject, '1st Year', '1st Semester', 1)");
        return $id;
    };
    $v1 = $version('NT v1'); $v2 = $version('NT v2');
    $staffName = (string)$one("SELECT TRIM(CONCAT(first_name, ' ', last_name)) FROM users WHERE id = {$ids['staff']}");

    // 1. Staff submits: every active Acad Office user, never Staff, never Faculty.
    $check($who['staff']->post($rapi, ['action' => 'submit', 'curriculum_version_id' => $v1])[0] === 200, 'Staff submits v1');
    $office = $rows($ids['acadoffice']);
    $label = "BSIT · NT-$suffix · NT v1";
    $check(count($office) === 1 && $office[0]['title'] === 'Submitted for review' && $office[0]['body'] === "$label was submitted by $staffName."
        && $office[0]['type'] === 'review_submitted' && (int)$office[0]['version_id'] === $v1 && (int)$office[0]['actor_user_id'] === $ids['staff'], 'Acad Office: "Submitted for review" naming program, curriculum, version and the submitter');
    $activeOffice = (int)$one("SELECT COUNT(DISTINCT u.id) FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE r.name='acad_office' AND r.is_active=1 AND u.is_active=1 AND u.id <> {$ids['staff']}");
    $check((int)$one("SELECT COUNT(*) FROM notifications WHERE id > $start AND type='review_submitted'") === $activeOffice, "every active Acad Office user is notified ($activeOffice)");
    $check($rows($ids['staff']) === [] && $rows($ids['acadfaculty']) === [], 'the submitter and Faculty get nothing on submit');
    $feed = $who['acadoffice']->req("$api?action=feed")[2];
    $item = $feed['items'][0] ?? [];
    $check(($feed['unread'] ?? 0) === 1 && ($item['id'] ?? 0) === (int)$office[0]['id'] && ($item['context'] ?? '') === "NT-$suffix" && ($item['unread'] ?? false) === true && is_int($item['created_ts'] ?? null),
        'feed: unread 1, the item with its curriculum code and time');
    $check(($item['link'] ?? '') === "$builder?program_id=$bsit&curriculum_id=$curriculum&version_id=$v1", 'link opens the Builder on that version with an explicit context');
    $check($who['acadoffice']->req($item['link'])[0] === 200, 'Acad Office opens the link');
    $check(($who['acadoffice']->req("$api?action=feed&since_id=" . ($item['id'] - 1))[2]['items'][0]['id'] ?? 0) === $item['id'] && $who['acadoffice']->req("$api?action=feed&since_id={$item['id']}")[2]['items'] === [], 'since_id returns only newer items');

    // 2. Someone else's notification: never listed, never marked (403); unknown id 404; writes need CSRF.
    $check(!in_array($item['id'], array_column($who['staff']->req("$api?action=feed")[2]['items'] ?? [], 'id'), true), "Staff's feed never lists Acad Office's notification");
    $r = $who['staff']->post($api, ['action' => 'read', 'id' => $item['id']]);
    $check($r[0] === 403 && $one("SELECT read_at FROM notifications WHERE id = {$item['id']}") === null, "Staff cannot mark Acad Office's notification read (403)");
    $check($who['staff']->post($api, ['action' => 'read', 'id' => 999999999])[0] === 404, 'unknown id: 404');
    $check($who['acadoffice']->req($api, ['action' => 'read_all'])[0] === 403 && $who['acadoffice']->req("$api?action=read_all")[0] === 405, 'mark all read needs POST and the CSRF token');
    $check((new NotifyClient($port))->req("$api?action=feed")[0] === 401, 'signed out: 401');

    // 3. Approve: the submitter (with the reason) and every Faculty user; never the approver.
    $check($who['acadoffice']->post($rapi, ['action' => 'decide', 'decision' => 'approve', 'reason' => 'Meets the CMO.', 'curriculum_version_id' => $v1])[0] === 200, 'Acad Office approves v1');
    $staffRows = $rows($ids['staff']);
    $check(count($staffRows) === 1 && $staffRows[0]['title'] === 'Approved' && str_contains($staffRows[0]['body'], "$label was approved by") && str_ends_with($staffRows[0]['body'], 'Reason: Meets the CMO.'), 'Staff: "Approved" with the reason');
    $fac = $rows($ids['acadfaculty']);
    $check(count($fac) === 1 && $fac[0]['title'] === 'New approved curriculum' && $fac[0]['body'] === "$label was approved.", 'Faculty: "New approved curriculum" (only approved items)');
    $check(count($rows($ids['acadoffice'])) === 1, 'the approver gets nothing for their own decision');

    // 4. Return: the submitter gets the reason; a long reason is cut to 140 characters.
    $who['staff']->post($rapi, ['action' => 'submit', 'curriculum_version_id' => $v2]);
    $reason = 'Fix the units of the second year. ' . str_repeat('More detail here. ', 12);
    $check($who['acadoffice']->post($rapi, ['action' => 'decide', 'decision' => 'return', 'reason' => $reason, 'curriculum_version_id' => $v2])[0] === 200, 'Acad Office returns v2');
    $ret = $rows($ids['staff'], "AND type='review_returned'");
    $check(count($ret) === 1 && $ret[0]['title'] === 'Returned for changes' && str_contains($ret[0]['body'], 'Reason: Fix the units') && mb_strlen($ret[0]['body']) <= 140 && str_ends_with($ret[0]['body'], '…'), 'Staff: "Returned for changes" with the reason, at most 140 characters');
    $check(count($rows($ids['acadfaculty'])) === 1, 'Faculty is not told about a return');

    // 5. Mark one read, then all.
    $before = $who['staff']->req("$api?action=feed")[2]['unread'] ?? -1;
    $r = $who['staff']->post($api, ['action' => 'read', 'id' => $ret[0]['id']]);
    $check($r[0] === 200 && ($r[2]['unread'] ?? -1) === $before - 1 && $one("SELECT read_at FROM notifications WHERE id = {$ret[0]['id']}") !== null, 'mark one read');
    $r = $who['staff']->post($api, ['action' => 'read_all']);
    $check($r[0] === 200 && ($r[2]['unread'] ?? -1) === 0 && (int)$one("SELECT COUNT(*) FROM notifications WHERE user_id = {$ids['staff']} AND read_at IS NULL") === 0, 'mark all read clears the badge');

    // 6. Role and activation changes: that user only, never the Super Admin who made them.
    $db->query("INSERT INTO users (username, email, first_name, last_name, password_hash, is_active) VALUES ('nt_$suffix', 'nt_$suffix@example.invalid', 'Notify', 'Target', 'x', 1)");
    $tempUser = (int)$db->insert_id;
    $staffRole = (int)$one("SELECT id FROM roles WHERE name='staff'"); $facultyRole = (int)$one("SELECT id FROM roles WHERE name='acad_faculty'");
    $db->query("INSERT INTO user_roles (user_id, role_id) VALUES ($tempUser, $staffRole)");
    $save = static fn(int $role, int $active): array => $who['superadmin']->post('admin/account_actions.php', ['action' => 'save', 'id' => $tempUser, 'username' => "nt_$suffix", 'email' => "nt_$suffix@example.invalid", 'first_name' => 'Notify', 'last_name' => 'Target', 'role_id' => $role, 'is_active' => $active]);
    $check($save($staffRole, 1)[0] === 200 && $rows($tempUser) === [], 'a profile-only save sends nothing');
    $check($save($facultyRole, 1)[0] === 200, 'Super Admin changes the role');
    $role = $rows($tempUser);
    $saName = (string)$one("SELECT TRIM(CONCAT(first_name, ' ', last_name)) FROM users WHERE id = {$ids['superadmin']}");
    $facultyName = (string)$one("SELECT display_name FROM roles WHERE id = $facultyRole");
    $check(count($role) === 1 && $role[0]['type'] === 'role_changed' && $role[0]['body'] === "Your role was changed to $facultyName by $saName.", 'that user: "Your role was changed to <Role> by <Name>."');
    $check($save($facultyRole, 0)[0] === 200 && count($rows($tempUser, "AND type='account_deactivated'")) === 1, 'deactivation is recorded for that user (seen once reactivated)');
    $check($rows($ids['superadmin']) === [], 'the Super Admin gets none of their own');
    $all = $db->query("SELECT title, body FROM notifications WHERE id > $start")->fetch_all(MYSQLI_ASSOC);
    $check(!array_filter($all, static fn(array $n): bool => (bool)preg_match('/@|password|otp/i', $n['title'] . ' ' . $n['body'])), 'no email, password or OTP in any notification');

    // 7. The poll is passive: it does not refresh the idle clock (a page request does).
    $lastActivity = static function (NotifyClient $c): int {
        $file = rtrim((string)ini_get('session.save_path'), '\\/') . DIRECTORY_SEPARATOR . 'sess_' . $c->sessionId();
        clearstatcache();
        return preg_match('/_last_activity_at\|i:(\d+);/', (string)@file_get_contents($file), $m) ? (int)$m[1] : 0;
    };
    $who['acadfaculty']->req('dashboard/dashboard.php');
    $t0 = $lastActivity($who['acadfaculty']);
    sleep(2);
    $polled = $who['acadfaculty']->req("$api?action=feed")[0];
    $t1 = $lastActivity($who['acadfaculty']);
    $who['acadfaculty']->req('dashboard/dashboard.php');
    $check($t0 > 0 && $polled === 200 && $t1 === $t0 && $lastActivity($who['acadfaculty']) > $t0, 'a poll does not count as activity; a page request does');

    // 8. The bell assets: polling every 20 s, paused while hidden, 60 s after errors, no stacked requests; clock in Manila time.
    $js = (string)file_get_contents(__DIR__ . '/../js/notifications.js');
    $check(str_contains($js, 'POLL_MS = 20000') && str_contains($js, 'ERROR_MS = 60000') && str_contains($js, "if (document.hidden) { clearTimeout(timer); return; }") && str_contains($js, 'if (stopped || inflight || document.hidden) return inflight;'), 'polling: 20 s, 60 s after errors, paused while hidden, never stacked');
    $check(str_contains((string)file_get_contents(__DIR__ . '/../js/topbar-clock.js'), "TIME_ZONE = 'Asia/Manila'"), 'clock uses Asia/Manila');
} finally {
    $db->query("DELETE FROM notifications WHERE id > $start");
    if ($curricula) {
        $in = implode(',', $curricula);
        $vids = implode(',', array_map('intval', array_column($db->query("SELECT id FROM curriculum_versions WHERE curriculum_id IN ($in)")->fetch_all(MYSQLI_NUM), 0))) ?: '0';
        $db->query("DELETE FROM curriculum_version_review_events WHERE curriculum_version_id IN ($vids)");
        $db->query("DELETE FROM curriculum_version_subjects WHERE curriculum_version_id IN ($vids)");
        $db->query("DELETE FROM audit_logs WHERE id > $auditStart AND ((entity_type='curriculum' AND entity_id IN ($in)) OR (entity_type IN ('curriculum_version','curriculum_version_subject') AND entity_id IN ($vids)))");
        $db->query("DELETE FROM curriculum_versions WHERE id IN ($vids)");
        $db->query("DELETE FROM curricula WHERE id IN ($in)");
    }
    if ($tempUser) {
        $db->query("DELETE FROM audit_logs WHERE id > $auditStart AND entity_type='user' AND entity_id=$tempUser");
        $db->query("DELETE FROM user_roles WHERE user_id=$tempUser");
        $db->query("DELETE FROM users WHERE id=$tempUser");
    }
    proc_terminate($server);
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks notification checks\n";
exit($failures ? 1 : 0);
