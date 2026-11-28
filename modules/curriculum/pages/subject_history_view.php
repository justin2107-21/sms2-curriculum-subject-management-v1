<?php
// Subject Offering History: one page under the shared Program / Curriculum / Version context bar.
// Read-only and derived from stored curriculum placements. The version comparison lives in curriculum_history_view.php
// (the same screen Curriculum Builder links to), reached from the version timeline.
require_once __DIR__ . '/../../../shared/bootstrap.php';

if (!is_authenticated()) {
    header('Location: ../../../auth/signin.php');
    exit;
}
require_permission('subject_history.view');

$canViewSubjectMapping = current_user_id() !== null && user_can(current_user_id(), 'curriculum.view');
$canViewSubjects = current_user_id() !== null && user_can(current_user_id(), 'subject.view'); // only decides whether the Subject Master link is shown
$canCompare = true; // subject_history.view is the same permission that opens the comparison screen
$historyCssVersion = (int)filemtime(__DIR__ . '/../assets/subject-history.css');
$commonVersion = (int)filemtime(__DIR__ . '/../assets/curriculum-common.js');
$scriptVersion = (int)filemtime(__DIR__ . '/../assets/offering-history.js');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <?php require __DIR__ . '/../../../shared/favicon.php'; ?>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <meta name="csrf-token" content="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>"/>
  <title>Subject Offering History - BCP Student Management System</title>
  <link rel="stylesheet" href="../../../css/dashboard.css"/>
  <link rel="stylesheet" href="../assets/curriculum.css"/>
  <link rel="stylesheet" href="../assets/subject-mapping.css"/>
  <link rel="stylesheet" href="../assets/subject-history.css?v=<?= $historyCssVersion ?>"/>
  <link rel="stylesheet" href="../../../css/csms-typography.css"/>
  <link rel="stylesheet" href="../assets/subject-mapping-final.css?v=<?= (int)filemtime(__DIR__ . '/../assets/subject-mapping-final.css') ?>"/>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>
</head>
<body>
<?php
$APP_ROOT = '../../../';
$ACTIVE_NAV = 'subject-history-subject';
require __DIR__ . '/../../../shared/sidebar.php';
?>
<div class="main">
  <?php require __DIR__ . '/../../../shared/topbar.php'; ?>
  <main class="content curriculum-content mapping-content subject-history-content" id="offeringHistoryWorkspace"
        data-history-api="../http/subject_history_actions.php"
        data-can-mapping="<?= $canViewSubjectMapping ? '1' : '0' ?>" data-can-subjects="<?= $canViewSubjects ? '1' : '0' ?>">
    <div class="page-title-bar curriculum-title-bar">
      <div>
        <h1 class="page-title"><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> Subject Offering History</h1>
        <p class="page-subtitle">Curriculum placement history: where each subject appears across curriculum versions. Derived from stored curricula and read-only.</p>
      </div>
    </div>
    <section class="mapping-workspace-shell">
      <section class="mapping-context-bar" aria-label="Curriculum context">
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

      <section class="mapping-workspace-panel csms-panel csms-follows-ctx" aria-label="Subjects of the selected curriculum version">
        <div class="csms-empty" id="historyLoading" role="status"><i class="fa-solid fa-spinner" aria-hidden="true"></i><strong>Loading your working context…</strong></div>
        <div class="csms-empty" id="historyNoPrograms" role="status" hidden><i class="fa-solid fa-folder-open" aria-hidden="true"></i><strong>No programs exist yet</strong><span>Add a Program / Strand in Academic Programs first.</span></div>
        <div class="csms-empty" id="historyEmpty" role="status" hidden><i class="fa-solid fa-bullseye" aria-hidden="true"></i><strong>No curriculum version selected</strong><span>Use the context bar above to pick a curriculum version.</span></div>
        <div id="historyPanel" hidden>
          <div class="csms-filter-row">
            <label class="csms-search"><span class="sr-only">Search subject code or title</span><input type="search" id="historySearch" maxlength="100" placeholder="Search code or title"/></label>
            <select class="csms-select" id="historyPerPage" aria-label="Rows per page"><option value="10">10 rows</option><option value="20" selected>20 rows</option><option value="50">50 rows</option></select>
            <span class="csms-filter-row__summary" id="historyCount" role="status">0 records</span>
          </div>
          <div class="csms-page-table table-scroll" tabindex="0" aria-label="Scrollable subject history table">
            <table class="csms-ctable subject-history-table" id="historyTable">
              <thead><tr><th class="csms-ctable__code">Code</th><th>Title</th><th class="csms-ctable__num">Units</th><th>Year &amp; Semester</th><th>Type</th><th class="csms-ctable__num">Reported <span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About the Reported column" aria-describedby="reportedColInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="reportedColInfoTip">Offerings other subsystems reported for this subject in this program. Not verified by this system.</span></span></th></tr></thead>
              <tbody id="historyRows"></tbody>
            </table>
          </div>
          <div class="csms-empty" id="historyNoMatch" role="status" hidden><i class="fa-solid fa-filter" aria-hidden="true"></i><strong>No subjects match</strong><span>Change the search.</span></div>
          <div class="pagination-bar" id="historyPagination"></div>
        </div>
      </section>
    </section>
  </main>
  <div class="footer">Bestlink College of the Philippines &middot; CSMS-SMS2 &copy; 2026</div>
