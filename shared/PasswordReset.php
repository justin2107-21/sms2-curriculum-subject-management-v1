<?php
// Password reset by emailed link (migration 038) and administrator-set temporary passwords.
// Only the SHA-256 of the 32-byte random token is stored. A link works once and for 30 minutes; a newer link ends the older ones.
// Passwords, tokens and email addresses are never written to the audit log, notifications or any log.

final class PasswordResetInvalid extends RuntimeException {}

final class PasswordPolicy
{
    /** The rules of Account Settings > Change password: 6-72 bytes, no NUL. Replacing a temporary password needs 12+. */
    public static function error(string $new, bool $replacingTemporary = false): ?string
    {
        if (strlen($new) < 6) return 'New password must be at least 6 characters.';
        if (strlen($new) > 72 || strpos($new, "\0") !== false) return 'Use a password of 6 to 72 characters.';
        if ($replacingTemporary && strlen($new) < 12) return 'Temporary passwords must be replaced with a password of 12–72 bytes.';
        return null;
    }

    /** Strong random temporary password, 16 characters, no look-alike characters (shown once to an administrator). */
    public static function temporary(): string
    {
        $sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%&*?'];
        $all = implode('', $sets);
        $chars = [];
        foreach ($sets as $set) $chars[] = $set[random_int(0, strlen($set) - 1)];
        while (count($chars) < 16) $chars[] = $all[random_int(0, strlen($all) - 1)];
        for ($i = count($chars) - 1; $i > 0; $i--) { $j = random_int(0, $i); [$chars[$i], $chars[$j]] = [$chars[$j], $chars[$i]]; }
        return implode('', $chars);
    }
}

/** A session stays valid only while the account's password is the one it was created with (and a temporary password has not expired). */
final class SessionGuard
{
    public static function fingerprint(string $passwordHash): string { return substr(hash('sha256', 'csms-session-v1|' . $passwordHash), 0, 32); }

    /** Called from shared/bootstrap.php on every request: after a password reset or change every older session is signed out. */
    public static function enforce(mysqli $db): void
    {
        $userId = (int)($_SESSION['user_id'] ?? 0);
        if ($userId <= 0) return;
        $stmt = $db->prepare('SELECT password_hash, must_change_password, (temp_password_expires_at IS NOT NULL AND temp_password_expires_at < NOW()) AS temp_expired FROM users WHERE id = ?');
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if (!$row) return; // the usual account checks sign a missing account out
        $fingerprint = self::fingerprint((string)$row['password_hash']);
        if (!isset($_SESSION['_pwd_fp'])) {
            $_SESSION['_pwd_fp'] = $fingerprint; // a session from before this check adopts the current password once
        } elseif (!hash_equals((string)$_SESSION['_pwd_fp'], $fingerprint) || ((int)$row['must_change_password'] === 1 && (int)$row['temp_expired'] === 1)) {
            destroy_authenticated_session();
        }
    }

    /** This session's own password change keeps this session; every other one of the user is signed out. */
    public static function adopt(string $passwordHash): void { $_SESSION['_pwd_fp'] = self::fingerprint($passwordHash); }
}

final class PasswordResetService
{
    public const TOKEN_MINUTES = 30;
    public const ACCOUNT_LIMIT = 3;
    public const IP_LIMIT = 10;
    public const TEMP_HOURS = 24;
    public const REQUEST_AUDIT = 'AUTH_PASSWORD_RESET_REQUEST';

    public function __construct(private mysqli $db) {}

    public static function hashToken(string $token): string { return hash('sha256', $token); }

    /** The account a person typed (username or email), or null. */
    public function findAccount(string $identifier): ?array
    {
        $identifier = trim($identifier);
        if ($identifier === '' || mb_strlen($identifier) > 150) return null;
        $stmt = $this->db->prepare('SELECT id, username, email, first_name, last_name, is_active FROM users WHERE username = ? OR email = ? ORDER BY (username = ?) DESC LIMIT 1');
        $stmt->bind_param('sss', $identifier, $identifier, $identifier);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc() ?: null;
        $stmt->close();
        return $row;
    }

