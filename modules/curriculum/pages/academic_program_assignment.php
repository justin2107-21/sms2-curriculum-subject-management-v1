<?php
// Academic Strand/Course Assignment (official module), with the former Subjects page merged in. One view:
//   the program list (program and strand cards; one search over programs and assigned subjects; "Unassigned subjects" in its dropdown lists
//   the subjects of no program, with "Assign to program"), and ?program=: that program's assigned subjects with how many curricula use each,
//   New subject (create and assign, one transaction), Assign existing subject and CIMF Assignment Review.
// Both views are in the page; assignment-views.js switches them and keeps ?level=&q=&program= in history.
// The toolbars are Subject Offering History's (.csms-filter-row); tables and pagination are those of Academic Programs.
// program_centric_assignment.php and subject_centric_assignment.php render this page; subjects.php redirects to the program list.
// Every action is checked by the server: subject.create / subject.update for the subject, program_assignment.manage for assignments.
require_once __DIR__ . '/../../../shared/bootstrap.php';
if (!is_authenticated()) { header('Location: ../../../auth/signin.php'); exit; }
require_permission('program_assignment.view');
require_permission('subject.view');
require_once __DIR__ . '/../services/CIMFConfig.php';
require_once __DIR__ . '/../../../shared/ui/access_chip.php';
$userId = current_user_id();
$can = static fn(string $permission): bool => $userId !== null && user_can($userId, $permission);
$canManageAssignments = $can('program_assignment.manage');
$canCreate = $can('subject.create');
$canUpdate = $can('subject.update');
$canBrowse = $can('program.view') && $can('curriculum.view');
$programParam = trim((string)($_GET['program'] ?? $_GET['program_id'] ?? ''));
if ($programParam !== '' && filter_var($programParam, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) === false) { http_response_code(400); exit('Invalid academic program.'); }
// The program list, or one program (its id is in the address). Without program access only the Unassigned subjects list is offered.
$view = $programParam !== '' && $canBrowse ? 'program' : 'cards';
$activeNav = 'program-assignment-program';
$e = static fn($value): string => htmlspecialchars((string)$value, ENT_QUOTES, 'UTF-8');
$v = static fn(string $file): int => (int)filemtime(__DIR__ . '/' . $file);
$cimfStatus = CIMFConfig::status(CIMFConfig::load());
$self = basename($_SERVER['SCRIPT_NAME'] ?? 'program_centric_assignment.php');
if (!in_array($self, ['program_centric_assignment.php', 'subject_centric_assignment.php', 'academic_program_assignment.php'], true)) $self = 'program_centric_assignment.php';
?>
<!DOCTYPE html><html lang="en"><head>
<?php require __DIR__ . '/../../../shared/favicon.php'; ?>
<meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<meta name="csrf-token" content="<?= $e(csrf_token()) ?>"/>
<title>Academic Strand/Course Assignment - BCP Student Management System</title>
<link rel="stylesheet" href="../../../css/dashboard.css"/><link rel="stylesheet" href="../assets/curriculum.css"/>
<link rel="stylesheet" href="../assets/subject-mapping.css"/><link rel="stylesheet" href="../assets/program-assignment.css?v=<?= $v('../assets/program-assignment.css') ?>"/>
<link rel="stylesheet" href="../../../css/csms-typography.css"/><link rel="stylesheet" href="../assets/subject-mapping-final.css?v=<?= $v('../assets/subject-mapping-final.css') ?>"/>
<link rel="stylesheet" href="../assets/subject-master.css?v=<?= $v('../assets/subject-master.css') ?>"/>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>
</head><body>
<?php $APP_ROOT = '../../../'; $ACTIVE_NAV = $activeNav; require __DIR__ . '/../../../shared/sidebar.php'; ?>
<div class="main"><?php require __DIR__ . '/../../../shared/topbar.php'; ?>
<main class="content curriculum-content mapping-content program-assignment-content subject-master-content" id="programAssignmentWorkspace" data-view="<?= $e($view) ?>"
 data-assignment-api="../http/program_assignment_actions.php" data-subject-api="../http/subject_actions.php" data-builder-page="curriculum_builder.php" data-page="<?= $e($self) ?>"
 data-can-manage="<?= $canManageAssignments ? '1' : '0' ?>" data-can-create="<?= $canCreate ? '1' : '0' ?>" data-can-update="<?= $canUpdate ? '1' : '0' ?>" data-can-browse="<?= $canBrowse ? '1' : '0' ?>"
 data-open-subject="<?= $e(filter_var($_GET['subject_id'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) ?: '') ?>" data-cimf-status="<?= $e($cimfStatus) ?>">
