'use strict';
// The legacy filename is retained; it tests the global CIMF chat panel (js/cimf-panel.js) in a small DOM stub: open/close and focus,
// the welcome actions, user and CIMF messages, the rule-based card (severity, source, Open links, tiles, Copy, Regenerate, caption,
// Rule-based only notice, Show details), AI answer cards (streamed, Stop, safe markdown, Based on, feedback), "Pick a curriculum version first.",
// the context divider, New chat, the tab thread and Expand.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const elements = new Map();
class Element {
  constructor(id) { this.id = id || ''; this.hidden = false; this.disabled = false; this.dataset = {}; this.style = {}; this.value = ''; this.innerHTML = ''; this.textContent = ''; this.title = ''; this.className = '';
    this.listeners = {}; this.attributes = {}; this.children = []; this.parent = null; this.scrollTop = 0; this.scrollHeight = 100; this.clientHeight = 500; this.offsetHeight = 50; this.offsetTop = 0;
    const classes = this.classes = new Set(); this.classList = {toggle: (n, on) => { if (on === undefined ? !classes.has(n) : on) classes.add(n); else classes.delete(n); }, add: n => classes.add(n), remove: n => classes.delete(n), contains: n => classes.has(n)}; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  focus() { focused = this; }
  contains(target) { return Boolean(target?.id?.startsWith('csmsCimf')); }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
  replaceWith(node) { const list = this.parent.children; node.parent = this.parent; list[list.indexOf(this)] = node; this.parent = null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  querySelector(selector) { const m = /^\[data-index="(\d+)"\]$/.exec(selector); return m ? this.children.find(c => c.dataset.index === m[1]) || null : null; }
  querySelectorAll() { return []; }
  requestSubmit() { this.listeners.submit({preventDefault() {}}); }
}
let focused = null;
function get(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); }
const messages = get('csmsCimfMessages');
Object.defineProperty(messages, 'innerHTML', {get: () => '', set: () => { messages.children = []; }});
const documentListeners = {};
const document = {getElementById: get, createElement: () => new Element(), addEventListener(type, fn) { documentListeners[type] = fn; }, documentElement: new Element('html')};
const panel = get('csmsCimfPanel');
panel.hidden = true;
panel.dataset = {profile: 'curriculum_builder', fields: JSON.stringify(['academic_program_id', 'curriculum_id', 'curriculum_version_id', 'version_a_id']), api: '/mock-cimf', route: 'modules/curriculum/pages/curriculum_builder.php',
  pageToken: 'synthetic-token', csrf: 'synthetic-csrf', root: '../../../', icon: 'icon.png', thread: 'abc'};

let version = '9', chips = null, requests = [], failWith = null, copied = '';
const PANEL = () => ({chips: chips || [{label: 'BSIT', kind: 'type'}, {label: 'BSIT-2024', kind: 'type'}, {label: 'V' + version, kind: 'type'}, {label: 'Draft', kind: 'draft'}, {label: 'Staff', kind: 'reference'}],
  actions: [{key: 'readiness', label: 'Check readiness', description: 'Submit blockers and checks.'}, {key: 'term_load', label: 'Summarize term load', description: 'Units per term.'}],
  suggestions: ['Is this version ready to submit?', 'Who approves a curriculum?', 'What is a term load?', 'A fourth one']});
const CARD = {title: 'Check readiness', verdict: '2 items to fix', tone: 'bad', findings: [{severity: 'action', source: 'rule', text: 'Grade weighting complete for 0 of 3 <script>', href: 'modules/curriculum/pages/grade_weighting_setup.php?version_id=9'},
  {severity: 'review', source: 'ai', text: 'Look at weighting first.', href: 'modules/curriculum/pages/curriculum_builder.php'}], tiles: [{label: 'Placements', value: '3'}], rule_only: true, notice: 'Rule-based only: AI advice is not available right now.',
  choose: {field: 'version_a_id', label: 'Compare with', value: 4, options: [{id: 4, label: 'V1'}, {id: 5, label: 'V2'}]}};
const chat = (kind, answer, based = [], links = [], more = {}) => ({type: 'chat', kind, answer, based_on: based, links, title: '', verdict: '', findings: [], tiles: [], rule_only: false, notice: '', ...more});
const GUIDE = chat('answer', 'The **Acad - Office** approves.', [{type: 'guide', code: 'Curriculum Builder', label: 'System guide: Curriculum Builder', href: 'modules/curriculum/pages/curriculum_builder.php'}]);
const HOWTO = chat('how_to', 'I cannot change records. Steps:\n- Open **Subject Mapping**\n- Click the cell <img src=x onerror=alert(1)>',
  [{type: 'subject', code: 'CC101', label: 'CC101 Introduction to Computing', href: 'modules/curriculum/pages/academic_program_assignment.php?subject_id=5'}], [{label: 'Subject Mapping', href: 'modules/curriculum/pages/subject_mapping.php?version_id=9'}]);
const LONG = {title: 'Summarize term load', verdict: 'Terms carry 6 to 21 units', tone: 'warn', tiles: [], rule_only: false, notice: '',
  findings: ['IT05 has no subject', 'IT06 has no subject', 'IT07 has no subject', 'IT08 has no subject', 'Year 1, 1st Semester: 6 subjects'].map((text, i) => ({severity: i < 4 ? 'action' : 'ok', source: 'rule', text, href: 'x.php'}))};
function answer(op, body) {
  if (op === 'panel') return {panel: PANEL()};
  if (op === 'feedback') return {message: 'Thanks for the feedback.'};
  if (op === 'typed') return {card: /approve this/.test(body.get('question')) ? HOWTO : GUIDE};
  return {card: chips ? {state: 'empty', title: 'Check readiness', verdict: 'Pick a version to analyse.', findings: [], tiles: []} : body.get('action') === 'term_load' ? LONG : CARD};
}
// A streamed answer: server-sent events in pieces; "stop me" waits after its first piece until the request is aborted.
function sse(question, signal) {
  const delta = text => 'data: ' + JSON.stringify({type: 'delta', text}) + '\n\n';
  if (question === 'json me') return stream([delta('Hel'), delta('lo\n```json\n{"ki'), delta('nd":"answer","based_on":[{"ty')], 3, signal);
  if (question === 'leak me') return stream([delta('Hello'), delta(' {"kind":"answer"'), 'data: ' + JSON.stringify({type: 'final', card: chat('answer', 'Hello {"kind":"answer","based_on":[],"open_links":[]}', [], [], {})}) + '\n\n'], -1, signal);
  const events = question === 'meta me' ? ['data: {"type":"delta","text":"Hel"}\n\n', 'data: {"type":"delta","text":"lo\\n<<<MET"}\n\n'] : ['data: {"type":"delta","text":"Hel"}\n\n', 'data: {"type":"delta","text":"lo **wor"}\n\ndata: {"type":"delta",', '"text":"ld**"}\n\n',
    'data: ' + JSON.stringify({type: 'final', card: chat('explanation', 'Hello **world**', [], [], {})}) + '\n\n'];
  let i = 0;
  const read = () => {
    if ((question === 'stop me' && i === 1) || (question === 'meta me' && i === 2)) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'}))));
    return Promise.resolve(i < events.length ? {done: false, value: new TextEncoder().encode(events[i++])} : {done: true});
  };
  return {ok: true, status: 200, headers: {get: () => 'text/event-stream; charset=utf-8'}, body: {getReader: () => ({read})}};
}
// Events in order; with holdAt >= 0 the stream then waits until it is aborted (Stop).
function stream(events, holdAt, signal) {
  let i = 0;
  const read = () => {
    if (i === holdAt) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'}))));
    return Promise.resolve(i < events.length ? {done: false, value: new TextEncoder().encode(events[i++])} : {done: true});
  };
  return {ok: true, status: 200, headers: {get: () => 'text/event-stream; charset=utf-8'}, body: {getReader: () => ({read})}};
}
const store = new Map([['csms_cimf_thread:old', '{"messages":[]}']]);
const sessionStorage = {get length() { return store.size; }, key: i => [...store.keys()][i] ?? null, getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)};
const localData = {};
const window = {addEventListener() {}, sessionStorage, innerWidth: 1440, matchMedia: () => ({matches: true}), CSMSPageCIMFContext: () => ({academic_program_id: '1', curriculum_id: '2', curriculum_version_id: version})};
const sandbox = {window, document, TextDecoder, localStorage: {getItem: k => localData[k] ?? null, setItem: (k, v) => { localData[k] = v; }}, AbortController, FormData, setTimeout: fn => { fn(); return 1; }, clearTimeout() {},
  navigator: {clipboard: {writeText: async text => { copied = text; }}}, location: {replace() { throw Error('Unexpected redirect'); }},
  fetch: async (url, options) => { requests.push({url, options}); const json = {get: () => 'application/json'};
    if (failWith) return {ok: false, status: 503, headers: json, json: async () => ({success: false, message: failWith})};
    if (/^(stream|stop|meta|json|leak) me$/.test(options.body.get('question') || '')) return sse(options.body.get('question'), options.signal);
    return {ok: true, status: 200, headers: json, json: async () => ({success: true, ...answer(options.body.get('operation'), options.body)})}; }};
