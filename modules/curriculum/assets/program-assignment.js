(function () {
    'use strict';
    // Academic Strand/Course Assignment: one program-first page under the shared Program / Curriculum / Version context bar.
    // Assign / Unassign are PROGRAM-level. The selected curriculum version only decides the year / semester groups and the Placed counts.
    const ui = window.CurriculumUI, root = document.getElementById('programAssignmentWorkspace');
    if (!ui || !root) return;
    const $ = id => document.getElementById(id), esc = ui.escapeHtml;
    const api = root.dataset.assignmentApi, builderPage = root.dataset.builderPage, manage = root.dataset.canManage === '1';
    const FILTERS = ['assigned', 'placed', 'placed_not_assigned', 'assigned_not_placed'];
    const state = { context: null, records: [], total: 0, assigned: 0, filter: '', selected: [], request: 0, rowsRequest: 0, timer: null, panelLocked: false };
    const placementView = window.CurriculumPlacementView;
    const dialogs = { reconcile: manage ? ui.createModal($('reconcileModal')) : null, assign: manage ? ui.createModal($('assignModal')) : null, details: ui.createModal($('detailsModal'), { restoreFocus: () => usageRow() }) };

    const inactiveTag = r => r.status && r.status !== 'active' ? ' · Inactive' : '';
    const programLabel = r => `${r.program_code} — ${r.program_name}`;
    const subjectLabel = r => `${r.subject_code} — ${r.subject_title}`;
    const termText = p => [p.year_level, p.semester].filter(Boolean).join(' · ') || 'Term not specified';

    // ---- Shared context bar (same engine and lookups as Electives Manager; the selection is shared through js/curriculum-context.js) ----
    const cascade = ui.createCascadingAutocomplete({ levels: ['program', 'curriculum', 'version'].map((key, index) => ({
        input: $(key + 'Search'), valueInput: $(key + 'Id'), list: $(key + 'Options'), minimumLength: 0, showSuggestionsOnFocus: true, showSuggestionsOnEnable: true,
        placeholder: index === 0 ? 'Search program code or name' : 'Search ' + key, disabledPlaceholder: index === 1 ? 'Choose program first' : 'Choose curriculum first',
        search: async query => (await ui.fetchJson(api, { action: 'context_options', level: key, ...ctx(), search: query })).options,
        format: item => ({ label: [item.code, item.title].filter(Boolean).join(' — '), code: item.code, title: item.title || '' })
    })), onChange: () => scheduleLoad() });
    function ctx() {
        const out = {};
        [['program_id', 0], ['curriculum_id', 1]].forEach(([key, i]) => { const id = cascade?.get(i)?.getSelectedId?.(); if (id) out[key] = id; });
        return out;
    }
    const programId = () => cascade.get(0).getSelectedId() || '';
    const versionId = () => cascade.get(2).getSelectedId() || '';

    // ---- Why an action is blocked: shown beside the button and as a toast when the action is still attempted ----
    const assignBlockReason = () => {
        if (!manage) return 'You do not have permission to assign.';
        if (!state.context) return 'Select a program first.';
        if (state.context.version_reference) return 'The CHED reference sample is read-only. Select a BCP version to assign subjects.';
        if (state.context.status !== 'active') return 'Inactive programs cannot receive new assignments.';
        return '';
    };
    function syncAssignState() {
        const button = $('assignButton'), info = $('assignReason');
        if (!button) return;
        const reason = assignBlockReason();
        button.disabled = reason !== '';
        if (info) { info.hidden = reason === ''; $('assignReasonTip').textContent = reason; }
    }

    let assignPicker = null;
    if (manage) {
        assignPicker = ui.createAutocomplete({ input: $('assignSearch'), valueInput: $('assignId'), list: $('assignOptions'), minimumLength: 0, maxSuggestions: 3, showSuggestionsOnFocus: true,
            // available=1: the server returns only active subjects that are not yet assigned to this program.
            search: async q => (await ui.fetchJson(api, { action: 'search', type: 'subject', search: q, context_type: 'program', context_id: programId(), available: '1' })).records.filter(r => !state.selected.some(x => Number(x.id) === Number(r.id))),
            getId: r => r.id, format: r => ({ label: subjectLabel(r), code: r.subject_code, title: r.subject_title, meta: `${r.units} units` }),
            onSelect: r => { if (!state.selected.some(x => Number(x.id) === Number(r.id))) state.selected.push(r); renderSelected(); assignPicker.clear(false); $('assignSearch').focus(); },
            onClear: () => {}, errorText: 'Matching subjects could not be loaded.' });
    }

    // Only the filter lives in the address here; program_id, curriculum_id and version_id are kept by the shared context script.
    function syncUrl() {
        const url = new URL(window.location.href);
        if (state.filter) url.searchParams.set('filter', state.filter); else url.searchParams.delete('filter');
        window.history.replaceState(window.history.state, '', url);
    }

    // ---- Rendering ----
    const chip = (kind, text) => `<span class="csms-chip csms-chip--${kind}">${esc(text)}</span>`;
    // A subject row's chip: the shared "Reference only" chip for a CHED sample copy (CurriculumUI.subjectReferenceChip), else Inactive
    // for a BCP subject that is not active, else none.
    const subjectChip = s => { const ref = ui.subjectReferenceChip(s); return ref ? ' ' + ref : s.status !== 'active' ? ' ' + chip('inactive', 'Inactive') : ''; };
    function showPanel(panel) { // 'loading' | 'empty' | 'noPrograms' | 'none' | 'list'
        $('assignLoading').hidden = panel !== 'loading';
        $('assignEmpty').hidden = panel !== 'empty';
        $('assignNoPrograms').hidden = panel !== 'noPrograms';
        $('assignNoSubjects').hidden = panel !== 'none';
        $('assignmentList').hidden = panel !== 'list';
    }
    // "Assign placed subjects" (for placements made before placing assigned automatically): shown only while N > 0, with N in the label;
    // a disabled button says why.
    const reconcileBlockReason = () => {
        const r = state.context;
        if (!manage) return 'You do not have permission to assign.';
        if (!r) return 'Select a program first.';
        if (r.version_reference) return 'Not available for the CHED reference sample. Its placed courses are shown read-only.';
        if (!r.version_id) return 'Select a curriculum version to see the subjects placed in it.';
        if (r.status !== 'active') return 'Inactive programs cannot receive new assignments.';
        if (r.assignable_count === 0) return r.placed_not_assigned > 0 ? 'The placed subjects that are not assigned are all inactive, and inactive subjects are never assigned.' : 'Every subject placed in this version is already assigned.';
        return '';
    };
    function syncReconcileState() {
        const button = $('reconcileButton'); if (!button) return;
        const reason = reconcileBlockReason(), n = state.context?.version_id && !state.context.version_reference ? state.context.assignable_count : 0;
        button.textContent = n ? `Assign ${n} placed subject${n === 1 ? '' : 's'}` : 'Assign placed subjects';
        button.disabled = reason !== '';
        button.closest('.assignment-reconcile').hidden = !n;
        $('reconcileReason').hidden = reason === ''; $('reconcileReasonTip').textContent = reason;
    }
    const syncFilterSelect = () => { $('coverageFilter').value = state.filter; };
    // ---- Groups: the Curriculum Builder Plan tab's year blocks (CurriculumPlacementView.renderYears, .builder-year* / .builder-term* in
    // css/csms-components.css): per year, 1st and 2nd Semester side by side (stacked below 1100px), an empty one "No subjects", any
    // other term full width below. A subject is placed once per version. "Not placed in this version" is a full-width block last. ----
    const rowMarkup = r => `<tr class="csms-row-click" tabindex="0" data-row="${r.subject_id}" aria-haspopup="dialog" aria-label="${esc(r.subject_code)} ${esc(r.subject_title)}: where used">`
        + `<td class="csms-ctable__code csms-code-cell">${ui.codeHtml(r.subject_code)}</td><td>${esc(r.subject_title)}${subjectChip({ status: r.subject_status, record_source: r.record_source })}</td>`
        + `<td class="csms-ctable__num">${esc(r.units)}</td><td>${r.assigned ? chip('approved', 'Assigned') : chip('warning', 'Not assigned')}</td></tr>`;
    const rowsTable = rows => '<div class="csms-table-scroll"><table class="csms-ctable assignment-table"><colgroup><col class="assignment-col-code"><col><col class="assignment-col-units"><col class="assignment-col-state"></colgroup>'
        + '<thead><tr><th scope="col" class="csms-ctable__code">Code</th><th scope="col">Title</th><th scope="col" class="csms-ctable__num">Units</th><th scope="col">Assignment</th></tr></thead>'
        + `<tbody>${rows.map(rowMarkup).join('')}</tbody></table></div>`;
    // Grouped by placement in the selected version: the shared CurriculumPlacementView.renderVersionGroups (Builder year blocks).
    const groupsMarkup = records => placementView.renderVersionGroups(records, { placement: r => r.placements[0] || null, id: r => r.subject_id, table: rowsTable });
    function renderRows() {
        $('assignmentGroups').innerHTML = groupsMarkup(state.records);
        $('assignmentGroups').hidden = state.records.length === 0;
        $('assignNoMatch').hidden = state.records.length !== 0;
        // Totals of the whole filtered result, counted by the server.
        $('assignmentCount').innerHTML = `<strong>${state.total}</strong> record${state.total === 1 ? '' : 's'} · <strong>${state.assigned}</strong> assigned · <strong>${state.total - state.assigned}</strong> not assigned`;
    }
    const hasSubjects = () => state.context && (state.context.assigned_count + state.context.placed_not_assigned) > 0;

    // ---- Loading: the context bar changes in bursts (program, curriculum, version), so wait for it to settle ----
    function scheduleLoad() {
        clearTimeout(state.timer);
        state.timer = setTimeout(loadContext, 250);
    }
    async function loadContext() {
        const ticket = ++state.request, id = programId(), version = versionId();
        if (!id) {
            state.context = null; state.records = []; syncReconcileState(); syncAssignState(); $('cimfReviewButton').disabled = true; showPanel('empty'); return;
        }
        try {
            const record = (await ui.fetchJson(api, { action: 'context', type: 'program', id, ...(version ? { version_id: version } : {}) })).record;
            if (ticket !== state.request) return;
            state.context = record; window.CSMSReference?.mark(Boolean(record.version_reference)); syncReconcileState(); syncAssignState(); $('cimfReviewButton').disabled = false;
            await loadRows(ticket);
        } catch (error) {
            if (ticket !== state.request) return;
            state.context = null; syncReconcileState(); syncAssignState(); showPanel('empty');
            ui.showToast(error.message || 'The selected program could not be loaded.', 'error');
            window.CSMSContextLoading?.contentFailed();
        } finally {
            if (ticket === state.request) window.CSMSContextLoading?.contentLoaded(version);
        }
    }
    // Every row of the version, grouped: the list API pages (at most 50 a page), so read the pages one after another.
    const ROWS_PAGE = 50, MAX_PAGES = 200;
    async function loadRows(ticket = state.request) {
        if (!state.context) return;
        if (!hasSubjects()) { showPanel('none'); return; }
        showPanel('list');
        const mine = ++state.rowsRequest, current = () => ticket === state.request && mine === state.rowsRequest;
        const query = { action: 'list', type: 'program', id: programId(), ...(versionId() ? { version_id: versionId() } : {}), filter: state.filter, search: $('assignmentSearch').value.trim(), per_page: ROWS_PAGE };
        try {
            const rows = []; let page = 1, first = null, pages = 1;
            do {
                const payload = await ui.fetchJson(api, { ...query, page });
                if (!current()) return;
                first = first || payload; pages = Math.min(MAX_PAGES, Number(payload.pagination.total_pages) || 1);
                rows.push(...payload.assignments);
            } while (++page <= pages);
            state.records = rows; state.total = Number(first.pagination.total_records); state.assigned = Number(first.assigned_records);
            renderRows();
        } catch (error) { if (current()) { ui.showToast(error.message || 'Subjects could not be loaded.', 'error'); window.CSMSContextLoading?.contentFailed(); } }
    }
    async function refresh() { usageView.data = null; await loadContext(); }
    function setFilter(value) {
        state.filter = FILTERS.includes(value) ? value : '';
        syncFilterSelect(); syncUrl(); loadRows();
    }

    // ---- Assign (dialog, bulk) ----
    function openAssign() {
        const blocked = assignBlockReason();
        if (blocked) { ui.showToast(blocked, 'error'); return; }
        state.selected = []; renderSelected(); ui.clearFormError($('assignForm'));
        $('assignModalContext').textContent = programLabel(state.context);
        $('assignSearch').value = ''; $('assignId').value = ''; dialogs.assign.open(); $('assignSearch').focus();
    }
    function renderSelected() {
        $('selectedTitle').textContent = `Selected (${state.selected.length})`;
        $('selectedRecords').innerHTML = state.selected.map((r, i) => `<li><span><strong class="csms-code-cell">${esc(r.subject_code)}</strong> — ${esc(r.subject_title)}</span><button type="button" class="row-action-button" data-remove-selected="${i}">Remove</button></li>`).join('') || '<li class="subtle-text">No subjects selected.</li>';
        $('assignForm').querySelector('[type="submit"]').disabled = state.selected.length === 0;
    }
    async function postAssign(ids) {
        const data = new FormData();
        data.set('action', 'assign'); data.set('view', 'program'); data.set('context_id', programId()); data.set('record_ids', JSON.stringify(ids));
        return ui.postForm(api, data);
    }
    // Why Assign is unavailable for one subject (shown in the Where used dialog).
    const subjectAssignBlock = status => assignBlockReason() || (status !== 'active' ? 'Inactive subjects cannot be newly assigned.' : '');

    // ---- Assign all placed: preview, then one server action (single transaction, idempotent, program-level only) ----
    const reconcileIds = () => ({ program_id: programId(), curriculum_id: cascade.get(1).getSelectedId(), version_id: versionId() });
    const reviewUi = manage && window.CsmsReview ? window.CsmsReview.create($('reconcileChecks'), { esc, onAction: () => {} }) : null;
    let preview = null;
    async function openReconcile() {
        const blocked = reconcileBlockReason();
        if (blocked) { ui.showToast(blocked, 'error'); return; }
        try {
            preview = (await ui.fetchJson(api, { action: 'reconcile_preview', ...reconcileIds() })).preview;
        } catch (error) { ui.showToast(error.message || 'The preview could not be loaded.', 'error'); return; }
        ui.clearFormError($('reconcileModal'));
        $('reconcileContext').textContent = `${programLabel(state.context)} · ${cascade.get(2).getSelectedLabel() || 'selected version'}`;
        const columns = [{ header: 'Code', code: true, cell: r => esc(r.subject_code) }, { header: 'Title', cell: r => esc(r.subject_title) }, { header: 'Units', cell: r => esc(r.units) }, { header: 'Year / Semester', cell: r => esc([r.year_level, r.semester].filter(Boolean).join(' · ') || '—') }];
        reviewUi.reset();
        reviewUi.render([{ title: 'Placed in the selected version, not yet assigned', note: '', checks: [
            { key: 'reconcile-assign', label: 'Will be assigned', hint: 'Active subjects only.', rows: preview.assignable, columns },
            { key: 'reconcile-skip', label: 'Skipped, inactive', hint: 'Inactive subjects are never assigned.', severity: 'warning', rows: preview.skipped_inactive, columns } ] }]);
        // Open the lists so the whole preview is visible without extra clicks.
        $('reconcileChecks').querySelectorAll('[data-review-issue]').forEach(head => { if (!head.closest('.csms-check').classList.contains('is-open')) head.click(); });
        const n = preview.assignable.length;
        $('confirmReconcile').textContent = n ? `Assign ${n} subject${n === 1 ? '' : 's'}` : 'Nothing to assign';
        $('confirmReconcile').disabled = n === 0 || preview.program_status !== 'active';
        dialogs.reconcile.open();
    }
    async function confirmReconcile() {
        const button = $('confirmReconcile'); button.disabled = true;
        const data = new FormData(); data.set('action', 'reconcile'); Object.entries(reconcileIds()).forEach(([k, v]) => data.set(k, v));
        try { const result = await ui.postForm(api, data); dialogs.reconcile.close(); ui.showToast(result.message, 'success'); await refresh(); }
        catch (error) { ui.showFormError($('reconcileModal'), error.message || 'The subjects could not be assigned. Nothing was changed.'); button.disabled = false; }
    }

    // ---- Curriculum Builder deep link: the program, curriculum and version, and ?subject= so the Builder scrolls to the subject's
    // row and highlights it (read-only handling in builder-workspace.js). Defaults to the version selected here. ----
    function builderUrl(subjectId, place = null) {
        const q = new URLSearchParams(place ? { program_id: place.academic_program_id || programId(), curriculum_id: place.curriculum_id } : ctx());
        const version = place ? place.version_id : versionId();
        if (version) q.set('version_id', version);
        if (subjectId) q.set('subject', subjectId);
        return `${builderPage}?${q}`;
    }
    const placedHere = row => Boolean(versionId() && row && row.placements.length);

    // ---- Unassign is refused while the subject is placed in this program's curricula (BCP versions; the server decides and says so too).
    // Shown from what is loaded: the row's placement in the selected version until Where used arrives, then every placement in the program. ----
    function blockingPlacements(row) {
        const usage = usageView.data && Number(usageView.data.subject.id) === Number(usageView.id) ? usageView.data : null;
        if (usage) return usage.placements.filter(p => String(p.academic_program_id) === String(programId()) && !p.record_source);
        return !row || state.context?.version_reference ? [] : row.placements;
    }

    // ---- Where used: every program and every curriculum version, whatever is selected in the bar ----
    // A section scrolls on its own after about 7 rows (CSS) and gets its own search box above this many.
    const USAGE_SEARCH_OVER = 8;
    const usageView = { id: null, ticket: 0, data: null, unassignBlocked: '', chips: '' };
    const usageCell = (label, html, extra = '') => `<td role="cell" data-label="${label}"${extra}>${html}</td>`;
    function usageSection({ key, title, columns, rows, empty, searchLabel, chips = false }) {
        const head = `<div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="usage-${key}-title">${title}</h3><span class="csms-chip csms-chip--type usage-count" role="status">${rows.length}</span>`
            + (chips ? `<span class="mapping-detail-chips usage-chips" data-usage-chips>${usageView.chips}</span>` : '')
            + (rows.length > USAGE_SEARCH_OVER ? `<input type="search" class="usage-search" placeholder="${searchLabel}" aria-label="${searchLabel} in ${title}" autocomplete="off" maxlength="100"/>` : '') + '</div>';
        const body = rows.length
            ? `<div class="usage-scroll"><table class="csms-ctable usage-table usage-table--${key}" role="table" aria-labelledby="usage-${key}-title"><thead role="rowgroup"><tr role="row">${columns.map(c => `<th scope="col" role="columnheader">${c}</th>`).join('')}</tr></thead>`
                + `<tbody role="rowgroup">${rows.map(r => `<tr role="row" data-search="${esc(r.search.toLowerCase())}">${r.cells}</tr>`).join('')}</tbody></table></div><p class="usage-empty usage-nomatch" role="status" hidden>No matches.</p>`
            : `<p class="usage-empty">${empty}</p>`;
        return `<section class="usage-section${rows.length > 3 ? ' is-long' : ''}" data-total="${rows.length}" aria-labelledby="usage-${key}-title">${head}${body}</section>`;
    }
    function usageMarkup(u) {
        const assigned = u.assigned.map(a => ({ search: `${a.program_code} ${a.program_name}`, cells:
            usageCell('Program', `<strong class="csms-code-cell">${esc(a.program_code)}</strong>`)
            + usageCell('Program name', `${esc(a.program_name)}${a.program_status !== 'active' ? ' ' + chip('inactive', 'Inactive') : ''}`) }));
        const placed = u.placements.map(p => ({ search: [p.program_code, p.curriculum_code, p.version_label].join(' '), cells:
            usageCell('Program', `<strong class="csms-code-cell">${esc(p.program_code)}</strong>`)
            + usageCell('Curriculum', esc(p.curriculum_code)) + usageCell('Version / CMO', esc(p.version_label))
            + (p.year_level || p.semester ? usageCell('Year', esc(p.year_level || '—')) + usageCell('Semester', esc(p.semester || '—'))
                : usageCell('Year and semester', esc(termText(p)), ' colspan="2"')) }));
        return usageSection({ key: 'assigned', title: 'Assigned to programs / strands', columns: ['Program', 'Program name'], rows: assigned, empty: 'Not assigned to any program or strand.', searchLabel: 'Search program code or name', chips: true })
            + usageSection({ key: 'placed', title: 'Placed in curricula', columns: ['Program', 'Curriculum', 'Version / CMO', 'Year', 'Semester'], rows: placed, empty: 'Not placed in any curriculum.', searchLabel: 'Search program, curriculum or version' });
    }
    // Header (code, title) as in Subject Mapping's Placement details. The Units chip (first, .mapping-detail-chips) and the status chip sit at
    // the right end of the first section heading's line (usageSection chips); the counts are in the headings' count pills only.
    function renderUsageSubject(subject) {
        const title = subject.subject_title || '', active = subject.status === 'active';
        $('detailsCode').textContent = subject.subject_code || '';
        $('detailsTitle').textContent = title; $('detailsTitle').title = title;
        const units = subject.units === null || subject.units === undefined || subject.units === '' ? '—' : subject.units;
        usageView.chips = `<span>${esc(units)} Units</span>` + (ui.subjectReferenceChip(subject) || chip(active ? 'approved' : 'inactive', active ? 'Active' : 'Inactive'));
        const slot = $('detailsBody').querySelector('[data-usage-chips]'); if (slot) slot.innerHTML = usageView.chips;
    }
    function filterUsageSection(input) {
        const section = input.closest('.usage-section'), query = input.value.trim().toLowerCase(), rows = [...section.querySelectorAll('tbody tr')];
        let shown = 0;
        rows.forEach(row => { row.hidden = !row.dataset.search.includes(query); if (!row.hidden) shown++; });
        section.querySelector('.usage-count').textContent = query ? `${shown} of ${section.dataset.total}` : section.dataset.total;
        section.querySelector('.usage-scroll').hidden = shown === 0;
        section.querySelector('.usage-nomatch').hidden = shown !== 0;
        section.querySelector('.usage-scroll').scrollTop = 0;
    }
    // The dialog opens at once and shows loading, the result, or the error with Retry. A reply for an earlier opening is ignored.
    async function loadUsage(quiet = false) {
        const ticket = ++usageView.ticket, body = $('detailsBody'), stale = () => ticket !== usageView.ticket || $('detailsModal').hidden;
        const row = rowById(usageView.id);
        // The row already on the page fills the header at once; the reply replaces it.
        if (row) renderUsageSubject({ subject_code: row.subject_code, subject_title: row.subject_title, units: row.units, status: row.subject_status, record_source: row.record_source });
        else { $('detailsCode').textContent = ''; $('detailsTitle').textContent = ''; usageView.chips = ''; }
        if (!quiet) { usageView.data = null; usageView.unassignBlocked = ''; body.innerHTML = '<div class="csms-empty" role="status"><i class="fa-solid fa-spinner" aria-hidden="true"></i><strong>Loading where this subject is used…</strong></div>'; }
        syncDetailsActions();
        try {
            const p = await ui.fetchJson(api, { action: 'usage', subject_id: usageView.id });
            if (stale()) return;
            usageView.data = p.usage;
            renderUsageSubject(p.usage.subject); body.innerHTML = usageMarkup(p.usage); if (!quiet) $('detailsDialog').scrollTop = 0;
            syncDetailsActions();
            // A list that scrolls can be reached and scrolled from the keyboard.
            body.querySelectorAll('.usage-scroll').forEach(box => { if (box.scrollHeight > box.clientHeight) { box.tabIndex = 0; box.setAttribute('role', 'region'); box.setAttribute('aria-labelledby', box.querySelector('table').getAttribute('aria-labelledby')); } });
        } catch (error) {
            if (stale()) return;
            body.innerHTML = `<div class="csms-empty" role="alert"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>${esc(error.message || 'Where used could not be loaded.')}</strong><button type="button" class="button-muted" data-usage-retry>Retry</button></div>`;
        }
    }
    const usageRow = () => $('assignmentGroups').querySelector(`[data-row="${usageView.id}"]`);
    function openUsage(subjectId) {
        usageView.id = Number(subjectId);
        if (manage) ui.clearFormError($('detailsModal'));
        // Focus the row first (also when opened from its "..." menu), so closing the dialog returns focus to it.
        usageRow()?.focus({ preventScroll: true });
        dialogs.details.open();
        loadUsage();
    }
    // ---- Dialog footer: Assign or Unassign (program_assignment.manage), Open in Builder (placed in the selected version), Close.
    // Assigned state, assignment id and status come from Where used once it has loaded (the row may leave a filtered list), else the row.
    function detailsFacts() {
        const row = rowById(usageView.id), usage = usageView.data;
        const mine = usage ? usage.assigned.find(a => String(a.academic_program_id) === String(programId())) : null;
        return { row, assigned: usage ? Boolean(mine) : Boolean(row?.assigned), assignmentId: usage ? mine?.assignment_id : row?.assignment_id,
            status: usage ? usage.subject.status : row?.subject_status, code: usage ? usage.subject.subject_code : row?.subject_code };
    }
    function syncDetailsActions() {
        const f = detailsFacts(), link = $('detailsBuilderLink');
        link.hidden = !placedHere(f.row);
        link.href = placedHere(f.row) ? builderUrl(f.row.subject_id) : '#';
        if (!manage) return;
        const assign = $('detailsAssign'), unassign = $('detailsUnassign'), known = Boolean(f.row || usageView.data);
        assign.hidden = !known || f.assigned; unassign.hidden = !known || !f.assigned;
        // Unassign stays enabled; a placed subject is refused only when Unassign is clicked (unassignBlockedWarning), and that stays shown.
        const warning = f.assigned ? (usageView.unassignBlocked || '') : known ? subjectAssignBlock(f.status) : '';
        assign.disabled = !f.assigned && warning !== ''; unassign.disabled = f.assigned && warning !== '';
        if (warning) ui.showFormError($('detailsModal'), warning); else ui.clearFormError($('detailsModal'));
    }
    // The placements that block an unassign, in the server's words; '' when none (from what is loaded, no request).
    function unassignBlockedWarning(f) {
        const blocking = blockingPlacements(f.row);
        if (!blocking.length) return '';
        const where = blocking.slice(0, 5).map(p => `${p.curriculum_code} / ${p.version_label}, ${termText(p)}`), more = blocking.length - where.length;
        return `${f.code} cannot be unassigned. Placed in ${where.join('; ')}${more > 0 ? ` and ${more} more` : ''}. Remove it from those curriculum plans first.`;
    }
    // Runs the existing action, then refreshes the list (chip, totals) and this dialog (counts, footer) without closing it.
    async function detailsAction(kind) {
        const f = detailsFacts(), button = $(kind === 'assign' ? 'detailsAssign' : 'detailsUnassign');
        if (button.disabled || (kind === 'unassign' && !f.assignmentId)) return;
        if (kind === 'unassign') {
            const blocked = unassignBlockedWarning(f);
            if (blocked) {   // placed: say so in the dialog, focus the message, disable Unassign, send nothing
                usageView.unassignBlocked = blocked; syncDetailsActions();
                const box = $('detailsModal').querySelector('.form-error'); box.tabIndex = -1; box.focus();
                return;
            }
        }
        button.disabled = true;
        try {
            let result;
            if (kind === 'assign') result = await postAssign([usageView.id]);
            else { const data = new FormData(); data.set('action', 'remove'); data.set('id', f.assignmentId); result = await ui.postForm(api, data); }
            ui.showToast(result.message, kind === 'assign' ? 'success' : 'updated');
            await refresh();
            if (!$('detailsModal').hidden) { await loadUsage(true); $(kind === 'assign' ? 'detailsUnassign' : 'detailsAssign').focus(); }
        } catch (error) {
            ui.showFormError($('detailsModal'), error.message || (kind === 'assign' ? 'The subject could not be assigned.' : 'The subject could not be unassigned.'));
            button.disabled = false;
        }
    }
    if (manage) {
        $('detailsAssign').addEventListener('click', () => detailsAction('assign'));
        $('detailsUnassign').addEventListener('click', () => detailsAction('unassign'));
    }
    $('detailsBody').addEventListener('input', e => { if (e.target.matches('.usage-search')) filterUsageSection(e.target); });
    $('detailsBody').addEventListener('click', e => { if (e.target.closest('[data-usage-retry]')) { $('detailsDialog').focus(); loadUsage(); } });
    // Focus rests on the dialog itself after a click on plain text (Escape and Tab keep working); Shift+Tab from there stays inside.
    $('detailsDialog').addEventListener('keydown', e => {
        if (e.key !== 'Tab' || !e.shiftKey || e.target !== $('detailsDialog')) return;
        e.preventDefault();
        const buttons = $('detailsDialog').querySelectorAll('button:not([disabled])'); buttons[buttons.length - 1]?.focus();
    });
    function showCimfReview(assignmentId) {
        if (!state.context) { ui.showToast('Select a program first.', 'error'); return; }
        if (!window.CSMSCIMF) { ui.showToast('CIMF review is not available on this page.', 'error'); return; }
        window.CSMSCIMF.open('review', assignmentId ? { assignment_id: assignmentId } : {});
    }
    window.CSMSPageCIMFContext = () => ({ view: 'program', academic_program_id: programId(), curriculum_id: cascade.get(1).getSelectedId(), curriculum_version_id: versionId() });

    // ---- Rows: a click, or Enter / Space on the focused row, opens Where used ----
    const rowById = id => state.records.find(r => Number(r.subject_id) === Number(id));
    $('assignmentGroups').addEventListener('click', e => {
        const tr = e.target.closest('[data-row]'); if (tr) openUsage(tr.dataset.row);
    });
    $('assignmentGroups').addEventListener('keydown', e => { if (e.target.matches?.('[data-row]') && ['Enter', ' '].includes(e.key)) { e.preventDefault(); openUsage(e.target.dataset.row); } });
    $('coverageFilter').addEventListener('change', () => setFilter($('coverageFilter').value));
    $('assignmentSearch').addEventListener('input', ui.debounce(() => loadRows(), 250));
    $('cimfReviewButton').addEventListener('click', () => showCimfReview());
    if (manage) {
        $('assignButton').addEventListener('click', openAssign);
        $('reconcileButton').addEventListener('click', openReconcile);
        $('confirmReconcile').addEventListener('click', confirmReconcile);
        $('selectedRecords').addEventListener('click', e => { const b = e.target.closest('[data-remove-selected]'); if (b) { state.selected.splice(Number(b.dataset.removeSelected), 1); renderSelected(); } });
        $('assignForm').addEventListener('submit', async e => {
            e.preventDefault(); if (!state.selected.length) return;
            ui.setFormSubmitting(e.currentTarget, true, 'Assigning…');
            try { const result = await postAssign(state.selected.map(r => Number(r.id))); dialogs.assign.close(); ui.showToast(result.message, 'success'); await refresh(); }
            catch (error) { ui.showFormError(e.currentTarget, error.message || 'Assignments could not be saved.'); }
            finally { ui.setFormSubmitting(e.currentTarget, false); }
        });
    }

    // ---- Start: the shared context script restores the saved or default selection and drives the bar; we follow it ----
    async function start() {
        showPanel('loading'); syncReconcileState(); syncAssignState();
        const wanted = new URLSearchParams(window.location.search).get('filter') || '';
        if (FILTERS.includes(wanted)) state.filter = wanted;
        syncFilterSelect();
        try {
            if (!(await ui.fetchJson(api, { action: 'context_options', level: 'program', search: '' })).options.length) { state.panelLocked = true; showPanel('noPrograms'); return; }
        } catch (error) { ui.showToast(error.message || 'Programs could not be loaded.', 'error'); }
        // Nothing saved and nothing to default to (no version the user may open): leave the bar to the user.
        setTimeout(() => { if (!state.panelLocked && !programId() && !state.context) showPanel('empty'); }, 4000);
    }
    start();
}());
