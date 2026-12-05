<?php
// CHED/DepEd Compliance Validator: one page. Check version | Rules | Sources | Past checks are views of the same page (?view= results | rules | sources | history).
// Rules and sources are data entered by people; nothing here is a default and nothing says a curriculum: the page shows
// what the stored curriculum data does or does not show against each rule, as counts and per-rule statuses only.
// The old addresses (validate_curriculum.php, compliance_rules.php, compliance_references.php, validation_history.php) redirect here.
require_once __DIR__ . '/../../../shared/bootstrap.php';
require_once __DIR__ . '/../../../shared/ui/access_chip.php';

if (!is_authenticated()) {
    header('Location: ../../../auth/signin.php');
    exit;
}
require_permission('compliance.view');

// The ?view= keys stay as they were (old links keep working); only the tab labels changed.
$views = ['results' => 'Check version', 'rules' => 'Rules', 'sources' => 'Sources', 'history' => 'Past checks'];
$view = (string)($_GET['view'] ?? 'results');
if (!isset($views[$view])) $view = 'results';
$userId = current_user_id();
$canRun = $userId !== null && user_can($userId, 'compliance.run');
$canManage = $userId !== null && user_can($userId, 'compliance.manage');
$canVerify = $userId !== null && user_can($userId, 'compliance.reference.verify');
// Development demo rows ("Include demo …") are offered to Super Admins only (rbac.manage), on every tab.
$canDemo = $userId !== null && user_can($userId, 'rbac.manage');
$e = static fn($value): string => htmlspecialchars((string)$value, ENT_QUOTES, 'UTF-8');
$v = static fn(string $file): int => (int)filemtime(__DIR__ . '/' . $file);
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <?php require __DIR__ . '/../../../shared/favicon.php'; ?>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <meta name="csrf-token" content="<?= $e(csrf_token()) ?>"/>
  <title>CHED/DepEd Compliance Validator - BCP Student Management System</title>
  <link rel="stylesheet" href="../../../css/dashboard.css"/>
  <link rel="stylesheet" href="../assets/curriculum.css?v=<?= $v('../assets/curriculum.css') ?>"/>
  <link rel="stylesheet" href="../assets/reference-banner.css?v=<?= (int)filemtime(__DIR__ . '/../assets/reference-banner.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping.css?v=<?= $v('../assets/subject-mapping.css') ?>"/>
  <link rel="stylesheet" href="../../../css/csms-typography.css?v=<?= $v('../../../css/csms-typography.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping-final.css?v=<?= $v('../assets/subject-mapping-final.css') ?>"/>
  <link rel="stylesheet" href="../assets/compliance-validator.css?v=<?= $v('../assets/compliance-validator.css') ?>"/>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>
