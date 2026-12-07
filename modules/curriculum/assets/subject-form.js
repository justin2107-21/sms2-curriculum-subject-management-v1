(function () {
    'use strict';

    // The one subject dialog of Academic Strand/Course Assignment (both views): details, New subject and Edit subject. A row of either table
    // opens the details: from a program they offer Edit and Unassign, from anywhere else Edit and Archive.
    // Fields: code, title, units (lecture / lab optional), description, status, and "Assign to program / strand" (program_assignment.manage
    // only). The server saves the subject and its assignments in one transaction. There is no placement here: subjects are placed in the
    // Curriculum Builder only. Every action is checked again by the server.
    const ui = window.CurriculumUI;
    if (!ui) return;
    const $ = id => document.getElementById(id);
    const esc = ui.escapeHtml;
    const num = value => ui.formatUnits(value);
    const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
    const USED_IN_REFERENCE_TIP = 'CHED sample. It keeps the code, title and units it was imported with, so it does not lock this subject.';
    function yearInfo(raw) {
        const text = String(raw ?? '').trim();
        const match = /^(?:(\d+)(?:st|nd|rd|th)?(?:\s*(?:yr|year))?|(?:year|yr)\s*(\d+))$/i.exec(text);
        if (match) { const n = Number(match[1] || match[2]); return n >= 1 && n <= 4 ? ordinal(n) + ' Year' : 'Unassigned year'; }
        const grade = /^grade\s*(11|12)$/i.exec(text);
        return grade ? 'Grade ' + grade[1] : 'Unassigned year';
    }
    function semesterInfo(raw) {
        const text = String(raw ?? '').trim();
        const match = /^(?:(1|2)(?:st|nd)?(?:\s*sem(?:ester)?)?|sem(?:ester)?\s*(1|2))$/i.exec(text);
        if (match) return ordinal(Number(match[1] || match[2])) + ' Semester';
        return /^summer$/i.test(text) ? 'Summer' : 'Unassigned semester';
    }
    // One status chip for a subject: the shared "Reference only" chip for a CHED sample copy, else Active / Inactive.
    const statusChip = record => ui.subjectReferenceChip(record)
        || '<span class="csms-chip ' + (record?.status === 'active' ? 'csms-chip--approved' : 'csms-chip--archived') + '">' + (record?.status === 'active' ? 'Active' : 'Inactive') + '</span>';
    const friendly = error => (error && typeof error.status === 'number' && error.message) ? error.message : 'Please try again.';
    // At most `max` chips, then "+N" (the rest are named in its tooltip). Items: { html, text }.
    const chipList = (items, max) => {
        const rest = items.slice(max);
        return '<span class="subject-assigned-chips">' + items.slice(0, max).map(i => i.html).join('')
            + (rest.length ? '<span class="csms-chip csms-chip--type" title="' + esc(rest.map(i => i.text).join(', ')) + '">+' + rest.length + '</span>' : '') + '</span>';
    };
    // 'shs' for a Senior High School strand, else 'college' (ProgramSubjectAssignmentRepository::programLevel). College programs and
    // SHS strands are never mixed for one subject; the server refuses it too.
    const levelOf = type => { const t = String(type || '').trim().toLowerCase(); return t.includes('senior high') || t === 'shs' || t.includes('strand') ? 'shs' : 'college'; };
    const LEVEL_HINT = "College programs and SHS strands can't be mixed.";
    const referenceChip = record => record?.record_source ? ' <span class="csms-chip csms-chip--reference" title="Copied from the CHED sample for reference.">Reference</span>' : '';

    function create(options) {
        const api = options.api, assignApi = options.assignApi;
        const canCreate = Boolean(options.canCreate), canUpdate = Boolean(options.canUpdate), canAssign = Boolean(options.canAssign), canBrowse = options.canBrowse !== false;
        const onSaved = options.onSaved || (() => {});
        const dialogEl = $('subjectDialog'), form = $('subjectForm');
        if (!dialogEl || !form) return null;
        const dialog = ui.createModal(dialogEl);
        // assignMode: 'none' (New subject inside a program: assigned to that program only), 'required' (New subject on the program list:
        // at least one), 'optional' (Edit subject).
        const state = { dialog: null, programs: [], fixed: [], picker: null, program: null, assignMode: 'optional' };
        const pageName = options.page || 'program_centric_assignment.php';
        const errorBox = '<div class="form-error" role="alert" hidden></div>';

        function setDialog(title, context, body, buttons, wide, kicker) {
            $('subjectDialogKicker').textContent = kicker || '';
            $('subjectDialogKicker').hidden = !kicker;
            $('subjectDialogTitle').textContent = title;
            $('subjectDialogContext').textContent = context || '';
            $('subjectDialogBody').innerHTML = body;
            dialogEl.querySelector('.modal-dialog').classList.toggle('subject-dialog--wide', Boolean(wide));
            const footer = $('subjectDialogFooter');
            footer.innerHTML = '';
            buttons.forEach(spec => {
                const button = document.createElement('button');
                button.type = spec.submit ? 'submit' : 'button';
                button.className = spec.cls || 'button-muted';
                button.innerHTML = spec.html;
                if (spec.disabled) button.disabled = true;
                if (spec.click) button.addEventListener('click', spec.click);
                if (spec.disabled && spec.title) {   // a disabled button shows no tooltip of its own
                    const wrap = document.createElement('span');
                    wrap.className = 'subject-disabled-tip'; wrap.title = spec.title; wrap.tabIndex = 0; wrap.setAttribute('aria-label', spec.title);
                    wrap.appendChild(button); footer.appendChild(wrap);
                } else {
                    if (spec.title) button.title = spec.title;
                    footer.appendChild(button);
                }
            });
        }
        const closeButton = { html: 'Close', click: () => closeDialog() };
        function closeDialog() { state.dialog = null; dialog.close(); window.CSMSCIMF?.updateContext?.(); }
        $('subjectDialogX').addEventListener('click', closeDialog);
        $('subjectBackdrop').addEventListener('click', closeDialog);
        dialogEl.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            if (event.target.closest?.('.record-autocomplete') && !event.target.closest('.record-autocomplete').querySelector('.record-autocomplete-options')?.hidden) return;
            event.preventDefault(); event.stopPropagation(); closeDialog();
        }, true);
        const field = (label, control, cls) => '<label class="form-field ' + (cls || '') + '"><span>' + esc(label) + '</span>' + control + '</label>';
        const input = (name, value, extra) => '<input name="' + name + '" value="' + esc(value ?? '') + '" ' + (extra || '') + '/>';
        const fetchSubject = async id => (await ui.fetchJson(api, { action: 'get', id })).subject;

        // ---------- details ("Used in": BCP versions first, newest first; the CHED sample last, marked Reference) ----------
        const usedInRows = used => used.slice().sort((a, b) => Number(Boolean(a.reference)) - Number(Boolean(b.reference)) || Number(b.curriculum_version_id) - Number(a.curriculum_version_id) || Number(a.placement_id) - Number(b.placement_id));
        const builderHref = p => 'curriculum_builder.php?' + new URLSearchParams({ program_id: String(p.academic_program_id), curriculum_id: String(p.curriculum_id), version_id: String(p.curriculum_version_id), subject: String(p.subject_id) }).toString();
        function usedInHtml(subject) {
            const rows = usedInRows(subject.placements || []).map(p => Object.assign({}, p, { subject_id: subject.id }));
            const chips = '<span class="mapping-detail-chips usage-chips"><span>' + esc(num(subject.units)) + ' Units</span>' + statusChip(subject) + '</span>';
            const head = '<div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="subjectUsedTitle">Used in</h3><span class="csms-chip csms-chip--type usage-count" role="status">' + rows.length + '</span>' + chips + '</div>';
            if (!canBrowse) return '<section class="usage-section" aria-labelledby="subjectUsedTitle">' + head + '</section>';
            const term = p => yearInfo(p.year_level) + ' · ' + semesterInfo(p.semester);
            const body = rows.length
                ? '<div class="usage-scroll"><table class="csms-ctable usage-table subject-used-table" aria-labelledby="subjectUsedTitle"><thead><tr><th scope="col">Curriculum · Version</th><th scope="col">Year &amp; Semester</th><th scope="col" class="csms-ctable__center">Type</th><th scope="col" class="csms-ctable__center">Status</th><th scope="col" class="csms-ctable__action"><span class="sr-only">Open in Builder</span></th></tr></thead><tbody>' +
                    rows.map(p => '<tr>' +
                        '<td data-label="Curriculum · Version"><strong class="csms-code-cell">' + esc(p.curriculum_code) + '</strong> · ' + esc(p.version_label) + '<span class="csms-sub">' + esc(p.program_code) + '</span></td>' +
                        '<td data-label="Year & Semester">' + esc(term(p)) + '</td>' +
                        '<td data-label="Type" class="csms-ctable__center">' + ui.typeChip(p.is_required) + '</td>' +
                        '<td data-label="Status" class="csms-ctable__center">' + (p.reference ? '<span class="csms-chip csms-chip--reference" title="' + esc(USED_IN_REFERENCE_TIP) + '">Reference</span>' : ui.versionStatusChip(p)) + '</td>' +
                        '<td class="csms-ctable__action">' + (p.curriculum_id ? '<a class="button-muted subject-builder-link" href="' + esc(builderHref(p)) + '" title="Open in Builder" aria-label="Open ' + esc(p.curriculum_code + ' ' + p.version_label) + ' in Builder"><i class="fa-solid fa-table-list" aria-hidden="true"></i></a>' : '') + '</td></tr>').join('') +
                    '</tbody></table></div>'
                : '<p class="usage-empty">Not placed in any curriculum version you can see.</p>';
            return '<section class="usage-section" aria-labelledby="subjectUsedTitle">' + head + body + '</section>';
        }
        // Locked: name only the BCP versions that cause the lock (placed there and not editable; the CHED sample never locks).
        function lockNote(subject) {
            if (subject.editable !== false) return '';
            const seen = new Set(), names = [];
            const locking = usedInRows(subject.placements || []).filter(p => !p.reference && !p.version_editable);
            locking.forEach(p => { const name = p.curriculum_code + ' / ' + p.version_label; if (!seen.has(name)) { seen.add(name); names.push(name); } });
            const approved = locking.length && locking.every(p => p.review_status === 'approved');
            const text = subject.reason_code === 'protected_version' && names.length
                ? 'Locked: used in ' + (approved ? 'an approved version' : 'a version that cannot be edited') + ' (' + names.join('; ') + ').'
                : (subject.reason_text || 'Locked.');
            return '<p class="subject-lock" role="note"><i class="fa-solid fa-lock" aria-hidden="true"></i> ' + esc(text) + '</p>';
        }
        // Assigned programs / strands: every active assignment, each a link to that program's subjects.
        function assignedHtml(assigned) {
            if (assigned === null) return '';
            const chips = assigned.map(a => '<a class="csms-chip csms-chip--type" href="' + pageName + '?program=' + Number(a.academic_program_id) + '" title="' + esc(a.program_name) + '">' + esc(a.program_code) + '</a>').join('');
            return '<section class="usage-section subject-assigned-section" aria-labelledby="subjectAssignedTitle"><div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="subjectAssignedTitle">Assigned to programs / strands</h3><span class="csms-chip csms-chip--type usage-count" role="status">' + assigned.length + '</span></div>'
                + (assigned.length ? '<span class="subject-assigned-chips">' + chips + '</span>' : '<p class="usage-empty">Not assigned to any program or strand.</p>') + '</section>';
        }
        // program: { id, program_code } when opened from a program's table, else null (a link or the Unassigned list).
        async function openDetails(id, program) {
            state.program = program || null;
            try {
                const subject = await fetchSubject(id);
                let assigned = null;
                if (assignApi) { try { assigned = (await ui.fetchJson(assignApi, { action: 'usage', subject_id: id })).usage.assigned || []; } catch (error) { /* the section is left out */ } }
                state.dialog = { kind: 'details', subject };
                const locked = subject.editable === false, reason = locked ? (subject.reason_text || 'Locked.') : '', reference = Boolean(subject.record_source);
                const mine = program && assigned ? assigned.find(a => Number(a.academic_program_id) === Number(program.id)) : null;
                const buttons = [];
                if (!program && canUpdate && !reference && subject.status === 'active') buttons.push({ html: '<i class="fa-solid fa-box-archive" aria-hidden="true"></i> Archive', cls: 'button-danger', disabled: locked, title: reason, click: () => confirmArchive(subject) });
                if (mine && canAssign) buttons.push({ html: '<i class="fa-solid fa-link-slash" aria-hidden="true"></i> Unassign', cls: 'button-danger', disabled: locked, title: reason, click: event => unassign(subject, mine, event.currentTarget) });
                if (canUpdate && !reference) buttons.push({ html: '<i class="fa-solid fa-pen" aria-hidden="true"></i> Edit', cls: 'button-muted', disabled: locked, title: reason, click: () => openEdit(id, subject) });
                buttons.push(closeButton);
                const description = subject.description ? '<p class="subject-description">' + esc(subject.description) + '</p>' : '';
                setDialog(subject.subject_code, subject.subject_title, errorBox + lockNote(subject) + description + assignedHtml(assigned) + usedInHtml(subject), buttons, true, 'Subject');
                dialog.open();
                window.CSMSCIMF?.updateContext?.();
            } catch (error) { ui.showToast(friendly(error), 'error'); }
        }
        // Unassign from the program the dialog was opened from. The server refuses (409) while the subject is placed in one of its
        // curricula and says where; the button then stays disabled.
        async function unassign(subject, assignment, button) {
            ui.clearFormError(form);
            button.disabled = true;
            const data = new FormData(); data.set('action', 'remove'); data.set('id', assignment.assignment_id);
            try {
                const payload = await ui.postForm(assignApi, data);
                ui.showToast(payload.message || 'Subject unassigned.', 'updated');
                closeDialog();
                await onSaved({ kind: 'unassign', id: subject.id });
            } catch (error) {
                ui.showFormError(form, friendly(error));
                button.disabled = error.status === 409;
                const box = form.querySelector('.form-error'); if (box) { box.tabIndex = -1; box.focus(); }
            }
        }

        // Archive: refused by the server while the subject is used in a version that cannot be edited (the button is disabled then too).
        function confirmArchive(subject) {
            const footer = $('subjectDialogFooter');
            footer.innerHTML = '';
            const box = form.querySelector('.form-error');
            if (box) { box.hidden = false; box.textContent = 'Archive ' + subject.subject_code + '? It leaves the active list and can be restored from Settings > Archives.'; }
            [{ html: 'Cancel', click: () => openDetails(subject.id, state.program) }, { html: 'Archive subject', cls: 'button-danger', click: async () => {
                const data = new FormData(); data.set('action', 'archive'); data.set('id', subject.id);
                try { await ui.postForm(api, data); ui.showToast('Subject archived.', 'success'); closeDialog(); await onSaved({ kind: 'archive', id: subject.id }); }
                catch (error) { ui.showFormError(form, friendly(error)); }
            } }].forEach(spec => { const b = document.createElement('button'); b.type = 'button'; b.className = spec.cls || 'button-muted'; b.innerHTML = spec.html; b.addEventListener('click', spec.click); footer.appendChild(b); });
        }
        // ---------- New / Edit: the form ----------
        // "Assign to program / strand": chips. Fixed chips (the program the dialog was opened from, and on Edit the programs the subject is
        // already assigned to) cannot be removed here; unassigning is done from the program, where the placement guard applies.
        const programChip = (p, fixed) => '<span class="csms-chip csms-chip--type subject-program-chip" data-program="' + Number(p.id) + '" title="' + esc(p.program_name || '') + '">' + esc(p.program_code)
            + (fixed ? '' : ' <button type="button" class="subject-program-chip__remove" data-remove-program="' + Number(p.id) + '" aria-label="Remove ' + esc(p.program_code) + '"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>') + '</span>';
        function renderProgramChips() {
            const box = $('subjectProgramChips'); if (!box) return;
            box.innerHTML = state.fixed.map(p => programChip(p, true)).join('') + state.programs.map(p => programChip(p, false)).join('')
                || '<span class="subtle-text">Not assigned to any program or strand.</span>';
        }
        const assignHtml = () => !canAssign || state.assignMode === 'none' ? '' : field(state.assignMode === 'required' ? 'Assign to programs / strands' : 'Assign to program / strand (optional)',
            '<span class="subject-program-chips" id="subjectProgramChips" aria-live="polite"></span>' +
            '<span class="record-autocomplete"><input type="search" id="subjectProgramSearch" autocomplete="off" placeholder="Search program or strand code or name"/><input type="hidden" id="subjectProgramId"/>' +
            '<button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button><span class="record-autocomplete-options" id="subjectProgramOptions" role="listbox" hidden></span></span>' +
            '<small class="subject-level-hint">' + esc(LEVEL_HINT) + '</small>', 'is-full subject-assign-field');
        function formFields(subject) {
            return '<div class="subject-form-grid">' +
                field('Code', input('subject_code', subject?.subject_code, 'maxlength="60" required autocomplete="off"')) +
                field('Title', input('subject_title', subject?.subject_title, 'maxlength="255" required autocomplete="off"')) +
                field('Units', input('units', subject ? num(subject.units) : '', 'inputmode="decimal" required'), 'is-third') +
                field('Lecture units (optional)', input('lecture_units', subject?.lecture_units === null || subject?.lecture_units === undefined ? '' : num(subject.lecture_units), 'inputmode="decimal"'), 'is-third') +
                field('Laboratory units (optional)', input('laboratory_units', subject?.laboratory_units === null || subject?.laboratory_units === undefined ? '' : num(subject.laboratory_units), 'inputmode="decimal"'), 'is-third') +
                field('Description (optional)', '<textarea name="description" rows="2" maxlength="4000">' + esc(subject?.description || '') + '</textarea>', 'is-full') +
                field('Status', '<select class="csms-select" name="status"><option value="active"' + (!subject || subject.status === 'active' ? ' selected' : '') + '>Active</option><option value="inactive"' + (subject?.status === 'inactive' ? ' selected' : '') + '>Inactive</option></select>') +
                assignHtml() + '</div>';
        }
        function initProgramPicker() {
            if (!canAssign || !$('subjectProgramSearch')) return;
            renderProgramChips();
            const taken = id => state.fixed.concat(state.programs).some(p => Number(p.id) === Number(id));
            // After the first chip only the same level is offered; removing every removable chip frees it again (fixed chips keep it).
            const chosenLevel = () => (state.fixed.concat(state.programs).find(p => p.level) || {}).level || '';
            state.picker = ui.createAutocomplete({ input: $('subjectProgramSearch'), valueInput: $('subjectProgramId'), list: $('subjectProgramOptions'), minimumLength: 0, maxSuggestions: 6, showSuggestionsOnFocus: true,
                // available=1: active programs and strands only.
                search: async q => (await ui.fetchJson(assignApi, { action: 'search', type: 'program', search: q, available: '1' })).records
                    .filter(r => !taken(r.id) && (!chosenLevel() || (r.level || levelOf(r.program_type)) === chosenLevel())),
                getId: r => r.id, format: r => ({ label: r.program_code + ' — ' + r.program_name, code: r.program_code, title: r.program_name }),
                onSelect: r => { if (!taken(r.id)) state.programs.push({ id: Number(r.id), program_code: r.program_code, program_name: r.program_name, level: r.level || levelOf(r.program_type) }); renderProgramChips(); state.picker.clear(false); $('subjectProgramSearch').focus(); },
                onClear: () => {}, errorText: 'Programs could not be loaded.' });
            $('subjectProgramChips').addEventListener('click', event => {
                const b = event.target.closest('[data-remove-program]'); if (!b) return;
                state.programs = state.programs.filter(p => Number(p.id) !== Number(b.dataset.removeProgram)); renderProgramChips(); $('subjectProgramSearch').focus();
            });
        }
        // program: { id, program_code, program_name } when opened from inside a program (pre-filled, fixed chip; the subject is assigned to it).
        function openCreate(program) {
            if (!canCreate) return;
            state.fixed = program ? [program] : []; state.programs = [];
            state.assignMode = program ? 'none' : 'required';
            state.dialog = { kind: 'create', submit: () => submitForm('create', {}) };
            setDialog('New subject', program ? 'Created and assigned to ' + program.program_code : 'Created and assigned to the selected programs', errorBox + formFields(null), [{ html: 'Cancel', click: closeDialog }, { html: 'Create and assign', cls: 'primary-action-button', submit: true }]);
            dialog.open();
            initProgramPicker();
            form.elements.subject_code.focus();
        }
        async function openEdit(id, known) {
            try {
                const subject = known || await fetchSubject(id);
                if (subject.editable === false) { ui.showToast(subject.reason_text || 'This subject cannot be edited.', 'warning'); return openDetails(id, state.program); }
                state.programs = []; state.fixed = []; state.assignMode = 'optional';
                if (canAssign) {
                    try { state.fixed = ((await ui.fetchJson(assignApi, { action: 'usage', subject_id: id })).usage.assigned || []).map(a => ({ id: Number(a.academic_program_id), program_code: a.program_code, program_name: a.program_name, level: levelOf(a.program_type) })); }
                    catch (error) { /* the chips start empty; the server still skips pairs already assigned */ }
                }
                state.dialog = { kind: 'edit', subject, submit: () => submitForm('update', { id: subject.id }) };
                setDialog('Edit subject', subject.subject_code, errorBox + formFields(subject), [{ html: 'Cancel', click: () => openDetails(id, state.program) }, { html: 'Save subject', cls: 'primary-action-button', submit: true }]);
                dialog.open();
                initProgramPicker();
                form.elements.subject_code.focus();
            } catch (error) { ui.showToast(friendly(error), 'error'); }
        }
        async function submitForm(action, extra) {
            ui.clearFormError(form);
            const data = new FormData();
            ['subject_code', 'subject_title', 'units', 'lecture_units', 'laboratory_units', 'description', 'status'].forEach(name => { const el = form.elements.namedItem(name); data.set(name, el.value.trim?.() ?? el.value); });
            data.set('action', action);
            Object.entries(extra || {}).forEach(([k, v]) => data.set(k, v));
            // New ones and, on create from a program, that program. Pairs already assigned are skipped by the server.
            const programIds = (action === 'create' ? state.fixed : []).concat(state.programs).map(p => Number(p.id));
            if (action === 'create' && state.assignMode === 'required') {
                if (!programIds.length) { ui.showFormError(form, 'Choose at least one program or strand.'); $('subjectProgramSearch')?.focus(); return; }
                data.set('require_programs', '1');   // the server refuses an empty list too
            }
            if (canAssign && programIds.length) data.set('program_ids', JSON.stringify(programIds));
            const submit = $('subjectDialogFooter').querySelector('[type="submit"]');
            if (submit) submit.disabled = true;
            try {
                const payload = await ui.postForm(api, data);
                ui.showToast(payload.message || (action === 'create' ? 'Subject created.' : 'Subject saved.'), 'success');
                closeDialog();
                await onSaved({ kind: action, subject: payload.subject, assigned: payload.assigned || 0 });
            } catch (error) { ui.showFormError(form, friendly(error)); }
            finally { if (submit) submit.disabled = false; }
        }
        form.addEventListener('submit', event => { event.preventDefault(); state.dialog?.submit?.(); });

        return { openCreate, openEdit, openDetails, current: () => state.dialog, statusChip };
    }

    // Toolbar dropdowns with counts: "College (15)". An option keeps its plain text in data-label; value "" counts as "all".
    const optionCounts = (select, counts) => [...select.options].forEach(o => { const n = counts[o.value || 'all']; if (n !== undefined) o.textContent = `${o.dataset.label} (${n})`; });
    // The assign dialog (#assignModal), both directions: view 'program' picks subjects for a program, view 'subject' picks programs for
    // a subject. One server action (assign), the server's own checks. open({ view, id, context }).
    function assignDialog(api, onDone) {
        const form = $('assignForm');
        if (!form) return null;
        const modal = ui.createModal($('assignModal'));
        let target = null, selected = [];
        const TEXT = {
            program: { title: 'Assign existing subject', search: 'Search subjects', placeholder: 'Search by code or title', type: 'subject', code: 'subject_code', name: 'subject_title', noun: 'subjects',
                help: 'Inactive, archived and reference-only CHED subjects, and subjects already assigned to this program, are not listed.' },
            subject: { title: 'Assign to program', search: 'Search programs and strands', placeholder: 'Search by code or name', type: 'program', code: 'program_code', name: 'program_name', noun: 'programs',
                help: 'Inactive programs and programs that already have this subject are not listed.' }
        };
        const text = () => TEXT[target.view];
        function renderSelected() {
            $('selectedTitle').textContent = `Selected (${selected.length})`;
            $('selectedRecords').innerHTML = selected.map((r, i) => `<li><span><strong class="csms-code-cell">${esc(r[text().code])}</strong> — ${esc(r[text().name])}</span><button type="button" class="row-action-button" data-remove-selected="${i}">Remove</button></li>`).join('') || `<li class="subtle-text">No ${text().noun} selected.</li>`;
            form.querySelector('[type="submit"]').disabled = selected.length === 0;
        }
        const taken = r => selected.some(x => Number(x.id) === Number(r.id));
        const picker = ui.createAutocomplete({ input: $('assignSearch'), valueInput: $('assignId'), list: $('assignOptions'), minimumLength: 0, maxSuggestions: 3, showSuggestionsOnFocus: true,
            // available=1: the server returns only records that can be assigned and are not yet assigned.
            search: async q => (await ui.fetchJson(api, { action: 'search', type: text().type, search: q, context_type: target.view, context_id: target.id, available: '1' })).records.filter(r => !taken(r)),
            getId: r => r.id, format: r => ({ label: `${r[text().code]} — ${r[text().name]}`, code: r[text().code], title: r[text().name], meta: r.units === undefined ? '' : `${r.units} units` }),
            onSelect: r => { if (!taken(r)) selected.push(r); renderSelected(); picker.clear(false); $('assignSearch').focus(); },
            onClear: () => {}, errorText: 'Matching records could not be loaded.' });
        $('selectedRecords').addEventListener('click', e => {
            const b = e.target.closest('[data-remove-selected]'); if (!b) return;
            selected.splice(Number(b.dataset.removeSelected), 1); renderSelected();
        });
        form.addEventListener('submit', async e => {
            e.preventDefault();
            const button = form.querySelector('[type="submit"]'); button.disabled = true;
            const data = new FormData();
            data.set('action', 'assign'); data.set('view', target.view); data.set('context_id', target.id); data.set('record_ids', JSON.stringify(selected.map(r => Number(r.id))));
            try { const result = await ui.postForm(api, data); modal.close(); ui.showToast(result.message, 'success'); await onDone(); }
            catch (error) { ui.showFormError(form, error.message || 'The records could not be assigned.'); button.disabled = false; }
        });
        return {
            open(next) {
                target = next; selected = []; ui.clearFormError(form);
                $('assignModalTitle').textContent = text().title; $('assignSearchLabel').textContent = text().search;
                $('assignHelp').textContent = text().help; $('assignModalContext').textContent = target.context;
                picker.clear(false); $('assignSearch').placeholder = text().placeholder; $('assignSearch').value = ''; $('assignId').value = '';
                renderSelected(); modal.open(); $('assignSearch').focus();
            }
        };
    }
    window.CSMSSubjectForm = { create, statusChip, chipList, referenceChip, optionCounts, assignDialog };
}());
