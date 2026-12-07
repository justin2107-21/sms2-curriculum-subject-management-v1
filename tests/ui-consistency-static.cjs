'use strict';
// DB-free guard for the page-header / context-bar / state-message work (UI_Audit Batch 5).
// Static checks only: the behaviour itself is exercised in a real browser by tools/uitest/run.ps1.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = file => fs.readFileSync(file, 'utf8');

const topbar = read('shared/topbar.php');
for (const asset of ['css/csms-tokens.css', 'css/csms-fonts.css', 'css/csms-components.css', 'css/session-warning.css',
    'js/csms-context-bar.js', 'js/csms-live-states.js', 'js/session-timeout.js']) {
    assert.ok(topbar.includes(asset), 'shared topbar must load ' + asset);
}
for (const asset of ['css/csms-fonts.css', 'css/csms-components.css', 'js/csms-context-bar.js', 'js/csms-live-states.js']) {
    assert.ok(fs.existsSync(asset), asset + ' must exist');
}
assert.ok(topbar.indexOf('csms-tokens.css') < topbar.indexOf('csms-components.css'), 'tokens load before the component layer');

// Page header: Newsreader comes from one shared file, the gutter is one token.
const fonts = read('css/csms-fonts.css');
assert.equal((fonts.match(/font-family: "Newsreader"/g) || []).length, 2, 'Newsreader latin + latin-ext faces');
assert.ok(!/@font-face\s*\{[^}]*Newsreader/.test(read('css/csms-dashboard.css')), 'dashboard css no longer declares the Newsreader faces');
assert.match(read('css/csms-tokens.css'), /--csms-page-gutter:\s*24px/);
const components = read('css/csms-components.css');
assert.match(components, /\.page-title-bar, \.mapping-workspace-header, \.subject-landing-header/);
assert.match(components, /--csms-page-gutter/);
assert.match(components, /\.csms-ctx-trigger/);
assert.match(components, /\.csms-ctx-panel/);
assert.ok(!/\.csms-context-bar|is-collapsed/.test(components), 'the collapsed summary bar is gone (D3 removed)');
assert.ok(!/overflow-x: clip/.test(components), 'the pinned-bar overflow workaround is gone');

// Pages: every header has an h1; Audit Logs and Reports no longer use h2 titles.
for (const [file, title] of [['admin/audit_logs.php', 'Audit Logs'], ['reports_tab/reports.php', 'Reports'], ['dashboard/account.php', 'Account Settings']]) {
    const source = read(file);
    assert.match(source, new RegExp('<h1 class="page-title">[^<]*(<i[^>]*></i>)?\\s*' + title), file + ' needs an h1 page title');
    assert.ok(!/<h2 class="page-title">/.test(source), file + ' must not use an h2 page title');
}
const reports = read('reports_tab/reports.php');
assert.ok(reports.includes("require __DIR__ . '/../shared/topbar.php'"), 'reports.php uses the shared topbar');
assert.ok(!/class="topbar"/.test(reports), 'reports.php has no private topbar copy');
assert.ok(!reports.includes('$sess_initial'), 'unescaped avatar initial is gone');

