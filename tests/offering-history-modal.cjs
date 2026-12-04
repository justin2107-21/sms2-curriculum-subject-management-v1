'use strict';
// Subject Offering History (modules/curriculum/assets/offering-history.js), mock DOM with the real shared helpers (placement-groups.js
// renderVersionGroups, csms-context-bar.js CSMSVersionStatus): year blocks without paging, Last offered column, Offering history dialog in the
// shared usage-dialog markup (header, chips on the first heading line, derived version status, offerings newest first, footer order).
// Browser rendering, keyboard use and tooltip placement are checked separately. Run: node tests/offering-history-modal.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
class El { constructor(id) { Object.assign(this, { id, value: '', hidden: false, innerHTML: '', textContent: '', handlers: {}, dataset: {}, style: {}, href: '' }); }
  addEventListener(k, fn) { this.handlers[k] = fn; } replaceChildren(...c) { this.options = c; } querySelector() { return null; } querySelectorAll() { return []; } closest() { return this; } focus() {} }
const els = new Map(), el = id => { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); };
['historyYearFilter', 'historySemesterFilter', 'historyTypeFilter', 'historyOfferingFilter'].forEach(id => { el(id).options = [{ value: '', text: 'All' }]; });
el('historyNoMatch').querySelector = () => new El('q');
const root = el('offeringHistoryWorkspace'); root.dataset = { historyApi: '/api', canMapping: '1', canSubjects: '1' };
let cascadeConfig, versionNo = '42', context, timeline, reported, subjects, opened = 0;
const calls = [];
const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const ui = { escapeHtml: esc, typeChip: v => v === null || v === undefined || v === '' ? '—' : '<span class="csms-chip ' + (String(v) === '1' ? 'csms-chip--type">Required' : String(v) === '0' ? 'csms-chip--optional">Optional' : 'csms-chip--type-unset">' + esc(v)) + '</span>', codeHtml: c => esc(c).replaceAll('/', '/<wbr>'), formatUnits: v => String(v), formatDate: () => 'Dec 3, 2026', debounce: f => f, setCount(e, n) { e.textContent = n + ' records'; }, showToast(m) { throw new Error(m); },
  createModal: () => ({ open() { opened++; }, close() {} }),
  createCascadingAutocomplete: c => { cascadeConfig = c; return { get: i => ({ getSelectedId: () => (i === 2 ? versionNo : '1') }) }; },
  fetchJson: async (api, a) => {
    calls.push(a);
    if (a.action === 'context_options') return { options: [{ id: 1 }] };
    if (a.action === 'context') return { record: context };
    if (a.action === 'version_subjects') { const per = a.per_page, rows = subjects.slice((a.page - 1) * per, a.page * per); return { pagination: { total_records: subjects.length, total_pages: Math.max(1, Math.ceil(subjects.length / per)), page: a.page }, subjects: rows }; }
    if (a.action === 'timeline') return { subject: { id: 9, current_code: 'PF102', current_title: 'Event-Driven Programming', current_units: 3 }, program: { code: 'BSIT', name: 'BSIT' }, timeline, reported };
  } };
