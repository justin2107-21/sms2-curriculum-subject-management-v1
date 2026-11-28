'use strict';
// Subject History Details dialog (modules/curriculum/assets/offering-history.js), mock DOM: Type badges, summary strip (no version count, no tooltip), cards without a left accent, section counts and search, one status chip per version row,
// the CHED reference shows only "Reference - CHED sample", no Historical/Current chip, no "Effectivity not recorded" or "Captured" line,
// empty state for reported offerings. Browser rendering, keyboard use and tooltip placement are checked separately.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
class El { constructor(id) { Object.assign(this, { id, value: '', hidden: false, innerHTML: '', textContent: '', handlers: {}, dataset: {}, style: {}, href: '' }); }
  addEventListener(k, fn) { this.handlers[k] = fn; } querySelector() { return new El('q'); } querySelectorAll() { return []; } closest() { return this; } focus() {} }
const els = new Map(), el = id => { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); };
const root = el('offeringHistoryWorkspace'); root.dataset = { historyApi: '/api', canMapping: '1', canSubjects: '1' };
let cascadeConfig, versionNo = '48', context, timeline, opened = 0;
const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const ui = { escapeHtml: esc, formatUnits: v => String(v), formatDate: d => 'Nov 20, 2026', debounce: f => f, setCount() {}, renderPagination() {}, showToast(m) { throw new Error(m); },
  createModal: () => ({ open() { opened++; }, close() {} }),
  createCascadingAutocomplete: c => { cascadeConfig = c; return { get: i => ({ getSelectedId: () => (i === 2 ? versionNo : '1') }) }; },
  fetchJson: async (api, a) => {
    if (a.action === 'context_options') return { options: [{ id: 1 }] };
    if (a.action === 'context') return { record: context };
    if (a.action === 'version_subjects') return { pagination: { total_records: 1 }, subjects: [{ placement_id: 5, subject_id: 9, subject_code: 'PF102', subject_title: 'Event-Driven Programming', units: 3, year_level: '3rd Year', semester: '1st Semester', is_required: 1, version_count: 1, reported_count: 0 }] };
    if (a.action === 'timeline') return { subject: { id: 9, current_code: 'CMO25-PF102', current_title: 'Event-Driven Programming', current_units: 3 }, program: { code: 'BSIT', name: 'Bachelor of Science in Information Technology' }, timeline, reported: { rows: [], total: 0 } };
  } };
