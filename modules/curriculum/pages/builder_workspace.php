<?php
// Curriculum Builder workspace: one page for a version's plan, details and review. Included by curriculum_builder.php.
require_once __DIR__ . '/../../../shared/bootstrap.php';

if (!is_authenticated()) {
    header('Location: ../../../auth/signin.php');
    exit;
}
require_permission('curriculum.view');

$userId = (int)current_user_id();
$can = static fn(string $permission): bool => user_can($userId, $permission);
$assetVersion = static fn(string $file): int => (int)filemtime(__DIR__ . '/../assets/' . $file);
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <?php require __DIR__ . '/../../../shared/favicon.php'; ?>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <meta name="csrf-token" content="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>"/>
  <title>Curriculum Builder - BCP Student Management System</title>
  <link rel="stylesheet" href="../../../css/dashboard.css"/>
  <link rel="stylesheet" href="../assets/curriculum.css?v=<?= $assetVersion('curriculum.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping.css?v=<?= $assetVersion('subject-mapping.css') ?>"/>
  <link rel="stylesheet" href="../../../css/csms-typography.css?v=<?= (int)filemtime(__DIR__ . '/../../../css/csms-typography.css') ?>"/>
  <link rel="stylesheet" href="../assets/subject-mapping-final.css?v=<?= $assetVersion('subject-mapping-final.css') ?>"/>
  <link rel="stylesheet" href="../assets/builder-workspace.css?v=<?= $assetVersion('builder-workspace.css') ?>"/>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>
</head>
<body>
<?php
$APP_ROOT = '../../../';
$ACTIVE_NAV = 'curriculum-builder';
require __DIR__ . '/../../../shared/sidebar.php';
?>

