(function () {
    'use strict';
    // Curriculum Builder workspace. One page: context bar, version header (status, review stepper, units against
    // the target, conflicts, the next step for this user), and tabs for the plan, details and review history.
    // Every rule is the server's; this page only shows what the endpoints return and hides controls that would be refused.

    const root = document.getElementById('builderRoot');
    const ui = window.CurriculumUI;
    const view = window.CurriculumPlacementView;
    if (!root || !ui || !view) return;
    const sourceLabels = ui.sources;   // one documentary-source label set with the Compliance Validator (curriculum-common.js)

    const $ = id => document.getElementById(id);
    const esc = ui.escapeHtml;
    const api = {
        programs: root.dataset.programApi, curricula: root.dataset.curriculumApi, versions: root.dataset.versionApi,
        assignments: root.dataset.assignmentApi, requirements: root.dataset.requirementApi, review: root.dataset.reviewApi,
        references: root.dataset.referenceApi, compliance: root.dataset.complianceApi
    };
    const flag = key => root.dataset[key] === '1';
    const can = {
        submit: flag('canSubmit'), decide: flag('canDecide'), attach: flag('canAttach'), editPlan: flag('canEditPlan'), pickSubject: flag('canPickSubject'), assignSubjects: flag('canAssignSubjects'), createCurriculum: flag('canCreateCurriculum'), createVersion: flag('canCreateVersion'), prerequisites: flag('canViewPrerequisites'),
        exportVersion: flag('canExport'), exportDraft: flag('canExportDraft'), exportOfficial: flag('canExportOfficial'), history: flag('canHistory')
    };
    const me = Number(root.dataset.userId) || 0;
    const state = { program: null, ticket: 0, versionId: 0, ws: null, summary: null, review: null, placements: [], graph: null, tab: 'plan' };

    // ---- Context bar --------------------------------------------------------------------------------------------
    // The selected program record, however it was chosen (picker, address, saved context): New curriculum starts from it.
    document.addEventListener('csms:curriculum-context-selection', function (event) {
        if (Number(event.detail?.index) === 0) state.program = event.detail.item || null;
    });
    const cascade = ui.createCascadingAutocomplete({
        // The shared working-context script resolves the address, then the saved context (UI_Decisions D4).
        levels: [
            {
                input: $('programSearch'), valueInput: $('programId'), list: $('programOptions'),
                helpText: 'Search stored academic programs.', selectedText: 'Program selected.',
                noResultsText: 'No matching programs found.', placeholder: 'Search program code or name',
                search: async query => (await ui.fetchJson(api.programs, { action: 'list', page: 1, per_page: 50, search: query, status: '' })).programs,
                getId: item => item.id,
                format: item => ({ label: item.program_code + ' — ' + item.program_name, code: item.program_code, title: item.program_name })
            },
            {
                input: $('curriculumSearch'), valueInput: $('curriculumId'), list: $('curriculumOptions'),
                helpText: 'Select a program first.', selectedText: 'Curriculum selected.',
                noResultsText: 'No matching curricula found.', placeholder: 'Search curriculum code or name',
                disabledPlaceholder: 'Choose program first', minimumLength: 0, showSuggestionsOnEnable: true, showSuggestionsOnFocus: true, focusOnEnable: true,
                search: async query => $('programId').value ? (await ui.fetchJson(api.curricula, {
                    action: 'list', page: 1, per_page: 50, search: query, status: '', academic_program_id: $('programId').value
                })).curricula : [],
                getId: item => item.id,
                format: item => ({ label: item.curriculum_code + ' — ' + item.curriculum_name, code: item.curriculum_code, title: item.curriculum_name }),
                footer: can.createCurriculum ? { label: '+ New curriculum', onClick: openCurriculumForm } : null,
                pageShowsEmpty: true   // showNoCurriculum()
            },
            {
                input: $('versionSearch'), valueInput: $('versionId'), list: $('versionOptions'),
                helpText: 'Select a curriculum first.', selectedText: 'Version selected.',
                noResultsText: 'No matching versions found.', placeholder: 'Search version label',
                disabledPlaceholder: 'Choose curriculum first', minimumLength: 0, showSuggestionsOnEnable: true, showSuggestionsOnFocus: true, focusOnEnable: true,
                search: async query => $('curriculumId').value ? (await ui.fetchJson(api.versions, {
                    action: 'list', curriculum_id: $('curriculumId').value, page: 1, per_page: 50, search: query
                })).versions : [],
                getId: item => item.id,
                format: item => ({ label: item.version_label, code: item.version_label, title: item.record_source ? 'CHED CMO 25 s.2015 sample - reference, not BCP data' : (item.effective_academic_year || '') }),
                footer: can.createVersion ? { label: '+ New version', onClick: openVersionForm } : null
            }
        ],
        onChange: function (index, item, id, action) {
            if (index === 2 && action === 'select') loadVersion(Number(id));
            else clearVersion();
            if (index === 0 && action === 'select') showNoCurriculum(item);
        }
    });

    function showState(title, text, icon, actionHtml) {
        $('builderVersion').hidden = true;
        const box = $('builderState');
        box.hidden = false;
        box.innerHTML = '<i class="fa-solid ' + (icon || 'fa-table-list') + '" aria-hidden="true"></i><h2>' + esc(title) + '</h2>' + (text ? '<p>' + esc(text) + '</p>' : '') + (actionHtml || '');
    }

    // A program without any curriculum: says so, with New curriculum for the roles that may create one.
    async function showNoCurriculum(program) {
        const ticket = state.ticket;
        let total;
        try {
            total = Number((await ui.fetchJson(api.curricula, { action: 'list', page: 1, per_page: 10, search: '', status: '', academic_program_id: program.id })).pagination.total_records);
        } catch (error) { return; }   // the picker reports lookup errors itself
        if (ticket !== state.ticket || total !== 0) return;
        showState('No curriculum for ' + program.program_code + ' yet.', '', 'fa-folder-open', can.createCurriculum
            ? '<button type="button" class="primary-action-button" data-new-curriculum><i class="fa-solid fa-plus" aria-hidden="true"></i> New curriculum</button>' : '');
    }
    $('builderState').addEventListener('click', event => { if (event.target.closest('[data-new-curriculum]')) openCurriculumForm(); });

    function clearVersion() {
        state.ticket++;
        state.versionId = 0;
        $('builderActions').innerHTML = '';
        $('builderLinks').innerHTML = '';
        $('builderMore').hidden = true;
        showState('Choose a curriculum version to begin', 'Pick a program, curriculum and version above. Your last choice is remembered.');
    }

    // ---- Loading ------------------------------------------------------------------------------------------------
    // quiet: refresh in place after a plan edit, keeping the page and tab where they are.
    async function loadVersion(id, quiet) {
        if (!id) return;
        const ticket = ++state.ticket;
        state.versionId = id;
        if (!quiet) showState('Loading version…', '', 'fa-spinner fa-spin');
        try {
            const [ws, summary, review, placements, graph] = await Promise.all([
                ui.fetchJson(api.references, { action: 'workspace', curriculum_version_id: id }),
                ui.fetchJson(api.versions, { action: 'builder_summary', curriculum_version_id: id }),
                ui.fetchJson(api.review, { action: 'history', curriculum_version_id: id }),
                view.load(page => ui.fetchJson(api.assignments, { action: 'list', curriculum_version_id: id, page: page, per_page: 50 }), () => ticket === state.ticket),
                can.prerequisites ? ui.fetchJson(api.requirements, { action: 'workspace', curriculum_version_id: id }).catch(() => null) : Promise.resolve(null)
            ]);
            if (ticket !== state.ticket || placements === null) return;
            Object.assign(state, { ws: ws.workspace, summary: summary.summary, review: review, placements: placements, graph: graph });
            render();
            if (!quiet) showLinkedSubject();
        } catch (error) {
            if (ticket !== state.ticket) return;
            showState('This version could not be opened', error.message || 'Try again, or choose another version.', 'fa-circle-exclamation');
            window.CSMSContextLoading?.contentFailed();
        } finally {
            if (ticket === state.ticket) window.CSMSContextLoading?.contentLoaded(String(id));
        }
    }

    // ---- Deep link (read-only): ?version_id=<id>&subject=<id>, e.g. from Academic Strand/Course Assignment. Once the linked version
    // is open, the Plan tab scrolls to that subject's row and highlights it briefly (the plan search's current-match outline). The
    // parameter is then dropped from the address, so a reload or another version does not repeat it. Nothing is saved.
    function showLinkedSubject() {
        const params = new URLSearchParams(window.location.search);
        const subject = params.get('subject');
        if (!subject || !/^\d+$/.test(subject)) return;
        const linkedVersion = params.get('version_id');
        if (linkedVersion && String(linkedVersion) !== String(state.versionId)) return;
        params.delete('subject');
        const query = params.toString();
        window.history.replaceState(window.history.state, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
        const row = $('builderPlan').querySelector('tr[data-subject-id="' + subject + '"]');
        if (!row) return;
        if (state.tab !== 'plan') selectTab('plan', false);
        const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
        row.classList.add('is-current-match');
        row.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
        setTimeout(function () { if (!planSearchActive) row.classList.remove('is-current-match'); }, 2500);
    }

    // ---- Conflicts ----
    // subject id -> the conflicts that involve it: { kind: 'sequence', item } or { kind: 'cycle', chain }.
    function conflictMap() {
        const map = new Map();
        const review = state.graph && state.graph.review;
        if (!review) return null;
        const add = (id, entry) => { const key = String(id); map.set(key, (map.get(key) || []).concat([entry])); };
        (review.sequencing || []).forEach(item => {
            const entry = { kind: 'sequence', item: item };
            add(item.target_subject_id, entry);
            if (String(item.prerequisite_subject_id) !== String(item.target_subject_id)) add(item.prerequisite_subject_id, entry);
        });
        (review.cycles || []).forEach(cycle => {
            const chain = cycle.slice(0, -1);
            const entry = { kind: 'cycle', chain: chain };
            chain.forEach(subject => add(subject, entry));
        });
        return map;
    }

    const CONFLICT_TYPE = {
        prerequisite_same_period: 'Prerequisite placed in the same period',
        prerequisite_after_target: 'Prerequisite placed after the subject',
        self_prerequisite: 'Subject listed as its own prerequisite',
        missing_placement: 'Placement missing or incomplete',
        unresolved_sequence: 'Sequence cannot be verified'
    };

    function placementText(year, semester) {
        const parts = [year ? view.yearLabel(year) : '', semester || ''].filter(Boolean);
        return parts.length ? parts.join(' / ') : 'Not placed';
    }

    function subjectPlacement(subjectId) {
        const row = state.placements.find(item => String(item.subject_id) === String(subjectId));
        return row ? { code: row.subject_code, title: row.subject_title, where: placementText(row.year_level, row.semester) } : { code: 'Subject #' + subjectId, title: '', where: 'Not placed' };
    }

    function openConflict(subjectId) {
        const map = conflictMap();
        const entries = (map && map.get(String(subjectId))) || [];
        const me = subjectPlacement(subjectId);
        showConflicts(entries, subjectId, me.code + (me.title ? ' — ' + me.title : '') + ' · ' + me.where);
    }

    function showConflicts(entries, subjectId, context) {
        $('builderConflictSubject').textContent = context;
        const line = (label, code, title, where, current) => '<tr' + (current ? ' class="is-current"' : '') + '><th scope="row">' + esc(label) + '</th><td><strong class="csms-code-cell">' + esc(code) + '</strong> ' + esc(title || '') + (current ? ' <span class="builder-conflict-this">this subject</span>' : '') + '</td><td>' + esc(where) + '</td></tr>';
        $('builderConflictBody').innerHTML = entries.map(function (entry, index) {
            let head, body;
            if (entry.kind === 'sequence') {
                const it = entry.item;
                head = CONFLICT_TYPE[it.type] || 'Prerequisite conflict';
                body = '<p>' + esc(it.message || '') + '</p><table class="builder-conflict-table"><thead><tr><th scope="col"><span class="sr-only">Role</span></th><th scope="col">Subject</th><th scope="col">Placed in</th></tr></thead><tbody>' +
                    line('Prerequisite', it.prerequisite_code, it.prerequisite_title, placementText(it.prerequisite_year, it.prerequisite_semester), String(it.prerequisite_subject_id) === String(subjectId)) +
                    line('Subject', it.target_code, it.target_title, placementText(it.target_year, it.target_semester), String(it.target_subject_id) === String(subjectId)) + '</tbody></table>';
            } else {
                head = 'Circular prerequisite chain';
                body = '<p>These subjects require each other in a loop, so none can be taken first.</p><table class="builder-conflict-table"><thead><tr><th scope="col"><span class="sr-only">Step</span></th><th scope="col">Subject</th><th scope="col">Placed in</th></tr></thead><tbody>' +
                    entry.chain.map((id, step) => { const p = subjectPlacement(id); return line('Step ' + (step + 1), p.code, p.title, p.where, String(id) === String(subjectId)); }).join('') + '</tbody></table>';
            }
            return '<section class="builder-conflict-card"><h3>' + (entries.length > 1 ? (index + 1) + '. ' : '') + esc(head) + '</h3>' + body + '</section>';
        }).join('') || '<p>No conflict is recorded for this subject any more. Reload the version.</p>';
        dialogs.conflict.open();
    }
    // ---- Rendering ----------------------------------------------------------------------------------------------
    const ROLE_LABEL = { unclassified: 'Unclassified', proposed: 'Proposed revision', reference: 'Reference' };

    function lastEdit() {
        const edit = state.summary.last_edit;
        if (!edit) return 'Last edit not recorded';
        const when = new Date(String(edit.at).replace(' ', 'T'));
        let text = '';
        if (!isNaN(when)) {
            const time = when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
            const today = new Date().toDateString() === when.toDateString();
            text = today ? 'Today, ' + time : when.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) + ', ' + time;
        }
        return 'Last edited' + (edit.by ? ' by ' + edit.by : '') + (text ? ' · ' + text : '');
    }

    // Friendly dates for Details and Review history: "Dec 3, 2026" and "Dec 3, 2026, 6:00 PM". Unreadable values pass through.
    function parseWhen(value) { const when = new Date(String(value || '').replace(' ', 'T')); return isNaN(when) ? null : when; }
    function friendlyDate(value) {
        const when = parseWhen(value);
        return when ? when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : String(value || '');
    }
    function friendlyDateTime(value) {
        const when = parseWhen(value);
        return when ? when.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : String(value || '');
    }

    // Details > Approval: one line from the review status and the review history already loaded (newest event first).
    function approvalText() {
        const review = state.review || {};
        const events = review.events || [];
        const by = (action, verb) => {
            const event = events.find(item => item.action === action);
            if (!event) return verb;
            const date = parseWhen(event.created_at) ? friendlyDate(event.created_at) : '';
            return verb + (event.actor_name ? ' by ' + event.actor_name : '') + (date ? ' on ' + date : '');
        };
        switch (review.review_status) {
            case 'approved': return by('approve', 'Approved');
            case 'under_review': return by('submit', 'Submitted') + '. Waiting for Acad Office';
            case 'returned': return by('return', 'Returned');
            default: return 'Not yet submitted';
        }
    }

    function facts() {
        const summary = state.summary;
        $('builderUnits').textContent = ui.formatUnits(summary.placed_units);
        $('builderTarget').textContent = summary.target ? ui.formatUnits(summary.target.value) : 'Not set';
        $('builderTarget').title = summary.target ? summary.target.rule_name : 'No target set';
        const map = conflictMap();
        const conflicts = $('builderConflicts'), tile = $('builderConflictTile');
        tile.classList.remove('is-ok', 'is-warn');
        if (map === null) { conflicts.textContent = '—'; return; }
        const review = state.graph.review;
        const total = (review.sequencing || []).length + (review.cycles || []).length;
        tile.classList.add(total ? 'is-warn' : 'is-ok');
        conflicts.innerHTML = total ? '<i class="fa-solid fa-flag" aria-hidden="true"></i> ' + total + '<span class="sr-only">' + (total === 1 ? ' conflict' : ' conflicts') + '</span>' : '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> OK<span class="sr-only"> No conflicts</span>';
    }

    function button(kind, label, primary) {
        return '<button type="button" class="' + (primary ? 'primary-action-button' : 'secondary-action-button') + '" data-builder-action="' + kind + '">' + esc(label) + '</button>';
    }

    // Direct approval: one clear action per state, only for users with the permission. Draft / Returned: Submit for review
    // (Staff). In review: Approve and Return for changes (Acad Office, not the submitter). Approved: nothing (the status chip says it).
    // The server decides every step (CurriculumReviewService::submitBlocker(), the submitter-cannot-decide rule).
    function actions() {
        const ws = state.ws, review = state.review;
        const buttons = [];
        let next = '';
        const lastSubmitter = (review.events.find(event => event.action === 'submit') || {}).actor_user_id;
        const ownSubmission = lastSubmitter !== undefined && Number(lastSubmitter) === me;
        const status = review.review_status;
        if (ws.status === 'archived' || ws.record_source || ws.version_role === 'reference') {
            // History, the CHED sample or a protected reference: no review action (the status chip and Read Only say why).
        } else if (status === 'approved') {
            // Approved: no button and no note; the green Approved chip in the context bar is the whole message.
        } else if (status === 'under_review') {
            if (can.decide && review.can_decide && !ownSubmission) buttons.push(button('approve', 'Approve', true), button('return', 'Return for changes', false));
            else next = 'Waiting for Acad Office to review.';
        } else if (can.submit) {
            if (review.can_submit) buttons.push(button('submit', 'Submit for review', true));
            else if (review.submit_blocker) next = review.submit_blocker;   // e.g. no subject placed yet
        }
        $('builderActions').innerHTML = buttons.join('');
        const note = $('builderNext');
        note.hidden = !next;
        note.textContent = next;
    }

    function links() {
        const ws = state.ws;
        const query = new URLSearchParams({ program_id: ws.academic_program_id || '', curriculum_id: ws.curriculum_id, version_id: ws.id });
        const parts = [];
        // Same split as the server: approved versions need official export, others draft export.
        if (can.exportVersion) {
            const approved = ws.review_status === 'approved';
            if (approved ? can.exportOfficial : can.exportDraft) {
                parts.push('<a href="curriculum_export.php?' + esc(query.toString()) + '" class="secondary-action-button"><i class="fa-solid fa-download" aria-hidden="true"></i> Export</a>');
            } else {
                const why = approved ? 'Your role exports versions that are not yet approved.' : 'Your role exports approved versions only.';
                parts.push('<button type="button" class="secondary-action-button" id="builderExportOff" disabled title="' + esc(why) + '" aria-describedby="builderExportWhy"><i class="fa-solid fa-download" aria-hidden="true"></i> Export</button><span class="sr-only" id="builderExportWhy">' + esc(why) + '</span>');
            }
        }
        $('builderLinks').innerHTML = parts.join('');
    }

    function plan() {
        const ws = state.ws;
        const conflicts = conflictMap();
        const editable = Boolean(ws.editable) && can.editPlan;
        const canAdd = editable && can.pickSubject && Boolean(dialogs.add);
        $('builderAddOpen').hidden = !canAdd;
        $('builderPlanSearchBox').hidden = !state.placements.length;
        if (!state.placements.length) { $('builderPlan').innerHTML = '<div class="builder-empty"><i class="fa-solid fa-table-list" aria-hidden="true"></i><strong>No subjects placed yet</strong><span>Placed subjects appear here by year and semester.</span></div>'; return; }
        const rows = state.placements.map(row => Object.assign({}, row, { year_level: view.yearLabel(row.year_level) }));
        const addTerm = (year, name, label) => canAdd ? '<button type="button" class="builder-term__add" data-add-year="' + esc(year) + '" data-add-semester="' + esc(name) + '" aria-label="Add subject to ' + esc(label) + '" title="Add subject"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>' : '';
        const grouped = view.group(rows);
        const counted = (count, cents) => count + (count === 1 ? ' subject' : ' subjects') + ' · ' + esc(ui.formatUnits(cents / 100)) + ' units';
        // One semester card. The year is in the year header; screen readers also hear it in the card title.
        function termCard(year, yearName, name, term, extraClass) {
            const label = name || 'Semester not specified';
            let card = '<article class="csms-term builder-term' + extraClass + '"><header><strong><span class="sr-only">' + esc(yearName) + ' · </span>' + esc(label) + '</strong><span class="csms-term__count">' +
                (term ? counted(term.rows.length, term.cents) : '') + addTerm(year, name, yearName + ' · ' + label) + '</span></header>';
            if (!term) return card + '<p class="builder-term__empty">No subjects</p></article>';
            card += '<div class="csms-table-scroll"><table class="csms-ctable builder-subjects' + (editable ? ' is-editing' : '') + '"><thead><tr><th scope="col" class="builder-subjects__code">Code</th><th scope="col" class="builder-subjects__title">Subject name</th><th scope="col" class="builder-subjects__units">Units</th>' + (editable ? '<th scope="col" class="builder-subjects__actions"><span class="sr-only">Actions</span></th>' : '') + '</tr></thead><tbody>';
            term.rows.forEach(function (row) {
                const problems = conflicts && conflicts.get(String(row.subject_id));
                const required = Number(row.is_required) === 1;
                card += '<tr data-search="' + esc((row.subject_code + ' ' + row.subject_title).toLowerCase()) + '" data-subject-id="' + Number(row.subject_id) + '"' + (problems ? ' class="has-conflict"' : '') + '>' +
                    '<td class="builder-subjects__code csms-code-cell"><span class="builder-code" title="' + esc(row.subject_code) + '">' + ui.codeHtml(row.subject_code) + '</span></td>' +
                    '<td class="builder-subjects__title"><div class="builder-title-wrap"><span class="builder-title-text">' + esc(row.subject_title) + (required ? '' : ' <span class="placement-indicator placement-optional">Optional</span>') + '</span>' +
                    (problems ? '<button type="button" class="builder-conflict-btn" data-conflict="' + Number(row.subject_id) + '" aria-label="View conflict for ' + esc(row.subject_code) + '" title="View conflict"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></button>' : '') + '</div></td>' +
                    '<td class="builder-subjects__units">' + esc(ui.formatUnits(row.units)) + '</td>' + (editable ? '<td class="builder-subjects__actions"><button type="button" class="builder-row-btn" data-edit="' + Number(row.id) + '" aria-haspopup="dialog" aria-label="Edit placement" title="Edit placement"><i class="fa-solid fa-pen" aria-hidden="true"></i></button><button type="button" class="builder-row-btn builder-row-btn--remove" data-remove="' + Number(row.id) + '" aria-label="Remove ' + esc(row.subject_code) + '" title="Remove"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></td>' : '') + '</tr>';
            });
            return card + '</tbody></table></div><p class="builder-term__empty builder-term__nomatch" hidden>No matching subjects</p></article>';
        }
        // Every version, one path: the shared year blocks (CurriculumPlacementView.renderYears; also the Pre-requisite Rules tab).
        const html = view.renderYears(grouped, termCard, counted);
        $('builderPlan').innerHTML = html +'<p class="builder-total">Total ' + esc(ui.formatUnits(grouped.cents / 100)) + ' units · ' + grouped.count + ' subjects</p>';
        clearPlanResults();
    }

    // Typing changes nothing. Enter runs the search; Enter and the arrow keys then move between matches.
    // Escape, the box's own clear button, or editing the text restores the plan.
    let planMatches = [];
    let planMatchIndex = -1;
    let planSearchActive = false;
    function clearPlanResults() {
        planMatches = [];
        planMatchIndex = -1;
        planSearchActive = false;
        $('builderPlan').querySelectorAll('tr[data-search]').forEach(row => row.classList.remove('is-match', 'is-dimmed', 'is-current-match'));
        $('builderPlan').querySelectorAll('.builder-term__nomatch').forEach(note => { note.hidden = true; });
        $('builderPlanSearchStatus').textContent = '';
    }
    function showPlanMatch(index) {
        if (!planMatches.length) return;
        planMatchIndex = (index + planMatches.length) % planMatches.length;
        planMatches.forEach((row, i) => row.classList.toggle('is-current-match', i === planMatchIndex));
        $('builderPlanSearchStatus').textContent = (planMatchIndex + 1) + ' of ' + planMatches.length;
        const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
        planMatches[planMatchIndex].scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    }
    function runPlanSearch() {
        clearPlanResults();
        const query = $('builderPlanSearch').value.trim().toLowerCase();
        if (!query) return;
        planSearchActive = true;
        $('builderPlan').querySelectorAll('tr[data-search]').forEach(function (row) {
            const hit = row.dataset.search.includes(query);
            if (hit) planMatches.push(row);
            row.classList.toggle('is-match', hit);
            row.classList.toggle('is-dimmed', !hit);
        });
        // A semester (in either column) with no match says so under its rows.
        $('builderPlan').querySelectorAll('.builder-term').forEach(function (card) {
            const note = card.querySelector('.builder-term__nomatch');
            if (note) note.hidden = Boolean(card.querySelector('tr.is-match'));
        });
        if (planMatches.length) showPlanMatch(0);
        else $('builderPlanSearchStatus').textContent = 'No matches';
    }
    $('builderPlanSearch').addEventListener('input', clearPlanResults);
    $('builderPlanSearch').addEventListener('keydown', function (event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.currentTarget.value = '';
            clearPlanResults();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            if (!planSearchActive) runPlanSearch();
            else showPlanMatch(planMatchIndex + (event.shiftKey ? -1 : 1));
        } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && planSearchActive) {
            event.preventDefault();
            showPlanMatch(planMatchIndex + (event.key === 'ArrowDown' ? 1 : -1));
        }
    });

    const sourceKind = sourceLabels.kindLabel;

    function assessment(item) {
        if (!item) return 'not assessed';
        if (item.status === 'stale_for_current_metadata') return 'STALE (previous result: ' + String(item.historical_result || 'unknown') + ')';
        return String(item.status || 'not assessed').replaceAll('_', ' ');
    }

    // Attached sources: one row per document. The same document attached for several purposes is grouped; each purpose
    // keeps its own attachment (who, when, inherited) in the row's details.
    const PURPOSE_ORDER = { school_curriculum: 0, regulatory: 1, institutional_policy: 2, other: 3 };
    function sourceGroups(references) {
        const byId = new Map();
        references.slice().sort((x, y) => (PURPOSE_ORDER[x.reference_purpose] ?? 9) - (PURPOSE_ORDER[y.reference_purpose] ?? 9)).forEach(function (item) {
            const key = String(item.compliance_reference_id);
            if (!byId.has(key)) byId.set(key, { first: item, items: [] });
            byId.get(key).items.push(item);
        });
        return Array.from(byId.values());
    }
    // One identity chip, from the document-identity assessment: confirmed (green), none / not assessed (grey), anything else
    // (not confirmed, or a result recorded against older source details) amber.
    function identityChip(item) {
        const status = item.current_assessments && item.current_assessments.document_identity ? item.current_assessments.document_identity.status : 'not_assessed';
        const [label, css] = status === 'confirmed' ? ['Identity confirmed', 'approved'] : status === 'not_assessed' ? ['Not assessed', 'not_started'] : ['Not confirmed', 'under_review'];
        return '<span class="csms-chip csms-chip--' + css + '">' + label + '</span>';
    }
    let sourceRowSeq = 0;
    function sourceRow(group) {
        const item = group.first;
        const id = 'builderSourceDetails' + (++sourceRowSeq);
        const code = item.reference_code_snapshot || item.reference_title_snapshot || ('Source #' + item.compliance_reference_id);
        const title = [item.reference_title_snapshot && item.reference_title_snapshot !== code ? item.reference_title_snapshot : '', item.issuing_body_snapshot || 'Issuer unavailable'].filter(Boolean).join(' · ');
        const purposes = group.items.map(x => '<span class="csms-chip csms-chip--type">' + esc(sourceLabels.purposeLabel(x.reference_purpose)) + '</span>').join('');
        const earliest = group.items.slice().sort((x, y) => String(x.linked_at || '').localeCompare(String(y.linked_at || '')))[0];
        const inherited = group.items.every(x => x.inherited);
        const assess = ['document_identity', 'declared_origin', 'applicability'].map(key => key.replaceAll('_', ' ') + ': ' + assessment(item.current_assessments && item.current_assessments[key])).join(' · ');
        const warnings = [item.attachment_matches_current_source ? '' : 'The source has changed since it was attached.', item.verification_status === 'inactive' ? 'The source is now inactive or withdrawn.' : ''].filter(Boolean);
        const detail = (label, value) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>';
        const attachments = group.items.map(x => sourceLabels.purposeLabel(x.reference_purpose) + ': ' + (x.linked_by_username || 'Unknown user') + (x.linked_at ? ', ' + friendlyDate(x.linked_at) : '') + (x.inherited ? ' (inherited)' : '')).join(' · ');
        return '<li class="builder-source" data-purposes="' + esc(group.items.map(x => x.reference_purpose).join(' ')) + '" data-search="' + esc((code + ' ' + (item.reference_title_snapshot || '')).toLowerCase()) + '">' +
            '<div class="builder-source__main">' +
                '<p class="builder-source__name"><strong class="csms-code-cell builder-source__code">' + esc(code) + '</strong><span class="builder-source__title">' + esc(title) + '</span></p>' +
                '<p class="builder-source__chips"><span class="sr-only">Purpose: </span>' + purposes + identityChip(item) + (inherited ? '<span class="csms-chip csms-chip--reference">Inherited</span>' : '') + '</p>' +
                '<p class="builder-source__by">Attached by ' + esc(earliest.linked_by_username || 'Unknown user') + (earliest.linked_at ? ' · ' + esc(friendlyDate(earliest.linked_at)) : '') + '</p>' +
            '</div>' +
            '<button type="button" class="builder-source__toggle" aria-expanded="false" aria-controls="' + id + '">Show details</button>' +
            '<dl class="builder-source__details" id="' + id + '" hidden>' +
                detail('Locator and notes', item.current_notes || 'No locator on file.') +
                detail('Origin', sourceKind(item.source_kind_snapshot)) +
                detail('Assessment', assess) +
                detail('Attachments', attachments) +
                (warnings.length ? detail('Warning', warnings.join(' ')) : '') +
            '</dl></li>';
    }

    function details() {
        const ws = state.ws;
        const summary = ws.snapshot_summary;
        const primary = ws.references.find(item => item.reference_purpose === 'school_curriculum');
        const fields = [
            ['Program', ws.program_code + ' — ' + ws.program_name],
            ['Curriculum / version', ws.curriculum_code + ' — ' + ws.curriculum_name + ' / ' + ws.version_label],
            // One plain line from the review history; the version status chip itself is beside "Change" in the context bar.
            ['Approval', approvalText()]
        ];
        // Reference and revision facts only on the records that have them (a reference, the CHED sample, an older revision),
        // and never as an empty row.
        if (ws.version_role !== 'unclassified') fields.push(['Version role', ROLE_LABEL[ws.version_role] || ui.statusLabel(ws.version_role)]);
        if (ws.version_role === 'reference' && primary && primary.source_kind_snapshot) fields.push(['Reference basis', sourceKind(primary.source_kind_snapshot)]);
        if (ws.baseline_version_id && ws.baseline_version_label) fields.push(['Baseline', ws.baseline_version_label + (ws.baseline_version_role ? ' (' + ui.statusLabel(ws.baseline_version_role) + ')' : '')]);
        if (ws.version_role !== 'unclassified' && summary && summary.placements > 0) fields.push(['Snapshot capture', summary.complete_snapshots + '/' + summary.placements + ' complete' + (summary.last_capture ? '; captured ' + friendlyDate(summary.last_capture) : '')]);
        $('builderDetails').innerHTML = fields.map(([label, value]) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('');
        const groups = sourceGroups(ws.references);
        $('builderReferences').innerHTML = groups.map(sourceRow).join('');
        $('builderReferencesTable').hidden = !ws.references.length;
        $('builderReferencesEmpty').hidden = Boolean(ws.references.length);
        $('builderRefFilter').hidden = !ws.references.length;
        filterReferences();
        const attach = $('builderAttachOpen');
        // Direct approval: attach while the version is editable (Draft or Returned; the server's edit rule). After submission: a hint, no button.
        if (attach) attach.hidden = !ws.editable;
        const locked = $('builderAttachLocked');
        if (locked) locked.hidden = ws.editable || ws.status === 'archived' || !['under_review', 'approved'].includes(ws.review_status);
    }

    // Review history: a timeline, newest first (the server's order). Each chip carries its own text, never colour alone.
    // A details change (name, code, year, description) after the last return also carries "Changed since return" for the re-review.
    const EVENT_CHIP = { submit: ['Submitted for review', 'under_review'], return: ['Returned for changes', 'returned'], approve: ['Approved', 'approved'], comment: ['Details changed', 'draft'] };
    function history() {
        const events = state.review.events || [];
        $('builderHistory').innerHTML = events.map(function (e) {
            const label = ui.statusLabel(e.action);
            const chip = EVENT_CHIP[e.action] || [label.charAt(0).toUpperCase() + label.slice(1), 'draft'];
            const when = parseWhen(e.created_at);
            const role = e.actor_role_label || '';
            const note = String(e.comments || '').trim();
            const noteLabel = e.details_change ? 'Change' : ['return', 'approve'].includes(e.action) ? 'Reason' : 'Comment';
            return '<li class="builder-event">' +
                '<p class="builder-event__head"><span class="csms-chip csms-chip--' + chip[1] + '">' + esc(chip[0]) + '</span>' +
                    (e.changed_since_return ? '<span class="csms-chip csms-chip--returned">Changed since return</span>' : '') +
                    (when ? '<time datetime="' + esc(when.toISOString()) + '">' + esc(friendlyDateTime(e.created_at)) + '</time>' : '<span>' + esc(e.created_at || '') + '</span>') + '</p>' +
                '<p class="builder-event__who"><strong>' + esc(e.actor_name || 'Unknown user') + '</strong>' + (role ? '<span> · ' + esc(role) + '</span>' : '') + '</p>' +
                (note ? '<p class="builder-event__note"><span class="builder-event__label">' + noteLabel + ':</span> ' + esc(note) + '</p>' : '') +
            '</li>';
        }).join('');
        $('builderHistoryTable').hidden = !events.length;
        $('builderHistoryEmpty').hidden = Boolean(events.length);
    }

    // Attached sources: search by code or title and filter by purpose (each row carries data-search and data-purposes,
    // a grouped row matching when any of its purposes does).
    function filterReferences() {
        const query = $('builderRefSearch').value.trim().toLowerCase();
        const purpose = $('builderRefPurpose').value;
        const rows = Array.from($('builderReferences').querySelectorAll('li.builder-source'));
        let shown = 0;
        rows.forEach(function (row) {
            const on = (!query || row.dataset.search.includes(query)) && (!purpose || row.dataset.purposes.split(' ').includes(purpose));
            row.hidden = !on;
            if (on) shown += 1;
        });
        $('builderRefStatus').textContent = query || purpose ? (shown ? shown + ' of ' + rows.length + ' shown' : 'No attached source matches.') : '';
    }
    $('builderRefSearch').addEventListener('input', filterReferences);
    $('builderRefPurpose').addEventListener('change', filterReferences);
    // Show / hide one row's locator, origin, assessments and attachments (a real button: Enter and Space work).
    $('builderReferences').addEventListener('click', function (event) {
        const toggle = event.target.closest('.builder-source__toggle');
        if (!toggle) return;
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open ? 'Hide details' : 'Show details';
        $(toggle.getAttribute('aria-controls')).hidden = !open;
    });

    function render() {
        const ws = state.ws;
        $('builderState').hidden = true;
        $('builderVersion').hidden = false;
        // Title = the version name (one line, full text in the tooltip); Program / Curriculum below it, muted.
        $('builderVersionTitle').textContent = ws.version_label;
        $('builderVersionTitle').title = ws.version_label;
        // Only the program / strand's stored full name (academic_programs.program_name); the code stands in if it is blank.
        // The curriculum is not repeated here: the context bar above already shows it.
        const programName = String(ws.program_name || '').trim() || String(ws.program_code || '');
        $('builderVersionSub').innerHTML = programName ? '<strong>' + esc(programName) + '</strong>' : '';
        // One metadata line: what an older record is (revision or protected reference), then the last edit. The status is not
        // in this card: the shared context bar shows the one derived status beside "Change" (js/csms-context-bar.js); it is
        // told the live values here, so a submit / approve / return on this page updates it without reselecting the version.
        const kind = ws.version_role === 'proposed' ? 'Revision of ' + (ws.baseline_version_label || 'another version')
            : ws.version_role === 'reference' && !ws.record_source ? 'Protected reference' : '';
        $('builderLastEdit').textContent = [kind, lastEdit()].filter(Boolean).join(' · ');
        document.dispatchEvent(new CustomEvent('csms:context-version-status', { detail: { id: String(state.versionId), status: ws.status, review_status: state.review.review_status, version_role: ws.version_role, record_source: ws.record_source || null } }));
        // Access is the shared page chip (shared/ui/access_chip.php), which follows the status reported just above.
        facts(); actions(); links(); plan(); details(); history(); more();
    }

    // ---- Tabs ---------------------------------------------------------------------------------------------------
    const tabs = Array.from(document.querySelectorAll('.builder-tabs [role="tab"]'));
    function selectTab(name, focus) {
        state.tab = name;
        tabs.forEach(function (tab) {
            const on = tab.dataset.tab === name;
            tab.setAttribute('aria-selected', String(on));
            tab.tabIndex = on ? 0 : -1;
            $('panel' + tab.dataset.tab.charAt(0).toUpperCase() + tab.dataset.tab.slice(1)).hidden = !on;
            if (on && focus) tab.focus();
        });
    }
    tabs.forEach(function (tab, index) {
        tab.addEventListener('click', () => selectTab(tab.dataset.tab, false));
        tab.addEventListener('keydown', function (event) {
            const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
            if (move) { event.preventDefault(); selectTab(tabs[(index + move + tabs.length) % tabs.length].dataset.tab, true); }
            else if (event.key === 'Home') { event.preventDefault(); selectTab(tabs[0].dataset.tab, true); }
            else if (event.key === 'End') { event.preventDefault(); selectTab(tabs[tabs.length - 1].dataset.tab, true); }
        });
    });

    // ---- Dialogs ------------------------------------------------------------------------------------------------
    const dialogs = {};
    ['Review', 'Attach', 'Conflict', 'Add', 'Edit', 'Remove', 'Curriculum', 'Version', 'Details'].forEach(function (name) {
        const element = $('builder' + name + 'Modal');
        if (element) dialogs[name.toLowerCase()] = ui.createModal(element);
    });

    async function reload() { await loadVersion(state.versionId); }

    // Review: Submit for review (optional comment), Approve or Return for changes (reason required; also checked by the server).
    const REVIEW_TEXT = {
        submit: { title: 'Submit for review', label: 'Comment (optional)', button: 'Submit for review' },
        approve: { title: 'Approve', label: 'Reason (required)', button: 'Approve' },
        return: { title: 'Return for changes', label: 'Reason (required)', button: 'Return for changes' }
    };
    let reviewKind = '';
    function openReview(kind) {
        reviewKind = kind;
        const form = $('builderReviewForm');
        form.reset(); ui.clearFormError(form);
        const text = REVIEW_TEXT[kind];
        $('builderReviewTitle').textContent = text.title;
        $('builderReviewContext').textContent = state.ws.curriculum_code + ' / ' + state.ws.version_label;
        $('builderReviewLabel').textContent = text.label;
        form.elements.reason.required = kind !== 'submit';
        $('builderReviewSubmit').textContent = text.button;
        dialogs.review.open();
    }
    $('builderReviewForm').addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget;
        const text = form.elements.reason.value.trim();
        if (reviewKind !== 'submit' && !text) { ui.showFormError(form, 'Enter the reason for this decision.'); return; }
        const data = new FormData();
        data.set('curriculum_version_id', state.versionId);
        if (reviewKind === 'submit') { data.set('action', 'submit'); data.set('comment', text); }
        else { data.set('action', 'decide'); data.set('decision', reviewKind); data.set('reason', text); }
        ui.setFormSubmitting(form, true, 'Saving…');
        try {
            const result = await ui.postForm(api.review, data);
            dialogs.review.close();
            ui.showToast(result.message || 'Saved.', 'success');
            await reload();
        } catch (error) { ui.showFormError(form, error.message || 'Unable to save.'); }
        finally { ui.setFormSubmitting(form, false); }
    });

    // Attach a supporting document (optional; not needed to submit or approve). Sources are grouped by kind (curriculum documents first); a source already attached for the
    // chosen purpose is disabled; each purpose has a help line; a regulation or policy is locked to its own purpose.
    let attachSources = [];
    function paintAttach() {
        const form = $('builderAttachForm');
        const select = form.elements.compliance_reference_id;
        const chosen = select.value;
        const groups = sourceLabels.attachGroups(attachSources, state.ws.references, form.elements.reference_purpose.value);
        const total = groups.reduce((count, group) => count + group.options.length, 0);
        select.innerHTML = total ? '<option value="">Select a source</option>' + groups.filter(group => group.options.length).map(group =>
            '<optgroup label="' + esc(group.label) + '">' + group.options.map(option => '<option value="' + esc(option.id) + '" data-kind="' + esc(option.kind) + '"' +
                (option.disabled ? ' disabled' : option.id === chosen ? ' selected' : '') + '>' + esc(option.text) + '</option>').join('') + '</optgroup>').join('')
            : '<option value="">No available source records</option>';
        $('builderAttachEmpty').hidden = groups.find(group => group.key === 'curriculum').options.length > 0;
    }
    function syncAttachPurpose(fromSource) {
        const form = $('builderAttachForm');
        const purpose = form.elements.reference_purpose;
        const option = form.elements.compliance_reference_id.selectedOptions[0];
        const locked = option && option.dataset.kind ? sourceLabels.KIND_PURPOSE[option.dataset.kind] : undefined;
        if (fromSource && locked && purpose.value !== locked) { purpose.value = locked; paintAttach(); }
        purpose.querySelector('option[value="school_curriculum"]').disabled = Boolean(locked);
        $('builderAttachPurposeLock').textContent = locked ? sourceLabels.LOCKED_NOTE : '';
        $('builderAttachPurposeLock').hidden = !locked;
        $('builderAttachPurposeHelp').textContent = (sourceLabels.PURPOSES.find(item => item.value === purpose.value) || {}).help || '';
    }
    async function openAttach() {
        if (!dialogs.attach) return;
        const form = $('builderAttachForm');
        form.reset(); ui.clearFormError(form);
        form.elements.curriculum_version_id.value = state.versionId;
        attachSources = [];
        form.elements.compliance_reference_id.innerHTML = '<option value="">Loading source records...</option>';
        $('builderAttachEmpty').hidden = true;
        syncAttachPurpose(false);
        dialogs.attach.open();
        try {
            // Every source (regulations included), page by page; inactive ones are left out by sources.attachGroups().
            for (let page = 1, pages = 1; page <= pages && page <= 20; page += 1) {
                const result = await ui.fetchJson(api.compliance, { action: 'reference_list', page: page, per_page: 50, search: '' });
                attachSources = attachSources.concat(result.references || []);
                pages = (result.pagination && result.pagination.total_pages) || 1;
            }
            paintAttach();
            syncAttachPurpose(false);
        } catch (error) { form.elements.compliance_reference_id.innerHTML = '<option value="">Source records unavailable</option>'; }
    }
    $('builderAttachForm')?.elements.compliance_reference_id.addEventListener('change', () => syncAttachPurpose(true));
    $('builderAttachForm')?.elements.reference_purpose.addEventListener('change', function () { paintAttach(); syncAttachPurpose(false); });
    $('builderAttachForm')?.addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const data = new FormData(form); data.set('action', 'attach');
        ui.setFormSubmitting(form, true, 'Attaching…');
        try {
            const result = await ui.postForm(api.references, data);
            dialogs.attach.close();
            ui.showToast(result.message, 'success');
            await reload();
        } catch (error) { ui.showFormError(form, error.message || 'The document could not be attached.'); }
        finally { ui.setFormSubmitting(form, false); }
    });

    // ---- Plan editing -------------------------------------------------------------------------------------------
    // The server decides every edit. A refusal is shown as it was sent; the plan is then refreshed from the server.
    function isShs() { return /senior|shs|strand/i.test(String(state.ws.program_type || '')); }
    function termChoices() {
        const stored = key => state.placements.map(row => key === 'year_level' ? view.yearLabel(row.year_level) : row[key]).filter(Boolean);
        return {
            years: [...new Set([...(isShs() ? ['Grade 11', 'Grade 12'] : ['1st Year', '2nd Year', '3rd Year', '4th Year']), ...stored('year_level')])],
            semesters: [...new Set(['1st Semester', '2nd Semester', ...stored('semester')])]
        };
    }
    function placementById(id) { return state.placements.find(row => String(row.id) === String(id)); }
    async function refreshPlan(focusSelector) {
        await loadVersion(state.versionId, true);
        const target = (focusSelector && document.querySelector(focusSelector)) || (!$('builderAddOpen').hidden && $('builderAddOpen')) || $('tabPlan');
        target.focus();
    }

    // The picker lists only the subjects assigned to this version's program (the server decides; it also refuses any other subject).
    // Subjects already in this version are listed but disabled, with where they are. Each search is fresh, so a subject assigned in
    // Academic Strand/Course Assignment (opened in another tab) is listed on the next search without reloading the Builder.
    const termShort = (year, semester) => {
        const y = String(year || ''), s = String(semester || ''), yn = y.match(/\d+/), sn = s.match(/\d+/);
        return ((yn ? (/grade/i.test(y) ? 'G' : 'Y') + yn[0] : y) + ' ' + (/summer/i.test(s) ? 'Summer' : sn ? 'S' + sn[0] : s)).trim();
    };
    const unitsText = units => units === null || units === undefined || units === '' ? '' : Number(units) + (Number(units) === 1 ? ' unit' : ' units');
    function showNotListed(show) {
        const note = $('builderAddNotListed');
        if (!note) return;
        note.hidden = !(show && can.assignSubjects);
        if (note.hidden) return;
        const code = String(state.ws.program_code || 'this program');
        note.innerHTML = 'Not listed? <a href="program_centric_assignment.php?program=' + encodeURIComponent(state.ws.academic_program_id) + '" target="_blank" rel="noopener">Assign it to ' + esc(code) + ' first.</a>';
    }
    // "Add subjects": the program's assigned subjects (active, BCP; the server's list), several at once into one term. By default
    // only subjects not yet in this version are listed; a toggle shows the others, disabled, with where they are. Checked rows are
    // kept across searches; each has its own Required / Optional (default Required). The server saves all or none (map_subjects).
    // Space toggles a row (native checkbox); Enter submits.
    const picked = new Map();   // subject id => {subject, required}
    let addSearchTimer = 0, addSearchSeq = 0;
    const isPlaced = subject => Boolean(subject.placed_year_level || subject.placed_semester);
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    function termLoad() {
        const year = $('builderAddYear').value, semester = $('builderAddSemester').value, line = $('builderAddLoad');
        line.hidden = !(year && semester);
        if (line.hidden) return;
        const rows = state.placements.filter(row => view.yearLabel(row.year_level) === year && row.semester === semester);
        const units = rows.reduce((sum, row) => sum + (Number(row.units) || 0), 0);
        const adding = [...picked.values()].reduce((sum, p) => sum + (Number(p.subject.units) || 0), 0);
        line.textContent = termShort(year, semester) + ' now: ' + plural(rows.length, 'subject', 'subjects') + ' · ' + ui.formatUnits(units) + ' units'
            + (picked.size ? ' → ' + ui.formatUnits(units + adding) + ' units after adding' : '');
    }
    function addTotals() {
        const n = picked.size, units = [...picked.values()].reduce((sum, p) => sum + (Number(p.subject.units) || 0), 0);
        $('builderAddTotal').textContent = 'Selected: ' + plural(n, 'subject', 'subjects') + ' · ' + ui.formatUnits(units) + ' units';
        const submit = $('builderAddSubmit');
        submit.disabled = !n;
        submit.textContent = 'Add ' + plural(n, 'subject', 'subjects');
        const boxes = [...$('builderAddList').querySelectorAll('input[type=checkbox]:not(:disabled)')], on = boxes.filter(b => b.checked).length, all = $('builderAddAll');
        all.disabled = !boxes.length;
        all.checked = boxes.length > 0 && on === boxes.length;
        all.indeterminate = on > 0 && on < boxes.length;
        termLoad();
    }
    function addRow(subject) {
        const placed = isPlaced(subject), choice = picked.get(String(subject.id)), id = 'builderAddPick' + Number(subject.id);
        const required = !choice || choice.required;
        return '<div class="builder-add-row' + (placed ? ' is-placed' : '') + (choice ? ' is-checked' : '') + '" data-subject="' + Number(subject.id) + '">'
            + '<input type="checkbox" id="' + id + '" value="' + Number(subject.id) + '"' + (placed ? ' disabled' : '') + (choice ? ' checked' : '') + '/>'
            + '<label for="' + id + '"><strong class="builder-add-row__code">' + esc(subject.subject_code) + '</strong><span class="builder-add-row__title">' + esc(subject.subject_title) + '</span>'
            + (placed ? '<span class="builder-add-row__placed">Already in ' + esc(termShort(subject.placed_year_level, subject.placed_semester)) + '</span>' : '') + '</label>'
            + (placed ? '' : '<div class="csms-segmented builder-add-type" role="group" aria-label="Placement for ' + esc(subject.subject_code) + '"' + (choice ? '' : ' hidden') + '>'
                + '<button type="button" data-add-type="1" aria-pressed="' + required + '">Required</button><button type="button" data-add-type="0" aria-pressed="' + !required + '">Optional</button></div>')
            + '<span class="builder-add-row__units">' + esc(unitsText(subject.units)) + '</span></div>';
    }
    function renderAddList() {
        const options = state.addOptions || [], query = $('builderAddSearch').value.trim(), showPlaced = $('builderAddShowPlaced').checked;
        const placedCount = options.filter(isPlaced).length, shown = options.filter(s => showPlaced || !isPlaced(s));
        $('builderAddShowPlacedText').textContent = 'Show subjects already in this version (' + placedCount + ')';
        $('builderAddShowPlacedField').hidden = !placedCount;
        const code = esc(String(state.ws.program_code || 'this program'));
        const empty = query ? 'No assigned subject matches.' : options.length ? 'All subjects assigned to ' + code + ' are already in this version.' : 'No subject is assigned to ' + code + ' yet.';
        $('builderAddList').innerHTML = shown.map(addRow).join('') || '<div class="csms-empty">' + empty + '</div>';
        $('builderAddHint').textContent = options.length >= 100 ? 'The first 100 subjects are listed; search to narrow.' : '';
        showNotListed(true);
        addTotals();
    }
    async function loadAddOptions() {
        const seq = ++addSearchSeq, query = $('builderAddSearch').value.trim();
        $('builderAddHint').textContent = 'Loading…';
        try {
            const subjects = (await ui.fetchJson(api.assignments, { action: 'placement_subject_options', curriculum_version_id: state.ws.id, academic_program_id: state.ws.academic_program_id, curriculum_id: state.ws.curriculum_id, page: 1, per_page: 100, search: query, status: '' })).subjects || [];
            if (seq !== addSearchSeq) return;
            state.addOptions = subjects;
            renderAddList();
        } catch (error) { if (seq === addSearchSeq) $('builderAddHint').textContent = error.message || 'Subjects could not be loaded.'; }
    }
    function setPicked(box, on) {
        const subject = (state.addOptions || []).find(s => String(s.id) === box.value), row = box.closest('.builder-add-row');
        box.checked = on;
        if (on && subject) { if (!picked.has(box.value)) picked.set(box.value, { subject, required: true }); } else picked.delete(box.value);
        row.classList.toggle('is-checked', on);
        const type = row.querySelector('.builder-add-type');
        if (type) {
            type.hidden = !on;
            const required = !picked.get(box.value) || picked.get(box.value).required;
            type.querySelectorAll('[data-add-type]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.addType === '1') === required)));
        }
    }
    function fillSelect(select, values, label, chosen) {
        select.innerHTML = '<option value="">' + esc(label) + '</option>' + values.map(value => '<option value="' + esc(value) + '"' + (value === chosen ? ' selected' : '') + '>' + esc(value) + '</option>').join('');
    }
    function openAdd(year, semester) {
        const form = $('builderAddForm');
        form.reset(); ui.clearFormError(form);
        picked.clear(); state.addOptions = []; showNotListed(false);
        $('builderAddList').innerHTML = '';
        form.elements.curriculum_version_id.value = state.ws.id;
        form.elements.academic_program_id.value = state.ws.academic_program_id;
        form.elements.curriculum_id.value = state.ws.curriculum_id;
        const choices = termChoices();
        fillSelect($('builderAddYear'), choices.years, 'Select year / grade level', year);
        fillSelect($('builderAddSemester'), choices.semesters, 'Select semester', semester);
        $('builderAddContext').textContent = state.ws.curriculum_code + ' / ' + state.ws.version_label;
        addTotals();
        dialogs.add.open();
        loadAddOptions();
        (year && semester ? $('builderAddSearch') : $('builderAddYear')).focus();
    }
    $('builderAddOpen').addEventListener('click', () => openAdd('', ''));
    $('builderAddSearch')?.addEventListener('input', () => { clearTimeout(addSearchTimer); addSearchTimer = setTimeout(loadAddOptions, 250); });
    $('builderAddShowPlaced')?.addEventListener('change', renderAddList);
    ['builderAddYear', 'builderAddSemester'].forEach(id => $(id)?.addEventListener('change', termLoad));
    $('builderAddAll')?.addEventListener('change', event => {
        $('builderAddList').querySelectorAll('input[type=checkbox]:not(:disabled)').forEach(box => setPicked(box, event.target.checked));
        addTotals();
    });
    $('builderAddList')?.addEventListener('change', event => {
        const box = event.target.closest('input[type=checkbox]');
        if (!box) return;
        setPicked(box, box.checked);
        addTotals();
    });
    $('builderAddList')?.addEventListener('click', event => {
        const button = event.target.closest('[data-add-type]');
        if (!button) return;
        const box = button.closest('.builder-add-row').querySelector('input[type=checkbox]'), choice = picked.get(box.value);
        if (!choice) return;
        choice.required = button.dataset.addType === '1';
        setPicked(box, true);
    });
    // Enter submits from anywhere in the form (a checkbox would not submit on its own); buttons keep their own Enter.
    $('builderAddForm')?.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.target.closest('button')) return;
        event.preventDefault();
        if (event.target.id === 'builderAddSearch') { clearTimeout(addSearchTimer); if (!picked.size) { loadAddOptions(); return; } }
        event.currentTarget.requestSubmit();
    });
    $('builderAddForm')?.addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget;
        ui.clearFormError(form);
        if (!picked.size) { ui.showFormError(form, 'Check at least one subject.'); return; }
        if (!form.reportValidity()) return;
        const data = new FormData(form);
        data.set('action', 'map_subjects');
        data.set('subjects', JSON.stringify([...picked.entries()].map(([id, p]) => ({ subject_id: Number(id), is_required: p.required ? 1 : 0 }))));
        const firstId = picked.keys().next().value;
        ui.setFormSubmitting(form, true, 'Adding…');
        try {
            const result = await ui.postForm(api.assignments, data);
            dialogs.add.close();
            ui.showToast(result.message || 'Subjects added.', 'success');
            await loadVersion(state.versionId, true);
            const added = state.placements.find(row => String(row.subject_id) === String(firstId));
            (added && document.querySelector('[data-edit="' + Number(added.id) + '"]') || $('builderAddOpen')).focus();
        } catch (error) { ui.showFormError(form, error.message || 'The subjects could not be added.'); }
        finally { ui.setFormSubmitting(form, false); addTotals(); }
    });

    // Edit placement: Type (Required / Optional), Year and Semester in one dialog. The server (update_mapping) decides:
    // editable version, permission, sequence rules, audit. A refusal is shown in the dialog; sequence conflicts open the conflict dialog.
    let editId = 0;
    function openEdit(id) {
        const row = placementById(id);
        if (!row || !dialogs.edit) return;
        editId = Number(id);
        const form = $('builderEditForm');
        form.reset(); ui.clearFormError(form);
        const choices = termChoices(), year = view.yearLabel(row.year_level);
        fillSelect($('builderEditYear'), choices.years, 'Select year / grade level', year);
        fillSelect($('builderEditSemester'), choices.semesters, 'Select semester', row.semester);
        form.elements.is_required.value = Number(row.is_required) === 1 ? '1' : '0';
        $('builderEditContext').textContent = row.subject_code + ' \u2014 ' + row.subject_title + ' (' + state.ws.curriculum_code + ' / ' + state.ws.version_label + ')';
        dialogs.edit.open();
        $('builderEditType').focus();
    }
    $('builderEditForm')?.addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget, row = placementById(editId);
        if (!row) return;
        if (!form.reportValidity()) return;
        const data = new FormData();
        data.set('action', 'update_mapping');
        data.set('id', editId);
        data.set('year_level', form.elements.year_level.value);
        data.set('semester', form.elements.semester.value);
        data.set('is_required', form.elements.is_required.value);
        const focus = '[data-edit="' + editId + '"]';
        ui.setFormSubmitting(form, true, 'Saving\u2026');
        try {
            const result = await ui.postForm(api.assignments, data);
            dialogs.edit.close();
            ui.showToast(result.message || 'Placement updated.', 'success');
            await refreshPlan(focus);
        } catch (error) {
            const conflicts = error.payload && error.payload.validation && error.payload.validation.conflicts;
            if (conflicts && conflicts.length) {
                dialogs.edit.close();
                showConflicts(conflicts.map(item => ({ kind: 'sequence', item: item })), row.subject_id, row.subject_code + ' was not changed to ' + form.elements.year_level.value + ' / ' + form.elements.semester.value);
            } else {
                ui.showFormError(form, error.message || 'The placement could not be updated.');
            }
        } finally { ui.setFormSubmitting(form, false); }
    });

    // Remove.
    let removeId = 0;
    function openRemove(id) {
        const row = placementById(id);
        if (!row) return;
        removeId = Number(id);
        const form = $('builderRemoveForm');
        ui.clearFormError(form);
        $('builderRemoveContext').textContent = state.ws.curriculum_code + ' / ' + state.ws.version_label;
        $('builderRemoveText').innerHTML = 'Remove <strong>' + esc(row.subject_code) + ' — ' + esc(row.subject_title) + '</strong> from ' + esc(placementText(row.year_level, row.semester)) + '?';
        dialogs.remove.open();
    }
    $('builderRemoveForm')?.addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData();
        data.set('action', 'remove');
        data.set('id', removeId);
        ui.setFormSubmitting(form, true, 'Removing…');
        try {
            const result = await ui.postForm(api.assignments, data);
            dialogs.remove.close();
            ui.showToast(result.message || 'Subject removed.', 'success');
            await refreshPlan('');
        } catch (error) { ui.showFormError(form, error.message || 'The subject could not be removed.'); }
        finally { ui.setFormSubmitting(form, false); }
    });

    // ---- Versions drawer, new curricula and versions, and their details (slice 4) ---------------------------------
    // Every refusal is the server's. A new curriculum and a details change refresh the context in place; the page reloads after a
    // new version so the selector shows it.
    const FLASH = 'csms.builder.flash';
    function flash(message) { try { sessionStorage.setItem(FLASH, message || ''); } catch (error) { /* storage may be disabled */ } }
    try { const pending = sessionStorage.getItem(FLASH); if (pending) { sessionStorage.removeItem(FLASH); setTimeout(() => ui.showToast(pending, 'success'), 600); } } catch (error) { /* ignore */ }
    const programId = () => $('programId').value || (state.ws && state.ws.academic_program_id) || '';
    const go = (program, curriculum, version) => { window.location.search = new URLSearchParams(Object.assign({ program_id: program, curriculum_id: curriculum }, version ? { version_id: version } : {})).toString(); };
    // ---- More menu (version header): edit version details, edit curriculum details, compare, graduate outcomes (Subject Mapping) ----
    // Items appear only when the role and the version state allow them; the server still decides every action.
    const moreMenu = $('builderMoreMenu');
    function moreItems() {
        const ws = state.ws, items = [];
        // Details: shown to every role that may update curricula; disabled, with the server's reason as the tooltip, when a rule blocks it.
        const details = (state.summary && state.summary.details) || {};
        if (can.editPlan) {
            // One item for both: disabled only when every field is locked (the reasons as its tooltip).
            items.push({ label: 'Edit details', blocked: details.curriculum_blocker && details.version_blocker ? detailsBlocked() : '', run: openDetailsForm });
        }
        if (can.history) items.push({ label: 'Compare versions', href: 'curriculum_history_view.php?' + new URLSearchParams({ curriculum_id: ws.curriculum_id, version_b_id: ws.id }).toString() });
        items.push({ label: 'Graduate outcomes', href: 'subject_mapping.php?' + new URLSearchParams({ program_id: ws.academic_program_id || '', curriculum_id: ws.curriculum_id, version_id: ws.id, tab: 'outcomes' }).toString() });
        return items;
    }
    let moreCurrent = [];
    function more() {
        moreCurrent = moreItems();
        $('builderMore').hidden = !moreCurrent.length;
        closeMore(false);
        moreMenu.innerHTML = moreCurrent.map((item, index) => item.href
            ? '<a role="menuitem" tabindex="-1" href="' + esc(item.href) + '">' + esc(item.label) + '</a>'
            : '<button type="button" role="menuitem" tabindex="-1" data-more="' + index + '"' + (item.blocked ? ' aria-disabled="true" title="' + esc(item.blocked) + '"' : '') + '>' + esc(item.label) + '</button>').join('');
    }
    function closeMore(refocus) {
        if (moreMenu.hidden) return;
        moreMenu.hidden = true;
        $('builderMoreBtn').setAttribute('aria-expanded', 'false');
        if (refocus) $('builderMoreBtn').focus();
    }
    function openMore() {
        moreMenu.hidden = false;
        $('builderMoreBtn').setAttribute('aria-expanded', 'true');
        moreMenu.querySelector('[role="menuitem"]').focus();
    }
    $('builderMoreBtn').addEventListener('click', () => moreMenu.hidden ? openMore() : closeMore(true));
    $('builderMoreBtn').addEventListener('keydown', function (event) { if (event.key === 'ArrowDown') { event.preventDefault(); if (moreMenu.hidden) openMore(); } });
    moreMenu.addEventListener('click', function (event) {
        const item = event.target.closest('[data-more]');
        if (!item || item.getAttribute('aria-disabled') === 'true') return;
        closeMore(false);
        moreCurrent[Number(item.dataset.more)].run();
    });
    moreMenu.addEventListener('keydown', function (event) {
        const items = Array.from(moreMenu.querySelectorAll('[role="menuitem"]'));
        const at = items.indexOf(document.activeElement);
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (step) { event.preventDefault(); items[(at + step + items.length) % items.length].focus(); }
        else if (event.key === 'Home') { event.preventDefault(); items[0].focus(); }
        else if (event.key === 'End') { event.preventDefault(); items[items.length - 1].focus(); }
        else if (event.key === 'Escape') { event.preventDefault(); closeMore(true); }
        else if (event.key === 'Tab') closeMore(false);
    });
    document.addEventListener('click', event => { if (!moreMenu.hidden && !event.target.closest('#builderMore')) closeMore(false); });

    // After a details change: the context bar, the pickers, the saved context (other pages) and the workspace show the new names,
    // without a reload. The records come from the server.
    async function refreshContext(versionId) {
        const [curriculum, version] = await Promise.all([
            ui.fetchJson(api.curricula, { action: 'get', id: $('curriculumId').value }).then(data => data.curriculum),
            ui.fetchJson(api.versions, { action: 'get', id: versionId }).then(data => data.version)
        ]);
        const program = state.program && String(state.program.id) === String(curriculum.academic_program_id) ? state.program
            : { id: curriculum.academic_program_id, program_code: curriculum.program_code, program_name: curriculum.program_name, program_type: curriculum.program_type };
        cascade.setContext([program, curriculum, version]);
        await loadVersion(Number(versionId), true);
    }

    // New version (in the open curriculum).
    function openVersionForm() {
        if (!dialogs.version) return;
        const form = $('builderVersionForm');
        form.reset(); ui.clearFormError(form);
        form.elements.curriculum_id.value = $('curriculumId').value;
        $('builderVersionFormContext').textContent = $('curriculumSearch').value || (state.ws ? state.ws.curriculum_code : '');
        dialogs.version.open();
    }
    $('builderVersionForm')?.addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.elements.version_label.value.trim()) { ui.showFormError(form, 'Enter a version name.'); return; }
        const data = new FormData(form);
        data.set('action', 'create');
        ui.setFormSubmitting(form, true, 'Saving…');
        try {
            const result = await ui.postForm(api.versions, data);
            flash(result.message);
            go(programId(), form.elements.curriculum_id.value, result.version.id);
        } catch (error) { ui.showFormError(form, error.message || 'The version could not be saved.'); ui.setFormSubmitting(form, false); }
    });

    // Edit details: the curriculum's code and name and this version's name, effective year and description, in one form and one
    // save (version_actions.php update_details). Each part follows its own lock rule; a locked part is disabled with the server's
    // reason under it and is not sent. Program and Copy subjects from are New curriculum only.
    let detailsRecord = null, detailsTicket = 0;
    const CURRICULUM_FIELDS = ['curriculum_code', 'curriculum_name'], VERSION_FIELDS = ['version_label', 'effective_academic_year', 'description'];
    function detailsBlocked() {
        const details = (state.summary && state.summary.details) || {};
        if (!details.curriculum_blocker || !details.version_blocker) return '';
        return details.curriculum_blocker === details.version_blocker ? details.version_blocker : details.version_blocker + ' ' + details.curriculum_blocker;
    }
    async function openDetailsForm() {
        if (!dialogs.details) return;
        const ticket = ++detailsTicket;
        const form = $('builderDetailsForm');
        form.reset(); ui.clearFormError(form);
        detailsRecord = null;
        $('builderDetailsContext').textContent = state.ws ? [state.ws.program_code, state.ws.program_name].filter(Boolean).join(' · ') : '';
        ['Curriculum', 'Version'].forEach(part => { $('builderDetails' + part + 'Lock').hidden = true; });
        dialogs.details.open();
        ui.setFormSubmitting(form, true, 'Loading…');
        try {
            const record = (await ui.fetchJson(api.versions, { action: 'details', curriculum_version_id: state.ws.id })).details;
            if (ticket !== detailsTicket) return;
            detailsRecord = record;
            $('builderDetailsContext').textContent = record.program || $('builderDetailsContext').textContent;
            const fill = (part, fields, source) => {
                fields.forEach(name => { form.elements[name].value = source[name] || ''; form.elements[name].disabled = Boolean(source.blocker); });
                const lock = $('builderDetails' + part + 'Lock');
                lock.hidden = !source.blocker; lock.textContent = source.blocker || '';
            };
            fill('Curriculum', CURRICULUM_FIELDS, record.curriculum);
            fill('Version', VERSION_FIELDS, record.version);
            ui.setFormSubmitting(form, false);
            [...form.elements].find(el => el.name && !el.disabled && /^(INPUT|TEXTAREA)$/.test(el.tagName))?.focus();
        } catch (error) { if (ticket === detailsTicket) { ui.setFormSubmitting(form, false); ui.showFormError(form, error.message || 'Could not load the details.'); } }
    }
    $('builderDetailsForm')?.addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!detailsRecord) { ui.showFormError(form, 'The details are still loading.'); return; }
        if (!form.reportValidity()) return;
        const data = new FormData();
        data.set('action', 'update_details');
        data.set('curriculum_version_id', String(detailsRecord.version.id));
        if (!detailsRecord.curriculum.blocker) { CURRICULUM_FIELDS.forEach(name => data.set(name, form.elements[name].value)); data.set('curriculum_edit_token', detailsRecord.curriculum.edit_token); }
        if (!detailsRecord.version.blocker) { VERSION_FIELDS.forEach(name => data.set(name, form.elements[name].value)); data.set('version_edit_token', detailsRecord.version.edit_token); }
        ui.setFormSubmitting(form, true, 'Saving…');
        try {
            const result = await ui.postForm(api.versions, data);
            ui.setFormSubmitting(form, false);
            dialogs.details.close();
            ui.showToast(result.message, 'success');
            await refreshContext(detailsRecord.version.id);
        } catch (error) { ui.showFormError(form, error.message || 'The details could not be saved.'); ui.setFormSubmitting(form, false); }
    });

    // New curriculum (needs a program), with its first Draft version and, optionally, subjects copied from another version.
    let curriculumPrograms = [];
    let suggested = { code: '', name: '' };
    let curriculumTicket = 0;   // a form opened again, or another program, drops older answers

    async function allPages(endpoint, params, key) {
        const records = [];
        for (let page = 1; ; page += 1) {
            const data = await ui.fetchJson(endpoint, Object.assign({ action: 'list', page: page, per_page: 50, search: '' }, params));
            records.push(...data[key]);
            if (page >= Number(data.pagination.total_pages)) return records;
        }
    }

    async function openCurriculumForm() {
        if (!dialogs.curriculum) return;
        const ticket = ++curriculumTicket;
        suggested = { code: '', name: '' };
        const form = $('builderCurriculumForm');
        form.reset(); ui.clearFormError(form);
        $('builderCopyFrom').innerHTML = '<option value="">Start with no subjects</option>';
        dialogs.curriculum.open();
        try {
            $('builderCurriculumContext').textContent = 'Added under the program you choose.';
            const select = form.elements.academic_program_id;
            const current = state.program;
            select.innerHTML = '<option value="">Loading programs…</option>';
            const programs = await allPages(api.programs, { status: 'active' }, 'programs');
            if (ticket !== curriculumTicket) return;
            // The current program is always offered, also when it is inactive.
            curriculumPrograms = current && !programs.some(p => String(p.id) === String(current.id)) ? [current].concat(programs) : programs;
            select.innerHTML = '<option value="">Select program or strand</option>' + curriculumPrograms.map(p => '<option value="' + Number(p.id) + '"' + (current && String(p.id) === String(current.id) ? ' selected' : '') + '>' + esc(p.program_code + ' — ' + p.program_name) + '</option>').join('');
            await Promise.all([suggestCurriculum(), loadCopySources()]);
        } catch (error) { if (ticket === curriculumTicket) ui.showFormError(form, error.message || 'Could not load the form.'); }
    }

    // BCP's naming rule, "program code + start year": <PROGRAM>-<YYYY> and <PROGRAM> <YYYY>. YYYY is the year after the latest year in the
    // program's curriculum codes or names, or the current year when none has one. Only a suggestion: what the user typed is kept.
    async function suggestCurriculum() {
        const form = $('builderCurriculumForm');
        const id = form.elements.academic_program_id.value;
        const program = curriculumPrograms.find(p => String(p.id) === id);
        if (!program) return;
        const ticket = curriculumTicket;
        const curricula = await allPages(api.curricula, { status: '', academic_program_id: id }, 'curricula').catch(() => null);
        if (!curricula || ticket !== curriculumTicket || form.elements.academic_program_id.value !== id) return;
        const years = curricula.flatMap(c => (String(c.curriculum_code || '') + ' ' + String(c.curriculum_name || '')).match(/\b(?:19|20)\d{2}\b/g) || []).map(Number);
        const year = years.length ? Math.max.apply(null, years) + 1 : new Date().getFullYear();
        const code = String(program.program_code || '').trim();
        const next = { code: code + '-' + year, name: code + ' ' + year };
        const fill = (field, before, value) => { if (!field.value.trim() || field.value === before) field.value = value; };
        fill(form.elements.curriculum_code, suggested.code, next.code);
        fill(form.elements.curriculum_name, suggested.name, next.name);
        suggested = next;
    }
    // "Copy subjects from": BCP versions of the chosen program this user may read (never the CHED sample or a reference).
    const reviewWord = { not_started: 'Draft', draft: 'Draft', under_review: 'In review', approved: 'Approved', returned: 'Returned' };
    async function loadCopySources() {
        const form = $('builderCurriculumForm'), select = $('builderCopyFrom'), id = form.elements.academic_program_id.value, ticket = curriculumTicket;
        select.innerHTML = '<option value="">Start with no subjects</option>';
        if (!id) return;
        const data = await ui.fetchJson(api.curricula, { action: 'copy_sources', academic_program_id: id }).catch(() => null);
        if (!data || ticket !== curriculumTicket || form.elements.academic_program_id.value !== id) return;
        select.innerHTML += (data.versions || []).map(v => '<option value="' + Number(v.id) + '">' + esc(v.curriculum_code + ' / ' + v.version_label + ' · ' + (v.status === 'archived' ? 'Archived' : reviewWord[v.review_status] || v.review_status) + ' · ' + v.placements + (v.placements === 1 ? ' subject' : ' subjects')) + '</option>').join('');
    }
    $('builderCurriculumForm')?.elements.academic_program_id.addEventListener('change', () => { suggestCurriculum(); loadCopySources(); });

    $('builderCurriculumForm')?.addEventListener('submit', async function (event) {
        event.preventDefault();
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const data = new FormData(form);
        if (!form.elements.first_version_label.value.trim()) { ui.showFormError(form, 'Enter a version name.'); return; }
        data.set('action', 'create');
        ui.setFormSubmitting(form, true, 'Saving…');
        let record, created = '';
        try {
            const result = await ui.postForm(api.curricula, data);
            record = result.curriculum; created = result.message;
        } catch (error) {
            ui.showFormError(form, error.message || 'The curriculum could not be saved.');
            ui.setFormSubmitting(form, false);
            return;
        }
        // Created with its first Draft version (one request, one transaction): switch the context to it, without a reload.
        ui.setFormSubmitting(form, false);
        dialogs.curriculum.close();
        ui.showToast(record.copied ? created : 'Curriculum and version created.', record.copied && record.copied.skipped.length ? 'warning' : 'success');
        const program = curriculumPrograms.find(p => String(p.id) === String(record.academic_program_id)) || { id: record.academic_program_id, program_code: record.program_code, program_name: record.program_name, program_type: record.program_type };
        cascade.setContext([program, record, record.first_version]);
        selectTab('plan', false);
        root.querySelector('.csms-ctx-change')?.focus();   // the opener was redrawn with the new context
        await loadVersion(Number(record.first_version.id));
    });

    $('builderPlan').addEventListener('click', function (event) {
        const conflict = event.target.closest('[data-conflict]');
        if (conflict) { openConflict(conflict.dataset.conflict); return; }
        const add = event.target.closest('[data-add-year]');
        if (add) { openAdd(add.dataset.addYear, add.dataset.addSemester); return; }
        const editButton = event.target.closest('[data-edit]');
        if (editButton) { openEdit(editButton.dataset.edit); return; }
        const remove = event.target.closest('[data-remove]');
        if (remove) openRemove(remove.dataset.remove);
    });

    // Header buttons: Submit for review, Approve, Return for changes.
    $('builderActions').addEventListener('click', function (event) {
        const target = event.target.closest('[data-builder-action]');
        if (target) openReview(target.dataset.builderAction);
    });
    $('builderAttachOpen')?.addEventListener('click', openAttach);
}());
