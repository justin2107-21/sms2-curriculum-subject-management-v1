<?php

require_once __DIR__ . '/../validators/DomainExceptions.php';
require_once __DIR__ . '/../../../shared/audit.php';
require_once __DIR__ . '/../../../shared/NotificationService.php';

/**
 * Submit / approve / return for BCP curriculum versions (direct approval: no reference, baseline, source or evidence is
 * needed, see submitBlocker()). Writes the review_status column and the review-events table from migration 021.
 * Technical status, version role, baseline and references are not touched.
 * A version under review or approved is already protected by CurriculumVersionEditPolicy.
 */
final class CurriculumReviewService
{
    private const MAX_REASON = 2000;
    /** Separation of duties: the workflow role a step needs on top of its permission. A Super Admin or Admin holding the
     * permission (Super Admin is granted every permission) still cannot submit or decide unless it also has this role. */
    public const SUBMIT_ROLE = 'staff';
    public const DECIDE_ROLE = 'acad_office';
    public const SUBMIT_FORBIDDEN = 'Only Staff submits curricula for review.';
    public const DECIDE_FORBIDDEN = 'Only the Academic Office decides on curricula.';

    public static function maySubmit(?int $userId): bool
    {
        return $userId !== null && user_can($userId, 'curriculum.review.submit') && in_array(self::SUBMIT_ROLE, get_user_roles($userId), true);
    }

    public static function mayDecide(?int $userId): bool
    {
        return $userId !== null && user_can($userId, 'curriculum.review.decide') && in_array(self::DECIDE_ROLE, get_user_roles($userId), true);
    }

    public function __construct(private mysqli $db) {}

