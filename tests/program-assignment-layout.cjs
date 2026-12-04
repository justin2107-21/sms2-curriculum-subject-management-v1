// Academic Strand/Course Assignment layout: filled Assigned chip, rows grouped by placement (Builder order), no paging, row menu
// without Where used, Builder deep link (?subject=), Where used styled as Subject Mapping's Placement details, Unassign warned up front.
// Static checks; no browser, no database. Run: node tests/program-assignment-layout.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const page = read('modules/curriculum/pages/academic_program_assignment.php');
const js = read('modules/curriculum/assets/program-assignment.js');
const css = read('modules/curriculum/assets/program-assignment.css');
const builder = read('modules/curriculum/assets/builder-workspace.js');

// 1. Assigned = the filled success chip of "Approved"; Not assigned stays amber.
assert.ok(js.includes("chip('approved', 'Assigned')") && js.includes("chip('warning', 'Not assigned')"), 'Assigned uses csms-chip--approved');
assert.ok(!js.includes("chip('active', 'Assigned')"), 'the green outline Assigned chip is gone');

// 2. The Curriculum Builder Plan tab's year blocks: shared renderYears (semesters side by side, "No subjects", other terms wide),
//    "Not placed in this version" full width last; four columns, no horizontal scroll; no paging, no page size, no Placed in column.
assert.ok(page.includes('../assets/placement-groups.js') && page.indexOf('placement-groups.js') < page.indexOf('program-assignment.js?'), 'placement-groups.js loads before the page script');
assert.ok(js.includes('placementView.renderVersionGroups(records, { placement: r => r.placements[0] || null, id: r => r.subject_id, table: rowsTable })'), 'year blocks come from the shared CurriculumPlacementView.renderVersionGroups (run with the real helper in tests/offering-history-modal.cjs)');
assert.ok(js.includes('<th scope="col" class="csms-ctable__code">Code</th><th scope="col">Title</th><th scope="col" class="csms-ctable__num">Units</th><th scope="col">Assignment</th></tr>'), 'columns: Code, Title, Units, Assignment');
assert.ok(css.includes('.assignment-table{table-layout:fixed;width:100%}') && !/assignment-table{[^}]*min-width/.test(css), 'tables fit their card (no min-width)');
assert.ok(!['id="perPage"', 'assignmentPagination', '<th>Placed in</th>', 'assignment-col-placed'].some(t => (page + js + css).includes(t)), 'no page size, pagination or Placed in column');
assert.ok(!js.includes('renderPagination') && !js.includes('state.page'), 'no client paging');
assert.ok(js.includes('await ui.fetchJson(api, { ...query, page });') && js.includes('} while (++page <= pages);'), 'every page of the list is read');
assert.ok(js.includes('assigned · <strong>${state.total - state.assigned}</strong> not assigned'), 'totals kept');
assert.ok(page.includes('id="assignmentSearch"') && page.includes('id="coverageFilter"'), 'search and filter kept');

// 3. No ⋮ column or menu: the row (click, Enter / Space) opens Where used; rows are focusable (shared focus ring on .csms-row-click).
assert.ok(!['csms-rowmenu', 'CsmsMenu', 'assignmentRowMenu', 'csms-menu.js', 'data-menu', 'ctable__action'].some(t => (page + js).includes(t)), 'row menu removed');
assert.ok(js.includes('<tr class="csms-row-click" tabindex="0" data-row="') && js.includes("['Enter', ' '].includes(e.key)"), 'rows open Where used by click and keyboard');
assert.ok(js.includes("q.set('subject', subjectId)"), 'Builder deep link carries the subject');
assert.ok(builder.includes("params.get('subject')") && builder.includes('data-subject-id="') && builder.includes("row.classList.add('is-current-match')") && builder.includes('row.scrollIntoView('), 'Builder scrolls to and highlights the linked subject');
assert.ok(builder.includes('if (!quiet) showLinkedSubject();'), 'only after a full version load');