<div class="main">
  <?php require __DIR__ . '/../../../shared/topbar.php'; ?>

  <main class="content curriculum-content mapping-content builder-content" id="builderRoot"
        data-program-api="../http/program_actions.php"
        data-curriculum-api="../http/curriculum_actions.php"
        data-version-api="../http/version_actions.php"
        data-assignment-api="../http/assignment_actions.php"
        data-requirement-api="../http/requirement_actions.php"
        data-review-api="../http/review_actions.php"
        data-reference-api="../http/version_reference_actions.php"
        data-compliance-api="../http/compliance_actions.php"
        data-user-id="<?= $userId ?>"
        data-can-submit="<?= $can('curriculum.review.submit') ? '1' : '0' ?>"
        data-can-decide="<?= $can('curriculum.review.decide') ? '1' : '0' ?>"
        data-can-attach="<?= $can('curriculum.reference.attach') ? '1' : '0' ?>"
        data-can-edit-plan="<?= $can('curriculum.update') ? '1' : '0' ?>"
        data-can-create-curriculum="<?= $can('curriculum.create') ? '1' : '0' ?>"
        data-can-create-version="<?= $can('curriculum.version.create') ? '1' : '0' ?>"
        data-can-pick-subject="<?= $can('subject.view') ? '1' : '0' ?>"
        data-can-view-prerequisites="<?= $can('prerequisite.view') ? '1' : '0' ?>"
        data-can-export="<?= $can('curriculum_export.view') ? '1' : '0' ?>"
        data-can-export-draft="<?= $can('curriculum_export.draft') ? '1' : '0' ?>"
        data-can-export-official="<?= $can('curriculum_export.official') ? '1' : '0' ?>"
        data-can-history="<?= $can('subject_history.view') ? '1' : '0' ?>">
    <div class="mapping-workspace-header">
      <div><h1 class="page-title">Curriculum Builder</h1><p class="page-subtitle">Plan, review and approve a curriculum version.</p></div>
      <span id="builderAccessBadge" hidden></span>
    </div>
    <section class="mapping-workspace-shell">
      <div class="builder-context-row csms-ctx-row">
      <section class="mapping-context-bar" aria-label="Curriculum context">
        <?php foreach (['program' => 'Program / Strand', 'curriculum' => 'Curriculum', 'version' => 'Curriculum Version'] as $key => $label): ?>
        <div class="mapping-context-field"><label for="<?= $key ?>Search"><?= $label ?></label><div class="record-autocomplete">
          <input type="search" id="<?= $key ?>Search" placeholder="<?= $key === 'program' ? 'Search program code or name' : ($key === 'curriculum' ? 'Choose program first' : 'Choose curriculum first') ?>" <?= $key !== 'program' ? 'disabled' : '' ?> autocomplete="off" role="combobox" aria-expanded="false" aria-controls="<?= $key ?>Options"/>
          <input type="hidden" id="<?= $key ?>Id"/>
          <button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear <?= $label ?>" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
          <div class="record-autocomplete-options" id="<?= $key ?>Options" role="listbox" aria-label="<?= $label ?> suggestions" hidden></div>
        </div></div>
        <?php if ($key !== 'version'): ?><span class="mapping-context-separator" aria-hidden="true"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span><?php endif; ?>
        <?php endforeach; ?>
      </section>
      <div class="builder-header__actions"><div class="builder-actions" id="builderActions"></div><div class="builder-actions" id="builderLinks"></div></div>
      </div>

      <div id="builderState" class="builder-state" role="status"><i class="fa-solid fa-table-list" aria-hidden="true"></i><h2>Choose a curriculum version to begin</h2><p>Pick a program, curriculum and version above. Your last choice is remembered.</p></div>

      <section id="builderVersion" class="builder-version" hidden aria-labelledby="builderVersionTitle">
        <header class="builder-header">
          <div class="builder-head__left">
            <p class="builder-eyebrow">Version workspace</p>
            <h2 id="builderVersionTitle"></h2>
            <p class="builder-head__sub" id="builderVersionSub"></p>
            <p class="builder-head__edit" id="builderLastEdit"></p>
          </div>
          <div class="builder-stats" role="group" aria-label="Version totals">
            <div class="builder-stat"><span class="builder-stat__label">Total units</span><strong class="builder-stat__value" id="builderUnits">—</strong></div>
            <div class="builder-stat"><span class="builder-stat__label">Target units</span><strong class="builder-stat__value" id="builderTarget">—</strong></div>
            <div class="builder-stat" id="builderConflictTile"><span class="builder-stat__label">Conflicts</span><strong class="builder-stat__value" id="builderConflicts">—</strong></div>
          </div>
          <div class="builder-more" id="builderMore" hidden><button type="button" class="builder-more__btn" id="builderMoreBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="builderMoreMenu" aria-label="Version actions" title="Version actions"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button>
            <div class="builder-more__menu" id="builderMoreMenu" role="menu" aria-label="Version actions" hidden></div></div>
        </header>
        <p class="builder-next" id="builderNext" hidden></p>

        <div class="builder-tabs" role="tablist" aria-label="Version sections">
          <button type="button" id="tabPlan" role="tab" aria-selected="true" aria-controls="panelPlan" data-tab="plan">Plan</button>
          <button type="button" id="tabDetails" role="tab" aria-selected="false" aria-controls="panelDetails" tabindex="-1" data-tab="details">Details and references</button>
          <button type="button" id="tabReview" role="tab" aria-selected="false" aria-controls="panelReview" tabindex="-1" data-tab="review">Review history</button>
        </div>

        <section id="panelPlan" role="tabpanel" aria-labelledby="tabPlan" class="builder-panel">
          <div class="builder-plan-bar"><div class="csms-filter-row" id="builderPlanSearchBox"><label class="csms-search"><span class="sr-only">Search code or title</span><input type="search" id="builderPlanSearch" placeholder="Search code or title" autocomplete="off" maxlength="100" aria-describedby="builderPlanSearchStatus"/></label><span class="csms-filter-row__summary" id="builderPlanSearchStatus" role="status"></span></div>
            <p class="builder-plan-note" id="builderPlanNote"></p><button type="button" class="primary-action-button" id="builderAddOpen" hidden><i class="fa-solid fa-plus" aria-hidden="true"></i> Add subject</button></div>
          <div id="builderPlan" class="csms-plan" aria-live="polite"></div>
        </section>

        <section id="panelDetails" role="tabpanel" aria-labelledby="tabDetails" class="builder-panel" hidden>
          <section class="builder-card"><h3>Version details</h3><dl class="builder-dl" id="builderDetails"></dl></section>
          <section class="builder-card">
            <div class="builder-panel__bar"><h3>Attached sources</h3><?php if ($can('curriculum.reference.attach')): ?><button type="button" class="secondary-action-button" id="builderAttachOpen" hidden><i class="fa-solid fa-paperclip" aria-hidden="true"></i> Attach supporting document (optional)</button><span class="builder-attach-locked" id="builderAttachLocked" hidden>Attachments are locked after submission.</span><?php endif; ?></div>
            <div class="csms-filter-row" id="builderRefFilter" hidden>
              <label class="csms-search"><span class="sr-only">Search attached sources by code or title</span><input type="search" id="builderRefSearch" placeholder="Search code or title" autocomplete="off" maxlength="100" aria-describedby="builderRefStatus"/></label>
              <label class="sr-only" for="builderRefPurpose">Purpose</label>
              <select class="csms-select" id="builderRefPurpose"><option value="">All purposes</option><option value="school_curriculum">Curriculum source</option><option value="regulatory">Regulatory context</option><option value="institutional_policy">Institutional policy</option><option value="other">Other</option></select>
              <span class="csms-filter-row__summary" id="builderRefStatus" role="status"></span>
            </div>
            <div class="table-scroll" id="builderReferencesTable"><table class="domain-table"><thead><tr><th>Attached source</th><th>Purpose</th><th>Origin and assessment</th><th>Attached by</th></tr></thead><tbody id="builderReferences"></tbody></table></div>
            <div class="builder-empty" id="builderReferencesEmpty" hidden><i class="fa-solid fa-paperclip" aria-hidden="true"></i><strong>No sources attached</strong><span>Documentary sources for this version appear here.</span></div>
          </section>
        </section>

        <section id="panelReview" role="tabpanel" aria-labelledby="tabReview" class="builder-panel" hidden>
          <section class="builder-card"><h3>Review history</h3>
            <div class="table-scroll" id="builderHistoryTable"><table class="domain-table"><thead><tr><th>Date</th><th>By</th><th>Action</th><th>Status</th><th>Reason</th></tr></thead><tbody id="builderHistory"></tbody></table></div>
            <div class="builder-empty" id="builderHistoryEmpty" hidden><i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i><strong>No review activity yet</strong><span>Submissions and decisions appear here.</span></div>
          </section>
        </section>
      </section>
    </section>
  </main>

  <div class="footer">Bestlink College of the Philippines &middot; CSMS-SMS2 &copy; 2026</div>
