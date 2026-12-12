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
        <p class="page-subtitle">Where each subject appears across curriculum versions, and when it was actually offered.</p>
      </div>
    </div>
    <section class="mapping-workspace-shell">
      <!-- The shared context row (.csms-ctx-row): the bar, and the record count at its right end. -->
      <div class="history-context-row csms-ctx-row">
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
      <span class="csms-ctx-row__count" id="historyCount" role="status">0 records</span>
      </div>

      <section class="mapping-workspace-panel csms-panel csms-follows-ctx" aria-label="Subjects of the selected curriculum version">
        <div class="csms-empty" id="historyLoading" role="status"><i class="fa-solid fa-spinner" aria-hidden="true"></i><strong>Loading your working context…</strong></div>
        <div class="csms-empty" id="historyNoPrograms" role="status" hidden><i class="fa-solid fa-folder-open" aria-hidden="true"></i><strong>No programs exist yet</strong><span>Add a Program / Strand in Academic Programs first.</span></div>
        <div class="csms-empty" id="historyEmpty" role="status" hidden><i class="fa-solid fa-bullseye" aria-hidden="true"></i><strong>No curriculum version selected</strong><span>Use the context bar above to pick a curriculum version.</span></div>
        <div id="historyPanel" hidden>
          <div class="csms-filter-row">
            <label class="csms-search"><span class="sr-only">Search subject code or title</span><input type="search" id="historySearch" maxlength="100" placeholder="Search code or title"/></label>
            <!-- The Pre-requisite Configuration toolbar filters (shared .csms-select), in its order: Year, Semester, then this page's Type and Offering. -->
            <select class="csms-select" id="historyYearFilter" aria-label="Year"><option value="">All years</option></select>
            <select class="csms-select" id="historySemesterFilter" aria-label="Semester"><option value="">All semesters</option></select>
            <select class="csms-select" id="historyTypeFilter" aria-label="Type"><option value="">All types</option><option value="1">Required</option><option value="0">Optional</option></select>
            <select class="csms-select" id="historyOfferingFilter" aria-label="Offering"><option value="">All offerings</option><option value="offered">Offered before</option><option value="never">Never offered</option></select>
          </div>
          <!-- The Curriculum Builder Plan tab's year blocks (placement-groups.js renderVersionGroups), as on Academic Strand/Course Assignment. -->
          <div class="history-groups csms-plan" id="historyGroups"></div>
          <div class="csms-empty" id="historyNoMatch" role="status" hidden><i class="fa-solid fa-filter" aria-hidden="true"></i><strong>No subjects match</strong><span>Change the search.</span></div>
        </div>
      </section>
    </section>
  </main>
  <div class="footer">Bestlink College of the Philippines &middot; CSMS-SMS2 &copy; 2026</div>
</div>

<!-- The Academic Strand/Course Assignment "Where used" dialog: Subject Mapping's Placement details header (.mapping-details-modal) and the shared
     usage dialog sections (.csms-usage-dialog, css/csms-components.css). -->