    /** can_submit / can_decide also need the workflow role when $actor is given. */
    public function history(int $versionId, ?int $actor = null): array
    {
        $version = $this->version($versionId, false);
        $blocker = self::submitBlocker($version, $this->placementCount($versionId));
        $stmt = $this->db->prepare(
            "SELECT e.id, e.action, e.previous_status, e.new_status, e.comments, e.created_at,
                    TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS actor_name, e.actor_user_id,
                    (SELECT GROUP_CONCAT(r.display_name ORDER BY r.name SEPARATOR ', ') FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                     WHERE ur.user_id = e.actor_user_id) AS actor_role_label
             FROM curriculum_version_review_events e JOIN users u ON u.id = e.actor_user_id
             WHERE e.curriculum_version_id = ? ORDER BY e.id DESC");
        $stmt->bind_param('i', $versionId);
        $stmt->execute();
        $events = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
        $stmt->close();
        // A details change (see recordDetailsChange()) made after the last Returned decision is flagged, so the re-review shows
        // what changed since the return.
        $lastReturn = 0;
        foreach ($events as $event) if ($event['action'] === 'return') { $lastReturn = (int)$event['id']; break; }
        foreach ($events as &$event) {
            $event['details_change'] = $event['action'] === self::DETAILS_ACTION;
            $event['changed_since_return'] = $event['details_change'] && $lastReturn > 0 && (int)$event['id'] > $lastReturn;
            unset($event['id']);
        }
        unset($event);
        return ['version_id' => $versionId, 'review_status' => $version['review_status'], 'version_role' => $version['version_role'],
            'can_submit' => $blocker === null && ($actor === null || self::maySubmit($actor)), 'submit_blocker' => $blocker,
            'can_decide' => $version['review_status'] === 'under_review' && ($actor === null || self::mayDecide($actor)), 'events' => $events];
    }

    public function submit(int $versionId, string $comment, int $actor): string
    {
        if (!self::maySubmit($actor)) throw new DomainForbiddenException(self::SUBMIT_FORBIDDEN);
        // The version row is locked first (transition), then its placements are counted, so a concurrent edit cannot
        // empty the plan between the check and the status change (edits take the same version locks).
        return $this->transition($versionId, $actor, 'submit', 'under_review', $comment, function (array $version) use ($versionId): void {
            $blocker = self::submitBlocker($version, $this->placementCount($versionId));
            if ($blocker !== null) throw new DomainConflictException($blocker);
        });
    }

    public function decide(int $versionId, string $decision, string $reason, int $actor): string
    {
        if (!self::mayDecide($actor)) throw new DomainForbiddenException(self::DECIDE_FORBIDDEN);
        if (!in_array($decision, ['approve', 'return'], true)) {
            throw new DomainValidationException('Choose approve or return.');
        }
        if (trim($reason) === '') {
            throw new DomainValidationException('Enter the reason for this decision.');
        }
        $target = $decision === 'approve' ? 'approved' : 'returned';
        return $this->transition($versionId, $actor, $decision, $target, $reason, function (array $version) use ($versionId, $actor): void {
            if ($version['review_status'] !== 'under_review') {
                throw new DomainConflictException('Only a version under review can be approved or returned.');
            }
            if ($this->lastSubmitter($versionId) === $actor) {
                throw new DomainConflictException('You submitted this version, so another reviewer must decide it.');
            }
        });
    }

    /**
     * Why this version cannot be submitted, or null when it can. Direct approval (client answer Q1b: a changed curriculum
     * becomes a new curriculum, not a revision): any BCP version that is not the CHED sample, not archived, not a protected
     * reference, in Draft or Returned, and with at least one subject placed. No baseline, source, evidence or classification.
     * Existing proposed revisions follow the same rule.
     */
    public static function submitBlocker(array $version, int $placements): ?string
    {
        if (($version['record_source'] ?? null) !== null) return 'The CHED sample is a reference, not BCP data, so it cannot be submitted for review.';
        if (($version['status'] ?? null) === 'archived') return 'An archived version cannot be submitted for review.';
        if (($version['version_role'] ?? null) === 'reference') return 'A protected reference cannot be submitted for review.';
        if (!in_array($version['review_status'] ?? null, ['not_started', 'draft', 'returned'], true)) {
            return 'Only a draft or returned version can be submitted for review.';
        }
        if ($placements < 1) return 'Add at least one subject before submitting for review.';
        return null;
    }

    private function placementCount(int $versionId): int
    {
        $stmt = $this->db->prepare('SELECT COUNT(*) FROM curriculum_version_subjects WHERE curriculum_version_id = ?');
        $stmt->bind_param('i', $versionId);
        $stmt->execute();
        $count = (int)$stmt->get_result()->fetch_row()[0];
        $stmt->close();
        return $count;
    }

    private function transition(int $versionId, int $actor, string $action, string $target, string $comment, callable $guard): string
    {
        $comment = trim($comment);
        if (mb_strlen($comment) > self::MAX_REASON) {
            throw new DomainValidationException('The comment is too long.');
        }
        $this->db->begin_transaction();
        try {
            $version = $this->version($versionId, true);
            $guard($version);
            $previous = $version['review_status'];
            $submitter = $action === 'submit' ? null : $this->lastSubmitter($versionId);
            $stmt = $this->db->prepare('UPDATE curriculum_versions SET review_status = ? WHERE id = ?');
            $stmt->bind_param('si', $target, $versionId);
            $stmt->execute();
            $stmt->close();
            $stmt = $this->db->prepare('INSERT INTO curriculum_version_review_events (curriculum_version_id, actor_user_id, action, previous_status, new_status, comments) VALUES (?, ?, ?, ?, ?, ?)');
            $note = $comment === '' ? null : $comment;
            $stmt->bind_param('iissss', $versionId, $actor, $action, $previous, $target, $note);
            $stmt->execute();
            $stmt->close();
            audit_log_required('CURRICULUM_REVIEW_' . strtoupper($action), 'curriculum_version', $versionId,
                'Curriculum version review status changed.', ['previous_status' => $previous, 'new_status' => $target]);
            // Notifications commit or roll back with the status change; the actor never gets their own.
            $notifications = new NotificationService($this->db);
            if ($action === 'submit') $notifications->versionSubmitted($versionId, $actor);
            else $notifications->versionDecided($versionId, $action, $comment, $actor, $submitter);
            $this->db->commit();
            return $target;
        } catch (Throwable $error) {
            $this->db->rollback();
            throw $error;
        }
    }

    /** Review-history action of a details change (name, code, year, description). Migration 021 allows it; no review step writes it. */
    public const DETAILS_ACTION = 'comment';

    /** One Review history line per affected version, inside the caller's transaction; the review status itself is unchanged. */
    public function recordDetailsChange(array $versions, int $actor, string $text): void
    {
        $stmt = $this->db->prepare('INSERT INTO curriculum_version_review_events (curriculum_version_id, actor_user_id, action, previous_status, new_status, comments) VALUES (?, ?, ?, ?, ?, ?)');
        $action = self::DETAILS_ACTION;
        foreach ($versions as $version) {
            $id = (int)$version['id'];
            $status = (string)$version['review_status'];
            $stmt->bind_param('iissss', $id, $actor, $action, $status, $status, $text);
            $stmt->execute();
        }
        $stmt->close();
    }

    /** "<Name> (<Role>)" for history lines. */
    public function actorLabel(int $actor): string
    {
        $stmt = $this->db->prepare("SELECT TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))) AS name, u.username,
                (SELECT GROUP_CONCAT(r.display_name ORDER BY r.name SEPARATOR ', ') FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id) AS roles
            FROM users u WHERE u.id = ?");
        $stmt->bind_param('i', $actor);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc() ?: [];
        $stmt->close();
        $name = trim((string)($row['name'] ?? '')) !== '' ? trim((string)$row['name']) : (string)($row['username'] ?? 'Unknown user');
        return $name . (($row['roles'] ?? '') !== '' ? ' (' . $row['roles'] . ')' : '');
    }

    private function version(int $versionId, bool $lock): array
    {
        $stmt = $this->db->prepare('SELECT id, version_role, review_status, status, record_source FROM curriculum_versions WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''));
        $stmt->bind_param('i', $versionId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if (!$row) throw new DomainNotFoundException('Curriculum version not found.');
        return $row;
    }

    private function lastSubmitter(int $versionId): ?int
    {
        $stmt = $this->db->prepare("SELECT actor_user_id FROM curriculum_version_review_events WHERE curriculum_version_id = ? AND action = 'submit' ORDER BY id DESC LIMIT 1");
        $stmt->bind_param('i', $versionId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_row();
        $stmt->close();
        return $row ? (int)$row[0] : null;
    }
}
