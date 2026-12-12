<?php

require_once __DIR__ . '/CIMFAIProviderInterface.php';

final class GroqProvider implements CIMFAIProviderInterface
{
    public function __construct(private $transport = null) {}

    private const URL = 'https://api.groq.com/openai/v1/chat/completions';

    public function request(array $config, array $prompt): array
    {
        return $this->send(self::URL, $config, self::payload($config, $prompt), !empty($prompt['raw']));
    }

    /** Chat payload: system, the conversation so far (prompt['history']), then this turn. A raw prompt is answered in free text. */
    private static function payload(array $config, array $prompt): array
    {
        $schema = $prompt['text']['format']['schema'] ?? null;
        $instructions = (string)($prompt['instructions'] ?? '');
        if (is_array($schema)) $instructions .= "\nReturn only JSON matching this schema:\n" . json_encode($schema, JSON_UNESCAPED_UNICODE);
        $messages = [['role' => 'system', 'content' => $instructions]];
        foreach ($prompt['history'] ?? [] as $turn) $messages[] = ['role' => $turn['role'] === 'assistant' ? 'assistant' : 'user', 'content' => (string)$turn['text']];
        $messages[] = ['role' => 'user', 'content' => (string)($prompt['input'] ?? '')];
        $payload = ['model' => $config['model'], 'temperature' => empty($prompt['raw']) ? 0.1 : 0.3, 'reasoning_effort' => $config['reasoning_effort'] ?? 'low', 'messages' => $messages,
            'max_completion_tokens' => (int)($prompt['max_output_tokens'] ?? 3000)];
        if (empty($prompt['raw'])) $payload['response_format'] = ['type' => 'json_object'];
        return $payload;
    }

