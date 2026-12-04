(function () {
    'use strict';

    // Subject Equivalency Tool: one page. The records table is the main view; one dialog records, edits or shows a decision with the
    // stored evidence of both subjects side by side. Decisions are human-only; CIMF only explains.
    // Everything that scales is server-side: search, filters, sort, paging and the total. The page never loads or filters all records.
    const workspace = document.getElementById('subjectEquivalencyWorkspace');
    const ui = window.CurriculumUI;
    if (!workspace || !ui) return;

    const $ = id => document.getElementById(id);
    const esc = ui.escapeHtml;
    const endpoint = workspace.dataset.equivalencyApi;
    const canManage = workspace.dataset.canManage === '1';
    const REASON_MIN = Number(workspace.dataset.reasonMin) || 10;
    const REASON_MAX = Number(workspace.dataset.reasonMax) || 4000;
    const SEARCH_MIN = 2;
    const DECISIONS = {
        equivalent: ['Equivalent', 'csms-chip--approved'],
        not_equivalent: ['Not equivalent', 'csms-chip--returned'],
        needs_review: ['Needs review', 'csms-chip--under_review']
    };
    const state = { records: new Map(), request: 0, abort: null, compareRequest: 0, loaded: false, filterOptionsLoaded: false, programs: new Map(), reviewerLabel: '', reviewerReady: true,
        mode: 'create', record: null, comparison: null, archiveId: null,
        // adopted: the picked pair already had a record (subjects stay changeable). authored / touched: what the user entered or left.
        adopted: false, authored: { decision: false, reason: false }, touched: { decision: false, reason: false }, baselineReason: '',
        picks: { A: null, B: null }, autoCimf: false, prefilled: false, shownPair: '', saving: false, cimfBusy: false, opener: null, openedAs: 'create', confirmReturn: null,
        view: { search: '', decision_status: '', status: 'active', academic_program_id: '', reviewed_by: '', reviewed_from: '', reviewed_to: '', range: '', reason: '', sort: 'reviewed_at', direction: 'desc', page: 1, per_page: 20 } };

    const dialogElement = $('equivalencyDialog');
    const dialog = ui.createModal(dialogElement, { restoreFocus: () => $('equivalencySearch') });
    const archiveDialog = ui.createModal($('equivalencyArchiveDialog'));
    const form = $('equivalencyForm');
    const decisionFields = $('equivalencyDecisionFields');
    const decisionGroup = $('equivalencyDecision');
    const decisionRadios = Array.from(decisionGroup.querySelectorAll('input[type="radio"]'));
    const dialogPanel = dialogElement.querySelector('.modal-dialog');
    const cimfButton = $('equivalencyCimf');
    const reasonInput = $('equivalencyReasonText');
    const saveButton = $('equivalencySave');

    // ---------- shared formatting ----------
    function decisionChip(record) {
        if (record.archived_at) return '<span class="csms-chip csms-chip--archived">Archived</span>';
        const [label, css] = DECISIONS[record.decision_status] || ['Needs review', 'csms-chip--under_review'];
        return '<span class="csms-chip ' + css + '">' + esc(label) + '</span>';
    }
    function decisionLabel(status) { return (DECISIONS[status] || ['Needs review'])[0]; }
    function reviewerName(record) {
        return [record.reviewer_first_name, record.reviewer_last_name].filter(Boolean).join(' ').trim() || record.reviewer_username || 'Not recorded';
    }
    function dateTime(value) {
        if (!value) return 'Not recorded';
        const date = new Date(String(value).replace(' ', 'T'));
        if (Number.isNaN(date.getTime())) return String(value);
        return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
    }
    const notRecorded = '<span class="csms-sub">Not recorded</span>';
    function subjectCell(code, title) { return '<strong class="csms-ctable__code csms-code-cell">' + esc(code) + '</strong><span class="csms-sub">' + esc(title) + '</span>'; }
    function pairLabel(record) { return record.subject_a_code + ' and ' + record.subject_b_code; }
    function plural(count, one, many) { return count + ' ' + (count === 1 ? one : many); }

    // ---------- list state in the URL (refresh, back and share keep the filters) ----------
    const URL_KEYS = { q: 'search', decision: 'decision_status', status: 'status', program: 'academic_program_id', reviewer: 'reviewed_by', from: 'reviewed_from', to: 'reviewed_to', range: 'range', reason: 'reason', sort: 'sort', dir: 'direction', page: 'page', per_page: 'per_page' };
    const SORTS = ['subject_a', 'subject_b', 'decision', 'reviewed_at'];
    const DEFAULTS = { status: 'active', sort: 'reviewed_at', direction: 'desc', page: 1, per_page: 20 };
    function readUrl() {
        const params = new URLSearchParams(window.location.search);
        const view = state.view;
        Object.entries(URL_KEYS).forEach(([key, field]) => { view[field] = params.has(key) ? params.get(key) : (DEFAULTS[field] ?? ''); });
        if (!['', 'today', '7', '30', 'custom'].includes(view.range)) view.range = '';
        if (!view.range && (view.reviewed_from || view.reviewed_to)) view.range = 'custom';
        view.page = Math.max(1, parseInt(view.page, 10) || 1);
        view.per_page = [10, 20, 50, 100].includes(parseInt(view.per_page, 10)) ? parseInt(view.per_page, 10) : 20;
        if (!SORTS.includes(view.sort)) view.sort = 'reviewed_at';
        if (!['asc', 'desc'].includes(view.direction)) view.direction = 'desc';
        if (!['active', 'archived', 'all'].includes(view.status)) view.status = 'active';
    }
    function writeUrl(push) {
        const params = new URLSearchParams();
        Object.entries(URL_KEYS).forEach(([key, field]) => {
            const value = state.view[field];
            if (value !== '' && value !== null && value !== undefined && String(value) !== String(DEFAULTS[field] ?? '')) params.set(key, String(value));
        });
        const query = params.toString();
        const url = window.location.pathname + (query ? '?' + query : '');
        if (url !== window.location.pathname + window.location.search) window.history[push ? 'pushState' : 'replaceState'](null, '', url);
    }
    function syncControls() {
        const view = state.view;
        $('equivalencySearch').value = view.search;
        $('equivalencyDecisionFilter').value = view.decision_status;
        $('equivalencyStatus').value = view.status;
        $('equivalencyPerPage').value = String(view.per_page);
        $('equivalencyProgram').value = view.academic_program_id || 'all';
        $('equivalencyProgram').dispatchEvent(new Event('csms:picker-sync'));
        $('equivalencyRange').value = view.range;
        $('equivalencyFromWrap').hidden = $('equivalencyToWrap').hidden = view.range !== 'custom';
        $('equivalencyFrom').value = view.reviewed_from;
        $('equivalencyTo').value = view.reviewed_to;
        $('equivalencyReason').value = view.reason;
        document.querySelectorAll('.equivalency-sort').forEach(button => {
            const active = button.dataset.sort === view.sort;
            button.closest('th').setAttribute('aria-sort', active ? (view.direction === 'asc' ? 'ascending' : 'descending') : 'none');
            button.dataset.dir = active ? view.direction : '';
            button.innerHTML = esc(button.dataset.label) + (active ? ' <i class="fa-solid fa-arrow-' + (view.direction === 'asc' ? 'up' : 'down') + ' equivalency-sort__icon" aria-hidden="true"></i>' : '');
        });
    }

    // ---------- filters: chips and counters ----------
    function selectedText(select) { return select.selectedOptions[0]?.textContent || select.value; }
    function activeFilters() {
        const view = state.view, filters = [];
        if (view.search) filters.push(['search', 'Search: ' + view.search, '']);
        if (view.decision_status) filters.push(['decision_status', 'Decision: ' + decisionLabel(view.decision_status), '']);
        if (view.status !== 'active') filters.push(['status', 'Status: ' + selectedText($('equivalencyStatus')), '']);
        if (view.academic_program_id) { const program = state.programs.get(String(view.academic_program_id)); filters.push(['academic_program_id', 'Program: ' + (program ? program.code : '#' + view.academic_program_id), program ? program.code + ' — ' + program.name : '']); }
        if (view.reviewed_by) filters.push(['reviewed_by', 'Reviewed by: ' + (state.reviewerLabel || '#' + view.reviewed_by), '']);
        if (view.range && view.range !== 'custom') filters.push(['range', 'Reviewed: ' + selectedText($('equivalencyRange')), '']);
        if (view.range === 'custom' && view.reviewed_from) filters.push(['reviewed_from', 'From: ' + view.reviewed_from, '']);
        if (view.range === 'custom' && view.reviewed_to) filters.push(['reviewed_to', 'To: ' + view.reviewed_to, '']);
        if (view.reason) filters.push(['reason', view.reason === 'has' ? 'Has reason' : 'Missing reason', '']);
        return filters;
    }
    function setMore(open) { $('equivalencyMore').hidden = !open; $('equivalencyMoreToggle').setAttribute('aria-expanded', open ? 'true' : 'false'); }
    function renderChips() {
        const filters = activeFilters();
        const chips = $('equivalencyChips');
        chips.hidden = filters.length === 0;
        chips.innerHTML = filters.map(([field, label, tip]) => '<button type="button" class="csms-chip csms-chip--type equivalency-chip" data-clear="' + esc(field) + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + ' aria-label="Remove filter ' + esc(tip || label) + '">' + esc(label) + ' <i class="fa-solid fa-xmark" aria-hidden="true"></i></button>').join('') +
            (filters.length ? '<button type="button" class="csms-link" id="equivalencyClearAll">Clear all</button>' : '');
        const extra = ['academic_program_id', 'reviewed_by', 'range', 'reason'].filter(field => state.view[field]).length;
        $('equivalencyMoreCount').hidden = extra === 0;
        $('equivalencyMoreCount').textContent = String(extra);
        if (extra && $('equivalencyMore').hidden) setMore(true);
    }
    function clearField(field) {
        const view = state.view;
        if (field === 'range') { view.range = ''; view.reviewed_from = ''; view.reviewed_to = ''; }
        else if (field === 'reviewed_by') { view.reviewed_by = ''; state.reviewerLabel = ''; pickers.reviewer?.clear(false); }
        else view[field] = field === 'status' ? 'active' : '';
        if (!view.reviewed_from && !view.reviewed_to && view.range === 'custom') view.range = '';
    }
    function clearAll() {
        ['search', 'decision_status', 'academic_program_id', 'reviewed_by', 'range', 'reason'].forEach(clearField);
        state.view.status = 'active';
        state.view.page = 1;
        applyView(true);
    }

    // ---------- records table ----------
    function showListState(which, message) {
        $('equivalencyLoading').hidden = which !== 'loading';
        $('equivalencyEmpty').hidden = which !== 'empty';
        $('equivalencyError').hidden = which !== 'error';
        $('equivalencyList').hidden = !['list', 'nomatch'].includes(which);
        $('equivalencyNoMatch').hidden = which !== 'nomatch';
        $('equivalencyTableWrap').hidden = which !== 'list';
        $('equivalencyPagination').hidden = which !== 'list';
        if (which === 'error') $('equivalencyErrorText').textContent = message || '';
    }
    function recordRow(record) {
        const id = Number(record.id);
        const reason = String(record.remarks || '').trim();
        return '<tr class="csms-row-click" tabindex="0" data-row="' + id + '" aria-haspopup="dialog" aria-label="View the decision for ' + esc(pairLabel(record)) + '">' +
            '<td>' + subjectCell(record.subject_a_code, record.subject_a_title) + '</td>' +
            '<td>' + subjectCell(record.subject_b_code, record.subject_b_title) + '</td>' +
            '<td>' + decisionChip(record) + (record.archived_at ? '<span class="csms-sub">' + esc(decisionLabel(record.decision_status)) + '</span>' : '') + '</td>' +
            '<td>' + (reason ? '<span class="equivalency-reason" title="' + esc(reason) + '">' + esc(reason) + '</span>' : '<span class="csms-sub">No reason recorded</span>') + '</td>' +
            '<td>' + esc(reviewerName(record)) + '</td><td>' + esc(dateTime(record.reviewed_at)) + '</td>' +
            '<td class="csms-ctable__action"><button type="button" class="csms-rowmenu" data-menu="' + id + '" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for ' + esc(pairLabel(record)) + '"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button></td></tr>';
    }

    // Program picker data comes from the server grouped like the Dashboard (College programs / Senior High School strands). The
    // select is filled once and then enhanced by the shared searchable picker (js/csms-program-picker.js).
    async function loadFilterOptions() {
        if (state.filterOptionsLoaded) return;
        state.filterOptionsLoaded = true;
        try {
            const payload = await ui.fetchJson(endpoint, { action: 'filter_options', reviewed_by: state.view.reviewed_by });
            const select = $('equivalencyProgram');
            const groups = new Map();
            (payload.programs || []).forEach(program => {
                state.programs.set(String(program.id), program);
                if (!groups.has(program.group)) { const group = document.createElement('optgroup'); group.label = program.group; groups.set(program.group, group); select.appendChild(group); }
                const option = new Option(program.code + ' — ' + program.name + (program.inactive ? ' (Inactive)' : ''), String(program.id));
                Object.assign(option.dataset, { code: program.code, name: program.name, level: program.level });
                if (program.inactive) option.dataset.inactive = '1';
                groups.get(program.group).appendChild(option);
            });
            select.value = state.view.academic_program_id || 'all';
            window.CsmsProgramPicker?.enhance(select);
            if (payload.reviewer) {
                state.reviewerLabel = [payload.reviewer.first_name, payload.reviewer.last_name].filter(Boolean).join(' ').trim() || payload.reviewer.username;
                pickers.reviewer?.setSelected({ id: payload.reviewer.id, label: state.reviewerLabel }, false);
            }
            renderChips();
        } catch (error) { state.filterOptionsLoaded = false; }
        state.reviewerReady = true;
    }
    // A newer request aborts the older one, and a response that is not the latest is ignored.
    async function loadRecords() {
        const request = ++state.request;
        state.abort?.abort();
        const controller = state.abort = new AbortController();
        if (!state.loaded) showListState('loading');
        const view = state.view;
        const url = new URL(endpoint, window.location.href);
        const params = { action: 'list', page: view.page, per_page: view.per_page, search: view.search.length >= SEARCH_MIN ? view.search : '', decision_status: view.decision_status,
            status: view.status, academic_program_id: view.academic_program_id, reviewed_by: view.reviewed_by, reviewed_from: view.reviewed_from, reviewed_to: view.reviewed_to,
            reason: view.reason, sort: view.sort, direction: view.direction };
        Object.entries(params).forEach(([key, value]) => { if (value !== '' && value !== null && value !== undefined) url.searchParams.set(key, String(value)); });
        try {
            const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: controller.signal });
            const payload = await response.json().catch(() => ({}));
            if (request !== state.request) return;
            if (!response.ok || !payload.success) throw new Error(payload.message || 'The request could not be completed.');
            state.loaded = true;
            state.records.clear();
            const rows = payload.equivalencies || [];
            rows.forEach(record => state.records.set(Number(record.id), record));
            ui.setCount($('equivalencyCount'), Number(payload.pagination?.total_records || 0));
            if (Number(payload.pagination?.page) !== view.page) { view.page = Number(payload.pagination.page); writeUrl(false); }
            renderChips();
            if (!rows.length) { showListState(activeFilters().length ? 'nomatch' : 'empty'); return; }
            $('equivalencyRows').innerHTML = rows.map(recordRow).join('');
            ui.renderPagination($('equivalencyPagination'), payload.pagination, page => { view.page = page; applyView(true); });
            showListState('list');
        } catch (error) {
            if (error.name === 'AbortError' || request !== state.request) return;
            showListState('error', error.message);
        }
    }
    // Find possible equivalents (modal): rule-based pairs among active BCP subjects, from the read-only suggestions endpoint.
    // Exact matches (same title and units; code inside a combined code) and similar subjects (equal units, shared title words).
    // Nothing is saved from here: "Review" opens the Record decision form pre-filled, "Ask CIMF" opens the same form and runs the
    // existing CIMF review (advice only). Each section shows 10 rows, then "Show all".
    const FIND_ROWS = 10;
    const findElement = $('equivalencyFindDialog');
    const findDialog = ui.createModal(findElement);
    const findTip = window.CsmsViewportTip?.({ root: findElement, trigger: '.csms-info__btn[data-tip]', id: 'equivalencyFindTip', className: 'csms-viewport-tip' });
    const find = { exact: [], similar: [], all: { exact: false, similar: false }, request: 0 };
    // Subject cell: the code (link to the Subject Master record) on the first line, the title on the second.
    function findSubjectCell(subject) {
        return '<a class="csms-link csms-code-cell equivalency-find-code" href="../pages/subjects.php?subject_id=' + Number(subject.id) + '">' + ui.codeHtml(subject.code) + '</a>' +
            '<span class="csms-sub equivalency-find-title">' + esc(subject.title) + '</span>';
    }
    function findRow(section, pair, index) {
        const units = value => Number(value).toFixed(1);
        const label = pair.first.code + ' and ' + pair.second.code;
        const chip = section === 'similar' ? 'csms-chip--under_review' : 'csms-chip--type';
        const ref = section + ':' + index;
        return '<tr>' +
            '<td>' + findSubjectCell(pair.first) + '</td>' +
            '<td class="csms-ctable__center" aria-hidden="true">⇄</td>' +
            '<td>' + findSubjectCell(pair.second) + '</td>' +
            '<td class="csms-ctable__num">' + esc(pair.first.units === pair.second.units ? units(pair.first.units) : units(pair.first.units) + ' / ' + units(pair.second.units)) + '</td>' +
            '<td>' + pair.rules.map(rule => '<span class="csms-chip ' + chip + '">' + esc(rule.label) + '</span>').join(' ') + '</td>' +
            '<td class="csms-ctable__action equivalency-suggestion-actions">' +
            (canManage ? '<button type="button" class="button-muted" data-find-review="' + ref + '" aria-label="Review ' + esc(label) + '">Review</button>' : '') +
            '<button type="button" class="button-muted" data-find-cimf="' + ref + '" aria-label="Ask CIMF about ' + esc(label) + '"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> Ask CIMF</button></td></tr>';
    }
    function renderFindSection(section) {
        const id = 'equivalencyFind' + section[0].toUpperCase() + section.slice(1);
        const rows = find[section];
        const shown = find.all[section] ? rows : rows.slice(0, FIND_ROWS);
        $(id).hidden = false;
        $(id + 'Count').textContent = '(' + rows.length + ')';
        $(id + 'Empty').hidden = rows.length > 0;
        $(id + 'Wrap').hidden = rows.length === 0;
        $(id + 'Rows').innerHTML = shown.map((pair, index) => findRow(section, pair, index)).join('');
        $(id + 'More').hidden = find.all[section] || rows.length <= FIND_ROWS;
        $(id + 'More').textContent = 'Show all ' + rows.length;
    }
    function showFindState(which, message) {
        $('equivalencyFindLoading').hidden = which !== 'loading';
        $('equivalencyFindError').hidden = which !== 'error';
        if (which !== 'result') { $('equivalencyFindExact').hidden = true; $('equivalencyFindSimilar').hidden = true; }
        if (which === 'error') $('equivalencyFindErrorText').textContent = message || '';
    }
    async function loadFind() {
        const request = ++find.request;
        showFindState('loading');
        try {
            const payload = await ui.fetchJson(endpoint, { action: 'suggestions' });
            if (request !== find.request) return;
            find.exact = payload.exact || [];
            find.similar = payload.similar || [];
            find.all = { exact: false, similar: false };
            showFindState('result');
            renderFindSection('exact');
            renderFindSection('similar');
        } catch (error) {
            if (request === find.request) showFindState('error', error.message);
        }
    }
    function openFind() { findDialog.open(); loadFind(); }
    function closeFind() { find.request += 1; findTip?.hide(); findDialog.close(); }
    function openSuggestion(ref, askCimf) {
        const [section, index] = String(ref).split(':');
        const pair = find[section]?.[Number(index)];
        if (!pair) return;
        closeFind();
        openDialog('create', null, { a: pair.first, b: pair.second, decision: pair.suggested_decision, reason: pair.suggested_reason, askCimf });
    }
    function applyView(push) { syncControls(); renderChips(); writeUrl(push); loadRecords(); }
    function localDate(offsetDays) {
        const date = new Date();
        date.setDate(date.getDate() - offsetDays);
        return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
    }
    // Presets work like the Archives filter: a range select; "Custom range" reveals the two date inputs.
    function applyRange(range) {
        const view = state.view;
        view.range = range;
        if (range === 'today') { view.reviewed_from = view.reviewed_to = localDate(0); }
        else if (range === '7') { view.reviewed_from = localDate(6); view.reviewed_to = localDate(0); }
        else if (range === '30') { view.reviewed_from = localDate(29); view.reviewed_to = localDate(0); }
        else if (range === '') { view.reviewed_from = view.reviewed_to = ''; }
    }
    function filtersChanged() {
        const view = state.view;
        view.search = $('equivalencySearch').value.trim();
        view.decision_status = $('equivalencyDecisionFilter').value;
        view.status = $('equivalencyStatus').value;
        view.per_page = parseInt($('equivalencyPerPage').value, 10);
        const program = $('equivalencyProgram').value;
        view.academic_program_id = program === 'all' ? '' : program;
        if (state.reviewerReady) { view.reviewed_by = $('equivalencyReviewer').value; if (!view.reviewed_by) state.reviewerLabel = ''; }
        const range = $('equivalencyRange').value;
        if (range !== view.range) { applyRange(range); }
        else if (range === 'custom') { view.reviewed_from = $('equivalencyFrom').value; view.reviewed_to = $('equivalencyTo').value; }
        view.reason = $('equivalencyReason').value;
        view.page = 1;
        applyView(true);
    }

    // ---------- subject pickers: server-side, 20 rows, minimum 2 characters ----------
    const pickers = {};
    function pickerOptions(side) {
        const other = side === 'A' ? 'B' : 'A';
        return {
            input: $('subject' + side + 'Search'), valueInput: $('subject' + side + 'Select'), list: $('subject' + side + 'Options'),
            helpText: 'Type at least ' + SEARCH_MIN + ' characters of a code or title.', selectedText: 'Subject selected.', loadingText: 'Searching Subject Master…',
            noResultsText: 'No matching subjects found.', errorText: 'Subject Master records could not be loaded.', minimumLength: SEARCH_MIN,
            search: async query => {
                const payload = await ui.fetchJson(endpoint, { action: 'subject_search', search: query });
                const total = Number(payload.pagination?.total_records || 0);
                $('subject' + side + 'Hint').textContent = total > (payload.subjects || []).length ? 'Showing the first 20 of ' + total + ' matches. Keep typing to narrow.' : '';
                // The subject already chosen on the other side is never offered here.
                const taken = $('subject' + other + 'Select').value;
                return (payload.subjects || []).filter(subject => String(subject.id) !== taken);
            },
            getId: subject => subject.id,
            format: subject => ({ label: subject.subject_code + ' — ' + subject.subject_title, code: subject.subject_code, title: subject.subject_title }),
            onSelect: subject => subjectPicked(side, other, subject), onClear: () => subjectCleared(side)
        };
    }
    // Reviewed-by picker: server-side search, at most 20 users, two characters minimum.
    pickers.reviewer = ui.createAutocomplete({
        input: $('equivalencyReviewerSearch'), valueInput: $('equivalencyReviewer'), list: $('equivalencyReviewerOptions'),
        helpText: 'Type at least ' + SEARCH_MIN + ' characters of a name or username.', selectedText: 'Reviewer selected.', loadingText: 'Searching reviewers…',
        noResultsText: 'No reviewer matches.', errorText: 'Reviewers could not be loaded.', minimumLength: SEARCH_MIN,
        search: async query => (await ui.fetchJson(endpoint, { action: 'reviewer_search', search: query })).reviewers || [],
        getId: user => user.id,
        format: user => { if (user.label) return { label: user.label }; const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.username; state.reviewerLabel = name; return { label: name, code: user.username, title: '' }; },
        onSelect: () => filtersChanged(), onClear: () => filtersChanged()
    });
    pickers.A = ui.createAutocomplete(pickerOptions('A'));
    pickers.B = ui.createAutocomplete(pickerOptions('B'));
    function setPicker(side, id, code, title) { state.picks[side] = { subject_code: code, subject_title: title }; pickers[side]?.setSelected({ id, subject_code: code, subject_title: title }, false); }
    function pickMessage(side, text) { $('subject' + side + 'Message').textContent = text; $('subject' + side + 'Message').hidden = !text; }
    const subjectsLocked = () => !(state.mode === 'create' || state.adopted);
    // A chosen subject shows as a chip in place of its search box; the box returns when the chip is cleared.
    function chipMarkup(subject) { return '<strong class="csms-ctable__code csms-code-cell">' + esc(subject.subject_code) + '</strong> <span class="equivalency-selected__title">' + esc(subject.subject_title) + '</span>'; }
    function renderPicks() {
        let chosen = 0;
        ['A', 'B'].forEach(side => {
            const subject = $('subject' + side + 'Select').value ? state.picks[side] : null;
            if (subject) chosen += 1;
            $('subject' + side + 'Chip').hidden = !subject;
            $('subject' + side + 'Chip').innerHTML = subject ? chipMarkup(subject) : '';
            $('subject' + side + 'Pick').classList.toggle('is-selected', Boolean(subject));
            $('subject' + side + 'Pick').classList.toggle('is-locked', subjectsLocked());
        });
        $('equivalencySubjectsTitle').textContent = subjectsLocked() ? 'Subjects' : 'Choose subjects';
        $('comparisonEmptyText').textContent = chosen === 1 ? 'Pick the second subject.' : 'Pick two subjects to compare.';
    }
    function subjectPicked(side, other, subject) {
        if (String(subject.id) === $('subject' + other + 'Select').value) {
            pickers[side].clear(false);
            pickersChanged();
            pickMessage(side, 'Already chosen as Subject ' + other + '. Pick a different subject.');
            $('subject' + side + 'Search').focus();
            return;
        }
        state.picks[side] = subject;
        pickMessage('A', ''); pickMessage('B', '');
        $('subject' + side + 'Hint').textContent = '';
        pickersChanged();
        // The chip replaces the search box, so focus moves on: to the other empty box, or to this chip's clear button.
        const next = $('subject' + other + 'Select').value ? $('subject' + side + 'Pick').querySelector('[data-autocomplete-clear]') : $('subject' + other + 'Search');
        next?.focus();
    }
    function subjectCleared(side) { state.picks[side] = null; pickMessage(side, ''); pickersChanged(); }
    function pickersChanged() {
        if (subjectsLocked()) return;
        if (state.adopted) {
            // Leaving an existing record: values that came from it are dropped; the user's own entries stay.
            state.adopted = false; state.mode = 'create'; state.baselineReason = '';
            $('equivalencyRecordId').value = '';
            if (!state.authored.decision) setDecision('');
            if (!state.authored.reason) reasonInput.value = '';
            updateCounter();
        }
        state.record = null;
        ui.clearFormError(form);
        loadComparison();
    }

    // ---------- evidence table: 5 rows ----------
    const hasValue = value => value !== null && value !== undefined && String(value).trim() !== '';
    const unitText = value => hasValue(value) ? ui.formatUnits(value) : null;
    function unitsParts(subject) { return [unitText(subject.units), unitText(subject.lecture_units), unitText(subject.laboratory_units)]; }
    function unitsCell(subject) {
        const [total, lecture, laboratory] = unitsParts(subject);
        if (total === null && lecture === null && laboratory === null) return notRecorded;
        return (total === null ? 'Not recorded' : esc(total)) + ' · Lec ' + (lecture === null ? '—' : esc(lecture)) + ' · Lab ' + (laboratory === null ? '—' : esc(laboratory));
    }
    const RESULTS = { same: ['Same', 'csms-chip--inactive'], differs: ['Differs', 'csms-chip--type'], none: ['Not comparable', 'csms-chip--type-unset'] };
    const resultOf = same => same === null ? 'none' : (same ? 'same' : 'differs');
    function marker(result) { return RESULTS[result] ? '<span class="csms-chip ' + RESULTS[result][1] + '">' + RESULTS[result][0] + '</span>' : '—'; }
    // Lists show two items; the button opens the rest in place. total can exceed the loaded items (the endpoint caps prerequisite rows).
    function shortList(items, total) {
        const unlisted = total - items.length;
        const markup = items.map((item, index) => '<li' + (index > 1 ? ' class="equivalency-extra" hidden' : '') + '>' + item + '</li>').join('');
        const expandable = items.length > 2;
        const tail = unlisted > 0 ? '<li class="csms-sub' + (expandable ? ' equivalency-extra" hidden>' : '">') + '+' + unlisted + ' more not listed here</li>' : '';
        const label = '+' + (total - 2) + ' more';
        return '<ul class="equivalency-list">' + markup + tail + '</ul>' +
            (expandable ? '<button type="button" class="csms-link equivalency-list-toggle" aria-expanded="false" data-more="' + label + '">' + label + '</button>' : '');
    }
    function prerequisiteState(prerequisites, usage) {
        return { placed: Number(usage?.summary?.placements || 0) > 0, rows: prerequisites?.rows || [], total: Number(prerequisites?.total || 0) };
    }
    function prerequisiteCell(item) {
        if (!item.placed) return '<span class="csms-sub">Not placed</span>';
        if (!item.total) return '<span class="csms-sub">None in placed curricula</span>';
        return shortList(item.rows.map(row => '<strong class="csms-ctable__code csms-code-cell">' + esc(row.subject_code) + '</strong> ' + esc(row.subject_title) +
            '<span class="csms-sub">' + esc(row.requirement_type) + ' · ' + esc(row.versions) + '</span>'), item.total);
    }
    function prerequisiteKey(item) { return item.rows.map(row => row.requirement_type + ':' + row.subject_code).join('|') + '#' + item.total; }
    function usedIn(summary) {
        const s = summary || {};
        const items = [plural(Number(s.placements || 0), 'placement', 'placements'), plural(Number(s.programs || 0), 'program', 'programs'),
            plural(Number(s.curricula || 0), 'curriculum', 'curricula'), plural(Number(s.curriculum_versions || 0), 'version', 'versions')].map(esc);
        return shortList(items, items.length);
    }
    function renderComparison(payload) {
        const a = payload.subject_a, b = payload.subject_b;
        const head = (side, subject) => 'Subject ' + side + ' <span class="csms-ctable__code csms-code-cell">' + esc(subject.subject_code) + '</span>';
        $('evidenceHeadA').innerHTML = head('A', a);
        $('evidenceHeadB').innerHTML = head('B', b);
        const status = (payload.differences || []).find(row => row.field === 'status') || {};
        const describe = value => hasValue(value) ? '<span class="equivalency-long" title="' + esc(value) + '">' + esc(value) + '</span>' : notRecorded;
        const statusText = value => hasValue(value) ? esc(String(value).charAt(0).toUpperCase() + String(value).slice(1)) : notRecorded;
        const unitsA = unitsParts(a), unitsB = unitsParts(b);
        const pa = prerequisiteState(payload.prerequisites?.subject_a, payload.usage?.subject_a), pb = prerequisiteState(payload.prerequisites?.subject_b, payload.usage?.subject_b);
        const rows = [
            ['Description', describe(a.description), describe(b.description), resultOf(hasValue(a.description) && hasValue(b.description) ? String(a.description).trim() === String(b.description).trim() : null)],
            ['Units', unitsCell(a), unitsCell(b), resultOf(unitsA[0] !== null && unitsB[0] !== null ? unitsA.join('|') === unitsB.join('|') : null)],
            ['Technical status', statusText(a.status), statusText(b.status), resultOf(!status.result || status.result === 'not_available' ? null : status.result === 'same')],
            ['Prerequisites', prerequisiteCell(pa), prerequisiteCell(pb), resultOf(pa.placed && pb.placed ? prerequisiteKey(pa) === prerequisiteKey(pb) : null)],
            ['Used in', usedIn(payload.usage?.subject_a?.summary), usedIn(payload.usage?.subject_b?.summary), '']
        ];
        const cell = (label, value) => '<td data-label="' + label + '">' + value + '</td>';
        $('comparisonRows').innerHTML = rows.map(([label, left, right, result]) => '<tr' + (result ? ' class="is-' + result + '"' : '') + '><th scope="row">' + esc(label) + '</th>' +
            cell('Subject A', left) + cell('Subject B', right) + cell('Result', marker(result)) + '</tr>').join('');
        // "Used in" is shown but not compared, so it is not counted.
        const compared = rows.filter(row => row[3]);
        const count = key => compared.filter(row => row[3] === key).length;
        $('comparisonBar').innerHTML = [['same', 'same', 'same'], ['differs', 'differs', 'differ'], ['none', 'not comparable', 'not comparable']]
            .filter(([key]) => count(key)).map(([key, one, many]) => '<span class="csms-chip ' + RESULTS[key][1] + '">' + count(key) + ' ' + (count(key) === 1 ? one : many) + '</span>').join('<span aria-hidden="true">·</span>');
        $('comparisonCount').textContent = rows.length + ' fields';
        $('comparisonNoEvidence').hidden = count('none') !== compared.length;
        // Soft, advisory warning (never blocks): one subject is a prerequisite / corequisite of the other in a version the reader may see.
        const warnings = (payload.requirement_links || []).map(link => {
            const requiredIsA = String(link.required_subject_id) === String(a.id);
            const required = requiredIsA ? a : b, subject = requiredIsA ? b : a;
            return esc(required.subject_code) + ' is a ' + esc(link.requirement_type) + ' of ' + esc(subject.subject_code) + ' in ' + esc(link.versions) + '; equivalence is unlikely. Advisory only.';
        });
        $('comparisonAdvisory').hidden = !warnings.length;
        $('comparisonAdvisoryText').innerHTML = warnings.join('<br>');
        const hidden = Number(payload.usage?.subject_a?.summary?.hidden_placements || 0) + Number(payload.usage?.subject_b?.summary?.hidden_placements || 0);
        $('comparisonScopeNote').hidden = !(payload.scope_restricted && hidden > 0);
        $('comparisonScopeNote').textContent = hidden + (hidden === 1 ? ' draft or unapproved placement is' : ' draft or unapproved placements are') + ' hidden for your role.';
    }
    // The advisory is clamped to two lines; "Show more" appears only when text is actually cut off.
    function setAdvisoryOpen(open) {
        $('comparisonAdvisoryText').classList.toggle('is-open', open);
        $('comparisonAdvisoryMore').setAttribute('aria-expanded', open ? 'true' : 'false');
        $('comparisonAdvisoryMore').textContent = open ? 'Show less' : 'Show more';
    }
    function fitAdvisory() {
        setAdvisoryOpen(false);
        const text = $('comparisonAdvisoryText');
        $('comparisonAdvisoryMore').hidden = $('comparisonAdvisory').hidden || text.scrollHeight <= text.clientHeight + 1;
    }
    function showComparisonState(which) {
        $('comparisonEmpty').hidden = which !== 'empty';
        $('comparisonCard').hidden = which === 'empty';
        $('comparisonLoading').hidden = which !== 'loading';
        $('comparisonError').hidden = which !== 'error';
        $('comparisonResult').hidden = which !== 'result';
        $('comparisonCount').hidden = which !== 'result';
    }
    async function loadComparison() {
        const a = $('subjectASelect').value, b = $('subjectBSelect').value;
        // Every call retires the previous request, so a late answer never shows evidence for subjects no longer chosen.
        const request = ++state.compareRequest;
        state.comparison = null;
        $('equivalencyChanged').hidden = true;
        setNotice('');
        if (!a || !b || a === b) { showComparisonState('empty'); applyMode(); return; }
        showComparisonState('loading');
        applyMode();
        try {
            const payload = await ui.fetchJson(endpoint, { action: 'compare', subject_a_id: a, subject_b_id: b });
            if (request !== state.compareRequest) return;
            state.comparison = payload;
            renderComparison(payload);
            showComparisonState('result');
            fitAdvisory();
            const pair = a + ':' + b;
            $('equivalencyChanged').hidden = !(state.shownPair && state.shownPair !== pair && (state.authored.decision || hasTypedReason()));
            state.shownPair = pair;
            const existing = payload.existing_equivalency;
            let notice = '';
            if (state.mode === 'create' && existing) {
                // The pair already has a record: open it instead of creating a duplicate. What the user already entered is kept.
                const ownEntry = state.authored.decision || hasTypedReason();
                state.adopted = true;
                state.record = existing;
                state.mode = existing.archived_at || !canManage ? 'view' : 'edit';
                if (ownEntry) $('equivalencyRecordId').value = existing.id;
                else fillDecision(existing);
                notice = existing.archived_at
                    ? 'This pair has an archived decision. Restore it to change the decision.'
                    : 'This pair already has a decision (' + decisionLabel(existing.decision_status) + ', ' + dateTime(existing.reviewed_at) + '). You are editing that record.' + (ownEntry ? ' Saving replaces it with your entries.' : '');
            }
            if (notice) setNotice(notice);
            applyMode();
            if (state.autoCimf) { state.autoCimf = false; runCimfReview(); }
        } catch (error) {
            if (request !== state.compareRequest) return;
            $('comparisonErrorText').textContent = error.message;
            showComparisonState('error');
            applyMode();
        }
    }

    // ---------- dialog modes ----------
    function setNotice(text) { $('equivalencyNotice').textContent = text; $('equivalencyNotice').hidden = !text; }
    function reasonProblem() {
        const length = reasonInput.value.trim().length;
        if (length < REASON_MIN) return 'Enter a reason of at least ' + REASON_MIN + ' characters.';
        if (length > REASON_MAX) return 'The reason must be at most ' + REASON_MAX + ' characters.';
        return '';
    }
    function showReasonError(message) { $('equivalencyReasonError').textContent = message; $('equivalencyReasonError').hidden = !message; reasonInput.setAttribute('aria-invalid', message ? 'true' : 'false'); }
    function showDecisionError(message) { $('equivalencyDecisionError').textContent = message; $('equivalencyDecisionError').hidden = !message; decisionRadios.forEach(radio => radio.setAttribute('aria-invalid', message ? 'true' : 'false')); }
    const decisionValue = () => decisionRadios.find(radio => radio.checked)?.value || '';
    function setDecision(value) { decisionRadios.forEach(radio => { radio.checked = radio.value === value; }); }
    const decisionStop = () => decisionRadios.find(radio => radio.checked) || decisionRadios[0];
    const hasTypedReason = () => state.authored.reason && reasonInput.value.trim() !== '' && reasonInput.value.trim() !== state.baselineReason;
    function updateCounter() { $('equivalencyReasonCount').textContent = String(reasonInput.value.trim().length); }
    // Save: evidence loaded for two subjects, a decision and a valid reason. CIMF: evidence loaded and the panel available.
    function updateActions() {
        const complete = Boolean(decisionValue()) && !reasonProblem();
        if (saveButton && !state.saving) saveButton.disabled = !state.comparison || !['create', 'edit'].includes(state.mode) || !complete;
        cimfButton.disabled = state.cimfBusy || state.saving || !state.comparison || !window.CSMSCIMF;
    }
    function fillDecision(record) {
        $('equivalencyRecordId').value = record ? record.id : '';
        setDecision(record && DECISIONS[record.decision_status] ? record.decision_status : '');
        reasonInput.value = record?.remarks || '';
        state.baselineReason = reasonInput.value.trim();
        state.authored = { decision: false, reason: false };
        state.touched = { decision: false, reason: false };
        updateCounter();
        showDecisionError('');
        showReasonError('');
        updateActions();
    }
    function renderViewDetails(record) {
        const reason = String(record?.remarks || '').trim();
        const rows = record ? [
            ['Decision', decisionChip(record) + (record.archived_at ? ' <span class="csms-sub">Was: ' + esc(decisionLabel(record.decision_status)) + '</span>' : '')],
            ['Reason', reason ? esc(reason) : '<span class="csms-sub">No reason recorded</span>'],
            ['Reviewed by', esc(reviewerName(record))],
            ['Reviewed at', esc(dateTime(record.reviewed_at))]
        ] : [];
        if (record?.archived_at) rows.push(['Archived', 'Archived ' + esc(dateTime(record.archived_at)) + '. Restore it to change the decision.']);
        $('equivalencyViewDetails').innerHTML = rows.map(([label, value]) => '<dt>' + esc(label) + '</dt><dd>' + value + '</dd>').join('');
    }
    function applyMode() {
        const mode = state.mode, record = state.record;
        $('equivalencyDialogTitle').textContent = { create: 'Record decision', edit: 'Edit decision', view: 'Equivalency decision' }[mode];
        decisionFields.hidden = mode === 'view' || !canManage;
        $('equivalencyViewDetails').hidden = mode !== 'view' || !record;
        if (mode === 'view') renderViewDetails(record);
        $('equivalencyCancel').textContent = mode === 'view' ? 'Close' : 'Cancel';
        if (saveButton) saveButton.hidden = mode === 'view';
        const active = Boolean(record && !record.archived_at);
        if ($('equivalencyEdit')) $('equivalencyEdit').hidden = !(mode === 'view' && active);
        if ($('equivalencyArchive')) $('equivalencyArchive').hidden = !(mode === 'view' && active);
        if ($('equivalencyRestore')) $('equivalencyRestore').hidden = !(record && record.archived_at);
        if (mode === 'edit' && record && !String(record.remarks || '').trim()) setNotice('This record has no reason yet. Add one to save the decision.');
        renderPicks();
        updateActions();
    }
    // prefill (Find possible equivalents): both subjects, a pre-selected decision and a suggested reason, all changeable; askCimf runs the
    // CIMF review once the evidence has loaded. Nothing is saved until the user clicks Save.
    function openDialog(mode, record, prefill) {
        if (mode !== 'view' && !canManage) mode = 'view';
        state.autoCimf = Boolean(prefill?.askCimf);
        state.prefilled = Boolean(prefill);
        state.opener = document.activeElement;
        state.openedAs = mode;
        state.mode = mode;
        state.record = record || null;
        state.comparison = null;
        state.adopted = false;
        state.shownPair = '';
        state.picks = { A: null, B: null };
        ui.clearFormError(form);
        setNotice('');
        hideDiscard();
        fillDecision(record || null);
        pickers.A?.clear(false);
        pickers.B?.clear(false);
        ['A', 'B'].forEach(side => { $('subject' + side + 'Hint').textContent = ''; pickMessage(side, ''); });
        if (record) {
            setPicker('A', record.subject_id, record.subject_a_code, record.subject_a_title);
            setPicker('B', record.equivalent_subject_id, record.subject_b_code, record.subject_b_title);
        }
        if (prefill) {
            setPicker('A', prefill.a.id, prefill.a.code, prefill.a.title);
            setPicker('B', prefill.b.id, prefill.b.code, prefill.b.title);
            if (canManage) {
                setDecision(prefill.decision || '');
                reasonInput.value = prefill.reason || '';
                state.baselineReason = reasonInput.value.trim();
                updateCounter();
            }
        }
        applyMode();
        showComparisonState('empty');
        dialog.open();
        $('equivalencyBody').scrollTop = 0;
        // Queued after the shared dialog's own first-element focus.
        requestAnimationFrame(() => {
            if (state.openedAs === 'create') (state.prefilled ? decisionStop() : $('subjectASearch')).focus();
            else if (state.openedAs === 'edit') decisionStop().focus();
            else $('equivalencyCancel').focus();
        });
        loadComparison();
    }

    // ---------- closing: X, Cancel, backdrop and Escape share one path ----------
    function hideDiscard() { $('equivalencyDiscard').hidden = true; $('equivalencyActions').classList.remove('is-confirming'); }
    function closeDialog() {
        hideDiscard();
        setCimfBeside(false);
        state.compareRequest += 1;
        dialog.close();
        // The opening "Record decision" button may be hidden by now (the empty state goes after the first save): use the header one.
        if (state.openedAs === 'create') {
            const usable = state.opener && state.opener !== document.body && state.opener.isConnected && state.opener.getClientRects().length;
            (usable ? state.opener : $('recordDecisionButton'))?.focus();
        }
    }
    function requestClose() {
        if (state.saving) return;
        if (!$('equivalencyDiscard').hidden) { keepEditing(); return; }
        if (hasTypedReason()) {
            state.confirmReturn = document.activeElement;
            $('equivalencyDiscard').hidden = false;
            $('equivalencyActions').classList.add('is-confirming');
            $('equivalencyKeepEditing').focus();
            return;
        }
        closeDialog();
    }
    function keepEditing() {
        hideDiscard();
        const back = state.confirmReturn;
        (back && dialogPanel.contains(back) && back.getClientRects().length ? back : reasonInput).focus();
    }
    function tabStops() {
        return Array.from(dialogPanel.querySelectorAll('button, input, textarea, select, a[href], [tabindex]')).filter(item => {
            if (item.disabled || item.tabIndex < 0 || !item.getClientRects().length) return false;
            // A radio group is one tab stop: the checked radio, or the first one.
            return item.type !== 'radio' || item === decisionStop();
        });
    }
    // Handled on the dialog box, so it runs before the shared dialog's handler (which would close without the confirmation).
    function dialogKeys(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            requestClose();
            return;
        }
        if (event.key !== 'Tab') return;
        event.stopPropagation();
        const stops = tabStops();
        if (!stops.length) { event.preventDefault(); dialogPanel.focus(); return; }
        const first = stops[0], last = stops[stops.length - 1], active = document.activeElement;
        if (event.shiftKey && (active === first || active === dialogPanel)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
    }

    // While saving: the form is inert, the dialog cannot be closed and a second submit is ignored.
    function setSaving(on) {
        state.saving = on;
        $('equivalencyBody').inert = on;
        dialogElement.querySelectorAll('button[data-equivalency-close]').forEach(button => { button.disabled = on; });
        ui.setFormSubmitting(form, on, 'Saving…');
        updateActions();
    }
    async function submitDecision(event) {
        event.preventDefault();
        if (state.saving || !canManage || !state.comparison || !['create', 'edit'].includes(state.mode)) return;
        ui.clearFormError(form);
        state.touched = { decision: true, reason: true };
        const problem = reasonProblem();
        showDecisionError(decisionValue() ? '' : 'Select a decision.');
        showReasonError(problem);
        if (!decisionValue()) { decisionStop().focus(); return; }
        if (problem) { reasonInput.focus(); return; }
        const data = new FormData();
        const isUpdate = state.mode === 'edit' && state.record;
        data.set('action', isUpdate ? 'update' : 'create');
        if (isUpdate) data.set('id', state.record.id);
        data.set('subject_a_id', $('subjectASelect').value);
        data.set('subject_b_id', $('subjectBSelect').value);
        data.set('decision_status', decisionValue());
        data.set('remarks', reasonInput.value.trim());
        hideDiscard();
        setSaving(true);
        dialogPanel.focus();
        try {
            const payload = await ui.postForm(endpoint, data);
            setSaving(false);
            closeDialog();
            ui.showToast(payload.message, isUpdate ? 'updated' : 'success');
            await loadRecords();
        } catch (error) {
            setSaving(false);
            ui.showFormError(form, error.message);
        }
    }
    async function postAction(action, id) {
        const data = new FormData();
        data.set('action', action);
        data.set('id', id);
        const payload = await ui.postForm(endpoint, data);
        ui.showToast(payload.message, 'success');
        await loadRecords();
        return payload;
    }
    async function restore(id) {
        try {
            const payload = await postAction('restore', id);
            if (!dialogElement.hidden && payload.equivalency) { state.record = payload.equivalency; state.mode = 'view'; setNotice(''); applyMode(); }
        } catch (error) { ui.showToast(error.message, 'error'); }
    }

    // ---------- CIMF: advice beside the dialog, never written into the reason ----------
    window.CSMSPageCIMFContext = () => ({ subject_a_id: $('subjectASelect').value || '', subject_b_id: $('subjectBSelect').value || '' });
    window.CSMSPageCIMFStoredDecision = () => state.comparison?.existing_equivalency || null;
    const cimfPanel = $('csmsCimfPanel');
    function setCimfBeside(on) { document.body.classList.toggle('equivalency-cimf-beside', Boolean(on)); }
    if (cimfPanel) new MutationObserver(() => { if (cimfPanel.hidden) setCimfBeside(false); }).observe(cimfPanel, { attributes: true, attributeFilter: ['hidden'] });
    // The panel disables its own action buttons while a request runs; the footer button mirrors that as its loading state.
    const cimfActions = $('csmsCimfActions');
    const cimfIdle = cimfButton.innerHTML;
    function syncCimfBusy() {
        const busy = Boolean(cimfActions?.querySelector('button:disabled'));
        if (busy === state.cimfBusy) return;
        state.cimfBusy = busy;
        cimfButton.innerHTML = busy ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Reviewing…' : cimfIdle;
        cimfButton.setAttribute('aria-busy', busy ? 'true' : 'false');
        updateActions();
    }
    if (cimfActions) new MutationObserver(syncCimfBusy).observe(cimfActions, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
    function runCimfReview() {
        if (!window.CSMSCIMF || !state.comparison || state.cimfBusy) return;
        setCimfBeside(true);
        window.CSMSCIMF.updateContext?.();
        window.CSMSCIMF.open('review');
        syncCimfBusy();
    }
    cimfButton.addEventListener('click', runCimfReview);
    findElement.addEventListener('click', event => {
        const review = event.target.closest('[data-find-review]'), cimf = event.target.closest('[data-find-cimf]'), more = event.target.closest('[data-find-more]');
        if (review) openSuggestion(review.dataset.findReview, false);
        else if (cimf) openSuggestion(cimf.dataset.findCimf, true);
        else if (more) { find.all[more.dataset.findMore] = true; renderFindSection(more.dataset.findMore); }
    });
    $('equivalencyFindRetry').addEventListener('click', loadFind);
    document.querySelectorAll('[data-find-equivalents]').forEach(button => button.addEventListener('click', openFind));

    // ---------- events ----------
    form.addEventListener('submit', submitDecision);
    reasonInput.addEventListener('input', () => { state.authored.reason = true; updateCounter(); if (state.touched.reason) showReasonError(reasonProblem()); updateActions(); });
    // Validation messages wait until the user has left a field (or tried to save).
    reasonInput.addEventListener('blur', event => {
        if (dialogElement.hidden || state.saving || event.relatedTarget?.closest?.('[data-equivalency-close]')) return;
        state.touched.reason = true;
        showReasonError(reasonProblem());
    });
    decisionGroup.addEventListener('change', () => { state.authored.decision = true; showDecisionError(''); updateActions(); });
    decisionGroup.addEventListener('focusout', event => {
        if (dialogElement.hidden || state.saving || decisionGroup.contains(event.relatedTarget) || event.relatedTarget?.closest?.('[data-equivalency-close]')) return;
        state.touched.decision = true;
        showDecisionError(decisionValue() ? '' : 'Select a decision.');
    });
    dialogElement.querySelectorAll('[data-equivalency-close]').forEach(element => element.addEventListener('click', requestClose));
    dialogPanel.addEventListener('keydown', dialogKeys);
    $('equivalencyKeepEditing').addEventListener('click', keepEditing);
    $('equivalencyDiscardConfirm').addEventListener('click', closeDialog);
    $('comparisonRetry').addEventListener('click', () => { dialogPanel.focus(); loadComparison(); });
    $('comparisonAdvisoryMore').addEventListener('click', () => setAdvisoryOpen($('comparisonAdvisoryMore').getAttribute('aria-expanded') !== 'true'));
    $('comparisonRows').addEventListener('click', event => {
        const toggle = event.target.closest('.equivalency-list-toggle');
        if (!toggle) return;
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.previousElementSibling.querySelectorAll('.equivalency-extra').forEach(item => { item.hidden = !open; });
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.textContent = open ? 'Show less' : toggle.dataset.more;
    });
    $('equivalencyEdit')?.addEventListener('click', () => { if (!state.record) return; state.mode = 'edit'; fillDecision(state.record); applyMode(); decisionStop().focus(); });
    $('equivalencyRestore')?.addEventListener('click', () => { if (state.record) restore(state.record.id); });
    $('equivalencyArchive')?.addEventListener('click', () => { if (state.record) { state.archiveId = Number(state.record.id); archiveDialog?.open(); } });
    document.querySelectorAll('#recordDecisionButton, [data-record-decision]').forEach(button => button.addEventListener('click', () => openDialog('create', null)));
    $('equivalencyArchiveConfirm')?.addEventListener('click', async () => {
        if (!state.archiveId) return;
        try { await postAction('archive', state.archiveId); archiveDialog.close(); if (!dialogElement.hidden) closeDialog(); }
        catch (error) { ui.showToast(error.message, 'error'); }
        state.archiveId = null;
    });

    // Search waits 300 ms and two characters; one character changes nothing. Older responses are aborted or ignored.
    const searchLater = ui.debounce(() => {
        if ($('equivalencySearch').value.trim().length === 1) return;
        filtersChanged();
    }, 300);
    $('equivalencySearch').addEventListener('input', searchLater);
    ['equivalencyDecisionFilter', 'equivalencyStatus', 'equivalencyPerPage', 'equivalencyProgram', 'equivalencyRange', 'equivalencyFrom', 'equivalencyTo', 'equivalencyReason']
        .forEach(id => $(id).addEventListener('change', filtersChanged));
    $('equivalencyMoreToggle').addEventListener('click', () => setMore($('equivalencyMore').hidden));
    $('equivalencyChips').addEventListener('click', event => {
        if (event.target.closest('#equivalencyClearAll')) { clearAll(); return; }
        const chipButton = event.target.closest('[data-clear]');
        if (!chipButton) return;
        clearField(chipButton.dataset.clear);
        state.view.page = 1;
        applyView(true);
    });
    $('equivalencyClearFilters').addEventListener('click', clearAll);
    $('equivalencyRetry').addEventListener('click', () => { state.loaded = false; loadRecords(); });
    document.querySelectorAll('.equivalency-sort').forEach(button => button.addEventListener('click', () => {
        const view = state.view, column = button.dataset.sort;
        view.direction = view.sort === column ? (view.direction === 'asc' ? 'desc' : 'asc') : (column === 'reviewed_at' ? 'desc' : 'asc');
        view.sort = column;
        view.page = 1;
        applyView(true);
    }));
    window.addEventListener('popstate', () => { readUrl(); applyView(false); });

    const rowMenu = window.CsmsMenu ? window.CsmsMenu.create($('equivalencyRowMenu'), {
        esc,
        onSelect(action, data) {
            const record = state.records.get(Number(data.record));
            if (!record) return;
            if (action === 'view') openDialog('view', record);
            else if (action === 'edit') openDialog('edit', record);
            else if (action === 'archive') { state.archiveId = Number(record.id); archiveDialog?.open(); }
            else if (action === 'restore') restore(record.id);
        }
    }) : null;
    function menuItems(record) {
        const data = { record: record.id };
        const items = [{ action: 'view', label: 'View', data }];
        if (canManage && !record.archived_at) items.push({ action: 'edit', label: 'Edit decision', data }, { action: 'archive', label: 'Archive', danger: true, data });
        if (canManage && record.archived_at) items.push({ action: 'restore', label: 'Restore', data });
        return items;
    }
    $('equivalencyRows').addEventListener('click', event => {
        const menuButton = event.target.closest('[data-menu]');
        if (menuButton) { const record = state.records.get(Number(menuButton.dataset.menu)); if (record) rowMenu?.open(menuButton, menuItems(record)); return; }
        const row = event.target.closest('[data-row]');
        if (row) openDialog('view', state.records.get(Number(row.dataset.row)));
    });
    $('equivalencyRows').addEventListener('keydown', event => {
        if (event.target.matches?.('[data-row]') && ['Enter', ' '].includes(event.key)) { event.preventDefault(); openDialog('view', state.records.get(Number(event.target.dataset.row))); }
    });

    document.querySelectorAll('.equivalency-sort').forEach(button => { button.dataset.label = button.textContent.trim(); });
    readUrl();
    state.reviewerReady = !state.view.reviewed_by;
    syncControls();
    renderChips();
    loadFilterOptions();
    loadRecords();
}());
