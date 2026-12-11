// CIMF Assistant: the right drawer on every page that has a CIMF profile (shared/cimf_panel.php).
// Header chips, the page's 3-4 actions and the ask box come from the server ("panel"); an action or a typed question returns one result
// card ("card", "typed"). Every number, check and blocker in a card is from server queries; AI advice carries its own "AI suggestion"
// chip, and the card is complete without it ("Rule-based only"). The panel never changes a record.
(function () {
  'use strict';
  const panel = document.getElementById('csmsCimfPanel');
  if (!panel) return;
  const $ = id => document.getElementById(id);
  const launcher = $('csmsCimfLauncher'), resize = $('csmsCimfResize');
  const profile = panel.dataset.profile, fields = JSON.parse(panel.dataset.fields || '[]'), root = panel.dataset.root || '';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Page buttons that open CIMF with their own action name, mapped to the card that answers them.
  const ALIASES = {subject_equivalency: {review: 'second_opinion'}, academic_assignment: {review: 'assignment_review'}, prerequisite_configuration: {prerequisite_subject_review: 'chain'}};
  const SEVERITY = {action: ['Needs action', 'returned'], review: ['Review', 'under_review'], ok: ['OK', 'approved']};
  const SOURCE = {rule: ['Rule-based', 'type'], ai: ['AI suggestion', 'reference'], guide: ['From the system guide', 'draft']};
  let width = 420, open = false, fingerprint = null, controller = null, extra = {}, last = null, card = null, panelTimer = 0;

  const maxWidth = () => Math.max(320, Math.floor(innerWidth * .65));
  const clamp = value => Math.min(Math.max(320, Number(value) || 420), maxWidth());
  function stored(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
  function persist() { try { localStorage.setItem('csms_cimf_width', String(width)); localStorage.setItem('csms_cimf_state', open ? 'open' : 'closed'); } catch (_) { /* optional */ } }
  width = clamp(stored('csms_cimf_width'));
  function size() { panel.style.width = width + 'px'; resize.setAttribute('aria-valuenow', String(width)); resize.setAttribute('aria-valuemax', String(maxWidth())); }
  function setOpen(next) { open = next; panel.hidden = !next; launcher.hidden = next; launcher.setAttribute('aria-expanded', String(next)); size(); persist(); }
  // One status line; a failure carries .is-error (css/cimf-panel.css), any later message clears it.
  function setStatus(text, isError = false) { const s = $('csmsCimfStatus'); s.textContent = text; s.classList.toggle('is-error', isError); }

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
  async function request(operation, body) {
    controller?.abort(); const active = new AbortController(); controller = active;
    const form = new FormData();
    for (const [key, item] of Object.entries({operation, profile, route: panel.dataset.route, page_token: panel.dataset.pageToken, context: JSON.stringify(context()), _csrf_token: panel.dataset.csrf, ...body})) form.set(key, item);
    const response = await fetch(panel.dataset.api, {method: 'POST', body: form, credentials: 'same-origin', headers: {Accept: 'application/json'}, signal: active.signal});
    if (response.status === 401) { location.replace(panel.dataset.signin); throw new Error('Session expired.'); }
    let payload;
    try { payload = await response.json(); } catch (_) { throw new Error('CIMF could not read the stored records right now. Existing CSMS functions remain available.'); }
    if (!response.ok || !payload.success) throw new Error(payload.message || 'CIMF could not complete this request.');
    return payload;
  }
  const href = link => /^(?:https?:|\/|\.\.?\/)/.test(link) ? link : root + link;
  const chip = (label, kind) => '<span class="csms-chip csms-chip--' + esc(kind) + '">' + esc(label) + '</span>';

  /* ---------- home: chips, actions, suggestions ---------- */
  function show(view) { $('csmsCimfHome').hidden = view !== 'home'; $('csmsCimfResult').hidden = view !== 'result'; }
  async function loadPanel() {
    fingerprint = JSON.stringify(context());
    card = null; last = null; show('home'); setStatus('');
    $('csmsCimfActions').innerHTML = '<p class="cimf-loading">Reading stored records...</p>';
    try {
      const data = (await request('panel', {})).panel;
      $('csmsCimfChips').innerHTML = data.chips.map(c => chip(c.label, c.kind)).join('');
      // A page that analyses a version shows the empty state until one is picked (also after Reset clears the selection).
      $('csmsCimfEmpty').hidden = !data.chips.some(c => c.kind === 'type-unset');
      $('csmsCimfActions').innerHTML = data.actions.map(a => '<button type="button" class="cimf-action" data-cimf-action="' + esc(a.key) + '"><strong>' + esc(a.label) + '</strong><span>' + esc(a.description) + '</span></button>').join('')
        || '<p class="cimf-empty">No actions for this page.</p>';
      $('csmsCimfSuggestions').innerHTML = data.suggestions.slice(0, 3).map(q => '<button type="button" class="cimf-suggestion" data-cimf-question="' + esc(q) + '">' + esc(q) + '</button>').join('');
    } catch (error) {
      if (error.name === 'AbortError') return;
      $('csmsCimfActions').innerHTML = '';
      setStatus(error.message, true);
    }
  }

  /* ---------- result card ---------- */
  function renderCard(data) {
    card = data;
    if (data.state === 'fixed' || data.state === 'empty') {
      $('csmsCimfCard').innerHTML = (data.title ? '<h3 class="cimf-card-title">' + esc(data.title) + '</h3>' : '') + '<p class="cimf-empty">' + esc(data.verdict) + '</p>';
      return;
    }
    const findings = (data.findings || []).map(f => {
      const [sevLabel, sevKind] = SEVERITY[f.severity] || SEVERITY.review, [srcLabel, srcKind] = SOURCE[f.source] || SOURCE.rule;
      return '<li class="cimf-finding cimf-finding--' + esc(f.severity) + '"><div class="cimf-finding-chips">' + chip(sevLabel, sevKind) + chip(srcLabel, srcKind) + '</div>'
        + '<p>' + esc(f.text) + '</p>' + (f.href ? '<a class="cimf-open" href="' + esc(href(f.href)) + '">Open <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>' : '') + '</li>';
    }).join('');
    const tiles = (data.tiles || []).map(t => '<div class="cimf-tile"><strong>' + esc(t.value) + '</strong><span>' + esc(t.label) + '</span></div>').join('');
    const choose = data.choose ? '<label class="cimf-choose"><span>' + esc(data.choose.label) + '</span><select data-cimf-choose="' + esc(data.choose.field) + '">'
      + data.choose.options.map(o => '<option value="' + Number(o.id) + '"' + (Number(o.id) === Number(data.choose.value) ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select></label>' : '';
    $('csmsCimfCard').innerHTML = '<h3 class="cimf-card-title">' + esc(data.title || '') + '</h3>'
      + '<p class="cimf-verdict cimf-verdict--' + esc(data.tone || 'ok') + '">' + esc(data.verdict) + '</p>'
      + (data.subtitle ? '<p class="cimf-subtitle">' + esc(data.subtitle) + '</p>' : '')
      + (data.notice ? '<p class="cimf-notice' + (data.rule_only ? ' cimf-notice--rule' : '') + '">' + esc(data.notice) + '</p>' : '')
      + choose + (findings ? '<ul class="cimf-findings">' + findings + '</ul>' : '')
      + (tiles ? '<div class="cimf-tiles">' + tiles + '</div>' : '')
      + '<div class="cimf-card-actions"><button type="button" class="button-muted" data-cimf-copy><i class="fa-regular fa-copy" aria-hidden="true"></i> Copy</button>'
      + '<button type="button" class="button-muted" data-cimf-regenerate><i class="fa-solid fa-rotate" aria-hidden="true"></i> Regenerate</button></div>';
  }
  async function runCard(operation, body) {
    last = {operation, body}; show('result');
    $('csmsCimfCard').innerHTML = '<p class="cimf-loading">Reading stored records...</p>'; setStatus('');
    try {
      const payload = await request(operation, body);
      renderCard(payload.card);
    } catch (error) {
      if (error.name === 'AbortError') return;
      $('csmsCimfCard').innerHTML = ''; setStatus(error.message, true);
    }
  }
  const runAction = action => runCard('card', {action: ALIASES[profile]?.[action] || action});
  const cardText = () => !card ? '' : [card.title, card.verdict, card.subtitle, card.notice, ...(card.findings || []).map(f => '- [' + (SEVERITY[f.severity] || SEVERITY.review)[0] + ', ' + (SOURCE[f.source] || SOURCE.rule)[0] + '] ' + f.text),
    ...(card.tiles || []).map(t => t.label + ': ' + t.value), 'AI suggestion · Human review required · No records are changed'].filter(Boolean).join('\n');

  /* ---------- open, close, context changes ---------- */
  function openPanel(action, input) {
    if (input) extra = input;
    setOpen(true);
    const next = JSON.stringify(context());
    if (action) { fingerprint = next; loadPanel().then(() => runAction(action)); }
    else if (next !== fingerprint) loadPanel();
    $('csmsCimfClose').focus();
  }
  function close() { controller?.abort(); controller = null; extra = {}; show('home'); setOpen(false); launcher.focus(); }
  function contextChanged() {
    if (!open) { fingerprint = null; return; }
    clearTimeout(panelTimer);
    panelTimer = setTimeout(() => { if (JSON.stringify(context()) !== fingerprint) loadPanel(); }, 250);
  }

  $('csmsCimfActions').addEventListener('click', event => { const b = event.target.closest('[data-cimf-action]'); if (b) runAction(b.dataset.cimfAction); });
  $('csmsCimfSuggestions').addEventListener('click', event => { const b = event.target.closest('[data-cimf-question]'); if (!b) return; $('csmsCimfQuestion').value = b.dataset.cimfQuestion; runCard('typed', {question: b.dataset.cimfQuestion}); });
  $('csmsCimfAsk').addEventListener('submit', event => { event.preventDefault(); const q = $('csmsCimfQuestion').value.trim(); if (q) runCard('typed', {question: q}); });
  $('csmsCimfQuestion').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('csmsCimfAsk').requestSubmit?.(); } });
  $('csmsCimfBack').addEventListener('click', () => { controller?.abort(); card = null; show('home'); setStatus(''); });
  $('csmsCimfCard').addEventListener('click', async event => {
    if (event.target.closest('[data-cimf-regenerate]') && last) runCard(last.operation, {...last.body, regenerate: '1'}); // skips the cached AI answer
    if (event.target.closest('[data-cimf-copy]')) {
      try { await navigator.clipboard.writeText(cardText()); setStatus('Copied.'); } catch (_) { setStatus('Copy is not available in this browser.', true); }
    }
  });
  $('csmsCimfCard').addEventListener('change', event => {
    const select = event.target.closest('[data-cimf-choose]'); if (!select || !last) return;
    extra = {...extra, [select.dataset.cimfChoose]: select.value}; fingerprint = JSON.stringify(context()); runCard(last.operation, last.body);
  });
  launcher.addEventListener('click', () => openPanel()); $('csmsCimfClose').addEventListener('click', close);
  let dragging = false;
  resize.addEventListener('pointerdown', event => { if (innerWidth <= 600) return; dragging = true; resize.setPointerCapture(event.pointerId); event.preventDefault(); });
  resize.addEventListener('pointermove', event => { if (dragging) { width = clamp(innerWidth - event.clientX); size(); } });
  resize.addEventListener('pointerup', () => { dragging = false; persist(); }); resize.addEventListener('pointercancel', () => { dragging = false; });
  resize.addEventListener('keydown', event => { if (event.key === 'ArrowLeft') { width = clamp(width + 32); size(); persist(); event.preventDefault(); } if (event.key === 'ArrowRight') { width = clamp(width - 32); size(); persist(); event.preventDefault(); } });
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  window.addEventListener('resize', () => { width = clamp(width); size(); });
  // The page's own selection changes (pickers, Reset, cascade) refresh the chips and actions; a result card goes back to the list.
  document.addEventListener('csms:context-changed', () => { extra = {}; contextChanged(); });
  document.addEventListener('change', event => { if (!panel.contains(event.target)) { extra = {}; contextChanged(); } });
  document.addEventListener('click', event => {
    if (!panel.contains(event.target) && event.target !== launcher) contextChanged();
    const shortcut = event.target.closest('[data-global-cimf]'); if (shortcut) { event.preventDefault(); openPanel(shortcut.dataset.globalCimf); }
    const review = event.target.closest('[data-cimf-subject]');
    if (review) { $('detailsModal')?.querySelector('.modal-header [data-modal-close]')?.click(); openPanel('chain', {subject_id: review.dataset.cimfSubject}); }
  });
  window.CSMSCIMF = {open: openPanel, close, updateContext: contextChanged};
  if (stored('csms_cimf_state') === 'open') openPanel(); else setOpen(false);
}());
