'use strict';
// DB-free tests for the shared Program / Curriculum / Version picker (js/csms-context-bar.js), used by every page that has
// the context bar. Runs the real script in node:vm against a small fake DOM.
//  - The picker lists (Recent, programs, versions) and the field labels carry no version status text.
//  - ONE status chip appears right after "Change": the Subject Master precedence (archived > approved > in review > returned >
//    active > draft), with "Reference - CHED sample" for the CHED sample and "Reference" for a team reference; from data only.
//  - A page can report a version's live status and the chip follows.
//  - A very long name gets no horizontal-scroll style: the panel CSS wraps and hides horizontal overflow, and the panel is
//    slid back inside the window instead of overflowing it.
//  - CTX_READ_SCOPE=restricted node tests/context-bar-picker.cjs: the bar as Acad Faculty sees it; archived versions are listed
//    after the current ones with the grey Archived chip (the only status shown in a Faculty list).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// ---- fake DOM ----------------------------------------------------------------------------------------------------
const byId = new Map();
class El {
    constructor(tag) {
        this.tagName = String(tag || 'div').toUpperCase();
        this.children = []; this.handlers = {}; this.attributes = {}; this.dataset = {}; this.style = {};
        this.hidden = false; this.disabled = false; this.textContent = ''; this.title = ''; this.value = '';
        this.classes = new Set(); this.memo = new Map(); this.html = ''; this.rect = { left: 0, right: 300 };
        const self = this;
        this.classList = {
            add: n => self.classes.add(n), remove: n => self.classes.delete(n), contains: n => self.classes.has(n),
            toggle: (n, force) => { const on = force === undefined ? !self.classes.has(n) : Boolean(force); on ? self.classes.add(n) : self.classes.delete(n); return on; }
        };
    }
    set id(v) { this._id = v; byId.set(v, this); }
    get id() { return this._id || ''; }
    set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classes].join(' '); }
    set innerHTML(v) { this.html = String(v); this.memo.clear(); this.children = []; }
    get innerHTML() { return this.html; }
    querySelector(sel) { if (!this.memo.has(sel)) this.memo.set(sel, new El('div')); return this.memo.get(sel); }
    querySelectorAll() { return []; }
    addEventListener(name, fn) { (this.handlers[name] = this.handlers[name] || []).push(fn); }
    fire(name, event) { (this.handlers[name] || []).forEach(fn => fn(Object.assign({ preventDefault() {}, stopPropagation() {}, target: { closest: () => null } }, event))); }
    setAttribute(n, v) { this.attributes[n] = String(v); }
    getAttribute(n) { return this.attributes[n]; }
    removeAttribute(n) { delete this.attributes[n]; }
    appendChild(c) { this.children.push(c); return c; }
    append(...c) { this.children.push(...c); }
    insertAdjacentHTML() {}
    insertBefore(c) { this.children.unshift(c); return c; }
    replaceChildren(...c) { this.children = c; }
    contains() { return false; }
    closest() { return null; }
    focus() {} scrollIntoView() {}
    getBoundingClientRect() { return this.rect; }
}
const text = el => typeof el === 'string' ? el : [el.textContent || ''].concat((el.children || []).map(text)).join(' ');

const RESTRICTED_RUN = process.env.CTX_READ_SCOPE === 'restricted';
const docHandlers = {};
const document = {
    readyState: 'complete',
    documentElement: { clientWidth: 1024 },
    addEventListener: (name, fn) => { (docHandlers[name] = docHandlers[name] || []).push(fn); },
    dispatchEvent: event => { (docHandlers[event.type] || []).forEach(fn => fn(event)); return true; },
    createElement: tag => new El(tag),
    getElementById: id => byId.get(id) || null,
    // CTX_READ_SCOPE=restricted runs the bar as Acad Faculty sees it (shared/topbar.php: data-read-scope="restricted").
    currentScript: RESTRICTED_RUN ? { dataset: { readScope: 'restricted' } } : null
};
class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }

// The real record reader from js/curriculum-context.js (status 'reference' comes from record_source there).
const controller = fs.readFileSync('js/curriculum-context.js', 'utf8');
const partsSource = controller.slice(controller.indexOf('function parts(index, item) {'), controller.indexOf('// What is kept about each level'));
assert.ok(partsSource.length > 100, 'parts() found in js/curriculum-context.js');

const STATUS_WORDS = /\b(Draft|Active|Archived|Reference|Not started|In review|Under review|Returned|Approved)\b/;
const recent = [{ program: { id: '1', code: 'BSIT' }, curriculum: { id: '10', code: 'BSIT-2024' }, version: { id: '100', code: 'v1', status: 'draft' } },
    { program: { id: '2', code: 'BSCS' }, curriculum: { id: '20', code: 'CMO25' }, version: { id: '200', code: 'CHED CMO 25 s.2015 Sample (Reference)', status: 'reference' } }];
