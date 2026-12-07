// Academic Strand/Course Assignment layout: one view (no tabs). The program list with the shared toolbar and the Unassigned subjects
// table; one program: back, heading and actions, toolbar, a flat paged table with "Curricula". A row opens the shared
// subject dialog. The list state is in the address (history).
// Static checks; no browser, no database. Run: node tests/program-assignment-layout.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const page = read('modules/curriculum/pages/academic_program_assignment.php');
const js = read('modules/curriculum/assets/program-assignment.js');
const catalog = read('modules/curriculum/assets/subject-catalog.js');
const form = read('modules/curriculum/assets/subject-form.js');
const css = read('modules/curriculum/assets/program-assignment.css');
const nav = read('modules/curriculum/assets/assignment-views.js');

// 1. One view: no tabs; the program list or one program, each in the page gutter and spaced by the shared panel (no hand-set margins).
assert.ok(!/assignment-tab|csms-tabs|role="tab|All subjects|By program \/ strand|tab=catalog|catalogView/.test(page + css), 'no tabs and no All subjects view');
assert.equal(page.split('<div class="mapping-workspace-shell" id=').length, 3, 'both views sit in the page gutter');
assert.equal(page.split('<div class="csms-panel">').length, 3, 'both views are spaced by .csms-panel');
assert.ok(!/(cardsView|programView|mapping-workspace-shell|csms-filter-row|csms-panel|assignment-program-row|assignment-found|assignment-notice)\s*\{[^}]*margin(-top|-bottom)?:(?!0[;}])/.test(css), 'no hand-set page or toolbar spacing');

// 2. Toolbars: the shared filter row (search first, then dropdowns); no counts.
for (const ids of [['subjectFind', 'cardLevel'], ['assignmentSearch', 'usedFilter', 'subjectSort']]) {
    const at = ids.map(id => page.indexOf('id="' + id + '"'));
    assert.ok(at.every((p, i) => p >= 0 && (i === 0 || p > at[i - 1])), 'toolbar order: ' + ids.join(', '));
}
assert.ok(!/csms-ctx-row__count|cardTotal|assignmentCount/.test(page + js + catalog), 'no program or record count on either toolbar');
assert.ok(page.includes("['unassigned' => 'Unassigned subjects']"), 'the dropdown has Unassigned subjects');

// 3. Program view: back alone, then heading + actions, then the toolbar, then the table.
const order = ['id="backToList"', 'id="programHeading"', 'id="programTotals"', 'id="newSubjectButton"', 'id="assignButton"', 'id="cimfReviewButton"', 'id="assignmentFilters"', 'id="programSubjectRows"'].map(s => page.indexOf(s));
assert.ok(order.every((p, i) => p >= 0 && (i === 0 || p > order[i - 1])), 'program view rows in order');
assert.ok(js.includes('<strong>${esc(state.program.program_code)}</strong> · ') && js.includes('assigned · ${payload.counts.all - payload.counts.unplaced} in a curriculum'), 'heading with the bold code and the totals line');
assert.ok(js.includes("state.program.level === 'shs' ? 'Back to strands' : 'Back to programs'"), 'the back button names programs or strands');
assert.ok(page.includes('<th scope="col" class="csms-ctable__code">Code</th><th scope="col">Title</th><th scope="col" class="csms-ctable__num">Units</th><th scope="col" class="csms-ctable__center">Curricula</th><th scope="col">Status</th>'), 'columns: Code, Title, Units, Curricula, Status');
assert.ok(js.includes('ui.renderPagination(') && catalog.includes('ui.renderPagination(') && js.includes('PER_PAGE = 10') && catalog.includes('PER_PAGE = 10'), 'both tables page by 10 with the shared pagination');
assert.ok(js.includes('new Set((placements || []).map(p => Number(p.version_id))).size') && js.includes('<span class="subtle-text">Not yet</span>') && js.includes('<td class="csms-ctable__center">${curricula(r.placements)}</td>'), '"Curricula": the number of versions, centred, muted Not yet');
assert.ok(page.includes('<option value="unplaced">Not in a curriculum yet</option>') && js.includes("option('unplaced', 'Not in a curriculum yet')") && !/Not placed yet/.test(page + js), '"Not in a curriculum yet" wording');
assert.ok(js.includes("used: $('usedFilter').value, sort: $('subjectSort').value") && js.includes('v.curriculum_code} · ${v.version_label}'), 'Used in and Sort are sent to the server');

