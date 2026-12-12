// CIMF Assistant: a floating, non-modal chat panel on every page that has a CIMF profile (shared/cimf_panel.php).
// The page's actions and suggested questions come from the server ("panel"). An action returns a rule-based card ("card"); a typed
// question is a grounded conversation ("typed"): the server answers from the records this user may read, streamed when it can, and
// checks every source and link. AI text is labelled; a person decides. The thread is kept per tab (sessionStorage). Nothing here
// changes a record (feedback writes one audit entry).
(function () {
  'use strict';
  const panel = document.getElementById('csmsCimfPanel');
  if (!panel) return;
  const $ = id => document.getElementById(id);
  const launcher = $('csmsCimfLauncher'), thread = $('csmsCimfThread'), list = $('csmsCimfMessages'), input = $('csmsCimfQuestion'), send = $('csmsCimfSend');
  const profile = panel.dataset.profile, route = panel.dataset.route, fields = JSON.parse(panel.dataset.fields || '[]'), root = panel.dataset.root || '';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Page buttons that open CIMF with their own action name, mapped to the card that answers them.
  const ALIASES = {subject_equivalency: {review: 'second_opinion'}, academic_assignment: {review: 'assignment_review'}, prerequisite_configuration: {prerequisite_subject_review: 'chain'}};
  const SEVERITY = {action: 'Needs action', review: 'Review', ok: 'OK'};
  const SOURCE = {rule: ['Rule-based', 'type'], ai: ['AI suggestion', 'reference'], guide: ['System guide', 'draft']};
  const KIND = {answer: 'AI answer', suggestion: 'AI suggestion', explanation: 'AI explanation', how_to: 'How to', redirect: 'AI answer'};
  const FOOTER = 'AI suggestions · A person decides · No records are changed';
  const PICK_VERSION = 'Pick a curriculum version first.';
  const DETAILED = 3; // findings shown in full before "Show details"
  const KEY = 'csms_cimf_thread:' + (panel.dataset.thread || 'tab'), MAX = 40;
  let open = false, fingerprint = null, extra = {}, panelData = null, panelTimer = 0, closeTimer = 0, streaming = null;
  const controllers = {};

  /* ---------- storage: the thread for this tab; other sign-ins' threads are dropped ---------- */
  function session() { try { return window.sessionStorage || null; } catch (_) { return null; } }
  function local(key, value) { try { if (value === undefined) return localStorage.getItem(key); localStorage.setItem(key, value); } catch (_) { /* optional */ } return null; }
  function load() {
    const s = session(); if (!s) return {ctx: '', open: false, messages: []};
    try {
      for (let i = s.length - 1; i >= 0; i--) { const k = s.key(i); if (k && k.startsWith('csms_cimf_thread:') && k !== KEY) s.removeItem(k); }
      const data = JSON.parse(s.getItem(KEY) || 'null');
      if (data && Array.isArray(data.messages)) return {ctx: String(data.ctx || ''), open: Boolean(data.open), messages: data.messages.slice(-MAX)};
    } catch (_) { /* a broken entry starts a new chat */ }
    return {ctx: '', open: false, messages: []};
  }
  const state = load();
  function save() {
    const s = session(); if (!s) return;
    try { s.setItem(KEY, JSON.stringify({ctx: state.ctx, open, messages: state.messages.filter(m => !m.error).slice(-MAX)})); } catch (_) { /* full or blocked */ }
  }
  function forget() { const s = session(); try { s?.removeItem(KEY); } catch (_) { /* optional */ } }
  const newRef = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

  /* ---------- context and requests ---------- */
  function value(...ids) { for (const id of ids) { const element = $(id); if (element?.value) return element.value; } return ''; }
  function context() {
    let data = window.CSMSPageCIMFContext?.() || null;
    if (!data) {
      data = {academic_program_id: value('programId', 'contextProgramId', 'weightingProgram', 'exportProgram', 'historyProgram', 'compareProgram', 'validationProgram'),
        curriculum_id: value('curriculumId', 'contextCurriculumId', 'weightingCurriculum', 'exportCurriculum', 'historyCurriculum', 'compareCurriculum', 'validationCurriculum'),
        curriculum_version_id: value('versionId', 'contextVersionId', 'weightingVersion', 'exportVersion', 'historyVersion', 'validationVersion'),
        subject_id: value('focusId', 'historySubjectId'), year_level: value('exportYear', 'historyYear', 'yearFilter'), semester: value('exportSemester', 'historySemester', 'semesterFilter'),
        version_a_id: value('compareVersionA'), version_b_id: value('compareVersionB')};
    }
    data = {...data, ...extra};
    return Object.fromEntries(Object.entries(data).filter(([key, item]) => fields.includes(key) && item !== '' && item !== null && item !== undefined));
  }
  async function post(slot, operation, body, accept) {
    if (slot) { controllers[slot]?.abort(); controllers[slot] = new AbortController(); }
    const form = new FormData();
    for (const [key, item] of Object.entries({operation, profile, route, page_token: panel.dataset.pageToken, context: JSON.stringify(context()), _csrf_token: panel.dataset.csrf, ...body})) form.set(key, item);
    const response = await fetch(panel.dataset.api, {method: 'POST', body: form, credentials: 'same-origin', headers: {Accept: accept}, signal: slot ? controllers[slot].signal : undefined});
    if (response.status === 401) { location.replace(panel.dataset.signin); throw new Error('Session expired.'); }
    return response;
  }
  async function json(response) {
    let payload;
    try { payload = await response.json(); } catch (_) { throw new Error('CIMF could not read the stored records right now. Existing CSMS functions remain available.'); }
    if (!response.ok || !payload.success) throw new Error(payload.message || 'CIMF could not complete this request.');
    return payload;
  }
  const request = async (slot, operation, body) => json(await post(slot, operation, body, 'application/json'));
  // A typed question: server-sent events (answer text as it arrives, then the checked card); a buffered or JSON reply works the same.
  async function ask(body, onDelta) {
    const response = await post('card', 'typed', {...body, stream: '1'}, 'text/event-stream, application/json');
    if (!(response.headers?.get?.('Content-Type') || '').includes('text/event-stream')) return (await json(response)).card;
    let card = null, buffer = '';
    const handle = chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const event = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const data = event.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
        if (!data) continue;
        let parsed; try { parsed = JSON.parse(data); } catch (_) { continue; }
        if (parsed.type === 'delta') onDelta(parsed.text || '');
        if (parsed.type === 'final') card = parsed.card;
      }
    };
    if (response.body?.getReader) {
      const reader = response.body.getReader(), decoder = new TextDecoder();
      for (;;) { const {done, value: bytes} = await reader.read(); if (done) break; handle(decoder.decode(bytes, {stream: true})); }
    } else handle(await response.text());
    handle('\n\n');
    if (!card) throw new Error('CIMF could not complete this request. Existing CSMS functions remain available.');
    return card;
  }
  // Defence in depth: the META block never shows, whatever the server sent: the marker, or a JSON object with kind/based_on/
  // open_links when the model left the marker out (fenced or not, complete or cut off), or the start of one still arriving.
  const META = '<<<META>>>';
  const META_JSON = /(?:```[a-z]*\s*)?\{\s*"(?:kind|based_on|open_links)"\s*:/i;
  const META_STARTS = [META, '```json{"kind":', '```json{"based_on":', '```json{"open_links":', '```{"kind":', '```{"based_on":', '```{"open_links":', '{"kind":', '{"based_on":', '{"open_links":'];
  function visible(text) {
    text = String(text || '');
    const cuts = [];
    const marker = text.indexOf(META);
    if (marker >= 0) cuts.push(marker);
    const json = text.search(META_JSON);
    if (json >= 0) cuts.push(json);
    for (let i = Math.max(0, text.length - 40); i < text.length; i++) {
      if (!'<`{'.includes(text[i])) continue;
      const tail = text.slice(i).replace(/\s+/g, '').toLowerCase();
      if (tail && META_STARTS.some(s => s.toLowerCase().startsWith(tail))) { cuts.push(i); break; }
    }
    return cuts.length ? text.slice(0, Math.min(...cuts)).trimEnd() : text;
  }
  const href = link => /^(?:https?:|\/|\.\.?\/)/.test(link) ? link : root + link;
  const chip = (label, kind) => '<span class="csms-chip csms-chip--' + esc(kind) + '">' + esc(label) + '</span>';
  function announce(text) { const s = $('csmsCimfStatus'); s.textContent = ''; setTimeout(() => { s.textContent = text; }, 30); }

  // What the answer was checked against, from the server's context chips (role chips are left out).
  function scope() {
    const chips = panelData?.chips || [], names = chips.filter(c => c.kind === 'type').map(c => c.label);
    const status = chips.find(c => !['type', 'type-unset', 'reference'].includes(c.kind));
    return {names, unset: chips.some(c => c.kind === 'type-unset'), status: status ? status.label : ''};
  }
  function caption(card) {
    const guideOnly = card.type === 'chat' ? card.source === 'guide' || ((card.based_on || []).length > 0 && card.based_on.every(b => b.type === 'guide'))
      : card.title === 'From the system guide' || ((card.findings || []).length > 0 && card.findings.every(f => f.source === 'guide'));
    if (guideOnly) return 'From the system guide';
    const s = scope();
    return s.names.length && !s.unset ? 'Analysed: ' + s.names.join(' · ') + (s.status ? ' (' + s.status + ')' : '') : 'Analysed: stored records on this page';
  }

  /* ---------- safe markdown: bold, lists and line breaks only ---------- */
  function markdown(text) {
    const inline = line => esc(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1$2').replace(/`([^`]+)`/g, '$1');
    let html = '', listType = '', para = [];
    const flushPara = () => { if (para.length) html += '<p>' + para.join('<br>') + '</p>'; para = []; };
    const flushList = () => { if (listType) html += '</' + listType + '>'; listType = ''; };
    for (const line of String(text || '').split('\n')) {
      const item = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
      if (item) {
        flushPara(); const type = item[2] ? 'ol' : 'ul';
        if (listType !== type) { flushList(); html += '<' + type + '>'; listType = type; }
        html += '<li>' + inline(item[3]) + '</li>';
      } else if (!line.trim()) { flushPara(); flushList(); }
      else { flushList(); para.push(inline(line.trim())); }
    }
    flushPara(); flushList();
    return html;
  }

  /* ---------- messages ---------- */
  const AVATAR = '<img class="cimf-avatar" src="' + esc(panel.dataset.icon || '') + '" alt="" aria-hidden="true" width="28" height="28">';
  const bot = inner => AVATAR + '<div class="cimf-bubble">' + inner + '</div>';
  function feedbackHtml(message) {
    if (message.rated) return '<span class="cimf-thanks">Thanks for the feedback</span>';
    return '<button type="button" class="cimf-text-button cimf-rate" data-cimf-rate="up" aria-label="Helpful" title="Helpful"><i class="fa-regular fa-thumbs-up" aria-hidden="true"></i></button>'
      + '<button type="button" class="cimf-text-button cimf-rate" data-cimf-rate="down" aria-label="Not helpful" title="Not helpful"><i class="fa-regular fa-thumbs-down" aria-hidden="true"></i></button>';
  }
  function actionsHtml(message, live) {
    return '<div class="cimf-answer-actions"><button type="button" class="cimf-text-button" data-cimf-copy><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy</button>'
      + (live ? '<button type="button" class="cimf-text-button" data-cimf-regenerate><i class="fa-solid fa-rotate" aria-hidden="true"></i> Regenerate</button>' : '')
      + '<span class="cimf-feedback">' + feedbackHtml(message) + '</span></div>';
  }
  const finding = f => {
    const sev = SEVERITY[f.severity] ? f.severity : 'review', [srcLabel, srcKind] = SOURCE[f.source] || SOURCE.rule;
    return '<li class="cimf-finding"><div class="cimf-finding-head"><span class="cimf-sev cimf-sev--' + sev + '"><span class="cimf-dot" aria-hidden="true"></span>' + SEVERITY[sev] + '</span>' + chip(srcLabel, srcKind) + '</div>'
      + '<p>' + esc(f.text) + '</p>' + (f.href ? '<a class="cimf-open" href="' + esc(href(f.href)) + '">Open<span class="cimf-sr"> the related page</span> <span aria-hidden="true">→</span></a>' : '') + '</li>';
  };
  // A long card: the first findings in full, the rest as one compact line each (a code when the text starts with one) and "Show details".
  const shortLabel = text => (/\b[A-Z]{2,}[A-Z0-9-]*\d[\w-]*\b/.exec(text) || [])[0] || (text.length > 40 ? text.slice(0, 38) + '…' : text);
  function findingsHtml(findings) {
    if (!findings.length) return '';
    const head = findings.slice(0, DETAILED), rest = findings.slice(DETAILED);
    let html = '<ul class="cimf-findings">' + head.map(finding).join('') + '</ul>';
    if (!rest.length) return html;
    const count = sev => rest.filter(f => (SEVERITY[f.severity] ? f.severity : 'review') === sev).length;
    const parts = [[count('action'), 'need action'], [count('review'), 'to review'], [count('ok'), 'OK']].filter(([n]) => n).map(([n, w]) => n + ' ' + w);
    html += '<p class="cimf-more">' + rest.length + ' more: ' + esc(parts.join(', ')) + '</p>'
      + '<ul class="cimf-compact">' + rest.map(f => '<li><span class="cimf-dot cimf-dot--' + esc(SEVERITY[f.severity] ? f.severity : 'review') + '" aria-hidden="true"></span>' + esc(shortLabel(f.text)) + '</li>').join('') + '</ul>'
      + '<button type="button" class="cimf-text-button" data-cimf-details aria-expanded="false">Show details</button>'
      + '<ul class="cimf-findings" data-cimf-rest hidden>' + rest.map(finding).join('') + '</ul>';
    return html;
  }
  function chatHtml(message, live) {
    const card = message.card;
    const kind = card.rule_only ? chip('Rule-based', 'type') : chip(KIND[card.kind] || KIND.answer, 'reference');
    const based = (card.based_on || []).length ? '<div class="cimf-based"><span>Based on</span>' + card.based_on.map(b => b.href ? '<a class="csms-chip csms-chip--type cimf-ref" href="' + esc(href(b.href)) + '">' + esc(b.label) + '</a>' : '<span class="csms-chip csms-chip--type cimf-ref">' + esc(b.label) + '</span>').join('') + '</div>' : '';
    const links = (card.links || []).map(l => '<a class="cimf-open" href="' + esc(href(l.href)) + '">Open ' + esc(l.label) + ' <span aria-hidden="true">→</span></a>').join('');
    return bot('<div class="cimf-answer cimf-answer--chat"><div class="cimf-answer-kind">' + kind + '</div><div class="cimf-md">' + markdown(visible(card.answer)) + (message.partial ? '<span class="cimf-caret" aria-hidden="true"></span>' : '') + '</div>'
      + (card.notice ? '<p class="cimf-notice' + (card.rule_only ? ' cimf-notice--rule' : '') + '">' + esc(card.notice) + '</p>' : '')
      + based + (links ? '<div class="cimf-links">' + links + '</div>' : '')
      + (message.partial ? '' : actionsHtml(message, live) + (card.kind === 'redirect' ? '' : '<p class="cimf-caption">' + esc(message.caption) + '</p>')) + '</div>');
  }
  function cardHtml(message, isLast) {
    const card = message.card;
    if (card.state === 'fixed' || card.state === 'empty') return bot('<p>' + esc(card.state === 'empty' ? PICK_VERSION : card.verdict) + '</p>');
    const live = isLast && message.route === route;
    if (card.type === 'chat') return chatHtml(message, live);
    const tiles = (card.tiles || []).map(t => '<div class="cimf-tile"><strong>' + esc(t.value) + '</strong><span>' + esc(t.label) + '</span></div>').join('');
    const choose = card.choose ? '<label class="cimf-choose"><span>' + esc(card.choose.label) + '</span><select data-cimf-choose="' + esc(card.choose.field) + '"' + (live ? '' : ' disabled') + '>'
      + card.choose.options.map(o => '<option value="' + Number(o.id) + '"' + (Number(o.id) === Number(card.choose.value) ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select></label>' : '';
    return bot('<div class="cimf-answer">' + (card.title ? '<p class="cimf-answer-title">' + esc(card.title) + '</p>' : '')
      + '<p class="cimf-verdict cimf-verdict--' + esc(['bad', 'warn', 'ok'].includes(card.tone) ? card.tone : 'ok') + '">' + esc(card.verdict) + '</p>'
      + (card.subtitle ? '<p class="cimf-subtitle">' + esc(card.subtitle) + '</p>' : '')
      + (card.notice ? '<p class="cimf-notice' + (card.rule_only ? ' cimf-notice--rule' : '') + '">' + esc(card.notice) + '</p>' : '')
      + choose + findingsHtml(card.findings || []) + (tiles ? '<div class="cimf-tiles">' + tiles + '</div>' : '')
      + actionsHtml(message, live) + '<p class="cimf-caption">' + esc(message.caption) + '</p></div>');
  }
  function messageNode(message, index) {
    const node = document.createElement('div');
    node.dataset.index = String(index);
    if (message.t === 'divider') { node.className = 'cimf-divider'; node.setAttribute('role', 'separator'); node.innerHTML = '<span>' + esc(message.text) + '</span>'; return node; }
    if (message.t === 'user') { node.className = 'cimf-msg cimf-msg--user'; node.innerHTML = '<div class="cimf-bubble"><span class="cimf-sr">You: </span>' + esc(message.text) + '</div>'; return node; }
    node.className = 'cimf-msg cimf-msg--bot' + (message.error ? ' is-error' : '');
    node.innerHTML = message.t === 'card' ? cardHtml(message, index === state.messages.length - 1) : bot('<p>' + esc(message.text) + '</p>');
    return node;
  }
  function scrollTo(node) {
    if (!node) return;
    if (node.offsetHeight > thread.clientHeight) thread.scrollTop = Math.max(0, node.offsetTop - 8); else thread.scrollTop = thread.scrollHeight;
  }
  function renderAll() { list.innerHTML = ''; state.messages.forEach((m, i) => list.appendChild(messageNode(m, i))); thread.scrollTop = thread.scrollHeight; }
  // The previous answer loses its Regenerate and Compare controls once something follows it.
  function refreshPrevious() {
    const i = state.messages.length - 2, previous = list.querySelector('[data-index="' + i + '"]');
    if (previous && state.messages[i]?.t === 'card') previous.replaceWith(messageNode(state.messages[i], i));
  }
  function push(message) {
    state.messages.push(message);
    if (state.messages.length > MAX) { state.messages.splice(0, state.messages.length - MAX); renderAll(); save(); return list.lastElementChild; }
    refreshPrevious();
    const node = messageNode(message, state.messages.length - 1); list.appendChild(node); save(); scrollTo(node); return node;
  }
  function rerender(index, scroll = true) {
    const node = messageNode(state.messages[index], index); list.querySelector('[data-index="' + index + '"]')?.replaceWith(node); save(); if (scroll) scrollTo(node);
  }
  function replaceLast(message) { state.messages[state.messages.length - 1] = message; rerender(state.messages.length - 1); }
  let thinking = null;
  function setBusy(on) {
    thinking?.remove(); thinking = null;
    thread.setAttribute('aria-busy', on ? 'true' : 'false');
    // Subject Equivalency mirrors this as its own "Reviewing…" state (it watches for disabled action buttons).
    $('csmsCimfActions').querySelectorAll?.('button').forEach(b => { b.disabled = on; });
    if (!on) return;
    thinking = document.createElement('div'); thinking.className = 'cimf-msg cimf-msg--bot cimf-thinking';
    thinking.innerHTML = bot('<span class="cimf-dots" aria-hidden="true"><i></i><i></i><i></i></span> Reading stored records...');
    list.appendChild(thinking); thread.scrollTop = thread.scrollHeight;
  }
  // While an answer streams, the send button is a Stop button.
  function setStreaming(on) {
    send.classList.toggle('is-stop', on);
    send.setAttribute('aria-label', on ? 'Stop' : 'Send'); send.title = on ? 'Stop' : 'Send';
    send.innerHTML = '<i class="fa-solid ' + (on ? 'fa-stop' : 'fa-paper-plane') + '" aria-hidden="true"></i>';
  }

  /* ---------- the conversation so far, for the server (last six turns, short) ---------- */
  function turnText(message) {
    if (message.t === 'user') return message.text;
    const card = message.card || {};
    if (card.type === 'chat') return card.answer || '';
    if (card.state) return card.state === 'empty' ? PICK_VERSION : card.verdict || '';
    return [card.title, card.verdict, ...(card.findings || []).slice(0, 3).map(f => f.text)].filter(Boolean).join('. ');
  }
  function history(before) {
    return state.messages.slice(0, before).filter(m => (m.t === 'user' || m.t === 'card') && !m.error && !m.partial).slice(-6)
      .map(m => ({role: m.t === 'user' ? 'user' : 'assistant', text: turnText(m).slice(0, 500)}));
  }

  /* ---------- page actions, suggestions and the working context ---------- */
  async function loadPanel() {
    fingerprint = JSON.stringify(context());
    try {
      panelData = (await request('panel', 'panel', {})).panel;
      $('csmsCimfActions').innerHTML = panelData.actions.map(a => '<button type="button" class="cimf-chip-button" data-cimf-action="' + esc(a.key) + '" title="' + esc(a.description) + '">' + esc(a.label) + '</button>').join('');
      $('csmsCimfSuggestions').innerHTML = panelData.suggestions.slice(0, 3).map(q => '<button type="button" class="cimf-chip-button" data-cimf-question="' + esc(q) + '">' + esc(q) + '</button>').join('');
      // A new working context while the chat has history: one divider says what later answers analyse.
      const s = scope(), key = s.unset ? '' : s.names.join(' · ');
      if (key && key !== state.ctx) {
        if (state.messages.some(m => m.t !== 'divider')) push({t: 'divider', text: 'Now analysing ' + (s.names.length > 2 ? s.names.slice(1, 3) : s.names).join(' · ')});
        state.ctx = key; save();
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      push({t: 'note', text: error.message, error: true});
    }
  }
  async function runCard(operation, body, options = {}) {
    if (JSON.stringify(context()) !== fingerprint) await loadPanel();
    // History is what came before this question (for Regenerate: before the question that is answered again).
    const last = state.messages.length - 1;
    const before = !options.replace ? state.messages.length : state.messages[last - 1]?.t === 'user' ? last - 1 : last;
    if (options.ask) push({t: 'user', text: options.ask});
    setBusy(true);
    const message = {t: 'card', route, op: operation, body, ref: newRef()};
    let live = null;
    try {
      let card;
      if (operation === 'typed') {
        // The answer streams into its own bubble; Stop keeps what has arrived.
        streaming = {stopped: false, text: ''}; setStreaming(true);
        const onDelta = text => {
          streaming.text += text;
          if (!live) { setBusy(false); live = {...message, partial: true, card: {type: 'chat', kind: 'answer', answer: ''}}; if (options.replace && state.messages[state.messages.length - 1]?.t === 'card') replaceLast(live); else push(live); }
          // The log stays busy while text arrives, so screen readers read the finished answer once.
          thread.setAttribute('aria-busy', 'true');
          live.card.answer = visible(streaming.text); rerender(state.messages.length - 1, false); thread.scrollTop = thread.scrollHeight;
        };
        card = await ask({...body, history: JSON.stringify(history(before))}, onDelta);
      } else card = (await request('card', operation, body)).card;
      setBusy(false);
      const done = {...message, card, caption: caption(card)};
      if (live || (options.replace && state.messages[state.messages.length - 1]?.t === 'card')) replaceLast(done); else push(done);
      announce('CIMF answered.');
    } catch (error) {
      setBusy(false);
      if (error.name === 'AbortError') {
        if (streaming?.stopped && live) replaceLast({...message, card: {type: 'chat', kind: 'answer', answer: visible(streaming.text), notice: 'Stopped.', based_on: [], links: []}, caption: caption({type: 'chat'})});
        return;
      }
      if (live) state.messages.pop(), renderAll();
      push({t: 'note', text: error.message, error: true});
    } finally {
      if (operation === 'typed') { streaming = null; setStreaming(false); }
    }
  }
  function actionLabel(action) { return panelData?.actions.find(a => a.key === action)?.label || ''; }
  async function runAction(action) {
    const key = ALIASES[profile]?.[action] || action;
    if (!panelData || JSON.stringify(context()) !== fingerprint) await loadPanel();
    return runCard('card', {action: key}, {ask: actionLabel(key) || actionLabel(action) || null});
  }
  function question(text) { input.value = ''; grow(); return runCard('typed', {question: text}, {ask: text}); }
  function stop() { if (!streaming) return; streaming.stopped = true; controllers.card?.abort(); announce('Stopped.'); }
  function cardText(message) {
    const card = message.card;
    if (card.type === 'chat') return [card.answer, card.notice, (card.based_on || []).length ? 'Based on: ' + card.based_on.map(b => b.label).join(', ') : '', message.caption, FOOTER].filter(Boolean).join('\n');
    return [card.title, card.verdict, card.subtitle, card.notice, ...(card.findings || []).map(f => '- [' + (SEVERITY[f.severity] || SEVERITY.review) + ', ' + (SOURCE[f.source] || SOURCE.rule)[0] + '] ' + f.text),
      ...(card.tiles || []).map(t => t.label + ': ' + t.value), message.caption, FOOTER].filter(Boolean).join('\n');
  }
  // 👍/👎: one audit entry on the server (rating, page, version, a hash of the question or the action name).
  async function rate(index, rating) {
    const message = state.messages[index];
    if (!message || message.rated) return;
    message.rated = rating; rerender(index, false); announce('Thanks for the feedback.');
    const typed = message.op === 'typed';
    try { await json(await post(null, 'feedback', {rating, ref: message.ref || newRef(), subject_type: typed ? 'question' : 'action', subject: typed ? message.body.question : message.body.action, kind: message.card.kind || 'card'}, 'application/json')); }
    catch (_) { /* feedback is optional */ }
  }

  /* ---------- open, close, expand, new chat ---------- */
  const reducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const phone = () => (window.innerWidth || 1440) < 640;
  function setWide(on) {
    panel.classList.toggle('is-wide', on);
    const b = $('csmsCimfExpand'), label = on ? 'Collapse' : 'Expand';
    b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', label); b.title = label;
    b.innerHTML = '<i class="fa-solid ' + (on ? 'fa-down-left-and-up-right-to-center' : 'fa-up-right-and-down-left-from-center') + '" aria-hidden="true"></i>';
    local('csms_cimf_size', on ? 'wide' : 'compact');
  }
  function openPanel(action, data, focus = true) {
    if (data) extra = data;
    clearTimeout(closeTimer); panel.classList.remove('is-closing');
    const wasOpen = open; open = true; panel.hidden = false; launcher.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.toggle('cimf-sheet-open', phone());
    save();
    if (!wasOpen) { thread.scrollTop = thread.scrollHeight; if (focus) (phone() ? panel : input).focus(); }
    if (action) runAction(action);
    else if (!panelData || JSON.stringify(context()) !== fingerprint) loadPanel();
  }
  function close() {
    if (!open) return;
    Object.values(controllers).forEach(c => c?.abort()); setBusy(false);
    open = false; extra = {}; launcher.setAttribute('aria-expanded', 'false'); save();
    document.documentElement.classList.remove('cimf-sheet-open');
    const done = () => { panel.hidden = true; panel.classList.remove('is-closing'); };
    if (reducedMotion()) done(); else { panel.classList.add('is-closing'); closeTimer = setTimeout(done, 120); }
    launcher.focus();
  }
  function newChat() {
    controllers.card?.abort(); setBusy(false);
    state.messages = []; state.ctx = scope().unset ? '' : scope().names.join(' · '); list.innerHTML = ''; save();
    input.value = ''; grow(); announce('New chat started.'); input.focus();
  }
  function contextChanged() {
    if (!open) { fingerprint = null; return; }
    clearTimeout(panelTimer);
    panelTimer = setTimeout(() => { if (JSON.stringify(context()) !== fingerprint) loadPanel(); }, 250);
  }
  // The question box grows with its text up to four lines.
  function grow() { input.style.height = 'auto'; if (input.scrollHeight) input.style.height = Math.min(input.scrollHeight, 96) + 'px'; }

  /* ---------- events ---------- */
  $('csmsCimfActions').addEventListener('click', event => { const b = event.target.closest('[data-cimf-action]'); if (b && !b.disabled) runAction(b.dataset.cimfAction); });
  $('csmsCimfSuggestions').addEventListener('click', event => { const b = event.target.closest('[data-cimf-question]'); if (b && !streaming) question(b.dataset.cimfQuestion); });
  $('csmsCimfAsk').addEventListener('submit', event => { event.preventDefault(); if (streaming) { stop(); return; } const q = input.value.trim(); if (q) question(q); });
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!streaming) $('csmsCimfAsk').requestSubmit?.(); } });
  input.addEventListener('input', grow);
  list.addEventListener('click', async event => {
    const node = event.target.closest('[data-index]'), index = node ? Number(node.dataset.index) : -1, message = state.messages[index];
    if (!message || message.t !== 'card' || message.partial) return;
    const details = event.target.closest('[data-cimf-details]');
    if (details) {
      const rest = details.nextElementSibling, opened = details.getAttribute('aria-expanded') === 'true';
      if (rest) rest.hidden = opened;
      details.setAttribute('aria-expanded', String(!opened)); details.textContent = opened ? 'Show details' : 'Hide details';
      return;
    }
    const rating = event.target.closest('[data-cimf-rate]');
    if (rating) { rate(index, rating.dataset.cimfRate); return; }
    if (event.target.closest('[data-cimf-regenerate]') && !streaming) runCard(message.op, {...message.body, regenerate: '1'}, {replace: true}); // skips the cached AI answer
    const copy = event.target.closest('[data-cimf-copy]');
    if (copy) {
      try { await navigator.clipboard.writeText(cardText(message)); announce('Copied.'); copy.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i> Copied'; }
      catch (_) { announce('Copy is not available in this browser.'); }
    }
  });
  list.addEventListener('change', event => {
    const select = event.target.closest('[data-cimf-choose]'), node = event.target.closest('[data-index]'), message = node ? state.messages[Number(node.dataset.index)] : null;
    if (!select || !message) return;
    extra = {...extra, [select.dataset.cimfChoose]: select.value}; fingerprint = JSON.stringify(context()); runCard(message.op, message.body, {replace: true});
  });
  launcher.addEventListener('click', () => { if (open) close(); else openPanel(); });
  $('csmsCimfClose').addEventListener('click', close);
  $('csmsCimfNew').addEventListener('click', newChat);
  $('csmsCimfExpand').addEventListener('click', () => setWide(!panel.classList.contains('is-wide')));
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } });
  window.addEventListener('resize', () => { if (open) document.documentElement.classList.toggle('cimf-sheet-open', phone()); });
  // The page's own selection changes (pickers, Reset, cascade) refresh the actions and add a divider when the version changes.
  document.addEventListener('csms:context-changed', () => { extra = {}; contextChanged(); });
  document.addEventListener('change', event => { if (!panel.contains(event.target)) { extra = {}; contextChanged(); } });
  document.addEventListener('click', event => {
    if (event.target.closest?.('#topbarSignOut')) forget(); // signing out ends the chat
    if (!panel.contains(event.target) && event.target !== launcher) contextChanged();
    const shortcut = event.target.closest('[data-global-cimf]'); if (shortcut) { event.preventDefault(); openPanel(shortcut.dataset.globalCimf); }
    const review = event.target.closest('[data-cimf-subject]');
    if (review) { $('detailsModal')?.querySelector('.modal-header [data-modal-close]')?.click(); openPanel('chain', {subject_id: review.dataset.cimfSubject}); }
  });
  window.CSMSCIMF = {open: openPanel, close, updateContext: contextChanged, newChat};

  setWide(local('csms_cimf_size') === 'wide');
  // A stream cut off by a page change is not kept as an answer.
  state.messages = state.messages.filter(m => !m.partial);
  renderAll();
  if (state.open && !phone()) openPanel(null, null, false); // the panel stays open across pages of this tab, without taking focus
}());
