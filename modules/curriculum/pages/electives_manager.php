<?php
require_once __DIR__ . '/../../../shared/bootstrap.php';
require_once __DIR__ . '/../../../shared/ui/access_chip.php';

if (!is_authenticated()) {
    header('Location: ../../../auth/signin.php');
    exit;
}
require_permission('elective.view');

$userId = current_user_id();
$canManageElectives = $userId !== null && user_can($userId, 'elective.manage');
$avatarInitial = strtoupper(substr((string)($_SESSION['first_name'] ?? 'U'), 0, 1));
$curriculumCssVersion = (int)filemtime(__DIR__ . '/../assets/curriculum.css');
$typographyCssVersion = (int)filemtime(__DIR__ . '/../../../css/csms-typography.css');
$mappingCssVersion = (int)filemtime(__DIR__ . '/../assets/subject-mapping.css');
$electiveCssVersion = (int)filemtime(__DIR__ . '/../assets/electives-manager.css');
$curriculumCommonVersion = (int)filemtime(__DIR__ . '/../assets/curriculum-common.js');
$electiveScriptVersion = (int)filemtime(__DIR__ . '/../assets/electives-manager.js');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <?php require __DIR__ . '/../../../shared/favicon.php'; ?>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <meta name="csrf-token" content="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>"/>
  <title>Electives Manager - BCP Student Management System</title>
  <link rel="stylesheet" href="../../../css/dashboard.css"/>
  <link rel="stylesheet" href="../assets/curriculum.css?v=<?= $curriculumCssVersion ?>"/>
  <link rel="stylesheet" href="../assets/reference-banner.css?v=<?= (int)filemtime(__DIR__ . '/../assets/reference-banner.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping.css?v=<?= $mappingCssVersion ?>"/>
  <link rel="stylesheet" href="../assets/electives-manager.css?v=<?= $electiveCssVersion ?>"/>
  <link rel="stylesheet" href="../../../css/csms-typography.css?v=<?= $typographyCssVersion ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping-final.css?v=<?= (int)filemtime(__DIR__ . '/../assets/subject-mapping-final.css') ?>"/>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>
</head>
<body>
<?php
$APP_ROOT = '../../../';
$ACTIVE_NAV = 'electives-manager';
require __DIR__ . '/../../../shared/sidebar.php';
?>