const win = { CurriculumUI: ui, CSMSReference: { mark() {} }, addEventListener() {}, innerWidth: 1440, innerHeight: 900 };
const doc = { getElementById: el, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, readyState: 'complete' };
const sandbox = { document: doc, window: win, setTimeout, clearTimeout, console, Intl, CustomEvent: class {}, Option: class { constructor(text, value) { Object.assign(this, { text, value }); } } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync('modules/curriculum/assets/placement-groups.js', 'utf8'), sandbox);
vm.runInContext(fs.readFileSync('js/csms-context-bar.js', 'utf8'), sandbox);
assert.ok(win.CSMSVersionStatus && win.CurriculumPlacementView.renderVersionGroups, 'shared helpers loaded');
vm.runInContext(fs.readFileSync('modules/curriculum/assets/offering-history.js', 'utf8'), sandbox);
const wait = ms => new Promise(r => setTimeout(r, ms));
const subj = (i, o = {}) => Object.assign({ placement_id: 100 + i, subject_id: 9, subject_code: 'S' + String(i).padStart(3, '0'), subject_title: 'Subject ' + i, units: 3, year_level: '1st Year', semester: '1st Semester', is_required: 1, reported_count: 0 }, o);
const v = o => Object.assign({ curriculum_code: 'BSIT-2026', curriculum_name: 'BSIT 2026', version_label: 'V', version_status: 'draft', review_status: null, record_source: null, year_level: '3rd Year', semester: '1st Semester', is_required: 1, effective_academic_year: null, placement_created_at: '2026-11-20', lifecycle: [], version_id: 1, version_created_at: '2026-01-01' }, o);
const static_ = { page: fs.readFileSync('modules/curriculum/pages/subject_history_view.php', 'utf8'), js: fs.readFileSync('modules/curriculum/assets/offering-history.js', 'utf8'), css: fs.readFileSync('modules/curriculum/assets/subject-history.css', 'utf8') };