const LONG = 'A version label that is far longer than any field width ' + 'x'.repeat(180);
const versions = [
    { id: 100, version_label: 'v1', status: 'draft', review_status: 'not_started', effective_academic_year: '2024-2025' },
    { id: 101, version_label: 'v2', status: 'active', review_status: 'approved' },
    { id: 102, version_label: 'v3', status: 'archived', review_status: 'returned' },
    { id: 103, version_label: 'v4', status: 'draft', review_status: 'under_review' },
    { id: 200, version_label: 'CHED CMO 25 s.2015 Sample (Reference)', status: 'active', review_status: 'not_started', record_source: 'cmo25_import' },
    { id: 300, version_label: LONG, status: 'draft', review_status: 'draft' },
    { id: 104, version_label: 'v5', status: 'active', review_status: 'not_started', version_role: 'unclassified' },
    { id: 105, version_label: 'v6', status: 'draft', review_status: 'returned', version_role: 'proposed' },
    { id: 106, version_label: 'v7', status: 'draft', review_status: 'approved', version_role: 'proposed' },
    { id: 107, version_label: 'v8', status: 'archived', review_status: 'approved', version_role: 'proposed' },
    { id: 108, version_label: 'v9', status: 'active', review_status: 'not_started', version_role: 'reference' },
    { id: 201, version_label: 'CHED sample copy', status: 'archived', review_status: 'approved', version_role: 'reference', record_source: 'cmo25_import' },
    // Direct approval: a BCP version is reviewed and approved without being classified (version_role stays 'unclassified').
    { id: 109, version_label: 'BSIT 2026 approved', status: 'draft', review_status: 'approved', version_role: 'unclassified' },
    { id: 110, version_label: 'BSIT 2026 in review', status: 'draft', review_status: 'under_review', version_role: 'unclassified' },
    { id: 111, version_label: 'BSIT 2026 returned', status: 'draft', review_status: 'returned', version_role: 'unclassified' }
];
const programs = [{ id: 1, program_code: 'BSIT', program_name: 'Bachelor of Science in Information Technology', program_type: 'college' },
    { id: 3, program_code: 'STEM', program_name: 'Science, Technology, Engineering and Mathematics ' + 'y'.repeat(120), program_type: 'senior_high' }];

const context = {
    document, CustomEvent, console, setTimeout, clearTimeout, Promise,
    addEventListener: () => {}, innerWidth: 1024
};
context.window = context;
vm.createContext(context);
vm.runInContext('window.CSMSWorkingContext = { parts: (function () { ' + partsSource + ' return parts; }()), current: () => ({ program: null, curriculum: null, version: null }), recent: () => JSON.parse(' + JSON.stringify(JSON.stringify(recent)) + ') };', context);
vm.runInContext(fs.readFileSync('js/csms-context-bar.js', 'utf8'), context);

// ---- a page's cascade --------------------------------------------------------------------------------------------
const root = new El('section');
const chosen = [null, null, null];
const lists = [programs, [{ id: 10, curriculum_code: 'BSIT-2024', curriculum_name: 'BSIT curriculum' }], versions];
const levels = lists.map(list => ({ input: { disabled: false, closest: () => root }, search: async () => list, format: () => ({ label: '' }) }));
const selectors = [0, 1, 2].map(i => ({ hasSelection: () => Boolean(chosen[i]), setSelected: item => { chosen[i] = item; }, getSelectedLabel: () => '', clear: () => { chosen[i] = null; } }));
document.dispatchEvent(new CustomEvent('csms:curriculum-context-cascade-ready', { detail: { levels, selectors } }));
const ui = root.children[0];
assert.ok(ui && ui.classes.has('csms-ctx'), 'the picker is built inside the context bar');
const fields = ui.children.filter(c => c.classes.has('csms-ctx-field'));
const summary = ui.children.find(c => c.classes.has('csms-ctx-summary'));
assert.equal(fields.length, 3);
const part = (field, sel) => field.querySelector(sel);
fields.forEach(field => { part(field, '.csms-ctx-panel').hidden = true; part(field, '.csms-ctx-footer').hidden = true; });   // as in the markup
const tick = () => new Promise(done => setTimeout(done, 0));
const select = (index, item) => { chosen[index] = item; document.dispatchEvent(new CustomEvent('csms:curriculum-context-selection', { detail: { index, item, action: 'select' } })); };