<div class="main">
  <?php require __DIR__ . '/../../../shared/topbar.php'; ?>

  <main class="content curriculum-content mapping-content electives-content" id="electivesWorkspace" data-group-api="../http/elective_group_actions.php" data-can-manage-electives="<?= $canManageElectives ? '1' : '0' ?>">
    <div class="mapping-workspace-header">
      <div><h1 class="page-title">Electives Manager</h1><p class="page-subtitle">Manage elective subject groups within curriculum versions.</p></div>
      <div class="card-header-actions"><?= ui_access_chip(['elective.manage'], true) ?></div>
    </div>
    <section class="mapping-workspace-shell">
    <!-- The shared context row: the bar, and the page action at its right end (as on Builder and Subject Mapping). -->
    <div class="builder-context-row csms-ctx-row elective-context-row">
    <section class="mapping-context-bar elective-context" aria-label="Curriculum context">
      <?php foreach (['program'=>'Program / Strand','curriculum'=>'Curriculum','version'=>'Curriculum Version'] as $key=>$label): ?>
      <div class="mapping-context-field"><label for="<?= $key ?>Search"><?= $label ?></label><div class="record-autocomplete">
        <input type="search" id="<?= $key ?>Search" placeholder="<?= $key === 'program' ? 'Search program code or name' : ($key === 'curriculum' ? 'Choose program first' : 'Choose curriculum first') ?>" <?= $key !== 'program' ? 'disabled' : '' ?> autocomplete="off"/>
        <input type="hidden" id="<?= $key ?>Id"/>
        <button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear <?= $label ?>" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        <div class="record-autocomplete-options" id="<?= $key ?>Options" role="listbox" aria-label="<?= $label ?> suggestions" hidden></div>
      </div></div>
      <?php if ($key !== 'version'): ?><span class="mapping-context-separator" aria-hidden="true"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span><?php endif; ?>
      <?php endforeach; ?>
    </section>
    <?php if ($canManageElectives): ?><div class="builder-header__actions"><span class="elective-lock-tip" id="createElectiveGroupWrap"><button type="button" class="primary-action-button" id="createElectiveGroupButton" disabled><i class="fa-solid fa-plus" aria-hidden="true"></i> Create Elective Group</button></span></div><?php endif; ?>
    </div>
    <nav class="csms-tabs" role="tablist" aria-label="Electives Manager">
      <button type="button" id="groupsTab" role="tab" aria-selected="true" aria-controls="groupsPanel">Elective Groups</button>
      <button type="button" id="reviewTab" role="tab" aria-selected="false" aria-controls="reviewPanel" tabindex="-1">Validation Review</button>
    </nav>
    <div id="electiveState" class="csms-empty" role="status"><i class="fa-solid fa-bullseye" aria-hidden="true"></i><strong>Select a Program, Curriculum, and Version</strong><span>Select context to view elective groups.</span></div>
    <section id="groupsPanel" class="csms-panel" role="tabpanel" aria-labelledby="groupsTab" hidden>
      <div class="csms-filter-row">
        <label class="csms-search"><span class="sr-only">Search elective groups</span><input type="search" id="groupSearch" maxlength="100" placeholder="Search group name or subject"/></label>
        <select class="csms-select" id="yearFilter" aria-label="Year or grade"><option value="">All Years</option></select>
        <select class="csms-select" id="termFilter" aria-label="Semester"><option value="">All Semesters</option></select>
        <select class="csms-select" id="statusFilter" aria-label="Status"><option value="">Active and inactive</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="archived">Archived</option></select>
        <span class="csms-filter-row__summary" id="groupSummary" role="status"></span>
        <span class="csms-info"><button type="button" class="csms-info__btn" aria-label="About this page" aria-describedby="electiveInfoTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="electiveInfoTip">College curricula only: Senior High School elective categories are not supported here. Unit targets for electives are checked by the Compliance Validator, not on this page.</span></span>
      </div>
      <div id="groupCards"></div>
    </section>
    <section id="reviewPanel" class="csms-panel" role="tabpanel" aria-labelledby="reviewTab" hidden><div id="reviewChecks"></div><div id="reviewResult"></div></section>
    </section>
  </main>
  <div class="footer">Bestlink College of the Philippines &middot; CSMS-SMS2 &copy; 2026</div>
</div>
<div class="curriculum-modal" id="warnGroupModal" hidden><div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="warnGroupTitle">
    <div class="modal-header"><h2 id="warnGroupTitle">Issues</h2><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div id="warnGroupBody" class="elective-modal-body"></div>
    <div class="modal-actions modal-actions-padded"><button type="button" class="button-muted" data-modal-close>Close</button><?php if ($canManageElectives): ?><button type="button" class="button-primary" id="warnGroupEdit">Edit group</button><?php endif; ?></div>
  </section>
</div>
<!-- Group details: the shared .csms-usage-dialog with Subject Mapping's Placement details header (.mapping-details-modal), as the Academic
     Strand/Course Assignment "Where used" dialog. Header and footer stay put; only the body scrolls. -->
<div class="curriculum-modal mapping-details-modal csms-usage-dialog elective-dialog" id="viewGroupModal" hidden><div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-scroll" role="dialog" aria-modal="true" aria-labelledby="viewGroupTitle" aria-describedby="viewGroupContext" tabindex="-1">
    <div class="modal-header"><div><p class="modal-kicker">Elective group</p><h2 id="viewGroupTitle">Elective Group</h2><p class="modal-context" id="viewGroupContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div class="modal-body elective-dialog__body" id="viewGroupBody"></div>
    <div class="modal-footer elective-dialog__footer"><?php if ($canManageElectives): ?><span class="elective-lock-tip" id="viewArchiveWrap"><button type="button" class="button-danger" id="viewArchive"><i class="fa-solid fa-box-archive" aria-hidden="true"></i> Archive</button></span><span class="elective-lock-tip" id="viewEditWrap"><button type="button" class="button-muted" id="viewEdit"><i class="fa-solid fa-pen" aria-hidden="true"></i> Edit</button></span><?php endif; ?><button type="button" class="button-muted" data-modal-close>Close</button></div>
  </section>