<div class="page-title-bar curriculum-title-bar"><div><h1 class="page-title"><i class="fa-solid fa-share-nodes" aria-hidden="true"></i> Academic Strand/Course Assignment</h1>
<p class="page-subtitle">Subjects and their assignments across academic programs and strands.</p></div>
<div class="card-header-actions assignment-page-actions"><?= ui_access_chip(['program_assignment.manage', 'subject.create', 'subject.update']) ?></div></div>
<!-- Program list: the shared toolbar, then the program and strand cards, or the Unassigned subjects table -->
<div class="mapping-workspace-shell" id="cardsView"<?= $view === 'cards' ? '' : ' hidden' ?>><div class="csms-panel">
<div class="csms-filter-row" role="search">
<label class="csms-search"><span class="sr-only">Search programs, strands or subjects</span><input type="search" id="subjectFind" maxlength="100" placeholder="Search program or subject" autocomplete="off" aria-controls="cardGroups"/></label>
<select class="csms-select" id="cardLevel" aria-label="Show"><?php foreach (($canBrowse ? ['all' => 'All programs', 'college' => 'College', 'shs' => 'Senior High School'] : []) + ['unassigned' => 'Unassigned subjects'] as $value => $label): ?><option value="<?= $value ?>" data-label="<?= $label ?>"><?= $label ?></option><?php endforeach; ?></select>
<?php if ($canCreate && $canManageAssignments): ?><button type="button" class="primary-action-button assignment-toolbar-end" id="newSubjectMainButton"><i class="fa-solid fa-plus" aria-hidden="true"></i> New subject</button><?php endif; ?>
</div>
<p class="assignment-found" id="cardFound" role="status" hidden><span id="cardFoundText"></span> <button type="button" class="csms-link" id="cardFoundUnassigned" hidden></button></p>
<div id="programList">
<div class="csms-program-grid" id="cardLoading" aria-busy="true" aria-label="Loading programs"></div>
<div class="csms-empty" id="cardError" role="alert" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>Programs could not be loaded</strong><span id="cardErrorText"></span><button type="button" class="button-muted" id="cardRetry">Retry</button></div>
<div class="csms-empty" id="cardNoMatch" role="status" hidden><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><strong id="cardNoMatchText"></strong><button type="button" class="button-muted" id="cardClear">Clear search</button></div>
<div class="subject-card-groups" id="cardGroups" hidden>
<section data-group="college" aria-labelledby="cardHeadCollege"><h2 class="csms-program-group__head" id="cardHeadCollege">College degree programs <span class="csms-chip csms-chip--type" id="cardCountCollege"></span></h2><div class="csms-program-grid" id="cardGridCollege"></div><p class="csms-program-group__empty" id="cardEmptyCollege" hidden>No college degree programs recorded yet.</p></section>
<section data-group="shs" aria-labelledby="cardHeadShs"><h2 class="csms-program-group__head" id="cardHeadShs">SHS strands <span class="csms-chip csms-chip--type" id="cardCountShs"></span></h2><div class="csms-program-grid" id="cardGridShs"></div><p class="csms-program-group__empty" id="cardEmptyShs" hidden>No SHS strands recorded yet.</p></section>
</div></div>
<article class="domain-card assignment-card" id="unassignedPanel" aria-label="Unassigned subjects" hidden>
<div class="csms-table-scroll program-table-scroll" tabindex="0" aria-label="Scrollable unassigned subjects">
<table class="csms-ctable csms-ctable--plan assignment-subject-table">
<colgroup><col class="csms-col-code"><col><col class="assignment-col-units"><col class="assignment-col-status"><?php if ($canManageAssignments): ?><col class="assignment-col-action"><?php endif; ?></colgroup>
<thead><tr><th scope="col" class="csms-ctable__code">Code</th><th scope="col">Title</th><th scope="col" class="csms-ctable__num">Units</th><th scope="col">Status</th><?php if ($canManageAssignments): ?><th scope="col">Action</th><?php endif; ?></tr></thead>
<tbody id="unassignedRows"></tbody>
</table></div>
<div class="pagination-bar" id="unassignedPagination"></div>
</article>
</div></div>
<?php if ($canBrowse): ?>
<!-- One program / strand: back, then heading and actions, the shared toolbar and one flat table -->
<div class="mapping-workspace-shell" id="programView"<?= $view === 'program' ? '' : ' hidden' ?>><div class="csms-panel">
<div><a class="button-muted" id="backToList" href="<?= $e($self) ?>"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> <span id="backLabel">Back to programs</span></a></div>
<div class="assignment-program-row">
<div><h2 class="assignment-program-name" id="programHeading"></h2><p class="subtle-text" id="programTotals"></p></div>
<?php if ($canManageAssignments): ?><div class="assignment-actions">
<?php if ($canCreate): ?><button type="button" class="primary-action-button" id="newSubjectButton" data-in-program="1" disabled><i class="fa-solid fa-plus" aria-hidden="true"></i> New subject</button><?php endif; ?>
<button type="button" class="button-muted" id="assignButton" disabled><i class="fa-solid fa-link" aria-hidden="true"></i> Assign existing subject</button>
<button type="button" class="button-muted" id="cimfReviewButton" disabled><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> CIMF Assignment Review</button>
<span class="csms-info" id="assignReason" hidden><button type="button" class="csms-info__btn" aria-label="Why Assign is unavailable" aria-describedby="assignReasonTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="assignReasonTip"></span></span>
</div><?php endif; ?>
</div>
<?php if ($canManageAssignments): ?><div class="assignment-notice" id="placedNotice" role="status" hidden><span id="placedNoticeText"></span><button type="button" class="button-muted" id="reconcileButton">Assign placed subjects</button></div><?php endif; ?>
<form class="csms-filter-row" role="search" id="assignmentFilters">
<label class="csms-search"><span class="sr-only">Search subject code or title</span><input type="search" id="assignmentSearch" maxlength="100" placeholder="Search code or title"/></label>
<select class="csms-select" id="usedFilter" aria-label="Used in"><option value="">Used in: All</option><option value="unplaced">Not in a curriculum yet</option></select>
<select class="csms-select" id="subjectSort" aria-label="Sort"><option value="code">Code (A-Z)</option><option value="term">Year and semester</option></select>
</form>
<article class="domain-card assignment-card" id="programSubjectPanel">
<div class="csms-table-scroll program-table-scroll" tabindex="0" aria-label="Scrollable subjects of this program">
<table class="csms-ctable csms-ctable--plan assignment-subject-table">
<colgroup><col class="csms-col-code"><col><col class="assignment-col-units"><col class="assignment-col-curricula"><col class="assignment-col-status"></colgroup>
<thead><tr><th scope="col" class="csms-ctable__code">Code</th><th scope="col">Title</th><th scope="col" class="csms-ctable__num">Units</th><th scope="col" class="csms-ctable__center">Curricula</th><th scope="col">Status</th></tr></thead>
<tbody id="programSubjectRows"><tr><td colspan="5" class="state-cell">Loading subjects…</td></tr></tbody>
</table></div>
<div class="pagination-bar" id="programSubjectPagination"></div>
</article>
<div class="csms-empty" id="programEmpty" role="status" hidden><strong>No subjects assigned to this program yet.</strong>
<?php if ($canManageAssignments): ?><div class="assignment-actions assignment-empty-actions">
<?php if ($canCreate): ?><button type="button" class="primary-action-button" data-empty-action="newSubjectButton"><i class="fa-solid fa-plus" aria-hidden="true"></i> New subject</button><?php endif; ?>
<button type="button" class="button-muted" data-empty-action="assignButton"><i class="fa-solid fa-link" aria-hidden="true"></i> Assign existing subject</button>
</div><?php endif; ?></div>
</div></div>
<?php endif; ?>
</main><div class="footer">Bestlink College of the Philippines &middot; CSMS-SMS2 &copy; 2026</div></div>