// Subject Mapping: the year dropdown is a hidden state holder (page script and tests keep their element); pills stay.
const mapping = read('modules/curriculum/pages/subject_mapping.php');
assert.ok(!mapping.includes('id="mappingYearTabs"') && !mapping.includes('addMappingButton'), 'year pills and Place Subject are gone');
assert.match(mapping, /<select class="csms-select" id="mappingYearFilter"/);
assert.match(mapping, /class="csms-filter-row" id="mappingMapToolbar"/);
assert.ok(!mapping.includes('mapping-map-toolbar'), 'Subject Mapping filter row uses the shared csms-filter-row');
const prereq = read('modules/curriculum/pages/prerequisite_configuration.php');
assert.ok(/csms-review[.]js/.test(prereq) && /csms-review[.]js/.test(mapping) && /id="reviewChecks"/.test(prereq) && !/pr-review-grid|reviewCounts/.test(prereq), 'Both review tabs use the shared review component');
assert.ok(!/pr-tabs|pr-note/.test(prereq) && /class="csms-tabs"/.test(prereq) && /class="csms-filter-row pr-toolbar"/.test(prereq) && /class="csms-select"/.test(prereq), 'Prerequisite page uses the shared tab, filter row and select classes');
assert.match(mapping, /class="csms-tabs" id="mappingWorkspaceTabs"/);
const electives = read('modules/curriculum/pages/electives_manager.php');
assert.ok(!/elective-tabs|elective-filters/.test(electives) && !/elective-tabs|elective-filters/.test(read('modules/curriculum/assets/electives-manager.css')), 'Electives page uses the shared tab and filter row classes');
assert.ok(/class="csms-tabs"/.test(electives) && /class="csms-filter-row"/.test(electives) && /class="csms-select"/.test(electives) && /csms-info__tip/.test(electives) && electives.includes("ui_access_chip(['elective.manage'], true)"), 'Electives page: shared tabs, filter row, selects, info tooltip, access chip');
{
    // One access chip on every page that edits data: each page declares its edit permission(s); version-scoped pages follow the version.
    const chipPages = {
        'modules/curriculum/pages/builder_workspace.php': "['curriculum.update'], true",
        'modules/curriculum/pages/subject_mapping.php': "['curriculum.outcome_mapping.manage'], true",
        'modules/curriculum/pages/prerequisite_configuration.php': "['prerequisite.manage'], true",
        'modules/curriculum/pages/electives_manager.php': "['elective.manage'], true",
        'modules/curriculum/pages/grade_weighting_setup.php': "['grade_weighting.manage'], true",
        // Subjects is merged in (subjects.php only redirects): one chip for subject and assignment edits.
        'modules/curriculum/pages/academic_program_assignment.php': "['program_assignment.manage', 'subject.create', 'subject.update']",
        'modules/curriculum/pages/curriculum_builder.php': "['program.create', 'program.update', 'curriculum.create']",
        'modules/curriculum/pages/subject_equivalency.php': "['equivalency.manage']",
        'modules/curriculum/pages/compliance_validator.php': "['compliance.run', 'compliance.manage']",
        'admin/users.php': "['user.manage']",
    };
    for (const [file, args] of Object.entries(chipPages)) {
        const page = read(file);
        assert.equal(page.split('ui_access_chip(').length - 1, 1, file + ': one access chip');
        assert.ok(page.includes('ui_access_chip(' + args + ')'), file + ': chip declares ' + args);
        assert.ok(!/Read-only for your role|>View only<|readOnlyBadge|builderAccessBadge/.test(page), file + ': no page-local read-only badge');
    }
    for (const file of ['modules/curriculum/pages/curriculum_history_view.php', 'modules/curriculum/pages/subject_history_view.php', 'modules/curriculum/pages/curriculum_export.php', 'dashboard/index.php'].filter(f => fs.existsSync(f))) assert.ok(!read(file).includes('ui_access_chip'), file + ': view-only page has no chip');
    const helper = read('shared/ui/access_chip.php'), script = read('js/csms-access-chip.js'), bar = read('js/csms-context-bar.js');
    assert.ok(helper.includes("'Read-only for your role'") && helper.includes("'Can edit'") && /data-version-scoped/.test(helper), 'helper: grey read-only, green can edit, version-scoped marker');
    assert.ok(/'csms:context-version-state'/.test(script) && script.includes("'Locked: ' + locked") && /in_review: 'In review', approved: 'Approved', archived: 'Archived', reference: 'Reference', ched_reference: 'Reference'/.test(script), 'script: amber Locked states from the context bar event');
    assert.ok(bar.includes("new CustomEvent('csms:context-version-state'"), 'context bar reports the selected version state');
    assert.ok(read('shared/topbar.php').includes('js/csms-access-chip.js'), 'chip script loaded once by the shared topbar');
    assert.ok(!['builderAccessBadge', "statusBadge('editable')"].some(t => read('modules/curriculum/assets/builder-workspace.js').includes(t)), 'Builder: old Editable / Read Only badge removed');
    assert.ok(read('modules/curriculum/assets/subject-mapping-final.css').includes('.csms-ctable--outcomes .csms-ctable__num { text-align: center; }'), 'Subjects linked header and numbers centred');
}
assert.match(components, /\.csms-hidden-field \{ display: none !important; \}/);