</div>

<?php if ($can('curriculum.create') || $can('curriculum.update')): ?>
<!-- New or renamed curriculum -->
<div class="curriculum-modal" id="builderCurriculumModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderCurriculumTitle">
    <div class="modal-header"><div><h2 id="builderCurriculumTitle">New curriculum</h2><p class="modal-context" id="builderCurriculumContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderCurriculumForm" class="domain-form" novalidate>
      <input type="hidden" name="id"/>
      <div class="form-error" role="alert" hidden></div>
      <div class="form-grid">
        <label class="form-field form-field-wide" id="builderCurriculumProgramField"><span>Program / Strand <strong>*</strong></span><select name="academic_program_id" required></select></label>
        <label class="form-field"><span>Curriculum code <strong>*</strong></span><input name="curriculum_code" maxlength="80" required/></label>
        <label class="form-field"><span>Curriculum name <strong>*</strong></span><input name="curriculum_name" maxlength="255" required/></label>
        <label class="form-field form-field-wide" id="builderFirstVersionField"><span>First version label <strong>*</strong></span><input name="first_version_label" maxlength="100" value="v1"/><small>A curriculum is opened through a version, so it starts with an editable one.</small></label>
      </div>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary" id="builderCurriculumSubmit">Create curriculum</button></div>
    </form>
  </section>