</div>

<div class="curriculum-modal" id="historyDetailsModal" hidden>
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-scroll history-dialog" id="historyDialog" role="dialog" aria-modal="true" aria-labelledby="historyDetailsTitle" aria-describedby="historyDetailsContext" tabindex="-1">
    <div class="modal-header"><div><h2 id="historyDetailsTitle">Subject History</h2><p class="modal-context" id="historyDetailsContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <dl class="history-summary-strip" id="historyDetailsBody"></dl>
    <div class="modal-body history-details-body" id="historyModalScroll">
      <section class="usage-section" id="historyAppearsSection" aria-labelledby="historyAppearsTitle">
        <div class="usage-section__head"><h3 id="historyAppearsTitle">Where this subject appears</h3><span class="csms-chip csms-chip--type usage-count" id="historyAppearsCount" role="status">0</span><span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About where this subject appears" aria-describedby="timelineInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="timelineInfoTip">Oldest first. Dates are when the placement was stored, not approval or offering dates.</span></span><input type="search" class="usage-search" id="historyAppearsSearch" placeholder="Search version, year or semester" aria-label="Search version, year or semester in Where this subject appears" autocomplete="off" maxlength="100" hidden/></div>
        <div class="usage-scroll" id="historyAppearsWrap" aria-label="List of versions containing this subject"><table class="csms-ctable usage-table history-appears-table" role="table" aria-labelledby="historyAppearsTitle"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Version</th><th scope="col" role="columnheader">Year &amp; Semester</th><th scope="col" role="columnheader">Type</th><th scope="col" role="columnheader">Status</th></tr></thead><tbody role="rowgroup" id="historyTimelineRows"></tbody></table></div>
        <p class="usage-empty" id="historyAppearsNoMatch" role="status" hidden>No matches.</p>
      </section>
      <section class="usage-section" id="historyReportedSection" aria-labelledby="historyReportedTitle">
        <div class="usage-section__head"><h3 id="historyReportedTitle">Reported offerings</h3><span class="csms-chip csms-chip--type usage-count" id="historyReportedCount" role="status">0</span><span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About reported offerings" aria-describedby="reportedInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="reportedInfoTip">Reported by other subsystems through the API. Not verified here and separate from placement history.</span></span><input type="search" class="usage-search" id="historyReportedSearch" placeholder="Search year or term" aria-label="Search year or term in Reported offerings" autocomplete="off" maxlength="100" hidden/></div>
        <div class="usage-scroll" id="historyReportedWrap" aria-label="Reported offerings"><table class="csms-ctable usage-table history-reported-table" role="table" aria-labelledby="historyReportedTitle"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Academic year</th><th scope="col" role="columnheader">Term</th><th scope="col" role="columnheader">Status</th><th scope="col" role="columnheader" class="csms-ctable__num">Sections</th><th scope="col" role="columnheader" class="csms-ctable__num">Enrolled</th><th scope="col" role="columnheader">Flags</th><th scope="col" role="columnheader">Source system</th><th scope="col" role="columnheader">Received</th></tr></thead><tbody role="rowgroup" id="historyReportedRows"></tbody></table></div>
        <p class="usage-empty" id="historyReportedNoMatch" role="status" hidden>No matches.</p>
        <p class="usage-empty history-reported-empty" id="historyReportedEmpty" role="status" hidden>No offering data received yet. Actual term offerings are reported by other systems; none have been received for this subject.</p>
        <p class="usage-empty history-reported-note" id="historyReportedNote" hidden></p>
      </section>
    </div>
    <div class="modal-actions modal-actions-padded"><button type="button" class="button-muted" data-modal-close>Close</button><button type="button" class="button-muted" id="historySummarizeButton"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> Summarize History with CIMF</button><span id="historyCompareWrap" hidden><a class="button-muted" id="historyCompareLink" href="curriculum_history_view.php" tabindex="0" hidden>Compare versions</a></span><a class="button-primary" id="historyMappingLink" href="subject_mapping.php" tabindex="0" <?= $canViewSubjectMapping ? '' : 'hidden' ?>>View in Subject Mapping</a></div>
  </section>
</div>

<div class="sidebar-overlay" id="sidebarOverlay"></div>
<script src="../assets/curriculum-common.js?v=<?= $commonVersion ?>"></script>
<script src="../assets/offering-history.js?v=<?= $scriptVersion ?>"></script>
</body>
</html>