<div class="curriculum-modal mapping-details-modal csms-usage-dialog" id="historyDetailsModal" hidden>
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-scroll history-dialog" id="historyDialog" role="dialog" aria-modal="true" aria-labelledby="historyDetailsCode" aria-describedby="historyDetailsTitle" tabindex="-1">
    <div class="modal-header"><div><p class="modal-kicker">Offering history</p><h2 id="historyDetailsCode"></h2><p class="modal-context" id="historyDetailsTitle"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div class="modal-body history-details-body" id="historyModalScroll">
      <section class="usage-section" id="historyAppearsSection" aria-labelledby="historyAppearsTitle">
        <div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="historyAppearsTitle">Where this subject appears</h3><span class="csms-chip csms-chip--type usage-count" id="historyAppearsCount" role="status">0</span><span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About where this subject appears" aria-describedby="timelineInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="timelineInfoTip">Oldest first. Dates are when the placement was stored and when the version was submitted, returned or approved.</span></span><span class="mapping-detail-chips usage-chips" id="historyChips"></span><label class="form-field usage-search"><span class="sr-only">Search version, year or semester</span><input type="search" id="historyAppearsSearch" placeholder="Search version, year or semester" aria-label="Search version, year or semester in Where this subject appears" autocomplete="off" maxlength="100" hidden/></label></div>
        <div class="usage-scroll" id="historyAppearsWrap" aria-label="List of versions containing this subject"><table class="csms-ctable usage-table history-appears-table" role="table" aria-labelledby="historyAppearsTitle"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Version</th><th scope="col" role="columnheader">Year &amp; Semester</th><th scope="col" role="columnheader">Type</th><th scope="col" role="columnheader">Status</th></tr></thead><tbody role="rowgroup" id="historyTimelineRows"></tbody></table></div>
        <p class="usage-empty" id="historyAppearsNoMatch" role="status" hidden>No matches.</p>
        <button type="button" class="csms-link history-more" id="historyAppearsMore" hidden></button>
      </section>
      <section class="usage-section" id="historyOfferingsSection" aria-labelledby="historyOfferingsTitle">
        <div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="historyOfferingsTitle">Offering history</h3><span class="csms-chip csms-chip--type usage-count" id="historyOfferingsCount" role="status">0</span><span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About offering history" aria-describedby="offeringsInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="offeringsInfoTip">Terms this subject was actually offered in this program, newest first, as reported to CSMS by another BCP system through the Offering API. Not verified here and separate from the curriculum plan.</span></span><label class="form-field usage-search"><span class="sr-only">Search school year or term</span><input type="search" id="historyOfferingsSearch" placeholder="Search school year or term" aria-label="Search school year or term in Offering history" autocomplete="off" maxlength="100" hidden/></label></div>
        <div class="usage-scroll" id="historyOfferingsWrap" aria-label="Offering history"><table class="csms-ctable usage-table history-offerings-table" role="table" aria-labelledby="historyOfferingsTitle"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">School year</th><th scope="col" role="columnheader">Term</th><th scope="col" role="columnheader">Status</th><th scope="col" role="columnheader" class="csms-ctable__num">Sections</th><th scope="col" role="columnheader" class="csms-ctable__num">Enrolled</th></tr></thead><tbody role="rowgroup" id="historyOfferingsRows"></tbody></table></div>
        <p class="usage-empty" id="historyOfferingsNoMatch" role="status" hidden>No matches.</p>
        <button type="button" class="csms-link history-more" id="historyOfferingsMore" hidden></button>
        <p class="usage-empty" id="historyOfferingsEmpty" role="status" hidden>No offerings reported yet. Another BCP system (e.g. Enrollment or Class Scheduling) sends these through the Offering API once the subject is offered.</p>
        <p class="usage-empty history-offerings-note" id="historyOfferingsNote" hidden></p>
      </section>
    </div>
    <!-- Footer: Summarize at the left; Subject Master, Subject Mapping and Close at the right. One line from 760px; below it the two groups
         take a row each. -->
    <div class="modal-footer mapping-details-footer history-footer">
      <div class="history-footer__start"><button type="button" class="secondary-action-button" id="historySummarizeButton"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> Summarize with CIMF</button></div>
      <div class="history-footer__end">
        <a class="secondary-action-button" id="historySubjectLink" href="subjects.php" aria-label="Open in Subject Master" hidden><i class="fa-solid fa-book" aria-hidden="true"></i> Subject Master</a>
        <a class="secondary-action-button" id="historyMappingLink" href="subject_mapping.php" aria-label="View in Subject Mapping" <?= $canViewSubjectMapping ? '' : 'hidden' ?>><i class="fa-solid fa-diagram-project" aria-hidden="true"></i> Subject Mapping</a>
        <button type="button" class="button-muted" data-modal-close>Close</button>
      </div>
    </div>
  </section>
</div>

<div class="sidebar-overlay" id="sidebarOverlay"></div>
<script src="../assets/curriculum-common.js?v=<?= $commonVersion ?>"></script>
<script src="../assets/placement-groups.js?v=<?= (int)filemtime(__DIR__ . '/../assets/placement-groups.js') ?>"></script>
<script src="../assets/offering-history.js?v=<?= $scriptVersion ?>"></script>
</body>
</html>