(async () => {
  // ---- Table: every row of the version (60 rows = two API pages, no paging control), grouped into the Builder's year blocks.
  context = { version_id: 42, program_id: 1, curriculum_id: 1 };
  timeline = [v({ version_id: 42, version_label: 'V1', version_created_at: '2024-01-01', version_status: 'draft', review_status: 'approved', is_selected: true, lifecycle: [{ action: 'submit', created_at: '2026-12-01' }, { action: 'approve', created_at: '2026-12-03', actor_name: 'Acad Office' }] }),
    v({ version_id: 50, version_label: 'V2', version_created_at: '2025-06-01', version_status: 'draft', review_status: 'under_review' }), v({ version_id: 51, version_label: 'V3', version_created_at: '2026-01-01', version_status: 'archived' }),
    v({ version_id: 48, version_label: 'CHED sample', version_created_at: '2023-01-01', version_status: 'archived', record_source: 'cmo25_2015_sample', is_reference: true, placement_created_at: null })];
  reported = { total: 3, rows: [{ academic_year: '2024-2025', term: 'Summer', status: 'offered', section_count: 1, enrolled_count: 20 }, { academic_year: '2025-2026', term: '1st Semester', status: 'offered', section_count: 4, enrolled_count: null }, { academic_year: '2025-2026', term: '2nd Semester', status: 'cancelled', section_count: 0, enrolled_count: null }] };
  subjects = Array.from({ length: 60 }, (_, i) => subj(i, { semester: i % 2 ? '2nd Semester' : '1st Semester', year_level: i < 40 ? '1st Year' : '2nd Year', reported_count: i === 0 ? 3 : 0 }));
  subjects.push(subj(99, { year_level: '1st Year', semester: 'Summer' }));
  cascadeConfig.onChange(); await wait(400);
  const list = calls.filter(c => c.action === 'version_subjects');
  assert.deepEqual(list.map(c => [c.page, c.per_page]), [[1, 50], [2, 50]], 'all pages read, 50 at a time');
  assert.equal(el('historyCount').textContent, '61 records', 'count (now in the context row) follows the list');
  const html = el('historyGroups').innerHTML;
  assert.equal((html.match(/<section class="builder-year"/g) || []).length, 2, 'one block per year');
  assert.match(html, /<div class="builder-year__pair">/); assert.match(html, /builder-term--wide/); assert.match(html, /Summer/);
  assert.match(html, /<th scope="col" class="csms-ctable__code">Code<\/th><th scope="col">Title<\/th><th scope="col" class="csms-ctable__num">Units<\/th><th scope="col" class="csms-ctable__center">Type<\/th><th scope="col" class="csms-ctable__center">Last offered<span class="csms-info history-last-info"><button type="button" class="csms-info__btn" aria-label="About Last offered" aria-describedby="lastOfferedTip">/);
  assert.equal((html.match(/id="lastOfferedTip"/g) || []).length, 1, 'the Last offered (i) once a page, in the first header');
  assert.ok(html.includes('as reported to CSMS by another BCP system (e.g. Enrollment or Class Scheduling) through the Offering API.</span></span></th>'), 'same tooltip text');
  assert.doesNotMatch(html, /Year &amp; Semester|Reported/);
  // Last offered: newest "offered" term (the cancelled 2nd Sem does not count); no offerings is a muted "—" ("No offering reported"). Only rows with offerings are read.
  assert.equal(calls.filter(c => c.action === 'timeline').length, 1, 'timeline read only for subjects with offerings');
  assert.ok(html.includes('<td class="csms-ctable__center" data-last="101"><span class="csms-ctable__muted" title="No offering reported"><span aria-hidden="true">—</span><span class="sr-only">No offering reported</span></span></td>'), 'muted dash with tooltip');
  assert.ok(!static_.js.includes('Not yet'), 'no "Not yet" left');
  // Filters: options from the version; they combine with the search; empty columns hidden while filtering; count and empty text follow.
  assert.deepEqual(el('historyYearFilter').options.slice(1).map(o => [o.value, o.text]), [['1st Year', '1st Year'], ['2nd Year', '2nd Year']]);
  assert.deepEqual(el('historySemesterFilter').options.slice(1).map(o => o.value), ['1st Semester', '2nd Semester', 'Summer'], 'semesters: 1st, 2nd, then others');
  const change = async (id, value) => { el(id).value = value; el(id).handlers.change(); await wait(30); };
  await change('historyYearFilter', '2nd Year');
  assert.equal(el('historyCount').textContent, '20 records', 'count follows the filters');
  await change('historySemesterFilter', '2nd Semester');
  assert.equal(el('historyCount').textContent, '10 records');
  assert.doesNotMatch(el('historyGroups').innerHTML, /builder-term--empty|No subjects</, 'empty semester blocks hidden while filtering');
  await change('historyTypeFilter', '0');
  assert.equal(el('historyCount').textContent, '0 records'); assert.equal(el('historyNoMatch').hidden, false); assert.equal(el('historyGroups').hidden, true);
  await change('historyYearFilter', ''); await change('historySemesterFilter', ''); await change('historyTypeFilter', '');
  await change('historyOfferingFilter', 'offered');
  assert.equal(el('historyCount').textContent, '1 records', 'Offered before: only the subject with an offered term');
  assert.match(el('historyGroups').innerHTML, /data-row="0"/);
  await change('historyOfferingFilter', 'never');
  assert.equal(el('historyCount').textContent, '60 records', 'Never offered: every other subject');
  await change('historyOfferingFilter', '');
  assert.equal(el('historyCount').textContent, '61 records'); assert.equal(el('historyNoMatch').hidden, true);
  assert.ok(static_.js.includes("narrowed ? 'No subjects match these filters.' : 'No subjects in this version'"), 'empty result text');
  const ids = ['historySearch', 'historyYearFilter', 'historySemesterFilter', 'historyTypeFilter', 'historyOfferingFilter'];
  assert.ok(ids.every((id, i) => static_.page.includes('id="' + id + '"') && (i === 0 || static_.page.indexOf('id="' + ids[i - 1] + '"') < static_.page.indexOf('id="' + id + '"'))) && ids.slice(1).every(id => static_.page.includes('<select class="csms-select" id="' + id + '"')), 'search, Year, Semester, Type, Offering (shared csms-select)');
  assert.ok(static_.page.includes('<option value="">All types</option><option value="1">Required</option><option value="0">Optional</option>') && static_.page.includes('<option value="">All offerings</option><option value="offered">Offered before</option><option value="never">Never offered</option>'));
  assert.ok(!static_.page.includes('lastOfferedTip'), 'the (i) left the toolbar');
  // Tables: the Prerequisite Rules table approach (shared .csms-ctable--plan, compact code column), Title takes the rest; Type and Last offered centred.
  const sharedCss = fs.readFileSync('css/csms-components.css', 'utf8');
  assert.ok(html.includes('<table class="csms-ctable csms-ctable--plan history-group-table"><colgroup><col class="csms-col-code"><col><col class="history-col-units"><col class="history-col-type"><col class="history-col-last"></colgroup>'), 'shared plan table, title column unsized');
  assert.ok(['.csms-ctable--plan { table-layout: fixed; width: 100%; }', '.csms-ctable--plan td { overflow-wrap: anywhere; vertical-align: middle; }', '.csms-ctable--plan .csms-col-code { width: 9rem; }', '.builder-year__pair .csms-ctable--plan .csms-col-code { width: 7.5rem; }', '.csms-ctable .csms-ctable__center { text-align: center; }', '.csms-ctable--plan .csms-ctable__num { padding-right: 16px; }'].every(t => sharedCss.includes(t)), 'same widths as .pr-table; centred cells; gap after Units');
  assert.ok(/\.pr-col-code \{ width:9rem; \}/.test(fs.readFileSync('modules/curriculum/assets/prerequisite-configuration.css', 'utf8')), 'Prerequisite code width unchanged (the shared value matches it)');
  assert.ok(!/history-group-table\{table-layout|history-col-code/.test(static_.css + static_.js), 'no page copy of the table layout');
  assert.ok(html.includes('<td class="csms-ctable__center"><span class="csms-chip csms-chip--type">Required</span></td>'), 'Type chip centred');
  assert.ok(static_.js.includes(`'<td class="csms-ctable__code csms-code-cell">' + ui.codeHtml(row.subject_code || '—')`), 'long codes may break after "/" (shared codeHtml)');
  assert.ok(static_.css.includes('#historyDetailsModal .csms-info__tip,.history-groups .csms-info__tip{position:fixed}'), 'hidden tips never add a scrollbar track to the dialog body');
  assert.ok(static_.js.includes("const lastOffered = rows => (rows || []).filter(r => r.status === 'offered').sort(newestFirst)[0] || null;"));
  // Search: one request per page again, with the text; the count follows.
  el('historySearch').value = 'S00'; subjects = subjects.slice(0, 10); el('historySearch').handlers.input(); await wait(50);
  assert.equal(calls.filter(c => c.action === 'version_subjects').pop().search, 'S00'); assert.equal(el('historyCount').textContent, '10 records');
  el('historySearch').value = '';

  const trs = id => el(id).innerHTML.split('</tr>').filter(x => x.includes('<tr'));
  const mainRows = () => trs('historyTimelineRows').filter(x => x.includes('class="history-row"'));
  async function openWith(tl, rep) {
    timeline = tl; reported = rep; cascadeConfig.onChange(); await wait(400);
    const before = opened;
    el('historyGroups').handlers.click({ target: { closest: () => ({ dataset: { row: '0' } }) } }); await wait(50);
    assert.equal(opened, before + 1, 'dialog opened');
  }
  // ---- 4 versions: code as title, chips on the heading line, current version pinned first with "Current", the rest newest first.
  await openWith(timeline, reported);
  assert.equal(el('historyDetailsCode').textContent, 'S000'); assert.equal(el('historyDetailsTitle').textContent, 'Subject 0');
  assert.equal(el('historyChips').innerHTML, '<span>3 Units</span><span class="csms-chip csms-chip--type">Required</span>');
  let rows = mainRows();
  assert.deepEqual(rows.map(r => (r.match(/<strong[^>]*>([^<]*)</) || [])[1]), ['BSIT-2026 · V1', 'BSIT-2026 · V3', 'BSIT-2026 · V2', 'BSIT-2026 · CHED sample'], 'current pinned, then newest first');
  assert.match(rows[0], /aria-current="true"/); assert.match(rows[0], /history-current">Current</); assert.equal(rows.filter(r => r.includes('>Current<')).length, 1);
  assert.match(rows[0], /csms-chip--approved">Approved</, 'approved on Dec 3 reads Approved, not Draft');
  assert.match(rows[1], />Archived</); assert.match(rows[2], />In review</); assert.match(rows[3], /csms-chip--reference">Reference - CHED sample</);
  // Dates sit in a collapsed detail row behind the chevron; a version with no dates has no chevron.
  assert.match(rows[0], /<button type="button" class="history-toggle" data-toggle="Appears-0" aria-expanded="false" aria-controls="history-detail-Appears-0" aria-label="Dates for BSIT-2026 · V1">/);
  assert.doesNotMatch(rows[0], /<small>/);
  const detail = trs('historyTimelineRows').find(x => x.includes('id="history-detail-Appears-0"'));
  assert.match(detail, /hidden><td role="cell" colspan="4" data-label="Dates"><div><small>Recorded Dec 3, 2026<\/small><small>Submitted for review Dec 3, 2026<\/small><small>Approved Dec 3, 2026 · Acad Office<\/small>/);
  assert.match(rows[3], /history-toggle-space/); assert.doesNotMatch(rows[3], /history-toggle"/);
  // Toggle: aria-expanded and the detail row follow; a second press closes it.
  const attrs = { 'aria-expanded': 'false', 'aria-controls': 'history-detail-Appears-0' };
  const button = { dataset: { toggle: 'Appears-0' }, getAttribute: k => attrs[k], setAttribute: (k, val) => { attrs[k] = val; } };
  el('history-detail-Appears-0').hidden = true;
  el('historyTimelineRows').handlers.click({ target: { closest: () => button } });
  assert.equal(attrs['aria-expanded'], 'true'); assert.equal(el('history-detail-Appears-0').hidden, false);
  el('historyTimelineRows').handlers.click({ target: { closest: () => button } });
  assert.equal(attrs['aria-expanded'], 'false'); assert.equal(el('history-detail-Appears-0').hidden, true);
  assert.equal(el('historyAppearsMore').hidden, true, '4 versions: no Show all');
  // Offerings: newest first, compact.
  const offerings = trs('historyOfferingsRows').map(x => (x.match(/data-label="School year"><div>([^<]*)<\/div><\/td><td role="cell" data-label="Term"><div>([^<]*)</) || []).slice(1).join(' '));
  assert.deepEqual(offerings, ['SY 2025–2026 2nd Semester', 'SY 2025–2026 1st Semester', 'SY 2024–2025 Summer'], 'newest first');
  assert.equal(el('historyOfferingsCount').textContent, '3'); assert.equal(el('historyOfferingsEmpty').hidden, true); assert.equal(el('historyOfferingsMore').hidden, true);
  assert.equal(el('historySubjectLink').hidden, false); assert.equal(el('historySubjectLink').href, 'subjects.php?subject_id=9');

  // ---- 1 version, no offerings: one row (Current), empty state, no Show all.
  await openWith([v({ version_id: 42, version_label: 'Only', version_created_at: '2026-01-01' })], { total: 0, rows: [] });
  assert.equal(mainRows().length, 1); assert.match(mainRows()[0], />Current</); assert.equal(el('historyAppearsCount').textContent, '1');
  assert.equal(el('historyAppearsMore').hidden, true); assert.equal(el('historyOfferingsEmpty').hidden, false); assert.equal(el('historyOfferingsCount').textContent, '0');

  // ---- 3 versions: all shown, no Show all.
  await openWith([1, 2, 3].map(n => v({ version_id: n, version_label: 'V' + n, version_created_at: '2026-0' + n + '-01' })), { total: 0, rows: [] });
  assert.equal(mainRows().length, 3); assert.equal(el('historyAppearsMore').hidden, true);
  assert.deepEqual(mainRows().map(r => (r.match(/· (V\d+)</) || [])[1]), ['V3', 'V2', 'V1'], 'no current version here: newest first');

  // ---- 12 versions and 12 offerings: 5 of each and "Show all 12"; Show all reveals every row in place; search box above 8.
  const twelve = Array.from({ length: 12 }, (_, i) => v({ version_id: i === 7 ? 42 : 100 + i, version_label: 'V' + (i + 1), version_created_at: '2025-' + String(i + 1).padStart(2, '0') + '-01' }));
  const terms = ['1st Semester', '2nd Semester', 'Summer'];
  const offers = Array.from({ length: 12 }, (_, i) => ({ academic_year: (2020 + Math.floor(i / 3)) + '-' + (2021 + Math.floor(i / 3)), term: terms[i % 3], status: 'offered', section_count: i + 1, enrolled_count: 30 }));
  await openWith(twelve, { total: 12, rows: offers });
  assert.equal(mainRows().length, 5); assert.equal(el('historyAppearsMore').hidden, false); assert.equal(el('historyAppearsMore').textContent, 'Show all 12');
  assert.match(mainRows()[0], /· V8</); assert.match(mainRows()[0], />Current</);
  assert.deepEqual(mainRows().slice(1).map(r => (r.match(/· (V\d+)</) || [])[1]), ['V12', 'V11', 'V10', 'V9']);
  assert.equal(el('historyAppearsCount').textContent, '12'); assert.equal(el('historyAppearsSearch').hidden, false);
  assert.equal(trs('historyOfferingsRows').length, 5); assert.equal(el('historyOfferingsMore').textContent, 'Show all 12');
  assert.match(trs('historyOfferingsRows')[0], /SY 2023–2024<\/div><\/td><td role="cell" data-label="Term"><div>Summer</);
  el('historyAppearsMore').handlers.click(); el('historyOfferingsMore').handlers.click();
  assert.equal(mainRows().length, 12); assert.equal(el('historyAppearsMore').hidden, true);
  assert.equal(trs('historyOfferingsRows').length, 12); assert.equal(el('historyOfferingsMore').hidden, true);
  assert.match(trs('historyOfferingsRows')[11], /SY 2020–2021<\/div><\/td><td role="cell" data-label="Term"><div>1st Semester</);
  // Search covers every version, not only the five shown; "X of Y".
  el('historyAppearsSearch').handlers.input({ target: { value: 'v1' } });
  assert.deepEqual(mainRows().map(r => (r.match(/· (V\d+)</) || [])[1]), ['V12', 'V11', 'V10', 'V1']); assert.equal(el('historyAppearsCount').textContent, '4 of 12');
  el('historyAppearsSearch').handlers.input({ target: { value: 'zzz' } });
  assert.equal(el('historyAppearsNoMatch').hidden, false); assert.equal(el('historyAppearsWrap').hidden, true);

  // ---- Static: page, footer, sizes (the stubs above cover 1, 3, 12 versions and 12 offerings).
  const { page, css } = static_;
  const shared = fs.readFileSync('css/csms-components.css', 'utf8');
  assert.ok(page.includes('Where each subject appears across curriculum versions, and when it was actually offered.'), 'subtitle');
  assert.ok(!/historyPerPage|historyPagination|Reported offerings|history-summary-strip|historyDetailsBody|Program<\/dt>|historyCompare/.test(page + static_.js), 'no page size, paging, Reported, summary strip, Program line');
  // Record count in the shared context row, right of the bar; not in the toolbar.
  assert.ok(/<div class="history-context-row csms-ctx-row">\s*<section class="mapping-context-bar"[\s\S]*?<\/section>\s*<span class="csms-ctx-row__count" id="historyCount" role="status">0 records<\/span>\s*<\/div>/.test(page), 'count at the right end of the context row');
  assert.ok(!page.includes('csms-filter-row__summary'), 'count left the toolbar');
  assert.ok(shared.includes('body .main .csms-ctx-row > .csms-ctx-row__count { align-self: center; color: var(--csms-text-muted, #4b5563);') && shared.includes('body .main .csms-ctx-row + .csms-follows-ctx { margin-top: 16px; }'), 'muted, centred; panel keeps the bar gap');
  // Spacing: the Builder Plan tab's 16px toolbar gap (.builder-panel) and its year spacing (.csms-plan).
  assert.ok(page.includes('<div class="history-groups csms-plan" id="historyGroups"></div>') && shared.includes('.csms-follows-ctx .csms-filter-row ~ .csms-plan { margin-top: 16px; }') && shared.includes(':is(.csms-panel, .builder-panel) { display: flex; flex-direction: column; gap: 16px; }'), 'Builder spacing');
  // Dialog size: 960px, body scrolls, header and footer fixed, fits the viewport.
  assert.ok(css.includes('#historyDetailsModal .history-dialog{max-height:calc(100vh - 48px);max-height:calc(100dvh - 48px);max-width:960px;width:min(960px,92vw)}') && css.includes('#historyDetailsModal .history-details-body{flex:1 1 auto;min-height:0;overflow-y:auto;') && css.includes('#historyDetailsModal .usage-scroll{max-height:none;overflow:visible}'), 'size and one scrolling body');
  assert.ok(page.includes('<section class="modal-dialog modal-dialog-scroll history-dialog"'), 'flex column dialog (shared .modal-dialog-scroll)');
  // Footer: left Summarize; right Subject Master, Subject Mapping, Close; one line from 760px, two rows below.
  const footer = page.slice(page.indexOf('<div class="modal-footer mapping-details-footer history-footer">'), page.indexOf('</section>', page.indexOf('history-footer">')));
  assert.ok(/<div class="history-footer__start"><button type="button" class="secondary-action-button" id="historySummarizeButton"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"><\/i> Summarize with CIMF<\/button><\/div>/.test(footer), 'left group');
  const end = footer.slice(footer.indexOf('history-footer__end'));
  const order = ['id="historySubjectLink"', 'id="historyMappingLink"', 'data-modal-close>Close'].map(t => end.indexOf(t));
  assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), 'right group: Subject Master, Subject Mapping, Close');
  assert.ok(end.includes('aria-label="Open in Subject Master" hidden><i class="fa-solid fa-book" aria-hidden="true"></i> Subject Master</a>') && end.includes('aria-label="View in Subject Mapping"') && end.includes('<i class="fa-solid fa-diagram-project" aria-hidden="true"></i> Subject Mapping</a>'), 'short labels, full aria-labels, icons');
  assert.ok(css.includes('#historyDetailsModal .history-footer{flex-wrap:nowrap;') && /@media\(max-width:759\.98px\)\{\s*#historyDetailsModal \.history-footer\{align-items:stretch;flex-direction:column\}/.test(css) && css.includes('#historyDetailsModal .history-footer>*{flex:0 0 auto;min-width:0}'), 'one line from 760px; two group rows below, never one button per row');
  // Toggle and Show all are real buttons (keyboard); the chevron turns with aria-expanded.
  assert.ok(css.includes('.history-toggle[aria-expanded="true"] i{transform:rotate(90deg)}') && css.includes('.history-toggle:focus-visible{outline:3px solid') && page.includes('<button type="button" class="csms-link history-more" id="historyAppearsMore" hidden></button>'), 'accessible toggle and Show all');
  assert.ok(page.includes('../assets/placement-groups.js') && page.indexOf('placement-groups.js') < page.indexOf('offering-history.js?'), 'shared grouping helper loaded first');
  assert.ok(!/#historyDetailsModal \.usage-(section|section__head|search|empty)\{/.test(css) && !css.includes('.subject-history-table{min-width'), 'no page copy of the shared dialog rules; no horizontal-scroll table');
  console.log('PASS: offering history (Builder spacing, count in the context row, 960px dialog with one scrolling body, pinned current version, collapsed dates, Show all at 5, two-group footer; 1 / 3 / 12 versions, 12 offerings).');
})().catch(e => { console.error(e); process.exitCode = 1; });
