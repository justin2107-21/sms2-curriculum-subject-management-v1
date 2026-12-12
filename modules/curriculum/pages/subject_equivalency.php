<?php
// Subject Equivalency Tool: one page. subject_comparison.php and equivalency_records.php redirect here (302)
// with their query string, so old links and bookmarks keep working.
require_once __DIR__ . '/../../../shared/bootstrap.php';
require_once __DIR__ . '/../../../shared/ui/access_chip.php';
require_once __DIR__ . '/../validators/DomainValidator.php';

if (!is_authenticated()) {
    header('Location: ../../../auth/signin.php');
    exit;
}
require_permission('equivalency.view');

$userId = current_user_id();
$canManage = $userId !== null && user_can($userId, 'equivalency.manage');
$reasonMin = DomainValidator::EQUIVALENCY_REASON_MIN;
$reasonMax = DomainValidator::EQUIVALENCY_REASON_MAX;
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
  <title>Subject Equivalency Tool - BCP Student Management System</title>
  <link rel="stylesheet" href="../../../css/dashboard.css"/>
  <link rel="stylesheet" href="../assets/curriculum.css?v=<?= $v('../assets/curriculum.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping.css?v=<?= $v('../assets/subject-mapping.css') ?>"/>
  <link rel="stylesheet" href="../../../css/csms-typography.css?v=<?= $v('../../../css/csms-typography.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping-final.css?v=<?= $v('../assets/subject-mapping-final.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-equivalency.css?v=<?= $v('../assets/subject-equivalency.css') ?>"/>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>