</div>
<?php endif; ?>

<?php if ($can('curriculum.version.create') || $can('curriculum.update')): ?>
<!-- New or renamed version -->
<div class="curriculum-modal" id="builderVersionModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderVersionFormTitle">
    <div class="modal-header"><div><h2 id="builderVersionFormTitle">New version</h2><p class="modal-context" id="builderVersionFormContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderVersionForm" class="domain-form" novalidate>
      <input type="hidden" name="id"/><input type="hidden" name="curriculum_id"/>
      <div class="form-error" role="alert" hidden></div>
      <div class="form-grid">
        <label class="form-field"><span>Version label <strong>*</strong></span><input name="version_label" maxlength="100" required/></label>
        <label class="form-field" id="builderVersionYearField"><span>Effective academic year (optional)</span><input name="effective_academic_year" maxlength="50"/></label>
        <label class="form-field form-field-wide" id="builderVersionDescField"><span>Description (optional)</span><textarea name="description" maxlength="60000" rows="3"></textarea></label>
      </div>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary" id="builderVersionSubmit">Create version</button></div>
    </form>
  </section>
</div>
<?php endif; ?>

<!-- Prerequisite conflict details -->
<div class="curriculum-modal" id="builderConflictModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderConflictTitle">
    <div class="modal-header"><div><h2 id="builderConflictTitle">Prerequisite conflict</h2><p class="modal-context" id="builderConflictSubject"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <div class="builder-conflict-body" id="builderConflictBody"></div>
  </section>
</div>

<?php if ($can('curriculum.update')): ?>
<!-- Plan editing: edit placement, add and remove dialogs -->
<div class="curriculum-modal" id="builderEditModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderEditTitle">
    <div class="modal-header"><div><h2 id="builderEditTitle">Edit placement</h2><p class="modal-context" id="builderEditContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderEditForm" class="domain-form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="form-grid">
        <label class="form-field"><span>Type <strong>*</strong></span><select name="is_required" id="builderEditType" required><option value="1">Required</option><option value="0">Optional</option></select></label>
        <label class="form-field"><span>Year / Grade level <strong>*</strong></span><select name="year_level" id="builderEditYear" required></select></label>
        <label class="form-field"><span>Semester <strong>*</strong></span><select name="semester" id="builderEditSemester" required></select></label>
      </div>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary">Save</button></div>
    </form>
  </section>
</div>
<?php if ($can('subject.view')): ?>
<div class="curriculum-modal" id="builderAddModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderAddTitle">
    <div class="modal-header"><div><h2 id="builderAddTitle">Add subject</h2><p class="modal-context" id="builderAddContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderAddForm" class="domain-form" novalidate>
      <input type="hidden" name="curriculum_version_id"/><input type="hidden" name="academic_program_id"/><input type="hidden" name="curriculum_id"/>
      <div class="form-error" role="alert" hidden></div>
      <div class="form-grid">
        <div class="form-field form-field-wide"><label for="builderAddSubject">Subject <strong>*</strong></label><div class="record-autocomplete">
          <input type="search" id="builderAddSubject" placeholder="Search subject code or title" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="builderAddOptions" aria-describedby="builderAddHint"/>
          <input type="hidden" name="subject_id" id="builderAddSubjectId"/>
          <button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear subject" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
          <div class="record-autocomplete-options" id="builderAddOptions" role="listbox" aria-label="Subject suggestions" hidden></div>
        </div><small id="builderAddHint"></small></div>
        <label class="form-field"><span>Year / Grade level <strong>*</strong></span><select name="year_level" id="builderAddYear" required></select></label>
        <label class="form-field"><span>Semester <strong>*</strong></span><select name="semester" id="builderAddSemester" required></select></label>
        <label class="form-field"><span>Placement <strong>*</strong></span><select name="is_required" required><option value="1">Required</option><option value="0">Optional</option></select></label>
      </div>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary">Add subject</button></div>
    </form>
  </section>