</head>
<body>
<?php
$APP_ROOT = '../../../';
$ACTIVE_NAV = 'compliance-validator';
require __DIR__ . '/../../../shared/sidebar.php';
?>
<div class="main">
  <?php require __DIR__ . '/../../../shared/topbar.php'; ?>
  <main class="content curriculum-content mapping-content compliance-content" id="complianceWorkspace"
        data-compliance-api="../http/compliance_actions.php" data-view="<?= $e($view) ?>"
        data-can-run="<?= $canRun ? '1' : '0' ?>" data-can-manage="<?= $canManage ? '1' : '0' ?>" data-can-verify="<?= $canVerify ? '1' : '0' ?>">
    <div class="mapping-workspace-header">
      <div>
        <h1 class="page-title">CHED/DepEd Compliance Validator</h1>
        <p class="page-subtitle">Check a curriculum version against the rules and sources recorded in this system.</p>
      </div>
      <div class="card-header-actions"><?= ui_access_chip(['compliance.run', 'compliance.manage']) ?></div>
    </div>

    <section class="mapping-workspace-shell">
      <!-- The shared context row (same order as the other modules): the bar, then the page action at its right end; the tabs below it. -->
      <div class="builder-context-row csms-ctx-row compliance-context-row">
      <section class="mapping-context-bar" id="complianceContextBar" aria-label="Curriculum context">
        <?php foreach (['program' => 'Program / Strand', 'curriculum' => 'Curriculum', 'version' => 'Curriculum Version'] as $key => $label): ?>
        <div class="mapping-context-field"><label for="<?= $key ?>Search"><?= $label ?></label><div class="record-autocomplete">
          <input type="search" id="<?= $key ?>Search" placeholder="<?= $key === 'program' ? 'Search program code or name' : ($key === 'curriculum' ? 'Choose program first' : 'Choose curriculum first') ?>" <?= $key !== 'program' ? 'disabled' : '' ?> autocomplete="off"/>
          <input type="hidden" id="<?= $key ?>Id"/>
          <button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear <?= $label ?>" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
          <div class="record-autocomplete-options" id="<?= $key ?>Options" role="listbox" aria-label="<?= $label ?> suggestions" hidden></div>
        </div></div>
        <?php if ($key !== 'version'): ?><span class="mapping-context-separator" aria-hidden="true"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span><?php endif; ?>
        <?php endforeach; ?>
      </section>
      <?php if ($canManage): ?><div class="builder-header__actions" id="complianceActions"><button type="button" class="primary-action-button" id="ruleAdd" hidden><i class="fa-solid fa-plus" aria-hidden="true"></i> Add rule</button>
      <button type="button" class="primary-action-button" id="sourceAdd" hidden><i class="fa-solid fa-plus" aria-hidden="true"></i> Add source</button></div><?php endif; ?>
      </div>
      <nav class="csms-tabs" id="complianceViews" role="tablist" aria-label="Views of the Compliance Validator">
        <?php foreach ($views as $key => $label): ?><button type="button" data-view="<?= $e($key) ?>" role="tab" aria-selected="<?= $key === $view ? 'true' : 'false' ?>"<?= $key === $view ? '' : ' tabindex="-1"' ?>><?= $e($label) ?></button><?php endforeach; ?>
      </nav>

      <section class="mapping-workspace-panel csms-panel compliance-panel" aria-label="Compliance Validator">
        <!-- Check version -->
        <div id="viewResults" data-panel="results" hidden>
          <div class="csms-empty" id="resultsLoading" role="status"><i class="fa-solid fa-spinner" aria-hidden="true"></i><strong>Loading your working context…</strong></div>
          <div class="csms-empty" id="resultsNoVersion" role="status" hidden><i class="fa-solid fa-bullseye" aria-hidden="true"></i><strong>No curriculum version selected</strong><span>Use the context bar above to pick a curriculum version.</span></div>
          <div class="csms-reference-empty" id="resultsReference" role="status" hidden><i class="fa-solid fa-ban" aria-hidden="true"></i><br/><strong>Not available for the CHED reference sample</strong><br/><span>Compliance is checked for BCP curricula only. No check is stored for the reference, and Check now is unavailable.</span></div>
          <div id="resultsPanel" hidden>
            <?php if ($canRun || $canDemo): ?><div class="csms-filter-row">
              <?php if ($canRun): ?><button type="button" class="primary-action-button" id="runValidation" disabled><i class="fa-solid fa-play" aria-hidden="true"></i> <span>Check now</span></button><?php endif; ?>
              <?php if ($canRun && $canDemo): ?><label class="compliance-check"><input type="checkbox" id="runIncludeDemo"/> Include demo rules</label><?php endif; ?>
            </div><?php endif; ?>
            <div class="csms-empty" id="resultsBeforeRun" role="status" hidden><i class="fa-solid fa-list-check" aria-hidden="true"></i><strong>This version has not been checked yet</strong><span><?= $canRun ? 'Choose Check now to see each rule\'s result. Checks are kept in Past checks.' : 'Results appear here once someone checks this version.' ?></span></div>
            <div class="csms-empty" id="resultsNoRules" role="status" hidden><i class="fa-solid fa-folder-open" aria-hidden="true"></i><strong>No rules apply to this program</strong><span>No CHED/DepEd source for it is recorded in this system yet.</span></div>
            <div id="resultsBody" hidden>
              <p class="compliance-summary" id="resultsSummary" role="status"><span class="compliance-summary__chips" id="resultsCounts"></span><span class="compliance-summary__when" id="resultsCaption"></span></p>
              <div class="csms-page-table" id="resultsList"></div>
              <p class="compliance-footnote">Results show what the stored curriculum data does or does not show. They are not an official CHED, DepEd or institutional determination.</p>
            </div>
          </div>
        </div>

        <!-- Rules -->
        <div id="viewRules" data-panel="rules" hidden>
          <div class="csms-filter-row">
            <label class="csms-search"><span class="sr-only">Search rules</span><input type="search" id="ruleSearch" maxlength="100" placeholder="Search rule or source"/></label>
            <select class="csms-select" id="ruleApplies" aria-label="Applies to"><option value="">Applies to: any</option><option value="all_college">All college programs</option><option value="senior_high">Senior High School</option><option value="program">One program or curriculum</option></select>
            <select class="csms-select" id="ruleStatus" aria-label="Status"><option value="">Status: any</option><option value="active">Active</option><option value="inactive">Inactive</option></select>
            <?php if ($canDemo): ?><label class="compliance-check"><input type="checkbox" id="ruleDemo"/> Include demo rules</label><?php endif; ?>
            <span class="csms-filter-row__summary" id="ruleCount" role="status">0 records</span>
          </div>
          <div class="csms-empty" id="ruleEmpty" role="status" hidden><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i><strong>No rules recorded yet</strong><span>A rule is checked against a version only when its source has been confirmed.</span></div>
          <div class="csms-empty" id="ruleNoMatch" role="status" hidden><i class="fa-solid fa-filter" aria-hidden="true"></i><strong>No rules match these filters</strong><span>Change the search or a filter.</span></div>
          <div class="csms-empty" id="ruleError" role="alert" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Rules could not be loaded</strong><span id="ruleErrorText"></span></div>
          <div class="csms-page-table" id="ruleWrap" hidden>
            <table class="csms-ctable compliance-table compliance-table--rules"><thead><tr><th scope="col">Rule</th><th scope="col">Source</th><th scope="col">Applies to</th><th scope="col">Status</th></tr></thead><tbody id="ruleRows"></tbody></table>
          </div>
        </div>

        <!-- Sources -->
        <div id="viewSources" data-panel="sources" hidden>
          <div class="csms-filter-row">
            <label class="csms-search"><span class="sr-only">Search sources</span><input type="search" id="sourceSearch" maxlength="100" placeholder="Search code, title or issuing body"/></label>
            <select class="csms-select" id="sourceType" aria-label="Source category"><option value="">All categories</option><option value="CHED">CHED</option><option value="DEPED">DepEd</option><option value="INSTITUTIONAL">Institutional</option><option value="OTHER">Other</option></select>
            <select class="csms-select" id="sourceStatus" aria-label="Source status" hidden><option value="">Status: any</option><option value="draft">Draft</option><option value="verified">Source confirmed</option><option value="inactive">Inactive</option></select>
            <?php if ($canDemo): ?><label class="compliance-check"><input type="checkbox" id="sourceDemo"/> Include demo sources</label><?php endif; ?>
            <span class="csms-filter-row__summary" id="sourceCount" role="status">0 records</span>
          </div>
          <div class="csms-empty" id="sourceEmpty" role="status" hidden><i class="fa-solid fa-book" aria-hidden="true"></i><strong>No sources recorded yet</strong><span>Record a CHED or DepEd document here before adding rules that rely on it.</span></div>
          <div class="csms-empty" id="sourceNoMatch" role="status" hidden><i class="fa-solid fa-filter" aria-hidden="true"></i><strong>No sources match these filters</strong><span>Change the search or a filter.</span></div>
          <div class="csms-empty" id="sourceError" role="alert" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Sources could not be loaded</strong><span id="sourceErrorText"></span></div>
          <div class="csms-page-table" id="sourceWrap" hidden>
            <table class="csms-ctable compliance-table compliance-table--sources"><thead><tr><th scope="col">Source</th><th scope="col">Issuing body</th><th scope="col">Year</th><th scope="col">Kind</th><th scope="col" class="compliance-center">Rules</th></tr></thead><tbody id="sourceRows"></tbody></table>
          </div>
        </div>

        <!-- Past checks -->
        <div id="viewHistory" data-panel="history" hidden>
          <div class="csms-filter-row">
            <label class="csms-search"><span class="sr-only">Search past checks</span><input type="search" id="historySearch" maxlength="100" placeholder="Search program, curriculum or version"/></label>
            <label class="compliance-check"><input type="checkbox" id="historyOnlyVersion" checked/> Only the selected version</label>
            <?php if ($canDemo): ?><label class="compliance-check"><input type="checkbox" id="historyDemo"/> Include demo runs</label><?php endif; ?>
            <span class="csms-filter-row__summary" id="historyCount" role="status">0 records</span>
          </div>
          <div class="csms-empty" id="historyEmpty" role="status" hidden><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><strong>No checks recorded yet</strong><span>A check is kept here each time a version is checked.</span></div>
          <div class="csms-empty" id="historyNoMatch" role="status" hidden><i class="fa-solid fa-filter" aria-hidden="true"></i><strong>No checks match these filters</strong><span>Change the search or a filter.</span></div>
          <div class="csms-empty" id="historyError" role="alert" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Past checks could not be loaded</strong><span id="historyErrorText"></span></div>
          <div class="csms-page-table" id="historyWrap" hidden>
            <table class="csms-ctable compliance-table compliance-table--history"><thead><tr><th scope="col">Checked</th><th scope="col">Version</th><th scope="col">Result</th><th scope="col">Checked by</th></tr></thead><tbody id="historyRows"></tbody></table>
          </div>
        </div>
      </section>
    </section>
  </main>
  <div class="footer">Bestlink College of the Philippines &middot; CSMS-SMS2 &copy; 2026</div>