</head>
<body>
<?php
$APP_ROOT = '../../../';
$ACTIVE_NAV = 'subject-equivalency';
require __DIR__ . '/../../../shared/sidebar.php';
?>
<div class="main">
  <?php require __DIR__ . '/../../../shared/topbar.php'; ?>
  <main class="content curriculum-content mapping-content subject-equivalency-content" id="subjectEquivalencyWorkspace"
        data-equivalency-api="../http/equivalency_actions.php" data-can-manage="<?= $canManage ? '1' : '0' ?>"
        data-reason-min="<?= $reasonMin ?>" data-reason-max="<?= $reasonMax ?>">
    <div class="page-title-bar curriculum-title-bar">
      <div>
        <h1 class="page-title"><i class="fa-solid fa-right-left" aria-hidden="true"></i> Subject Equivalency Tool</h1>
        <p class="page-subtitle">Record and review a mutual equivalency decision between two Subject Master records.</p>
      </div>
      <div class="card-header-actions">
        <?= ui_access_chip(['equivalency.manage']) ?>
      </div>
    </div>

    <section class="mapping-workspace-shell">
      <!-- Page actions: the shared action row under the header, right-aligned above the content (as on Builder and Subject Mapping). -->
      <div class="builder-context-row csms-ctx-row equivalency-action-row"><div class="builder-header__actions">
        <button type="button" class="button-muted" data-find-equivalents><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> Find possible equivalents</button>
        <?php if ($canManage): ?><button type="button" class="primary-action-button" id="recordDecisionButton"><i class="fa-solid fa-plus" aria-hidden="true"></i> Record decision</button><?php endif; ?>
      </div></div>
      <section class="mapping-workspace-panel csms-panel" aria-label="Equivalency records">
        <div class="csms-empty" id="equivalencyLoading" role="status"><i class="fa-solid fa-spinner" aria-hidden="true"></i><strong>Loading equivalency records…</strong></div>
        <div class="csms-empty" id="equivalencyEmpty" role="status" hidden><i class="fa-solid fa-right-left" aria-hidden="true"></i><span>No decisions recorded yet. Find possible equivalents, or record your own.</span></div>
        <div class="csms-empty" id="equivalencyError" role="alert" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Records could not be loaded</strong><span id="equivalencyErrorText"></span><button type="button" class="button-muted" id="equivalencyRetry">Try again</button></div>
        <div id="equivalencyList" hidden>
          <div class="csms-filter-row">
            <label class="csms-search"><span class="sr-only">Search code or title of either subject</span><input type="search" id="equivalencySearch" maxlength="100" placeholder="Search either subject"/></label>
            <select class="csms-select" id="equivalencyDecisionFilter" aria-label="Decision"><option value="">All decisions</option><option value="equivalent">Equivalent</option><option value="not_equivalent">Not equivalent</option><option value="needs_review">Needs review</option></select>
            <select class="csms-select" id="equivalencyStatus" aria-label="Status"><option value="active">Active</option><option value="archived">Archived</option><option value="all">Active and archived</option></select>
            <button type="button" class="button-muted" id="equivalencyMoreToggle" aria-expanded="false" aria-controls="equivalencyMore"><i class="fa-solid fa-sliders" aria-hidden="true"></i> More filters <span class="csms-chip csms-chip--type" id="equivalencyMoreCount" hidden>0</span></button>
            <select class="csms-select" id="equivalencyPerPage" aria-label="Rows per page"><option value="10">10 rows</option><option value="20" selected>20 rows</option><option value="50">50 rows</option><option value="100">100 rows</option></select>
            <span class="csms-filter-row__summary" id="equivalencyCount" role="status">0 records</span>
          </div>
          <div class="csms-filter-row equivalency-more" id="equivalencyMore" hidden>
            <div class="equivalency-program"><label class="sr-only" for="equivalencyProgram">Program (either subject is placed in or assigned to it)</label>
              <select id="equivalencyProgram"><option value="all">All programs</option></select></div>
            <span class="record-autocomplete equivalency-reviewer"><input type="search" id="equivalencyReviewerSearch" placeholder="Any reviewer (type 2+ characters)" aria-label="Reviewed by" autocomplete="off"/><input type="hidden" id="equivalencyReviewer"/><button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear reviewer" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button><span class="record-autocomplete-options" id="equivalencyReviewerOptions" role="listbox" aria-label="Reviewer suggestions" hidden></span></span>
            <select class="csms-select" id="equivalencyRange" aria-label="Reviewed date"><option value="">All dates</option><option value="today">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="custom">Custom range</option></select>
            <label class="equivalency-date" id="equivalencyFromWrap" hidden><span>From</span><input type="date" id="equivalencyFrom"/></label>
            <label class="equivalency-date" id="equivalencyToWrap" hidden><span>To</span><input type="date" id="equivalencyTo"/></label>
            <select class="csms-select" id="equivalencyReason" aria-label="Reason"><option value="">Any reason</option><option value="has">Has reason</option><option value="missing">Missing reason</option></select>
          </div>          <div class="csms-filter-row equivalency-chips" id="equivalencyChips" aria-label="Active filters" hidden></div>
          <div class="csms-empty" id="equivalencyNoMatch" role="status" hidden><i class="fa-solid fa-filter" aria-hidden="true"></i><strong>No decisions match these filters</strong><span>Change or remove a filter.</span><button type="button" class="button-muted" id="equivalencyClearFilters">Clear filters</button></div>
          <div class="csms-page-table table-scroll" id="equivalencyTableWrap" tabindex="0" aria-label="Scrollable equivalency records">
            <table class="csms-ctable">
              <thead><tr>
                <th aria-sort="none"><button type="button" class="equivalency-sort" data-sort="subject_a">Subject A</button></th>
                <th aria-sort="none"><button type="button" class="equivalency-sort" data-sort="subject_b">Subject B</button></th>
                <th aria-sort="none"><button type="button" class="equivalency-sort" data-sort="decision">Decision</button></th>
                <th>Reason</th><th>Reviewed by</th>
                <th aria-sort="descending"><button type="button" class="equivalency-sort" data-sort="reviewed_at">Reviewed at</button></th>
                <th class="csms-ctable__action"><span class="sr-only">Actions</span></th></tr></thead>
              <tbody id="equivalencyRows"></tbody>
            </table>
          </div>
          <div class="pagination-bar" id="equivalencyPagination"></div>
        </div>
        <div id="equivalencyRowMenu" class="csms-menu" role="menu" aria-label="Row actions" hidden></div>
      </section>
    </section>  </main>
  <div class="footer">Bestlink College of the Philippines &middot; CSMS-SMS2 &copy; 2026</div>
