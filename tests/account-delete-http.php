<?php
// Admin account deletion over real HTTP with real sign-in. Uses sms_db_uitest only; creates disposable rows there and removes them.
// Audit entries written by the test stay (the audit log is append-only).
// Usage (DB_NAME=sms_db_uitest): php tests/account-delete-http.php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('DB_NAME') !== 'sms_db_uitest') { fwrite(STDERR, "Refusing: set DB_NAME=sms_db_uitest\n"); exit(1); }
require_once __DIR__ . '/../shared/database_config.php';
$db = csms_database_connect(csms_database_config());
// Notifications this test causes (migration 037) are removed at the end.
$notificationStart = (int)$db->query('SELECT COALESCE(MAX(id), 0) FROM notifications')->fetch_row()[0];
$creds = [];
foreach (file(__DIR__ . '/../.env.uitest', FILE_IGNORE_NEW_LINES) as $line) if (preg_match('/^(UITEST_\w+)=(.*)$/', $line, $m)) $creds[$m[1]] = $m[2];

$port = 8098;
$log = tempnam(sys_get_temp_dir(), 'acctdel');
$env = getenv(); $env['APP_ENV'] = 'development'; $env['SMS_SESSION_COOKIE_SECURE'] = '0'; $env['CIMF_AI_ENABLED'] = 'false'; $env['OTP_ENABLED'] = '0';
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)], [0 => ['pipe', 'r'], 1 => ['file', $log, 'a'], 2 => ['file', $log, 'a']], $pipes, dirname(__DIR__), $env, ['bypass_shell' => true]);
for ($i = 0; $i < 40; $i++) { $c = @stream_socket_client("tcp://127.0.0.1:$port", $e, $s, .2); if ($c) { fclose($c); break; } usleep(100000); }