</div>

<div class="curriculum-modal mapping-details-modal csms-usage-dialog compliance-modal" id="complianceDialog" hidden>
  <div class="modal-backdrop" id="complianceBackdrop"></div>
  <section class="modal-dialog modal-dialog-scroll compliance-dialog" role="dialog" aria-modal="true" aria-labelledby="complianceDialogTitle" aria-describedby="complianceDialogContext">
    <div class="modal-header"><div><p class="modal-kicker" id="complianceDialogKicker"></p><div class="compliance-title-row"><h2 id="complianceDialogTitle">Details</h2><span class="compliance-title-info" id="complianceDialogInfo" hidden></span><span class="compliance-title-badge" id="complianceDialogBadge" hidden></span></div><p class="modal-context" id="complianceDialogContext"></p></div><button type="button" class="modal-close-button" id="complianceDialogX" aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="complianceForm" class="compliance-dialog__form" novalidate>
      <div class="modal-body" id="complianceDialogBody"></div>
      <div class="modal-footer" id="complianceDialogFooter"></div>
    </form>
  </section>
</div>

<div class="curriculum-modal mapping-details-modal csms-usage-dialog compliance-modal" id="ruleCheckDialog" hidden>
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-scroll compliance-dialog" role="dialog" aria-modal="true" aria-labelledby="ruleCheckTitle" aria-describedby="ruleCheckSource">
    <div class="modal-header"><div><p class="modal-kicker">Rule check</p><div class="compliance-title-row"><h2 id="ruleCheckTitle">Rule</h2><span class="compliance-title-badge" id="ruleCheckBadge"></span></div><p class="modal-context" id="ruleCheckSource"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div class="modal-body" id="ruleCheckBody"></div>
    <div class="modal-footer"><button type="button" class="button-muted" data-modal-close>Close</button></div>
  </section>
</div>

<div class="sidebar-overlay" id="sidebarOverlay"></div>
<script src="../assets/curriculum-common.js?v=<?= $v('../assets/curriculum-common.js') ?>"></script>
<script src="../assets/compliance-validator.js?v=<?= $v('../assets/compliance-validator.js') ?>"></script>
</body>
</html>
