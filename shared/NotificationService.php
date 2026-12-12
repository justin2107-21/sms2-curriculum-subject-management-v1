<?php
// In-app notifications (migration 037, topbar bell). Writers run inside the caller's open transaction, on the caller's
// connection, so a notification exists only if the action committed. The actor never receives their own notification.
// Stored text: title and a short body (at most 140 characters); never a password, OTP or email address.

final class NotificationService
{
    public const RETENTION_DAYS = 90;
    public const LIST_LIMIT = 10;
    public const BODY_MAX = 140;
    public const BUILDER_PATH = 'modules/curriculum/pages/curriculum_builder.php';
    public const ACCOUNT_PATH = 'dashboard/account.php';

    public function __construct(private mysqli $db) {}

    // ---- writers ------------------------------------------------------------------------------------------------

    /** Inserts one row per recipient, skipping the actor and duplicates. Returns how many were written. */
    public function notify(array $userIds, ?int $actor, string $type, string $title, string $body, ?string $link = null, array $scope = []): int
    {
        $ids = array_values(array_unique(array_filter(array_map('intval', $userIds), static fn(int $id): bool => $id > 0 && $id !== $actor)));
        if (!$ids) return 0;
        $title = self::clip($title, 120);
        $body = self::clip($body, self::BODY_MAX);
        $program = isset($scope['program_id']) ? (int)$scope['program_id'] : null;
        $curriculum = isset($scope['curriculum_id']) ? (int)$scope['curriculum_id'] : null;
        $version = isset($scope['version_id']) ? (int)$scope['version_id'] : null;
        $stmt = $this->db->prepare('INSERT INTO notifications (user_id, type, title, body, link_url, program_id, curriculum_id, version_id, actor_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        foreach ($ids as $id) {
            $stmt->bind_param('issssiiii', $id, $type, $title, $body, $link, $program, $curriculum, $version, $actor);
            $stmt->execute();
        }
        $stmt->close();
        return count($ids);
    }

    /** Submitted for review: every active Acad Office user. */
    public function versionSubmitted(int $versionId, int $actor): int
    {
        $v = $this->versionContext($versionId);
        if (!$v) return 0;
        return $this->notify($this->activeUsersWithRole('acad_office'), $actor, 'review_submitted', 'Submitted for review',
            $v['label'] . ' was submitted by ' . $this->personName($actor) . '.', $v['link'], $v['scope']);
    }

    /** Approved: the submitter (with the reason) and every active Acad Faculty user. Returned: the submitter (with the reason). */
    public function versionDecided(int $versionId, string $decision, string $reason, int $actor, ?int $submitter): int
    {
        $v = $this->versionContext($versionId);
        if (!$v) return 0;
        $name = $this->personName($actor);
        $reason = trim(preg_replace('/\s+/u', ' ', $reason) ?? '');
        if ($decision === 'approve') {
            $sent = $submitter ? $this->notify([$submitter], $actor, 'review_approved', 'Approved',
                $v['label'] . ' was approved by ' . $name . '. Reason: ' . $reason, $v['link'], $v['scope']) : 0;
            return $sent + $this->notify($this->activeUsersWithRole('acad_faculty'), $actor, 'version_approved', 'New approved curriculum',
                $v['label'] . ' was approved.', $v['link'], $v['scope']);
        }
        return $submitter ? $this->notify([$submitter], $actor, 'review_returned', 'Returned for changes',
            $v['label'] . ' was returned by ' . $name . '. Reason: ' . $reason, $v['link'], $v['scope']) : 0;
    }

    /** Role change or (de)activation of another user's account. A deactivated user sees it once reactivated. */
    public function accountChanged(int $userId, int $actor, ?string $newRole, ?bool $activated): int
    {
        $name = $this->personName($actor);
        $sent = 0;
        if ($newRole !== null) {
            $sent += $this->notify([$userId], $actor, 'role_changed', 'Role changed', 'Your role was changed to ' . $newRole . ' by ' . $name . '.', self::ACCOUNT_PATH);
        }
        if ($activated !== null) {
            $sent += $this->notify([$userId], $actor, $activated ? 'account_activated' : 'account_deactivated',
                $activated ? 'Account activated' : 'Account deactivated',
                'Your account was ' . ($activated ? 'activated' : 'deactivated') . ' by ' . $name . '.', self::ACCOUNT_PATH);
        }
        return $sent;
    }

    /** Password reset or change: tells the person (the actor, when there is one, never gets their own). The text carries no password. */
    public function passwordChanged(int $userId, ?int $actor, string $body): int
    {
        $reset = str_starts_with($body, 'Your password was reset');
        return $this->notify([$userId], $actor, 'password_reset', $reset ? 'Password reset' : 'Password changed', $body, self::ACCOUNT_PATH);
    }

    // ---- readers (own notifications only) -----------------------------------------------------------------------

