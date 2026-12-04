(function () {
    'use strict';

    // Grade Weighting Setup: one page under the shared Program / Curriculum / Version bar. The version's subjects in the shared year blocks
    // (CurriculumPlacementView: semesters side by side per year; the filters come from the server); a row opens the dialog that edits a
    // subject's components or shows them read-only. A manager may select subjects and apply a BCP template (BCP Student Handbook 2025,
    // Table 3 group shares, sent by the server). The server decides whether a version can be edited and checks every rule again on save
    // (total exactly 100.00). Nothing is applied automatically. CIMF only explains.
    const root = document.getElementById('gradeWeightingWorkspace');
    const ui = window.CurriculumUI;
    if (!root || !ui) return;

    const $ = id => document.getElementById(id);
    const esc = ui.escapeHtml;
    const api = root.dataset.weightingApi;
    const canManage = root.dataset.canManage === '1';
    const SEARCH_MIN = 2;
    const STATUS = {
        configured: ['Configured', 'csms-chip--approved'],
        incomplete: ['Incomplete', 'csms-chip--under_review'],
        not_configured: ['Not configured', 'csms-chip--inactive']
    };
    const state = { context: null, rows: new Map(), request: 0, abort: null, timer: null, loaded: false, panelLocked: false,
        view: { search: '', status: '', year_level: '', semester: '' },
        selected: new Set(), weights: new Map(), dialog: null };

    // ---------- shared context bar (same engine and lookups as Offering History and Electives) ----------
    const cascade = ui.createCascadingAutocomplete({ levels: ['program', 'curriculum', 'version'].map((key, index) => ({
        input: $(key + 'Search'), valueInput: $(key + 'Id'), list: $(key + 'Options'), minimumLength: 0, showSuggestionsOnFocus: true, showSuggestionsOnEnable: true,
        placeholder: index === 0 ? 'Search program code or name' : 'Search ' + key, disabledPlaceholder: index === 1 ? 'Choose program first' : 'Choose curriculum first',
        search: async query => (await ui.fetchJson(api, { action: 'context_options', level: key, ...ctxIds(), search: query })).options,
        format: item => ({ label: [item.code, item.title].filter(Boolean).join(' — '), code: item.code, title: item.title || '' })
    })), onChange: () => scheduleContext() });
    function ctxIds() {
        const out = {};
        [['program_id', 0], ['curriculum_id', 1]].forEach(([key, i]) => { const id = cascade?.get(i)?.getSelectedId?.(); if (id) out[key] = id; });
        return out;
    }
    const programId = () => cascade.get(0).getSelectedId() || '';
    const curriculumId = () => cascade.get(1).getSelectedId() || '';
    const versionId = () => cascade.get(2).getSelectedId() || '';

    const PANELS = { loading: 'weightingLoading', noPrograms: 'weightingNoPrograms', empty: 'weightingEmpty', panel: 'weightingPanel' };
    function showPanel(name) { Object.entries(PANELS).forEach(([key, id]) => { $(id).hidden = key !== name; }); }
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    const termText = row => [row.year_level, row.semester].filter(Boolean).join(' · ') || '—';
    const placementView = window.CurriculumPlacementView;

    // ---------- list state in the URL (the shared context script owns program_id, curriculum_id and version_id) ----------
    const URL_KEYS = { q: 'search', status: 'status', year: 'year_level', semester: 'semester' };
    const DEFAULTS = {};
    function readUrl() {
        const params = new URLSearchParams(window.location.search), view = state.view;
        Object.entries(URL_KEYS).forEach(([key, field]) => { view[field] = params.has(key) ? params.get(key) : (DEFAULTS[field] ?? ''); });
        if (!['', 'configured', 'not_configured'].includes(view.status)) view.status = '';
    }
    function writeUrl(push) {
        const params = new URLSearchParams(window.location.search);
        Object.keys(URL_KEYS).forEach(key => params.delete(key));
        Object.entries(URL_KEYS).forEach(([key, field]) => {
            const value = state.view[field];
            if (value !== '' && value !== null && value !== undefined && String(value) !== String(DEFAULTS[field] ?? '')) params.set(key, String(value));
        });
        const query = params.toString(), url = window.location.pathname + (query ? '?' + query : '');
        if (url !== window.location.pathname + window.location.search) window.history[push ? 'pushState' : 'replaceState'](null, '', url);
    }
    function syncControls() {
        const view = state.view;
        $('weightingSearch').value = view.search;
        $('weightingStatus').value = view.status;
        $('weightingYear').value = view.year_level;
        $('weightingSemester').value = view.semester;
    }
    function activeFilters() {
        const view = state.view, list = [];
        if (view.search) list.push(['search', 'Search: ' + view.search]);
        if (view.status) list.push(['status', 'Status: ' + STATUS[view.status][0]]);
        if (view.year_level) list.push(['year_level', 'Year: ' + view.year_level]);
        if (view.semester) list.push(['semester', 'Semester: ' + view.semester]);
        return list;
    }
    function renderChips() {
        const filters = activeFilters(), chips = $('weightingChips');
        chips.hidden = !filters.length;
        chips.innerHTML = filters.map(([field, label]) => '<button type="button" class="csms-chip csms-chip--type weighting-chip" data-clear="' + esc(field) + '" aria-label="Remove filter ' + esc(label) + '">' + esc(label) + ' <i class="fa-solid fa-xmark" aria-hidden="true"></i></button>').join('') +
            (filters.length ? '<button type="button" class="csms-link" id="weightingClearAll">Clear all</button>' : '');
    }
    function clearAll() { Object.assign(state.view, { search: '', status: '', year_level: '', semester: '' }); applyView(true); }

    // ---------- context and table ----------
    function scheduleContext() { clearTimeout(state.timer); state.timer = setTimeout(() => { Object.assign(state.view, { year_level: '', semester: '' }); loadContext(); }, 250); }
    function fillSelect(select, values, label) {
        select.replaceChildren(new Option(label, ''));
        values.forEach(value => select.add(new Option(value, value)));
    }
    // A locked version (approved, in review, archived, reference) shows no banner (the access chip carries the lock) and no selection:
    // the checkboxes, "Select all not configured" and "Apply BCP template" appear only for a manager on a Draft or Returned version.
    const selectable = () => canManage && Boolean(state.context?.editable);
    function renderNotice() {
        const actions = $('weightingActions');
        if (!actions) return;
        actions.hidden = !selectable() || state.context?.version_role === 'reference';
        renderSelection();
    }
    function renderSelection() {
        if (!$('weightingActions')) return;
        const n = state.selected.size, locked = !selectable();
        $('weightingSelected').textContent = n ? plural(n, 'subject', 'subjects') + ' selected' : 'No subjects selected';
        $('weightingClearSelection').hidden = !n;
        $('weightingApplyTemplate').disabled = locked || !n;
        $('weightingApplyWrap').title = n ? '' : 'Select subjects first.';
        // Semester checkboxes: checked when all of their subjects are selected, mixed when some are.
        $('weightingTableWrap').querySelectorAll('[data-select-block]').forEach(box => {
            const ids = box.dataset.selectBlock.split(',').map(Number), count = ids.filter(id => state.selected.has(id)).length;
            box.checked = count === ids.length && count > 0; box.indeterminate = count > 0 && count < ids.length;
        });
        $('weightingTableWrap').querySelectorAll('[data-select]').forEach(box => { box.checked = state.selected.has(Number(box.dataset.select)); });
    }
    async function loadContext() {
        const ticket = ++state.request, version = versionId();
        state.selected.clear(); state.weights.clear();
        if (!version) { state.context = null; state.rows.clear(); showPanel('empty'); return; }
        try {
            const payload = await ui.fetchJson(api, { action: 'context', program_id: programId(), curriculum_id: curriculumId(), curriculum_version_id: version });
            if (ticket !== state.request) return;
            state.context = { ...payload.record, editable_version_exists: payload.editable_version_exists, coverage: payload.coverage, templates: payload.templates || [] };
            fillSelect($('weightingYear'), payload.years || [], 'All year levels');
            fillSelect($('weightingSemester'), payload.semesters || [], 'All semesters');
            showPanel('panel');
            // The CHED reference defines no grade weights: say so plainly instead of listing every course as "not configured".
            const reference = payload.record && payload.record.version_role === 'reference';
            window.CSMSReference?.mark(reference);
            $('weightingReference').hidden = !reference;
            $('weightingFilterRow').hidden = reference;
            if (reference) {
                ['weightingChips', 'weightingTableWrap', 'weightingNoSubjects', 'weightingNoMatch', 'weightingError'].forEach(id => { if ($(id)) $(id).hidden = true; });
                renderNotice();
                window.CSMSContextLoading?.contentLoaded(version);
                return;
            }
            renderNotice();
            applyView(false);
        } catch (error) {
            if (ticket !== state.request) return;
            state.context = null; showPanel('empty');
            ui.showToast(error.message || 'The selected version could not be loaded.', 'error');
            window.CSMSContextLoading?.contentFailed();
        }
    }
    function showListState(which, message) {
        $('weightingNoMatch').hidden = which !== 'nomatch';
        $('weightingNoSubjects').hidden = which !== 'none';
        $('weightingError').hidden = which !== 'error';
        $('weightingTableWrap').hidden = which !== 'list';
        if (which === 'error') $('weightingErrorText').textContent = message || '';
    }
    // One semester's table: the Subject Offering History compact table (csms-ctable--plan) in a half-width semester card. Columns:
    // a narrow checkbox (managers of an editable version), Code, Title (the remaining width, at most two lines) and Weights.
    function rowsTable(rows) {
        const pick = selectable(), ids = rows.map(r => Number(r.id)).join(',');
        const where = rows[0] ? termText(rows[0]) : '';
        return '<div class="csms-table-scroll"><table class="csms-ctable csms-ctable--plan weighting-table"><colgroup>' + (pick ? '<col class="weighting-col-check">' : '') +
            '<col class="csms-col-code"><col><col class="weighting-col-weights"></colgroup><thead><tr>' +
            (pick ? '<th scope="col" class="weighting-check"><input type="checkbox" data-select-block="' + ids + '" aria-label="Select all subjects of ' + esc(where) + '"/></th>' : '') +
            '<th scope="col" class="csms-ctable__code">Code</th><th scope="col">Title</th><th scope="col">Weights</th></tr></thead><tbody>' +
            rows.map(row => rowHtml(row, pick)).join('') + '</tbody></table></div>';
    }
    function rowHtml(row, pick) {
        const id = Number(row.id);
        return '<tr class="csms-row-click" tabindex="0" data-row="' + id + '" aria-haspopup="dialog" aria-label="Open the grade weighting of ' + esc(row.subject_code) + '">' +
            (pick ? '<td class="weighting-check"><input type="checkbox" data-select="' + id + '" aria-label="Select ' + esc(row.subject_code) + '"/></td>' : '') +
            '<td class="csms-ctable__code csms-code-cell">' + esc(row.subject_code).replaceAll('/', '/<wbr>') + '</td>' +
            '<td><span class="weighting-title" title="' + esc(row.subject_title) + '">' + esc(row.subject_title) + '</span></td>' +
            '<td class="weighting-weights" data-weights="' + id + '">' + weightsCell(row) + '</td></tr>';
    }
    // Weights: the template area whose components match (or "Custom"), with every component and weight in its tooltip; "—" when none.
    const weightsText = components => components.map(c => c.component_name + ' ' + Number(c.weight_percentage) + '%').join(' · ');
    function matchTemplate(components) {
        const key = list => list.map(c => String(c.component_name).trim().toLowerCase() + '=' + hundredths(c.weight_percentage)).join('|');
        const found = (state.context?.templates || []).find(t => key(t.components) === key(components));
        return found ? found.label : 'Custom';
    }
    function weightsCell(row) {
        if (!row.component_count) return '<span class="weighting-none-mark" aria-label="Not configured">—</span>';
        const components = state.weights.get(Number(row.id));
        if (!components) return '<span class="weighting-none-mark" aria-label="Loading weights">…</span>';
        const tip = weightsText(components), complete = row.status === 'configured';
        return '<span class="csms-chip ' + (complete ? 'csms-chip--approved' : 'csms-chip--under_review') + ' weighting-area" tabindex="0" data-tip="' + esc(tip) + '" aria-describedby="weightingTip" aria-label="' + esc((complete ? matchTemplate(components) : 'Incomplete') + ': ' + tip) + '">' + esc(complete ? matchTemplate(components) : 'Incomplete') + '</span>';
    }
    // The overview lists counts only: each configured subject's components come from scheme_get, four at a time, cached per version.
    async function loadWeights(ticket) {
        const todo = [...state.rows.values()].filter(r => r.component_count && !state.weights.has(Number(r.id)));
        const worker = async () => {
            while (todo.length) {
                const row = todo.shift();
                try {
                    const payload = await ui.fetchJson(api, { action: 'scheme_get', curriculum_version_subject_id: row.id });
                    if (ticket !== state.request) return;
                    state.weights.set(Number(row.id), (payload.components || []).map(c => ({ component_name: c.component_name, weight_percentage: c.weight_percentage })));
                } catch (error) { state.weights.set(Number(row.id), []); }
                const cell = $('weightingTableWrap').querySelector('[data-weights="' + Number(row.id) + '"]');
                if (cell) cell.innerHTML = weightsCell(row);
            }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
    }
    function renderTable() {
        const rows = [...state.rows.values()];
        $('weightingTableWrap').innerHTML = placementView.renderVersionGroups(rows, { placement: r => r, id: r => r.id, table: rowsTable, emptySlots: !activeFilters().length });
        renderSelection();
    }
    // All subjects of the version (the year blocks need every row): the server's overview, 100 rows a page, in term order.
    async function loadRows() {
        const context = state.context;
        if (!context) return;
        const request = ++state.request;
        state.abort?.abort();
        const controller = state.abort = new AbortController();
        const view = state.view;
        const fetchPage = async page => {
            const url = new URL(api, window.location.href);
            const params = { action: 'overview', curriculum_version_id: context.version_id, page, per_page: 100, search: view.search.length >= SEARCH_MIN ? view.search : '',
                status: view.status, year_level: view.year_level, semester: view.semester, sort: 'term', direction: 'asc' };
            Object.entries(params).forEach(([key, value]) => { if (value !== '' && value !== null && value !== undefined) url.searchParams.set(key, String(value)); });
            const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: controller.signal });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.success) throw new Error(payload.message || 'The request could not be completed.');
            return payload;
        };
        try {
            const first = await fetchPage(1), rows = [...(first.placements || [])];
            for (let page = 2; page <= Number(first.pagination.total_pages || 1); page++) rows.push(...((await fetchPage(page)).placements || []));
            if (request !== state.request) return;
            state.loaded = true;
            state.rows.clear();
            rows.forEach(row => state.rows.set(Number(row.id), row));
            // A selected subject that is no longer listed (filters) stays out of the next apply.
            [...state.selected].forEach(id => { if (!state.rows.has(id)) state.selected.delete(id); });
            ui.setCount($('weightingCount'), Number(first.pagination.total_records));
            if (!rows.length) { showListState(activeFilters().length ? 'nomatch' : 'none'); renderSelection(); return; }
            renderTable();
            showListState('list');
            loadWeights(request);
        } catch (error) {
            if (error.name === 'AbortError' || request !== state.request) return;
            showListState('error', error.message);
            window.CSMSContextLoading?.contentFailed();
        } finally {
            if (request === state.request) window.CSMSContextLoading?.contentLoaded(context.version_id);
        }
    }
    function applyView(push) { syncControls(); renderChips(); writeUrl(push); loadRows(); }
    function filtersChanged() {
        const view = state.view;
        view.search = $('weightingSearch').value.trim();
        view.status = $('weightingStatus').value;
        view.year_level = $('weightingYear').value;
        view.semester = $('weightingSemester').value;
        applyView(true);
    }

    // ---------- the editor dialog ----------
    const dialogEl = $('weightingDialog');
    const dialog = ui.createModal(dialogEl, { restoreFocus: () => $('weightingSearch') });
    const discardModal = ui.createModal($('discardWeightingModal'));
    const WEIGHT_PATTERN = /^\d{1,3}(?:\.\d{1,2})?$/;
    let rowSeq = 0;
    const hundredths = text => { const [whole, fraction = ''] = String(text).trim().split('.'); return Number(whole) * 100 + Number(fraction.padEnd(2, '0')); };
    const weightValid = text => WEIGHT_PATTERN.test(String(text).trim()) && hundredths(text) >= 1 && hundredths(text) <= 10000;
    const fixed = value => Math.floor(value / 100) + '.' + String(value % 100).padStart(2, '0');
    const normalizedWeight = text => weightValid(text) ? fixed(hundredths(text)) : String(text).trim();
    const draftKey = rows => JSON.stringify(rows.map(r => [r.id ? Number(r.id) : null, r.name.trim(), normalizedWeight(r.weight)]));
    function dlg() { return state.dialog; }
    const dirty = () => Boolean(dlg()) && dlg().editable && draftKey(dlg().rows) !== dlg().baseline;

    // Problems of the draft, in the order a person would fix them. Returns [] when it can be saved at 100.00.
    function problems() {
        const rows = dlg().rows, list = [], seen = new Set();
        if (!rows.length) list.push('Add at least one component.');
        rows.forEach((row, index) => {
            const name = row.name.trim(), n = index + 1;
            if (!name) list.push('Row ' + n + ': enter a component name.');
            else if (name.length > 150) list.push('Row ' + n + ': the name must be 150 characters or fewer.');
            else if (seen.has(name.toLowerCase())) list.push('Row ' + n + ': "' + name + '" is already used (names are not case sensitive).');
            seen.add(name.toLowerCase());
            if (!weightValid(row.weight)) list.push('Row ' + n + ': the weight must be greater than 0 and at most 100, with at most two decimals.');
        });
        return list;
    }
    function totalHundredths() { return dlg().rows.reduce((sum, row) => sum + (weightValid(row.weight) ? hundredths(row.weight) : 0), 0); }

    function updateTotals() {
        const d = dlg(), total = totalHundredths(), list = problems(), exact = total === 10000 && !list.length;
        const over = total > 10000;
        $('weightingTotalText').textContent = fixed(total) + '% total';
        const track = $('weightingProgress').parentElement;
        $('weightingProgress').style.width = Math.min(100, total / 100) + '%';
        $('weightingProgress').classList.toggle('is-over', over);
        track.setAttribute('aria-valuenow', String(Math.min(100, total / 100)));
        const message = $('weightingTotalMessage');
        if (!d.editable) message.textContent = '';
        else if (over) message.textContent = fixed(total - 10000) + '% over the limit. Reduce a weight to save.';
        else if (total < 10000) message.textContent = fixed(10000 - total) + '% remaining. Weights must total exactly 100% to save.';
        else message.textContent = list.length ? list[0] : 'The weights total exactly 100%.';
        const save = $('weightingSave');
        if (save) save.disabled = !(d.editable && dirty() && exact);
        // CIMF explains a configuration: the button appears once at least one component is filled in.
        $('weightingCimf').hidden = !(window.CSMSCIMF && d.rows.some(row => row.name.trim() && weightValid(row.weight)));
        d.rows.forEach((row, index) => {
            const tr = document.querySelector('#weightingComponentRows tr[data-seq="' + row.seq + '"]');
            if (!tr) return;
            const name = tr.querySelector('input[data-field="name"]'), weight = tr.querySelector('input[data-field="weight"]');
            if (name) name.setAttribute('aria-invalid', String(Boolean(row.touchedName) && (!row.name.trim() || row.name.trim().length > 150 || d.rows.some((o, i) => i !== index && o.name.trim().toLowerCase() === row.name.trim().toLowerCase() && row.name.trim()))));
            if (weight) weight.setAttribute('aria-invalid', String(Boolean(row.touchedWeight) && !weightValid(row.weight)));
        });
    }
    function renderRows() {
        const d = dlg(), body = $('weightingComponentRows');
        if (!d.rows.length && !d.editable) { body.innerHTML = '<tr><td colspan="3" class="weighting-none">No components are configured for this subject.</td></tr>'; return; }
        body.innerHTML = d.rows.map((row, index) => d.editable
            ? '<tr data-seq="' + row.seq + '"><td><input type="text" class="weighting-input" data-field="name" maxlength="150" value="' + esc(row.name) + '" aria-label="Component name, row ' + (index + 1) + '" placeholder="Component name"/></td>' +
              '<td class="csms-ctable__num"><input type="text" inputmode="decimal" class="weighting-input weighting-input--weight" data-field="weight" value="' + esc(row.weight) + '" aria-label="Weight in percent, row ' + (index + 1) + '" placeholder="0.00"/></td>' +
              '<td class="csms-ctable__action"><button type="button" class="csms-rowmenu weighting-remove-row" data-remove="' + row.seq + '" aria-label="Remove component ' + (index + 1) + '" title="Remove"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></td></tr>'
            : '<tr><td>' + esc(row.name) + '</td><td class="csms-ctable__num">' + esc(normalizedWeight(row.weight)) + '</td><td></td></tr>').join('');
    }
    function setDialogNotice(text) { const n = $('weightingDialogNotice'); n.hidden = !text; n.innerHTML = text ? '<i class="fa-solid fa-circle-info" aria-hidden="true"></i> ' + esc(text) : ''; }
    function showFormError(text) { const e = $('weightingFormError'); e.hidden = !text; e.textContent = text || ''; }

    async function openDialog(placementId, options = {}) {
        state.dialog = { placementId, loading: true, editable: false, rows: [], baseline: '[]', placement: null, scheme: null };
        $('weightingDialogTitle').textContent = 'Grade weighting';
        $('weightingDialogContext').textContent = '';
        $('weightingSource').hidden = true;
        $('weightingEditor').hidden = true;
        $('weightingDialogLoading').hidden = false;
        $('weightingRemoveConfirm').hidden = true;
        setDialogNotice('');
        showFormError('');
        ['weightingSave', 'weightingRemove'].forEach(id => { if ($(id)) $(id).hidden = true; });
        $('weightingCimf').hidden = true;
        $('weightingClose').textContent = 'Cancel';
        if ($('weightingStartWrap')) $('weightingStartWrap').hidden = true;
        dialog.open();
        try {
            const payload = await ui.fetchJson(api, { action: 'scheme_get', curriculum_version_subject_id: placementId });
            if (!state.dialog || state.dialog.placementId !== placementId) return;
            const d = state.dialog, placement = payload.placement;
            d.loading = false;
            d.placement = placement;
            d.scheme = payload.scheme;
            d.editable = Boolean(payload.version?.editable);
            d.rows = (payload.components || []).map(c => ({ id: Number(c.id), seq: ++rowSeq, name: c.component_name, weight: fixed(hundredths(c.weight_percentage)) }));
            if (d.editable && !d.rows.length) d.rows.push({ id: null, seq: ++rowSeq, name: '', weight: '' });
            d.baseline = draftKey(d.rows);
            $('weightingDialogTitle').textContent = [placement.subject_code, placement.subject_title].filter(Boolean).join(' · ');
            $('weightingDialogContext').textContent = [termText(placement) === '—' ? '' : termText(placement), placement.version_label].filter(Boolean).join(' · ');
            // A configuration applied from a BCP template keeps its source label.
            $('weightingSource').hidden = !d.scheme?.description;
            $('weightingSource').textContent = d.scheme?.description || '';
            $('weightingDialogLoading').hidden = true;
            $('weightingEditor').hidden = false;
            $('weightingAddComponent') && ($('weightingAddComponent').hidden = !d.editable);
            if ($('weightingStartWrap')) {
                $('weightingStartWrap').hidden = !d.editable;
                $('weightingStart').replaceChildren(new Option('Choose a BCP area', ''), ...(state.context?.templates || []).map(t => new Option(t.label, t.key)));
            }
            if (!d.editable) setDialogNotice(payload.version?.reason_text || 'This configuration is read-only.');
            if ($('weightingSave')) $('weightingSave').hidden = !d.editable;
            if ($('weightingRemove')) $('weightingRemove').hidden = !(d.editable && d.scheme);
            $('weightingClose').textContent = d.editable ? 'Cancel' : 'Close';
            renderRows();
            updateTotals();
            if (options.confirmRemove && d.editable && d.scheme) askRemove();
            else if (d.editable) dialogEl.querySelector('.weighting-input')?.focus();
        } catch (error) {
            dialog.close();
            state.dialog = null;
            ui.showToast(error.message || 'The configuration could not be loaded.', 'error');
        }
    }
    function addRow() {
        const d = dlg();
        if (!d || !d.editable) return;
        if (d.rows.length >= 100) { showFormError('A configuration can have at most 100 components.'); return; }
        const row = { id: null, seq: ++rowSeq, name: '', weight: '' };
        d.rows.push(row);
        renderRows(); updateTotals();
        $('weightingComponentRows').querySelector('tr[data-seq="' + row.seq + '"] input')?.focus();
    }

    // Closing: unsaved edits ask once (the same discard dialog as before), otherwise close at once.
    function requestClose() {
        if (dirty()) { discardModal.open(); return; }
        finishClose();
    }
    function finishClose() { state.dialog = null; document.body.classList.remove('weighting-cimf-beside'); dialog.close(); }
    $('weightingX').addEventListener('click', requestClose);
    $('weightingBackdrop').addEventListener('click', requestClose);
    $('weightingClose').addEventListener('click', requestClose);
    dialogEl.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !$('discardWeightingModal').hidden) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); requestClose(); }
    }, true);
    $('confirmDiscardWeighting').addEventListener('click', () => { discardModal.close(); finishClose(); });

    function askRemove() {
        const d = dlg();
        $('weightingRemoveText').textContent = 'Remove all ' + plural(d.rows.filter(r => r.id).length || d.rows.length, 'component', 'components') + ' and the configuration of ' + d.placement.subject_code + '? The subject can then be removed from the version again. This cannot be undone.';
        $('weightingRemoveConfirm').hidden = false;
        $('weightingRemoveCancel').focus();
    }
    async function postAction(action, extra) {
        const d = dlg(), data = new FormData();
        data.set('action', action);
        data.set('curriculum_version_subject_id', d.placement.id);
        data.set('curriculum_version_id', d.placement.curriculum_version_id);
        Object.entries(extra || {}).forEach(([key, value]) => data.set(key, value));
        return ui.postForm(api, data);
    }
    async function save() {
        const d = dlg();
        if (!d || !d.editable || problems().length || totalHundredths() !== 10000 || !dirty()) return;
        showFormError('');
        $('weightingSave').disabled = true;
        try {
            const payload = await postAction('configuration_save', { components: JSON.stringify(d.rows.map((row, index) => ({ id: row.id || '', component_name: row.name.trim(), weight_percentage: normalizedWeight(row.weight), sequence_order: index + 1 }))) });
            ui.showToast(payload.message, 'success');
            finishClose();
            await refreshAfterChange();
        } catch (error) {
            showFormError(error.message);
            updateTotals();
        }
    }
    async function removeConfiguration() {
        const d = dlg();
        if (!d || !d.editable) return;
        $('weightingRemoveConfirmButton').disabled = true;
        try {
            const payload = await postAction('configuration_remove');
            ui.showToast(payload.message, 'success');
            finishClose();
            await refreshAfterChange();
        } catch (error) {
            $('weightingRemoveConfirm').hidden = true;
            showFormError(error.message);
        } finally { $('weightingRemoveConfirmButton').disabled = false; }
    }
    async function refreshAfterChange() {
        state.weights.clear();
        // coverage and the table both change; the context call is cheap and keeps the notice in step
        const context = state.context;
        if (context) {
            try { const payload = await ui.fetchJson(api, { action: 'context', program_id: context.program_id, curriculum_id: context.curriculum_id, curriculum_version_id: context.version_id }); state.context = { ...payload.record, editable_version_exists: payload.editable_version_exists, coverage: payload.coverage, templates: payload.templates || [] }; renderNotice(); } catch (error) { /* the table reload below reports problems */ }
        }
        await loadRows();
    }

    // ---------- CIMF: advice beside the dialog; never written into the fields ----------
    window.CSMSPageCIMFContext = () => {
        const d = dlg(), context = state.context;
        const out = { academic_program_id: context?.program_id || programId(), curriculum_id: context?.curriculum_id || curriculumId(), curriculum_version_id: context?.version_id || versionId(), curriculum_version_subject_id: d?.placement?.id || '' };
        // The unsaved draft goes along only when every row is valid, so CIMF explains what is on screen; otherwise it reads the stored configuration.
        if (d && d.rows.length && !problems().length) out.components = d.rows.map(row => ({ component_name: row.name.trim(), weight_percentage: normalizedWeight(row.weight) }));
        return out;
    };
    const cimfPanel = $('csmsCimfPanel');
    if (cimfPanel) new MutationObserver(() => { if (cimfPanel.hidden) document.body.classList.remove('weighting-cimf-beside'); }).observe(cimfPanel, { attributes: true, attributeFilter: ['hidden'] });
    $('weightingCimf').addEventListener('click', () => {
        if (!window.CSMSCIMF || !dlg()) return;
        document.body.classList.add('weighting-cimf-beside');
        window.CSMSCIMF.updateContext?.();
        window.CSMSCIMF.open('review');
    });

    // ---------- events ----------
    $('weightingComponentRows').addEventListener('input', event => {
        const input = event.target.closest('input[data-field]');
        if (!input || !dlg()) return;
        const row = dlg().rows.find(r => String(r.seq) === input.closest('tr').dataset.seq);
        if (!row) return;
        if (input.dataset.field === 'name') { row.name = input.value; row.touchedName = true; } else { row.weight = input.value; row.touchedWeight = true; }
        showFormError('');
        updateTotals();
    });
    $('weightingComponentRows').addEventListener('keydown', event => {
        if (event.key === 'Enter' && event.target.matches('input[data-field]')) { event.preventDefault(); if (event.target.dataset.field === 'weight') { addRowIfLast(event.target); } else event.target.closest('tr').querySelector('input[data-field="weight"]').focus(); }
    });
    function addRowIfLast(input) {
        const rows = dlg().rows, last = rows[rows.length - 1];
        if (String(last.seq) === input.closest('tr').dataset.seq && last.name.trim() && weightValid(last.weight) && totalHundredths() < 10000) addRow();
    }
    $('weightingComponentRows').addEventListener('click', event => {
        const button = event.target.closest('[data-remove]');
        if (!button || !dlg()) return;
        const d = dlg(), index = d.rows.findIndex(r => String(r.seq) === button.dataset.remove);
        if (index < 0) return;
        d.rows.splice(index, 1);
        if (!d.rows.length) d.rows.push({ id: null, seq: ++rowSeq, name: '', weight: '' });
        renderRows(); updateTotals();
        (document.querySelector('#weightingComponentRows input') || $('weightingAddComponent'))?.focus();
    });
    $('weightingAddComponent')?.addEventListener('click', addRow);
    $('weightingStart')?.addEventListener('change', event => {
        const d = dlg(), template = (state.context?.templates || []).find(t => t.key === event.target.value);
        event.target.value = '';
        if (!d || !d.editable || !template) return;
        d.rows = template.components.map(c => ({ id: null, seq: ++rowSeq, name: c.component_name, weight: fixed(hundredths(c.weight_percentage)), touchedName: true, touchedWeight: true }));
        showFormError('');
        renderRows(); updateTotals();
        $('weightingComponentRows').querySelector('input')?.focus();
    });
    $('weightingSave')?.addEventListener('click', save);
    $('weightingRemove')?.addEventListener('click', askRemove);
    $('weightingRemoveCancel').addEventListener('click', () => { $('weightingRemoveConfirm').hidden = true; $('weightingRemove')?.focus(); });
    $('weightingRemoveConfirmButton').addEventListener('click', removeConfiguration);

    const searchLater = ui.debounce(() => { if ($('weightingSearch').value.trim().length === 1) return; filtersChanged(); }, 300);
    $('weightingSearch').addEventListener('input', searchLater);
    ['weightingStatus', 'weightingYear', 'weightingSemester'].forEach(id => $(id).addEventListener('change', filtersChanged));
    $('weightingChips').addEventListener('click', event => {
        if (event.target.closest('#weightingClearAll')) { clearAll(); return; }
        const chip = event.target.closest('[data-clear]');
        if (!chip) return;
        state.view[chip.dataset.clear] = '';
        applyView(true);
    });
    $('weightingClearFilters').addEventListener('click', clearAll);
    $('weightingRetry').addEventListener('click', () => loadRows());
    window.addEventListener('popstate', () => { readUrl(); if (state.context) applyView(false); });

    // Rows: a click (or Enter / Space) opens the subject's dialog; the checkboxes select subjects for the BCP template.
    // Weights chips: the shared viewport tooltip lists each component and weight.
    window.CsmsViewportTip?.({ root: $('weightingTableWrap'), trigger: '.weighting-area[data-tip]', id: 'weightingTip' });
    $('weightingTableWrap').addEventListener('change', event => {
        const box = event.target;
        if (box.dataset?.select) { const id = Number(box.dataset.select); if (box.checked) state.selected.add(id); else state.selected.delete(id); }
        else if (box.dataset?.selectBlock) box.dataset.selectBlock.split(',').map(Number).forEach(id => { if (box.checked) state.selected.add(id); else state.selected.delete(id); });
        else return;
        renderSelection();
    });
    $('weightingTableWrap').addEventListener('click', event => {
        if (event.target.closest('input, .weighting-check')) return;
        const tr = event.target.closest('[data-row]');
        if (tr) openDialog(Number(tr.dataset.row));
    });
    $('weightingTableWrap').addEventListener('keydown', event => {
        if (event.target.matches?.('[data-row]') && ['Enter', ' '].includes(event.key)) { event.preventDefault(); openDialog(Number(event.target.dataset.row)); }
    });

    // ---------- Apply BCP template (managers, Draft or Returned versions; the server checks both again) ----------
    // The subject area each selected subject's code suggests; "professional" is not a template: Laboratory or Non-Laboratory is chosen.
    const AREA_ORDER = ['general_education', 'professional', 'nstp1', 'nstp2', 'research', 'ojt'];
    const AREA_NAMES = { general_education: 'General Education', professional: 'Professional', nstp1: 'NSTP 1', nstp2: 'NSTP 2', research: 'Research', ojt: 'OJT/Practicum' };
    function suggestArea(code) {
        const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (/^(GE|KOMFIL|FILDIS)/.test(c)) return 'general_education';
        if (/^NSTP1/.test(c)) return 'nstp1';
        if (/^NSTP2/.test(c)) return 'nstp2';
        if (/^PRAC/.test(c)) return 'ojt';
        if (/^CAP/.test(c)) return 'research';
        return 'professional';
    }
    const templateModal = $('templateModal') ? ui.createModal($('templateModal'), { restoreFocus: () => $('weightingApplyTemplate') }) : null;
    const tpl = { groups: [], confirming: false, busy: false };
    const templateOf = key => (state.context?.templates || []).find(t => t.key === key);
    const sharesText = t => t ? weightsText(t.components) : '';
    const configuredRows = () => tpl.groups.flatMap(g => g.rows).filter(r => r.component_count > 0);
    const targetCount = () => { const all = tpl.groups.flatMap(g => g.rows); return $('templateReplace').checked ? all.length : all.filter(r => !r.component_count).length; };
    const groupFor = area => { let g = tpl.groups.find(x => x.area === area); if (!g) { g = { area, rows: [], choice: area === 'professional' ? '' : area }; tpl.groups.push(g); } return g; };
    const sortGroups = () => { tpl.groups = tpl.groups.filter(g => g.rows.length).sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area)); };
    function openTemplate() {
        if (!templateModal || !selectable() || !state.selected.size) return;
        tpl.groups = []; tpl.confirming = false; tpl.busy = false;
        [...state.selected].map(id => state.rows.get(id)).filter(Boolean).forEach(row => groupFor(suggestArea(row.subject_code)).rows.push(row));
        sortGroups();
        $('templateReplace').checked = false;
        $('templateContext').textContent = plural(state.selected.size, 'selected subject', 'selected subjects') + ' · ' + (state.context?.version_label || '');
        renderTemplate();
        templateModal.open();
    }
    // One compact row per area: area dropdown, the weights it applies, the subject chips (each can move to another area).
    function renderTemplate() {
        const configured = configuredRows().length;
        $('templateReplaceWrap').hidden = !configured;
        if (!configured) $('templateReplace').checked = false;
        $('templateReplaceText').textContent = 'Also overwrite subjects that already have weights (' + configured + ')';
        $('templateGroups').innerHTML = tpl.groups.map((g, i) => {
            const t = templateOf(g.choice), missing = !t;
            const options = '<option value="">' + (g.area === 'professional' ? 'Choose Laboratory or Non-Laboratory' : 'Choose an area') + '</option>' +
                (state.context?.templates || []).map(o => '<option value="' + esc(o.key) + '"' + (o.key === g.choice ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
            const chips = g.rows.map(r => '<button type="button" class="csms-chip ' + (r.component_count > 0 ? 'csms-chip--inactive' : 'csms-chip--type') + ' weighting-move" data-move="' + Number(r.id) + '" aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(r.subject_code) + (r.component_count > 0 ? ', already has weights' : '') + '. Move to another area" title="' + esc(r.subject_title) + '">' + esc(r.subject_code) + ' <i class="fa-solid fa-caret-down" aria-hidden="true"></i></button>').join('');
            return '<div class="weighting-area-row" role="listitem"><div class="weighting-area-row__pick"><label class="sr-only" for="templateArea' + i + '">Subject area (suggested ' + esc(AREA_NAMES[g.area]) + ')</label>' +
                '<select class="csms-select" id="templateArea' + i + '" data-template-area="' + i + '"' + (missing ? ' aria-invalid="true" aria-describedby="templateAreaError' + i + '"' : '') + '>' + options + '</select>' +
                (missing ? '<span class="weighting-area-row__error" id="templateAreaError' + i + '">' + (g.area === 'professional' ? 'Choose Laboratory or Non-Laboratory' : 'Choose an area') + '</span>' : '<span class="weighting-area-row__shares">' + esc(sharesText(t)) + '</span>') + '</div>' +
                '<div class="weighting-area-row__chips">' + chips + '</div></div>';
        }).join('');
        renderTemplateFooter();
    }
    function renderTemplateFooter() {
        const n = targetCount(), ready = tpl.groups.length && tpl.groups.every(g => templateOf(g.choice)), overwrite = $('templateReplace').checked ? configuredRows().length : 0;
        $('templateConfirm').hidden = !tpl.confirming;
        $('templateConfirm').textContent = tpl.confirming ? 'This replaces the weights of ' + plural(overwrite, 'subject', 'subjects') + '.' : '';
        $('templateBack').hidden = !tpl.confirming;
        $('templateApply').textContent = tpl.confirming ? 'Overwrite and apply' : 'Apply to ' + plural(n, 'subject', 'subjects');
        $('templateApply').disabled = tpl.busy || !ready || !n;
        $('templateApply').title = !ready ? 'Choose an area for every row first.' : !n ? 'Every selected subject already has weights.' : '';
    }
    // All areas in one go: one request per area (each its own transaction on the server), then one summary.
    async function applyAll() {
        const overwrite = $('templateReplace').checked;
        if (tpl.busy || !tpl.groups.every(g => templateOf(g.choice)) || !targetCount()) return;
        if (overwrite && configuredRows().length && !tpl.confirming) { tpl.confirming = true; renderTemplateFooter(); $('templateBack').focus(); return; }
        tpl.confirming = false; tpl.busy = true; renderTemplateFooter();
        $('templateError').hidden = true;
        let applied = 0, skipped = 0;
        try {
            for (const g of tpl.groups.slice()) {
                const data = new FormData();
                data.set('action', 'template_apply');
                data.set('curriculum_version_id', state.context.version_id);
                data.set('template', g.choice);
                data.set('placement_ids', JSON.stringify(g.rows.map(r => Number(r.id))));
                data.set('replace', overwrite ? '1' : '0');
                const payload = await ui.postForm(api, data);
                applied += Number(payload.applied) || 0; skipped += Number(payload.skipped) || 0;
                g.rows.forEach(r => state.selected.delete(Number(r.id)));
                tpl.groups = tpl.groups.filter(x => x !== g);
            }
            ui.showToast('Weights applied to ' + plural(applied, 'subject', 'subjects') + (skipped ? ' (' + skipped + ' already configured, skipped)' : ''), 'success');
            templateModal.close();
        } catch (error) {
            // Areas already applied stay applied (each is its own transaction); the rest stay in the dialog.
            $('templateError').hidden = false;
            $('templateError').textContent = (applied ? 'Weights applied to ' + plural(applied, 'subject', 'subjects') + '. ' : '') + (error.message || 'The template could not be applied.');
            renderTemplate();
        } finally {
            tpl.busy = false;
            renderTemplateFooter();
            if (applied) await refreshAfterChange();
        }
    }
    const moveMenu = templateModal && window.CsmsMenu ? window.CsmsMenu.create($('templateMoveMenu'), {
        esc,
        onSelect(action, data) {
            const id = Number(data.id), from = tpl.groups.find(g => g.rows.some(r => Number(r.id) === id));
            if (!from || action === from.area) return;
            const row = from.rows.find(r => Number(r.id) === id);
            from.rows = from.rows.filter(r => r !== row);
            groupFor(action).rows.push(row);
            sortGroups(); tpl.confirming = false;
            renderTemplate();
            $('templateGroups').querySelector('[data-move="' + id + '"]')?.focus();
        }
    }) : null;
    if (templateModal) {
        $('weightingApplyTemplate').addEventListener('click', openTemplate);
        $('weightingSelectNot').addEventListener('click', () => {
            if (!selectable()) return;
            state.rows.forEach(row => { if (row.status === 'not_configured') state.selected.add(Number(row.id)); });
            renderSelection();
        });
        $('weightingClearSelection').addEventListener('click', () => { state.selected.clear(); renderSelection(); });
        $('templateReplace').addEventListener('change', () => { tpl.confirming = false; renderTemplateFooter(); });
        $('templateGroups').addEventListener('change', event => {
            const select = event.target.closest('[data-template-area]');
            if (!select) return;
            tpl.groups[Number(select.dataset.templateArea)].choice = select.value;
            tpl.confirming = false;
            renderTemplate();
            $('templateGroups').querySelector('[data-template-area="' + select.dataset.templateArea + '"]')?.focus();
        });
        $('templateGroups').addEventListener('click', event => {
            const chip = event.target.closest('[data-move]');
            if (!chip || !moveMenu) return;
            const from = tpl.groups.find(g => g.rows.some(r => Number(r.id) === Number(chip.dataset.move)));
            moveMenu.open(chip, AREA_ORDER.filter(area => area !== from?.area).map(area => ({ action: area, label: 'Move to ' + AREA_NAMES[area], data: { id: chip.dataset.move } })));
        });
        $('templateApply').addEventListener('click', applyAll);
        $('templateBack').addEventListener('click', () => { tpl.confirming = false; renderTemplateFooter(); $('templateApply').focus(); });
    }

    // ---------- start: the shared context script restores the saved or default selection and drives the bar; we follow it ----------
    async function start() {
        readUrl();
        showPanel('loading');
        try {
            if (!(await ui.fetchJson(api, { action: 'context_options', level: 'program', search: '' })).options.length) { state.panelLocked = true; showPanel('noPrograms'); return; }
        } catch (error) { ui.showToast(error.message || 'Programs could not be loaded.', 'error'); }
        setTimeout(() => { if (!state.panelLocked && !versionId() && !state.context) showPanel('empty'); }, 4000);
    }
    start();
}());