// Context picker: labels above select-like fields, searchable panels, Reset only (no collapsed summary / Change).
const bar = read('js/csms-context-bar.js');
assert.match(bar, /csms:curriculum-context-selection/);
assert.match(bar, /csms-ctx-reset/);
assert.ok(!/data-context-change|is-collapsed/.test(bar), 'no collapsed summary or Change link');
assert.match(bar, /role="listbox"/);
assert.match(bar, /aria-haspopup="listbox"/);
assert.match(bar, /Choose a curriculum version to begin/);
// The working context (address, saved context, resolution order) lives in one controller.
const controller = read('js/curriculum-context.js');
assert.match(controller, /window\.CSMSWorkingContext/);
assert.match(controller, /replaceState/);
assert.ok(!read('modules/curriculum/pages/prerequisite_configuration.php').includes('data-context-url'), 'URL writing belongs to the shared controller now');

// ST2: shared helpers announce errors as alerts and the rest as status.
const common = read('modules/curriculum/assets/curriculum-common.js');
assert.match(common, /toast\.setAttribute\('role', safeType === 'error' \? 'alert' : 'status'\)/);
assert.match(common, /errorBox\.setAttribute\('role', 'alert'\)/);
assert.match(common, /row\.setAttribute\('role', kind === 'error' \? 'alert' : 'status'\)/);
const live = read('js/csms-live-states.js');
assert.match(live, /\.error-state/);
assert.match(live, /aria-live/);
assert.match(live, /never overwritten/);

// Sidebar (D7): one icon column wide enough for every icon, no break inside "Course", drawer below the topbar on phones.
assert.match(read('css/csms-tokens.css'), /--sms2-sidebar-icon-column-size:\s*20px/);
const sidebar = read('shared/sidebar.php');
assert.ok(sidebar.includes('Academic Strand/<wbr>Course Assignment'), 'the strand label can break after the slash');
assert.ok(!sidebar.includes('sidebar-no-break">Academic Strand'), 'no no-break span that forces "/Course" to split');
assert.match(components, /body \.sidebar \{ height: calc\(100dvh - var\(--sms2-topbar-height, 56px\)\); top: var\(--sms2-topbar-height, 56px\); \}/);
assert.match(components, /overflow-wrap: break-word;\s*word-break: normal;/);