    /** Unread count and the latest items; with $sinceId only newer items. Removes the user's rows past retention first. */
    public function feed(int $userId, ?int $sinceId = null, int $limit = self::LIST_LIMIT): array
    {
        $this->cleanup($userId);
        $limit = max(1, min(self::LIST_LIMIT, $limit));
        $since = max(0, (int)$sinceId);
        $stmt = $this->db->prepare('SELECT n.id, n.type, n.title, n.body, n.link_url, UNIX_TIMESTAMP(n.created_at) AS created_ts, n.read_at, c.curriculum_code
            FROM notifications n LEFT JOIN curricula c ON c.id = n.curriculum_id
            WHERE n.user_id = ? AND n.id > ? ORDER BY n.id DESC LIMIT ?');
        $stmt->bind_param('iii', $userId, $since, $limit);
        $stmt->execute();
        $items = array_map(static fn(array $r): array => [
            'id' => (int)$r['id'], 'type' => $r['type'], 'title' => $r['title'], 'body' => $r['body'], 'link' => $r['link_url'],
            'context' => $r['curriculum_code'], 'created_ts' => (int)$r['created_ts'], 'unread' => $r['read_at'] === null,
        ], $stmt->get_result()->fetch_all(MYSQLI_ASSOC));
        $stmt->close();
        $stmt = $this->db->prepare('SELECT COALESCE(SUM(read_at IS NULL), 0), COALESCE(MAX(id), 0), UNIX_TIMESTAMP() FROM notifications WHERE user_id = ?');
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        [$unread, $latest, $now] = array_map('intval', $stmt->get_result()->fetch_row());
        $stmt->close();
        return ['unread' => $unread, 'latest_id' => $latest, 'now' => $now, 'items' => $items];
    }

    /** Marks one of the user's own notifications read. Someone else's: forbidden; unknown: not found. */
    public function markRead(int $userId, int $id): void
    {
        $stmt = $this->db->prepare('SELECT user_id FROM notifications WHERE id = ?');
        $stmt->bind_param('i', $id);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_row();
        $stmt->close();
        if (!$row) throw new OutOfBoundsException('Notification not found.');
        if ((int)$row[0] !== $userId) throw new NotificationForbidden('You can only open your own notifications.');
        $stmt = $this->db->prepare('UPDATE notifications SET read_at = NOW() WHERE id = ? AND user_id = ? AND read_at IS NULL');
        $stmt->bind_param('ii', $id, $userId);
        $stmt->execute();
        $stmt->close();
    }

    public function markAllRead(int $userId): int
    {
        $stmt = $this->db->prepare('UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL');
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $count = $stmt->affected_rows;
        $stmt->close();
        return $count;
    }

    /** Cheap: one indexed delete of this user's rows older than the retention window. */
    public function cleanup(int $userId): void
    {
        $days = self::RETENTION_DAYS;
        $stmt = $this->db->prepare('DELETE FROM notifications WHERE user_id = ? AND created_at < NOW() - INTERVAL ? DAY');
        $stmt->bind_param('ii', $userId, $days);
        $stmt->execute();
        $stmt->close();
    }

    // ---- helpers ------------------------------------------------------------------------------------------------

    private function activeUsersWithRole(string $role): array
    {
        $stmt = $this->db->prepare('SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
            WHERE r.name = ? AND r.is_active = 1 AND u.is_active = 1');
        $stmt->bind_param('s', $role);
        $stmt->execute();
        $ids = array_map('intval', array_column($stmt->get_result()->fetch_all(MYSQLI_NUM), 0));
        $stmt->close();
        return $ids;
    }

    /** "<Program> · <Curriculum> · <Version>", the Builder link on that version, and the scope ids. */
    private function versionContext(int $versionId): ?array
    {
        $stmt = $this->db->prepare('SELECT v.id, v.version_label, c.id AS curriculum_id, c.curriculum_code, p.id AS program_id, p.program_code
            FROM curriculum_versions v JOIN curricula c ON c.id = v.curriculum_id JOIN academic_programs p ON p.id = c.academic_program_id WHERE v.id = ?');
        $stmt->bind_param('i', $versionId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if (!$row) return null;
        $scope = ['program_id' => (int)$row['program_id'], 'curriculum_id' => (int)$row['curriculum_id'], 'version_id' => (int)$row['id']];
        return [
            'label' => $row['program_code'] . ' · ' . $row['curriculum_code'] . ' · ' . $row['version_label'],
            'link' => self::BUILDER_PATH . '?' . http_build_query($scope),
            'scope' => $scope,
        ];
    }

    private function personName(int $userId): string
    {
        $stmt = $this->db->prepare("SELECT TRIM(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))), username FROM users WHERE id = ?");
        $stmt->bind_param('i', $userId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_row();
        $stmt->close();
        if (!$row) return 'someone';
        return $row[0] !== '' ? $row[0] : (string)$row[1];
    }

    private static function clip(string $text, int $max): string
    {
        $text = trim($text);
        return mb_strlen($text) <= $max ? $text : rtrim(mb_substr($text, 0, $max - 1)) . '…';
    }
}

final class NotificationForbidden extends RuntimeException {}