</div>
<?php if ($canManageElectives): ?>
<div class="curriculum-modal mapping-details-modal csms-usage-dialog elective-dialog" id="groupFormModal" hidden><div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-scroll" role="dialog" aria-modal="true" aria-labelledby="groupFormTitle" aria-describedby="groupFormContext" tabindex="-1">
    <div class="modal-header"><div><h2 id="groupFormTitle">Create Elective Group</h2><p class="modal-context" id="groupFormContext">Students choose some subjects from this pool.</p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="groupForm" class="elective-dialog__form" novalidate>
      <div class="modal-body elective-dialog__body">
        <div class="form-error" role="alert" hidden></div>
        <section class="usage-section" aria-labelledby="groupDetailsTitle">
          <div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="groupDetailsTitle">Group details</h3></div>
          <div class="elective-form-grid">
            <label class="form-field is-full"><span>Group name *</span><input name="group_name" maxlength="150" placeholder="Professional Elective 1" required/></label>
            <label class="form-field"><span>Year level *</span><select name="year_level" required></select></label>
            <label class="form-field"><span>Semester *</span><select name="semester" required></select></label>
            <label class="form-field"><span>Subjects to choose *</span><input type="number" name="required_selections" min="1" step="1" value="1" required aria-describedby="requiredHint requiredError"/><small id="requiredHint">How many pool subjects a student takes.</small><small class="elective-field-error" id="requiredError" role="alert" hidden></small></label>
            <label class="form-field"><span>Status *</span><select name="status" required><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          </div>
        </section>
        <section class="usage-section elective-pool-field" aria-labelledby="poolTitle">
          <div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="poolTitle">Subject pool</h3><span class="csms-chip csms-chip--type usage-count" id="poolCount" role="status">0</span></div>
          <label class="sr-only" for="subjectSearch">Add a subject to the pool</label><small id="poolHint">Only active subjects placed in the selected year and semester are listed.</small>
          <div class="form-field"><div class="record-autocomplete"><input type="search" id="subjectSearch" placeholder="Search subject code or title" autocomplete="off" aria-describedby="poolHint poolError"/><input type="hidden" id="subjectId"/><button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear subject search" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button><div class="record-autocomplete-options" id="subjectOptions" role="listbox" aria-label="Eligible subject suggestions" hidden></div></div></div>
          <small class="elective-field-error" id="poolError" role="alert" hidden></small>
          <p id="poolSummary" class="elective-pool-summary" role="status"></p>
          <div id="selectedSubjects"></div>
        </section>
        <div id="placementWarning" class="elective-warning" hidden><strong>Placement mismatch</strong><p id="placementWarningText"></p><button type="button" class="button-muted" id="cancelPlacement">Cancel</button> <a id="mappingLink" class="button-muted">Open Curriculum Builder</a></div>
        <div id="allRequiredWarning" class="elective-warning" role="status" hidden>All available subjects are currently required. This group does not provide an alternative choice.</div>
      </div>
      <div class="modal-footer elective-dialog__footer"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="primary-action-button" id="groupFormSave">Save elective group</button></div>
    </form>
  </section>
</div>
<div class="curriculum-modal" id="archiveGroupModal" hidden><div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-small" role="alertdialog" aria-modal="true" aria-labelledby="archiveGroupTitle">
    <div class="modal-header"><h2 id="archiveGroupTitle">Archive Record</h2><button class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div class="confirmation-body"><p>Are you sure you want to archive this elective group?</p><p>The record will be removed from active views but retained in Archives.</p><strong id="archiveGroupName"></strong><div class="form-error" role="alert" hidden></div></div>
    <div class="modal-actions modal-actions-padded"><button class="button-muted" data-modal-close>Cancel</button><button class="button-danger" id="confirmArchive">Archive</button></div>
  </section>
</div>
<?php endif; ?>
<div class="sidebar-overlay" id="sidebarOverlay"></div>
<script src="../assets/curriculum-common.js?v=<?= $curriculumCommonVersion ?>"></script>
<script src="../../../js/csms-viewport-tip.js?v=<?= (int)filemtime(__DIR__ . '/../../../js/csms-viewport-tip.js') ?>"></script>
<script src="../../../js/csms-review.js?v=<?= (int)filemtime(__DIR__ . '/../../../js/csms-review.js') ?>"></script>
<script src="../assets/placement-groups.js?v=<?= (int)filemtime(__DIR__ . '/../assets/placement-groups.js') ?>"></script>
<script src="../assets/electives-manager.js?v=<?= $electiveScriptVersion ?>"></script>
</body></html>
