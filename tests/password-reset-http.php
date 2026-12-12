<?php
// Password reset over real HTTP and a real SMTP conversation (a local sink captures the mail), sms_db_uitest only (migration 038).
// Forgot password (same answer for every account), link once / 30 minutes / newer link ends older, rate limits (3 per account, 10 per
// address per hour), admin Send reset link, admin temporary password (forced change, 24 hours), who may reset whom, no self-reset,
// sessions signed out, audit + notification + email. Creates disposable accounts and removes everything it creates.
//   DB_NAME=sms_db_uitest php tests/password-reset-http.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
if ((string)$db->query('SELECT DATABASE()')->fetch_row()[0] !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: not sms_db_uitest\n"); exit(1); }
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', trim($line), $m)) $creds[$m[1]] = $m[2];
$one = static fn(string $sql) => $db->query($sql)->fetch_row()[0] ?? null;
$failures = 0; $checks = 0;
$check = static function (bool $ok, string $label) use (&$failures, &$checks): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };

$tmp = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'pwreset_' . bin2hex(random_bytes(4));
mkdir($tmp);
$mailFile = $tmp . '/mail.txt';
file_put_contents($tmp . '/sink.php', <<<'SINK'
<?php
$port = (int)$argv[1]; $out = $argv[2];
$srv = stream_socket_server("tcp://127.0.0.1:$port", $errno, $err);
while ($c = @stream_socket_accept($srv, 600)) {
    fwrite($c, "220 sink ready\r\n"); $data = false; $msg = '';
    while (($line = fgets($c)) !== false) {
        if ($data) { if ($line === ".\r\n") { $data = false; file_put_contents($out, "=====\r\n" . $msg, FILE_APPEND); $msg = ''; fwrite($c, "250 queued\r\n"); } else $msg .= $line; continue; }
        $cmd = strtoupper(substr($line, 0, 4));
        if ($cmd === 'EHLO' || $cmd === 'HELO') fwrite($c, "250 sink\r\n");
        elseif ($cmd === 'DATA') { $data = true; fwrite($c, "354 go\r\n"); }
        elseif ($cmd === 'QUIT') { fwrite($c, "221 bye\r\n"); break; }
        else fwrite($c, "250 ok\r\n");
    }
    fclose($c);
}
SINK);
$sinkPort = 8571; $port = 8572;
$procs = [];
$start = static function (array $args, array $env, string $log) use (&$procs): void {
    $procs[] = proc_open(array_merge([PHP_BINARY], $args), [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env + getenv());
};
$wait = static function (int $p): void { for ($i = 0; $i < 60; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$p", $e, $s, .2); if ($c) { fclose($c); return; } usleep(100000); } throw new RuntimeException("port $p did not open"); };
$start([$tmp . '/sink.php', (string)$sinkPort, $mailFile], [], $tmp . '/sink.log');
$wait($sinkPort);
$start(['-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], ['APP_ENV' => 'development', 'SMS_SESSION_COOKIE_SECURE' => '0', 'CIMF_AI_ENABLED' => 'false', 'OTP_ENABLED' => '0',
    'SMTP_HOST' => '127.0.0.1', 'SMTP_PORT' => (string)$sinkPort, 'SMTP_FROM' => 'csms@example.test', 'SMTP_FROM_NAME' => 'CSMS Test', 'APP_BASE_URL' => ''], $tmp . '/php.log');
$wait($port);

final class ResetClient {
    private array $cookies = []; public string $csrf = ''; public string $location = '';
    public function __construct(private int $port) {}
    public function req(string $path, ?array $post = null): array {
        $headers = ['Accept: application/json, text/html']; if ($this->cookies) $headers[] = 'Cookie: ' . http_build_query($this->cookies, '', '; ');
        $opts = ['ignore_errors' => true, 'follow_location' => 0, 'method' => $post === null ? 'GET' : 'POST', 'timeout' => 30];
        if ($post !== null) { $headers[] = 'Content-Type: application/x-www-form-urlencoded'; $opts['content'] = http_build_query($post); }
        $opts['header'] = implode("\r\n", $headers);
        $body = (string)@file_get_contents("http://127.0.0.1:{$this->port}/$path", false, stream_context_create(['http' => $opts]));
        $status = 0; $this->location = '';
        foreach ($http_response_header ?? [] as $h) {
            if (preg_match('#^HTTP/\S+ (\d+)#', $h, $m)) $status = (int)$m[1];
            if (preg_match('/^Set-Cookie: ([^=]+)=([^;]*)/i', $h, $m)) $this->cookies[$m[1]] = urldecode($m[2]);
            if (preg_match('/^Location: (.*)$/i', $h, $m)) $this->location = trim($m[1]);
        }
        if (preg_match('/(?:name="csrf-token" content|data-csrf-token)="([^"]+)"/', $body, $m)) $this->csrf = $m[1];
        return [$status, $body, json_decode($body, true)];
    }
    public function post(string $path, array $data): array { return $this->req($path, $data + ['_csrf_token' => $this->csrf]); }
    public function login(string $user, string $pass): array { $this->req('auth/signin.php'); return $this->post('shared/auth_actions.php', ['action' => 'login', 'username' => $user, 'password' => $pass]); }
}
/** Messages that arrived since $from (decoded), waiting up to 6 s for $count of them. */
$mails = static function (int $from, int $count = 1) use ($mailFile): array {
    for ($i = 0; $i < 60; $i++) {
        clearstatcache();
        $raw = is_file($mailFile) ? substr((string)file_get_contents($mailFile), $from) : '';
        $parts = array_values(array_filter(explode("=====\r\n", $raw)));
        if (count($parts) >= $count) return array_map(static fn(string $m): string => quoted_printable_decode($m), $parts);
        usleep(100000);
    }
    return is_file($mailFile) ? array_map('quoted_printable_decode', array_values(array_filter(explode("=====\r\n", substr((string)file_get_contents($mailFile), $from))))) : [];
};
$mark = static function () use ($mailFile): int { clearstatcache(); return is_file($mailFile) ? (int)filesize($mailFile) : 0; };
$tokenIn = static fn(string $mail): string => preg_match('#auth/reset_password\.php\?token=([a-f0-9]{64})#', $mail, $m) ? $m[1] : '';

$api = 'shared/password_reset_actions.php';
$aapi = 'admin/account_actions.php';
$auditStart = (int)$one('SELECT COALESCE(MAX(id), 0) FROM audit_logs');
$notificationStart = (int)$one('SELECT COALESCE(MAX(id), 0) FROM notifications');
$suffix = substr(bin2hex(random_bytes(4)), 0, 6);
$made = [];
$role = static fn(string $name): int => (int)$one("SELECT id FROM roles WHERE name='$name'");
$makeUser = static function (string $key, string $roleName, string $email, int $active = 1) use ($db, $suffix, $role, &$made): array {
    $username = "pr_{$key}_$suffix"; $password = bin2hex(random_bytes(8));
    $hash = $db->real_escape_string(password_hash($password, PASSWORD_DEFAULT));
    $db->query("INSERT INTO users (username, email, first_name, last_name, password_hash, is_active) VALUES ('$username', '" . $db->real_escape_string($email) . "', 'Reset', 'Target $key', '$hash', $active)");
    $id = (int)$db->insert_id; $made[] = $id;
    $db->query("INSERT INTO user_roles (user_id, role_id) VALUES ($id, {$role($roleName)})");
    return ['id' => $id, 'username' => $username, 'password' => $password, 'email' => $email];
};
try {
    $staff = $makeUser('staff', 'staff', "pr_staff_$suffix@example.test");
    $other = $makeUser('office', 'acad_office', "pr_office_$suffix@example.test");
    $noMail = $makeUser('nomail', 'acad_faculty', "no-email-$suffix");
    $admin2 = $makeUser('admin', 'admin', "pr_admin_$suffix@example.test");
    $inactive = $makeUser('off', 'staff', "pr_off_$suffix@example.test", 0);
    $who = [];
    foreach (['admin', 'superadmin'] as $key) {
        $c = new ResetClient($port); $up = strtoupper($key);
        if ($c->login($creds["UITEST_{$up}_USER"], $creds["UITEST_{$up}_PASS"])[0] !== 200) throw new RuntimeException("login $key");
        $c->req('admin/users.php');
        $who[$key] = $c;
        $who[$key . '_id'] = (int)$one("SELECT id FROM users WHERE username='" . $db->real_escape_string($creds["UITEST_{$up}_USER"]) . "'");
    }

    // a. Forgot password: one answer for every case; the mail goes only to a real, active account with an email.
    $guest = new ResetClient($port); $guest->req('auth/signin.php');
    $check(str_contains($guest->req('auth/signin.php')[1], 'href="forgot_password.php">Forgot password?</a>'), 'sign-in page links to Forgot password?');
    $check($guest->req('auth/forgot_password.php')[0] === 200, 'Forgot password page opens without signing in');
    $check($guest->req($api, ['action' => 'forgot', 'identifier' => $staff['username']])[0] === 403, 'forgot needs the CSRF token');
    $answers = []; $at = $mark();
    foreach (['real username' => $staff['username'], 'real email' => $staff['email'], 'unknown' => "nobody_$suffix", 'no email' => $noMail['username'], 'deactivated' => $inactive['username']] as $label => $id) {
        $r = $guest->post($api, ['action' => 'forgot', 'identifier' => $id]);
        $answers[$label] = $r[0] . ' ' . $r[1];
    }
    $check(count(array_unique($answers)) === 1 && str_contains(reset($answers), "If that account exists, we've sent a reset link to its email."), 'identical answer for a real, unknown, email-less and deactivated account');
    $sent = $mails($at, 2);
    $check(count($sent) === 2 && str_contains($sent[0], 'To: Reset Target staff <' . $staff['email'] . '>') && str_contains($sent[0], 'Subject: Reset your CSMS password'), 'two links mailed, both to the real account (username and email)');
    usleep(500000);
    $check(count($mails($at, 3)) === 2, 'nothing mailed for the unknown, email-less or deactivated account');
    $first = $tokenIn($sent[0]); $token = $tokenIn($sent[1]);
    $check(strlen($token) === 64 && $first !== $token, 'random 32-byte token in the link');
    $row = $db->query("SELECT token_hash, created_by_user_id, TIMESTAMPDIFF(MINUTE, created_at, expires_at) AS minutes FROM password_reset_tokens WHERE user_id={$staff['id']} ORDER BY id DESC LIMIT 1")->fetch_assoc();
    $check($row['token_hash'] === hash('sha256', $token) && $row['created_by_user_id'] === null && (int)$row['minutes'] === 30 && (int)$one("SELECT COUNT(*) FROM password_reset_tokens WHERE token_hash='$token'") === 0, 'only the hash is stored; 30 minutes; self-service');
    $check(str_contains($guest->req("auth/reset_password.php?token=$first")[1], 'This reset link is invalid or has expired.'), 'a newer link ends the older one');

    // The account's open session is signed out by the reset.
    $session = new ResetClient($port);
    $check($session->login($staff['username'], $staff['password'])[0] === 200 && $session->req('dashboard/dashboard.php')[0] === 200, 'the account is signed in elsewhere');
    $page = $guest->req("auth/reset_password.php?token=$token");
    $check($page[0] === 200 && str_contains($page[1], 'id="resetForm"'), 'the link opens the reset form');
    $check($guest->post($api, ['action' => 'reset', 'token' => $token, 'new_password' => '12345', 'confirm_password' => '12345'])[0] === 422, 'the existing password policy applies (6+)');
    $check($guest->post($api, ['action' => 'reset', 'token' => $token, 'new_password' => 'NewPass-2026', 'confirm_password' => 'NewPass-2027'])[0] === 422, 'the two passwords must match');
    $at = $mark();
    $r = $guest->post($api, ['action' => 'reset', 'token' => $token, 'new_password' => 'NewPass-2026', 'confirm_password' => 'NewPass-2026']);
    $check($r[0] === 200 && ($r[2]['message'] ?? '') === 'Your password was changed. You can sign in now.', 'the link sets the new password');
    $guest->req('auth/forgot_password.php'); // a completed reset rotates the CSRF token
    $check($guest->post($api, ['action' => 'reset', 'token' => $token, 'new_password' => 'Other-2026', 'confirm_password' => 'Other-2026'])[0] === 400, 'the link works once');
    $check($session->req('dashboard/dashboard.php')[0] === 302 && $session->req('shared/notification_actions.php?action=feed')[0] === 401, 'the open session was signed out');
    $check((new ResetClient($port))->login($staff['username'], $staff['password'])[0] === 401 && (new ResetClient($port))->login($staff['username'], 'NewPass-2026')[0] === 200, 'old password refused, new one works');
    $changed = $mails($at);
    $check(isset($changed[0]) && str_contains($changed[0], 'Subject: Your CSMS password was changed') && str_contains($changed[0], "If this wasn't you, contact the Academic Office."), '"Your password was changed" email');
    $n = $db->query("SELECT title, body FROM notifications WHERE id > $notificationStart AND user_id={$staff['id']} AND type='password_reset'")->fetch_all(MYSQLI_ASSOC);
    $check(count($n) === 1 && $n[0]['title'] === 'Password changed' && str_starts_with($n[0]['body'], 'Your password was changed on '), 'notification for the person');
    $audit = $db->query("SELECT metadata_json, ip_address FROM audit_logs WHERE id > $auditStart AND action='ACCOUNT_PASSWORD_RESET' AND entity_id={$staff['id']}")->fetch_assoc();
    $meta = json_decode((string)($audit['metadata_json'] ?? ''), true) ?: [];
    $check(($meta['method'] ?? '') === 'self_service' && ($meta['target_user_id'] ?? 0) === $staff['id'] && $audit['ip_address'] === '127.0.0.1', 'audit: method, target, IP');

    // Expiry: a link older than 30 minutes is refused.
    $at = $mark();
    $guest->post($api, ['action' => 'forgot', 'identifier' => $other['username']]);
    $late = $tokenIn($mails($at)[0] ?? '');
    $db->query("UPDATE password_reset_tokens SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE token_hash='" . hash('sha256', $late) . "'");
    $check($guest->post($api, ['action' => 'reset', 'token' => $late, 'new_password' => 'Late-2026x', 'confirm_password' => 'Late-2026x'])[0] === 400, 'an expired link (30 minutes) is refused');

    // Rate limit per account: 3 self-service links per hour, then the same answer and no mail.
    $guest->post($api, ['action' => 'forgot', 'identifier' => $other['username']]);
    $guest->post($api, ['action' => 'forgot', 'identifier' => $other['username']]);
    $at = $mark();
    $limited = $guest->post($api, ['action' => 'forgot', 'identifier' => $other['username']]);
    usleep(700000);
    $check($limited[0] . ' ' . $limited[1] === $answers['real username'] && $mails($at) === [] && (int)$one("SELECT COUNT(*) FROM password_reset_tokens WHERE user_id={$other['id']}") === 3, 'the 4th request in an hour: same answer, no new link');

    // b. Admin "Send reset link": who may reset whom.
    $at = $mark();
    $r = $who['admin']->post($aapi, ['action' => 'send_reset_link', 'id' => $other['id']]);
    $sentByAdmin = $mails($at)[0] ?? '';
    $check($r[0] === 200 && !str_contains($r[1], 'token') && str_contains($sentByAdmin, 'sent you a link to reset your CSMS password') && $tokenIn($sentByAdmin) !== '', 'Admin emails a link to Acad Office; the admin sees no password or link');
    $check((int)$one("SELECT created_by_user_id FROM password_reset_tokens WHERE user_id={$other['id']} ORDER BY id DESC LIMIT 1") === $who['admin_id'], 'the link records who sent it');
    $check($who['admin']->post($aapi, ['action' => 'send_reset_link', 'id' => $admin2['id']])[0] === 403, 'Admin cannot reset an Admin');
    $check($who['admin']->post($aapi, ['action' => 'send_reset_link', 'id' => $who['superadmin_id']])[0] === 403 && $who['admin']->post($aapi, ['action' => 'set_temp_password', 'id' => $who['superadmin_id'], 'confirm_identity' => '1'])[0] === 403, 'Admin cannot reset a Super Admin');
    $check($who['admin']->post($aapi, ['action' => 'send_reset_link', 'id' => $who['admin_id']])[0] === 403 && $who['superadmin']->post($aapi, ['action' => 'set_temp_password', 'id' => $who['superadmin_id'], 'confirm_identity' => '1'])[0] === 403, 'nobody resets their own account through the admin actions');
    $check($who['superadmin']->post($aapi, ['action' => 'send_reset_link', 'id' => $admin2['id']])[0] === 200, 'Super Admin may reset an Admin');
    $check($who['superadmin']->post($aapi, ['action' => 'send_reset_link', 'id' => $inactive['id']])[0] === 409, 'a deactivated account is refused until reactivated');
    $check($who['admin']->post($aapi, ['action' => 'send_reset_link', 'id' => $noMail['id']])[0] === 422, 'no working email: use a temporary password');
    $get = $who['admin']->req("$aapi?action=get&id={$noMail['id']}")[2]['user']['reset'] ?? [];
    $check(($get['allowed'] ?? null) === true && ($get['has_email'] ?? null) === false, 'Edit User knows the account can be reset but has no email');

    // c. Temporary password: confirmation, shown once, forced change, 24 hours, sessions signed out.
    $session = new ResetClient($port);
    $session->login($noMail['username'], $noMail['password']);
    $check($who['admin']->post($aapi, ['action' => 'set_temp_password', 'id' => $noMail['id']])[0] === 422, 'the identity confirmation is required');
    $r = $who['admin']->post($aapi, ['action' => 'set_temp_password', 'id' => $noMail['id'], 'confirm_identity' => '1']);
    $temp = (string)($r[2]['temporary_password'] ?? '');
    $check($r[0] === 200 && strlen($temp) === 16 && preg_match('/[A-Z]/', $temp) && preg_match('/[a-z]/', $temp) && preg_match('/\d/', $temp), 'strong temporary password shown once');
    $u = $db->query("SELECT must_change_password, TIMESTAMPDIFF(MINUTE, NOW(), temp_password_expires_at) AS left_min FROM users WHERE id={$noMail['id']}")->fetch_assoc();
    $check((int)$u['must_change_password'] === 1 && (int)$u['left_min'] >= 1435 && (int)$u['left_min'] <= 1440, 'must change it; it ends in 24 hours');
    $check($session->req('dashboard/dashboard.php')[0] === 302, "the person's open session was signed out");
    $temporary = new ResetClient($port);
    $r = $temporary->login($noMail['username'], $temp);
    $check($r[0] === 200 && ($r[2]['must_change_password'] ?? false) === true && ($r[2]['redirect'] ?? '') === '../dashboard/account.php', 'the temporary password signs in to Account Settings');
    $temporary->req('dashboard/dashboard.php');
    $check(str_ends_with($temporary->location, '/dashboard/account.php'), 'nothing else opens before a new password is set');
    $temporary->req('dashboard/account.php');
    $check($temporary->post('shared/auth_actions.php', ['action' => 'change_password', 'current_password' => $temp, 'new_password' => 'short-1', 'confirm_password' => 'short-1'])[0] === 422, 'the new password must be 12+ when replacing a temporary one');
    $check($temporary->post('shared/auth_actions.php', ['action' => 'change_password', 'current_password' => $temp, 'new_password' => 'Faculty-Strong-2026', 'confirm_password' => 'Faculty-Strong-2026'])[0] === 200
        && (int)$one("SELECT must_change_password FROM users WHERE id={$noMail['id']}") === 0 && $one("SELECT temp_password_expires_at FROM users WHERE id={$noMail['id']}") === null, 'after the change the account is normal again');
    $check($temporary->req('dashboard/dashboard.php')[0] === 200, 'Account Settings change keeps this session');
    $adminName = (string)$one("SELECT TRIM(CONCAT(first_name, ' ', last_name)) FROM users WHERE id={$who['admin_id']}");
    $n = $db->query("SELECT body FROM notifications WHERE id > $notificationStart AND user_id={$noMail['id']} AND title='Password reset'")->fetch_row()[0] ?? '';
    $check(str_starts_with($n, "Your password was reset by $adminName (Admin) on ") && str_contains($n, ' 202'), 'notification: reset by <Name> (<Role>) on <date time>');
    // The 24 hours: an expired temporary password cannot sign in.
    $at = $mark();
    $r = $who['superadmin']->post($aapi, ['action' => 'set_temp_password', 'id' => $staff['id'], 'confirm_identity' => '1']);
    $mail = $mails($at)[0] ?? '';
    $check(str_contains($mail, 'Subject: Your CSMS password was reset') && str_contains($mail, '(Super Admin) on ') && !str_contains($mail, (string)($r[2]['temporary_password'] ?? 'x')), 'email: reset by <Name> (<Role>), without the password');
    $db->query("UPDATE users SET temp_password_expires_at = NOW() - INTERVAL 1 MINUTE WHERE id={$staff['id']}");
    $r = (new ResetClient($port))->login($staff['username'], (string)($r[2]['temporary_password'] ?? ''));
    $check($r[0] === 403 && str_contains($r[2]['message'] ?? '', 'temporary password has expired'), 'an expired temporary password cannot sign in');

    // Nothing secret in the audit log; every reset is audited with method and actor.
    $rows = $db->query("SELECT action, metadata_json, description FROM audit_logs WHERE id > $auditStart")->fetch_all(MYSQLI_ASSOC);
    $blob = json_encode($rows);
    $check(!str_contains($blob, $temp) && !str_contains($blob, $token) && !str_contains($blob, 'NewPass-2026') && !str_contains($blob, $staff['email']), 'no password, token or email in the audit log');
    $actions = array_count_values(array_column($rows, 'action'));
    $check(($actions['ACCOUNT_PASSWORD_RESET_LINK_SENT'] ?? 0) === 2 && ($actions['ACCOUNT_PASSWORD_TEMPORARY_SET'] ?? 0) === 2 && ($actions['ACCOUNT_PASSWORD_RESET'] ?? 0) === 1 && ($actions['ACCOUNT_PASSWORD_CHANGE'] ?? 0) === 1, 'audit: link sent, temporary set, reset, change');

    // Rate limit per address: 10 requests an hour, then the same answer and no mail (last, it blocks this address for an hour).
    $used = (int)$one("SELECT COUNT(*) FROM audit_logs WHERE action='AUTH_PASSWORD_RESET_REQUEST' AND ip_address='127.0.0.1' AND created_at >= NOW() - INTERVAL 1 HOUR");
    for ($i = $used; $i < 10; $i++) $guest->post($api, ['action' => 'forgot', 'identifier' => "nobody{$i}_$suffix"]);
    $at = $mark();
    $r = $guest->post($api, ['action' => 'forgot', 'identifier' => $admin2['username']]);
    usleep(700000);
    $outcome = json_decode((string)$one("SELECT metadata_json FROM audit_logs WHERE action='AUTH_PASSWORD_RESET_REQUEST' ORDER BY id DESC LIMIT 1"), true)['outcome'] ?? '';
    $check($r[0] . ' ' . $r[1] === $answers['real username'] && $mails($at) === [] && $outcome === 'limited_ip', 'the 11th request from one address in an hour: same answer, nothing sent');
} finally {
    if ($made) {
        $ids = implode(',', $made);
        $db->query("DELETE FROM notifications WHERE user_id IN ($ids) OR id > $notificationStart");
        $db->query("DELETE FROM password_reset_tokens WHERE user_id IN ($ids)");
        $db->query("DELETE FROM user_roles WHERE user_id IN ($ids)");
        $db->query("DELETE FROM users WHERE id IN ($ids)");
    }
    $db->query("DELETE FROM audit_logs WHERE id > $auditStart");
    foreach ($procs as $p) proc_terminate($p);
    array_map('unlink', glob($tmp . '/*') ?: []); @rmdir($tmp);
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks password reset checks\n";
exit($failures ? 1 : 0);