</div>

<div class="curriculum-modal" id="equivalencyDialog" hidden>
  <div class="modal-backdrop" data-equivalency-close></div>
  <section class="modal-dialog equivalency-dialog" role="dialog" aria-modal="true" aria-labelledby="equivalencyDialogTitle" tabindex="-1">
    <div class="modal-header"><div><h2 id="equivalencyDialogTitle">Record decision</h2></div><button type="button" class="modal-close-button" data-equivalency-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form class="equivalency-form" id="equivalencyForm" novalidate>
      <div class="modal-body equivalency-body" id="equivalencyBody">
        <div class="form-error" role="alert" hidden></div>
        <p class="equivalency-notice" id="equivalencyNotice" role="status" hidden></p>
        <input type="hidden" name="id" id="equivalencyRecordId"/>
        <dl class="csms-detail-list equivalency-summary" id="equivalencyViewDetails" hidden></dl>

        <section class="usage-section" aria-labelledby="equivalencySubjectsTitle">
          <div class="usage-section__head"><h3 class="csms-modal-heading" id="equivalencySubjectsTitle">Choose subjects</h3></div>
          <div class="equivalency-pickers" id="equivalencyPickers">
            <?php foreach (['A' => 1, 'B' => 2] as $side => $step): $label = 'Subject ' . $side; ?>
            <div class="equivalency-picker">
              <label for="subject<?= $side ?>Search"><span class="equivalency-step" aria-hidden="true"><?= $step ?></span><?= $label ?></label>
              <span class="form-field"><span class="record-autocomplete" id="subject<?= $side ?>Pick"><input type="search" id="subject<?= $side ?>Search" placeholder="Search code or title" autocomplete="off" aria-describedby="subject<?= $side ?>Message subject<?= $side ?>Hint"/><input type="hidden" name="subject_<?= strtolower($side) ?>_id" id="subject<?= $side ?>Select"/><span class="equivalency-selected" id="subject<?= $side ?>Chip" hidden></span><button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear <?= $label ?>" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button><span class="record-autocomplete-options" id="subject<?= $side ?>Options" role="listbox" aria-label="<?= $label ?> suggestions" hidden></span></span></span>
              <small class="equivalency-field-error" id="subject<?= $side ?>Message" role="alert" hidden></small>
              <small class="equivalency-hint" id="subject<?= $side ?>Hint"></small>
            </div>
            <?php endforeach; ?>
          </div>
        </section>

        <p class="equivalency-empty-line" id="comparisonEmpty" role="status"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i> <span id="comparisonEmptyText">Pick two subjects to compare.</span></p>
        <section class="usage-section" id="comparisonCard" aria-labelledby="comparisonTitle" hidden>
          <div class="usage-section__head"><h3 class="csms-modal-heading" id="comparisonTitle">Compare</h3><span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About the evidence" aria-describedby="evidenceInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="evidenceInfoTip">Values come from the Subject Master and from curriculum versions. "Differs" and "Same" compare stored values only; there is no similarity score, and similar usage is not proof of equivalency.</span></span><span class="csms-chip csms-chip--type usage-count" id="comparisonCount" hidden></span></div>
          <p class="equivalency-state" id="comparisonLoading" role="status" hidden><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Loading stored evidence…</p>
          <div class="equivalency-state equivalency-state--error" id="comparisonError" role="alert" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span id="comparisonErrorText"></span> <button type="button" class="button-muted" id="comparisonRetry">Retry</button></div>
          <div id="comparisonResult" hidden>
            <div class="equivalency-result-bar" id="comparisonBar"></div>
            <div class="equivalency-advisory" id="comparisonAdvisory" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><div><div class="equivalency-advisory__text" id="comparisonAdvisoryText"></div><button type="button" class="csms-link" id="comparisonAdvisoryMore" aria-expanded="false" aria-controls="comparisonAdvisoryText" hidden>Show more</button></div></div>
            <p class="equivalency-state" id="comparisonNoEvidence" hidden>No stored values to compare.</p>
            <table class="csms-ctable equivalency-evidence" aria-labelledby="comparisonTitle">
              <thead><tr><th scope="col">Field</th><th scope="col" id="evidenceHeadA">Subject A</th><th scope="col" id="evidenceHeadB">Subject B</th><th scope="col">Result</th></tr></thead>
              <tbody id="comparisonRows"></tbody>
            </table>
            <p class="equivalency-scope-note" id="comparisonScopeNote" hidden></p>
          </div>
        </section>

        <section class="usage-section" id="equivalencyDecisionFields" aria-labelledby="equivalencyDecisionTitle" hidden>
          <div class="usage-section__head"><h3 class="csms-modal-heading" id="equivalencyDecisionTitle">Your decision</h3></div>
          <div class="equivalency-decision">
            <p class="equivalency-changed" id="equivalencyChanged" role="status" hidden><i class="fa-solid fa-rotate" aria-hidden="true"></i> Evidence changed. Check your decision and reason.</p>
            <fieldset class="equivalency-options" id="equivalencyDecision" aria-describedby="equivalencyDecisionError">
              <legend>Decision <strong>*</strong></legend>
              <?php foreach (['equivalent' => 'Equivalent', 'not_equivalent' => 'Not equivalent', 'needs_review' => 'Needs review'] as $value => $label): ?>
              <label class="equivalency-option"><input type="radio" name="decision_status" value="<?= $value ?>" required/><span><?= $label ?></span></label>
              <?php endforeach; ?>
            </fieldset>
            <small class="equivalency-field-error" id="equivalencyDecisionError" role="alert" hidden></small>
            <div class="equivalency-reason-field">
              <div class="equivalency-reason-label"><label for="equivalencyReasonText">Reason <strong>*</strong></label><span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About the reason" aria-describedby="reasonInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="reasonInfoTip">CIMF advice is never copied here.</span></span></div>
              <textarea name="remarks" id="equivalencyReasonText" rows="3" maxlength="<?= $reasonMax ?>" placeholder="Why did you choose this?" required aria-describedby="equivalencyReasonHint equivalencyReasonCounter equivalencyReasonError"></textarea>
              <div class="equivalency-reason-meta"><small id="equivalencyReasonHint">Write in your own words. Min <?= $reasonMin ?> characters.</small><small id="equivalencyReasonCounter"><span id="equivalencyReasonCount">0</span> / <?= $reasonMax ?></small></div>
              <small class="equivalency-field-error" id="equivalencyReasonError" role="alert" hidden></small>
            </div>
          </div>
        </section>
      </div>
      <div class="modal-actions modal-actions-padded" id="equivalencyActions">
        <div class="equivalency-discard" id="equivalencyDiscard" role="alertdialog" aria-labelledby="equivalencyDiscardText" hidden><span id="equivalencyDiscardText">Discard the reason you typed?</span><button type="button" class="button-muted" id="equivalencyKeepEditing">Keep editing</button><button type="button" class="button-danger" id="equivalencyDiscardConfirm">Discard</button></div>
        <button type="button" class="button-muted" data-equivalency-close id="equivalencyCancel">Cancel</button>
        <button type="button" class="button-muted" id="equivalencyCimf" disabled><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> Review with CIMF</button>
        <?php if ($canManage): ?>
        <button type="button" class="button-muted" id="equivalencyEdit" hidden><i class="fa-solid fa-pen" aria-hidden="true"></i> Edit decision</button>
        <button type="button" class="button-muted" id="equivalencyArchive" hidden><i class="fa-solid fa-box-archive" aria-hidden="true"></i> Archive</button>
        <button type="button" class="button-muted" id="equivalencyRestore" hidden><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Restore</button>
        <button type="submit" class="primary-action-button" id="equivalencySave" hidden disabled>Save decision</button>
        <?php endif; ?>
      </div>
    </form>
  </section>