    /**
     * The same call, streamed (server-sent events): $onDelta gets the whole text so far after each chunk and returns false to stop
     * (the user pressed Stop or left). Returns the request() result shape; ABORTED when stopped.
     */
    public function stream(array $config, array $prompt, callable $onDelta): array
    {
        if (!function_exists('curl_init')) return ['status' => 'NETWORK_ERROR'];
        $json = json_encode(self::payload($config, $prompt) + ['stream' => true], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($json === false) return ['status' => 'INVALID_RESPONSE'];
        $text = ''; $buffer = ''; $raw = ''; $usage = []; $finish = ''; $aborted = false; $retryAfter = null;
        $curl = curl_init(self::URL);
        curl_setopt_array($curl, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $json, CURLOPT_RETURNTRANSFER => false,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $config['api_key'], 'Content-Type: application/json', 'Accept: text/event-stream'],
            CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 30, CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_HEADERFUNCTION => static function ($c, string $line) use (&$retryAfter): int { if (preg_match('/^retry-after:\s*(\d+)/i', $line, $m)) $retryAfter = (int)$m[1]; return strlen($line); },
            CURLOPT_WRITEFUNCTION => static function ($c, string $chunk) use (&$text, &$buffer, &$raw, &$usage, &$finish, &$aborted, $onDelta): int {
                if ((int)curl_getinfo($c, CURLINFO_RESPONSE_CODE) !== 200) { $raw .= $chunk; return strlen($chunk); }
                $buffer .= $chunk;
                while (($end = strpos($buffer, "\n")) !== false) {
                    $line = trim(substr($buffer, 0, $end));
                    $buffer = substr($buffer, $end + 1);
                    if (!str_starts_with($line, 'data:')) continue;
                    $data = trim(substr($line, 5));
                    if ($data === '[DONE]') continue;
                    $event = json_decode($data, true);
                    if (!is_array($event)) continue;
                    $usage = $event['usage'] ?? $event['x_groq']['usage'] ?? $usage;
                    $finish = (string)($event['choices'][0]['finish_reason'] ?? $finish);
                    $delta = $event['choices'][0]['delta']['content'] ?? '';
                    if (is_string($delta) && $delta !== '') {
                        $text .= $delta;
                        if ($onDelta($text) === false) { $aborted = true; return 0; }
                    }
                }
                return strlen($chunk);
            }]);
        $ok = curl_exec($curl); $errno = curl_errno($curl); $http = (int)curl_getinfo($curl, CURLINFO_HTTP_CODE); curl_close($curl);
        $counts = ['input_tokens' => (int)($usage['prompt_tokens'] ?? 0), 'output_tokens' => (int)($usage['completion_tokens'] ?? 0), 'total_tokens' => (int)($usage['total_tokens'] ?? 0)];
        if ($aborted) return ['status' => 'ABORTED', 'http_status' => $http, 'usage' => $counts];
        if ($http !== 200 && $http !== 0) return $this->send(self::URL, $config, [], true, ['body' => $raw, 'http_status' => $http, 'retry_after' => $retryAfter]);
        if ($ok === false || $text === '') return ['status' => $errno === CURLE_OPERATION_TIMEDOUT ? 'TIMEOUT' : ($ok === false ? 'NETWORK_ERROR' : 'INVALID_RESPONSE'), 'http_status' => $http, 'usage' => $counts, 'body' => $text];
        return ['status' => 'SUCCESS', 'body' => $text, 'http_status' => $http, 'usage' => $counts, 'streamed' => true, 'diagnostic' => ['finish_reason' => substr($finish, 0, 30)]];
    }

    /** @param ?array $received a response already read (the stream's error body), so only its status is mapped */
    private function send(string $url, array $config, array $payload, bool $raw = false, ?array $received = null): array
    {
        $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if ($json === false) return ['status' => 'INVALID_RESPONSE'];
        if ($received !== null) $response = $received;
        elseif ($this->transport !== null) $response = ($this->transport)($url, $config['api_key'], $json);
        else {
            if (!function_exists('curl_init')) return ['status' => 'NETWORK_ERROR'];
            $curl = curl_init($url);
            curl_setopt_array($curl, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $json, CURLOPT_RETURNTRANSFER => true,
                CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $config['api_key'], 'Content-Type: application/json'],
                CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 15, CURLOPT_FOLLOWLOCATION => false,
                // Retry-After of a limit response (seconds), so CIMF waits that long before asking again.
                CURLOPT_HEADERFUNCTION => static function ($c, string $line) use (&$retryAfter): int { if (preg_match('/^retry-after:\s*(\d+)/i', $line, $m)) $retryAfter = (int)$m[1]; return strlen($line); }]);
            $retryAfter = null;
            $body = curl_exec($curl); $errno = curl_errno($curl); $http = (int)curl_getinfo($curl, CURLINFO_HTTP_CODE); curl_close($curl);
            if ($body === false) return ['status' => $errno === CURLE_OPERATION_TIMEDOUT ? 'TIMEOUT' : 'NETWORK_ERROR'];
            $response = ['body' => $body, 'http_status' => $http, 'retry_after' => $retryAfter];
        }
        if (!is_array($response)) return ['status' => 'NETWORK_ERROR'];
        $body = $response['body'] ?? false; $http = (int)($response['http_status'] ?? 0);
        if ($body === false) return ['status' => ($response['timeout'] ?? false) ? 'TIMEOUT' : 'NETWORK_ERROR'];
        $data = is_array($body) ? $body : json_decode((string)$body, true);
        if ($http < 200 || $http >= 300) {
            $providerError = is_array($data) && is_array($data['error'] ?? null) ? $data['error'] : [];
            return ['status' => match (true) {
                $http === 401 || $http === 403 => 'AUTH_FAILED', $http === 429 => 'RATE_LIMITED', $http === 413 => 'REQUEST_TOO_LARGE',
                $http >= 500 => 'PROVIDER_ERROR', default => 'PROVIDER_ERROR',
            }, 'http_status' => $http, 'retry_after' => isset($response['retry_after']) ? (int)$response['retry_after'] : null, 'diagnostic' => ['category' => 'PROVIDER_HTTP_ERROR',
                'provider_code' => substr((string)($providerError['code'] ?? ''), 0, 80)]];
        }
        $text = $data['choices'][0]['message']['content'] ?? null;
        $finish = (string)($data['choices'][0]['finish_reason'] ?? '');
        if (!is_string($text) || (!$raw && json_decode($text, true) === null)) return ['status' => 'INVALID_RESPONSE', 'http_status' => $http,
            'diagnostic' => ['category' => $finish === 'length' ? 'TRUNCATED_OUTPUT' : 'MALFORMED_JSON', 'finish_reason' => substr($finish, 0, 30)]];
        $usage = $data['usage'] ?? [];
        return ['status' => 'SUCCESS', 'body' => $text, 'http_status' => $http, 'usage' => [
            'input_tokens' => (int)($usage['prompt_tokens'] ?? 0), 'output_tokens' => (int)($usage['completion_tokens'] ?? 0),
            'total_tokens' => (int)($usage['total_tokens'] ?? 0)], 'diagnostic' => ['finish_reason' => substr($finish, 0, 30)]];
    }
}
