(function () {
    'use strict';
    // Academic Strand/Course Assignment, one program open (?program=): a flat, paged table of its assigned subjects with the number of this
    // program's curriculum versions that use each ("Curricula"). A row opens the shared subject dialog (full "Used in" list, Edit, Unassign).
    // Assign / Unassign are PROGRAM-level; placing is done in the Curriculum Builder only. The program list is subject-catalog.js.
    const ui = window.CurriculumUI, root = document.getElementById('programAssignmentWorkspace'), views = window.CSMSAssignmentViews;
    if (!ui || !root || !views || !document.getElementById('programView')) return;
    const $ = id => document.getElementById(id), esc = ui.escapeHtml;
    const api = root.dataset.assignmentApi, manage = root.dataset.canManage === '1';
    let programId = 0;
    const { chipList, referenceChip, optionCounts } = window.CSMSSubjectForm;
    const subjectForm = views.subjects;
    const PER_PAGE = 10;
    const state = { program: null, page: 1, request: 0 };
    const dialogs = { reconcile: manage ? ui.createModal($('reconcileModal')) : null };
    const programLabel = () => `${state.program.program_code} — ${state.program.program_name}`;
    const plural = n => `${n} subject${n === 1 ? '' : 's'}`;

    // Preview of "Assign placed subjects": curriculum code and short term ("BSIT-2026 · Y1 S1"); the same code and term in several versions shows once.
    function shortTerm(p) {
        const year = String(p.year_level || '').trim(), sem = String(p.semester || '').trim();
        const grade = /^grade\s*(\d+)$/i.exec(year), number = /^(?:(?:year|yr)\s*)?(\d)/i.exec(year), term = /^(?:sem(?:ester)?\s*)?([12])/i.exec(sem);
        return [grade ? 'G' + grade[1] : number ? 'Y' + number[1] : year, term ? 'S' + term[1] : sem].filter(Boolean).join(' ');
    }
    function usedIn(placements) {
        const seen = new Map();
        (placements || []).forEach(p => {
            const text = [p.curriculum_code, shortTerm(p)].filter(Boolean).join(' · ');
            if (!seen.has(text)) seen.set(text, []);
            seen.get(text).push(p.version_label);
        });
        if (!seen.size) return '<span class="subtle-text">Not in a curriculum yet</span>';
        return chipList([...seen].map(([text, versions]) => ({ text, html: `<span class="csms-chip csms-chip--type" title="${esc('Version ' + versions.join(', '))}">${esc(text)}</span>` })), 2);
    }
    // How many curriculum versions of this program use the subject.
    function curricula(placements) {
        const versions = new Set((placements || []).map(p => Number(p.version_id))).size;
        return versions ? String(versions) : '<span class="subtle-text">Not yet</span>';
    }
    const rowHtml = r => `<tr class="csms-row-click" tabindex="0" data-row="${r.subject_id}" aria-haspopup="dialog" aria-label="Open ${esc(r.subject_code)}">`
        + `<td class="csms-ctable__code csms-code-cell">${ui.codeHtml(r.subject_code)}${referenceChip(r)}</td><td>${esc(r.subject_title)}</td>`
        + `<td class="csms-ctable__num">${esc(ui.formatUnits(r.units))}</td><td class="csms-ctable__center">${curricula(r.placements)}</td><td>${ui.statusBadge(r.subject_status)}</td></tr>`;
    const stateRow = html => { $('programSubjectRows').innerHTML = `<tr><td colspan="5" class="state-cell">${html}</td></tr>`; };

    // ---- Buttons and the one-time notice (legacy placements without an assignment) ----
    const blockReason = () => !state.program ? 'Select a program first.' : state.program.status !== 'active' ? 'Inactive programs cannot receive new assignments.' : '';
    function syncActions(missing) {
        $('programHeading').innerHTML = `<strong>${esc(state.program.program_code)}</strong> · ${esc(state.program.program_name)}`;
        $('backLabel').textContent = state.program.level === 'shs' ? 'Back to strands' : 'Back to programs';
        if (!manage) return;
        const reason = blockReason();
        ['assignButton', 'newSubjectButton'].forEach(id => { const b = $(id); if (b) b.disabled = reason !== ''; });
        $('programEmpty').querySelectorAll('[data-empty-action]').forEach(b => { b.disabled = reason !== ''; b.title = reason; });
        $('cimfReviewButton').disabled = false;
        $('assignReason').hidden = reason === '';
        $('assignReasonTip').textContent = reason;
        $('placedNotice').hidden = !(missing > 0) || reason !== '';
        $('placedNoticeText').textContent = missing > 0 ? `${plural(missing)} placed in this program's curricula ${missing === 1 ? 'is' : 'are'} not assigned.` : '';
        $('reconcileButton').textContent = `Assign ${missing} placed subject${missing === 1 ? '' : 's'}`;
    }

    // ---- The toolbar's "Used in" options: All, one per curriculum version of this program, Not in a curriculum yet (with counts) ----
    function renderUsedOptions(versions, counts) {
        const select = $('usedFilter'), current = select.value;
        const option = (value, label) => { const o = new Option(label, value); o.dataset.label = label; return o; };
        select.replaceChildren(option('', 'Used in: All'), ...versions.map(v => option(String(v.version_id), `${v.curriculum_code} · ${v.version_label}${v.archived ? ' · Archived' : ''}`)), option('unplaced', 'Not in a curriculum yet'));
        select.value = current;
        optionCounts(select, { all: counts.all, unplaced: counts.unplaced, ...Object.fromEntries(versions.map(v => [v.version_id, v.total])) });
    }

    // A program with no subjects has no toolbar, table or pagination: only the empty state.
    function showEmpty(empty) {
        $('programEmpty').hidden = !empty;
        $('assignmentFilters').hidden = empty;
        $('programSubjectPanel').hidden = empty;
    }
    // ---- The table ----
    async function load() {
        const ticket = ++state.request, search = $('assignmentSearch').value.trim();
        try {
            const payload = await ui.fetchJson(api, { action: 'program_subjects', program_id: programId, used: $('usedFilter').value, sort: $('subjectSort').value, search, page: state.page, per_page: PER_PAGE });
            if (ticket !== state.request) return;
            state.program = payload.program; state.page = Number(payload.pagination.page);
            renderUsedOptions(payload.versions, payload.counts);
            $('programTotals').textContent = `${payload.counts.all} assigned · ${payload.counts.all - payload.counts.unplaced} in a curriculum`;
            showEmpty(!payload.counts.all);
            if (payload.subjects.length) $('programSubjectRows').innerHTML = payload.subjects.map(rowHtml).join('');
            else stateRow('No subjects match.');
            ui.renderPagination($('programSubjectPagination'), payload.pagination, n => { state.page = n; load(); });
            syncActions(Number(payload.placed_not_assigned));
        } catch (error) {
            if (ticket !== state.request) return;
            showEmpty(false);
            stateRow(`<span role="alert">${esc(error.message || 'Subjects could not be loaded.')}</span> <button type="button" class="button-muted" data-retry>Retry</button>`);
            $('programSubjectPagination').innerHTML = '';
        }
    }
    const reload = () => { state.page = 1; load(); };

    // Opening a program (or coming back to one): nothing of the previous program stays on screen.
    function show(id) {
        programId = id; state.program = null; state.page = 1;
        $('assignmentFilters').reset();
        $('usedFilter').value = '';
        $('programHeading').textContent = ''; $('programTotals').textContent = ''; $('backLabel').textContent = 'Back to programs';
        $('programSubjectPagination').innerHTML = '';
        showEmpty(false);
        stateRow('Loading subjects…');
        if (manage) {
            ['assignButton', 'newSubjectButton', 'cimfReviewButton'].forEach(b => { if ($(b)) $(b).disabled = true; });
            $('placedNotice').hidden = true; $('assignReason').hidden = true;
        }
        return load();
    }
    views.register('program', { show, reload: () => load() });
    $('programEmpty').addEventListener('click', e => { const b = e.target.closest('[data-empty-action]'); if (b) $(b.dataset.emptyAction)?.click(); });

    // ---- The shared subject dialog: New subject (pre-filled with this program), details, Edit, Unassign ----
    $('newSubjectButton')?.addEventListener('click', () => {
        const blocked = blockReason();
        if (blocked) { ui.showToast(blocked, 'error'); return; }
        subjectForm?.openCreate({ id: programId, program_code: state.program.program_code, program_name: state.program.program_name, level: state.program.level });
    });
    const openRow = tr => { tr.focus({ preventScroll: true }); subjectForm?.openDetails(Number(tr.dataset.row), { id: programId, program_code: state.program.program_code }); };
    $('programSubjectRows').addEventListener('click', e => {
        if (e.target.closest('[data-retry]')) { load(); return; }
        const tr = e.target.closest('[data-row]'); if (tr) openRow(tr);
    });
    $('programSubjectRows').addEventListener('keydown', e => { if (e.target.matches?.('[data-row]') && ['Enter', ' '].includes(e.key)) { e.preventDefault(); openRow(e.target); } });
    ['usedFilter', 'subjectSort'].forEach(id => $(id).addEventListener('change', reload));
    $('assignmentFilters').addEventListener('submit', e => { e.preventDefault(); reload(); });
    $('assignmentSearch').addEventListener('input', ui.debounce(reload, 250));
    if (!manage) return;

    // ---- CIMF Assignment Review (program level) ----
    $('cimfReviewButton').addEventListener('click', () => {
        if (!window.CSMSCIMF) { ui.showToast('CIMF review is not available on this page.', 'error'); return; }
        window.CSMSCIMF.open('review', {});
    });

    // ---- Assign existing subject (the shared dialog, bulk) ----
    $('assignButton').addEventListener('click', () => {
        const blocked = blockReason();
        if (blocked) { ui.showToast(blocked, 'error'); return; }
        views.assign.open({ view: 'program', id: programId, context: programLabel() });
    });

    // ---- Assign N placed subjects: preview, then one server action (single transaction, idempotent, placements untouched) ----
    const reviewUi = window.CsmsReview.create($('reconcileChecks'), { esc, onAction: () => {} });
    $('reconcileButton').addEventListener('click', async () => {
        let preview;
        try { preview = (await ui.fetchJson(api, { action: 'placed_preview', program_id: programId })).preview; }
        catch (error) { ui.showToast(error.message || 'The preview could not be loaded.', 'error'); return; }
        ui.clearFormError($('reconcileModal'));
        $('reconcileContext').textContent = programLabel();
        const columns = [{ header: 'Code', code: true, cell: r => esc(r.subject_code) }, { header: 'Title', cell: r => esc(r.subject_title) }, { header: 'Units', cell: r => esc(r.units) }, { header: 'Used in', cell: r => usedIn(r.placements) }];
        reviewUi.reset();
        reviewUi.render([{ title: "Placed in this program's curricula, not yet assigned", note: '', checks: [
            { key: 'reconcile-assign', label: 'Will be assigned', hint: 'Active subjects only.', rows: preview.assignable, columns },
            { key: 'reconcile-skip', label: 'Skipped, inactive', hint: 'Inactive subjects are never assigned.', severity: 'warning', rows: preview.skipped_inactive, columns } ] }]);
        // Open the lists so the whole preview is visible without extra clicks.
        $('reconcileChecks').querySelectorAll('[data-review-issue]').forEach(head => { if (!head.closest('.csms-check').classList.contains('is-open')) head.click(); });
        const n = preview.assignable.length;
        $('confirmReconcile').textContent = n ? `Assign ${n} subject${n === 1 ? '' : 's'}` : 'Nothing to assign';
        $('confirmReconcile').disabled = n === 0 || preview.program_status !== 'active';
        dialogs.reconcile.open();
    });
    $('confirmReconcile').addEventListener('click', async () => {
        const button = $('confirmReconcile'); button.disabled = true;
        const data = new FormData(); data.set('action', 'assign_placed'); data.set('program_id', programId);
        try { const result = await ui.postForm(api, data); dialogs.reconcile.close(); ui.showToast(result.message, 'success'); await load(); }
        catch (error) { ui.showFormError($('reconcileModal'), error.message || 'The subjects could not be assigned. Nothing was changed.'); button.disabled = false; }
    });
}());