</div>
<div class="curriculum-modal csms-usage-dialog" id="equivalencyFindDialog" hidden>
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog equivalency-find-dialog" role="dialog" aria-modal="true" aria-labelledby="equivalencyFindTitle" tabindex="-1">
    <div class="modal-header"><div><h2 id="equivalencyFindTitle">Find possible equivalents</h2></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div class="modal-body">
      <p class="equivalency-state" id="equivalencyFindLoading" role="status" hidden><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Looking for possible equivalents…</p>
      <div class="equivalency-state equivalency-state--error" id="equivalencyFindError" role="alert" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span id="equivalencyFindErrorText"></span> <button type="button" class="button-muted" id="equivalencyFindRetry">Retry</button></div>
      <?php foreach (['exact' => ['Exact matches', 'Rule-based, from active BCP subjects only: same title and units with a different code, or a code that is one part of a combined code. A reviewer decides.', 'No exact matches among BCP subjects.'],
                      'similar' => ['Similar subjects to review', 'Similar titles, not necessarily equivalent. A reviewer decides.', 'No similar subjects among BCP subjects.']] as $key => [$heading, $tip, $empty]): $id = 'equivalencyFind' . ucfirst($key); ?>
      <section class="usage-section" id="<?= $id ?>" aria-labelledby="<?= $id ?>Title" hidden>
        <div class="usage-section__head"><h3 class="csms-modal-heading" id="<?= $id ?>Title"><?= $e($heading) ?> <span id="<?= $id ?>Count">(0)</span></h3><span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About <?= $e(strtolower($heading)) ?>" aria-describedby="equivalencyFindTip" data-tip="<?= $e($tip) ?>"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button></span></div>
        <p class="equivalency-state" id="<?= $id ?>Empty" role="status" hidden><?= $e($empty) ?></p>
        <div class="usage-scroll" id="<?= $id ?>Wrap" tabindex="0" aria-label="<?= $e($heading) ?>" hidden>
          <table class="csms-ctable usage-table equivalency-find-table">
            <thead><tr><th scope="col">Subject</th><th scope="col" class="csms-ctable__center"><span class="sr-only">Pairs with</span></th><th scope="col">Subject</th><th scope="col" class="csms-ctable__num">Units</th><th scope="col">Rule</th><th scope="col" class="csms-ctable__action"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody id="<?= $id ?>Rows" data-find-section="<?= $key ?>"></tbody>
          </table>
        </div>
        <button type="button" class="csms-link equivalency-find-more" id="<?= $id ?>More" data-find-more="<?= $key ?>" hidden>Show all</button>
      </section>
      <?php endforeach; ?>
    </div>
    <div class="modal-actions modal-actions-padded"><button type="button" class="button-muted" data-modal-close>Close</button></div>
  </section>
