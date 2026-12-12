<?php
// Public password reset endpoints (no sign-in needed; CSRF on both).
//   POST action=forgot  identifier             ALWAYS the same answer, whether or not the account exists, has an email, or the request was limited.
//   POST action=reset   token, new_password, confirm_password
// The email is sent AFTER the answer is delivered, so the response time does not reveal whether an account exists.

require_once __DIR__ . '/bootstrap.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/NotificationService.php';
require_once __DIR__ . '/AccountMailer.php';

header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');
require_http_method(['POST']);
require_valid_csrf_token();

/** Sends the JSON answer, closes the connection, then runs $after (email). */
function reset_respond_then(bool $ok, string $message, int $status, ?callable $after): void
{
    while (ob_get_level() > 0) ob_end_clean();
    $body = json_encode(['success' => $ok, 'message' => $message]);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Length: ' . strlen($body));
    header('Connection: close');
    echo $body;
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request();
    } else {
        flush();
    }
    ignore_user_abort(true);
    if ($after !== null) {
        try { $after(); } catch (Throwable $error) { log_application_error('Password reset email failed', $error); }
    }
    exit;
}

$action = is_string($_POST['action'] ?? null) ? $_POST['action'] : '';
$ip = trim((string)($_SERVER['REMOTE_ADDR'] ?? ''));
$service = new PasswordResetService($conn);

try {
    if ($action === 'forgot') {
        $generic = "If that account exists, we've sent a reset link to its email.";
        $identifier = trim((string)($_POST['identifier'] ?? ''));
        if ($identifier === '' || mb_strlen($identifier) > 150) json_response(false, 'Enter your username or email.', [], 422);

        $outcome = 'no_account';
        $user = null;
        $mail = null;
        if ($service->requestsFromIp($ip) >= PasswordResetService::IP_LIMIT) {
            $outcome = 'limited_ip';
        } else {
            $user = $service->findAccount($identifier);
            if (!$user) $outcome = 'no_account';
            elseif (!(int)$user['is_active']) $outcome = 'inactive';
            elseif (!PasswordResetService::hasWorkingEmail($user)) $outcome = 'no_email';
            elseif ($service->selfRequestsFor((int)$user['id']) >= PasswordResetService::ACCOUNT_LIMIT) $outcome = 'limited_account';
            else {
                $conn->begin_transaction();
                try {
                    $token = $service->issue((int)$user['id'], null, $ip !== '' ? $ip : null);
                    $conn->commit();
                } catch (Throwable $error) {
                    $conn->rollback();
                    throw $error;
                }
                $outcome = 'sent';
                $mail = ['to' => (string)$user['email'], 'name' => trim($user['first_name'] . ' ' . $user['last_name']), 'token' => $token];
            }
        }
        // Every attempt is audited (it is also what the per-address limit counts). The audit names the outcome, never the token or the address typed.
        audit_log(PasswordResetService::REQUEST_AUDIT, 'user', $user ? (int)$user['id'] : null, 'Password reset requested.', ['outcome' => $outcome]);
        reset_respond_then(true, $generic, 200, $mail === null ? null : static function () use ($mail): void {
            $url = AccountMailer::resetUrl($mail['token']);
            if ($url === null) { error_log('[CSMS] Reset email not sent: set APP_BASE_URL.'); return; }
            AccountMailer::sendResetLink($mail['to'], $mail['name'], $url, PasswordResetService::TOKEN_MINUTES, null);
        });
    }

    if ($action === 'reset') {
        $token = (string)($_POST['token'] ?? '');
        $new = (string)($_POST['new_password'] ?? '');
        $confirm = (string)($_POST['confirm_password'] ?? '');
        if ($new === '' || $confirm === '') json_response(false, 'Enter and confirm the new password.', [], 422);
        $problem = PasswordPolicy::error($new);
        if ($problem !== null) json_response(false, $problem, [], 422);
        if ($new !== $confirm) json_response(false, 'The two passwords do not match.', [], 422);
        try {
            $done = $service->complete($token, $new, $ip !== '' ? $ip : null);
        } catch (PasswordResetInvalid) {
            json_response(false, 'This reset link is invalid or has expired. Request a new one.', [], 400);
        }
        rotate_csrf_token();
        $user = $done['user'];
        reset_respond_then(true, 'Your password was changed. You can sign in now.', 200, static function () use ($user, $done): void {
            if (!PasswordResetService::hasWorkingEmail($user)) return;
            AccountMailer::sendChanged((string)$user['email'], trim($user['first_name'] . ' ' . $user['last_name']), PasswordResetService::changedText($done['by']));
        });
    }

    json_response(false, 'Unknown action.', [], 400);
} catch (Throwable $error) {
    log_application_error('Password reset action failed', $error);
    json_response(false, 'Unable to complete the request at this time.', [], 500);
}
