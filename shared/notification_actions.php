<?php
// Topbar bell (js/notifications.js): the signed-in user's own notifications only. Session auth; CSRF on every write.
//   GET  action=feed [since_id]   unread count + latest items (at most 10; with since_id only newer ones)
//   POST action=read id           mark one read (someone else's: 403)
//   POST action=read_all          mark all read
// A GET poll is passive: it does not count as activity, so polling never keeps an idle session alive.

require_once __DIR__ . '/bootstrap.php';
$lastActivity = $_SESSION['_last_activity_at'] ?? null;
$user = require_authenticated_user(true); // still enforces the idle timeout and account activation
if (request_method() === 'GET' && $lastActivity !== null && isset($_SESSION['_last_activity_at'])) {
    $_SESSION['_last_activity_at'] = $lastActivity; // passive: the poll is not activity
}
session_write_close(); // nothing below writes the session; release its lock so polling never blocks page requests
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/NotificationService.php';

$service = new NotificationService($conn);
$source = request_method() === 'POST' ? $_POST : $_GET;
$action = is_string($source['action'] ?? null) ? $source['action'] : '';
header('Cache-Control: no-store');

try {
    switch ($action) {
        case 'feed':
            require_http_method(['GET']);
            $since = filter_var($_GET['since_id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            json_response(true, 'Notifications loaded.', $service->feed($user['id'], $since === false ? null : $since));

        case 'read':
            require_http_method(['POST']);
            require_valid_csrf_token();
            $id = filter_var($_POST['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            if ($id === false) json_response(false, 'Choose a notification.', [], 422);
            $service->markRead($user['id'], $id);
            json_response(true, 'Notification marked as read.', $service->feed($user['id']));

        case 'read_all':
            require_http_method(['POST']);
            require_valid_csrf_token();
            $service->markAllRead($user['id']);
            json_response(true, 'All notifications marked as read.', $service->feed($user['id']));

        default:
            json_response(false, 'Unknown action.', [], 400);
    }
} catch (NotificationForbidden $error) {
    json_response(false, $error->getMessage(), [], 403);
} catch (OutOfBoundsException $error) {
    json_response(false, $error->getMessage(), [], 404);
}
