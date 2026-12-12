<?php
// Account emails over the OTP mailer's SMTP settings (OtpMailer::deliver): password reset link and "your password was changed".
// The reset link is the only place a token appears; nothing here is logged. The link host comes from APP_BASE_URL (see baseUrl()).

require_once __DIR__ . '/OtpMailer.php';

final class AccountMailer
{
    /**
     * Absolute URL of the application root, with a trailing slash. APP_BASE_URL wins. Without it only a loopback host (local XAMPP,
     * tests) is trusted: a request's Host header is attacker-controlled, and a link to a foreign host would leak the token.
     */
    public static function baseUrl(): ?string
    {
        $configured = trim((string)getenv('APP_BASE_URL'));
        if ($configured !== '') {
            return filter_var($configured, FILTER_VALIDATE_URL) !== false && preg_match('#^https?://#i', $configured) ? rtrim($configured, '/') . '/' : null;
        }
        $host = strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
        $name = preg_replace('/:\d+$/', '', $host);
        if (!in_array($name, ['localhost', '127.0.0.1', '[::1]'], true)) return null;
        $https = strtolower((string)($_SERVER['HTTPS'] ?? '')) !== '' && strtolower((string)($_SERVER['HTTPS'] ?? '')) !== 'off';
        $script = str_replace('\\', '/', (string)($_SERVER['SCRIPT_NAME'] ?? ''));
        $root = preg_replace('~/(?:auth|shared|admin|dashboard|modules)/.*$~', '', $script);
        return ($https ? 'https' : 'http') . '://' . $host . rtrim((string)$root, '/') . '/';
    }

    public static function resetUrl(string $token): ?string
    {
        $base = self::baseUrl();
        return $base === null ? null : $base . 'auth/reset_password.php?token=' . $token;
    }

    public static function sendResetLink(string $to, string $displayName, string $url, int $minutes, ?array $by): bool
    {
        $lead = $by
            ? $by['name'] . ($by['role'] !== '' ? ' (' . $by['role'] . ')' : '') . ' sent you a link to reset your CSMS password.'
            : 'We received a request to reset your CSMS password.';
        $note = 'This link works once and expires in ' . $minutes . ' minutes. If you did not expect it, ignore this email: your password stays the same.';
        $text = 'Hello ' . self::name($displayName) . ",\n\n" . $lead . "\n\nReset your password: " . $url . "\n\n" . $note . "\n\nBestlink College of the Philippines - Curriculum & Subject Management System\n";
        $html = self::page($displayName, [$lead], ['Reset password', $url], $note);
        return OtpMailer::deliver($to, $displayName, 'Reset your CSMS password', $html, $text);
    }

    /** $message is the same text as the notification ("Your password was changed on ..."). */
    public static function sendChanged(string $to, string $displayName, string $message): bool
    {
        $subject = str_starts_with($message, 'Your password was reset') ? 'Your CSMS password was reset' : 'Your CSMS password was changed';
        $text = 'Hello ' . self::name($displayName) . ",\n\n" . $message . "\n\nBestlink College of the Philippines - Curriculum & Subject Management System\n";
        return OtpMailer::deliver($to, $displayName, $subject, self::page($displayName, [$message], null, ''), $text);
    }

    private static function name(string $displayName): string { return trim($displayName) !== '' ? trim($displayName) : 'there'; }

    /** Table layout, inline CSS, web-safe fonts, no remote images: the same look as the sign-in code email. */
    private static function page(string $displayName, array $paragraphs, ?array $button, string $note): string
    {
        $e = static fn(string $v): string => htmlspecialchars($v, ENT_QUOTES, 'UTF-8');
        $body = '<p style="margin:0 0 12px 0;">Hello ' . $e(self::name($displayName)) . ',</p>';
        foreach ($paragraphs as $p) $body .= '<p style="margin:0 0 12px 0;">' . $e($p) . '</p>';
        $cta = '';
        if ($button) {
            $cta = '<tr><td align="center" style="padding:8px 28px 12px 28px;"><a href="' . $e($button[1]) . '" style="display:inline-block;background-color:#2163c5;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;line-height:22px;text-decoration:none;padding:12px 28px;border-radius:8px;">' . $e($button[0]) . '</a></td></tr>'
                . '<tr><td style="padding:0 28px 8px 28px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:19px;color:#4b5563;word-break:break-all;">If the button does not work, copy this address into your browser:<br>' . $e($button[1]) . '</td></tr>';
        }
        $noteRow = $note !== '' ? '<tr><td style="padding:12px 28px 24px 28px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:21px;color:#4b5563;">' . $e($note) . '</td></tr>' : '<tr><td style="padding:0 0 16px 0;"></td></tr>';
        return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>CSMS</title></head>'
            . '<body style="margin:0;padding:0;background-color:#eef2f8;">'
            . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef2f8;"><tr><td align="center" style="padding:24px 12px;">'
            . '<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:480px;background-color:#ffffff;border:1px solid #dfe4ee;border-radius:8px;">'
            . '<tr><td style="background-color:#2163c5;padding:20px 28px;border-radius:8px 8px 0 0;font-family:Georgia,\'Times New Roman\',serif;font-size:22px;line-height:28px;color:#ffffff;">Curriculum &amp; Subject Management System</td></tr>'
            . '<tr><td style="padding:28px 28px 8px 28px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1f2937;">' . $body . '</td></tr>'
            . $cta . $noteRow
            . '<tr><td style="padding:14px 28px;border-top:1px solid #dfe4ee;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6b7280;">Bestlink College of the Philippines</td></tr>'
            . '</table></td></tr></table></body></html>';
    }
}