final class DeleteClient {
    private array $cookies = []; public string $csrf = '';
    public function __construct(private int $port) {}
    public function req(string $path, array $post = null): array {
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
    public function post(string $path, array $data): array { return $this->req($path, $data + ['_csrf_token' => $this->csrf]); }
}
$login = static function (string $key) use ($creds, $port): DeleteClient {
    $c = new DeleteClient($port); $c->req('auth/signin.php');
    $up = strtoupper($key);
    [$s] = $c->req('shared/auth_actions.php', ['action' => 'login', 'username' => $creds["UITEST_{$up}_USER"], 'password' => $creds["UITEST_{$up}_PASS"], '_csrf_token' => $c->csrf]);
    if ($s !== 200) throw new RuntimeException("login $key: $s");
    $c->req('dashboard/account.php');
    return $c;
};
$failures = 0; $checks = 0;
$truth = static function (bool $ok, string $label) use (&$failures, &$checks): void { $checks++; if (!$ok) { $failures++; echo "FAIL $label\n"; } };
$expect = static function (int $status, ?string $message, array $res, string $label) use ($truth): void {
    $truth($res[0] === $status && ($message === null || ($res[2]['message'] ?? null) === $message), "$label: wanted $status got {$res[0]} " . substr((string)($res[2]['message'] ?? ''), 0, 120));
};
$one = static fn(string $sql) => ($db->query($sql)->fetch_row() ?: [null])[0];
$exists = static fn(int $id): bool => (int)$one("SELECT COUNT(*) FROM users WHERE id=$id") === 1;

$made = []; $subjectBefore = null; $personnel = 0; $version = 0; $aiLog = 0; $temporary = [];
try {
    $sa = $login('superadmin'); $admin = $login('admin'); $staff = $login('staff');
    $userId = static fn(string $n): int => (int)$one("SELECT id FROM users WHERE username='$n'");
    $roleId = static fn(string $n): int => (int)$one("SELECT id FROM roles WHERE name='$n'");
    $accounts = 'admin/account_actions.php'; $suffix = bin2hex(random_bytes(3));
    $create = static function (string $name, int $active) use ($sa, $accounts, $roleId, &$made, &$temporary): int {
        $res = $sa->post($accounts, ['action' => 'save', 'username' => $name, 'email' => "$name@uitest.invalid", 'first_name' => 'T', 'last_name' => 'U', 'role_id' => $roleId('staff'), 'is_active' => $active]);
        if ($res[0] !== 200) throw new RuntimeException("create $name: {$res[0]}");
        $temporary[$name] = (string)$res[2]['temporary_password'];
        return $made[] = (int)$res[2]['user']['id'];
    };
    $remove = static fn(int $id, string $confirm): array => ['action' => 'delete', 'id' => $id, 'confirm_username' => $confirm];
    // Deactivation through the normal Edit User save: an administrator's action done TO the account.
    $deactivate = static function (int $id, string $name) use ($sa, $accounts, $roleId): void {
        $res = $sa->post($accounts, ['action' => 'save', 'id' => $id, 'username' => $name, 'email' => "$name@uitest.invalid", 'first_name' => 'T', 'last_name' => 'U', 'role_id' => $roleId('staff'), 'is_active' => 0]);
        if ($res[0] !== 200) throw new RuntimeException("deactivate $name: {$res[0]}");
    };
    $historyMessage = 'This account has activity history and cannot be deleted. Keep it deactivated so the history stays linked to the person.';

    $activeName = "Del.Active_$suffix"; $active = $create($activeName, 1);
    $cleanName = "Del.Clean_$suffix"; $clean = $create($cleanName, 1); $deactivate($clean, $cleanName);
    $archiverName = "del.arch_$suffix"; $archiver = $create($archiverName, 0);
    $linkedName = "del.link_$suffix"; $linked = $create($linkedName, 0);

    // Method, CSRF and sign-in come before any rule.
    $expect(405, 'Method not allowed.', $sa->req("$accounts?action=delete&id=$clean"), 'GET delete');
    $expect(403, null, $sa->req($accounts, $remove($clean, $cleanName)), 'missing CSRF');
    $guest = new DeleteClient($port); $guest->req('auth/signin.php');
    $expect(401, null, $guest->post($accounts, $remove($clean, $cleanName)), 'signed out');
    // Role: Admin and Staff cannot delete.
    $expect(403, 'Only a Super Admin can delete accounts.', $admin->post($accounts, $remove($clean, $cleanName)), 'Admin delete');
    $expect(403, null, $staff->post($accounts, $remove($clean, $cleanName)), 'Staff delete');
    // Rules.
    $expect(422, 'Account not found.', $sa->post($accounts, $remove(2000000000, 'nobody')), 'unknown account');
    $self = $userId($creds['UITEST_SUPERADMIN_USER']);
    $expect(422, 'You cannot delete your own account.', $sa->post($accounts, $remove($self, $creds['UITEST_SUPERADMIN_USER'])), 'delete self');
    $expect(422, 'Deactivate the account first.', $sa->post($accounts, $remove($active, $activeName)), 'delete active');
    foreach (['', 'wrong', strtolower($cleanName), "$cleanName ", " $cleanName"] as $typed) $expect(422, 'Type the username to confirm.', $sa->post($accounts, $remove($clean, $typed)), "confirmation '$typed'");
    $expect(422, 'Type the username to confirm.', $sa->post($accounts, ['action' => 'delete', 'id' => $clean]), 'confirmation missing');
    $truth($exists($self) && $exists($active) && $exists($clean), 'every refusal kept the account');

    // archived_by has no foreign key (migration 015): refused by the check, and the account stays.
    $subjectBefore = $db->query('SELECT id,archived_by FROM subjects ORDER BY id LIMIT 1')->fetch_assoc();
    $db->query("UPDATE subjects SET archived_by=$archiver WHERE id=" . (int)$subjectBefore['id']);
    $expect(409, 'This account is recorded as having archived records and cannot be deleted. Keep it deactivated.', $sa->post($accounts, $remove($archiver, $archiverName)), 'archived_by reference');
    $truth($exists($archiver) && (int)$one("SELECT COUNT(*) FROM user_roles WHERE user_id=$archiver") === 1, 'the archiver and its role stay');
    // A restricting foreign key: the database refuses, the transaction rolls back, the message shows no SQL.
    $version = (int)$one('SELECT id FROM curriculum_versions ORDER BY id LIMIT 1');
    $db->query("INSERT INTO curriculum_version_personnel(curriculum_version_id,user_id,responsibility) VALUES($version,$linked,'preparer')"); $personnel = (int)$db->insert_id;
    $res = $sa->post($accounts, $remove($linked, $linkedName));
    $expect(409, 'This account has linked records and cannot be deleted. Keep it deactivated.', $res, 'restricting foreign key');
    $truth(!preg_match('/SQL|constraint|curriculum_version/i', $res[1]), 'no SQL or table names in the response');
    $truth($exists($linked) && (int)$one("SELECT COUNT(*) FROM user_roles WHERE user_id=$linked") === 1, 'the linked account and its role stay');
    $truth((int)$one("SELECT COUNT(*) FROM audit_logs WHERE action='USER_DELETE' AND entity_id IN ($active,$clean,$archiver,$linked)") === 0, 'refusals write no USER_DELETE entry');

    // Activity history: an account that signed in once stays, even after deactivation.
    $usedName = "del.used_$suffix"; $used = $create($usedName, 1);
    $own = new DeleteClient($port); $own->req('auth/signin.php');
    $expect(200, null, $own->post('shared/auth_actions.php', ['action' => 'login', 'username' => $usedName, 'password' => $temporary[$usedName]]), 'the new account signs in once');
    $deactivate($used, $usedName);
    $truth((int)$one("SELECT COUNT(*) FROM audit_logs WHERE user_id=$used AND action='AUTH_LOGIN_SUCCESS'") === 1, 'the sign-in is stored against the account itself');
    $expect(409, $historyMessage, $sa->post($accounts, $remove($used, $usedName)), 'account with audit history');
    $truth($exists($used) && (int)$one("SELECT COUNT(*) FROM user_roles WHERE user_id=$used") === 1 && (int)$one("SELECT COUNT(*) FROM audit_logs WHERE user_id=$used") >= 1, 'it stays, with its role and its history still linked');
    // The other half of the definition: an AI usage row alone is history too.
    $aiName = "del.ai_$suffix"; $ai = $create($aiName, 0);
    $db->query("INSERT INTO cimf_ai_logs(user_id,action_name,status_name) VALUES($ai,'dashboard:ask','SUCCESS')"); $aiLog = (int)$db->insert_id;
    $expect(409, $historyMessage, $sa->post($accounts, $remove($ai, $aiName)), 'account with AI usage history');
    $truth($exists($ai), 'it stays');
    $truth((int)$one("SELECT COUNT(*) FROM audit_logs WHERE action='USER_DELETE' AND entity_id IN ($used,$ai)") === 0, 'history refusals write no USER_DELETE entry');

    // An inactive account whose only entries are administrator actions done TO it (created, role assigned, deactivated) is deleted.
    $done = array_column($db->query("SELECT DISTINCT action FROM audit_logs WHERE entity_type='user' AND entity_id=$clean")->fetch_all(MYSQLI_ASSOC), 'action');
    $truth(!array_diff(['USER_ACCOUNT_CREATE', 'RBAC_ROLE_ASSIGNMENT', 'USER_ACCOUNT_DEACTIVATE'], $done), 'admin actions are logged about the account: ' . implode(',', $done));
    $truth((int)$one("SELECT COUNT(*) FROM audit_logs WHERE user_id=$clean") === 0 && (int)$one("SELECT COUNT(*) FROM cimf_ai_logs WHERE user_id=$clean") === 0, 'but none of them is activity by the account itself');
    $expect(200, 'Account deleted.', $sa->post($accounts, $remove($clean, $cleanName)), 'delete inactive account');
    $truth(!$exists($clean) && (int)$one("SELECT COUNT(*) FROM user_roles WHERE user_id=$clean") === 0, 'the account and its role assignment are gone');
    $entries = $db->query("SELECT user_id,entity_type,metadata_json FROM audit_logs WHERE action='USER_DELETE' AND entity_id=$clean")->fetch_all(MYSQLI_ASSOC);
    $truth(count($entries) === 1 && (int)$entries[0]['user_id'] === $self && $entries[0]['entity_type'] === 'user', 'one USER_DELETE entry by the acting Super Admin');
    $meta = json_decode($entries[0]['metadata_json'] ?? '{}', true);
    $truth($meta === ['username' => $cleanName, 'role' => 'staff'] || $meta === ['role' => 'staff', 'username' => $cleanName], 'the entry holds the username and role only');
    $expect(422, 'Account not found.', $sa->post($accounts, $remove($clean, $cleanName)), 'second delete');

    // The page: delete markup for a Super Admin only.
    $truth(str_contains($sa->req('admin/users.php')[1], 'id="adminDeleteSection"'), 'Super Admin has the delete section');
    $truth(!str_contains($admin->req('admin/users.php')[1], 'adminDelete'), 'Admin gets no delete markup');
} finally {
    $db->query("DELETE FROM notifications WHERE id > $notificationStart");
    if ($aiLog) $db->query("DELETE FROM cimf_ai_logs WHERE id=$aiLog");
    if ($personnel) $db->query("DELETE FROM curriculum_version_personnel WHERE id=$personnel");
    if ($subjectBefore) $db->query('UPDATE subjects SET archived_by=' . ($subjectBefore['archived_by'] === null ? 'NULL' : (int)$subjectBefore['archived_by']) . ' WHERE id=' . (int)$subjectBefore['id']);
    foreach ($made as $id) { $db->query("DELETE FROM user_roles WHERE user_id=$id"); $db->query("DELETE FROM users WHERE id=$id"); }
    proc_terminate($server);
    @unlink($log);
}
echo $failures ? "FAILED $failures of $checks\n" : "PASS $checks checks\n";
exit($failures ? 1 : 0);