    public static function hasWorkingEmail(array $user): bool
    {
        return filter_var((string)($user['email'] ?? ''), FILTER_VALIDATE_EMAIL) !== false;
    }

    /** Requests from this address in the last hour (every attempt is audited, found or not). */
    public function requestsFromIp(string $ip): int
    {
        $stmt = $this->db->prepare('SELECT COUNT(*) FROM audit_logs WHERE action = ? AND ip_address = ? AND created_at >= NOW() - INTERVAL 1 HOUR');
        $action = self::REQUEST_AUDIT;
        $stmt->bind_param('ss', $action, $ip);
        $stmt->execute();
        $n = (int)$stmt->get_result()->fetch_row()[0];
        $stmt->close();
        return $n;
    }

    /** Links this person asked for themselves in the last hour. */
    public function selfRequestsFor(int $userId): int
    {
        $stmt = $this->db->prepare('SELECT COUNT(*) FROM password_reset_tokens WHERE user_id = ? AND created_by_user_id IS NULL AND created_at >= NOW() - INTERVAL 1 HOUR');
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $n = (int)$stmt->get_result()->fetch_row()[0];
        $stmt->close();
        return $n;
    }

    /** A new link ends the older ones. Runs inside the caller's transaction when there is one. Returns the raw token (emailed, never stored). */
    public function issue(int $userId, ?int $createdBy, ?string $ip): string
    {
        $stmt = $this->db->prepare('UPDATE password_reset_tokens SET expires_at = NOW() WHERE user_id = ? AND used_at IS NULL AND expires_at > NOW()');
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $stmt->close();
        $token = bin2hex(random_bytes(32));
        $hash = self::hashToken($token);
        $minutes = self::TOKEN_MINUTES;
        $stmt = $this->db->prepare('INSERT INTO password_reset_tokens (user_id, token_hash, created_by_user_id, expires_at, ip) VALUES (?, ?, ?, NOW() + INTERVAL ? MINUTE, ?)');
        $stmt->bind_param('isiis', $userId, $hash, $createdBy, $minutes, $ip);
        $stmt->execute();
        $stmt->close();
        return $token;
    }