assert.ok(/csms-review[.]js/.test(electives) && /id="reviewChecks"/.test(electives) && !/elective-review-grid|reviewCounters|reviewIssues/.test(electives + read('modules/curriculum/assets/electives-manager.js')), 'Electives review uses the shared review component (no score cards)');
// Shared row menu: one csms-menu component serves Pre-requisite; Electives opens a group by row click and keeps no menu.
assert.ok(fs.existsSync('js/csms-menu.js') && /csms-menu[.]js/.test(prereq) && !/csms-menu|electiveRowMenu/.test(electives) && !/data-menu|openMenu/.test(read('modules/curriculum/assets/electives-manager.js')), 'Pre-requisite loads the shared row menu; Electives has none');
assert.ok(/class="csms-menu"/.test(prereq) && !/pr-menu|pr-rowmenu|pr-warn(?!ing)/.test(prereq + read('modules/curriculum/assets/prerequisite-configuration.css') + read('modules/curriculum/assets/prerequisite-configuration.js')), 'row menu markup and styles are shared');
assert.match(components, /.csms-menu {/);assert.match(components, /.csms-chip--type {/);
// Subject Mapping: four tabs, no Subject Trace, no Record Mapping form in the outcome dialog.
{ const mapping = read('modules/curriculum/pages/subject_mapping.php'), nav = mapping.slice(mapping.indexOf('id="mappingWorkspaceTabs"'), mapping.indexOf('</nav>'));
  assert.equal((nav.match(/role="tab"/g) || []).length, 4, 'Subject Mapping has four tabs');
  assert.ok(!/Subject Trace|mappingTabTrace|mappingPanelTrace/.test(mapping + read('modules/curriculum/assets/subject-mapping-final.js')), 'no Subject Trace in the page or its script');
  assert.ok(!/Record Mapping|data-outcome-add/.test(read('modules/curriculum/assets/outcomes-presentation.js')), 'no Record Mapping form in the outcome dialog'); }
// Placement edit (Builder), Subjects column and Archive style.
{ const bw = read('modules/curriculum/assets/builder-workspace.js'), bp = read('modules/curriculum/pages/builder_workspace.php'), sm = read('modules/curriculum/assets/subject-form.js'); // the Subjects dialog, now shared by Academic Strand/Course Assignment
  assert.ok(bw.includes('aria-label="Edit placement" title="Edit placement"><i class="fa-solid fa-pen"') && bw.includes('data-edit='), 'Builder row has an Edit (pencil) button labelled "Edit placement"');
  assert.ok(!/builderMoveMenu|data-move|fa-chevron-down/.test(bw + bp), 'the move (down-arrow) menu is gone');
  assert.ok(/id="builderEditModal"/.test(bp) && /name="is_required" id="builderEditType"/.test(bp) && /id="builderEditYear"/.test(bp) && /id="builderEditSemester"/.test(bp) && /<option value="1">Required<\/option><option value="0">Optional<\/option>/.test(bp), 'the edit dialog has Type (Required / Optional), Year and Semester');
  assert.ok(/data-remove=/.test(bw), 'Remove stays');
  assert.ok(/<th scope="col" class="csms-ctable__center">Type<\/th>/.test(sm) && /ui\.typeChip\(p\.is_required\)/.test(sm) && !/Also place in a curriculum version|name="year_level"|name="semester"/.test(sm), 'Subject dialog: Used in with the shared Required / Optional chip; no placement, year or semester fields');
  { const page = read('modules/curriculum/pages/academic_program_assignment.php'), common = read('modules/curriculum/assets/curriculum-common.js'), oh = read('modules/curriculum/assets/offering-history.js');
    assert.ok(page.indexOf('subject-form.js') < page.indexOf('program-assignment.js?') && page.indexOf('subject-form.js') < page.indexOf('subject-catalog.js'), 'The merged page loads the shared subject dialog before its view scripts');
    assert.ok(/function typeChip\(value\)/.test(common) && /csms-chip--optional/.test(common) && /ui\.typeChip\(value\)/.test(oh) && /^\.csms-chip--optional \{/m.test(read('css/csms-components.css')), 'one shared Required / Optional chip (CurriculumUI.typeChip) on Subjects and Offering History');
    assert.ok(/class="curriculum-modal mapping-details-modal csms-usage-dialog" id="subjectDialog"/.test(page) && /id="subjectDialogKicker">Subject</.test(page), 'Subject dialog: the shared usage dialog with the SUBJECT eyebrow');
    assert.ok(!/\['Code', esc\(subject\.subject_code\)\]|\['Title', esc\(subject\.subject_title\)\]/.test(sm) && /'Locked: used in '/.test(sm) && /id="subjectUsedTitle">Used in</.test(sm) && /ui\.versionStatusChip\(p\)/.test(sm) && /subject-builder-link/.test(sm) && !/<a class="csms-link" href="curriculum_builder/.test(sm), 'Subject dialog body: lock note, Used in with chips, one derived status chip, icon Open in Builder; no Code / Title rows, no text links');
    assert.ok(sm.indexOf('> Archive\', cls: \'button-danger\'') > 0 && sm.indexOf('> Archive\', cls: \'button-danger\'') < sm.indexOf('> Unassign\', cls: \'button-danger\'') && sm.indexOf('> Unassign\', cls: \'button-danger\'') < sm.indexOf('> Edit\', cls: \'button-muted\'') && /buttons\.push\(closeButton\);/.test(sm), 'Subject dialog footer: Archive (catalog) or Unassign (program), Edit, then Close last'); }
  assert.ok(/Archive', cls: 'button-danger'/.test(sm) && !/Archive', cls: 'button-muted'/.test(sm), 'the Subjects details Archive button uses the danger style'); }
// Pre-requisite Configuration: no reference notice, aligned semester tables, the Prerequisite Details dialog, one tabs gap.
{ const page = read('modules/curriculum/pages/prerequisite_configuration.php'), js = read('modules/curriculum/assets/prerequisite-configuration.js'), css = read('modules/curriculum/assets/prerequisite-configuration.css');
  assert.ok(!/prSampleBanner|pr-sample-note|Read-only reference/.test(page + js + css), 'no CHED reference notice box (the Reference chip beside Change says it)');
  assert.ok(!/Term not specified in the CHED sample|pr-term-note/.test(js + css), 'no per-row term note in the rules tables');
  assert.ok(!/ruleInfoTip|About this page/.test(page), 'no info icon beside the rule counts');
  assert.ok(/<section id="panel-review"[\s\S]*?<p class="pr-scope-note"><strong>Scope:<\/strong> A prerequisite must be placed in an earlier term \(a system rule\)\. Co-requisites, year-standing requirements and group rules such as 'any one of these subjects' are not yet supported\.<\/p>\s*<\/section>/.test(page), 'one Scope note at the bottom of Validation Review');
  { const bw = read('modules/curriculum/assets/builder-workspace.js'), bcss = read('modules/curriculum/assets/builder-workspace.css'), comp = read('css/csms-components.css');
    assert.ok(/view\.renderYears\(grouped, termCard, counted\)/.test(bw) && /groupView\.renderYears\(grouped, termCard,/.test(js), 'Builder Plan and Prerequisite Rules draw the same year blocks (CurriculumPlacementView.renderYears)');
    assert.ok(/^\.builder-year \{/m.test(comp) && /^\.builder-year__pair \{/m.test(comp) && !/^\.builder-year \{|^\.builder-year__pair \{/m.test(bcss), 'year-block CSS lives once, in css/csms-components.css'); }
  assert.ok(js.includes('<colgroup><col class="pr-col-code"><col class="pr-col-subject"><col class="pr-col-requires"><col class="pr-col-actions"></colgroup>') && js.includes(`<table class="csms-ctable pr-table">' + PR_COLUMNS + '<thead>`), 'every semester table gets the one shared colgroup');
  assert.ok(/\.pr-table \{ table-layout:fixed; width:100%; \}/.test(css) && /\.pr-col-code \{ width:9rem; \}/.test(css) && /\.pr-col-requires \{ width:28%; \}/.test(css) && !/pr-col-issues/.test(css + js) && /\.pr-col-actions \{ width:3\.5rem; \}/.test(css) && !/\.pr-table \.csms-ctable__action \{[^}]*width:1%/.test(css), 'fixed column widths; the actions column is always reserved; issues sit in the Requires cell');
  const dialog = (page.match(/<div class="curriculum-modal" id="detailsModal"[\s\S]*?<\/section>/) || [''])[0];
  assert.ok(/<section class="modal-dialog modal-dialog-scroll pr-details-dialog"/.test(dialog) && /<div><h2 id="detailsModalTitle">[^<]*<\/h2><p class="modal-context" id="detailsModalContext"><\/p><\/div>/.test(dialog), 'dialog header: subject title and year/semester line (Subject History Details pattern)');
  assert.ok(/<div class="modal-body pr-modal-body">\s*<div id="detailsBody">/.test(dialog) && /#detailsModal \.pr-details-dialog \{ display:flex; flex-direction:column; overflow:hidden;/.test(css) && /#detailsModal \.pr-details-dialog \.modal-body \{ flex:1 1 auto; min-height:0; overflow-y:auto;/.test(css), 'the body scrolls and the footer stays pinned');
  const footer = (dialog.match(/<div class="modal-actions modal-actions-padded pr-details-actions">[\s\S]*<\/div>/) || [''])[0];
  assert.ok(/<div class="pr-details-actions__start">\s*<button type="button" class="button-muted" id="detailsChain">View chain<\/button>\s*<button type="button" class="button-muted" id="cimfSubjectReview" data-cimf-subject="">AI Review<\/button>\s*<\/div>/.test(footer), 'footer left: View chain and AI Review side by side');
  assert.ok(/<\?php if \(\$canManageRequirements\): \?>\s*<button class="button-muted" id="detailsEdit">Edit Rule<\/button>\s*<button class="button-danger" id="detailsRemove">Remove Rule<\/button><\?php endif; \?>\s*<button type="button" class="button-muted" data-modal-close>Close<\/button>\s*<\/div>$/.test(footer), 'footer right: the permission-gated edit actions, then Close');
  assert.ok(!/cimfSubjectReview|<button/.test(js.slice(js.indexOf('const dialogItem'), js.indexOf('function details('))) && js.includes("$('detailsChain')?.addEventListener('click',()=>{ dialogs.details.close(); menuAction('chain', state.target); });"), 'no button in the dialog body; View chain reuses the row menu handler');
  assert.ok(js.includes('<h3 class="csms-modal-heading pr-dialog-section__title">') && /body \.csms-modal-heading \{ font-family: inherit; font-size: 15px; font-weight: 600;[^}]*text-transform: none; color: var\(--csms-text, #1f2937\); \}/.test(read('css/csms-components.css')), 'section titles: the shared modal heading (sentence case, 15px semibold, near-black)');
  { const map = read('modules/curriculum/pages/subject_mapping.php'), pa = read('modules/curriculum/assets/subject-form.js');
    assert.ok(map.includes('<h3 class="csms-modal-heading mapping-detail-section">Placement</h3>') && map.includes('<h3 class="csms-modal-heading mapping-detail-section">Prerequisite information') && pa.includes('<h3 class="csms-modal-heading mapping-detail-section"'), 'Placement details and the subject dialog use the same modal heading');
    assert.ok(!/\.mapping-detail-section \{[^}]*font-/.test(read('modules/curriculum/assets/subject-mapping-final.css')), 'no second heading type for Placement details'); }
  const tokens = read('css/csms-tokens.css'), shared = read('css/csms-components.css'), mapCss = read('modules/curriculum/assets/subject-mapping-final.css');
  assert.ok(/--csms-tabs-gap: 16px;/.test(tokens) && shared.includes('.csms-tabs ~ .csms-panel[role="tabpanel"] { padding-top: var(--csms-tabs-gap, 16px); }'), 'one shared gap between tabs and the panel toolbar');
  assert.ok(mapCss.includes('#mappingPanelOutcomes.csms-panel { padding-top: var(--csms-tabs-gap, 16px); }')
    && read('modules/curriculum/assets/electives-manager.css').includes('.electives-content > .mapping-workspace-shell > .csms-panel { padding-top: var(--csms-tabs-gap, 16px); }'), 'Subject Mapping and Electives Manager use the same gap token');
  assert.ok(mapCss.includes('#mappingPanelMap.csms-panel { padding-top: 20px; gap: 20px; }'), 'Curriculum Map only: equal 20px above and below its toolbar'); }
// Chain Viewer: one layered diagram in term bands, no horizontal scrolling, Prerequisites / Leads to / Full chain, trace on hover.
{ const page = read('modules/curriculum/pages/prerequisite_configuration.php'), js = read('modules/curriculum/assets/prerequisite-configuration.js'), css = read('modules/curriculum/assets/prerequisite-configuration.css');
  assert.ok(page.indexOf('<script src="../assets/prerequisite-chain.js') > 0 && page.indexOf('<script src="../assets/prerequisite-chain.js') < page.indexOf('<script src="../assets/prerequisite-configuration.js'), 'the layout module loads before the page script');
  assert.ok(/<button type="button" data-dir="before" aria-pressed="false">Prerequisites<\/button>\s*<button type="button" data-dir="after" aria-pressed="false">Leads to<\/button>\s*<button type="button" data-dir="both" aria-pressed="true">Full chain<\/button>/.test(page) && /dir: 'both',/.test(js), 'Prerequisites / Leads to / Full chain filter, Full chain by default');
  assert.ok(!/fitChain|resetChain|centerChain|Center on subject|data-dir="requires"|data-dir="unlocks"|>Before<|>After<|>Both</.test(page + js), 'no Fit, Reset or Center on subject; no old filter names');
  assert.ok(/Prerequisites: what the subject requires\. Leads to: the subjects it opens\. Full chain: both\./.test(page), 'the info text uses the new names');
  const chainJs = js.slice(js.indexOf('// Chain Viewer: term bands'), js.indexOf('// Validation Review: the shared'));
  assert.ok(chainJs.length > 1000 && !/pr-chain-chip|required before/i.test(chainJs + css + read('modules/curriculum/assets/prerequisite-chain.js')) && js.includes("'<p class=\"pr-chain-legend\">Arrows point from a required subject to the subject that needs it.</p>'"), 'no repeated "required before" labels; one legend line');
  assert.ok(!/#chainViewport \{[^}]*(height:|overflow:auto)/.test(css) && /#chainViewport \{[^}]*overflow:hidden;/.test(css) && /style="height:' \+ Math\.ceil\(plan\.height\) \+ 'px"/.test(chainJs), 'no scrolling box: the diagram is as tall as its layout, inside the box width; the page scrolls vertically');
  const chainCss = css.slice(css.indexOf('/* Chain Viewer: layered drawing'));
  const sizes = [...chainCss.matchAll(/font-size:\s*([\d.]+)px/g)].map(m => Number(m[1]));
  assert.ok(chainCss.length > 500 && sizes.length >= 4 && sizes.every(size => size >= 13), 'no chain text below 13px: ' + sizes.join(','));
  assert.ok(/\.pr-chain-node__name \{ font-size:13px; line-height:16px; overflow-wrap:anywhere; \}/.test(css) && !/\.pr-chain-node[^{]*\{[^}]*text-overflow:ellipsis/.test(css), 'names wrap at 13px, no ellipsis');
  assert.ok(/\.pr-chain\.is-tracing \.pr-chain-node:not\(\.is-related\):not\(\.is-selected\), \.pr-chain\.is-tracing \.pr-chain__edges path:not\(\.is-related\) \{ opacity:\.25; \}/.test(css) && /\.pr-chain\.is-tracing \.pr-chain__edges path\.is-related \{[^}]*stroke-width:2\.25;/.test(css)
    && /@media \(prefers-reduced-motion: reduce\) \{ \.pr-chain-node, \.pr-chain__edges path \{ transition:none; \} \}/.test(css), 'tracing: linked arrows strong, others dimmed to 25%, selected never dimmed; no transition with reduced motion');
  assert.ok(/addEventListener\('mouseover'/.test(chainJs) && /addEventListener\('mouseleave'/.test(chainJs) && /addEventListener\('focusin'/.test(chainJs) && /addEventListener\('focusout'/.test(chainJs), 'tracing follows the mouse and keyboard focus, and is cleared on leave');
  assert.ok(/renderChain\(\{ reveal: true \}\)/.test(js) && /renderChain\(\{ focusSelected: true, reveal: true \}\)/.test(js) && /behavior: reduce \? 'auto' : 'smooth'/.test(chainJs), 'the selected card scrolls into view on open and after a re-centre, instantly with reduced motion');
  assert.ok(/else if\(b\.dataset\.chainNode\)recenter\(Number\(b\.dataset\.chainNode\)\);/.test(js) && !/class="pr-chain-node[^']*data-row=/.test(js), 'a node re-centres the chain (button: click, Enter and Space); it does not open the rule dialog');
  assert.ok(/aria-label="' \+ esc\(name \+ ', ' \+ term \+ ', ' \+ relationText\(relation, focusCode\)\)/.test(js) && /relation === 'selected' \? 'selected subject' : relation === 'before' \? 'prerequisite of ' \+ focusCode : focusCode \+ ' leads to it'/.test(js), 'every node has an aria-label with code, name, term and relation'); }
// Top bar account menu: the avatar is a menu button with three rows (identity, Profile, Sign out); Sign out lives only here.
{ const menuJs = read('js/topbar-menu.js'), account = read('dashboard/account.php');
  assert.ok(topbar.includes('<button type="button" class="avatar" id="topbarUserButton"') && topbar.includes('aria-haspopup="menu" aria-expanded="false" aria-controls="topbarUserMenu">'), 'the avatar is a menu button');
  assert.ok(topbar.indexOf('</header>') < topbar.indexOf('id="topbarUserPopup"') && /role="menu"/.test(topbar) && (topbar.match(/role="menuitem"/g) || []).length === 2 && topbar.includes('js/topbar-menu.js'), 'menu with two items, outside the header');
  assert.ok(topbar.includes("trim((string)($_SESSION['email'] ?? '')) ?: trim((string)($_SESSION['username'] ?? ''))") && topbar.split("htmlspecialchars($topbarSignedInAs, ENT_QUOTES, 'UTF-8')").length === 3, 'Signed in as: escaped email, else username');
  assert.ok(menuJs.includes("body.set('action', 'logout');") && menuJs.includes("body.set('_csrf_token', popup.dataset.csrfToken);") && menuJs.includes("method: 'POST'") && !menuJs.includes('confirm(') && topbar.includes("'shared/auth_actions.php'"), 'sign out: POST action=logout with the CSRF token, no confirmation');
  assert.ok(!/danger[- ]?(zone|info)|btnSignOut|btnDeleteAccount/i.test(account + read('css/account.css') + read('css/csms-typography.css')) && !/btn-danger/.test(account + read('css/account.css')), 'no Danger Zone left on Account Settings'); }
// Archives: counts live in the module pills; no duplicate heading, summary cards or module dropdown (the module value is still sent).
{ const account = read('dashboard/account.php'), js = read('js/archives.js');
  assert.ok(!/archives-heading|archiveSummary|archive-summary|<select[^>]*name="module"/.test(account + js + read('css/archives.css')), 'no heading, summary cards or module dropdown');
  assert.ok(account.includes('<input type="hidden" name="module" value="">') && js.includes("filters.elements.module.value='';") && /archive-chip-count/.test(js), 'module is still a request field, Clear Filters empties it, pills show counts'); }
// Policy: no self-service account deletion. The delete_account action stays listed and only refuses (admins deactivate from Users).
{ const actions = read('shared/auth_actions.php'), start = actions.indexOf("case 'delete_account': {"), end = actions.indexOf("log_application_error('Authentication action failed'", start); // delete_account is the last case
  assert.ok(start > 0 && end > start, 'the delete_account case is found');
  const block = actions.slice(start, end);
  assert.ok(!/DELETE\s+FROM\s+`?users/i.test(block) && !/ACCOUNT_DELETE|audit_log|\$conn->/.test(block), 'delete_account deletes, queries and logs nothing');
  assert.ok(/require_authenticated_user\(true\);\s*respond\(false, 'You cannot delete your own account\. Contact an administrator\.', \[\], 403\);\s*\}/.test(block), 'signed-in check, then an immediate 403 refusal');
  assert.ok(/\$databaseActions = \[[^\]]*'delete_account'[^\]]*\];/.test(actions) && actions.indexOf("require_http_method(['POST']);") < actions.indexOf('require_valid_csrf_token();') && actions.indexOf('require_valid_csrf_token();') < start, 'still a listed action behind POST and CSRF'); }
console.log('PASS: Batch 5 wiring (shared header assets, h1 titles, reports on shared topbar, hidden year holder, context bar hooks, live-state helpers)');