(async () => {
    // 1. Program list: Recent group and program rows carry no status text; headings and count stay.
    {
        part(fields[0], '.csms-ctx-trigger').fire('click');
        await tick(); await tick();
        const list = part(fields[0], '.csms-ctx-options');
        const headings = list.children.filter(c => c.classes.has('csms-ctx-group')).map(c => c.textContent);
        assert.deepEqual(headings, ['Recent', 'College programs', 'Senior High School strands'], 'grouping headings are kept');
        const options = list.children.filter(c => c.attributes.role === 'option');
        assert.equal(options.length, 4, '2 recent + 2 programs');
        const recentRows = options.filter(c => c.classes.has('is-recent'));
        assert.equal(recentRows.length, 2);
        assert.deepEqual(recentRows.map(r => r.children.length), [1, 1], 'a Recent row is the code path only: no status element');
        assert.equal(text(recentRows[1]).trim(), 'BSCS / CMO25 / CHED CMO 25 s.2015 Sample (Reference)', 'the stored name is shown as it is');
        options.filter(c => !c.classes.has('is-recent')).forEach(o => assert.ok(!STATUS_WORDS.test(text(o)), 'program row has no status: ' + text(o)));
        assert.equal(part(fields[0], '.csms-ctx-count').textContent, '2 results', 'the result count is kept');
        options.forEach(o => assert.deepEqual(o.style, {}, 'no inline style on a row'));
        assert.ok(recentRows.every(r => !/Draft|Reference - CHED/.test(text(r).replace('(Reference)', ''))), 'no status label in Recent');
    }
    // 2. Version list: code (and year) only, for every status; the very long label is a plain row.
    {
        select(0, programs[0]); select(1, lists[1][0]);
        part(fields[2], '.csms-ctx-trigger').fire('click');
        await tick(); await tick();
        const options = part(fields[2], '.csms-ctx-options').children.filter(c => c.attributes.role === 'option');
        assert.equal(options.length, versions.length);
        // Acad Faculty only: archived versions (still readable) come after every current one and carry the grey Archived chip.
        const archivedIds = versions.filter(v => vm.runInContext('window.CSMSWorkingContext.parts', context)(2, v).status === 'archived').map(v => v.version_label);
        if (RESTRICTED_RUN) {
            const isArchived = o => archivedIds.some(label => text(o).includes(label + ' ') || text(o).trim().startsWith(label));
            const flags = options.map(o => o.children.some(c => c.classes && c.classes.has('csms-chip--archived')));
            assert.ok(archivedIds.length > 0 && flags.filter(Boolean).length === archivedIds.length, 'every archived version carries the Archived chip');
            assert.ok(flags.indexOf(true) > flags.lastIndexOf(false), 'archived versions are listed after the current ones');
            options.forEach((o, i) => assert.equal(flags[i], isArchived(o), 'chip only on archived rows: ' + text(o).slice(0, 40)));
        }
        options.forEach(o => {
            const shown = text(o).replace('(Reference)', '');
            if (RESTRICTED_RUN && o.children.some(c => c.classes && c.classes.has('csms-chip--archived'))) return;
            assert.ok(!STATUS_WORDS.test(shown) && !shown.includes(' · '), 'version row has no status: ' + text(o).slice(0, 60));
            assert.deepEqual(o.style, {}, 'no inline style on a version row');
        });
        assert.ok(options.some(o => text(o).includes(LONG)), 'the long label is shown whole (it wraps; it is not cut)');
        assert.ok(options.some(o => text(o).includes('2024-2025')), 'the year is still shown');
    }
    // 3. The panel is kept inside the window: a panel that would pass the right edge is slid left.
    {
        const panel = part(fields[2], '.csms-ctx-panel');
        panel.rect = { left: 700, right: 1250 };
        part(fields[2], '.csms-ctx-trigger').fire('click');   // close
        part(fields[2], '.csms-ctx-trigger').fire('click');   // open again
        await tick(); await tick();
        assert.equal(panel.style.left, (1024 - 12 - 1250) + 'px', 'slid left so its right edge stays 12px inside the window');
        panel.rect = { left: 20, right: 400 };
        part(fields[2], '.csms-ctx-trigger').fire('click'); part(fields[2], '.csms-ctx-trigger').fire('click');
        await tick(); await tick();
        assert.equal(panel.style.left, '', 'a panel that fits is not moved');
    }
    // 4. Summary: exactly ONE status chip right after "Change"; never in the Version field label.
    const chipsOf = html => [...html.matchAll(/<span class="csms-chip csms-chip--([a-z_]+)">([^<]*)<\/span>/g)].map(m => m[1] + ':' + m[2]);
    const versionById = id => versions.find(v => v.id === id);
    const cases = [
        // the six statuses
        [versionById(100), 'draft:Draft', 'Draft (draft, review not started)'],
        [versionById(104), 'active:Active', 'Active (active, review not started; unclassified shows its derived status)'],
        [versionById(101), 'approved:Approved', 'Approved (active + approved review)'],
        [versionById(103), 'under_review:In review', 'In review (draft + under review)'],
        [versionById(105), 'returned:Returned', 'Returned (draft + returned)'],
        [versionById(102), 'archived:Archived', 'Archived (archived + returned)'],
        // precedence conflicts
        [versionById(106), 'approved:Approved', 'Draft + Approved shows only Approved'],
        [versionById(107), 'archived:Archived', 'Approved + Archived shows only Archived'],
        [versionById(300), 'draft:Draft', 'review_status "draft" is not a review: Draft'],
        // references
        [versionById(200), 'reference:Reference - CHED sample', 'the CHED sample'],
        [versionById(201), 'reference:Reference - CHED sample', 'the CHED sample keeps its label whatever its status fields say'],
        [versionById(108), 'reference:Reference', 'a team version classified as reference'],
        // direct approval: an unclassified version shows its review state like any other (green Approved)
        [versionById(109), 'approved:Approved', 'a directly approved (unclassified) version is Approved'],
        [versionById(110), 'under_review:In review', 'a directly submitted (unclassified) version is In review'],
        [versionById(111), 'returned:Returned', 'a directly returned (unclassified) version is Returned']
    ];
    for (const [version, expected, why] of cases) {
        select(2, version);
        const html = summary.innerHTML;
        assert.deepEqual(chipsOf(html), [expected], why);
        assert.equal((html.match(/class="csms-chip /g) || []).length, 1, 'one status only: ' + why);
        assert.ok(html.indexOf('csms-ctx-change') < html.indexOf('csms-ctx-status'), 'the chip comes after Change');
        assert.match(html, /<span class="csms-ctx-sum-end"><button type="button" class="csms-ctx-link csms-ctx-change">Change<\/button><span class="csms-ctx-status" role="group" aria-label="Version status">/, 'Change and the chip share one group');
        assert.ok(!STATUS_WORDS.test(part(fields[2], '.csms-ctx-value').textContent.replace('(Reference)', '')), 'the Version field shows the label only');
        assert.equal(summary.hidden, false);
    }
    // 4b. The precedence is the Subject Master's, not a second one: same order as SubjectRepository::bucketSql() and
    //     DashboardShaper::pipelineBucket(); the status reads only the record (no role, permission, page or id special case).
    {
        const bar = fs.readFileSync('js/csms-context-bar.js', 'utf8');
        const fn = bar.slice(bar.indexOf('function versionStatus(record) {'), bar.indexOf('// The status chip for one version'));
        assert.ok(fn.length > 100, 'versionStatus() found');
        assert.deepEqual([...fn.matchAll(/return '([a-z_]+)'/g)].map(m => m[1]), ['ched_reference', 'reference', 'archived', 'approved', 'in_review', 'returned', 'active', 'draft']);
        const repo = fs.readFileSync('modules/curriculum/repositories/SubjectRepository.php', 'utf8');
        const sql = repo.slice(repo.indexOf('private static function bucketSql()'));
        assert.deepEqual([...sql.slice(0, sql.indexOf('END')).matchAll(/(?:THEN|ELSE) '([a-z_]+)'/g)].map(m => m[1]), ['archived', 'approved', 'in_review', 'returned', 'active', 'draft'], 'SubjectRepository precedence unchanged');
        assert.ok(!/dataset|permission|\bcan\b|user|role\b(?!')/i.test(fn.replace(/version_role/g, '')), 'the status does not read the viewer');
        // every page's version lookup carries the fields the status is derived from
        const shared = fs.readFileSync('modules/curriculum/repositories/ElectivesWorkspaceRepository.php', 'utf8');
        assert.match(shared, /\$extra = ', v\.status AS status, v\.review_status AS review_status, v\.version_role AS version_role, v\.record_source AS record_source';/, 'the shared context_options lookup returns status, review_status, version_role and record_source');
        const list = fs.readFileSync('modules/curriculum/repositories/CurriculumVersionRepository.php', 'utf8');
        assert.match(list, /status, version_role, record_source, review_status/, 'version_actions list / export version_options return the same fields');
        // the chip styles: Approved = success green; Active is different; each status has its own class
        const css = fs.readFileSync('css/csms-components.css', 'utf8');
        const chipRule = cls => { const m = css.match(new RegExp('(^|\\n)([^\\n{]*\\.csms-chip--' + cls + '\\b[^\\n{]*)\\{([^}]*)\\}')); assert.ok(m, cls + ' chip rule'); return m; };
        assert.match(chipRule('approved')[3], /background: #d9f2e6; color: #14532d;/, 'Approved is the success green');
        assert.ok(!/csms-chip--approved/.test(chipRule('active')[2]), 'Active has its own rule, not Approved\'s');
        assert.notEqual(chipRule('active')[3].trim(), chipRule('approved')[3].trim(), 'Active does not look like Approved');
        const looks = ['draft', 'active', 'approved', 'under_review', 'returned', 'archived', 'reference'].map(c => chipRule(c)[3].trim());
        assert.equal(new Set(looks).size, looks.length, 'every status chip looks different');
    }
    // 5. Live status from the page (e.g. after Submit for review / Approve / Archive) replaces the chip without reselecting.
    {
        select(2, versions[0]);
        const live = (detail, expected) => {
            document.dispatchEvent(new CustomEvent('csms:context-version-status', { detail: Object.assign({ id: '100' }, detail) }));
            assert.deepEqual(chipsOf(summary.innerHTML), [expected], JSON.stringify(detail));
        };
        live({ status: 'draft', review_status: 'under_review' }, 'under_review:In review');
        live({ status: 'draft', review_status: 'approved' }, 'approved:Approved');
        live({ status: 'archived', review_status: 'approved' }, 'archived:Archived');
        live({ status: 'active', review_status: 'not_started', version_role: 'reference' }, 'reference:Reference');
    }
    // 5a. A version selected silently (no record fields) takes the saved working context; that keeps the review state too,
    //     so a directly approved version reads Approved there as well (WorkingContextService 'review', curriculum-context.js).
    {
        const saved = review => { vm.runInContext('window.CSMSWorkingContext.current = () => ({ program: null, curriculum: null, version: { id: "400", status: "draft", review: ' + JSON.stringify(review) + ' } });', context); select(2, { id: 400 }); return chipsOf(summary.innerHTML); };
        assert.deepEqual(saved('approved'), ['approved:Approved'], 'saved context: approved');
        assert.deepEqual(saved('under_review'), ['under_review:In review'], 'saved context: in review');
        assert.deepEqual(saved(''), ['draft:Draft'], 'saved context without a review state (older saved data): the technical status');
        vm.runInContext('window.CSMSWorkingContext.current = () => ({ program: null, curriculum: null, version: null });', context);
        const parts = vm.runInContext('window.CSMSWorkingContext.parts', context);
        assert.equal(parts(2, { version_label: 'v', status: 'draft', review_status: 'approved' }).review, 'approved', 'parts() keeps the review state');
        const wc = fs.readFileSync('modules/curriculum/services/WorkingContextService.php', 'utf8');
        assert.ok(wc.includes("'review' => (string)($row['review_status'] ?? '')"), 'the server context carries the review state');
    }
    // 5b. The workspace shows no second status: the Builder's Details tab lists role and review as plain text, not pills.
    {
        const bw = fs.readFileSync('modules/curriculum/assets/builder-workspace.js', 'utf8');
        const details = bw.slice(bw.indexOf('function details()'), bw.indexOf('function history()'));
        assert.ok(!/statusBadge/.test(details), 'no status pill in the Details tab');
        assert.match(bw, /version_role: ws\.version_role/, 'the Builder reports the version role with the live status');
    }
    // 6. Styles: no horizontal scrollbar can appear, long text wraps, flex children can shrink.
    {
        const css = fs.readFileSync('css/csms-components.css', 'utf8');
        const rule = sel => { const m = css.match(new RegExp('body \\.main ' + sel.replace(/[.]/g, '\\.') + ' \\{([^}]*)\\}')); assert.ok(m, sel + ' rule'); return m[1]; };
        const panel = rule('.csms-ctx-panel');
        assert.match(panel, /overflow-x: hidden;/);
        assert.match(panel, /width: max-content;/);
        assert.match(panel, /max-width: min\(34rem, calc\(100vw - 24px\)\);/);
        assert.match(panel, /min-width: min\(max\(100%, 280px\), calc\(100vw - 24px\)\);/);
        assert.match(rule('.csms-ctx-options'), /overflow-x: hidden;/);
        assert.match(rule('.csms-ctx-option'), /flex-wrap: wrap;/);
        assert.match(rule('.csms-ctx-option'), /min-width: 0;/);
        for (const child of ['.csms-ctx-option strong', '.csms-ctx-option span']) {
            assert.match(rule(child), /min-width: 0;/, child + ' can shrink');
            assert.match(rule(child), /overflow-wrap: anywhere;/, child + ' wraps');
        }
        const pickerRules = css.match(/body \.main \.csms-ctx-(panel|options|option|group|search|count)[^{]*\{[^}]*\}/g).join('\n');
        assert.ok(!/overflow(-x)?: (auto|scroll)/.test(pickerRules) && !/white-space: nowrap/.test(pickerRules), 'no horizontal scroll or no-wrap in the picker panel');
    }
    // 7. One code path: no page filters the chips, the Builder card has no status pill of its own.
    {
        const pages = fs.readdirSync('modules/curriculum/pages').filter(f => f.endsWith('.php')).map(f => fs.readFileSync('modules/curriculum/pages/' + f, 'utf8')).join('\n');
        assert.ok(!/data-ctx-chip/.test(pages) && !/ctxChip/.test(fs.readFileSync('js/csms-context-bar.js', 'utf8')), 'no per-page chip switch');
        const bp = fs.readFileSync('modules/curriculum/pages/builder_workspace.php', 'utf8');
        const bw = fs.readFileSync('modules/curriculum/assets/builder-workspace.js', 'utf8');
        assert.ok(!/builderVersionBadges|builder-chips/.test(bp + bw + fs.readFileSync('modules/curriculum/assets/builder-workspace.css', 'utf8')), 'no status pill in the Version workspace card');
        assert.match(bp, /<p class="builder-head__sub" id="builderVersionSub"><\/p>\s*<p class="builder-head__edit" id="builderLastEdit"><\/p>/, 'program line, then the metadata line');
        assert.ok(!/CHED CMO 25 s\.2015 sample - not BCP data/.test(bw.slice(bw.indexOf('function render()'))), 'the metadata line has no per-version text');
        assert.match(bw, /csms:context-version-status/, 'the Builder reports the live status to the bar');
    }
    // 8. "Change" moves nothing: view and edit mode share one footprint (same height, one row above 600px, same stacking below),
    //    and the bar beside a page's buttons takes the rest of a shared row. Static checks; tools/uitest/context-bar-toggle.cjs
    //    measures the boxes in a real browser.
    {
        const css = fs.readFileSync('css/csms-components.css', 'utf8');
        const tokens = fs.readFileSync('css/csms-tokens.css', 'utf8');
        const rule = sel => { const m = css.match(new RegExp('body \\.main ' + sel.replace(/[.()]/g, '\\$&') + ' \\{([^}]*)\\}')); assert.ok(m, sel + ' rule'); return m[1]; };
        assert.match(tokens, /--csms-ctx-label-line: 16px;/);
        assert.match(tokens, /--csms-ctx-control-height: 40px;/);
        assert.match(tokens, /--csms-ctx-field-gap: 4px;/);
        assert.match(tokens, /--csms-ctx-bar-height: 60px;/, '60 = 16 label line + 4 gap + 40 row');
        const bar = rule('.csms-ctx');
        assert.match(bar, /flex-wrap: nowrap;/); assert.match(bar, /min-height: var\(--csms-ctx-bar-height, 60px\);/); assert.match(bar, /min-width: 0;/);
        const field = rule('.csms-ctx-field');
        assert.match(field, /flex: 1 1 0;/); assert.match(field, /min-width: 0;/); assert.match(field, /max-width: var\(--csms-ctx-field-width, 240px\);/);
        assert.ok(!/(^|[\s;])width:/.test(field), 'no fixed field width: the fields shrink');
        assert.match(rule('.csms-ctx-label'), /line-height: var\(--csms-ctx-label-line, 16px\);/);
        assert.match(rule('.csms-ctx-trigger'), /height: var\(--csms-ctx-control-height, 40px\);/);
        assert.match(rule('.csms-ctx-value'), /text-overflow: ellipsis;/, 'a value that does not fit is cut inside the field');
        assert.match(rule('.csms-ctx-panel'), /position: absolute;/, 'the open list is an overlay');
        // the summary has the field geometry
        const sumRule = rule('.csms-ctx-summary');
        assert.match(sumRule, /min-height: var\(--csms-ctx-bar-height, 60px\);/); assert.match(sumRule, /flex-wrap: nowrap;/); assert.match(sumRule, /padding: 0;/);
        assert.match(rule('.csms-ctx-sum-item'), /gap: var\(--csms-ctx-field-gap, 4px\);/);
        assert.match(rule('.csms-ctx-sum-item'), /min-width: min-content;/, 'an item never shrinks below its label');
        assert.match(rule('.csms-ctx-sum-label'), /line-height: var\(--csms-ctx-label-line, 16px\);/);
        assert.ok(!/text-overflow/.test(rule('.csms-ctx-sum-label')), 'labels are never cut');
        assert.match(rule('.csms-ctx-sum-value'), /line-height: var\(--csms-ctx-control-height, 40px\);/);
        assert.match(rule('.csms-ctx-sum-value'), /grid-template-columns: minmax\(0, max-content\);/);
        assert.match(rule('.csms-ctx-sum-value > span'), /text-overflow: ellipsis;/);
        for (const sel of ['.csms-ctx-sum-end', '.csms-ctx-reset', '.csms-ctx-done']) assert.match(rule(sel), /height: var\(--csms-ctx-control-height, 40px\);/, sel + ' is the 40px row');
        assert.match(rule('.csms-ctx-sum-end'), /flex: none;/, 'Change and the chips are never squeezed');
        assert.ok(!/text-overflow|overflow: hidden/.test(rule('.csms-ctx-status')), 'a status chip is never cut');
        // phones: one stacking for both modes, after the rules it overrides
        const phone = css.replace(/\r\n/g, '\n').indexOf('@media (max-width: 600px) {\n  body .main :is(.csms-ctx, .csms-ctx-summary) { flex-wrap: wrap; }');
        assert.ok(phone > 0, 'the phone block is there');
        const lf = css.replace(/\r\n/g, '\n');
        assert.ok(phone > lf.indexOf('body .main .csms-ctx-done {'), 'the phone block comes after the summary rules');
        assert.ok(lf.slice(phone, phone + 400).includes('body .main :is(.csms-ctx-field, .csms-ctx-sum-item) { flex: 1 1 100%; max-width: 100%; }'));
        assert.ok(!/@media \(max-width: 900px\) \{\s*body \.main \.csms-ctx-field/.test(css), 'no tablet rule that stacks only the fields');
        // the shared row
        assert.match(rule('.csms-ctx-row'), /display: flex;/); assert.match(rule('.csms-ctx-row'), /flex-wrap: wrap;/); assert.match(rule('.csms-ctx-row'), /align-items: flex-end;/);
        assert.match(css, /body \.main \.csms-ctx-row > :is\(\.mapping-context-bar, \.csms-ctx-root\) \{ flex: 1 1 var\(--csms-ctx-row-bar-basis, 36rem\); margin: 0; min-width: 0; \}/, 'the bar takes the rest of the row; its basis is fixed, not its content');
        assert.match(css, /body \.main \.csms-ctx-row > :where\(:not\(\.mapping-context-bar, \.csms-ctx-root\)\) \{ flex: 0 0 auto; margin-left: auto; max-width: 100%; \}/, 'the buttons keep their natural size at the right');
        // markup: the pages with buttons beside the bar use the shared row, and none sets its own row layout
        for (const [page, wrapper, cssFile] of [['builder_workspace', 'builder-context-row', 'builder-workspace.css'], ['curriculum_export', 'export-top', 'curriculum-export.css']]) {
            const source = fs.readFileSync('modules/curriculum/pages/' + page + '.php', 'utf8');
            assert.match(source, new RegExp('<div class="' + wrapper + ' csms-ctx-row">\\s*<section class="mapping-context-bar'), page + ': the bar is the first child of the shared row');
            const own = fs.readFileSync('modules/curriculum/assets/' + cssFile, 'utf8');
            assert.ok(!new RegExp('\\.' + wrapper + '\\s*\\{[^}]*display:\\s*flex').test(own), cssFile + ' does not lay out the row itself');
        }
        assert.ok(!/is-summary\)\s*\{\s*width/.test(fs.readFileSync('modules/curriculum/assets/subject-master.css', 'utf8')), 'Subjects: no bar width that depends on the mode');
        // the summary value keeps its full text in the tooltip and is wrapped for the ellipsis
        select(2, versions[5]);
        assert.ok(summary.innerHTML.includes('<strong class="csms-ctx-sum-value" title="' + LONG + '"><span>' + LONG + '</span></strong>'), 'the value sits in a span (cut with an ellipsis), the full text is the tooltip');
    }
    // N. Opening a list starts on the CURRENT selection, at every level: the highlight (aria-activedescendant), aria-selected="true"
    //    and a check icon are on the selected row only, and it is scrolled into view. Escape closes and keeps the selection.
    {
        const openOn = async (index) => {
            const field = fields[index];
            if (!part(field, '.csms-ctx-panel').hidden) part(field, '.csms-ctx-trigger').fire('click');   // close first
            part(field, '.csms-ctx-trigger').fire('click');
            await tick(); await tick();
            const options = part(field, '.csms-ctx-options').children.filter(c => c.attributes.role === 'option');
            return { field, options, active: byId.get(part(field, '.csms-ctx-search').attributes['aria-activedescendant']) };
        };
        const scrolled = [];
        El.prototype.scrollIntoView = function () { scrolled.push(this); };
        const cases = [[0, programs[1], 'STEM'], [1, lists[1][0], 'BSIT-2024'], [2, versions.find(v => v.id === 103), 'v4']];
        for (const [index, item, code] of cases) {
            if (index === 0) { select(0, item); } else if (index === 1) { select(0, programs[0]); select(1, item); } else { select(0, programs[0]); select(1, lists[1][0]); select(2, item); }
            scrolled.length = 0;
            const { field, options, active } = await openOn(index);
            const selectedRows = options.filter(o => o.attributes['aria-selected'] === 'true');
            assert.equal(selectedRows.length, 1, 'level ' + index + ': exactly one row is aria-selected');
            assert.equal(selectedRows[0].children[0].textContent, code, 'level ' + index + ': the selected row is the current selection');
            assert.equal(active, selectedRows[0], 'level ' + index + ': the keyboard highlight starts on the selected row, not the first');
            assert.ok(active.classes.has('active') && active.classes.has('is-selected'), 'level ' + index + ': highlighted and marked');
            assert.ok(selectedRows[0].children.some(c => c.tagName === 'I' && c.classes.has('fa-check')), 'level ' + index + ': the selected row shows a check icon');
            assert.ok(options.filter(o => o !== selectedRows[0]).every(o => !o.children.some(c => c.tagName === 'I')), 'level ' + index + ': no check on other rows');
            assert.ok(scrolled.includes(selectedRows[0]), 'level ' + index + ': the selected row is scrolled into view');
            // ArrowDown moves the highlight on without changing the selection (aria-selected stays on the selected row).
            part(field, '.csms-ctx-search').fire('keydown', { key: 'ArrowDown' });
            if (options.length > 1) assert.notEqual(byId.get(part(field, '.csms-ctx-search').attributes['aria-activedescendant']), selectedRows[0], 'level ' + index + ': ArrowDown moves the highlight');
            assert.equal(selectedRows[0].attributes['aria-selected'], 'true', 'level ' + index + ': moving the highlight keeps aria-selected on the selection');
            // Hover moves the highlight too.
            const hovered = options[options.length - 1];
            part(field, '.csms-ctx-options').fire('mouseover', { target: { closest: () => hovered } });
            assert.equal(byId.get(part(field, '.csms-ctx-search').attributes['aria-activedescendant']), hovered, 'level ' + index + ': hover moves the highlight');
            part(field, '.csms-ctx-search').fire('keydown', { key: 'Escape' });
            assert.equal(part(field, '.csms-ctx-panel').hidden, true, 'level ' + index + ': Escape closes the list');
            assert.equal(chosen[index], item, 'level ' + index + ': Escape keeps the current selection');
        }
        // With nothing selected the highlight starts on the first row and no row is aria-selected.
        chosen[0] = null; chosen[1] = null; chosen[2] = null;
        document.dispatchEvent(new CustomEvent('csms:curriculum-context-selection', { detail: { index: 0, item: null, action: 'clear' } }));
        const { options, active } = await openOn(0);
        assert.equal(active, options[0], 'no selection: the highlight starts on the first row');
        assert.ok(options.every(o => o.attributes['aria-selected'] === 'false'), 'no selection: no row is aria-selected');
    }
    // Foot action (levels[i].footer), e.g. the Builder's "+ New curriculum": only on a level that has one, kept when a search finds
    // nothing, reached with the arrow keys; never a button in the summary line.
    {
        const field = fields[1], footer = part(field, '.csms-ctx-footer'), button = part(field, '.csms-ctx-footer-btn'), search = part(field, '.csms-ctx-search');
        const openField = async () => { select(0, programs[0]); part(field, '.csms-ctx-panel').hidden = true; part(field, '.csms-ctx-trigger').fire('click'); await tick(); await tick(); };
        await openField();
        assert.equal(footer.hidden, true, 'no footer on a page that sets none');
        let ran = 0, focused = null;
        El.prototype.focus = function () { focused = this; };
        levels[1].footer = { label: '+ New curriculum', onClick: () => { ran += 1; } };
        await openField();
        assert.equal(footer.hidden, false); assert.equal(button.textContent, '+ New curriculum');
        search.fire('keydown', { key: 'ArrowDown' });
        assert.equal(focused, button, 'ArrowDown after the last option reaches the foot action');
        assert.equal(search.attributes['aria-activedescendant'], undefined, 'no option stays highlighted');
        button.fire('keydown', { key: 'ArrowUp' });
        assert.equal(focused, search, 'ArrowUp goes back to the list');
        assert.equal(byId.get(search.attributes['aria-activedescendant']).children[0].textContent, 'BSIT-2024', 'on the last option');
        search.fire('keydown', { key: 'ArrowUp' });
        assert.equal(focused, button, 'ArrowUp before the first option wraps to the foot action');
        button.fire('click');
        assert.equal(ran, 1); assert.equal(part(field, '.csms-ctx-panel').hidden, true, 'the list closes');
        assert.equal(focused, part(field, '.csms-ctx-trigger'), 'the field has the focus, so a dialog returns it there');
        const all = levels[1].search;
        levels[1].search = async () => [];
        await openField();
        assert.equal(footer.hidden, false, 'still there when nothing matches');
        focused = null; search.fire('keydown', { key: 'ArrowDown' });
        assert.equal(focused, button, 'and reachable');
        levels[1].search = () => new Promise(() => {});
        await openField();
        focused = null; search.fire('keydown', { key: 'ArrowDown' });
        assert.notEqual(focused, button, 'not while the list is loading');
        levels[1].search = all; delete levels[1].footer;
        const bar = fs.readFileSync('js/csms-context-bar.js', 'utf8'), bw = fs.readFileSync('modules/curriculum/assets/builder-workspace.js', 'utf8');
        assert.ok(!/ctx-action/.test(bar + fs.readFileSync('css/csms-components.css', 'utf8')), 'no page button in the context line');
        assert.match(bw, /footer: can\.createCurriculum \? \{ label: '\+ New curriculum', onClick: \(\) => openCurriculumForm\('create'\) \} : null/, 'Builder: only with curriculum.create');
        const others = fs.readdirSync('modules/curriculum/assets').filter(f => f.endsWith('.js') && f !== 'builder-workspace.js').map(f => fs.readFileSync('modules/curriculum/assets/' + f, 'utf8')).join('\n');
        assert.ok(!others.includes('+ New curriculum'), 'no other page adds it to its picker');
        const links = bw.slice(bw.indexOf('function links()'), bw.indexOf('function plan()')), more = bw.slice(bw.indexOf('function moreItems()'), bw.indexOf('let moreCurrent'));
        assert.ok(!/Graduate outcomes/.test(links) && /label: 'Graduate outcomes', href: 'subject_mapping\.php\?'/.test(more), 'Graduate outcomes is in the version menu, not in the header');
    }
    console.log('PASS: context bar picker (no status in the lists, one derived status beside Change, no horizontal scroll, Change moves nothing, opens on the current selection)');
})().catch(error => { console.error(error); process.exit(1); });