// 4. Where used = Subject Mapping's Placement details dialog; footer Assign / Unassign, Open in Builder, Close.
assert.ok(page.includes('class="curriculum-modal mapping-details-modal csms-usage-dialog" id="detailsModal"') && page.includes('<p class="modal-kicker">Where used</p><h2 id="detailsCode">'), 'same blue header: kicker, code, title');
assert.ok(!page.includes('id="detailsSummary"') && !js.includes('detailsSummary'), 'no separate chips row');
assert.ok(js.includes('<span class="mapping-detail-chips usage-chips" data-usage-chips>${usageView.chips}</span>') && js.includes("searchLabel: 'Search program code or name', chips: true })") && js.includes('usageView.chips = `<span>${esc(units)} Units</span>`'), 'Units and status chips on the first heading line');
const shared = read('css/csms-components.css');
assert.ok(shared.includes('.csms-usage-dialog .usage-chips{margin-left:auto}') && shared.includes('.csms-usage-dialog .usage-section:first-of-type .usage-section__head{margin-top:0}') && /@media \(max-width: 600px\) \{[\s\S]*\.csms-usage-dialog \.usage-chips\{flex-basis:100%;margin-left:0\}/.test(shared), 'chips right-aligned, wrap under the heading when narrow (shared usage dialog)');
assert.ok(!/#detailsModal \.usage-(chips|search|scroll|empty|section)/.test(css), 'no page copy of the shared usage dialog rules');
assert.ok(js.includes("chip(active ? 'approved' : 'inactive', active ? 'Active' : 'Inactive')"), 'Active is the filled success chip, Inactive red');
assert.ok(!js.includes('Assigned to ${programs}') && !js.includes('Placed in ${curricula}') && !js.includes('csms-chip--type-unset'), 'chips row: Units and status only (the counts are in the section headings)');
assert.ok(js.includes('<h3 class="csms-modal-heading mapping-detail-section" id="usage-${key}-title">') && js.includes('<span class="csms-chip csms-chip--type usage-count"'), 'section headings: the shared modal heading, count pill kept');
const footer = page.slice(page.indexOf('<div class="modal-footer mapping-details-footer">'));
assert.ok(footer.indexOf('id="detailsAssign"') < footer.indexOf('id="detailsUnassign"') && footer.indexOf('id="detailsUnassign"') < footer.indexOf('id="detailsBuilderLink"') && footer.indexOf('id="detailsBuilderLink"') < footer.indexOf('data-modal-close>Close'), 'footer order: Assign / Unassign, Open in Builder, Close');
assert.ok(page.includes('<?php if ($canManageAssignments): ?><button type="button" class="button-primary" id="detailsAssign" hidden>Assign</button><button type="button" class="button-danger" id="detailsUnassign" hidden>'), 'Assign primary, Unassign danger, managers only');
assert.ok(js.includes('link.hidden = !placedHere(f.row);'), 'Open in Builder only when placed in the selected version');

// 5. Assign / Unassign in the dialog: existing actions, then list and dialog refresh in place; placed subjects are refused up front.
assert.ok(/await refresh\(\);\s+if \(!\$\('detailsModal'\)\.hidden\) \{ await loadUsage\(true\);/.test(js),'refreshes the list and the dialog without closing it');
assert.ok(js.includes("result = await postAssign([usageView.id])") && js.includes("data.set('action', 'remove'); data.set('id', f.assignmentId)"), 'existing assign / remove actions');
assert.ok(js.includes("const warning = f.assigned ? (usageView.unassignBlocked || '') :"), 'no unassign warning when the dialog opens; Unassign enabled');
const action = js.slice(js.indexOf('async function detailsAction'), js.indexOf('button.disabled = true;', js.indexOf('async function detailsAction')));
assert.ok(action.includes('const blocked = unassignBlockedWarning(f);') && action.includes('usageView.unassignBlocked = blocked; syncDetailsActions();') && action.includes('box.focus();') && /box\.focus\(\);\s*return;/.test(action) && !/postForm|fetchJson|postAssign/.test(action), 'on click when placed: warning, focus, Unassign disabled, no request');
assert.ok(js.includes('cannot be unassigned. Placed in') && js.includes("usageView.data = null; usageView.unassignBlocked = '';"), 'warning text kept; cleared for the next subject');
assert.ok(!page.includes('id="removeModal"'), 'the separate Unassign dialog is gone');
assert.ok(js.includes("return !row || state.context?.version_reference ? [] : row.placements;"), 'the CHED sample never blocks an unassign');

console.log('PASS: program assignment layout (filled chips, Builder year blocks without paging or row menu, Builder deep link, Where used with Assign / Unassign in place)');