</div>
<?php endif; ?>
<div class="curriculum-modal" id="builderRemoveModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderRemoveTitle">
    <div class="modal-header"><div><h2 id="builderRemoveTitle">Remove subject</h2><p class="modal-context" id="builderRemoveContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderRemoveForm" class="domain-form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <p id="builderRemoveText"></p>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-danger">Remove</button></div>
    </form>
  </section>
</div>
<?php endif; ?>

<!-- Review action: Submit for review (optional comment), Approve or Return for changes (reason required) -->
<div class="curriculum-modal" id="builderReviewModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderReviewTitle">
    <div class="modal-header"><div><h2 id="builderReviewTitle">Review</h2><p class="modal-context" id="builderReviewContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderReviewForm" class="domain-form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <label class="form-field form-field-wide"><span id="builderReviewLabel">Comment</span><textarea name="reason" rows="3" maxlength="2000"></textarea></label>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary" id="builderReviewSubmit">Confirm</button></div>
    </form>
  </section>
</div>

<?php if ($can('curriculum.reference.attach')): ?>
<div class="curriculum-modal" id="builderAttachModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderAttachTitle">
    <div class="modal-header"><div><h2 id="builderAttachTitle">Attach supporting document</h2><p class="modal-context">Optional. Not needed to submit or approve this version.</p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderAttachForm" class="domain-form">
      <input type="hidden" name="curriculum_version_id"/>
      <div class="form-error" role="alert" hidden></div>
      <div class="form-grid">
        <p class="form-field-wide builder-attach-note" id="builderAttachEmpty" hidden>Ask a Super Admin to add the curriculum document (Compliance Validator → Sources → Add source, kind: Other document or Institutional curriculum)<?php if ($can('compliance.view')): ?> <a href="compliance_validator.php?view=sources">Open Sources</a><?php endif; ?></p>
        <label class="form-field form-field-wide"><span>Source record <strong>*</strong></span><select name="compliance_reference_id" required><option value="">Loading source records...</option></select></label>
        <label class="form-field form-field-wide"><span>Purpose <strong>*</strong></span><select name="reference_purpose" required aria-describedby="builderAttachPurposeHelp builderAttachPurposeLock"><option value="school_curriculum">Curriculum source</option><option value="regulatory">Regulatory context</option><option value="institutional_policy">Institutional policy</option><option value="other">Other</option></select>
          <small id="builderAttachPurposeHelp"></small><small class="builder-attach-lock" id="builderAttachPurposeLock" hidden></small></label>
        <?php if ($can('compliance.view')): ?><p class="form-field-wide builder-attach-more" id="builderAttachMore"><a href="compliance_validator.php?view=sources">Need a document that isn't listed? A Super Admin adds it in Compliance Validator → Sources.</a></p><?php endif; ?>
      </div>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button class="button-primary" type="submit">Attach</button></div>
    </form>
  </section>
</div>
<?php endif; ?>

<div class="sidebar-overlay" id="sidebarOverlay"></div>
<script src="../assets/curriculum-common.js?v=<?= $assetVersion('curriculum-common.js') ?>"></script>
<script src="../assets/placement-groups.js?v=<?= $assetVersion('placement-groups.js') ?>"></script>
<script src="../assets/builder-workspace.js?v=<?= $assetVersion('builder-workspace.js') ?>"></script>
</body>
</html>
