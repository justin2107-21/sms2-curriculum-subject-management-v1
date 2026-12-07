(function () {
    'use strict';

    // Academic Strand/Course Assignment, the program list: program and strand cards (a card opens the program's subjects, ?program=,
    // shown by program-assignment.js) with one search over programs and their assigned subjects, and the "Unassigned subjects" table.
    // The dialogs and the address / history are assignment-views.js. A failing request shows an error with Retry.
    const root = document.getElementById('programAssignmentWorkspace');
    const ui = window.CurriculumUI;
    const views = window.CSMSAssignmentViews;
    if (!root || !ui || !views) return;
    const $ = id => document.getElementById(id);
    const esc = ui.escapeHtml;
    const api = root.dataset.subjectApi;
    const canAssign = root.dataset.canManage === '1', canBrowse = root.dataset.canBrowse === '1';
    const { referenceChip, optionCounts } = window.CSMSSubjectForm;
    const num = value => ui.formatUnits(value);
    const friendly = error => (error && typeof error.status === 'number' && error.message) ? error.message : 'Please try again.';
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
    const SEARCH_MIN = 2;
    const subjects = views.subjects, assign = views.assign;

    initCards();

    // ======================= Program list =======================
    function initCards() {
        const PER_PAGE = 10;
        const cards = { level: 'all', request: 0 };
        const unassigned = { page: 1, request: 0 };
        const findInput = $('subjectFind');
        const searchQuery = () => { const q = findInput.value.trim(); return q.length >= SEARCH_MIN ? q : ''; };
        const ICON = { college: 'fa-graduation-cap', shs: 'fa-book-open-reader' };
        const STATUS_CHIPS = { active: ['Active', 'csms-chip--active'], draft: ['Draft', 'csms-chip--draft'], approved: ['Approved', 'csms-chip--approved'], in_review: ['In review', 'csms-chip--under_review'], returned: ['Returned', 'csms-chip--returned'], archived: ['Archived', 'csms-chip--archived'] };
        // One status chip per card: the most relevant status among the versions the reader can see (Approved > In review > Returned > Active > Draft);
        // Archived only when every visible version is archived; none when the reader can see no version.
        const CARD_CHIP_ORDER = ['approved', 'in_review', 'returned', 'active', 'draft'];
        function cardChip(statuses) {
            const s = statuses || {};
            const live = CARD_CHIP_ORDER.find(key => Number(s[key]) > 0);
            if (live) return STATUS_CHIPS[live];
            return Number(s.archived) > 0 && Object.keys(s).every(key => key === 'archived' || !(Number(s[key]) > 0)) ? STATUS_CHIPS.archived : null;
        }
        const statusBreakdown = statuses => ['active', 'draft', 'approved', 'in_review', 'returned', 'archived'].filter(k => Number((statuses || {})[k]) > 0).map(k => statuses[k] + ' ' + STATUS_CHIPS[k][0]).join(', ');
        function cardSummary(program) {
            const breakdown = statusBreakdown(program.version_statuses);
            return plural(Number(program.curriculum_count), 'curriculum', 'curricula') + ' · ' + plural(Number(program.version_count), 'version') + (breakdown ? ' (' + breakdown + ')' : '');
        }
        const skeletonCard = () => '<div class="csms-program-card csms-program-card--loading" aria-hidden="true"><span class="csms-program-card__main"><span class="csms-skeleton" style="width:40px;height:40px;flex:none"></span><span class="csms-program-card__text"><span class="csms-skeleton" style="width:45%;height:22px"></span><span class="csms-skeleton" style="width:90%;height:14px"></span></span></span><span class="csms-program-card__foot"><span class="csms-skeleton" style="width:40%;height:14px"></span></span></div>';
        const cardHref = program => views.address({ level: cards.level, q: findInput.value.trim(), program: Number(program.id) });
        function cardHtml(program) {
            const level = program.level === 'shs' ? 'shs' : 'college';
            const assigned = Number(program.assigned_count), hasCurriculum = Number(program.curriculum_count) > 0;
            const summary = (assigned ? plural(assigned, 'subject') + ' assigned' : 'No subjects assigned yet') + ' · ' + (hasCurriculum ? cardSummary(program) : 'No curriculum yet');
            const codes = program.matches || [];
            const found = codes.length ? '<span class="csms-program-card__matches">Matches: ' + esc(codes.slice(0, 3).join(', ')) + (codes.length > 3 ? ' +' + (codes.length - 3) : '') + '</span>' : '';
            const main = '<span class="csms-program-card__main"><span class="csms-program-card__head"><span class="csms-program-card__icon" aria-hidden="true"><i class="fa-solid ' + ICON[level] + '"></i></span>' +
                '<span class="csms-program-card__code">' + esc(program.program_code) + '</span></span><span class="csms-program-card__name">' + esc(program.program_name) + '</span>' + found + '</span>';
            const chip = hasCurriculum ? cardChip(program.version_statuses) : null;
            const foot = '<span class="csms-program-card__foot"><span class="csms-program-card__count">' + (assigned ? '<strong>' + assigned + '</strong> ' + (assigned === 1 ? 'subject' : 'subjects') + ' assigned' : 'No subjects assigned yet') + '</span>' +
                (chip ? '<span class="csms-chip ' + chip[1] + '">' + chip[0] + '</span>' : '');
            return '<a class="csms-program-card csms-program-card--' + level + (assigned ? '' : ' csms-program-card--muted') + '" data-program="' + Number(program.id) + '" href="' + esc(cardHref(program)) + '" title="' + esc(summary) + '" aria-label="Open subjects of ' + esc(program.program_code) + '. ' + esc(summary) + '">' + main +
                foot + '<i class="fa-solid fa-arrow-right csms-program-card__arrow" aria-hidden="true"></i></span></a>';
        }
        function cardStates(which, message) {
            $('cardLoading').hidden = which !== 'loading';
            $('cardError').hidden = which !== 'error';
            $('cardNoMatch').hidden = which !== 'nomatch';
            $('cardGroups').hidden = which !== 'list';
            if (which === 'error') $('cardErrorText').textContent = message || '';
        }
        function renderOptionCounts(payload) {
            const college = Number(payload.groups.college) || 0, shs = Number(payload.groups.shs) || 0;
            optionCounts($('cardLevel'), { all: college + shs, college, shs, unassigned: Number(payload.unassigned_count) || 0 });
        }
        const LEVEL_NOUN = { college: 'College programs', shs: 'Senior High School strands' };
        // "GE5 found in 3 programs", and the way to matching subjects that no program has.
        function renderFound(payload) {
            const q = searchQuery(), found = payload.found || { subjects: 0, programs: 0 }, inList = cards.level === 'unassigned';
            const loose = q && !inList ? Number(payload.unassigned_count) || 0 : 0;
            const inPrograms = Boolean(q) && !inList && found.subjects > 0;
            $('cardFoundText').textContent = inPrograms ? (found.subjects === 1 ? found.code : plural(found.subjects, 'matching subject')) + ' found in ' + plural(found.programs, 'program') : '';
            $('cardFoundUnassigned').textContent = loose ? plural(loose, 'matching subject') + ' not assigned to any program' : '';
            $('cardFoundUnassigned').hidden = !loose;
            $('cardFound').hidden = !inPrograms && !loose;
        }
        function renderCards(payload) {
            const q = searchQuery();
            ['college', 'shs'].forEach(level => {
                const rows = (payload.programs || []).filter(p => p.level === level);
                const section = document.querySelector('#cardGroups [data-group="' + level + '"]');
                section.hidden = (cards.level !== 'all' && cards.level !== level) || (q !== '' && rows.length === 0);
                const key = level === 'college' ? 'College' : 'Shs';
                $('cardGrid' + key).innerHTML = rows.map(cardHtml).join('');
                $('cardCount' + key).textContent = payload.groups[level];
                $('cardEmpty' + key).hidden = rows.length !== 0 || q !== '';
            });
            const shown = Number(payload.pagination.total_records) || 0;
            const allPrograms = (Number(payload.groups.college) || 0) + (Number(payload.groups.shs) || 0);
            const empty = q && !shown ? (allPrograms && cards.level !== 'all' ? 'No ' + LEVEL_NOUN[cards.level] + " match '" + q + "'." : "No programs or strands match '" + q + "'.") : '';
            $('cardNoMatchText').textContent = empty;
            $('cardClear').dataset.action = allPrograms ? 'all' : 'clear';
            $('cardClear').textContent = allPrograms ? 'Show all' : 'Clear search';
            cardStates(empty ? 'nomatch' : 'list');
        }
        // ---- Unassigned subjects: the subjects of no program ----
        const stateRow = html => { $('unassignedRows').innerHTML = '<tr><td colspan="' + (canAssign ? 5 : 4) + '" class="state-cell">' + html + '</td></tr>'; };
        const rowHtml = row => '<tr class="csms-row-click" tabindex="0" data-row="' + Number(row.id) + '" aria-haspopup="dialog" aria-label="Open ' + esc(row.subject_code) + '">' +
            '<td class="csms-ctable__code csms-code-cell">' + ui.codeHtml(row.subject_code) + referenceChip(row) + '</td><td>' + esc(row.subject_title) + '</td>' +
            '<td class="csms-ctable__num">' + esc(num(row.units)) + '</td><td>' + ui.statusBadge(row.status) + '</td>' +
            // The server refuses inactive and reference-only subjects, so they get no action.
            (canAssign ? '<td>' + (row.status === 'active' && !row.record_source ? '<button type="button" class="row-action-button" data-assign="' + Number(row.id) + '" data-label="' + esc(row.subject_code + ' — ' + row.subject_title) + '">Assign to program</button>' : '<span class="subtle-text">—</span>') + '</td>' : '') + '</tr>';
        async function loadUnassigned() {
            const ticket = ++unassigned.request, q = searchQuery();
            const params = { action: 'list', page: unassigned.page, per_page: PER_PAGE, with_assignments: '1', level: 'unassigned' };
            if (q) params.search = q;
            try {
                const payload = await ui.fetchJson(api, params);
                if (ticket !== unassigned.request || cards.level !== 'unassigned') return;
                unassigned.page = Number(payload.pagination.page);
                if (!canBrowse) optionCounts($('cardLevel'), { unassigned: Number(payload.level_counts.unassigned) });
                if (payload.subjects.length) $('unassignedRows').innerHTML = payload.subjects.map(rowHtml).join('');
                else stateRow(q ? 'No unassigned subjects match.' : 'Every subject is assigned to a program.');
                ui.renderPagination($('unassignedPagination'), payload.pagination, n => { unassigned.page = n; loadUnassigned(); });
            } catch (error) {
                if (ticket !== unassigned.request) return;
                stateRow('<span role="alert">Subjects could not be loaded. ' + esc(friendly(error)) + '</span> <button type="button" class="button-muted" data-retry>Retry</button>');
                $('unassignedPagination').innerHTML = '';
            }
        }
        async function loadCards() {
            const ticket = ++cards.request, list = cards.level === 'unassigned';
            $('cardLevel').value = cards.level;
            $('programList').hidden = list;
            $('unassignedPanel').hidden = !list;
            $('cardFound').hidden = true;
            let rows = null;
            if (list) { stateRow('Loading subjects…'); rows = loadUnassigned(); }
            if (!canBrowse) return rows;
            if (!list) { $('cardLoading').innerHTML = skeletonCard().repeat(5); cardStates('loading'); }
            const params = { action: 'program_cards', page: 1, per_page: 100 }, q = searchQuery();
            if (q) params.search = q;
            if (cards.level === 'college' || cards.level === 'shs') params.level = cards.level;
            try {
                const payload = await ui.fetchJson(api, params);
                if (ticket !== cards.request) return;
                renderOptionCounts(payload);
                renderFound(payload);
                if (!list) renderCards(payload);
            } catch (error) {
                if (ticket !== cards.request || list) return;
                cardStates('error', friendly(error));
            }
            await rows;
        }
        // A search still waiting when a program is opened must not run on the program view.
        function runSearch() { if (root.dataset.view !== 'cards') return; unassigned.page = 1; views.listChanged(); loadCards(); }
        function show(level) { cards.level = level; unassigned.page = 1; views.listChanged(); loadCards(); }
        // A plain click opens the program in place (history entry); new tab / new window keep the link's own behaviour.
        $('cardGroups').addEventListener('click', event => {
            const card = event.target.closest('a[data-program]');
            if (!card || event.button || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault(); views.openProgram(Number(card.dataset.program));
        });
        findInput.addEventListener('input', ui.debounce(() => { if (findInput.value.trim().length === 1) return; runSearch(); }, 300));
        findInput.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); if (findInput.value.trim().length !== 1) runSearch(); }
            else if (event.key === 'Escape' && findInput.value) { event.preventDefault(); findInput.value = ''; runSearch(); }
        });
        $('cardLevel').addEventListener('change', () => show($('cardLevel').value));
        $('cardFoundUnassigned').addEventListener('click', () => show('unassigned'));
        $('cardClear').addEventListener('click', () => {
            if ($('cardClear').dataset.action === 'all') { show('all'); return; }
            findInput.value = ''; runSearch(); findInput.focus();
        });
        $('cardRetry').addEventListener('click', loadCards);
        $('unassignedRows').addEventListener('click', event => {
            const button = event.target.closest('[data-assign]');
            if (button) { assign?.open({ view: 'subject', id: Number(button.dataset.assign), context: button.dataset.label }); return; }
            if (event.target.closest('[data-retry]')) { loadUnassigned(); return; }
            const tr = event.target.closest('[data-row]'); if (tr) { tr.focus({ preventScroll: true }); subjects.openDetails(Number(tr.dataset.row)); }
        });
        $('unassignedRows').addEventListener('keydown', event => { if (event.target.matches?.('[data-row]') && ['Enter', ' '].includes(event.key)) { event.preventDefault(); subjects.openDetails(Number(event.target.dataset.row)); } });
        views.register('list', {
            // Shown on load and on Back: the filters of the address, and the Unassigned page of that history entry.
            show({ level, q }, kept) {
                findInput.value = q;
                cards.level = !canBrowse ? 'unassigned' : ['college', 'shs', 'unassigned'].includes(level) ? level : 'all';
                unassigned.page = kept?.page || 1;
                return loadCards();
            },
            reload: loadCards,
            filters: () => ({ level: canBrowse ? cards.level : 'all', q: findInput.value.trim() }),
            page: () => unassigned.page
        });
    }
}());