<?php if ($canManageAssignments): ?><div class="curriculum-modal" id="assignModal" hidden><div class="modal-backdrop" data-modal-close></div><section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="assignModalTitle">
<div class="modal-header"><div><h2 id="assignModalTitle">Assign existing subject</h2><p class="modal-context" id="assignModalContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
<form class="domain-form" id="assignForm"><div class="form-error" role="alert" hidden></div><label class="form-field"><span id="assignSearchLabel">Search subjects</span><div class="record-autocomplete"><input type="search" id="assignSearch" placeholder="Search by code or title"/><input type="hidden" id="assignId"/><button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear selection" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button><div class="record-autocomplete-options" id="assignOptions" role="listbox" hidden></div></div><small id="assignHelp">Inactive, archived and reference-only CHED subjects, and subjects already assigned to this program, are not listed.</small></label>
<div class="selected-assignment"><h3 id="selectedTitle">Selected (0)</h3><ul id="selectedRecords"></ul></div><div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary" disabled>Assign</button></div></form></section></div>
<?php endif; ?>
<?php if ($canBrowse && $canManageAssignments): ?>
<div class="curriculum-modal" id="reconcileModal" hidden><div class="modal-backdrop" data-modal-close></div><section class="modal-dialog modal-dialog-wide" role="dialog" aria-modal="true" aria-labelledby="reconcileTitle">
<div class="modal-header"><div><h2 id="reconcileTitle">Assign placed subjects</h2><p class="modal-context" id="reconcileContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
<div class="confirmation-body"><div class="form-error" role="alert" hidden></div><p class="subtle-text">Assignment is program-level. The curriculum plan is not changed. Subjects already assigned are left as they are.</p><div id="reconcileChecks"></div></div>
<div class="modal-actions modal-actions-padded"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="button" class="button-primary" id="confirmReconcile" disabled>Assign</button></div></section></div>
<?php endif; ?>

