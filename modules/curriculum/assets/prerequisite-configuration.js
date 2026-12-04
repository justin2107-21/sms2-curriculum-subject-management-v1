(function () {
    'use strict';
    const ui = window.CurriculumUI, $ = id => document.getElementById(id), esc = ui.escapeHtml;
    const root = $('prerequisiteWorkspace'), api = root.dataset.requirementApi, permitted = root.dataset.canManageRequirements === '1';
    // manage = the role may manage rules AND the selected version is editable (the CHED sample and other protected versions are read-only).
    let manage = permitted;
    const state = { placements: [], edges: [], review: {}, context: [null, null, null], request: 0, focus: null, dir: 'both', target: null, draft: [], expected: [], editing: false, remove: null, loaded: false };
    window.CSMSPageCIMFContext = () => ({academic_program_id:$('programId').value,curriculum_id:$('curriculumId').value,curriculum_version_id:$('versionId').value,subject_id:$('focusId').value});
    window.PrerequisiteCIMFContext = () => ({ versionId: $('versionId').value, revision: state.request, context: state.context, placements: state.placements, loaded: state.loaded });
    const row = id => state.placements.find(p => Number(p.subject_id) === Number(id));
    const rules = id => state.edges.filter(e => Number(e.subject_id) === Number(id));
    const dependents = id => [...new Set(state.edges.filter(e => Number(e.required_subject_id) === Number(id)).map(e => Number(e.subject_id)))];
    // Year and semester of a placement; a CHED sample course without a printed term reads "Term not specified".
    const termOf = (p, separator) => (state.sample && !(p?.year_level && p?.semester)) ? 'Term not specified' : [p?.year_level || 'Missing year / grade', p?.semester || 'Missing semester'].join(separator);
    const placement = p => termOf(p, ' · ');
    const subject = (id, showPlacementLabel = false) => { const p = row(id); return '<div class="pr-subject"><strong class="csms-code-cell">' + esc(p?.subject_code || 'Subject #' + id) + '</strong><span>' + esc(p?.subject_title || '') + '</span><small>' + (showPlacementLabel === true ? 'Placement \u00b7 ' : '') + esc(placement(p)) + '</small></div>'; };
    const builderUrl = () => 'curriculum_builder.php?' + new URLSearchParams({ program_id: $('programId').value, curriculum_id: $('curriculumId').value, version_id: $('versionId').value });
    const controls = (id, name, search, onSelect, extra = {}) => ({ input: $(id + 'Search'), valueInput: $(id + 'Id'), list: $(id + 'Options'), minimumLength: 0, showSuggestionsOnFocus: true, showSuggestionsOnEnable: true, placeholder: 'Search ' + name,
        search: async q => await search(q), onSelect, ...extra });
    const cascade = ui.createCascadingAutocomplete({ restoreSavedContext: !new URLSearchParams(location.search).has('version_id'), levels: [
        controls('program', 'program code or name', async q => (await ui.fetchJson(root.dataset.programApi, { action: 'list', search: q, per_page: 50 })).programs, null, { getId: p => p.id, format: p => ({ label: p.program_code + ' — ' + p.program_name, code: p.program_code, title: p.program_name }) }),
        controls('curriculum', 'curriculum code or name', async q => (await ui.fetchJson(root.dataset.curriculumApi, { action: 'list', search: q, academic_program_id: $('programId').value, per_page: 50 })).curricula, null, { disabledPlaceholder: 'Choose program first', getId: p => p.id, format: p => ({ label: p.curriculum_code, code: p.curriculum_code, title: p.curriculum_name }) }),
        controls('version', 'version', async q => (await ui.fetchJson(root.dataset.versionApi, { action: 'list', search: q, curriculum_id: $('curriculumId').value, per_page: 50 })).versions, null, { disabledPlaceholder: 'Choose curriculum first', getId: p => p.id, format: p => ({ label: p.version_label, code: p.version_label, title: p.effective_academic_year || '' }) })
    ], onChange(index, item) { state.context[index] = item; for (let i = index + 1; i < 3; i++) state.context[i] = null; load(); } });
    const findSubjects = q => ui.searchRecords(state.placements,q,p=>[p.subject_code,p.subject_title]);
    // A prerequisite must be placed in an earlier term than its target (period_position from the server; never parsed from labels).
    const position = id => { const v = row(id)?.period_position; return v === null || v === undefined ? null : Number(v); };
    const currentTarget = () => state.editing ? state.target : Number($('targetId')?.value || 0);
    function earlier(targetId) {
        const at = position(targetId);
        if (!targetId || at === null) return [];
        return state.placements.filter(p => Number(p.subject_id) !== Number(targetId) && position(p.subject_id) !== null && position(p.subject_id) < at && !state.draft.includes(Number(p.subject_id)));
    }
    const findEarlier = q => ui.searchRecords(earlier(currentTarget()), q, p => [p.subject_code, p.subject_title]);
    function updateHint() {
        const hint = $('requiredHint'), t = currentTarget();
        if (!hint) return;
        const none = t && !earlier(t).length;
        hint.hidden = !none;
        hint.textContent = !none ? '' : position(t) === null ? "This subject's year or semester is incomplete. Set it in the Curriculum Builder first." : 'No earlier-term subjects in this version.';
    }
    const subjectControl = (id, callback, search = findSubjects) => ui.createAutocomplete(controls(id, 'subject code or title', search, callback, { getId: p => p.subject_id, format: p => ({ label: p.subject_code + ' — ' + p.subject_title, code: p.subject_code, title: p.subject_title, meta: placement(p) }), onClear: () => { if (id === 'focus') { state.focus = null; renderChain(); } else preview(); } }));
    const focus = subjectControl('focus', p => { state.focus = Number(p.subject_id); $('focusSearch').title = p.subject_code + ' — ' + p.subject_title; renderChain({ reveal: true }); });
    const target = manage ? subjectControl('target', () => { required.clear(false); updateHint(); preview(); }) : null, required = manage ? subjectControl('required', preview, findEarlier) : null;
    const dialogs = {}; ['details', 'editor', 'remove', 'warn'].forEach(name => dialogs[name] = ui.createModal($(name + 'Modal')));
    function options(id, values, label) { const old = $(id).value; $(id).innerHTML = '<option value="">' + label + '</option>' + values.map(v => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join(''); if (values.includes(old)) $(id).value = old; }
    // Show or hide every write control for the current version state (inline display: a class rule must not override it).
    // The CHED reference needs no notice here: the "Reference - CHED sample" chip beside Change in the context bar says it.
    function applyVersionState() {
        ['addRequirementButton', 'detailsEdit', 'detailsRemove', 'warnEdit'].forEach(id => { const el = $(id); if (el) { el.hidden = !manage; el.style.display = manage ? '' : 'none'; } });
    }
    async function load() {
        const request = ++state.request, version = $('versionId').value;
        state.sample = null; manage = permitted; applyVersionState();
        root.dataset.contextReady = version && state.context.every(Boolean) ? '1' : '0';
        state.loaded = false; state.placements = []; state.edges = []; state.review = {}; state.focus = null; focus.clear(false);
        ['details', 'editor', 'remove', 'warn'].forEach(n => dialogs[n]?.close());
        if ($('addRequirementButton')) $('addRequirementButton').disabled = true;
        $('workspaceStatus').textContent = version ? 'Loading prerequisites…' : '';
        render();
        if (!version) return;
        try {
            const data = await ui.fetchJson(api, { action: 'workspace', curriculum_version_id: version });
            if (request !== state.request) return;
            state.loaded = true; state.placements = data.placements; state.edges = data.relationships; state.review = data.review;
            state.sample = data.version?.sample || null; manage = permitted && data.version?.editable !== false; applyVersionState();
            document.dispatchEvent?.(new Event('prerequisite-context-loaded'));
            const shs = /shs|senior high|strand/i.test(JSON.stringify(state.context[0])) || state.placements.some(p => /^grade /i.test(p.year_level || ''));
            options('yearFilter', [...new Set([...(shs ? ['Grade 11', 'Grade 12'] : ['1st Year', '2nd Year', '3rd Year', '4th Year']), ...state.placements.map(p => p.year_level).filter(Boolean)])], shs ? 'All Grades' : 'All Years');
            options('semesterFilter', [...new Set(state.placements.map(p => p.semester).filter(Boolean))], 'All Semesters');
            $('workspaceStatus').textContent = '';
            if ($('addRequirementButton')) $('addRequirementButton').disabled = state.placements.length < 2 || !manage;
            render();
        } catch (e) { if (request === state.request) { $('workspaceStatus').textContent = e.message; window.CSMSContextLoading?.contentFailed(); } }
        finally { if (request === state.request) window.CSMSContextLoading?.contentLoaded(version); }
    }
    function render() { renderRules(); renderChain(); renderReview(); }
    const groupView = window.CurriculumPlacementView;
    const codeText = p => esc(p?.subject_code || '').replaceAll('/', '/<wbr>');
    // Issues for one subject, from the server's review (sequencing and missing placement also cover same-term). Messages are the server's.
    function issuesFor(id) {
        const out = [], r = state.review || {};
        (r.cycles || []).forEach(c => { if (c.map(Number).includes(Number(id))) out.push({ kind: 'Circular dependency', text: c.map(n => row(n)?.subject_code || n).join(' \u2192 ') }); });
        // In the CHED sample a course without a printed term is not a warning: its group says "Year level not specified" and its dialog "Term not specified".
        ['duplicates', 'sequencing', 'missing'].filter(key => !(key === 'missing' && state.sample)).forEach(key => (r[key] || []).forEach(e => {
            if (Number(e.subject_id) !== Number(id) && Number(e.required_subject_id) !== Number(id)) return;
            const label = { duplicates: 'Duplicate rule', sequencing: 'Sequencing conflict', missing: 'Missing placement' }[key];
            const text = key === 'sequencing' ? (e.message || 'A prerequisite must be placed in an earlier term.') : key === 'missing' ? 'Placement information is incomplete for ' + (row(e.required_subject_id)?.subject_code || e.required_subject_id) + ' \u2192 ' + (row(e.subject_id)?.subject_code || e.subject_id) + '.' : (row(e.subject_id)?.subject_code || e.subject_id) + ' lists ' + (row(e.required_subject_id)?.subject_code || e.required_subject_id) + ' more than once.';
            out.push({ kind: label, text });
        }));
        return out;
    }
    // The version's first term: the earliest academic position (the server's period_position, never parsed from labels) that has
    // placements. Computed from the data, so it is "1st Year · 1st Semester", "Grade 11 · 1st Semester" or whatever a program starts with.
    const FIRST_TERM_TIP = 'The first term has no earlier term to require a subject from.';
    function firstPosition() { const v = state.placements.map(p => position(p.subject_id)).filter(v => v !== null); return v.length ? Math.min(...v) : null; }
    // A first-term subject with no rule cannot get one: no Add prerequisite, and a click shows its details instead of the editor.
    const cannotRequire = (id, first = firstPosition()) => first !== null && position(id) === first && !rules(id).length;
    const rowOpens = id => manage && !cannotRequire(id) ? 'edit' : 'view';
    function menuItems(id) {
        const edges = rules(id), data = { subject: id }, items = [];
        if (manage && edges.length) items.push({ action: 'edit', label: 'Edit rule', data });
        else if (manage && !cannotRequire(id)) items.push({ action: 'edit', label: 'Add prerequisite', data });
        else items.push({ action: 'view', label: 'View rule', data });
        if (manage && edges.length) items.push({ action: 'remove', label: 'Remove rule', data, danger: true });
        items.push({ action: 'chain', label: 'View in chain', data });
        return items;
    }
    // One column layout for every semester table (table-layout: fixed), so Code, Subject and Requires line up from table to table.
    const PR_COLUMNS = '<colgroup><col class="pr-col-code"><col class="pr-col-subject"><col class="pr-col-requires"><col class="pr-col-actions"></colgroup>';
    function requiresCell(p, first) {
        const id = Number(p.subject_id), edges = rules(id), issues = issuesFor(id);
        const warn = issues.length ? ' <button type="button" class="csms-warn" data-warn="' + id + '" aria-label="' + issues.length + (issues.length === 1 ? ' issue' : ' issues') + ' for ' + esc(p.subject_code) + '" title="' + issues.length + (issues.length === 1 ? ' issue' : ' issues') + '"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></button>' : '';
        if (edges.length) return '<span class="pr-requires">' + edges.map(e => codeText(row(e.required_subject_id)) || esc(e.required_subject_id)).join(', ') + '</span>' + warn;
        if (cannotRequire(id, first)) return '<span class="csms-info pr-first-term"><span class="pr-muted" tabindex="0" aria-describedby="prFirstTip' + id + '">None (first term)</span><span class="csms-info__tip" role="tooltip" id="prFirstTip' + id + '">' + esc(FIRST_TERM_TIP) + '</span></span>' + warn;
        return '<span class="pr-none">None</span>' + warn;
    }
    function renderRules() {
        const q = $('ruleSearch').value.trim().toLowerCase(), year = $('yearFilter').value, term = $('semesterFilter').value, configured = $('stateFilter').value;
        const rows = ui.searchRecords(state.placements, q, p => [p.subject_code, p.subject_title]).filter(p => (!year || p.year_level === year) && (!term || p.semester === term) && (!configured || (rules(p.subject_id).length > 0) === (configured === 'with')));
        const withRules = rows.filter(p => rules(p.subject_id).length).length;
        $('ruleSummary').innerHTML = state.loaded ? '<strong>' + rows.length + '</strong>' + (rows.length === 1 ? ' subject' : ' subjects') + ' · <strong>' + withRules + '</strong> with rules · <strong>' + (rows.length - withRules) + '</strong> without' : '';
        if (!rows.length) { $('ruleCards').innerHTML = '<div class="csms-empty"><i class="fa-solid fa-diagram-project" aria-hidden="true"></i><strong>No subjects match the selected context and filters.</strong></div>'; return; }
        const first = firstPosition(), subjects = n => n + (n === 1 ? ' subject' : ' subjects');
        // One semester card (the Curriculum Builder's card); the year is in the year header, and in the card title for screen readers.
        function termCard(yearKey, yearName, name, bucket, extraClass) {
            const label = name || 'Semester not specified';
            const card = '<article class="csms-term builder-term pr-term' + extraClass + '"><header><strong><span class="sr-only">' + esc(yearName) + ' · </span>' + esc(label) + '</strong>' + (bucket ? '<span class="csms-term__count">' + subjects(bucket.rows.length) + '</span>' : '') + '</header>';
            if (!bucket) return card + '<p class="builder-term__empty">No subjects</p></article>';
            return card + '<div class="csms-table-scroll"><table class="csms-ctable pr-table">' + PR_COLUMNS + '<thead><tr><th class="csms-ctable__code" scope="col">Code</th><th scope="col">Subject</th><th scope="col">Requires</th><th class="csms-ctable__action" scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>'
                + bucket.rows.map(p => {
                    const id = Number(p.subject_id), items = menuItems(id);
                    return '<tr class="csms-row-click" tabindex="0" data-row="' + id + '" aria-haspopup="dialog" aria-label="' + (rowOpens(id) === 'edit' ? 'Edit' : 'View') + ' prerequisite rule for ' + esc(p.subject_code) + '"><td class="csms-ctable__code csms-code-cell">' + codeText(p) + '</td><td>' + esc(p.subject_title) + '</td><td class="pr-requires-cell">' + requiresCell(p, first) + '</td><td class="csms-ctable__action">'
                        + (items.length ? '<button type="button" class="csms-rowmenu" data-menu="' + id + '" aria-haspopup="menu" aria-label="Actions for ' + esc(p.subject_code) + '"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></button>' : '') + '</td></tr>';
                }).join('') + '</tbody></table></div></article>';
        }
        // The Curriculum Builder's year blocks (CurriculumPlacementView.renderYears). With a filter or search on, an absent semester
        // is left out rather than shown as "No subjects".
        const filtering = Boolean(q || year || term || configured);
        const grouped = groupView.group(rows.map(p => Object.assign({}, p, { year_level: groupView.yearLabel(p.year_level) })));
        $('ruleCards').innerHTML = groupView.renderYears(grouped, termCard, n => subjects(n), { emptySlots: !filtering });
    }
    function openWarn(id) {
        const issues = issuesFor(id), p = row(id);
        state.target = id;
        $('warnTitle').textContent = (p?.subject_code || 'Subject') + ' \u00b7 ' + issues.length + (issues.length === 1 ? ' issue' : ' issues');
        $('warnBody').innerHTML = issues.map(i => '<div class="pr-issue"><strong>' + esc(i.kind) + '</strong><p>' + esc(i.text) + '</p></div>').join('') || '<p class="pr-muted">No issues.</p>';
        if ($('warnEdit')) $('warnEdit').hidden = false;
        dialogs.warn.open();
    }
    // Row menu: the shared CsmsMenu; Edit rule / Add prerequisite (or View rule), Remove rule, View in chain (see menuItems).
    const rowMenu = window.CsmsMenu.create($('prRowMenu'), { esc, onSelect: (action, data) => menuAction(action, Number(data.subject)) });
    function openMenu(button) { const items = menuItems(Number(button.dataset.menu)); if (items.length) rowMenu.open(button, items); }
    function menuAction(action, id) {
        if (action === 'edit') openEditor(id); else if (action === 'view') details(id); else if (action === 'remove') confirmRemoval(id);
        else if (action === 'chain') { showTab('chain'); focus.setSelected(row(id)); }
    }
    function showTab(name) {
        document.querySelectorAll('[data-tab]').forEach(tab => { const active = tab.dataset.tab === name; tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; $('panel-' + tab.dataset.tab).hidden = !active; });
        if (name === 'chain') renderChain();
    }
    // Prerequisite Details: the clicked subject in the header (as the Subject History Details dialog), then two lists of
    // one-line rows (code, subject, year and semester). The footer holds View chain, AI Review and Close (and, for a
    // role that may manage an editable version, the edit actions).
    const dialogItem = id => { const p = row(id); return '<li class="pr-dialog-item"><strong class="csms-code-cell">' + esc(p?.subject_code || 'Subject #' + id) + '</strong><span class="pr-dialog-item__title">' + esc(p?.subject_title || '') + '</span><span class="pr-dialog-item__term">' + esc(placement(p)) + '</span></li>'; };
    const dialogList = (title, ids) => '<section class="pr-dialog-section"><h3 class="csms-modal-heading pr-dialog-section__title">' + esc(title) + ' <span class="pr-dialog-section__count">(' + ids.length + ')</span></h3>'
        + (ids.length ? '<ul class="pr-dialog-list">' + ids.map(dialogItem).join('') + '</ul>' : '<p class="pr-dialog-none">None</p>') + '</section>';
    function details(id) {
        state.target = id; const p = row(id), edges = rules(id), deps = dependents(id);
        $('detailsModalTitle').innerHTML = '<strong class="pr-dialog-code">' + esc(p?.subject_code || 'Subject #' + id) + '</strong> - ' + esc(p?.subject_title || '');
        $('detailsModalContext').textContent = termOf(p, ' - ');
        $('detailsBody').innerHTML = dialogList('Required before this subject', edges.map(e => Number(e.required_subject_id))) + dialogList('Subjects that depend on this subject', deps);
        // AI Review is handled by the global CIMF panel (js/cimf-panel.js); without that panel on the page the button would do nothing.
        const review = $('cimfSubjectReview');
        if (review) { review.dataset.cimfSubject = String(id); review.hidden = !document.getElementById('csmsCimfPanel'); }
        if ($('detailsRemove')) $('detailsRemove').disabled = !edges.length;
        dialogs.details.open();
    }
    function openEditor(id = null) {
        if (!manage || !$('versionId').value) return;
        dialogs.details.close(); state.editing = id !== null; state.target = id;
        state.draft = [...new Set(rules(id).map(e => Number(e.required_subject_id)))]; state.expected = rules(id).map(e => Number(e.id));
        $('ruleForm').reset(); target.clear(false); required.clear(false); ui.clearFormError($('ruleForm'));
        $('editorModalTitle').textContent = id === null ? 'Add Prerequisite' : 'Edit Prerequisite Rule';
        $('targetField').hidden = id !== null; $('fixedTarget').hidden = id === null;
        $('fixedTarget').innerHTML = id === null ? '' : '<p class="eyebrow">TARGET SUBJECT</p>' + subject(id);
        $('appendRequired').hidden = id === null; $('saveRule').textContent = id === null ? 'Save Prerequisite' : 'Save Changes';
        renderDraft(); preview(); updateHint(); dialogs.editor.open();
    }
    function renderDraft() { updateHint(); $('editorUnlocks').innerHTML = state.editing ? '<p class="eyebrow">UNLOCKS (READ-ONLY)</p><p class="pr-muted">' + (dependents(state.target).map(id => esc(row(id)?.subject_code || id)).join(', ') || 'No subjects depend on this subject.') + '</p>' : ''; $('existingRequired').innerHTML = state.editing ? '<p class="eyebrow">REQUIRES</p>' + state.draft.map(id => '<div class="pr-draft-row">' + subject(id) + '<button type="button" class="pr-link pr-danger" data-draft-remove="' + id + '">Remove</button></div>').join('') : ''; }
    let sequenceRequest = 0;
    async function preview() {
        if (!manage) return;
        const request = ++sequenceRequest;
        $('saveRule').disabled = true;
        const t = state.editing ? state.target : Number($('targetId').value), r = Number($('requiredId').value);
        const ids = [...state.draft, ...(r ? [r] : [])];
        $('relationshipPreview').innerHTML = t && r ? '<div class="pr-preview"><p class="eyebrow">REQUIRED SUBJECT</p>' + subject(r) + '<p class="pr-arrow">↓<br/>REQUIRED BEFORE<br/>↓</p><p class="eyebrow">TARGET SUBJECT</p>' + subject(t) + '</div>' : '';
        $('sequenceWarning').hidden = true;
        $('editorMapping').hidden = ![t, ...ids].filter(Boolean).some(id => !row(id)?.year_level?.trim() || !row(id)?.semester?.trim());
        $('editorMapping').href = builderUrl();
        if (!t) return;
        try {
            const data = await ui.fetchJson(api, { action: 'preview_sequence', curriculum_version_id: $('versionId').value, subject_id: t, required_ids: ids.join(',') });
            if (request !== sequenceRequest) return;
            $('saveRule').disabled = !data.validation.valid;
            $('sequenceWarning').hidden = data.validation.valid;
            $('sequenceWarning').textContent = data.validation.valid ? '' : (state.editing ? 'Cannot save prerequisite. ' : 'Cannot create prerequisite. ') + data.validation.conflicts.map(c => c.message).join(' ');
        } catch (e) { if (request === sequenceRequest) { $('sequenceWarning').hidden = false; $('sequenceWarning').textContent = e.message; } }
    }
    function append() {
        const id = Number($('requiredId').value); if (!id) return;
        if (state.draft.includes(id)) return ui.showFormError($('ruleForm'), 'This prerequisite relationship already exists.');
        state.draft.push(id); required.clear(false); renderDraft(); preview();
    }
    function confirmRemoval(targetId, requiredId = null) {
        if (!manage) return;
        dialogs.details.close();
        state.remove = { targetId, requiredId, draft: requiredId !== null };
        $('removeMessage').innerHTML = '<p>Remove</p>' + (requiredId === null ? rules(targetId).map(e => subject(e.required_subject_id)).join('') : subject(requiredId)) + '<p>as a prerequisite of</p>' + subject(targetId) + (requiredId !== null ? '<p>This change is applied when you save the edited rule.</p>' : '');
        ui.clearFormError($('removeModal')); if (requiredId !== null) dialogs.editor.close(); dialogs.remove.open();
    }
    async function post(values, ids, expected) { const data = new FormData(); Object.entries(values).forEach(([k,v]) => data.set(k,v)); ids?.forEach(id => data.append('required_subject_ids[]',id)); expected?.forEach(id => data.append('expected_ids[]',id)); return ui.postForm(api,data); }
    $('ruleForm')?.addEventListener('submit', async event => {
        event.preventDefault(); const t = state.editing ? state.target : Number($('targetId').value), r = Number($('requiredId').value);
        if (!t || (!state.editing && !r)) return ui.showFormError($('ruleForm'),'Select a target and required subject from the suggestions.');
        if ($('requiredSearch').value.trim() && !r) return ui.showFormError($('ruleForm'), 'Select a required subject from the suggestions or clear the search.');
        if (state.editing && r && state.draft.includes(r)) return ui.showFormError($('ruleForm'),'This prerequisite relationship already exists.');
        $('saveRule').disabled = true; ui.clearFormError($('ruleForm'));
        try {
            await post({ action: state.editing ? 'update_rule' : 'create', curriculum_version_id: $('versionId').value, subject_id: t, required_subject_id: r, requirement_type: 'prerequisite' }, state.editing ? [...state.draft, ...(r ? [r] : [])] : null, state.expected);
            dialogs.editor.close(); ui.showToast('Prerequisite rule saved.', 'success'); await refreshKeepingFocus();
        } catch (e) { ui.showFormError($('ruleForm'), (state.editing ? 'Cannot save prerequisite. ' : 'Cannot create prerequisite. ') + e.message); } finally { preview(); }
    });
    async function refreshKeepingFocus() { const id = state.focus; await load(); if (row(id)) { state.focus = id; focus.setSelected(row(id),false); renderChain(); } }
    $('confirmRemove')?.addEventListener('click', async () => {
        const pending = state.remove; if (!pending) return;
        if (pending.draft) { state.draft = state.draft.filter(id => id !== pending.requiredId); dialogs.remove.close(); renderDraft(); preview(); dialogs.editor.open(); return; }
        $('confirmRemove').disabled = true;
        try { await post({ action: 'update_rule', curriculum_version_id: $('versionId').value, subject_id: pending.targetId }, [], rules(pending.targetId).map(e => e.id)); dialogs.remove.close(); await refreshKeepingFocus(); ui.showToast('Prerequisite rule removed.', 'updated'); }
        catch (e) { ui.showFormError($('removeModal'), e.message); } finally { $('confirmRemove').disabled = false; }
    });
    // Chain Viewer: term bands top to bottom (prerequisites above the selected subject, what it leads to below), laid out and routed by
    // window.PrerequisiteChain.layout; arrows run from the required subject to the subject that needs it. No horizontal scrolling.
    const chainLayout = window.PrerequisiteChain;
    const relationText = (relation, focusCode) => relation === 'selected' ? 'selected subject' : relation === 'before' ? 'prerequisite of ' + focusCode : focusCode + ' leads to it';
    const CHAIN_EMPTY = { before: 'This subject has no prerequisites.', after: 'This subject does not lead to other subjects.', both: 'This subject has no prerequisite chain.' };
    // Lines a name needs at the card's 13px text (canvas text metrics; a plain estimate where there is no canvas).
    let measureContext;
    function textLines(text, width) {
        if (measureContext === undefined) {
            const canvas = typeof document.createElement === 'function' ? document.createElement('canvas') : null, context = canvas && canvas.getContext ? canvas.getContext('2d') : null;
            measureContext = context || null;
            if (measureContext) measureContext.font = '13px ' + (typeof getComputedStyle === 'function' ? getComputedStyle($('chainCanvas')).fontFamily : 'sans-serif');
        }
        const measure = s => measureContext ? measureContext.measureText(s).width : s.length * 6.7, space = measure(' ');
        let lines = 1, current = 0;
        String(text || '').split(/\s+/).filter(Boolean).forEach(word => { const w = measure(word); if (current && current + space + w > width) { lines++; current = w; } else current += (current ? space : 0) + w; });
        return lines;
    }
    function renderChain(options = {}) {
        const id = state.focus, canvas = $('chainCanvas');
        document.querySelectorAll('[data-dir]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.dir === state.dir)));
        const empty = (text, add) => { canvas.innerHTML = '<div class="csms-empty"><i class="fa-solid fa-diagram-project" aria-hidden="true"></i><strong>' + text + '</strong>' + (add && manage ? '<button type="button" class="secondary-action-button" data-add-focused>+ Add Prerequisite</button>' : '') + '</div>'; };
        if (!id) return empty('Select a subject to inspect its chain.');
        const found = chainLayout.collect(id, state.dir, n => rules(n).map(e => Number(e.required_subject_id)), dependents);
        if (found.cyclic) { canvas.innerHTML = '<p class="pr-warning">A circular dependency affects this chain. Review the affected path in Validation Review.</p>'; return; }
        if (found.ids.size === 1) return empty(CHAIN_EMPTY[state.dir] || CHAIN_EMPTY.both, state.dir !== 'after');
        const edges = chainLayout.edgesWithin(state.edges, found.ids);
        const bands = chainLayout.order(chainLayout.bands([...found.ids], row), edges);
        const plan = chainLayout.layout({ bands, edges, width: Math.max(260, canvas.clientWidth || 1000), names: [...found.ids].map(n => row(n)?.subject_title || ''), wrap: textLines });
        const focusCode = row(id)?.subject_code || String(id);
        const node = n => {
            const p = row(n), c = plan.cards.get(n), term = chainLayout.termLabel(p) || chainLayout.NO_TERM, relation = found.relation.get(n);
            const name = (p?.subject_code || 'Subject #' + n) + ' - ' + (p?.subject_title || '');
            return '<button type="button" class="pr-chain-node' + (n === id ? ' is-selected' : '') + '" data-chain-node="' + n + '" style="left:' + c.x + 'px;top:' + c.y + 'px;width:' + c.w + 'px;height:' + c.h + 'px"'
                + ' title="' + esc(name) + '&#10;' + esc(term) + '" aria-label="' + esc(name + ', ' + term + ', ' + relationText(relation, focusCode)) + '"' + (n === id ? ' aria-current="true"' : '') + '>'
                + '<strong class="csms-code-cell">' + codeText(p) + '</strong><span class="pr-chain-node__name">' + esc(p?.subject_title || '') + '</span></button>';
        };
        // Reading and tab order: top to bottom, then left to right.
        const inOrder = ids => [...ids].sort((a, b) => plan.cards.get(a).y - plan.cards.get(b).y || plan.cards.get(a).x - plan.cards.get(b).x);
        canvas.innerHTML = '<p class="pr-chain-legend">Arrows point from a required subject to the subject that needs it.</p>'
            + '<div class="pr-chain' + (plan.narrow ? ' is-narrow' : '') + '" role="group" aria-label="Prerequisite chain of ' + esc(focusCode) + '" style="height:' + Math.ceil(plan.height) + 'px">'
            + '<svg class="pr-chain__edges" aria-hidden="true" width="' + Math.ceil(plan.width) + '" height="' + Math.ceil(plan.height) + '"><defs>'
            + '<marker id="prArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L8,4 L0,8 Z" fill="#7b8ca8"/></marker>'
            + '<marker id="prArrowStrong" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L9,4.5 L0,9 Z" fill="#1a3a8c"/></marker></defs>'
            + plan.edges.map(e => '<path data-edge="' + e.from + '>' + e.to + '" d="' + e.d + '"/>').join('') + '</svg>'
            + plan.separators.map(y => '<div class="pr-chain-sep" style="top:' + y + 'px"></div>').join('')
            + bands.map((band, b) => '<section class="pr-chain-band" data-chain-band="' + esc(band.key) + '" aria-labelledby="prChainBand' + b + '"><h4 class="pr-chain-band__label" id="prChainBand' + b + '" style="top:' + plan.labels[b].y + 'px' + (plan.narrow ? '' : ';width:' + plan.labelWidth + 'px') + '">' + esc(band.label) + '</h4>' + inOrder(band.ids).map(node).join('') + '</section>').join('')
            + '</div>';
        if (options.focusSelected) canvas.querySelector?.('.pr-chain-node.is-selected')?.focus?.({ preventScroll: true });
        if (options.reveal) requestAnimationFrame(revealSelected);
    }
    // Bring the selected subject into view (smoothly, or at once when the viewer prefers reduced motion); nothing happens when it is already visible.
    function revealSelected() {
        const n = $('chainCanvas').querySelector?.('.pr-chain-node.is-selected');
        if (!n || typeof n.getBoundingClientRect !== 'function') return;
        const r = n.getBoundingClientRect();
        if (r.top >= 64 && r.bottom <= window.innerHeight - 8) return;
        const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        n.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }
    // Hover or keyboard focus on a subject: its own arrows strong, its neighbours normal, everything else dimmed (CSS .is-tracing).
    function traceChain(id) {
        const box = $('chainCanvas').querySelector?.('.pr-chain');
        if (!box) return;
        box.querySelectorAll('.is-related').forEach(el => el.classList.remove('is-related'));
        box.classList.toggle('is-tracing', id !== null && id !== undefined);
        if (id === null || id === undefined) return;
        const related = new Set([String(id)]);
        box.querySelectorAll('path[data-edge]').forEach(p => { const [from, to] = p.dataset.edge.split('>'); if (from === String(id) || to === String(id)) { p.classList.add('is-related'); related.add(from); related.add(to); } });
        box.querySelectorAll('[data-chain-node]').forEach(n => { if (related.has(n.dataset.chainNode)) n.classList.add('is-related'); });
    }
    const chainNodeOf = target => target && target.closest ? target.closest('[data-chain-node]') : null;
    $('chainCanvas').addEventListener('mouseover', e => { const n = chainNodeOf(e.target); traceChain(n ? n.dataset.chainNode : null); });
    $('chainCanvas').addEventListener('mouseleave', () => { const n = chainNodeOf(document.activeElement); traceChain(n ? n.dataset.chainNode : null); });
    $('chainCanvas').addEventListener('focusin', e => { const n = chainNodeOf(e.target); if (n) traceChain(n.dataset.chainNode); });
    $('chainCanvas').addEventListener('focusout', e => { if (!chainNodeOf(e.relatedTarget)) traceChain(null); });
    // Click (or Enter / Space) on a subject: centre the chain on it and update the subject box.
    function recenter(id) { const p = row(id); if (!p) return; focus.setSelected(p, false); state.focus = Number(p.subject_id); $('focusSearch').title = p.subject_code + ' — ' + p.subject_title; renderChain({ focusSelected: true, reveal: true }); }
    // Validation Review: the shared review component draws the rows; this page supplies the checks as data.
    const reviewMeta = {
        cycles: ['Circular Dependencies', 'Subjects that end up requiring themselves'],
        duplicates: ['Duplicate Rules', 'The same prerequisite listed more than once for a subject'],
        sequencing: ['Sequencing Conflicts', 'A prerequisite placed in the same term or later than its subject'],
        missing: ['Missing Placement', 'A rule whose subject has no year or semester'],
        inactive: ['Rule uses a non-active subject', 'A rule whose subject, or its prerequisite, is not active in Subject Master']
    };
    const reviewUi = window.CsmsReview.create($('reviewChecks'), { esc, onAction: (action, id) => (action === 'edit' && manage ? openEditor : details)(id) });
    const codeOf = id => esc(row(id)?.subject_code || id);
    const ruleAction = (id, extra = '') => '<button type="button" class="csms-link" data-review-action="' + (manage ? 'edit' : 'view') + '" data-review-id="' + Number(id) + '">' + (manage ? 'Edit rule' : 'View rule') + '<span class="sr-only"> for ' + codeOf(id) + '</span></button>' + extra;
    // Rules that touch a subject whose status is not "active"; the row shows the real status.
    function inactiveRows() {
        const out = [];
        state.edges.forEach(e => [Number(e.subject_id), Number(e.required_subject_id)].forEach(sid => {
            const status = row(sid)?.subject_status;
            if (status && status !== 'active') out.push({ subject_id: Number(e.subject_id), required_subject_id: Number(e.required_subject_id), bad: sid, status });
        }));
        return out;
    }
    function reviewChecks() {
        const r = state.review || {}, pair = [{ header: 'Subject', code: true, cell: e => codeOf(e.subject_id) }, { header: 'Requires', code: true, cell: e => codeOf(e.required_subject_id) }];
        const fix = e => ruleAction(e.subject_id, ' <a class="csms-link" href="' + esc(builderUrl()) + '">Open in Builder</a>');
        return [
            { key: 'cycles', rows: r.cycles || [], columns: [{ header: 'Path', cell: c => c.map(codeOf).join(' \u2192 ') }], actions: c => ruleAction(c[0]) },
            { key: 'duplicates', rows: r.duplicates || [], columns: pair, actions: e => ruleAction(e.subject_id) },
            { key: 'sequencing', rows: r.sequencing || [], columns: [...pair, { header: 'Detail', cell: e => esc(e.message || 'A prerequisite must be placed in an earlier term.') }], actions: fix },
            { key: 'missing', rows: state.sample ? [] : (r.missing || []), columns: [...pair, { header: 'Detail', cell: () => 'Placement information is incomplete.' }], actions: fix },
            { key: 'inactive', rows: inactiveRows(), columns: [...pair, { header: 'Not active', cell: e => codeOf(e.bad) + ' (' + esc(e.status) + ')' }], actions: e => ruleAction(e.subject_id) }
        ].map(c => ({ ...c, label: reviewMeta[c.key][0], hint: reviewMeta[c.key][1] }));
    }
    function renderReview() {
        if (!state.loaded) { $('reviewChecks').innerHTML = ''; $('reviewResult').innerHTML = ''; return; }
        reviewUi.render([{ title: 'Rule checks', note: 'Selected version only', checks: reviewChecks() }]);
        $('reviewResult').innerHTML = reviewUi.total() ? '' : '<div class="csms-empty"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><strong>No prerequisite conflicts detected.</strong><span>Checks cover duplicate, circular, sequencing, missing-placement and non-active-subject rules.</span></div>';
    }
    document.addEventListener('click', event => {
        const b=event.target.closest('button,[data-details],[data-row]'); if(!b)return;
        if(b.dataset.dir){state.dir=b.dataset.dir;renderChain();}
        else if(b.dataset.menu)openMenu(b);
        else if(b.dataset.warn)openWarn(Number(b.dataset.warn));
        else if(b.dataset.chainNode)recenter(Number(b.dataset.chainNode));
        else if(b.dataset.row)(rowOpens(Number(b.dataset.row))==='edit'?openEditor:details)(Number(b.dataset.row));
        else if(b.dataset.edit)openEditor(Number(b.dataset.edit));
        else if(b.dataset.remove)confirmRemoval(Number(b.dataset.remove));
        else if(b.dataset.draftRemove)confirmRemoval(state.target,Number(b.dataset.draftRemove));
        else if(b.dataset.details)details(Number(b.dataset.details));
        else if(b.hasAttribute('data-add-focused'))openEditor(state.focus);
        else if(b.dataset.tab) showTab(b.dataset.tab);
    });
    $('removeModal')?.addEventListener('click', event => { if (event.target.closest('[data-modal-close]') && state.remove?.draft) dialogs.editor.open(); });
    $('removeModal')?.addEventListener('keydown', event => { if (event.key === 'Escape' && state.remove?.draft) dialogs.editor.open(); });
    $('ruleCards').addEventListener('keydown',e=>{if(e.target.matches('[data-row]')&&['Enter',' '].includes(e.key)){e.preventDefault();(rowOpens(Number(e.target.dataset.row))==='edit'?openEditor:details)(Number(e.target.dataset.row));}});
    $('warnEdit')?.addEventListener('click',()=>{dialogs.warn.close();openEditor(state.target);});
    window.addEventListener?.('resize',ui.debounce(()=>{if(!$('panel-chain').hidden)renderChain();},200));
    document.querySelector('.csms-tabs').addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const tabs=[...document.querySelectorAll('[data-tab]')],i=tabs.indexOf(e.target),next=e.key==='Home'?0:e.key==='End'?2:(i+(e.key==='ArrowRight'?1:2))%3;tabs[next].click();tabs[next].focus();});
    $('ruleSearch').addEventListener('keydown',e=>{if(e.key==='Escape'&&$('ruleSearch').value){$('ruleSearch').value='';renderRules();}});
    $('ruleSearch').addEventListener('input',ui.debounce(renderRules,150)); ['yearFilter','semesterFilter','stateFilter'].forEach(id=>$(id).addEventListener('change',renderRules));
    $('addRequirementButton')?.addEventListener('click',()=>openEditor()); $('appendRequired')?.addEventListener('click',append);
    $('detailsEdit')?.addEventListener('click',()=>openEditor(state.target)); $('detailsRemove')?.addEventListener('click',()=>confirmRemoval(state.target));
    // View chain: the row menu's "View in chain" (same handler), after closing the dialog.
    $('detailsChain')?.addEventListener('click',()=>{ dialogs.details.close(); menuAction('chain', state.target); });
    // The chain is laid out for the width of its box: lay it out again when that width changes (window or sidebar).
    if (typeof ResizeObserver === 'function') { let chainWidth = 0; new ResizeObserver(ui.debounce(() => { const w = $('chainViewport').clientWidth; if (w && w !== chainWidth && !$('panel-chain').hidden) { chainWidth = w; renderChain(); } }, 120)).observe($('chainViewport')); }
    async function init() { const params=new URLSearchParams(location.search); if(params.get('version_id'))try {
        const version=(await ui.fetchJson(root.dataset.versionApi,{action:'get',id:params.get('version_id')})).version;
        const curriculum=(await ui.fetchJson(root.dataset.curriculumApi,{action:'get',id:version.curriculum_id})).curriculum;
        const program=(await ui.fetchJson(root.dataset.programApi,{action:'get',id:curriculum.academic_program_id})).program;
        if ((params.get('program_id') && Number(params.get('program_id'))!==Number(program.id)) || (params.get('curriculum_id') && Number(params.get('curriculum_id'))!==Number(curriculum.id))) throw new Error('The linked prerequisite context is inconsistent.');
        state.context=[program,curriculum,version];state.context.forEach((p,i)=>cascade.get(i).setSelected(p,false));$('curriculumSearch').disabled=false;$('versionSearch').disabled=false;
    }catch(e){ui.showToast(e.message,'error');} await load();
        const linked = row(params.get('subject_id'));
        if (linked) focus.setSelected(linked);
    }
    init();
}());