const win = { CurriculumUI: ui, CSMSReference: { mark() {} } };
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/offering-history.js', 'utf8'), { document: { getElementById: el, querySelectorAll: () => [], querySelector: () => null }, window: win, setTimeout, clearTimeout, console });
const wait = ms => new Promise(r => setTimeout(r, ms));
async function open(ctx, tl) {
  context = ctx; timeline = tl; cascadeConfig.onChange(); await wait(400);
  const before = opened; el('historyRows').handlers.click({ target: { closest: () => ({ dataset: { row: '0' } }) } }); await wait(50);
  assert.equal(opened, before + 1, 'dialog opened');
  return { rows: el('historyTimelineRows').innerHTML, strip: el('historyDetailsBody').innerHTML };
}
const labels = strip => [...strip.matchAll(/<dt[^>]*>([^<]*)</g)].map(m => m[1]);
// Status chips only: the Type badge is the third cell.
const chips = html => ((html.split('data-label="Status"')[1] || '').match(/class="csms-chip/g) || []).length;
const typeCell = html => (html.split('data-label="Type"><div>')[1] || '').split('</div>')[0];
const v = o => ({ curriculum_code: 'BSIT-2026', curriculum_name: 'BSIT 2026', version_label: 'V', version_status: 'draft', year_level: '3rd Year', semester: '1st Semester', is_required: 1, effective_academic_year: null, placement_created_at: '2026-11-20', is_selected: false, is_reference: false, lifecycle: [], snapshot_complete: 1, snapshot_captured_at: '2026-11-20', subject_code: 'PF102', subject_title: 'Event-Driven Programming', units: 3, ...o });
(async () => {
  // CHED reference: exactly one status chip, the reference label; no archived/Historical/Selected chips.
  let r = await open({ version_id: 48, record_source: 'cmo25_2015_sample' }, [v({ version_label: 'CHED CMO 25 s.2015 Sample (Reference)', version_status: 'archived', is_reference: true, is_selected: true })]);
  assert.equal(chips(r.rows), 1, 'reference row has exactly one chip');
  assert.match(r.rows, /Reference - CHED sample/); assert.doesNotMatch(r.rows, /Historical|Current|archived|Archived|Selected/);
  assert.doesNotMatch(r.rows, /Effectivity not recorded|Captured|Stored date/); assert.match(r.rows, /Recorded Nov 20, 2026/);
  // The CHED reference gets the same Subject Master link as any version, beside its reference badge; no "Reference only" text and no version count.
  assert.ok(r.strip.includes('<div class="history-summary-link">') && r.strip.includes('href="subjects.php?subject_id=9">Open in Subject Master</a>'), 'reference strip has the link');
  assert.equal(r.strip.split('Reference - CHED sample').length, 2); assert.doesNotMatch(r.strip, /Reference only|Appears in|csms-info/);
  assert.equal(el('historyDetailsTitle').textContent, 'Event-Driven Programming'); assert.equal(el('historyDetailsContext').textContent, 'PF102');
  // BCP rows: lifecycle status only, one chip each, whatever the status.
  versionNo = '42';
  r = await open({ version_id: 42 }, [v({ version_status: 'draft', is_selected: true }), v({ version_label: 'V2', version_status: 'approved', effective_academic_year: '2024-2025' }), v({ version_label: 'V3', version_status: 'archived', snapshot_complete: 0 })]);
  const rows = r.rows.split('</tr>').filter(x => x.includes('<tr'));
  assert.equal(rows.length, 3); rows.forEach(x => assert.equal(chips(x), 1, 'one chip per BCP row'));
  assert.match(rows[0], />Draft</); assert.match(rows[1], />Approved</); assert.match(rows[2], />Archived</);
  assert.doesNotMatch(r.rows, /Historical|Current|Selected|Reference - CHED|No snapshot|Effectivity not recorded|Captured/);
  assert.match(rows[1], /Effective 2024-2025/);
  assert.match(r.strip, /Open in Subject Master/); assert.match(r.strip, /subjects\.php\?subject_id=9/); assert.match(r.strip, />BSIT</); assert.match(r.strip, /<dd>3<\/dd>/);
  assert.equal(el('historyReportedEmpty').hidden, false); assert.equal(el('historyReportedWrap').hidden, true);
  assert.equal(el('historyReportedCount').textContent, '0'); assert.equal(el('historyReportedSearch').hidden, true);
  assert.equal(el('historyAppearsCount').textContent, '3'); assert.equal(el('historyAppearsSearch').hidden, true);
  // Table: Type badge, no "Appears in" cell, Reported dash. Dialog strip: no version count or tooltip, one Type badge when every version agrees.
  assert.ok(el('historyRows').innerHTML.endsWith('<span class="csms-chip csms-chip--type">Required</span></td><td class="csms-ctable__num">-</td></tr>'));
  assert.doesNotMatch(el('historyRows').innerHTML, /1 version/);
  assert.doesNotMatch(r.strip, /Appears in|1 version|csms-info|Reference/); assert.equal(r.strip.includes('<dt class="sr-only">Type</dt>'), true);
  assert.deepEqual(labels(r.strip), ['Program', 'Units', 'Type', 'Subject Master']);
  // Types: Elective amber, another value keeps its own label in grey, none is a dash; mixed or missing types leave the strip without a badge.
  r = await open({ version_id: 42 }, [v({ is_required: 0 }), v({ is_required: 7 }), v({ is_required: null })]);
  const types = r.rows.split('</tr>').filter(x => x.includes('<tr')).map(typeCell);
  assert.deepEqual(types, ['<span class="csms-chip history-type--elective">Elective</span>', '<span class="csms-chip csms-chip--type-unset">7</span>', '—']);
  assert.equal(r.strip.includes('<dt class="sr-only">Type</dt>'), false);
  r = await open({ version_id: 42 }, [v({ is_required: null })]);
  assert.equal(r.strip.includes('<dt class="sr-only">Type</dt>'), false);
  // More than eight rows: search box and "X of Y". Without subject.view the link spot is a dash, the same for the reference as for any version.
  r = await open({ version_id: 42 }, Array.from({ length: 15 }, (_, i) => v({ version_label: 'V' + i })));
  assert.equal(el('historyAppearsSearch').hidden, false); assert.equal(el('historyAppearsCount').textContent, '15 of 15');
  root.dataset.canSubjects = '0';
  r = await open({ version_id: 48, record_source: 'cmo25_2015_sample' }, [v({ is_reference: true, is_required: null })]);
  assert.deepEqual(labels(r.strip), ['Program', 'Units', 'Source', 'Subject Master']);
  assert.doesNotMatch(r.strip, /Reference only|href=/); assert.ok(r.strip.includes('<span class="csms-ctable__muted">—</span>'));
  // The two cards have a plain 1px border: no left accent. Header tint and card radius stay.
  const css = fs.readFileSync('modules/curriculum/assets/subject-history.css', 'utf8');
  const rule = css.split('#historyDetailsModal .usage-section{')[1].split('}')[0];
  assert.doesNotMatch(rule, /border-left/); assert.match(rule, /border:1px solid/); assert.match(rule, /border-radius/);
  assert.ok(css.split('#historyDetailsModal .usage-section__head{')[1].split('}')[0].includes('background:var(--csms-navy-50'), 'tinted header bar kept');
  console.log('PASS: offering-history dialog mock-DOM checks (Type badges, one status chip per row, reference label and link, summary strip, no card accent, counts, empty state).');
})().catch(e => { console.error(e); process.exitCode = 1; });