<!-- One subject dialog for details, New subject and Edit subject: the shared .csms-usage-dialog with Subject Mapping's
     Placement details header. Header and footer stay put; only the body scrolls. -->
<div class="curriculum-modal mapping-details-modal csms-usage-dialog" id="subjectDialog" hidden>
<div class="modal-backdrop" id="subjectBackdrop"></div>
<section class="modal-dialog modal-dialog-scroll subject-dialog" role="dialog" aria-modal="true" aria-labelledby="subjectDialogTitle" aria-describedby="subjectDialogContext">
<div class="modal-header"><div><p class="modal-kicker" id="subjectDialogKicker">Subject</p><h2 id="subjectDialogTitle">Subject</h2><p class="modal-context" id="subjectDialogContext"></p></div><button type="button" class="modal-close-button" id="subjectDialogX" aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
<form id="subjectForm" class="subject-dialog__form" novalidate><div class="modal-body subject-dialog__body" id="subjectDialogBody"></div><div class="modal-footer subject-dialog__footer" id="subjectDialogFooter"></div></form>
</section></div>

<div class="sidebar-overlay" id="sidebarOverlay"></div>
<script src="../assets/curriculum-common.js?v=<?= $v('../assets/curriculum-common.js') ?>"></script>
<script src="../../../js/csms-menu.js?v=<?= $v('../../../js/csms-menu.js') ?>"></script>
<script src="../assets/subject-form.js?v=<?= $v('../assets/subject-form.js') ?>"></script>
<script src="../assets/assignment-views.js?v=<?= $v('../assets/assignment-views.js') ?>"></script>
<script src="../assets/subject-catalog.js?v=<?= $v('../assets/subject-catalog.js') ?>"></script>
<?php if ($canBrowse): ?><script src="../../../js/csms-review.js?v=<?= $v('../../../js/csms-review.js') ?>"></script><script src="../assets/program-assignment.js?v=<?= $v('../assets/program-assignment.js') ?>"></script>
<?php endif; ?>
</body></html>
