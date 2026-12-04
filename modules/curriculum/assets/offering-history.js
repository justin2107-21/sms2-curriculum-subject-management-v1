(function () {
    'use strict';
    // Subject Offering History: one page under the shared Program / Curriculum / Version context bar.
    // GET-only. Placement history is derived from stored curriculum placements; offerings are reported by other BCP systems through the
    // Offering API (reported_offerings) and shown apart. Nothing here writes. Same for every program, curriculum, version and role.
    const ui = window.CurriculumUI, root = document.getElementById('offeringHistoryWorkspace');
    if (!ui || !root) return;
    const $ = id => document.getElementById(id), esc = ui.escapeHtml, api = root.dataset.historyApi;
    const state = { context: null, rows: new Map(), request: 0, timer: null, panelLocked: false, cimfSubjectId: null, timelines: new Map(), list: null, last: new Map(), lastDone: null, tipShown: false };
    const details = ui.createModal($('historyDetailsModal'));
    const placementView = window.CurriculumPlacementView;

    // ---- Shared context bar (same engine and lookups as Assignment and Electives; the selection is shared through js/curriculum-context.js) ----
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
    const curriculumId = () => cascade.get(1).getSelectedId() || '';
    const versionId = () => cascade.get(2).getSelectedId() || '';

    // CIMF reads the same context the page shows; the subject comes from the open dialog only.
    window.CSMSPageCIMFContext = () => ({ academic_program_id: state.context?.program_id, curriculum_id: state.context?.curriculum_id, curriculum_version_id: state.context?.version_id });

    const PANELS = { loading: 'historyLoading', noPrograms: 'historyNoPrograms', empty: 'historyEmpty', panel: 'historyPanel' };
    function showPanel(name) { Object.entries(PANELS).forEach(([key, id]) => { $(id).hidden = key !== name; }); }
    const termText = r => [r.year_level, r.semester].filter(Boolean).join(' · ') || '—';

    // ---- Offerings (reported_offerings, via the Offering API): academic_year "YYYY-YYYY", term "1st Semester" / "2nd Semester" / "Summer",
    // status offered / cancelled, section_count, enrolled_count. "Last offered" = the newest offering with status "offered". ----
    const TERM_ORDER = { '1st Semester': 1, '2nd Semester': 2, Summer: 3 };
    const TERM_SHORT = { '1st Semester': '1st Sem', '2nd Semester': '2nd Sem', Summer: 'Summer' };
    const schoolYear = y => 'SY ' + String(y || '').replace('-', '–');
    const newestFirst = (a, b) => String(b.academic_year).localeCompare(String(a.academic_year)) || (TERM_ORDER[b.term] || 0) - (TERM_ORDER[a.term] || 0);
    const lastOffered = rows => (rows || []).filter(r => r.status === 'offered').sort(newestFirst)[0] || null;
    const lastOfferedText = o => o ? esc((TERM_SHORT[o.term] || o.term) + ', ' + schoolYear(o.academic_year)) : NO_OFFERING;
    const NO_OFFERING = '<span class="csms-ctable__muted" title="No offering reported"><span aria-hidden="true">—</span><span class="sr-only">No offering reported</span></span>';
    const LAST_OFFERED_TIP = 'Last offered: latest term this subject was actually offered, as reported to CSMS by another BCP system (e.g. Enrollment or Class Scheduling) through the Offering API.';

    // ---- Loading: the bar changes in bursts (program, curriculum, version), so wait for it to settle ----
    function scheduleLoad() { clearTimeout(state.timer); state.timer = setTimeout(loadContext, 250); }
    async function loadContext() {
        const ticket = ++state.request, version = versionId();
        if (!version) { state.context = null; state.rows.clear(); showPanel('empty'); return; }
        try {
            const record = (await ui.fetchJson(api, { action: 'context', program_id: programId(), curriculum_id: curriculumId(), version_id: version })).record;
            if (ticket !== state.request) return;
            state.context = record; state.timelines.clear(); window.CSMSReference?.mark(Boolean(record.record_source)); showPanel('panel');
            await loadRows(ticket);
        } catch (error) {
            if (ticket !== state.request) return;
            state.context = null; showPanel('empty');
            ui.showToast(error.message || 'The selected version could not be loaded.', 'error');
            window.CSMSContextLoading?.contentFailed();
        } finally {
            if (ticket === state.request) window.CSMSContextLoading?.contentLoaded(version);
        }
    }
    // Every placement of the version, grouped: the list API pages (at most 50 a page), so read the pages one after another.
    const ROWS_PAGE = 50, MAX_PAGES = 200;
    let rowsTicket = 0;
    async function loadRows(ticket = state.request) {
        if (!state.context) return;
        const mine = ++rowsTicket, current = () => ticket === state.request && mine === rowsTicket;
        const query = { action: 'version_subjects', version_id: state.context.version_id, search: $('historySearch').value.trim(), per_page: ROWS_PAGE };
        const rows = []; let page = 1, pages = 1, total = 0;
        do {
            const payload = await ui.fetchJson(api, { ...query, page });
            if (!current()) return;
            if (page === 1) total = Number(payload.pagination.total_records);
            pages = Math.min(MAX_PAGES, Number(payload.pagination.total_pages) || 1);
            rows.push(...payload.subjects);
        } while (++page <= pages);
        state.rows.clear();
        rows.forEach((row, i) => state.rows.set(String(i), row));
        state.list = rows.map((row, i) => Object.assign({}, row, { __index: i }));
        state.last = new Map();
        fillFilterOptions(state.list);
        state.lastDone = fillLastOffered(state.list, current);
        await renderRows(current);
    }
    // ---- Filters (Year, Semester, Type, Offering), applied in the browser to the loaded list, together with the search ----
    const FILTERS = ['historyYearFilter', 'historySemesterFilter', 'historyTypeFilter', 'historyOfferingFilter'];
    const filterValue = id => $(id).value;
    const filtering = () => FILTERS.some(id => filterValue(id) !== '');
    // Year and Semester list only what this version has, in the year blocks' order; a choice that is no longer there falls back to All.
    function fillFilterOptions(rows) {
        const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
        const fill = (id, values, label) => {
            const select = $(id), keep = select.value, first = select.options[0];
            select.replaceChildren(first, ...values.map(v => new Option(label(v), v)));
            select.value = values.includes(keep) ? keep : '';
        };
        const years = [...new Set(rows.map(r => String(r.year_level || '')))].filter(Boolean).sort((a, b) => compare(placementView.yearLabel(a), placementView.yearLabel(b)));
        const slotRank = t => ({ 1: 0, 2: 1 }[placementView.termSlot(t)] ?? 2);
        const terms = [...new Set(rows.map(r => String(r.semester || '')))].filter(Boolean).sort((a, b) => slotRank(a) - slotRank(b) || compare(a, b));
        fill('historyYearFilter', years, placementView.yearLabel);
        fill('historySemesterFilter', terms, t => t);
    }
    function matches(row) {
        const year = filterValue('historyYearFilter'), term = filterValue('historySemesterFilter'), type = filterValue('historyTypeFilter'), offering = filterValue('historyOfferingFilter');
        if (year && String(row.year_level || '') !== year) return false;
        if (term && String(row.semester || '') !== term) return false;
        if (type && String(row.is_required ?? '') !== type) return false;
        if (offering) { const offered = Boolean(state.last.get(String(row.placement_id))); if (offered !== (offering === 'offered')) return false; }
        return true;
    }
    // Draws the filtered list: while a filter or the search is on, empty year / semester blocks are left out; the count is the filtered one.
    async function renderRows(current = () => true) {
        if (!state.list) return;
        if (filterValue('historyOfferingFilter')) { await state.lastDone; if (!current()) return; }
        const narrowed = filtering() || Boolean($('historySearch').value.trim());
        const rows = state.list.filter(matches);
        ui.setCount($('historyCount'), rows.length);
        state.tipShown = false;
        $('historyGroups').innerHTML = placementView.renderVersionGroups(rows, { placement: r => r, id: r => r.placement_id, table: rowsTable, emptySlots: !narrowed });
        $('historyGroups').querySelectorAll('[data-last]').forEach(cell => {
            const key = cell.dataset.last;
            if (state.last.has(key)) cell.innerHTML = lastOfferedText(state.last.get(key));
        });
        $('historyGroups').hidden = !rows.length;
        $('historyNoMatch').hidden = rows.length > 0;
        $('historyNoMatch').querySelector('strong').textContent = narrowed ? 'No subjects match these filters.' : 'No subjects in this version';
        $('historyNoMatch').querySelector('span').textContent = narrowed ? 'Change the search or the filters.' : 'This curriculum version has no subject placements yet.';
    }
    // "Last offered" needs the offering rows, which only the read-only timeline returns: read it for the subjects that have any (a few at a time).
    async function fillLastOffered(rows, current) {
        const queue = rows.filter(r => Number(r.reported_count) > 0 && !(state.context && state.context.record_source));
        const last = state.last;
        const worker = async () => {
            while (queue.length) {
                const row = queue.shift();
                try {
                    const data = await timeline(row.placement_id);
                    if (!current()) return;
                    const found = lastOffered(data.reported && data.reported.rows);
                    last.set(String(Number(row.placement_id)), found);
                    const cell = $('historyGroups').querySelector('[data-last="' + Number(row.placement_id) + '"]');
                    if (cell) cell.innerHTML = lastOfferedText(found);
                } catch (error) { last.set(String(Number(row.placement_id)), null); /* the cell shows "—"; the dialog shows the error if opened */ }
            }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
    }
    async function timeline(placementId) {
        const key = String(placementId);
        if (!state.timelines.has(key)) state.timelines.set(key, ui.fetchJson(api, { action: 'timeline', placement_id: placementId }).catch(error => { state.timelines.delete(key); throw error; }));
        return state.timelines.get(key);
    }
    // Type comes from curriculum_version_subjects.is_required: 1 Required, 0 Optional (the Builder's word). Any other value keeps its own label in grey; none is a dash.
    function typeBadge(value) {
        if (value === null || value === undefined || value === '') return '—';
        const known = String(value) === '1' ? ['Required', 'csms-chip--type'] : String(value) === '0' ? ['Optional', 'history-type--elective'] : [String(value), 'csms-chip--type-unset'];
        return '<span class="csms-chip ' + known[1] + '">' + esc(known[0]) + '</span>';
    }
    function rowsTable(rows) {
        return '<div class="csms-table-scroll"><table class="csms-ctable csms-ctable--plan history-group-table"><colgroup><col class="csms-col-code"><col><col class="history-col-units"><col class="history-col-type"><col class="history-col-last"></colgroup>' +
            '<thead><tr><th scope="col" class="csms-ctable__code">Code</th><th scope="col">Title</th><th scope="col" class="csms-ctable__num">Units</th><th scope="col" class="csms-ctable__center">Type</th><th scope="col" class="csms-ctable__center">Last offered' + lastOfferedInfo() + '</th></tr></thead><tbody>' +
            rows.map(rowHtml).join('') + '</tbody></table></div>';
    }
    // The (i) about "Last offered": once a page, in the first "Last offered" header (renderRows resets the flag before drawing).
    function lastOfferedInfo() {
        if (state.tipShown) return '';
        state.tipShown = true;
        return '<span class="csms-info history-last-info"><button type="button" class="csms-info__btn" aria-label="About Last offered" aria-describedby="lastOfferedTip"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="lastOfferedTip">' + esc(LAST_OFFERED_TIP) + '</span></span>';
    }
    function rowHtml(row) {
        const pending = Number(row.reported_count) > 0 && !(state.context && state.context.record_source);
        return '<tr class="csms-row-click" tabindex="0" data-row="' + row.__index + '" aria-haspopup="dialog" aria-label="View offering history of ' + esc(row.subject_code || 'subject') + '">' +
            '<td class="csms-ctable__code csms-code-cell">' + ui.codeHtml(row.subject_code || '—') + '</td>' +
            '<td>' + esc(row.subject_title || '') + '</td>' +
            '<td class="csms-ctable__num">' + esc(ui.formatUnits(row.units)) + '</td>' +
            '<td class="csms-ctable__center">' + typeBadge(row.is_required) + '</td>' +
            '<td class="csms-ctable__center" data-last="' + Number(row.placement_id) + '">' + (pending ? '<span class="csms-ctable__muted">Loading…</span>' : lastOfferedText(null)) + '</td></tr>';
    }
    const renderGroups = $('historyGroups');

    // ---- Dialog: where the subject appears across the program's versions, and its offering history ----
    // Status: the one derived version status, the same function and chip as the context bar (js/csms-context-bar.js CSMSVersionStatus).
    const versionChip = t => window.CSMSVersionStatus
        ? window.CSMSVersionStatus.chip({ status: t.version_status, review_status: t.review_status, record_source: t.record_source || (t.is_reference ? 'reference' : '') })
        : '<span class="csms-chip csms-chip--draft">' + esc(t.version_status || '') + '</span>';
    const LIFECYCLE = { submit: 'Submitted for review', return: 'Returned', approve: 'Approved', comment: 'Comment' };
    // Cells carry their column name: on narrow screens each row becomes stacked label-and-value lines. Explicit roles keep the table semantics there.
    const cell = (label, html, extra = '') => '<td role="cell" data-label="' + label + '"' + extra + '><div>' + html + '</div></td>';
    const versionName = t => t.curriculum_code + ' · ' + t.version_label;
    // One compact row per version: chevron (only when there are dates to show), name, Current tag; Year & Semester; Type; derived Status.
    // The dates (Effective, Recorded, Submitted for review, Returned, Approved) are a detail row under it, collapsed by default.
    function timelineRow(t, id, open) {
        const lines = (t.effective_academic_year ? '<small>Effective ' + esc(t.effective_academic_year) + '</small>' : '') +
            (t.placement_created_at ? '<small>Recorded ' + esc(ui.formatDate(t.placement_created_at)) + '</small>' : '') +
            (t.lifecycle || []).map(e => '<small>' + esc(LIFECYCLE[e.action] || e.action) + ' ' + esc(ui.formatDate(e.created_at)) + (e.actor_name ? ' · ' + esc(e.actor_name) : '') + '</small>').join('');
        const name = t.curriculum_name && t.curriculum_name !== t.curriculum_code ? t.curriculum_name : '';
        const current = isCurrent(t), expanded = open.has(id), detail = 'history-detail-' + id;
        const toggle = lines
            ? '<button type="button" class="history-toggle" data-toggle="' + id + '" aria-expanded="' + expanded + '" aria-controls="' + detail + '" aria-label="Dates for ' + esc(versionName(t)) + '"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button>'
            : '<span class="history-toggle-space" aria-hidden="true"></span>';
        return '<tr role="row" class="history-row"' + (current ? ' aria-current="true"' : '') + '>' +
            cell('Version', '<span class="history-version">' + toggle + '<strong title="' + esc([t.curriculum_code, name, t.version_label].filter(Boolean).join(' — ')) + '">' + esc(versionName(t)) + '</strong>' +
                (current ? '<span class="csms-chip csms-chip--type history-current">Current</span>' : '') + '</span>') +
            cell('Year &amp; Semester', esc(termText(t))) + cell('Type', typeBadge(t.is_required)) + cell('Status', versionChip(t)) + '</tr>' +
            (lines ? '<tr role="row" class="history-detail" id="' + detail + '"' + (expanded ? '' : ' hidden') + '><td role="cell" colspan="4" data-label="Dates"><div>' + lines + '</div></td></tr>' : '');
    }
    function offeringRow(r) {
        const num = ' class="csms-ctable__num"';
        return '<tr role="row">' + cell('School year', esc(schoolYear(r.academic_year))) + cell('Term', esc(r.term)) +
            cell('Status', r.status === 'offered' ? '<span class="csms-chip csms-chip--approved">Offered</span>' : '<span class="csms-chip csms-chip--archived">Cancelled</span>') +
            cell('Sections', esc(r.section_count), num) + cell('Enrolled', r.enrolled_count == null ? '—' : esc(r.enrolled_count), num) + '</tr>';
    }
    // The version selected in the context bar first ("Current"), then newest first (version created, then id).
    const isCurrent = t => Boolean(state.context) && String(t.version_id) === String(state.context.version_id);
    const versionsNewestFirst = list => list.slice().sort((a, b) => (isCurrent(b) - isCurrent(a))
        || String(b.version_created_at || '').localeCompare(String(a.version_created_at || '')) || Number(b.version_id) - Number(a.version_id));

    // ---- Sections, drawn from data: count pill; the first 5 rows and "Show all N"; above 8 rows a search box (searching shows every match). ----
    const LIMIT = 5, SEARCH_OVER = 8;
    const sections = {
        Appears: { body: 'historyTimelineRows', wrap: 'historyAppearsWrap', row: timelineRow, text: t => [t.curriculum_code, t.curriculum_name, t.version_label, t.effective_academic_year, termText(t)].filter(Boolean).join(' ').toLowerCase() },
        Offerings: { body: 'historyOfferingsRows', wrap: 'historyOfferingsWrap', row: offeringRow, text: r => [schoolYear(r.academic_year), r.academic_year, r.term].join(' ').toLowerCase() }
    };
    Object.values(sections).forEach(s => Object.assign(s, { items: [], all: 0, showAll: false, query: '', open: new Set() }));
    function setSection(key, items, all = items.length) {
        const s = sections[key], search = $('history' + key + 'Search');
        Object.assign(s, { items, all, showAll: false, query: '' }); s.open.clear();
        search.value = ''; search.hidden = items.length <= SEARCH_OVER;
        drawSection(key);
    }
    function drawSection(key) {
        const s = sections[key], more = $('history' + key + 'More');
        const matches = s.query ? s.items.filter(item => s.text(item).includes(s.query)) : s.items;
        const shown = s.query || s.showAll ? matches : matches.slice(0, LIMIT);
        $(s.body).innerHTML = shown.map(item => s.row(item, key + '-' + s.items.indexOf(item), s.open)).join('');
        $(s.wrap).hidden = !shown.length;
        $('history' + key + 'NoMatch').hidden = !(s.query && !matches.length);
        $('history' + key + 'Count').textContent = s.query ? matches.length + ' of ' + s.items.length : String(s.all);
        more.hidden = shown.length >= matches.length;
        more.textContent = 'Show all ' + matches.length;
    }
    function showAll(key) {
        sections[key].showAll = true; drawSection(key);
        // The button is gone: focus moves to the first row it revealed (its toggle when it has one, else the list).
        const rows = $(sections[key].body).querySelectorAll('tr:not(.history-detail)');
        const first = rows[LIMIT];
        (first && first.querySelector('[data-toggle]') || $(sections[key].wrap)).focus?.();
    }
    function toggleDetail(key, button) {
        const open = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(open));
        $(button.getAttribute('aria-controls')).hidden = !open;
        if (open) sections[key].open.add(button.dataset.toggle); else sections[key].open.delete(button.dataset.toggle);
    }
    function renderOfferings(rep) {
        const rows = ((rep && rep.rows) || []).slice().sort(newestFirst), total = Math.max(Number(rep && rep.total) || 0, rows.length);
        setSection('Offerings', rows, total);
        $('historyOfferingsEmpty').hidden = rows.length > 0;
        const note = $('historyOfferingsNote');
        note.hidden = !(total > rows.length);
        note.textContent = note.hidden ? '' : 'Showing the newest ' + rows.length + ' of ' + total + ' offerings.';
    }

    async function showDetails(i) {
        const row = state.rows.get(String(i)); if (!row || state.opening) return;
        state.opening = true; // a double click must not open the dialog twice (the second opening would lose the row to return focus to)
        try {
            const data = await timeline(row.placement_id);
            const s = data.subject;
            // Header: code as the title, subject title under it (the printed code and title for the CHED reference come from the list row).
            $('historyDetailsCode').textContent = row.subject_code || s.current_code || '—';
            $('historyDetailsTitle').textContent = row.subject_title || s.current_title || '';
            state.cimfSubjectId = String(s.id);
            const units = row.units != null ? row.units : s.current_units;
            // Units and this version's Type, at the right end of the first heading's line (shared .usage-chips).
            $('historyChips').innerHTML = '<span>' + esc(units != null ? ui.formatUnits(units) : '—') + ' Units</span>' + (row.is_required === null || row.is_required === undefined || row.is_required === '' ? '' : typeBadge(row.is_required));
            setSection('Appears', versionsNewestFirst(data.timeline));
            renderOfferings(data.reported);
            // A CHED reference course is a subjects row too (reused or flagged), so it gets the same link as any other.
            const master = $('historySubjectLink');
            master.hidden = root.dataset.canSubjects !== '1';
            master.href = 'subjects.php?subject_id=' + Number(s.id);
            $('historyMappingLink').href = 'subject_mapping.php?version_id=' + Number(state.context.version_id) + '&subject_id=' + Number(row.subject_id);
            // Focus the clicked row first, so closing the dialog returns focus to it.
            $('historyGroups').querySelector?.('tr[data-row="' + Number(i) + '"]')?.focus({ preventScroll: true });
            details.open();
            $('historyModalScroll').scrollTop = 0;
        } catch (error) { ui.showToast(error.message || 'Offering history could not be loaded.', 'error'); }
        finally { state.opening = false; }
    }
    $('historySummarizeButton').addEventListener('click', () => {
        if (!window.CSMSCIMF || !state.cimfSubjectId) { ui.showToast('CIMF is not available on this page.', 'error'); return; }
        details.close();
        window.CSMSCIMF.open('summarize', { subject_id: state.cimfSubjectId });
    });
    renderGroups.addEventListener('click', e => { const tr = e.target.closest('tr[data-row]'); if (tr) showDetails(tr.dataset.row); });
    renderGroups.addEventListener('keydown', e => { if (['Enter', ' '].includes(e.key) && e.target.matches?.('tr[data-row]')) { e.preventDefault(); showDetails(e.target.dataset.row); } });
    $('historySearch').addEventListener('input', ui.debounce(() => { loadRows().catch(e => ui.showToast(e.message, 'error')); }, 300));
    FILTERS.forEach(id => $(id).addEventListener('change', () => { const mine = rowsTicket; renderRows(() => mine === rowsTicket).catch(e => ui.showToast(e.message, 'error')); }));

    // ---- Tooltips inside the dialog: the dialog scrolls (overflow clips an absolutely placed tip), so a tip is placed with fixed positioning
    // inside the visible part of the dialog, whichever side has room. Shown by the shared CSS on hover and keyboard focus; we only place it.
    // The "Last offered" (i) in a table header uses the same placement inside the window (the semester cards clip overflow).
    function placeTip(info, box = $('historyDetailsModal').querySelector('.modal-dialog')) {
        const tip = info.querySelector('.csms-info__tip'), button = info.querySelector('.csms-info__btn');
        if (!tip || !button) return;
        const d = box ? box.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }, b = button.getBoundingClientRect(), margin = 12;
        const left0 = Math.max(d.left, 0), right0 = Math.min(d.right, window.innerWidth), top0 = Math.max(d.top, 0), bottom0 = Math.min(d.bottom, window.innerHeight);
        tip.style.position = 'fixed'; tip.style.right = 'auto'; tip.style.bottom = 'auto';
        tip.style.width = Math.min(352, right0 - left0 - 2 * margin) + 'px';
        const w = tip.offsetWidth, h = tip.offsetHeight;
        tip.style.left = Math.round(Math.min(Math.max(b.left + b.width / 2 - w / 2, left0 + margin), right0 - margin - w)) + 'px';
        const below = b.bottom + 6, above = b.top - 6 - h;
        tip.style.top = Math.round(below + h <= bottom0 - margin || above < top0 + margin ? below : above) + 'px';
    }
    // One delegated pair for both section tips. Any of the scroll boxes can move an open tip (capture sees them all).
    const dialog = $('historyDialog');
    ['mouseover', 'focusin'].forEach(type => dialog.addEventListener(type, e => { const info = e.target.closest?.('.csms-info'); if (info) placeTip(info); }));
    ['mouseover', 'focusin'].forEach(type => renderGroups.addEventListener(type, e => { const info = e.target.closest?.('.csms-info'); if (info) placeTip(info, null); }));
    window.addEventListener('scroll', () => { const open = renderGroups.querySelector('.csms-info:hover, .csms-info:focus-within'); if (open) placeTip(open, null); }, true);
    dialog.addEventListener('scroll', () => { const open = document.querySelector('#historyDetailsModal .csms-info:hover, #historyDetailsModal .csms-info:focus-within'); if (open) placeTip(open); }, true);
    Object.keys(sections).forEach(key => {
        $('history' + key + 'Search').addEventListener('input', e => { sections[key].query = e.target.value.trim().toLowerCase(); drawSection(key); });
        $('history' + key + 'More').addEventListener('click', () => showAll(key));
        $(sections[key].body).addEventListener('click', e => { const button = e.target.closest?.('[data-toggle]'); if (button) toggleDetail(key, button); });
    });
    // Focus rests on the dialog itself after a click on plain text (Escape and Tab keep working); Shift+Tab from there stays inside.
    dialog.addEventListener('keydown', e => {
        if (e.key !== 'Tab' || !e.shiftKey || e.target !== dialog) return;
        e.preventDefault();
        const items = dialog.querySelectorAll('button:not([disabled]), a[href]:not([hidden])'); items[items.length - 1]?.focus();
    });

    // ---- Start: the shared context script restores the saved or default selection and drives the bar; we follow it ----
    async function start() {
        showPanel('loading');
        try {
            if (!(await ui.fetchJson(api, { action: 'context_options', level: 'program', search: '' })).options.length) { state.panelLocked = true; showPanel('noPrograms'); return; }
        } catch (error) { ui.showToast(error.message || 'Programs could not be loaded.', 'error'); }
        // Nothing saved and no version the user may open: stop showing "loading".
        setTimeout(() => { if (!state.panelLocked && !versionId() && !state.context) showPanel('empty'); }, 4000);
    }
    start();
}());
