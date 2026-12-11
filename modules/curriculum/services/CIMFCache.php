<?php

/**
 * Small file cache for the AI part of CIMF cards, outside the web root (system temp dir, or CIMF_CACHE_DIR). No schema.
 *   get/put : an AI answer per key, with a time to live (the caller builds the key from version, action, role and a hash of the facts)
 *   cooldown: after a provider limit (429, 413), no AI call until the provider's retry-after has passed
 * A failure to read or write the cache never fails the card: it only means the AI service is asked again.
 */
final class CIMFCache
{
    public const TTL = 600;
    private string $dir;

    public function __construct(?string $dir = null)
    {
        $this->dir = rtrim($dir ?? ((string)(getenv('CIMF_CACHE_DIR') ?: '') ?: sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'csms-cimf-cache'), '/\\');
    }

    public static function key(array $parts): string
    {
        return hash('sha256', (string)json_encode($parts, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
    }

    private function path(string $key): string
    {
        return $this->dir . DIRECTORY_SEPARATOR . preg_replace('/[^a-z0-9_]/', '', $key) . '.json';
    }

    public function get(string $key): ?array
    {
        $raw = @file_get_contents($this->path($key));
        $entry = $raw === false ? null : json_decode($raw, true);
        if (!is_array($entry) || (int)($entry['expires'] ?? 0) < time()) return null;
        return is_array($entry['value'] ?? null) ? $entry['value'] : null;
    }

    public function put(string $key, array $value, int $ttl = self::TTL): void
    {
        if (!is_dir($this->dir) && !@mkdir($this->dir, 0700, true) && !is_dir($this->dir)) return;
        $file = $this->path($key);
        $tmp = $file . '.' . bin2hex(random_bytes(4));
        if (@file_put_contents($tmp, json_encode(['expires' => time() + $ttl, 'value' => $value])) !== false) @rename($tmp, $file);
        @unlink($tmp);
    }

    /** Seconds left before the AI service may be called again (0 = no cooldown). */
    public function cooldown(): int
    {
        $until = (int)($this->get('provider_cooldown')['until'] ?? 0);
        return max(0, $until - time());
    }

    public function startCooldown(int $seconds): void
    {
        $seconds = max(1, min($seconds, 3600));
        $this->put('provider_cooldown', ['until' => time() + $seconds], $seconds);
    }
}
