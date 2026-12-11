(function () {
  'use strict';
  // Program / Curriculum / Version picker (UI_Decisions D2). Three select-like fields with the label above, each
  // opening a searchable panel (the pattern of js/csms-program-picker.js: search box, grouped options, keyboard,
  // ARIA combobox). The page's own autocomplete cascade stays underneath as the engine: this script reads its level
  // definitions (search / format / getId) and selects through its selectors, so every page keeps its own
  // permission-checked lookups, its onChange handlers and its IDs. The original inputs stay in the DOM, hidden.
  // Choosing a program opens Curriculum, then Version; a list with a single option is picked for the user.

  const ROOTS = '.mapping-context-bar, .pr-selectors, .grade-weighting-context-card';
  const LEVELS = 3;
  const NAMES = ['Program / Strand', 'Curriculum', 'Version'];
  const PLACEHOLDERS = ['Choose program or strand', 'Choose curriculum', 'Choose version'];
  // Version status: ONE chip beside "Change" in the summary (never inside the picker's lists or fields).
  // Derived from curriculum_versions.status + review_status with the Subject Master's precedence
  // (SubjectRepository::bucketSql(), DashboardShaper::pipelineBucket()): archived > approved > in review > returned > active > draft.
  // References come first: the imported CHED sample (record_source set) and a team version classified as reference (version_role).
  // [label, chip class]: the classes and labels of the Subject Master's STATUS_CHIPS (legacy profile; no page with this bar is Bootstrap).
  const VERSION_CHIP = {
    ched_reference: ['Reference - CHED sample', 'csms-chip--reference'],
    reference: ['Reference', 'csms-chip--reference'],
    archived: ['Archived', 'csms-chip--archived'],
    approved: ['Approved', 'csms-chip--approved'],
    in_review: ['In review', 'csms-chip--under_review'],
    returned: ['Returned', 'csms-chip--returned'],
    active: ['Active', 'csms-chip--active'],
    draft: ['Draft', 'csms-chip--draft']
  };
  const STATUS_ORDER = { active: 0, draft: 1 };
  const HINT = 'Choose a curriculum version to begin';
  // Acad Faculty (shared/topbar.php sets data-read-scope="restricted") sees approved BCP versions only. When the chosen curriculum has
  // none, the bar says so under itself, on every page, and selects nothing else.
  const RESTRICTED = ((document.currentScript || {}).dataset || {}).readScope === 'restricted';
  const NO_APPROVED = 'No approved curriculum yet.';
  const NO_APPROVED_LINE = 'Approved curricula appear here once the Academic Office approves them.';
  let uid = 0;

  // Selection events can arrive before the picker is built (this script loads first): keep them and replay.
  const log = [];
  const listeners = [];
  document.addEventListener('csms:curriculum-context-selection', function (event) {
    const detail = event.detail || {};
    log.push(detail);
    listeners.forEach(function (listener) { listener(detail); });
  });
  const details = [];
  let domReady = document.readyState !== 'loading';
  document.addEventListener('csms:curriculum-context-cascade-ready', function (event) {
    if (event.detail && Array.isArray(event.detail.levels)) details.push(event.detail);
    flush();
  });
  document.addEventListener('DOMContentLoaded', function () { domReady = true; flush(); });
  function flush() {
    if (!domReady) return;
    details.splice(0).forEach(build);
  }

  const isShs = function (item) {
    const type = String((item && item.program_type) || '').toLowerCase();
    return type.indexOf('senior') !== -1 || type === 'shs' || type.indexOf('strand') !== -1;
  };
  const parts = function (index, item) {
    return window.CSMSWorkingContext && window.CSMSWorkingContext.parts ? window.CSMSWorkingContext.parts(index, item) : { code: '', name: '', status: '', year: '' };
  };
  const esc = function (text) { return String(text).replace(/[&<>"]/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]; }); };

  // The one status of a version (a VERSION_CHIP key), from the record's own fields only: nothing about the viewer, the page,
  // the program or the version id is read, so every role and every page shows the same status for the same version.
  function versionStatus(record) {
    const lower = function (key) { return String((record && record[key]) || '').toLowerCase(); };
    if (lower('record_source')) return 'ched_reference';
    if (lower('version_role') === 'reference') return 'reference';
    const status = lower('status');
    const review = lower('review_status');
    if (status === 'archived') return 'archived';
    if (review === 'approved') return 'approved';
    if (review === 'under_review') return 'in_review';
    if (review === 'returned') return 'returned';
    if (status === 'active') return 'active';
    return 'draft';
  }

  // The same status and chip for any version record on any page (e.g. a version list in a dialog): { status, review_status, version_role,
  // record_source } in, one key / one chip out. Read-only; the context bar itself uses versionStatus below.
  window.CSMSVersionStatus = {
    key: versionStatus,
    chip: function (record) {
      const entry = VERSION_CHIP[versionStatus(record)] || VERSION_CHIP.draft;
      return '<span class="csms-chip ' + entry[1] + '">' + esc(entry[0]) + '</span>';
    }
  };

  // The status chip for one version, from data only (no page, program or version is treated specially). A page that changes
  // a version's status (submit, approve, return) reports the new values with 'csms:context-version-status' so the chip
  // follows without a reload: detail { id, status, review_status, version_role, record_source }.
  const fresh = {};
  const repaints = [];
  document.addEventListener('csms:context-version-status', function (event) {
    const detail = event.detail || {};
    if (detail.id === undefined || detail.id === null || String(detail.id) === '') return;
    fresh[String(detail.id)] = detail;
    repaints.forEach(function (repaint) { repaint(); });
  });
  // The selected version's status key ('' when unknown), with a page's live values and the saved context applied.
  function versionKey(item) {
    if (!item) return '';
    const id = String(item.id);
    const record = Object.assign({}, item, fresh[id] || {});
    if (!['status', 'review_status', 'version_role', 'record_source'].some(function (key) { return record[key]; })) {
      // Selected silently with no record fields: the saved context keeps the status it read (parts(): 'reference' = CHED sample).
      const known = window.CSMSWorkingContext && window.CSMSWorkingContext.current().version;
      if (!known || known.id !== id || !known.status) return '';
      // The saved review state too, so a directly approved version still reads Approved (not Draft / Active) here.
      if (known.status === 'reference') record.record_source = 'saved'; else { record.status = known.status; record.review_status = known.review || ''; }
    }
    return versionStatus(record);
  }
  function versionChips(item) {
    const key = versionKey(item);
    if (!key) return '';
    const chip = VERSION_CHIP[key];
    return '<span class="csms-chip ' + chip[1] + '">' + esc(chip[0]) + '</span>';
  }

  function build(detail) {
    const levels = detail.levels.slice(0, LEVELS);
    const selectors = detail.selectors.slice(0, LEVELS);
    if (levels.length < LEVELS || !levels[0].input || !levels[0].input.closest) return;
    const root = levels[0].input.closest(ROOTS);
    if (!root || root.classList.contains('csms-ctx-root')) return;
    const id = 'csmsCtx' + (++uid);
    const items = [null, null, null];
    let advanceToken = 0;
    let lastStateKey = null;
    let openIndex = -1;

    // ---- hide the original controls (kept in the DOM: pages and the cascade read them) ----
    root.classList.add('csms-ctx-root');
    const boxes = [...root.querySelectorAll('.record-autocomplete')].slice(0, LEVELS);
    boxes.forEach(function (box) { box.parentElement.classList.add('csms-hidden-field'); });
    root.querySelectorAll('[class*="separator"], [class*="context-arrow"]').forEach(function (node) { node.classList.add('csms-hidden-field'); });
    const row = boxes[0] && boxes[0].parentElement.parentElement;
    if (row && row !== root) row.classList.add('csms-hidden-field');

    // ---- build the picker ----
    const ui = document.createElement('div');
    ui.className = 'csms-ctx';
    ui.setAttribute('role', 'group');
    ui.setAttribute('aria-label', 'Curriculum context');
    const fields = [];
    NAMES.forEach(function (name, index) {
      if (index) ui.insertAdjacentHTML('beforeend', '<span class="csms-ctx-sep" aria-hidden="true">›</span>');
      const field = document.createElement('div');
      field.className = 'csms-ctx-field';
      field.innerHTML =
        '<span class="csms-ctx-label" id="' + id + 'L' + index + '">' + name + '</span>' +
        '<button type="button" class="csms-ctx-trigger" id="' + id + 'T' + index + '" aria-haspopup="listbox" aria-expanded="false" aria-controls="' + id + 'P' + index + '" aria-labelledby="' + id + 'L' + index + ' ' + id + 'T' + index + '">' +
          '<span class="csms-ctx-value"></span><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>' +
        '<div class="csms-ctx-panel" id="' + id + 'P' + index + '" hidden>' +
          '<input type="search" class="csms-ctx-search" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="' + id + 'O' + index + '" autocomplete="off" placeholder="Search ' + name.toLowerCase() + '" aria-label="Search ' + name.toLowerCase() + '">' +
          '<p class="csms-ctx-count" aria-live="polite"></p>' +
          '<div class="csms-ctx-options" id="' + id + 'O' + index + '" role="listbox" aria-labelledby="' + id + 'L' + index + '"></div>' +
          '<div class="csms-ctx-footer" hidden><button type="button" class="csms-ctx-footer-btn"></button></div>' +
        '</div>';
      ui.appendChild(field);
      fields.push({
        field: field,
        label: field.querySelector('.csms-ctx-label'),
        trigger: field.querySelector('.csms-ctx-trigger'),
        value: field.querySelector('.csms-ctx-value'),
        panel: field.querySelector('.csms-ctx-panel'),
        search: field.querySelector('.csms-ctx-search'),
        count: field.querySelector('.csms-ctx-count'),
        list: field.querySelector('.csms-ctx-options'),
        footer: field.querySelector('.csms-ctx-footer'),
        footerButton: field.querySelector('.csms-ctx-footer-btn'),
        shown: [],
        active: -1,
        seq: 0,
        timer: 0
      });
    });
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'csms-ctx-reset';
    reset.textContent = 'Reset';
    reset.hidden = true;
    ui.appendChild(reset);
    const hint = document.createElement('span');
    hint.className = 'csms-ctx-hint';
    hint.textContent = HINT;
    ui.appendChild(hint);
    // Phase 2 (UI_Decisions D2): once all three are chosen the fields fold into a read-only summary.
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'csms-ctx-link csms-ctx-done';
    done.textContent = 'Done';
    done.hidden = true;
    ui.appendChild(done);
    const summary = document.createElement('div');
    summary.className = 'csms-ctx-summary';
    summary.hidden = true;
    ui.appendChild(summary);
    let editing = false;
    let summaryHtml = '';
    const emptyNote = document.createElement('div');
    emptyNote.className = 'csms-ctx-empty-note';
    emptyNote.setAttribute('role', 'status');
    emptyNote.hidden = true;
    const emptyTitle = document.createElement('strong'); emptyTitle.textContent = NO_APPROVED;
    const emptyLine = document.createElement('span'); emptyLine.textContent = NO_APPROVED_LINE;
    emptyNote.append(emptyTitle, emptyLine);
    // The note first, then the bar in front of it: the bar stays the root's first child and the note sits right under it.
    root.insertBefore(emptyNote, root.firstChild);
    root.insertBefore(ui, root.firstChild);
    let emptyKey = '';
    // Restricted readers only: a chosen curriculum with no version in scope shows the note (one lookup per curriculum).
    function checkNoApproved() {
      if (!RESTRICTED) return;
      const key = selectors[1].hasSelection() && !selectors[2].hasSelection() ? (itemId(1, items[1]) || String(selectors[1].getSelectedLabel() || 'selected')) : '';
      if (key === emptyKey) return;
      emptyKey = key;
      emptyNote.hidden = true;
      if (!key) return;
      Promise.resolve(levels[2].search('')).then(function (list) {
        if (emptyKey !== key) return;
        emptyNote.hidden = !(Array.isArray(list) && list.length === 0);
        hint.hidden = selectors[2].hasSelection() || !emptyNote.hidden;
      }).catch(function () { /* the picker reports lookup errors itself */ });
    }

    // ---- state shown in the fields ----
    function selectedLabel(index) {
      const item = items[index];
      if (item) {
        const p = parts(index, item);
        const label = index < 2 ? [p.code, p.name].filter(Boolean).join(' · ') : p.code;
        if (label) return label;
        const shown = levels[index].format ? levels[index].format(item) : null;
        if (shown && (shown.label || typeof shown === 'string')) return String(shown.label || shown);
      }
      // Selected silently by a page (no item known): use what the engine shows.
      return selectors[index].hasSelection() ? String(selectors[index].getSelectedLabel() || '') : '';
    }
    // First label by level: Strand for Senior High, Program for college, Program / Strand while nothing is chosen.
    function firstLabel() { return items[0] ? (isShs(items[0]) ? 'Strand' : 'Program') : NAMES[0]; }
    function render() {
      fields[0].label.textContent = firstLabel();
      fields.forEach(function (entry, index) {
        const label = selectedLabel(index);
        entry.value.textContent = label || PLACEHOLDERS[index];
        entry.trigger.title = label || '';
        entry.field.classList.toggle('is-empty', !label);
        const blocked = index === 0 ? Boolean(levels[0].input.disabled) : !selectors[index - 1].hasSelection();
        entry.trigger.disabled = blocked;
        entry.field.classList.toggle('is-disabled', blocked);
      });
      const any = selectors.some(function (selector) { return selector.hasSelection(); });
      const complete = selectors[2].hasSelection();
      const collapsed = complete && !editing;
      // The page's access chip (js/csms-access-chip.js) follows the selected version's status; told only when it changes.
      const stateKey = complete ? versionKey(items[2]) : '';
      if (stateKey !== lastStateKey) { lastStateKey = stateKey; document.dispatchEvent(new CustomEvent('csms:context-version-state', { detail: { key: stateKey } })); }
      ui.classList.toggle('is-summary', collapsed);
      checkNoApproved();
      reset.hidden = !any || collapsed;
      hint.hidden = complete || !emptyNote.hidden;
      done.hidden = !(complete && editing);
      summary.hidden = !collapsed;
      if (collapsed) {
        // Bold value is the record's code; the full name is the tooltip.
        const cell = function (name, index) { const full = selectedLabel(index); const code = items[index] ? parts(index, items[index]).code : ''; const value = code || full.split(' · ')[0]; return '<div class="csms-ctx-sum-item"><span class="csms-ctx-sum-label">' + name + '</span><strong class="csms-ctx-sum-value" title="' + esc(full) + '"><span>' + esc(value) + '</span></strong></div>'; };
        // The same summary on every page and for every version: the status chips sit right after "Change" (one path, data only).
        const chips = versionChips(items[2]);
        const html = cell(firstLabel().toUpperCase(), 0) + '<span class="csms-ctx-sum-sep" aria-hidden="true">/</span>' + cell('CURRICULUM', 1) +
          '<span class="csms-ctx-sum-sep" aria-hidden="true">/</span>' + cell('VERSION', 2) +
          '<span class="csms-ctx-sum-end"><button type="button" class="csms-ctx-link csms-ctx-change">Change</button>' +
          (chips ? '<span class="csms-ctx-status" role="group" aria-label="Version status">' + chips + '</span>' : '') + '</span>';
        if (html !== summaryHtml) { summary.innerHTML = html; summaryHtml = html; }   // unchanged: keep the nodes (and focus)
      }
    }
    function onSelection(change) {
      const index = Number(change.index);
      if (!(index >= 0 && index < LEVELS)) return;
      if (change.action === 'clear' || !change.item) {
        for (let i = index; i < LEVELS; i += 1) items[i] = null;
      } else {
        if (index === 2) editing = false;
        items[index] = change.item;
        for (let i = index + 1; i < LEVELS; i += 1) items[i] = null;
      }
      render();
    }
    listeners.push(onSelection);
    log.forEach(onSelection);
    document.addEventListener('csms:context-changed', render);   // also reflects silent changes made by a page
    repaints.push(render);                                       // a page reported a version's live status

    // ---- options ----
    function optionRows(index, list, query) {
      const rows = [];
      const level = levels[index];
      const entries = Array.isArray(list) ? list.slice() : [];
      const format = function (item) {
        const shown = level.format ? level.format(item) : { label: String(item.label || '') };
        return typeof shown === 'string' ? { label: shown } : shown;
      };
      if (index === 0 && !query) {
        const recent = window.CSMSWorkingContext ? window.CSMSWorkingContext.recent() : [];
        if (recent.length) {
          rows.push({ heading: 'Recent' });
          recent.forEach(function (context) {
            rows.push({ kind: 'recent', context: context, code: [context.program.code, context.curriculum.code, context.version.code].filter(Boolean).join(' / ') });
          });
        }
      }
      if (index === 0) {
        const groups = [['College programs', []], ['Senior High School strands', []]];
        entries.forEach(function (item) { groups[isShs(item) ? 1 : 0][1].push(item); });
        groups.forEach(function (group) {
          if (!group[1].length) return;
          rows.push({ heading: group[0] });
          group[1].forEach(function (item) { const p = parts(0, item); const f = format(item); rows.push({ kind: 'item', item: item, code: p.code || f.code || f.label || '', name: p.name || f.title || '' }); });
        });
      } else if (index === 1) {
        entries.forEach(function (item) { const p = parts(1, item); const f = format(item); rows.push({ kind: 'item', item: item, code: p.code || f.code || f.label || '', name: p.name || f.title || '' }); });
      } else {
        // Acad Faculty: archived (approved) versions always after the current ones; other roles keep the status order alone.
        const late = function (item) { return RESTRICTED && parts(2, item).status === 'archived' ? 1 : 0; };
        entries.sort(function (a, b) { return (late(a) - late(b)) || ((STATUS_ORDER[parts(2, a).status] ?? 2) - (STATUS_ORDER[parts(2, b).status] ?? 2)); });
        entries.forEach(function (item) {
          const p = parts(2, item);
          const f = format(item);
          // Acad Faculty: an approved version that is now archived stays readable, listed after the current ones (sort above) with
          // the grey Archived chip. Other roles keep status-free rows (UI_Decisions D2).
          rows.push({ kind: 'item', item: item, code: p.code || f.code || f.label || '', name: p.year, archived: RESTRICTED && p.status === 'archived' });
        });
      }
      return rows;
    }
    // The current selection of a level, as an id ('' when none): its row is marked (check icon, aria-selected="true") and the
    // keyboard highlight starts there when the list opens.
    function itemId(index, item) {
      if (!item) return '';
      const level = levels[index];
      return String(level && typeof level.getId === 'function' ? level.getId(item) : (item.id ?? ''));
    }
    function paint(index, rows, query, error) {
      const entry = fields[index];
      const current = selectors[index].hasSelection() ? itemId(index, items[index]) : '';
      entry.selected = -1;
      entry.list.replaceChildren();
      entry.shown = [];
      entry.active = -1;
      entry.search.removeAttribute('aria-activedescendant');
      let found = 0;
      if (error) {
        const p = document.createElement('p');
        p.className = 'csms-ctx-state';
        p.setAttribute('role', 'alert');
        p.textContent = 'Could not load the list.';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'csms-ctx-link';
        retry.textContent = 'Retry';
        retry.addEventListener('click', function () { load(index, query); });
        p.append(' ', retry);
        entry.list.appendChild(p);
        entry.count.textContent = '';
        return;
      }
      rows.forEach(function (row) {
        if (row.heading) {
          const h = document.createElement('div');
          h.className = 'csms-ctx-group';
          h.setAttribute('role', 'presentation');
          h.textContent = row.heading;
          entry.list.appendChild(h);
          return;
        }
        const el = document.createElement('div');
        el.className = 'csms-ctx-option' + (row.kind === 'recent' ? ' is-recent' : '');
        el.id = id + 'Opt' + index + '_' + entry.shown.length;
        el.setAttribute('role', 'option');
        const isSelected = row.kind === 'item' && current !== '' && itemId(index, row.item) === current;
        el.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        el.dataset.index = String(entry.shown.length);
        if (isSelected) { el.classList.add('is-selected'); entry.selected = entry.shown.length; }
        const code = document.createElement('strong');
        code.textContent = row.code;
        el.appendChild(code);
        if (row.archived) { const chip = document.createElement('span'); chip.className = 'csms-chip ' + VERSION_CHIP.archived[1]; chip.textContent = VERSION_CHIP.archived[0]; el.appendChild(chip); }
        if (row.name) { const span = document.createElement('span'); span.textContent = row.name; el.appendChild(span); }
        if (isSelected) { const check = document.createElement('i'); check.className = 'fa-solid fa-check csms-ctx-check'; check.setAttribute('aria-hidden', 'true'); el.appendChild(check); }
        entry.list.appendChild(el);
        entry.shown.push(row);
        if (row.kind === 'item') found += 1;
      });
      entry.count.textContent = found === 1 ? '1 result' : found + ' results';
      if (!found) {
        const p = document.createElement('p');
        p.className = 'csms-ctx-state';
        p.textContent = query ? "No " + NAMES[index].toLowerCase() + " matches '" + query + "'." :
          (levels[index].emptyListText || (index === 0 ? 'No programs are available.' : index === 1 ? 'No curricula for this program yet.' : RESTRICTED ? NO_APPROVED : 'No versions for this curriculum yet.'));
        entry.list.appendChild(p);
      }
    }
    async function load(index, query, preloaded) {
      const entry = fields[index];
      const seq = ++entry.seq;
      entry.loading = true;
      entry.count.textContent = 'Loading…';
      let list;
      try { list = preloaded || await levels[index].search(query); }
      catch (error) { if (seq === entry.seq) { entry.loading = false; paint(index, [], query, true); } return; }
      if (seq !== entry.seq) return;
      entry.loading = false;
      paint(index, optionRows(index, list, query), query, false);
      fit(entry);
    }

    // ---- open / close ----
    // The panel sizes to its content (CSS); this only slides it left when it would pass the right edge of the window.
    function fit(entry) {
      entry.panel.style.left = '';
      if (entry.panel.hidden) return;
      const margin = 12;
      const view = document.documentElement.clientWidth || window.innerWidth;
      const rect = entry.panel.getBoundingClientRect();
      let shift = 0;
      if (rect.right > view - margin) shift = view - margin - rect.right;
      if (rect.left + shift < margin) shift = margin - rect.left;
      if (shift) entry.panel.style.left = Math.round(shift) + 'px';
    }
    window.addEventListener('resize', function () { if (openIndex >= 0) fit(fields[openIndex]); });
    function setActive(index, i, none) {
      const entry = fields[index];
      if (entry.active >= 0) {
        const prev = document.getElementById(id + 'Opt' + index + '_' + entry.active);
        if (prev) prev.classList.remove('active');
      }
      entry.active = entry.shown.length && !none ? (i + entry.shown.length) % entry.shown.length : -1;
      if (entry.active < 0) { entry.search.removeAttribute('aria-activedescendant'); return; }
      const el = document.getElementById(id + 'Opt' + index + '_' + entry.active);
      if (!el) return;
      el.classList.add('active');
      entry.search.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    }
    // Arrow keys: the list's foot action, when there is one, is the stop after the last option and before the first. It takes the real
    // focus (it is a button outside the listbox), so Enter runs it. Not while the list loads: a quick ArrowDown + Enter must not reach it.
    function move(index, step) {
      const entry = fields[index];
      const next = entry.active + step;
      if (!entry.footer.hidden && !entry.loading && (next < 0 || next >= entry.shown.length)) { setActive(index, -1, true); entry.footerButton.focus(); return; }
      setActive(index, entry.active < 0 && step < 0 ? entry.shown.length - 1 : next);
    }
    function closeAll(focusTrigger) {
      fields.forEach(function (entry, index) {
        if (entry.panel.hidden) return;
        entry.panel.hidden = true;
        entry.trigger.setAttribute('aria-expanded', 'false');
        if (focusTrigger && index === openIndex) entry.trigger.focus();
      });
      openIndex = -1;
    }
    function open(index, preloaded) {
      if (fields[index].trigger.disabled) return;
      closeAll(false);
      openIndex = index;
      const entry = fields[index];
      entry.panel.hidden = false;
      entry.trigger.setAttribute('aria-expanded', 'true');
      entry.search.value = '';
      // A page may attach one action to the foot of a list (levels[i].footer = { label, onClick }), e.g. "+ New version". It sits under the
      // scrolling options, so it stays visible while the list scrolls or is filtered.
      const footer = levels[index].footer;
      entry.footer.hidden = !(footer && footer.label);
      if (footer && footer.label) entry.footerButton.textContent = footer.label;
      fit(entry);
      // The highlight starts on the current selection (scrolled into view), else on the first row.
      load(index, '', preloaded).then(function () { if (entry.shown.length) setActive(index, entry.selected >= 0 ? entry.selected : 0); });
      entry.search.focus();
    }

    // ---- choosing ----
    async function advance(index) {
      if (index >= LEVELS - 1) { fields[index].trigger.focus(); return; }
      const my = ++advanceToken;
      const next = index + 1;
      let list = null;
      try { list = await levels[next].search(''); } catch (error) { list = null; }
      if (my !== advanceToken) return;                       // the user chose something else meanwhile
      if (Array.isArray(list) && list.length === 1) { choose(next, { kind: 'item', item: list[0] }); return; }
      // An empty list the page explains itself (levels[i].pageShowsEmpty) is not opened over that message.
      if (Array.isArray(list) && !list.length && levels[next].pageShowsEmpty) { fields[next].trigger.focus(); return; }
      open(next, Array.isArray(list) ? list : undefined);
    }
    async function choose(index, row) {
      closeAll(false);
      if (row.kind === 'recent') {
        advanceToken += 1;
        const ok = await window.CSMSWorkingContext.apply(row.context);
        if (!ok) {
          window.CSMSWorkingContext.forget(row.context.version.id);
          hint.hidden = false;
          hint.textContent = 'That recent context is no longer available.';
          setTimeout(function () { hint.textContent = HINT; hint.hidden = selectors[2].hasSelection(); }, 4000);
          fields[0].trigger.focus();
        } else {
          fields[2].trigger.focus();
        }
        return;
      }
      selectors[index].setSelected(row.item);                // the engine clears the levels below it and tells the page
      await advance(index);
    }

    // ---- events ----
    fields.forEach(function (entry, index) {
      entry.trigger.addEventListener('click', function () { if (entry.panel.hidden) open(index); else closeAll(true); });
      entry.trigger.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(index); }
      });
      entry.search.addEventListener('input', function () {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(function () { load(index, entry.search.value.trim()).then(function () { if (entry.shown.length) setActive(index, 0); }); }, 200);
      });
      entry.search.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown') { event.preventDefault(); move(index, 1); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); move(index, -1); }
        else if (event.key === 'Home') { event.preventDefault(); setActive(index, 0); }
        else if (event.key === 'End') { event.preventDefault(); setActive(index, entry.shown.length - 1); }
        else if (event.key === 'Enter') { event.preventDefault(); if (entry.active >= 0) choose(index, entry.shown[entry.active]); }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeAll(true); }
        else if (event.key === 'Tab') { if (event.shiftKey || entry.footer.hidden) closeAll(false); }
      });
      entry.footerButton.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeAll(true); }
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); entry.search.focus(); setActive(index, event.key === 'ArrowDown' ? 0 : entry.shown.length - 1); }
        else if (event.key === 'Tab' && !event.shiftKey) closeAll(false);
        else if (event.key === 'Tab' && event.shiftKey) { event.preventDefault(); entry.search.focus(); }
      });
      entry.footerButton.addEventListener('click', function () {
        const footer = levels[index].footer;
        closeAll(true);                                      // a dialog it opens gives the focus back to this field
        if (footer && typeof footer.onClick === 'function') footer.onClick();
      });
      entry.list.addEventListener('mouseover', function (event) {
        const option = event.target.closest('[role="option"]');
        if (option && Number(option.dataset.index) !== entry.active) setActive(index, Number(option.dataset.index));
      });
      entry.list.addEventListener('mousedown', function (event) { if (event.target.closest('[role="option"]')) event.preventDefault(); });
      entry.list.addEventListener('click', function (event) {
        const option = event.target.closest('[role="option"]');
        if (option) choose(index, entry.shown[Number(option.dataset.index)]);
      });
    });
    summary.addEventListener('click', function (event) {
      if (!event.target.closest('.csms-ctx-change')) return;
      editing = true;
      render();
      fields[0].trigger.focus();
    });
    done.addEventListener('click', function () { editing = false; closeAll(false); render(); const change = summary.querySelector('.csms-ctx-change'); if (change) change.focus(); });
    reset.addEventListener('click', function () { advanceToken += 1; closeAll(false); selectors[0].clear(); fields[0].trigger.focus(); });
    document.addEventListener('click', function (event) { if (!ui.contains(event.target)) closeAll(false); });
    render();
  }
}());
