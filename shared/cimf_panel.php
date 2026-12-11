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
?>
<?php if (!str_contains($cimfRoute, 'modules/curriculum/')): ?>
<link rel="stylesheet" href="<?= $cimfEscape($cimfRoot) ?>modules/curriculum/assets/curriculum.css">
<?php endif; ?>
<link rel="stylesheet" href="<?= $cimfEscape($cimfRoot) ?>css/cimf-panel.css?v=<?= (int)filemtime(__DIR__ . '/../css/cimf-panel.css') ?>">
<button type="button" id="csmsCimfLauncher" aria-label="Open CIMF Assistant" title="CIMF Assistant" aria-controls="csmsCimfPanel" aria-expanded="false"><img src="<?= $cimfEscape($cimfRoot) ?>images/CIMF%20ICON%20BUTTON.png" alt="" aria-hidden="true" width="42" height="42"></button>
<aside id="csmsCimfPanel" aria-labelledby="csmsCimfTitle" hidden
    data-profile="<?= $cimfEscape($cimfProfile['id']) ?>" data-route="<?= $cimfEscape($cimfRoute) ?>"
    data-page-token="<?= $cimfEscape(CIMFProfileRegistry::issueToken($cimfRoute)) ?>"
    data-title="<?= $cimfEscape($cimfProfile['title']) ?>"
    data-fields="<?= $cimfEscape(json_encode($cimfProfile['fields'])) ?>"
    data-root="<?= $cimfEscape($cimfRoot) ?>"
    data-api="<?= $cimfEscape($cimfRoot) ?>modules/curriculum/http/global_cimf_actions.php"
    data-csrf="<?= $cimfEscape(csrf_token()) ?>" data-signin="<?= $cimfEscape($cimfRoot) ?>auth/signin.php?reason=session_timeout">
  <div id="csmsCimfResize" role="separator" aria-label="Resize CIMF Assistant" aria-orientation="vertical" tabindex="0" aria-valuemin="320" aria-valuemax="800" aria-valuenow="420"></div>
  <!-- Right drawer: header with the context chips, the page's actions (or one result card), the ask box and the fixed footer.
       Facts come from server queries (CIMFAssistantService); AI advice is labelled as such. Nothing here changes a record. -->
  <div class="cimf-panel-surface">
    <header class="cimf-panel-header">
      <h2 id="csmsCimfTitle"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> CIMF Assistant</h2>
      <button type="button" id="csmsCimfClose" class="button-muted" aria-label="Close CIMF Assistant"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    </header>
    <div id="csmsCimfChips" class="cimf-chips" aria-label="Current context"></div>
    <div class="cimf-panel-body">
      <p id="csmsCimfStatus" class="cimf-status" role="status" aria-live="polite"></p>
      <section id="csmsCimfHome" aria-label="Actions for this page">
        <p id="csmsCimfEmpty" class="cimf-empty" hidden>Pick a version to analyse</p>
        <div id="csmsCimfActions" class="cimf-actions"></div>
      </section>
      <section id="csmsCimfResult" hidden aria-live="polite">
        <button type="button" id="csmsCimfBack" class="cimf-back"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Back</button>
        <div id="csmsCimfCard"></div>
      </section>
      <form id="csmsCimfAsk" class="cimf-ask">
        <label for="csmsCimfQuestion">Ask about this page or CSMS</label>
        <div id="csmsCimfSuggestions" class="cimf-suggestions"></div>
        <div class="cimf-ask-row"><textarea id="csmsCimfQuestion" rows="2" maxlength="600" required placeholder="Ask about this page's records or how CSMS works"></textarea><button type="submit" class="button-primary">Ask</button></div>
      </form>
    </div>
    <footer class="cimf-panel-footer">AI suggestion · Human review required · No records are changed</footer>
  </div>
</aside>
<script src="<?= $cimfEscape($cimfRoot) ?>js/cimf-panel.js?v=<?= $cimfVersion ?>" defer></script>
