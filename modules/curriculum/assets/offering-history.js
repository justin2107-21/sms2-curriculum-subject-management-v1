(function () {
    'use strict';
    // Subject Offering History: one page under the shared Program / Curriculum / Version context bar.
    // GET-only. Placement history is derived from stored curriculum placements; reported offerings come from other subsystems and are shown apart. Nothing here writes.
    const ui = window.CurriculumUI, root = document.getElementById('offeringHistoryWorkspace');
    if (!ui || !root) return;
    const $ = id => document.getElementById(id), esc = ui.escapeHtml, api = root.dataset.historyApi;
    const state = { context: null, rows: new Map(), page: 1, request: 0, timer: null, panelLocked: false, cimfSubjectId: null };
    const details = ui.createModal($('historyDetailsModal'));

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
    const statusChip = status => '<span class="csms-chip csms-chip--' + esc(status) + '">' + esc(ui.statusLabel ? ui.statusLabel(status) : String(status).charAt(0).toUpperCase() + String(status).slice(1)) + '</span>';
    const termText = r => [r.year_level, r.semester].filter(Boolean).join(' · ') || '—';

    // ---- Loading: the bar changes in bursts (program, curriculum, version), so wait for it to settle ----
    function scheduleLoad() { clearTimeout(state.timer); state.timer = setTimeout(() => { state.page = 1; loadContext(); }, 250); }
    async function loadContext() {
        const ticket = ++state.request, version = versionId();
        if (!version) { state.context = null; state.rows.clear(); showPanel('empty'); return; }
        try {
            const record = (await ui.fetchJson(api, { action: 'context', program_id: programId(), curriculum_id: curriculumId(), version_id: version })).record;
            if (ticket !== state.request) return;
            state.context = record; window.CSMSReference?.mark(Boolean(record.record_source)); showPanel('panel');
            await loadRows(ticket);
        } catch (error) {
            if (ticket !== state.request) return;
            state.context = null; showPanel('empty');
            ui.showToast(error.message || 'The selected version could not be loaded.', 'error');
        }
    }
    async function loadRows(ticket = state.request) {
        if (!state.context) return;
        const payload = await ui.fetchJson(api, { action: 'version_subjects', version_id: state.context.version_id, search: $('historySearch').value.trim(), page: state.page, per_page: $('historyPerPage').value });
        if (ticket !== state.request) return;
        state.rows.clear();
        ui.setCount($('historyCount'), Number(payload.pagination.total_records));
        $('historyRows').innerHTML = payload.subjects.map((row, i) => { state.rows.set(String(i), row); return rowHtml(row, i); }).join('');
        $('historyTable').closest('.csms-page-table').hidden = !payload.subjects.length;
        $('historyNoMatch').hidden = payload.subjects.length > 0;
        $('historyNoMatch').querySelector('strong').textContent = $('historySearch').value.trim() ? 'No subjects match' : 'No subjects in this version';
        $('historyNoMatch').querySelector('span').textContent = $('historySearch').value.trim() ? 'Change the search.' : 'This curriculum version has no subject placements yet.';
        ui.renderPagination($('historyPagination'), payload.pagination, page => { state.page = page; loadRows().catch(e => ui.showToast(e.message, 'error')); });
    }
    const plural = (n, one) => n + ' ' + one + (Number(n) === 1 ? '' : 's');
    const typeText = row => Number(row.is_required) === 1 ? 'Required' : 'Elective';
    function rowHtml(row, i) {
        // A CHED reference row never shows BCP history counts: the "versions" cell says it is the reference and nothing is reported against it.
        const reference = Boolean(state.context && state.context.record_source);
        const tail = reference ? '<td><span class="csms-chip csms-chip--draft">Reference - CHED sample</span></td><td class="csms-ctable__num">-</td></tr>'
            : '<td>' + esc(plural(row.version_count, 'version')) + '</td><td class="csms-ctable__num">' + (Number(row.reported_count) > 0 ? esc(row.reported_count) : '-') + '</td></tr>';
        return '<tr class="csms-row-click" tabindex="0" data-row="' + i + '" aria-haspopup="dialog" aria-label="View version history of ' + esc(row.subject_code || 'subject') + '">' +
            '<td class="csms-ctable__code csms-code-cell">' + esc(row.subject_code || '—') + '</td>' +
            '<td>' + esc(row.subject_title || '') + '</td>' +
            '<td class="csms-ctable__num">' + esc(ui.formatUnits(row.units)) + '</td>' +
            '<td>' + esc(termText(row)) + '</td><td>' + typeText(row) + '</td>' + tail;
    }

    // ---- Dialog: where the subject appears across the program's versions ----
    // One status chip per version row: a BCP version shows its lifecycle status; the CHED reference shows only "Reference - CHED sample"
    // (it is stored as an archived version, which says nothing useful about it).
    const REFERENCE_LABEL = 'Reference - CHED sample';
    const capital = text => String(text || '').charAt(0).toUpperCase() + String(text || '').slice(1);
    const rowStatusChip = t => t.is_reference
        ? '<span class="csms-chip csms-chip--draft">' + REFERENCE_LABEL + '</span>'
        : '<span class="csms-chip csms-chip--' + esc(t.version_status) + '">' + esc(capital(ui.statusLabel ? ui.statusLabel(t.version_status) : t.version_status)) + '</span>';
    const LIFECYCLE = { submit: 'Submitted for review', return: 'Returned', approve: 'Approved', comment: 'Comment' };
    function timelineRow(t) {
        const events = (t.lifecycle || []).map(e => '<small>' + esc(LIFECYCLE[e.action] || e.action) + ' ' + esc(ui.formatDate(e.created_at)) + (e.actor_name ? ' · ' + esc(e.actor_name) : '') + '</small>').join('');
        const name = t.curriculum_name && t.curriculum_name !== t.curriculum_code ? t.curriculum_name : '';
        return '<tr' + (t.is_selected ? ' aria-current="true"' : '') + '><td><strong title="' + esc(name ? t.curriculum_code + ' — ' + name : t.curriculum_code) + '">' + esc(t.curriculum_code) + ' · ' + esc(t.version_label) + '</strong>' +
            (t.effective_academic_year ? '<small>Effective ' + esc(t.effective_academic_year) + '</small>' : '') +
            (t.placement_created_at ? '<small>Recorded ' + esc(ui.formatDate(t.placement_created_at)) + '</small>' : '') + events + '</td>' +
            '<td>' + esc(termText(t)) + '</td><td>' + typeText(t) + '</td><td>' + rowStatusChip(t) + '</td></tr>';
    }
    // Reported offerings: read-only rows from other subsystems, shown apart from the placement timeline.
    const FLAGS = { not_in_program_curriculum: 'Not in program curriculum', subject_inactive: 'Subject inactive', program_inactive: 'Program inactive' };
    const flagChips = flags => (flags || []).map(f => '<span class="csms-chip csms-chip--under_review">' + esc(FLAGS[f] || String(f).replaceAll('_', ' ')) + '</span>').join(' ') || '—';
    function reportedRow(r) {
        return '<tr><td>' + esc(r.academic_year) + '</td><td>' + esc(r.term) + '</td><td><span class="csms-chip csms-chip--' + (r.status === 'offered' ? 'active' : 'archived') + '">' + (r.status === 'offered' ? 'Offered' : 'Cancelled') + '</span></td>' +
            '<td class="csms-ctable__num">' + esc(r.section_count) + '</td><td class="csms-ctable__num">' + (r.enrolled_count == null ? '—' : esc(r.enrolled_count)) + '</td>' +
            '<td>' + flagChips(r.flags) + '</td><td>' + esc(r.source_system) + (r.is_demo ? ' <span class="csms-chip csms-chip--type">Demo</span>' : '') + '</td><td>' + esc(ui.formatDate(r.received_at)) + '</td></tr>';
    }
    function renderReported(rep) {
        const rows = (rep && rep.rows) || [];
        $('historyReportedWrap').hidden = !rows.length;
        $('historyReportedEmpty').hidden = rows.length > 0;
        $('historyReportedRows').innerHTML = rows.map(reportedRow).join('');
        const note = $('historyReportedNote');
        note.hidden = !(rep && rep.total > rows.length);
        note.textContent = note.hidden ? '' : 'Showing ' + rows.length + ' of ' + rep.total + ' reported offerings, newest academic year first.';
    }
    async function showDetails(i) {
        const row = state.rows.get(String(i)); if (!row) return;
        try {
            const data = await ui.fetchJson(api, { action: 'timeline', placement_id: row.placement_id });
            const s = data.subject, p = data.program;
            // Title and code come from the list row (the printed code for the CHED reference); the summary strip is Program, Units, Subject Master link.
            $('historyDetailsTitle').textContent = row.subject_title || s.current_title || 'Subject';
            $('historyDetailsContext').textContent = row.subject_code || s.current_code || '—';
            state.cimfSubjectId = String(s.id);
            const referenceOnly = data.timeline.length > 0 && data.timeline.every(t => t.is_reference);
            const units = row.units != null ? row.units : s.current_units;
            const masterLink = referenceOnly ? '<span class="csms-ctable__muted">Reference only</span>'
                : root.dataset.canSubjects === '1' ? '<a class="history-link" href="subjects.php?subject_id=' + Number(s.id) + '">Open in Subject Master</a>' : '<span class="csms-ctable__muted">—</span>';
            $('historyDetailsBody').innerHTML = '<div><dt>Program</dt><dd title="' + esc(p.name) + '">' + esc(p.code) + '</dd></div>' +
                '<div><dt>Units</dt><dd>' + esc(units != null ? ui.formatUnits(units) : '—') + '</dd></div>' +
                '<div><dt class="sr-only">Subject Master</dt><dd>' + masterLink + '</dd></div>';
            $('historyTimelineRows').innerHTML = data.timeline.map(timelineRow).join('');
            renderReported(data.reported);
            $('historyMappingLink').href = 'subject_mapping.php?version_id=' + Number(state.context.version_id) + '&subject_id=' + Number(row.subject_id);
            // Same comparison screen Curriculum Builder opens; it only works for a revised version with a recorded original.
            const c = state.context, link = $('historyCompareLink');
            $('historyCompareWrap').hidden = !(c && c.version_role === 'proposed' && c.baseline_version_id);
            if (!$('historyCompareWrap').hidden) link.href = 'curriculum_history_view.php?program_id=' + Number(c.program_id) + '&curriculum_id=' + Number(c.curriculum_id) + '&version_id=' + Number(c.version_id) + '&subject_id=' + Number(row.subject_id);
            details.open();
        } catch (error) { ui.showToast(error.message || 'Version history could not be loaded.', 'error'); }
    }
    $('historySummarizeButton').addEventListener('click', () => {
        if (!window.CSMSCIMF || !state.cimfSubjectId) { ui.showToast('CIMF is not available on this page.', 'error'); return; }
        details.close();
        window.CSMSCIMF.open('summarize', { subject_id: state.cimfSubjectId });
    });
    $('historyRows').addEventListener('click', e => { const tr = e.target.closest('tr[data-row]'); if (tr) showDetails(tr.dataset.row); });
    $('historyRows').addEventListener('keydown', e => { if (['Enter', ' '].includes(e.key) && e.target.matches?.('tr[data-row]')) { e.preventDefault(); e.target.click(); } });
    $('historySearch').addEventListener('input', ui.debounce(() => { state.page = 1; loadRows().catch(e => ui.showToast(e.message, 'error')); }, 300));
    $('historyPerPage').addEventListener('change', () => { state.page = 1; loadRows().catch(e => ui.showToast(e.message, 'error')); });

    // ---- Tooltips inside the dialog: the dialog scrolls (overflow clips an absolutely placed tip), so a tip is placed with fixed positioning
    // inside the visible part of the dialog, whichever side has room. Shown by the shared CSS on hover and keyboard focus; we only place it.
    function placeTip(info) {
        const tip = info.querySelector('.csms-info__tip'), button = info.querySelector('.csms-info__btn'), dialog = $('historyDetailsModal').querySelector('.modal-dialog');
        if (!tip || !button || !dialog) return;
        const d = dialog.getBoundingClientRect(), b = button.getBoundingClientRect(), margin = 12;
        const left0 = Math.max(d.left, 0), right0 = Math.min(d.right, window.innerWidth), top0 = Math.max(d.top, 0), bottom0 = Math.min(d.bottom, window.innerHeight);
        tip.style.position = 'fixed'; tip.style.right = 'auto'; tip.style.bottom = 'auto';
        tip.style.width = Math.min(352, right0 - left0 - 2 * margin) + 'px';
        const w = tip.offsetWidth, h = tip.offsetHeight;
        tip.style.left = Math.round(Math.min(Math.max(b.left + b.width / 2 - w / 2, left0 + margin), right0 - margin - w)) + 'px';
        const below = b.bottom + 6, above = b.top - 6 - h;
        tip.style.top = Math.round(below + h <= bottom0 - margin || above < top0 + margin ? below : above) + 'px';
    }
    document.querySelectorAll('#historyDetailsModal .csms-info').forEach(info => {
        ['mouseenter', 'focusin'].forEach(type => info.addEventListener(type, () => placeTip(info)));
    });
    $('historyDetailsModal').querySelector('.modal-dialog').addEventListener('scroll', () => { const open = document.querySelector('#historyDetailsModal .csms-info:hover, #historyDetailsModal .csms-info:focus-within'); if (open) placeTip(open); });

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
