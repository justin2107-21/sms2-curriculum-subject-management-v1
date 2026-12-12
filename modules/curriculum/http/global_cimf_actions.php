<?php

require_once __DIR__ . '/support.php';
require_once __DIR__ . '/../services/CIMFProfileRegistry.php';
require_once __DIR__ . '/../services/CIMFGlobalContextBuilder.php';
require_once __DIR__ . '/../services/CIMFConfig.php';
require_once __DIR__ . '/../services/CIMFPromptBuilder.php';
require_once __DIR__ . '/../services/OpenAIClient.php';
require_once __DIR__ . '/../services/GroqProvider.php';
require_once __DIR__ . '/../services/CIMFAIProviderFactory.php';
require_once __DIR__ . '/../services/CIMFResponseValidator.php';
require_once __DIR__ . '/../services/CIMFService.php';
require_once __DIR__ . '/../services/CIMFAssistantService.php';

require_http_method(['POST']);
require_valid_csrf_token();
try {
    $string = static fn(string $key) => is_string($_POST[$key] ?? null) ? trim($_POST[$key]) : '';
    $operation = $string('operation');
    if (!in_array($operation, ['analyze', 'context', 'panel', 'card', 'typed', 'feedback'], true)) throw new InvalidArgumentException('Unknown CIMF operation.');
    $typed = $operation === 'typed' || ($operation === 'analyze' && $string('action') === 'ask');
    $question = $string('question');
    // Panel, card, typed and feedback requests are checked against the page they come from.
    $pageOperation = $typed || in_array($operation, ['panel', 'card', 'feedback'], true);
    $profile = $pageOperation
        ? CIMFProfileRegistry::validatePage($string('route'), $string('profile'), $string('page_token'))
        : CIMFProfileRegistry::validate($string('route'), $string('profile'), $string('action'), $string('page_token'));
    require_permission($profile['route_permission'], true);
    require_permission($profile['permission'], true);
    $raw = json_decode($string('context'), true);
    if (!is_array($raw)) throw new InvalidArgumentException('Invalid CIMF context.');
    $input = CIMFProfileRegistry::contextInput($profile, $raw);
    CurriculumReadScope::enforceInput($conn, $input);
    if ($operation === 'feedback') {
        // One audit entry per rated answer: the rating, page, version and a hash of the action or question; never the answer, and at most
        // the first 200 characters of the question with e-mail addresses and long numbers masked.
        $rating = $string('rating'); $ref = $string('ref'); $about = $string('subject_type'); $subject = $string('subject');
        if (!in_array($rating, ['up', 'down'], true) || !preg_match('/^[a-z0-9]{8,40}$/', $ref) || !in_array($about, ['action', 'question'], true) || $subject === '' || mb_strlen($subject) > CIMFScope::MAX_LENGTH)
            throw new InvalidArgumentException('Invalid CIMF feedback.');
        $_SESSION['_cimf_feedback'] ??= [];
        if (!isset($_SESSION['_cimf_feedback'][$ref])) {
            $_SESSION['_cimf_feedback'] = array_slice($_SESSION['_cimf_feedback'], -199, null, true) + [$ref => 1];
            $version = (int)($input['curriculum_version_id'] ?? 0) ?: null;
            $excerpt = $about === 'question' ? (string)preg_replace(['/[^\s@]+@[^\s@]+/', '/\d{5,}/'], ['[email]', '[number]'], mb_substr($subject, 0, 200)) : null;
            audit_log('CIMF_FEEDBACK', 'cimf_feedback', $version, 'CIMF answer rated ' . ($rating === 'up' ? 'helpful' : 'not helpful') . ' on ' . $profile['title'], [
                'event' => 'cimf_feedback', 'rating' => $rating, 'page' => $profile['route'], 'profile' => $profile['id'], 'version_id' => $version, 'answer_kind' => substr($string('kind'), 0, 30),
                'action' => $about === 'action' ? substr($subject, 0, 60) : null, 'question_hash' => $about === 'question' ? hash('sha256', CIMFScope::normalize($subject)) : null, 'question_excerpt' => $excerpt]);
        }
        json_response(true, 'Thanks for the feedback.');
    }
    if ($pageOperation) {
        if ($typed && ($question === '' || mb_strlen($question) > CIMFScope::MAX_LENGTH)) throw new InvalidArgumentException('Enter a question about this page of up to 600 characters.');
        $assistant = new CIMFAssistantService($conn, curriculum_actor_id(), CIMFConfig::load());
        if ($operation === 'panel') json_response(true, 'Panel ready.', ['panel' => $assistant->panel($profile, $input)]);
        $assistant->regenerate($string('regenerate') === '1');
        if ($typed) {
            $history = json_decode($string('history'), true);
            $history = is_array($history) ? CIMFChat::history($history) : [];
            if ($string('stream') === '1') {
                // Server-sent events: answer text as it arrives, then the checked card. Proxies must not buffer it.
                @ini_set('zlib.output_compression', '0');
                while (ob_get_level() > 0) ob_end_clean();
                header('Content-Type: text/event-stream; charset=utf-8');
                header('Cache-Control: no-cache, no-transform');
                header('X-Accel-Buffering: no');
                $send = static function (array $event): bool {
                    echo 'data: ', json_encode($event, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE), "\n\n";
                    flush();
                    return !connection_aborted();
                };
                echo ': ', str_repeat(' ', 2048), "\n\n";
                flush();
                try {
                    $card = $assistant->typed($profile, $input, $question, $history, $send);
                } catch (Throwable $error) {
                    error_log('[CIMF] category=INTERNAL_' . get_class($error) . ' task=chat');
                    $card = ['state' => 'fixed', 'verdict' => CIMFChat::UNREACHABLE, 'findings' => [], 'tiles' => []];
                }
                $send(['type' => 'final', 'card' => $card]);
                exit;
            }
            json_response(true, 'CIMF result ready.', ['card' => $assistant->typed($profile, $input, $question, $history)]);
        }
        json_response(true, 'CIMF result ready.', ['card' => $assistant->run($profile, $string('action'), $input)]);
    }
    $context = (new CIMFGlobalContextBuilder($conn))->build($profile, $string('action'), $input, $question);
    if ($operation === 'context') json_response(true, 'Stored context ready.', ['display' => $context['display']]);
    $config = CIMFConfig::load(); $status = CIMFConfig::status($config);
    $report = $context['deterministic'] ?? null;
    $findingsOnly = static fn(string $s) => json_response(true, 'CSMS findings ready. The AI explanation is unavailable.', ['deterministic' => $report, 'notice' => CIMFConfig::message($s), 'display' => $context['display'], 'source' => 'CSMS findings']);
    if ($status !== 'SUCCESS' && $report) $findingsOnly($status);
    if ($status !== 'SUCCESS') {
        error_log('[CIMF] profile=' . $profile['id'] . ' status=' . $status . ' category=CONFIGURATION');
        json_response(false, CIMFConfig::message($status), ['status' => $status], 503);
    }
    $prompt = CIMFPromptBuilder::global($profile, $string('action'), $context, $question);
    $validation = $context + ['profile' => $profile['id']];
    $actor = curriculum_actor_id();
    // Provider latency must not hold the PHP session lock and stall other CSMS requests.
    session_write_close();
    $result = CIMFService::forConfig($config)->analyze($config, $prompt, $context['allowed'], 'global_advisory', $validation, $question);
    $status = (string)($result['status'] ?? 'PROVIDER_ERROR');
    $usage = $result['usage'] ?? [];
    $logAction = CIMFProfileRegistry::usageAction($profile['id'], $string('action'));
    try {
        $stmt = $conn->prepare('INSERT INTO cimf_ai_logs (user_id, curriculum_version_id, action_name, status_name, http_status, input_tokens, output_tokens, total_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        $version = $context['version_id']; $http = (int)($result['http_status'] ?? 0);
        $in = (int)($usage['input_tokens'] ?? 0); $out = (int)($usage['output_tokens'] ?? 0); $total = (int)($usage['total_tokens'] ?? 0);
        $stmt->bind_param('iissiiii', $actor, $version, $logAction, $status, $http, $in, $out, $total);
        $stmt->execute(); $stmt->close();
    } catch (Throwable $ignored) { error_log('[CIMF] category=USAGE_LOG_UNAVAILABLE'); }
    if ($status !== 'SUCCESS' && $report) $findingsOnly($status);
    if ($status !== 'SUCCESS') {
        $category = preg_replace('/[^A-Z0-9_]/', '', (string)($result['diagnostic']['category'] ?? $status));
        error_log('[CIMF] profile=' . $profile['id'] . ' status=' . $status . ' category=' . $category . ' http=' . (int)($result['http_status'] ?? 0));
        json_response(false, CIMFConfig::message($status), ['status' => $status], 503);
    }
    json_response(true, 'CIMF advisory ready.', ['analysis' => $result['analysis'], 'display' => $context['display'], 'source' => 'AI advisory', 'deterministic' => $report]);
} catch (InvalidArgumentException | DomainValidationException $error) {
    json_response(false, $error->getMessage(), [], 422);
} catch (DomainNotFoundException $error) {
    json_response(false, $error->getMessage(), [], 404);
} catch (Throwable $error) {
    error_log('[CIMF] category=INTERNAL_' . get_class($error));
    json_response(false, 'CIMF could not complete this request. Existing CSMS functions remain available.', ['status' => 'PROVIDER_ERROR'], 503);
}