const source = fs.readFileSync(path.join(__dirname, '../js/cimf-panel.js'), 'utf8');
vm.runInNewContext(source, sandbox);

const tick = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
const click = id => get(id).listeners.click({target: get(id)});
const delegate = (id, selector, dataset) => get(id).listeners.click({target: {closest: s => s === selector ? {dataset, disabled: false} : null}});
const last = () => requests[requests.length - 1].options.body;
const nodes = () => messages.children;
const html = () => nodes().map(n => n.className + '|' + n.innerHTML).join('\n');
const onMessage = (index, selector, dataset = {}) => messages.listeners.click({target: {closest: s => s === '[data-index]' ? {dataset: {index: String(index)}} : s === selector ? {innerHTML: '', dataset} : null}});
const lastNode = () => nodes()[nodes().length - 1];
const saved = () => JSON.parse(store.get('csms_cimf_thread:abc') || '{"messages":[]}');

(async () => {
  assert.equal(store.has('csms_cimf_thread:old'), false, 'a thread from another sign-in is dropped');
  // Open: the launcher toggles a non-modal panel; focus goes to the question box; actions and 3 suggestions come from the server.
  click('csmsCimfLauncher'); await tick();
  assert.equal(panel.hidden, false); assert.equal(get('csmsCimfLauncher').attributes['aria-expanded'], 'true'); assert.equal(focused, get('csmsCimfQuestion'));
  assert.equal(last().get('operation'), 'panel');
  for (const [key, value] of Object.entries({profile: 'curriculum_builder', route: 'modules/curriculum/pages/curriculum_builder.php', page_token: 'synthetic-token', _csrf_token: 'synthetic-csrf'})) assert.equal(last().get(key), value);
  assert.deepEqual(JSON.parse(last().get('context')), {academic_program_id: '1', curriculum_id: '2', curriculum_version_id: '9'});
  assert.match(get('csmsCimfActions').innerHTML, /data-cimf-action="readiness" title="Submit blockers and checks.">Check readiness<\/button>/);
  assert.equal((get('csmsCimfSuggestions').innerHTML.match(/data-cimf-question/g) || []).length, 3, 'three suggestions');
  assert.equal(nodes().length, 0, 'no divider for the first context');

  // An action: the user's bubble, then one CIMF answer card. Text is escaped; links get the app root.
  delegate('csmsCimfActions', '[data-cimf-action]', {cimfAction: 'readiness'}); await tick();
  assert.equal(last().get('operation'), 'card'); assert.equal(last().get('action'), 'readiness');
  assert.equal(nodes().length, 2); assert.match(nodes()[0].className, /cimf-msg--user/); assert.match(nodes()[0].innerHTML, /Check readiness/);
  const card = nodes()[1].innerHTML;
  assert.match(card, /cimf-verdict cimf-verdict--bad">2 items to fix/); assert.match(card, /cimf-sev--action"><span class="cimf-dot" aria-hidden="true"><\/span>Needs action/);
  assert.match(card, /csms-chip--type">Rule-based<\/span>/); assert.match(card, /csms-chip--reference">AI suggestion<\/span>/);
  assert.match(card, /href="\.\.\/\.\.\/\.\.\/modules\/curriculum\/pages\/grade_weighting_setup\.php\?version_id=9">Open/);
  assert.match(card, /&lt;script&gt;/); assert.doesNotMatch(card, /<script>/);
  assert.match(card, /cimf-notice cimf-notice--rule">Rule-based only/); assert.match(card, /cimf-tile"><strong>3<\/strong><span>Placements/);
  assert.match(card, /data-cimf-copy/); assert.match(card, /data-cimf-regenerate/);
  assert.match(card, /cimf-caption">Analysed: BSIT · BSIT-2024 · V9 \(Draft\)</); assert.doesNotMatch(card, /Staff/, 'no role chip');
  onMessage(1, '[data-cimf-copy]'); await tick();
  assert.match(copied, /2 items to fix/); assert.match(copied, /Analysed: BSIT/); assert.match(copied, /AI suggestions · A person decides · No records are changed/);
  // Regenerate replaces the card in place and skips the cache; Compare with re-runs it with the chosen version.
  onMessage(1, '[data-cimf-regenerate]'); await tick();
  assert.equal(last().get('regenerate'), '1'); assert.equal(last().get('action'), 'readiness'); assert.equal(nodes().length, 2);
  messages.listeners.change({target: {closest: s => s === '[data-cimf-choose]' ? {dataset: {cimfChoose: 'version_a_id'}, value: '5'} : s === '[data-index]' ? {dataset: {index: '1'}} : null}}); await tick();
  assert.equal(JSON.parse(last().get('context')).version_a_id, '5'); assert.equal(nodes().length, 2);

  // 👍/👎 on an action card: one feedback request with the action name; the buttons become a thank-you.
  onMessage(1, '[data-cimf-rate]', {cimfRate: 'up'}); await tick();
  assert.equal(last().get('operation'), 'feedback'); assert.equal(last().get('rating'), 'up'); assert.equal(last().get('subject_type'), 'action'); assert.equal(last().get('subject'), 'readiness'); assert.match(last().get('ref'), /^[a-z0-9]{8,40}$/);
  assert.match(nodes()[1].innerHTML, /Thanks for the feedback/); assert.doesNotMatch(nodes()[1].innerHTML, /data-cimf-rate/);

  // Ask box: Enter sends (with the last turns and stream=1), Shift+Enter does not. An AI answer card: kind chip, safe markdown,
  // "Based on" chips and Open links from the server, Copy and feedback.
  get('csmsCimfQuestion').value = 'approve this version';
  let prevented = false; get('csmsCimfQuestion').listeners.keydown({key: 'Enter', shiftKey: true, preventDefault() { prevented = true; }});
  assert.equal(prevented, false); assert.equal(last().get('question'), null);
  get('csmsCimfQuestion').listeners.keydown({key: 'Enter', shiftKey: false, preventDefault() {}}); await tick();
  assert.equal(last().get('operation'), 'typed'); assert.equal(last().get('question'), 'approve this version'); assert.equal(last().get('stream'), '1'); assert.equal(get('csmsCimfQuestion').value, '');
  const sent = JSON.parse(last().get('history'));
  assert.deepEqual(sent.map(t => t.role), ['user', 'assistant']); assert.equal(sent[0].text, 'Check readiness'); assert.match(sent[1].text, /^Check readiness\. 2 items to fix\. Grade weighting/);
  const howTo = lastNode().innerHTML;
  assert.match(howTo, /csms-chip--reference">How to<\/span>/); assert.match(howTo, /<ul><li>Open <strong>Subject Mapping<\/strong><\/li><li>Click the cell &lt;img src=x onerror=alert\(1\)&gt;<\/li><\/ul>/);
  assert.doesNotMatch(howTo, /<img src=x/); assert.match(howTo, /<div class="cimf-based"><span>Based on<\/span><a class="csms-chip csms-chip--type cimf-ref" href="\.\.\/\.\.\/\.\.\/modules\/curriculum\/pages\/academic_program_assignment\.php\?subject_id=5">CC101 Introduction to Computing<\/a>/);
  assert.match(howTo, /href="\.\.\/\.\.\/\.\.\/modules\/curriculum\/pages\/subject_mapping\.php\?version_id=9">Open Subject Mapping/); assert.match(howTo, /data-cimf-rate="up"/);
  assert.doesNotMatch(nodes()[1].innerHTML, /data-cimf-regenerate/, 'only the latest answer can be regenerated');
  onMessage(nodes().length - 1, '[data-cimf-rate]', {cimfRate: 'down'}); await tick();
  assert.equal(last().get('subject_type'), 'question'); assert.equal(last().get('subject'), 'approve this version'); assert.equal(last().get('rating'), 'down');
  delegate('csmsCimfSuggestions', '[data-cimf-question]', {cimfQuestion: 'Who approves a curriculum?'}); await tick();
  assert.match(lastNode().innerHTML, /System guide: Curriculum Builder/); assert.match(lastNode().innerHTML, /cimf-caption">From the system guide</);
  // Streamed: the answer grows in its own bubble, then the checked card replaces it.
  const before = nodes().length;
  get('csmsCimfQuestion').value = 'stream me'; get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.equal(nodes().length, before + 2); assert.match(lastNode().innerHTML, /AI explanation/); assert.match(lastNode().innerHTML, /<p>Hello <strong>world<\/strong><\/p>/); assert.doesNotMatch(lastNode().innerHTML, /cimf-caret/);
  assert.equal(get('csmsCimfSend').attributes['aria-label'], 'Send');
  // Stop while streaming keeps what arrived, marked "Stopped."; the button is a Stop button meanwhile.
  get('csmsCimfQuestion').value = 'stop me'; get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.equal(get('csmsCimfSend').attributes['aria-label'], 'Stop'); assert.match(lastNode().innerHTML, /cimf-caret/);
  get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.equal(get('csmsCimfSend').attributes['aria-label'], 'Send'); assert.match(lastNode().innerHTML, /<p>Hel<\/p>/); assert.match(lastNode().innerHTML, /cimf-notice">Stopped\.</);
  // A stream that sends part of the META line, then Stop: the marker never shows.
  get('csmsCimfQuestion').value = 'meta me'; get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.doesNotMatch(lastNode().innerHTML, /&lt;&lt;|<<<|MET/);
  get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.match(lastNode().innerHTML, /<p>Hello<\/p>/); assert.doesNotMatch(lastNode().innerHTML, /&lt;&lt;|<<<|MET/); assert.match(lastNode().innerHTML, /cimf-notice">Stopped\.</);
  // The model left the marker out: a fenced JSON object, cut off mid-stream, never shows, while streaming or after Stop.
  get('csmsCimfQuestion').value = 'json me'; get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.match(lastNode().innerHTML, /<p>Hello<\/p>/); assert.doesNotMatch(lastNode().innerHTML, /&quot;|based_on|```|\{/);
  get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.match(lastNode().innerHTML, /<p>Hello<\/p>/); assert.doesNotMatch(lastNode().innerHTML, /&quot;|based_on|```|\{/);
  // Even a final card that still carries the JSON (marker missing) shows only the answer.
  get('csmsCimfQuestion').value = 'leak me'; get('csmsCimfAsk').listeners.submit({preventDefault() {}}); await tick();
  assert.match(lastNode().innerHTML, /<p>Hello<\/p>/); assert.doesNotMatch(lastNode().innerHTML, /&quot;kind|based_on|open_links|\{/);
  // A long rule-based card: three findings in full, the rest as a compact list (codes) with "Show details".
  delegate('csmsCimfActions', '[data-cimf-action]', {cimfAction: 'term_load'}); await tick();
  const [head, tail] = lastNode().innerHTML.split('data-cimf-details');
  assert.equal((head.match(/class="cimf-finding"/g) || []).length, 3); assert.match(head, /2 more: 1 need action, 1 OK/); assert.match(head, /<ul class="cimf-compact"><li><span class="cimf-dot cimf-dot--action" aria-hidden="true"><\/span>IT08<\/li>/);
  assert.match(tail, /aria-expanded="false">Show details<\/button><ul class="cimf-findings" data-cimf-rest hidden>/);

  // The working version changes while the chat has history: a divider names the new context.
  version = '10'; documentListeners['csms:context-changed'](); await tick();
  assert.equal(last().get('operation'), 'panel'); assert.match(html(), /cimf-divider\|<span>Now analysing BSIT-2024 · V10<\/span>/);
  // Reset: no version, so an action that needs one answers inline.
  chips = [{label: 'BSIT', kind: 'type'}, {label: 'No version selected', kind: 'type-unset'}]; version = '';
  documentListeners['csms:context-changed'](); await tick();
  delegate('csmsCimfActions', '[data-cimf-action]', {cimfAction: 'readiness'}); await tick();
  assert.match(nodes()[nodes().length - 1].innerHTML, /<p>Pick a curriculum version first\.<\/p>/);

  // The thread is kept for this tab (errors are not); a failed request is one clear message.
  failWith = 'CIMF could not complete this request. Existing CSMS functions remain available.';
  delegate('csmsCimfActions', '[data-cimf-action]', {cimfAction: 'term_load'}); await tick();
  assert.match(nodes()[nodes().length - 1].className, /is-error/); assert.match(nodes()[nodes().length - 1].innerHTML, /Existing CSMS functions remain available/);
  failWith = null;
  assert.equal(saved().messages.some(m => m.error), false); assert.ok(saved().messages.length >= 8);

  // Expand toggles the wide mode and is remembered; Esc closes and returns focus to the launcher.
  click('csmsCimfExpand'); assert.equal(panel.classList.contains('is-wide'), true); assert.equal(get('csmsCimfExpand').attributes['aria-label'], 'Collapse'); assert.equal(localData.csms_cimf_size, 'wide');
  panel.listeners.keydown({key: 'Escape', stopPropagation() {}});
  assert.equal(panel.hidden, true); assert.equal(focused, get('csmsCimfLauncher')); assert.equal(get('csmsCimfLauncher').attributes['aria-expanded'], 'false');

  // Page shortcuts map to the card that answers them (Prerequisite "AI Review" opens the subject's chain).
  chips = null; version = '9';
  let closed = 0; get('detailsModal').querySelector = selector => selector === '.modal-header [data-modal-close]' ? {click() { closed++; }} : null;
  documentListeners.click({target: {closest: selector => selector === '[data-cimf-subject]' ? {dataset: {cimfSubject: '77'}} : null}}); await tick();
  assert.equal(closed, 1); assert.equal(panel.hidden, false); assert.equal(last().get('action'), 'chain');

  // New chat clears the thread; signing out removes it.
  click('csmsCimfNew'); assert.equal(nodes().length, 0); assert.equal(saved().messages.length, 0);
  documentListeners.click({target: {closest: selector => selector === '#topbarSignOut' ? {} : null}});
  assert.equal(store.has('csms_cimf_thread:abc'), false);
  console.log('PASS: CIMF chat panel: open/close and focus, welcome actions, user and CIMF messages, answer card (severity, source, escaped text, Open links, tiles, Rule-based only, Copy, Regenerate, Compare with, caption), feedback, AI answer card (kind chip, safe markdown, Based on, Open links), history sent, streaming, Stop, long-card details, Enter/Shift+Enter, guide caption, context divider, Pick a curriculum version first, error message, tab thread, Expand, Esc, page shortcut, New chat, sign-out.');
})().catch(error => { console.error(error); process.exitCode = 1; });
