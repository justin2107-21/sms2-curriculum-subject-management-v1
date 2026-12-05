'use strict';
// Compliance Validator page script in a small fake DOM: Check now (disabled with a spinner while it runs, no double submit,
// then the latest check is read back and shown with one toast of the counts; a failure shows the server message), the
// compact Check version list (sorted Not met, Cannot determine, Met; a row opens the rule check), and Past checks
// (consecutive identical checks within 5 minutes become one row with ×N).
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
class Element {
    constructor(id) { Object.assign(this, { id, value: '', hidden: false, disabled: false, checked: false, innerHTML: '', textContent: '', handlers: {}, dataset: {}, attributes: {}, style: {}, placeholder: '' }); }
    addEventListener(kind, fn) { (this.handlers[kind] ??= []).push(fn); }
    fire(kind, event) { (this.handlers[kind] || []).forEach(fn => fn(event || {})); }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    getAttribute(key) { return this.attributes[key]; }
    removeAttribute(key) { delete this.attributes[key]; }
    querySelector() { return { classList: { toggle() {} }, focus() {} }; }
    querySelectorAll() { return []; }
    appendChild() {}
    focus() {}
}
const elements = new Map(), el = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
const root = el('complianceWorkspace');
root.dataset = { complianceApi: '/compliance', view: 'results', canRun: '1', canManage: '1', canVerify: '0' };
el('historyOnlyVersion').checked = true;
const toasts = [], posts = [], gets = [], modals = {};
let cascade, version = '7', runs = {}, history = [], post = null;
const esc = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const ui = {
    escapeHtml: esc, formatUnits: v => String(v), debounce: fn => fn, setCount: (node, n) => { node.textContent = n + ' records'; },
    showToast: (message, type) => toasts.push([message, type]), showFormError() {}, clearFormError() {},
    sources: { KIND_LABELS: {}, KIND_GROUPS: [], KIND_HELP: '', EVIDENCE_SUBJECTS: [] },
    createModal: node => (modals[node.id] = { open() { node.hidden = false; }, close() { node.hidden = true; } }),
    createAutocomplete: () => ({ setSelected() {} }),
    createCascadingAutocomplete: config => { cascade = config; return { get: i => ({ getSelectedId: () => (i === 2 ? version : i === 0 ? '1' : '2') }) }; },
    fetchJson: async (api, args) => {
        gets.push(args);
        if (args.action === 'context_options') return { options: [{ id: 1 }] };
        if (args.action === 'history_list') return { runs: args.curriculum_version_id ? history.filter(r => String(r.curriculum_version_id) === String(args.curriculum_version_id)) : history, pagination: { total_records: history.length, page: 1 } };
        if (args.action === 'run_get') return { run: runs[args.id] };
        return { rules: [], references: [], pagination: { total_records: 0, page: 1 } };
    },
    postForm: async (api, data) => { posts.push(data.values); return post(); }
};
class FormData { constructor() { this.values = {}; } set(k, v) { this.values[k] = v; } }
const win = { CurriculumUI: ui, location: { search: '?view=results', pathname: '/cv' }, history: { replaceState() {}, pushState() {} }, listeners: {}, addEventListener(k, fn) { this.listeners[k] = fn; } };
const timers = [];
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/compliance-validator.js', 'utf8'), {
    window: win, document: { getElementById: el, querySelectorAll: () => [], addEventListener() {} }, FormData, URLSearchParams, Intl, Date, Number, console,
    setTimeout: (fn, ms) => { if (ms < 1000) timers.push(fn); return 0; }, clearTimeout() {}
});
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { while (timers.length) timers.shift()(); for (let i = 0; i < 6; i++) await tick(); };
const result = (id, status, name) => ({ id, rule_name_snapshot: name, result_status: status, reference_code: 'CMO 25 s.2015', section_label: 'Art. V Sec. 8.1 table (BSIT components)', compliance_reference_id: 4, source_page: '10',
    requirement_snapshot: 'At least 146 units', actual_value_snapshot: '120 units', explanation: 'Stored units are below. More detail follows.', missing_data_text: status === 'NOT_EVALUATED' ? 'No subject category stored.' : null });