    /** The unused, unexpired link's row (with the account), or null. Does not change anything. */
    public function inspect(string $token): ?array
    {
        if (!preg_match('/^[a-f0-9]{64}$/', $token)) return null;
        $hash = self::hashToken($token);
        $stmt = $this->db->prepare('SELECT t.id AS token_id, t.created_by_user_id, u.id, u.username, u.email, u.first_name, u.last_name
            FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
            WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > NOW() AND u.is_active = 1');
        $stmt->bind_param('s', $hash);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc() ?: null;
        $stmt->close();
        return $row;
    }

    /**
     * Sets the new password with a valid link: one transaction (password, link used, other links ended, audit, notification).
     * The caller has checked PasswordPolicy and sends the "changed" email after this returns.
     * @return array{user: array, by: ?array} by = the administrator who sent the link, when there was one
     */
    public function complete(string $token, string $newPassword, ?string $ip): array
    {
        if (!preg_match('/^[a-f0-9]{64}$/', $token)) throw new PasswordResetInvalid('invalid');
        $hash = self::hashToken($token);
        $this->db->begin_transaction();
        try {
            $stmt = $this->db->prepare('SELECT t.id AS token_id, t.created_by_user_id, u.id, u.username, u.email, u.first_name, u.last_name
                FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
                WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > NOW() AND u.is_active = 1 FOR UPDATE');
            $stmt->bind_param('s', $hash);
            $stmt->execute();
            $row = $stmt->get_result()->fetch_assoc();
            $stmt->close();
            if (!$row) throw new PasswordResetInvalid('invalid');
            $userId = (int)$row['id'];
            $newHash = password_hash($newPassword, PASSWORD_DEFAULT);
            $stmt = $this->db->prepare('UPDATE users SET password_hash = ?, must_change_password = 0, temp_password_expires_at = NULL WHERE id = ?');
            $stmt->bind_param('si', $newHash, $userId);
            $stmt->execute();
            $stmt->close();
            $stmt = $this->db->prepare('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = ?');
            $tokenId = (int)$row['token_id'];
            $stmt->bind_param('i', $tokenId);
            $stmt->execute();
            $stmt->close();
            $stmt = $this->db->prepare('UPDATE password_reset_tokens SET expires_at = NOW() WHERE user_id = ? AND used_at IS NULL AND expires_at > NOW()');
            $stmt->bind_param('i', $userId);
            $stmt->execute();
            $stmt->close();
            $by = $row['created_by_user_id'] !== null ? $this->person((int)$row['created_by_user_id']) : null;
            $this->audit('ACCOUNT_PASSWORD_RESET', $userId, $by ? (int)$row['created_by_user_id'] : null, $by ? 'admin_link' : 'self_service', $ip);
            (new NotificationService($this->db))->passwordChanged($userId, null, self::changedText($by));
            $this->db->commit();
            return ['user' => $row, 'by' => $by];
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
    }

    /** Administrator sets a temporary password: shown once by the caller, must be changed at the next sign-in, ends after 24 hours. */
    public function setTemporary(int $targetId, int $actor, string $temporary, ?string $ip): void
    {
        $hash = password_hash($temporary, PASSWORD_DEFAULT);
        $hours = self::TEMP_HOURS;
        $this->db->begin_transaction();
        try {
            $stmt = $this->db->prepare('UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_expires_at = NOW() + INTERVAL ? HOUR WHERE id = ?');
            $stmt->bind_param('sii', $hash, $hours, $targetId);
            $stmt->execute();
            $stmt->close();
            $stmt = $this->db->prepare('UPDATE password_reset_tokens SET expires_at = NOW() WHERE user_id = ? AND used_at IS NULL AND expires_at > NOW()');
            $stmt->bind_param('i', $targetId);
            $stmt->execute();
            $stmt->close();
            $by = $this->person($actor, true);
            $this->audit('ACCOUNT_PASSWORD_TEMPORARY_SET', $targetId, $actor, 'temporary_password', $ip);
            (new NotificationService($this->db))->passwordChanged($targetId, $actor, self::resetText($by));
            $this->db->commit();
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
    }

    /** Audit entry: actor (current session or none), target, method, IP. No password and no token. */
    public function audit(string $action, int $targetId, ?int $actorId, string $method, ?string $ip): void
    {
        $descriptions = ['ACCOUNT_PASSWORD_RESET' => 'Password reset with an emailed link.', 'ACCOUNT_PASSWORD_TEMPORARY_SET' => 'Administrator set a temporary password.',
            'ACCOUNT_PASSWORD_RESET_LINK_SENT' => 'Administrator sent a password reset link.'];
        audit_log_required($action, 'user', $targetId, $descriptions[$action] ?? 'Password reset.', ['method' => $method, 'actor_user_id' => $actorId, 'target_user_id' => $targetId, 'ip' => $ip]);
    }

    /** "<Name> (<Role>)" or null; with $required a missing person is an error. */
    public function person(int $userId, bool $required = false): ?array
    {
        $stmt = $this->db->prepare("SELECT TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))) AS name, u.username,
                (SELECT GROUP_CONCAT(r.display_name ORDER BY r.name SEPARATOR ', ') FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS role
            FROM users u WHERE u.id = ?");
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc() ?: null;
        $stmt->close();
        if (!$row) {
            if ($required) throw new RuntimeException('Account not found.');
            return null;
        }
        return ['name' => $row['name'] !== '' ? $row['name'] : (string)$row['username'], 'role' => (string)($row['role'] ?? '')];
    }

    /** Manila date and time, like the topbar clock. */
    public static function when(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('Asia/Manila')))->format('M j, Y g:i A');
    }

    public static function resetText(?array $by): string
    {
        $who = $by ? $by['name'] . ($by['role'] !== '' ? ' (' . $by['role'] . ')' : '') : 'an administrator';
        return 'Your password was reset by ' . $who . ' on ' . self::when() . ". If this wasn't you, contact the Academic Office.";
    }

    public static function changedText(?array $by): string
    {
        return $by ? self::resetText($by) : 'Your password was changed on ' . self::when() . ". If this wasn't you, contact the Academic Office.";
    }
}
