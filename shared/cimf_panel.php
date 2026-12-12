<?php
require_once __DIR__ . '/../modules/curriculum/services/CIMFProfileRegistry.php';
$cimfScriptPath = str_replace('\\', '/', (string)($_SERVER['SCRIPT_NAME'] ?? ''));
$cimfRoute = null;
foreach (array_keys(CIMFProfileRegistry::routes()) as $candidate) {
    if (str_ends_with($cimfScriptPath, '/' . $candidate)) { $cimfRoute = $candidate; break; }
}
$cimfProfile = $cimfRoute ? CIMFProfileRegistry::forRoute($cimfRoute) : null;
if (!$cimfProfile || !current_user_id() || !user_can(current_user_id(), $cimfProfile['route_permission'])
    || !user_can(current_user_id(), $cimfProfile['permission'])) return;
$cimfRoot = $APP_ROOT ?? '../';
$cimfEscape = static fn($value) => htmlspecialchars((string)$value, ENT_QUOTES, 'UTF-8');
$cimfVersion = (string)filemtime(__DIR__ . '/../js/cimf-panel.js');
$cimfFirstName = trim((string)(current_user()['first_name'] ?? ''));
// The tab's chat thread lives in sessionStorage under this key; a new sign-in (new session id) starts a new thread.
$cimfThreadKey = substr(hash('sha256', session_id() . '|cimf|' . current_user_id()), 0, 16);
$cimfIcon = $cimfEscape($cimfRoot) . 'images/CIMF%20ICON%20BUTTON.png';
?>
<?php if (!str_contains($cimfRoute, 'modules/curriculum/')): ?>
<link rel="stylesheet" href="<?= $cimfEscape($cimfRoot) ?>modules/curriculum/assets/curriculum.css">
<?php endif; ?>
<link rel="stylesheet" href="<?= $cimfEscape($cimfRoot) ?>css/cimf-panel.css?v=<?= (int)filemtime(__DIR__ . '/../css/cimf-panel.css') ?>">
<button type="button" id="csmsCimfLauncher" aria-label="Ask CIMF" title="Ask CIMF" aria-controls="csmsCimfPanel" aria-expanded="false"><img src="<?= $cimfIcon ?>" alt="" aria-hidden="true" width="42" height="42"></button>
<!-- Floating, non-modal chat panel. Action cards come from server queries (CIMFAssistantService); typed questions are answered from
     the records this user may read (CIMFChat) and AI text is labelled as such. Nothing here changes a record. Built by js/cimf-panel.js. -->
<section id="csmsCimfPanel" role="dialog" aria-modal="false" aria-labelledby="csmsCimfTitle" aria-describedby="csmsCimfSubtitle" tabindex="-1" hidden
    data-profile="<?= $cimfEscape($cimfProfile['id']) ?>" data-route="<?= $cimfEscape($cimfRoute) ?>"
    data-page-token="<?= $cimfEscape(CIMFProfileRegistry::issueToken($cimfRoute)) ?>"
    data-title="<?= $cimfEscape($cimfProfile['title']) ?>"
    data-fields="<?= $cimfEscape(json_encode($cimfProfile['fields'])) ?>"
    data-root="<?= $cimfEscape($cimfRoot) ?>" data-icon="<?= $cimfIcon ?>" data-thread="<?= $cimfEscape($cimfThreadKey) ?>"
    data-api="<?= $cimfEscape($cimfRoot) ?>modules/curriculum/http/global_cimf_actions.php"
    data-csrf="<?= $cimfEscape(csrf_token()) ?>" data-signin="<?= $cimfEscape($cimfRoot) ?>auth/signin.php?reason=session_timeout">
  <header class="cimf-head">
    <img class="cimf-head-icon" src="<?= $cimfIcon ?>" alt="" aria-hidden="true" width="32" height="32">
    <div class="cimf-head-text">
      <h2 id="csmsCimfTitle">CIMF Assistant</h2>
      <p id="csmsCimfSubtitle"><?= $cimfEscape($cimfProfile['title']) ?></p>
    </div>
    <button type="button" id="csmsCimfNew" class="cimf-icon-button" aria-label="New chat" title="New chat"><i class="fa-regular fa-pen-to-square" aria-hidden="true"></i></button>
    <button type="button" id="csmsCimfExpand" class="cimf-icon-button" aria-label="Expand" title="Expand" aria-pressed="false"><i class="fa-solid fa-up-right-and-down-left-from-center" aria-hidden="true"></i></button>
    <button type="button" id="csmsCimfClose" class="cimf-icon-button" aria-label="Close" title="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
  </header>
  <div id="csmsCimfThread" class="cimf-thread" role="log" aria-live="polite" aria-label="Conversation" tabindex="0">
    <div class="cimf-msg cimf-msg--bot" id="csmsCimfWelcome">
      <img class="cimf-avatar" src="<?= $cimfIcon ?>" alt="" aria-hidden="true" width="28" height="28">
      <div class="cimf-bubble">
        <p>Hi <?= $cimfEscape($cimfFirstName !== '' ? $cimfFirstName : 'there') ?>! I check this page against your stored records. I never change data.</p>
        <div id="csmsCimfActions" class="cimf-chip-row" aria-label="Actions for this page"></div>
      </div>
    </div>
    <div id="csmsCimfMessages"></div>
  </div>
  <form id="csmsCimfAsk" class="cimf-ask">
    <div id="csmsCimfSuggestions" class="cimf-chip-row" aria-label="Suggested questions"></div>
    <label for="csmsCimfQuestion" class="cimf-sr">Ask about this page</label>
    <div class="cimf-ask-row">
      <textarea id="csmsCimfQuestion" rows="1" maxlength="600" placeholder="Ask about this page..." enterkeyhint="send"></textarea>
      <button type="submit" id="csmsCimfSend" class="cimf-send" aria-label="Send" title="Send"><i class="fa-solid fa-paper-plane" aria-hidden="true"></i></button>
    </div>
  </form>
  <p id="csmsCimfStatus" class="cimf-sr" role="status"></p>
  <footer class="cimf-foot">AI suggestions · A person decides · No records are changed</footer>
</section>
<script src="<?= $cimfEscape($cimfRoot) ?>js/cimf-panel.js?v=<?= $cimfVersion ?>" defer></script>