// 4. Program list: subject matches, card footer, Unassigned subjects with "Assign to program" through the shared assign dialog.
assert.ok(catalog.includes("' found in ' + plural(found.programs, 'program')") && catalog.includes('Matches: '), 'search summary and "Matches:" on the cards');
assert.ok(catalog.includes("subjects' : 'subjects') + ' assigned'") || catalog.includes("(assigned === 1 ? 'subject' : 'subjects') + ' assigned'"), 'card footer: N subjects assigned');
assert.ok(catalog.includes('No subjects assigned yet') && catalog.includes('Every subject is assigned to a program.') && catalog.includes("level: 'unassigned'"), 'empty texts and the Unassigned list');
assert.ok(catalog.includes("assign?.open({ view: 'subject'") && js.includes("views.assign.open({ view: 'program'") && form.includes("data.set('view', target.view)"), 'one assign dialog for both directions');
assert.ok(!catalog.includes('openCreate'), 'New subject is only inside a program');

// Empty program: no toolbar, table or pagination; the empty state with the two actions for managers only.
assert.ok(/id="programEmpty"[^>]*hidden><strong>No subjects assigned to this program yet\.<\/strong>\n<\?php if \(\$canManageAssignments\)/.test(page) && page.includes('data-empty-action="newSubjectButton"') && page.includes('data-empty-action="assignButton"'), 'empty state with the two actions, managers only');
assert.ok(js.includes("$('assignmentFilters').hidden = empty;") && js.includes("$('programSubjectPanel').hidden = empty;") && js.includes('showEmpty(!payload.counts.all)'), 'an empty program hides the toolbar, table and pagination');

// The address holds level, search and program; cards push history; back uses history.back() or the saved filter; scroll is restored.
assert.ok(["p.set('level', level)", "p.set('q', q)", "p.set('program', program)", 'pushState({ fromList: true }', 'if (window.history.state?.fromList) { window.history.back(); return; }', "addEventListener('popstate', render)", "scrollRestoration = 'manual'", 'window.scrollTo(0, kept?.scroll || 0)', 'sessionStorage'].every(s => nav.includes(s)), 'history and scroll');
assert.ok(catalog.includes('views.openProgram(Number(card.dataset.program))') && catalog.includes('views.listChanged()') && page.includes('assignment-views.js'), 'the list pushes and replaces history through the one router');
assert.equal([js, catalog, nav].join('').split('parts.create(').length + [js, catalog].join('').split('CSMSSubjectForm.create(').length, 3, 'one subject dialog instance for both views');

// 5. Rows open the shared dialog by click and keyboard; no row menus; dialog actions by origin and permission.
assert.ok(![js, catalog, page].some(t => /csms-rowmenu|CsmsMenu|data-menu|subjectRowMenu/.test(t)), 'no three-dot menu');
assert.ok(js.includes('<tr class="csms-row-click" tabindex="0" data-row="') && js.includes("['Enter', ' '].includes(e.key)") && js.includes('subjectForm?.openDetails('), 'program rows open the subject dialog');
assert.ok(catalog.includes("['Enter', ' '].includes(event.key)") && catalog.includes('subjects.openDetails('), 'unassigned rows open the subject dialog');
assert.ok(form.includes('Assigned to programs / strands') && form.includes('if (!program && canUpdate && !reference') && form.includes('if (mine && canAssign) buttons.push(') && form.includes('if (canUpdate && !reference) buttons.push('), 'dialog actions by origin and permission');
assert.ok(form.includes("disabled: locked, title: reason, click: event => unassign(subject, mine, event.currentTarget)") && form.includes("data.set('action', 'remove'); data.set('id', assignment.assignment_id)") && form.includes('button.disabled = error.status === 409;'), 'Unassign is disabled with the reason when locked, else uses the guarded action and shows its refusal');
assert.ok(js.includes("action: 'placed_preview'") && js.includes("data.set('action', 'assign_placed')") && js.includes('Assign ${missing} placed subject'), 'notice button previews then assigns');

console.log('PASS: program assignment layout (one view, shared toolbars and spacing, program rows, Unassigned subjects, shared dialogs)');
