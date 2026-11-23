'use strict';
// Subject Mapping presentation (modules/curriculum/assets/outcomes-presentation.js), DB-free:
//  - Origin: CLOs the CHED importer stores with origin 'ched_sample' read "CHED sample" (they used to fall through to "Manual"),
//  - Origin / Review cell: one chip at most (origin is text),
//  - no "Read only: curriculum lifecycle protection." line on a protected version (the Read Only pill says it),
//  - CLO dialog: statement first, Origin + Review status facts only, Inherited only when inherited, "None recorded", limitations as a tooltip,
//  - Graduate Outcomes: the CHED reference reads "No assessment data - CHED sample" instead of "Not assessed"; BCP unchanged.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ui = { escapeHtml: esc, statusBadge: (state, label) => '<span class="csms-chip csms-chip--' + state + '">' + esc(label || state) + '</span>', statusLabel: s => String(s || '').replaceAll('_', ' ') };
const win = { CurriculumUI: ui };
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/outcomes-presentation.js', 'utf8'), { window: win, globalThis: win });
const P = win.OutcomesPresentation; let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const chips = html => (html.match(/class="csms-chip/g) || []).length;

const placement = { subject_code: 'CC101', subject_title: 'Intro', version_label: 'V', year_level: '1st Year', semester: '1st Semester' };
const clo = o => ({ id: 1, clo_code: 'CLO1', clo_statement: 'Explain computing.', sequence_order: 1, record_state: 'active', origin: 'manual', review_state: null, source_clo_id: null, ...o });
const perm = { manageClos: true, managePlans: true };

// Reference: imported CLO, protected version.
let data = { placement, editable: false, clos: [clo({ origin: 'ched_sample' })], alignments: [], plans: [], parent_mappings: [], disclaimer: 'Planning does not establish attainment.' };
let html = P.cloWorkspace(data, perm);
ok(html.includes('CHED sample') && !html.includes('>Manual<'), 'imported CHED CLO shows "CHED sample", not "Manual"');
ok(!html.includes('lifecycle protection'), 'no "Read only: curriculum lifecycle protection." line');
const row = html.split('<tbody>')[1];
ok(chips(row.split('</td>').find(td => td.includes('clo-origin'))) === 0, 'Origin / Review cell: no chip when there is no review state');
ok(/<table class="csms-ctable clo-table">/.test(html) && !html.includes('academic-detail-table') && !html.includes('record-code'), 'shared module table, no tinted code cell');
let d = P.cloDetail(data, 1, perm);
ok(d.indexOf('clo-statement') < d.indexOf('clo-facts'), 'statement comes first');
ok(/Origin<\/dt><dd>CHED sample/.test(d) && /Review status<\/dt>/.test(d), 'facts: Origin and Review status');
ok(!/Record state|Sequence|Not inherited|Inherited from CLO/.test(d), 'no Record state Active, Sequence or "Not inherited"');
ok(d.includes('Graduate outcome alignments') && d.includes('Planned assessments') && (d.match(/None recorded/g) || []).length === 2, 'both sections, "None recorded" when empty');
ok(!d.includes('Planning and Review Limitations') && /role="tooltip"[^>]*>Planning does not establish attainment\./.test(d), 'limitations moved into one tooltip');
ok(!/PLANNED|GRADUATE OUTCOME ALIGNMENTS/.test(d) && d.includes('clo-section__title'), 'sentence-case section titles');

// BCP: manual, inherited and reviewed records keep their data and actions.
data = { placement, editable: true, clos: [clo({ id: 2, origin: 'inherited', source_clo_id: 7, review_state: 'approved' })], alignments: [{ id: 3, clo_id: 2, outcome_code: 'IT01', outcome_text: 'x', rationale: 'r', record_state: 'active', origin: 'manual', review_state: null, parent_mapping_id: 9 }],
  plans: [{ id: 4, clo_id: 2, record_state: 'active', plan_status: 'planned', assessment_method: 'Exam', planned_task: 't', performance_indicator: 'p', origin: 'manual', source_plan_id: null }], parent_mappings: [], disclaimer: '' };
html = P.cloWorkspace(data, perm);
ok(html.includes('Inherited') && chips(html.split('<tbody>')[1].split('</td>').find(td => td.includes('clo-origin'))) === 1, 'inherited + reviewed: origin text and one review chip');
ok(html.includes('data-clo-edit="2"') && html.includes('data-clo-create'), 'BCP edit and create actions kept');
d = P.cloDetail(data, 2, perm);
ok(/Inherited from CLO<\/dt><dd>7/.test(d), 'Inherited shown when it is inherited');
ok(d.includes('IT01') && d.includes('Exam') && d.includes('clo-plan-form') && d.includes('clo-edit-form') && d.includes('clo-alignment-edit-form'), 'alignments, plans and edit forms kept for BCP');
ok(P.cloWorkspace({ ...data, editable: true }, { manageClos: false, managePlans: true }).includes('CLO management permission is required'), 'permission notes kept');
ok(P.cloWorkspace({ placement, editable: true, clos: [clo({ record_state: 'withdrawn' })], alignments: [], plans: [] }, perm).includes('Withdrawn; history retained'), 'withdrawn keeps its chip');

// Graduate Outcomes wording.
const outcomes = [{ id: 1, outcome_code: 'IT01', outcome_text: 'a', coverage_status: 'not_assessed', mapping_count: 19 }];
ok(P.outcomeTable(outcomes, null, true).includes('No assessment data - CHED sample') && P.filterChips(P.chipCounts(outcomes, ''), 'all', true).includes('No assessment data'), 'reference: "No assessment data" wording');
ok(P.outcomeTable(outcomes, null, false).includes('>Not assessed<') && P.filterChips(P.chipCounts(outcomes, ''), 'all', false).includes('Not assessed'), 'BCP keeps "Not assessed"');
ok(P.statusLabel('mapped', true) === 'Mapped', 'other states unchanged for the reference');
console.log(`PASS: ${n} Subject Mapping presentation checks (CLO origin, one chip per cell, CLO dialog, reference outcome wording).`);