</div>
<?php if ($canManage): ?>
<div class="curriculum-modal" id="equivalencyArchiveDialog" hidden>
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-small" role="alertdialog" aria-modal="true" aria-labelledby="equivalencyArchiveTitle" aria-describedby="equivalencyArchiveText">
    <div class="modal-header"><div><h2 id="equivalencyArchiveTitle">Archive decision</h2></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div class="confirmation-body"><p id="equivalencyArchiveText">The record leaves the active list and stays in the audit history. You can restore it later from the Archived filter.</p></div>
    <div class="modal-actions modal-actions-padded"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="button" class="button-danger" id="equivalencyArchiveConfirm">Archive</button></div>
  </section>
</div>
<?php endif; ?>

<div class="sidebar-overlay" id="sidebarOverlay"></div>
<script src="../assets/curriculum-common.js?v=<?= $v('../assets/curriculum-common.js') ?>"></script>
<script src="../../../js/csms-menu.js?v=<?= $v('../../../js/csms-menu.js') ?>"></script>
<script src="../../../js/csms-program-picker.js?v=<?= $v('../../../js/csms-program-picker.js') ?>"></script>
<script src="../../../js/csms-viewport-tip.js?v=<?= $v('../../../js/csms-viewport-tip.js') ?>"></script>
<script src="../assets/subject-equivalency.js?v=<?= $v('../assets/subject-equivalency.js') ?>"></script>
</body>
</html>