const run = (id, at, counts) => ({ id, curriculum_version_id: 7, created_at: at, run_by: 3, run_by_first_name: 'Ana', run_by_last_name: 'Cruz', program_code: 'BSIT', curriculum_code: 'C1', version_label: 'v1',
    rules_evaluated: 3, passed_count: counts[0], failed_count: counts[1], not_evaluated_count: counts[2], met_count: counts[0], not_met_count: counts[1], cannot_determine_count: counts[2],
    results: [result('a', 'PASS', 'Met rule'), result('b', 'NOT_EVALUATED', 'Unknown rule'), result('c', 'FAIL', 'Failing rule'), { ...result('d', 'PASS', 'BSIT minimum total units (CMO 25 s.2015 Art. V Sec. 8.1)'), actual_value_snapshot: '' }] });

(async () => {
    // A version with a stored check: compact list, sorted, and "Last checked … by …".
    runs[1] = run(1, '2026-12-04 23:43:00', [1, 1, 1]);
    history = [runs[1]];
    cascade.onChange(2, { id: 7 }, '7', 'select');
    await flush();
    assert.equal(el('resultsBody').hidden, false);
    assert.match(el('resultsCaption').textContent, /^Last checked .+ by Ana Cruz$/);
    assert.doesNotMatch(el('resultsCaption').textContent, /Stored run/);
    const list = el('resultsList').innerHTML;
    assert.ok(list.indexOf('Failing rule') < list.indexOf('Unknown rule') && list.indexOf('Unknown rule') < list.indexOf('Met rule'), 'sorted: Not met, Cannot determine, Met');
    assert.match(list, /<th scope="col">Rule<\/th><th scope="col">Source<\/th><th scope="col">Result<\/th><\/tr>/, 'three compact columns only');
    assert.match(list, /data-source-id="4"[^>]*>CMO 25 s\.2015 · Sec\. 8\.1</, 'short source code link');
    assert.match(el('resultsCounts').innerHTML, />Met 1<.*>Not met 1<.*>Cannot determine 1</);
    const button = el('runValidation');
    assert.equal(button.disabled, false);
    assert.match(button.innerHTML, /Check now/);

    // Check now: disabled with a spinner while running; a second click does not post again.
    let release;
    post = () => new Promise(resolve => { release = resolve; });
    button.fire('click');
    await tick();
    assert.equal(button.disabled, true);
    assert.match(button.innerHTML, /fa-spinner fa-spin.*Checking…/);
    assert.equal(button.getAttribute('aria-busy'), 'true');
    button.fire('click');
    await tick();
    assert.equal(posts.length, 1, 'no double submit');
    assert.equal(posts[0].action, 'validation_run');
    assert.equal(posts[0].curriculum_version_id, '7');
    // The server stores the new check; the page reads the latest back and shows it.
    runs[2] = run(2, '2026-12-04 23:50:00', [2, 0, 1]);
    history = [runs[2], runs[1]];
    release({ success: true, run: { id: 2 }, summary: { rules_evaluated: 3, passed: 2, failed: 0, not_evaluated: 1 }, message: 'Checked 3 rules from confirmed sources.' });
    await flush();
    assert.ok(gets.some(g => g.action === 'run_get' && g.id === 2), 'the latest check is reloaded');
    assert.match(el('resultsCounts').innerHTML, />Met 2<.*>Not met 0</);
    assert.match(el('resultsCaption').textContent, /11:50|23:50/);
    assert.deepEqual(toasts.at(-1), ['Checked 3 rules · 2 met · 0 not met · 1 cannot determine', 'success']);
    assert.equal(button.disabled, false);
    assert.match(button.innerHTML, /Check now/);
    assert.equal(button.getAttribute('aria-busy'), 'false');

    // A failure shows the server message and gives the button back.
    post = async () => { throw new Error('This version is locked.'); };
    button.fire('click');
    await flush();
    assert.deepEqual(toasts.at(-1), ['This version is locked.', 'error']);
    assert.equal(button.disabled, false);

    // A row opens the rule check modal: short title (citation stripped), "code · section · p. page", result chip on the title line,
    // Requirement, Found (only with a value), Why (only Not met / Cannot determine: one sentence from the missing-data text).
    const open = id => el('resultsList').fire('click', { target: { closest: sel => (sel === '[data-result]' ? { dataset: { result: id } } : null) } });
    open('b');
    assert.equal(el('ruleCheckDialog').hidden, false);
    assert.equal(el('ruleCheckTitle').textContent, 'Unknown rule');
    assert.equal(el('ruleCheckSource').textContent, 'CMO 25 s.2015 · Art. V Sec. 8.1 table (BSIT components) · p. 10');
    assert.match(el('ruleCheckBadge').innerHTML, /Cannot determine/);
    const body = el('ruleCheckBody').innerHTML;
    assert.match(body, /Requirement.*Found.*120 units.*Why.*<p>No subject category stored\.<\/p>/);
    assert.doesNotMatch(body, /Explanation|Missing data|Stored units are below|Cannot determine/);
    open('a');
    assert.equal(el('ruleCheckTitle').textContent, 'Met rule');
    assert.doesNotMatch(el('ruleCheckBody').innerHTML, /Why/);
    open('c');
    assert.match(el('ruleCheckBody').innerHTML, /Why.*<p>Stored units are below\.<\/p>/);
    open('d');
    assert.equal(el('ruleCheckTitle').textContent, 'BSIT minimum total units');
    assert.doesNotMatch(el('ruleCheckBody').innerHTML, /Found/);

    // Past checks: three identical checks within 5 minutes collapse to one row ×3; a different one stays apart.
    const same = (id, at) => ({ ...run(id, at, [1, 1, 1]), results: undefined });
    history = [same(13, '2026-12-04 23:44:30'), same(12, '2026-12-04 23:43:40'), same(11, '2026-12-04 23:43:00'), { ...same(10, '2026-12-04 22:00:00'), passed_count: 3, met_count: 3 }];
    win.location.search = '?view=history';
    win.listeners.popstate();
    await flush();
    const rows = el('historyRows').innerHTML;
    assert.equal((rows.match(/<tr /g) || []).length, 2);
    assert.match(rows, /×3<\/span>/);
    assert.match(rows, /<td class="compliance-oneline" title="C1 · v1">C1 · v1<\/td>/, 'version column without the program while the filter is on');
    assert.ok(gets.at(-1).curriculum_version_id === '7' && gets.at(-1).per_page === 100, 'only the selected version, everything on one page');

    // Source modal evidence: the seeded note reads in plain words; the fingerprint is labelled "File fingerprint (SHA-256)", shortened, with a copy button.
    const sha = 'a'.repeat(12) + 'b'.repeat(44) + 'c'.repeat(8);
    const fetchBefore = ui.fetchJson;
    ui.fetchJson = async (api, args) => args.action === 'reference_get' ? { reference: { id: 4, reference_code: 'CMO 25 s.2015', title: 'T', verification_status: 'verified', rule_count: 2,
        evidence_events: [{ created_at: '2026-12-01 10:00:00', verification_subject: 'document_identity', result: 'confirmed', evidence_locator: 'File cmo25.pdf', evidence_sha256: sha, rationale: 'Fingerprint of the local copy reported by the user; pointer only, not a stored document; institutional adoption not assessed' }] } } : fetchBefore(api, args);
    el('complianceDialogBody').fire('click', { target: { closest: sel => (sel === '[data-source-id]' ? { dataset: { sourceId: '4' } } : null) } });
    await flush();
    const sourceBody = el('complianceDialogBody').innerHTML;
    assert.match(sourceBody, /<p class="compliance-evidence-card__why">Unique code of the exact file reviewed\. The file itself is not stored here\.<\/p>/);
    assert.doesNotMatch(sourceBody, /Fingerprint of the local copy/);
    assert.match(sourceBody, /File fingerprint \(SHA-256\)<\/span><code title="a{12}b{44}c{8}">a{12}…c{8}<\/code><button type="button" class="compliance-copy" data-copy="a{12}b{44}c{8}"/);
    assert.match(sourceBody, /Rules using it<\/dt><dd>2<\/dd>/);
    ui.fetchJson = fetchBefore;
    console.log('compliance-validator-ui: all checks passed');
})().catch(error => { console.error(error); process.exit(1); });
