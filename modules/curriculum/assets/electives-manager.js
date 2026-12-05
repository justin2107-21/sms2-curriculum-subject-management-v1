(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const root = $('electivesWorkspace');
    if (!root || !window.CurriculumUI) return;
    const ui = window.CurriculumUI, esc = ui.escapeHtml, api = root.dataset.groupApi;
    const canManage = root.dataset.canManageElectives === '1';
    // Validation Review: one definition of the checks, computed here from the workspace (groups, members, placements).
    const meta = {
        empty: ['Empty group', 'A group with no subject in its pool'],
        small: ['Pool smaller than required', 'Fewer subjects in the pool than the group asks students to choose (by subject count)'],
        shared: ['Same subject in two groups', 'A subject in the pool of more than one active group; the schema allows it, so check it is intended'],
        inactive: ['Inactive subject in a pool', 'A pool subject whose status in Subject Master is not active'],
        noplacement: ['Group has no placement', 'A group with no year or semester, or no subject placed in that term'],
        mismatch: ['Pool subject placed in a different term', 'A pool subject whose placement in the Builder differs from the group\'s term']
    };
    const state = {data:null, request:0, tab:'groups', selected:null, edit:null, members:[], busy:false, lockKey:'', tried:false};
    window.CSMSPageCIMFContext = () => ({academic_program_id:$('programId').value,curriculum_id:$('curriculumId').value,curriculum_version_id:$('versionId').value,group_id:state.selected?.id || state.selected || ''});
    const view = ui.createModal($('viewGroupModal')), editor = ui.createModal($('groupFormModal')), archive = ui.createModal($('archiveGroupModal'));
    const form = $('groupForm');
    const warnModal = ui.createModal($('warnGroupModal'));
    // Lock: the selected version's one status, reported by the context bar ('csms:context-version-state', as the access chip reads it).
    // Elective groups change only on a Draft or Returned version; the server refuses the rest (CurriculumVersionEditPolicy).
    const LOCKED = { in_review: 'In review', approved: 'Approved', archived: 'Archived', reference: 'Reference', ched_reference: 'Reference' };
    const lockText = () => { const label = state.data?.reference ? 'Reference' : LOCKED[state.lockKey] || ''; return label ? 'Locked: ' + label + '. Elective groups can only change on a Draft or Returned version.' : ''; };
    document.addEventListener('csms:context-version-state', event => { state.lockKey = String(event.detail?.key || ''); applyLock(); });
    // A disabled button shows no tooltip of its own: the span around it carries the lock text.
    function lockButton(id, locked, text) { const b = $(id); if (!b) return; b.disabled = locked; const wrap = b.parentElement; if (wrap?.classList?.contains('elective-lock-tip')) { wrap.title = locked ? text : ''; if (locked && text) { wrap.tabIndex = 0; wrap.setAttribute('aria-label', text); } else { wrap.removeAttribute?.('tabindex'); wrap.removeAttribute?.('aria-label'); } } }
    function applyLock() {
        const text = lockText();
        lockButton('createElectiveGroupButton', !state.data || Boolean(text), text);
        if (state.selected && !$('viewGroupModal').hidden) { const locked = Boolean(text); lockButton('viewEdit', locked, text); lockButton('viewArchive', locked, text); }
    }
    const groupById = id => state.data?.groups.find(item => Number(item.id) === Number(id));
    const context = () => ({program_id:$('programId').value,curriculum_id:$('curriculumId').value,curriculum_version_id:$('versionId').value});
    const link = (page, subject) => page + '?' + new URLSearchParams({...context(),version_id:$('versionId').value,...(subject ? {subject_id:subject} : {})});
    const option = (value, label) => '<option value="'+esc(value)+'">'+esc(label ?? value)+'</option>';
    const yearText = v => window.CurriculumPlacementView?.yearLabel ? window.CurriculumPlacementView.yearLabel(v) : v;
    const stateBox = (title, text, icon = 'fa-bullseye') => { $('electiveState').innerHTML = '<i class="fa-solid ' + icon + '" aria-hidden="true"></i><strong>' + esc(title) + '</strong>' + (text ? '<span>' + esc(text) + '</span>' : ''); };
    const plural = (n, one, many) => '<strong>' + n + '</strong> ' + (n === 1 ? one : many);
    const unitsOf = members => Math.round(members.reduce((sum, m) => sum + Number(m.units || 0) * 100, 0)) / 100;
    const statusChip = status => '<span class="csms-chip csms-chip--' + esc(status) + '">' + esc(String(status).charAt(0).toUpperCase() + String(status).slice(1)) + '</span>';
    // Type is shown only when the workspace carries it (a later slice adds the column); an unset type reads "Type not set", never a guess.
    const typeNames = { professional: 'Professional Elective', ge: 'GE Elective', mandatory: 'Mandatory Elective', free: 'Free Elective' };
    const typeChip = g => typeNames[g.elective_type] ? '<span class="csms-chip csms-chip--type">' + esc(typeNames[g.elective_type]) + '</span>' : '<span class="csms-chip csms-chip--type-unset">Type not set</span>';
    const placement = s => [s.year_level || 'Unset year',s.semester || 'Unset semester'].join(' / ');
    const cascade = ui.createCascadingAutocomplete({levels:['program','curriculum','version'].map((key,index) => ({
        input:$(key+'Search'),valueInput:$(key+'Id'),list:$(key+'Options'),minimumLength:0,showSuggestionsOnFocus:true,showSuggestionsOnEnable:true,
        placeholder:index === 0 ? 'Search program code or name' : 'Search '+key,disabledPlaceholder:index === 1 ? 'Choose program first' : 'Choose curriculum first',
        search:async query => (await ui.fetchJson(api,{action:'context_options',level:key,...context(),search:query})).options,
        format:item => ({label:[item.code,item.title].filter(Boolean).join(' — '),code:item.code,title:item.title || ''})
    })),onChange:() => {
        state.request++; state.data=null; state.selected=null;
        view?.close(); editor?.close(); archive?.close(); warnModal.close();
        ['groupSearch','yearFilter','termFilter','statusFilter'].forEach(id => { $(id).value=''; });
        applyLock();
        render();
        if (cascade.hasSelection()) load();
    }});
    async function load() {
        const ticket=++state.request, version=$('versionId').value;
        $('electiveState').hidden=false; stateBox('Loading elective groups…','','fa-spinner');
        $('groupsPanel').hidden=true; $('reviewPanel').hidden=true;
        try {
            const data=await ui.fetchJson(api,{action:'workspace',...context()});
            if (ticket!==state.request) return;
            state.data=data;
            $('yearFilter').innerHTML=option('','All Years')+data.years.map(v=>option(v,yearText(v))).join('');
            $('termFilter').innerHTML=option('','All Semesters')+data.terms.map(v=>option(v)).join('');
            applyLock();
            render();
        } catch(error) {
            if(ticket!==state.request) return;
            state.data=null; $('electiveState').hidden=false; stateBox(error.message,'','fa-triangle-exclamation');
            applyLock();
            window.CSMSContextLoading?.contentFailed();
        } finally {
            if (ticket===state.request) window.CSMSContextLoading?.contentLoaded(version);
        }
    }
    function setTab(tab) {
        state.tab=tab;
        ['groups','review'].forEach(key=>{ const active=key===tab; $(key+'Tab').setAttribute('aria-selected',String(active));$(key+'Tab').tabIndex=active?0:-1; });
        render();
    }
    // Groups by Year / Semester; a group with no term goes last. The warning icon opens that group's issues.
    function checkData() {
        const groups = state.data.groups.filter(g => g.status !== 'archived'), active = groups.filter(g => g.status === 'active'), out = { empty: [], small: [], shared: [], inactive: [], noplacement: [], mismatch: [] };
        const placed = new Set((state.data.placements || []).map(p => p.year_level + '\u0000' + p.semester));
        groups.forEach(g => {
            const n = g.members.length, term = g.year_level && g.semester;
            if (!n) out.empty.push({ g, detail: 'No subject in the pool.' });
            else if (n < Number(g.required_selections)) out.small.push({ g, detail: 'Pool has ' + n + (n === 1 ? ' subject' : ' subjects') + ' but students choose ' + Number(g.required_selections) + '.' });
            if (!term) out.noplacement.push({ g, detail: 'The group has no year or semester.' });
            else if (!placed.has(g.year_level + '\u0000' + g.semester)) out.noplacement.push({ g, detail: 'No subject is placed in ' + placement(g) + ' in this version.' });
            g.members.forEach(m => {
                if (term && (m.year_level !== g.year_level || m.semester !== g.semester)) out.mismatch.push({ g, m, detail: (m.subject_code || 'Subject') + ' is placed in ' + placement(m) + ', the group is in ' + placement(g) + '.' });
            });
        });
        active.forEach(g => g.members.forEach(m => { if (m.subject_status && m.subject_status !== 'active') out.inactive.push({ g, m, detail: 'Status: ' + m.subject_status + '.' }); }));
        const bySubject = new Map();
        active.forEach(g => g.members.forEach(m => { const k = Number(m.subject_id); if (!bySubject.has(k)) bySubject.set(k, { m, groups: [] }); bySubject.get(k).groups.push(g); }));
        bySubject.forEach(v => { if (v.groups.length > 1) out.shared.push({ m: v.m, groups: v.groups, g: v.groups[0], detail: v.groups.map(x => x.group_name).join(', ') }); });
        return out;
    }
    // Issues for one group, from the same checks as the Review tab.
    function issuesFor(g) {
        const data = checkData(), list = [];
        Object.entries(data).forEach(([key, rows]) => rows.forEach(r => { if (Number(r.g.id) === Number(g.id) || (r.groups || []).some(x => Number(x.id) === Number(g.id))) list.push({ kind: meta[key][0], text: r.detail }); }));
        return list;
    }
    // Groups in the Curriculum Builder's year blocks (CurriculumPlacementView.renderYears): per year 1st and 2nd Semester side by side
    // (stacked below 1100px), any other term full width below; a group with no term goes last. Row click (or Enter / Space) opens the group.
    const groupStatusChip = status => status === 'active' ? '<span class="csms-chip csms-chip--approved">Active</span>' : status === 'archived' ? '<span class="csms-chip csms-chip--archived">Archived</span>' : '<span class="csms-chip csms-chip--inactive">Inactive</span>';
    const poolText = members => members.length + (members.length === 1 ? ' subject' : ' subjects') + ' · ' + ui.formatUnits(unitsOf(members)) + ' units';
    function groupTable(groups) {
        return '<div class="csms-table-scroll"><table class="csms-ctable csms-ctable--plan elective-table"><colgroup><col><col class="elective-col-required"><col class="elective-col-pool"><col class="elective-col-status"></colgroup><thead><tr><th scope="col">Group</th><th scope="col">Required</th><th scope="col">Pool</th><th scope="col" class="csms-ctable__center">Status</th></tr></thead><tbody>'
            + groups.map(g => {
                const id = Number(g.id), issues = issuesFor(g);
                return '<tr class="csms-row-click" tabindex="0" data-row="' + id + '" aria-haspopup="dialog" aria-label="Open ' + esc(g.group_name) + '">'
                    + '<td class="csms-ctable__code"><a class="csms-code-cell elective-group-link" href="#" tabindex="-1">' + esc(g.group_name) + '</a>'
                    + (issues.length ? ' <button type="button" class="csms-warn elective-warn" data-warn="' + id + '" aria-label="' + issues.length + (issues.length === 1 ? ' issue' : ' issues') + ' for ' + esc(g.group_name) + '" title="' + issues.length + (issues.length === 1 ? ' issue' : ' issues') + '"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i></button>' : '') + '</td>'
                    + '<td>Choose ' + Number(g.required_selections) + '</td><td>' + esc(poolText(g.members)) + '</td><td class="csms-ctable__center">' + groupStatusChip(g.status) + '</td></tr>';
            }).join('') + '</tbody></table></div>';
    }
    function groupTables(groups, narrowed) {
        const view = window.CurriculumPlacementView;
        const count = n => n + (n === 1 ? ' group' : ' groups');
        // The shared grouping sorts by subject_code: the group name stands in for it.
        const rows = groups.map(g => ({ id: g.id, year_level: g.year_level ? view.yearLabel(g.year_level) : '', semester: g.semester || '', subject_code: g.group_name, units: 0, __g: g }));
        const termCard = (year, yearName, name, term, extraClass) => '<article class="csms-term builder-term' + extraClass + '"><header><strong><span class="sr-only">' + esc(yearName) + ' · </span>' + esc(name || 'Semester not specified') + '</strong>'
            + '<span class="csms-term__count">' + (term ? count(term.rows.length) : '') + '</span></header>' + (term ? groupTable(term.rows.map(r => r.__g)) : '<p class="builder-term__empty">No elective groups</p>') + '</article>';
        const grouped = view.group(rows);
        // A group with no year goes last.
        const years = [...grouped.years.entries()].sort((a, b) => (a[0] === '') - (b[0] === ''));
        grouped.years = new Map(years);
        return '<div class="csms-plan elective-plan">' + view.renderYears(grouped, termCard, n => count(n), { emptySlots: !narrowed }) + '</div>';
    }
    function openWarn(g) {
        const issues = issuesFor(g); state.selected = g;
        $('warnGroupTitle').textContent = g.group_name + ' \u00b7 ' + issues.length + (issues.length === 1 ? ' issue' : ' issues');
        $('warnGroupBody').innerHTML = issues.map(i => '<div class="elective-issue-item"><strong>' + esc(i.kind) + '</strong><p>' + esc(i.text) + '</p></div>').join('') || '<p class="elective-muted">No issues.</p>';
        if ($('warnGroupEdit')) $('warnGroupEdit').hidden = g.status === 'archived';
        warnModal.open();
    }
    // Empty states: a filter or search is active -> "No groups match"; otherwise the version simply has no (visible) groups.
    const filtersActive = () => !!($('groupSearch').value.trim() || $('yearFilter').value || $('termFilter').value || $('statusFilter').value);
    // The CHED reference defines no elective groups; the courses its list prints as electives are shown as printed, read-only.
    // Search and Year / Semester narrow the printed rows (an unplaced course shows only with both on "All"); the status filter does not apply to them.
    function referenceRows(all) {
        const year = $('yearFilter').value, term = $('termFilter').value;
        const found = new Set(ui.searchRecords(all, $('groupSearch').value, c => [c.subject_code, c.subject_title]));
        return all.filter(c => found.has(c) && ((!year && !term) || (!!(c.year_level && c.semester) && (!year || c.year_level === year) && (!term || c.semester === term))));
    }
    const countText = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
    function referenceBlock(all, shown) {
        const note = '<p class="elective-reference__note" role="status" id="referenceNoGroups">No elective pool or "choose N" rule is printed in the CHED sample. Nothing is invented here.</p>';
        if (!all.length) return '<div class="elective-reference">' + note + '</div>';
        const units = unitsOf(shown);
        const rows = shown.map(c => '<tr><td class="csms-ctable__code csms-code-cell">' + esc(c.subject_code) + '</td><td>' + esc(c.subject_title) + '</td><td class="csms-ctable__num">' + esc(ui.formatUnits(c.units)) + '</td><td>' + (c.year_level && c.semester ? esc(c.year_level + ' / ' + c.semester) : '<span class="elective-muted">Not placed in the printed curriculum</span>') + '</td></tr>').join('');
        return '<div class="elective-reference">' + note
            + '<div class="csms-term" id="referenceElectives"><header><span class="elective-reference__title"><strong>Recommended Electives</strong><span class="csms-chip csms-chip--reference">Reference - CHED CMO 25, p. 18</span></span><span class="csms-term__count">' + countText(shown.length, 'course') + ' · ' + esc(ui.formatUnits(units)) + (units === 1 ? ' unit' : ' units') + '</span></header>'
            + '<div class="csms-table-scroll"><table class="csms-ctable elective-reference__table"><thead><tr><th class="csms-ctable__code" scope="col">Code</th><th scope="col">Subject</th><th class="csms-ctable__num" scope="col">Units</th><th class="elective-reference__placement" scope="col">Placement as printed</th></tr></thead><tbody>' + (rows || '<tr><td colspan="4" class="csms-ctable__muted">No courses match</td></tr>') + '</tbody></table></div>'
            + '<p class="elective-reference__source" id="referenceElectivesSource">Listed as "Recommended Electives" in the CHED CMO 25 course list (printed p. 18). The program of study (pp. 20-21) marks only some of them as electives.</p></div></div>';
    }
    function emptyGroups() {
        if (filtersActive() && state.data.groups.length) return '<div class="csms-empty"><i class="fa-solid fa-filter" aria-hidden="true"></i><strong>No groups match these filters</strong><button type="button" class="secondary-action-button" data-clear-filters>Clear filters</button></div>';
        return '<div class="csms-empty"><i class="fa-solid fa-layer-group" aria-hidden="true"></i><strong>No elective groups yet</strong><span>An elective group lets a curriculum require N subjects from a pool in one term.</span>'+(canManage?'<button type="button" class="primary-action-button" data-create-group>Create Elective Group</button>':'<span>Ask someone who can manage electives to create one.</span>')+'</div>';
    }
    const reviewUi = window.CsmsReview.create($('reviewChecks'), { esc, layout: 'tiles', onAction: (action, id) => { const g = groupById(id); if (!g) return; if (action === 'edit' && g.status !== 'archived') openEdit(g); else openView(g); } });
    const groupAction = (g, label) => '<button type="button" class="csms-link" data-review-action="' + (canManage && g.status !== 'archived' ? 'edit' : 'view') + '" data-review-id="' + Number(g.id) + '">' + (canManage && g.status !== 'archived' ? 'Edit' : 'View') + ' group<span class="sr-only"> ' + esc(g.group_name) + '</span></button>';
    function renderReview() {
        const data = checkData(), builder = ' <a class="csms-link" href="' + esc(link('curriculum_builder.php')) + '">Open in Builder</a>';
        const groupCol = { header: 'Group', code: true, cell: r => esc(r.g.group_name) }, subjectCol = { header: 'Subject', cell: r => esc((r.m.subject_code || '') + ' ' + (r.m.subject_title || '')) }, detailCol = { header: 'Detail', cell: r => esc(r.detail) };
        const defs = {
            empty: { columns: [groupCol, detailCol], actions: r => groupAction(r.g) },
            small: { columns: [groupCol, detailCol], actions: r => groupAction(r.g) },
            shared: { severity: 'warning', columns: [subjectCol, { header: 'In groups', cell: r => esc(r.detail) }], actions: r => r.groups.map(x => groupAction(x)).join(' ') },
            inactive: { columns: [groupCol, subjectCol, detailCol], actions: r => groupAction(r.g) },
            noplacement: { columns: [groupCol, detailCol], actions: r => groupAction(r.g) + builder },
            mismatch: { columns: [groupCol, subjectCol, detailCol], actions: r => groupAction(r.g) + builder }
        };
        const checks = Object.keys(meta).map(key => ({ key, label: meta[key][0], hint: meta[key][1], rows: data[key], ...defs[key] }));
        reviewUi.render([{ title: 'Checks', note: 'Selected version only; archived groups are not checked.', checks }]);
        const hasGroups = state.data.groups.some(g => g.status !== 'archived');
        // The summary line says "All n checks passed"; a version with no groups also says why there is nothing to check.
        $('reviewResult').innerHTML = hasGroups ? '' : '<div class="csms-empty"><i class="fa-solid fa-layer-group" aria-hidden="true"></i><strong>No elective groups to check</strong><span>Validation Review checks the groups of the selected version. This version has no active or inactive elective groups yet.</span></div>';
    }
    function render() {
        const ready=!!state.data;
        $('electiveState').hidden=ready;
        $('groupsPanel').hidden=!ready || state.tab!=='groups'; $('reviewPanel').hidden=!ready || state.tab!=='review';
        if(!ready) {
            $('groupCards').innerHTML=''; $('reviewChecks').innerHTML=''; $('reviewResult').innerHTML='';
            stateBox('Select a Program, Curriculum, and Version','Select context to view elective groups.');
            $('groupSummary').innerHTML='';
            return;
        }
        const groups=ui.searchRecords(state.data.groups,$('groupSearch').value,g=>[g.group_name,...g.members.flatMap(m=>[m.subject_code,m.subject_title])]).filter(g=> (!$('yearFilter').value || g.year_level===$('yearFilter').value) && (!$('termFilter').value || g.semester===$('termFilter').value) && (!$('statusFilter').value ? g.status!=='archived' : g.status===$('statusFilter').value));
        const pools=new Set(groups.flatMap(g=>g.members.map(m=>Number(m.subject_id))));
        $('groupSummary').innerHTML=plural(groups.length,'group','groups')+' · '+plural(pools.size,'pool subject','pool subjects');
        if (state.data.reference) {
            const all=state.data.reference.printed_electives || [], shown=referenceRows(all);
            $('groupSummary').textContent=countText(all.length?1:0,'reference group')+' · '+(shown.length<all.length?shown.length+' of '+countText(all.length,'course'):countText(all.length,'course'));
            $('groupCards').innerHTML=referenceBlock(all,shown);
            $('reviewChecks').innerHTML=''; $('reviewResult').innerHTML='<div class="csms-reference-empty">The review checks apply to BCP elective groups only.</div>';
            return;
        }
        $('groupCards').innerHTML=groups.length?groupTables(groups,filtersActive()):emptyGroups();
        renderReview();
    }
    const termLine = g => (window.CurriculumPlacementView.isUnfixed(g) ? window.CurriculumPlacementView.NO_TERM : [yearText(g.year_level), g.semester].join(' · '));
    const subjectChip = m => ui.subjectReferenceChip(m) || (m.subject_status === 'active' ? '<span class="csms-chip csms-chip--approved">Active</span>' : m.subject_status ? '<span class="csms-chip csms-chip--inactive">Inactive</span>' : '—');
    function openView(g) {
        state.selected=g; $('viewGroupTitle').textContent=g.group_name; $('viewGroupContext').textContent=termLine(g);
        const members=g.members, n=members.length;
        const chips='<span class="mapping-detail-chips usage-chips">'+groupStatusChip(g.status)+'<span class="csms-chip csms-chip--type">Choose '+Number(g.required_selections)+' of '+n+'</span></span>';
        const head='<div class="usage-section__head"><h3 class="csms-modal-heading mapping-detail-section" id="viewPoolTitle">Subject pool</h3><span class="csms-chip csms-chip--type usage-count" role="status">'+n+'</span>'+chips+'</div>';
        const table=n?'<div class="usage-scroll"><table class="csms-ctable usage-table elective-pool" aria-labelledby="viewPoolTitle"><thead><tr><th class="csms-ctable__code" scope="col">Code</th><th scope="col">Subject</th><th class="csms-ctable__num" scope="col">Units</th><th class="csms-ctable__center" scope="col">Status</th></tr></thead><tbody>'+
            members.map(m=>'<tr><td class="csms-ctable__code">'+(m.subject_id?'<a class="csms-code-cell" href="subjects.php?subject_id='+Number(m.subject_id)+'">'+esc(m.subject_code||'Missing subject')+'</a>':'<strong class="csms-code-cell">'+esc(m.subject_code||'Missing subject')+'</strong>')+'</td><td>'+esc(m.subject_title||'')+'</td><td class="csms-ctable__num">'+esc(ui.formatUnits(m.units))+'</td><td class="csms-ctable__center">'+subjectChip(m)+'</td></tr>').join('')+'</tbody></table></div>'
            :'<p class="usage-empty">No subjects in this pool.</p>';
        const warning=n>=2 && Number(g.required_selections)===n?'<p class="elective-rule-warning">All available subjects are currently required. This group does not provide an alternative choice.</p>':'';
        $('viewGroupBody').innerHTML=(('elective_type' in g)?'<p class="elective-meta">'+typeChip(g)+'</p>':'')+'<section class="usage-section" aria-labelledby="viewPoolTitle">'+head+warning+table+'</section>';
        const archived=g.status==='archived';
        if($('viewArchiveWrap')) $('viewArchiveWrap').hidden=archived;
        if($('viewEditWrap')) $('viewEditWrap').hidden=archived;
        view.open(); applyLock();
    }
    function openEdit(g=null) {
        if(!canManage || !state.data || state.busy || g?.status==='archived' || lockText()) return;
        view.close(); state.edit=g; state.tried=false; state.members=g?g.members.map(s=>({...s})):[];
        form.reset(); ui.clearFormError(form);
        $('groupFormTitle').textContent=g?'Edit Elective Group':'Create Elective Group';
        form.elements.year_level.innerHTML=option('','Select year level')+[...new Set([...state.data.years,...(g?.year_level?[g.year_level]:[])])].map(v=>option(v)).join('');
        form.elements.semester.innerHTML=option('','Select year level first');
        form.elements.status.innerHTML=option('active','Active')+option('inactive','Inactive')+(g?.status==='archived'?option('archived','Archived'):'');
        if(g) ['group_name','year_level','semester','required_selections','status'].forEach(key=>{ form.elements[key].value=g[key] ?? ''; });
        updateTermOptions(g?.semester || '');
        subjectAutocomplete.clear(false); renderMembers(); editor.open();
    }
    function updateTermOptions(previous='') {
        const year=form.elements.year_level.value;
        const terms=state.data?.terms_by_year?.[year] || (state.data?.placements || []).filter(p=>p.year_level===year).map(p=>p.semester);
        form.elements.semester.innerHTML=option('',year?'Select semester':'Select year level first')+[...new Set(terms.filter(Boolean))].map(v=>option(v)).join('');
        if(terms.includes(previous)) form.elements.semester.value=previous;
    }
    // Inline checks: Subjects to choose is 1 to the pool size; the pool has at least two subjects. Save stays disabled until both hold
    // (and no pool subject is placed in another term). The pool error shows once a subject is added or Save was tried.
    function poolProblems() {
        const size=state.members.length, raw=String(form.elements.required_selections.value).trim(), wanted=Number(raw);
        return {
            required: !raw || !Number.isInteger(wanted) || wanted<1 ? 'Enter a whole number of 1 or more.' : size>=1 && wanted>size ? 'Cannot be more than the ' + size + (size===1?' subject':' subjects') + ' in the pool.' : '',
            pool: size<2 ? (size ? 'Add at least one more subject: a group needs two or more.' : 'Add at least two subjects to the pool.') : ''
        };
    }
    function showFieldError(id, text) { const box=$(id); if(!box) return; box.textContent=text; box.hidden=!text; }
    function renderMembers() {
        $('subjectSearch').disabled=!form.elements.year_level.value || !form.elements.semester.value;
        const size=state.members.length, wanted=Number(form.elements.required_selections.value), units=ui.formatUnits(unitsOf(state.members));
        $('poolCount').textContent=String(size);
        // One table: Code, Subject, Units and a remove button per row.
        $('selectedSubjects').innerHTML=size?'<div class="usage-scroll"><table class="csms-ctable usage-table elective-pool" aria-label="Subjects in the pool"><thead><tr><th class="csms-ctable__code" scope="col">Code</th><th scope="col">Subject</th><th class="csms-ctable__num" scope="col">Units</th><th class="csms-ctable__action" scope="col"><span class="sr-only">Remove</span></th></tr></thead><tbody>'+
            state.members.map(s=>'<tr><td class="csms-ctable__code"><strong class="csms-code-cell">'+esc(s.subject_code||'')+'</strong></td><td>'+esc(s.subject_title||'')+'</td><td class="csms-ctable__num">'+esc(ui.formatUnits(s.units))+'</td><td class="csms-ctable__action"><button type="button" class="csms-rowmenu elective-remove" data-remove="'+Number(s.subject_id)+'" aria-label="Remove '+esc(s.subject_code||'subject')+' from the pool" title="Remove"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></td></tr>').join('')+'</tbody></table></div>':'';
        $('poolSummary').textContent=size?'Students choose '+(Number.isFinite(wanted)?wanted:0)+' of '+size+' subjects · '+size+(size===1?' subject':' subjects')+' · '+units+' units':'';
        $('poolSummary').hidden=!size;
        form.elements.required_selections.max=String(Math.max(1,size));
        const problems=poolProblems();
        showFieldError('requiredError', problems.required);
        form.elements.required_selections.setAttribute('aria-invalid', problems.required ? 'true' : 'false');
        showFieldError('poolError', (size>0 || state.tried) ? problems.pool : '');
        $('allRequiredWarning').hidden=size<2 || wanted!==size;
        const year=form.elements.year_level.value,term=form.elements.semester.value;
        const mismatch=state.members.find(s=>s.year_level!==year || s.semester!==term || !s.year_level || !s.semester);
        $('placementWarning').hidden=!mismatch || !year || !term;
        if(mismatch) {
            $('placementWarningText').textContent=(mismatch.subject_code || 'Subject')+' is currently placed in '+placement(mismatch)+' but this elective group is configured for '+year+' / '+term+'.';
            $('mappingLink').href=link('curriculum_builder.php');
        }
        $('groupFormSave').disabled=!!mismatch || Boolean(problems.required || problems.pool);
    }    const subjectAutocomplete=ui.createAutocomplete({input:$('subjectSearch'),valueInput:$('subjectId'),list:$('subjectOptions'),minimumLength:0,showSuggestionsOnFocus:true,maxSuggestions:5,noResultsText:'No matching subjects found.',
        search:async query=>ui.searchRecords((state.data?.placements || []).filter(s=>s.subject_status==='active' && s.year_level && s.semester && s.year_level===form.elements.year_level.value && s.semester===form.elements.semester.value && !state.members.some(m=>Number(m.subject_id)===Number(s.subject_id))),query,s=>[s.subject_code,s.subject_title]),
        getId:s=>s.subject_id,format:s=>({label:s.subject_code+' — '+s.subject_title,code:s.subject_code,title:s.subject_title,meta:ui.formatUnits(s.units)+' Units · '+placement(s)}),
        onSelect:s=>{ if(!state.members.some(m=>Number(m.subject_id)===Number(s.subject_id))) state.members.push(s); subjectAutocomplete.clear(false);renderMembers(); }
    });
    function requestArchive(g) { if(!canManage || state.busy || lockText()) return;view.close();state.selected=g;$('archiveGroupName').textContent=g.group_name;ui.clearFormError($('archiveGroupModal'));archive.open(); }
    root.addEventListener('click',event=>{
        if(event.target.closest('[data-create-group]')) { openEdit(); return; }
        if(event.target.closest('[data-clear-filters]')) { ['groupSearch','yearFilter','termFilter','statusFilter'].forEach(id => { $(id).value=''; }); render(); return; }
        if(!state.data) return;
        const warn=event.target.closest('[data-warn]'); if(warn) { const g=groupById(warn.dataset.warn); if(g) openWarn(g); return; }
        const rowEl=event.target.closest('[data-row]'); if(rowEl) { event.preventDefault?.(); const g=groupById(rowEl.dataset.row); if(g) openView(g); return; }
        const button=event.target.closest('[data-view],[data-edit],[data-archive]'); if(!button) return;
        const kind=['view','edit','archive'].find(key=>button.dataset[key]);
        const g=state.data.groups.find(item=>Number(item.id)===Number(button.dataset[kind]));if(!g)return;
        if(kind==='view')openView(g);else if(kind==='edit')openEdit(g);else requestArchive(g);
    });
    ['groups','review'].forEach(key=>$(key+'Tab').addEventListener('click',()=>setTab(key)));
    document.querySelector('.csms-tabs').addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();setTab(event.key==='Home'?'groups':event.key==='End'?'review':state.tab==='groups'?'review':'groups');$(state.tab+'Tab').focus();});
    $('groupSearch').addEventListener('keydown',e=>{if(e.key==='Escape'&&$('groupSearch').value){$('groupSearch').value='';render();}});
    $('groupSearch').addEventListener('input',ui.debounce?ui.debounce(render,150):render);
    ['yearFilter','termFilter','statusFilter'].forEach(id=>$(id).addEventListener('change',render));
    $('groupCards').addEventListener('keydown',e=>{if(e.target.matches?.('[data-row]')&&['Enter',' '].includes(e.key)){e.preventDefault();const g=groupById(e.target.dataset.row);if(g)openView(g);}});
    $('warnGroupEdit')?.addEventListener('click',()=>{warnModal.close();openEdit(state.selected);});
    $('createElectiveGroupButton')?.addEventListener('click',()=>openEdit());
    $('viewEdit')?.addEventListener('click',()=>openEdit(state.selected));
    $('viewArchive')?.addEventListener('click',()=>requestArchive(state.selected));
    $('cancelPlacement')?.addEventListener('click',()=>editor.close());
    $('selectedSubjects')?.addEventListener('click',event=>{const button=event.target.closest('[data-remove]');if(!button)return;state.members=state.members.filter(s=>Number(s.subject_id)!==Number(button.dataset.remove));renderMembers();});
    form?.elements.required_selections.addEventListener('input',renderMembers);
    ['year_level','semester'].forEach(key=>form?.elements[key].addEventListener('change',()=>{if(key==='year_level')updateTermOptions();subjectAutocomplete.clear(false);renderMembers();}));
    form?.addEventListener('submit',async event=>{
        event.preventDefault(); if(state.busy || !cascade.hasSelection())return;
        const count=Number(form.elements.required_selections.value);
        const problems=poolProblems();
        if(problems.pool||problems.required||!Number.isInteger(count)){state.tried=true;renderMembers();ui.showFormError(form,problems.pool||problems.required||'Check the highlighted fields.');return;}
        const data=new FormData(form);data.set('action',state.edit?'update':'create');if(state.edit)data.set('id',state.edit.id);
        Object.entries(context()).forEach(([key,value])=>data.set(key,value));state.members.forEach(s=>data.append('subject_ids[]',s.subject_id));
        state.busy=true;ui.setFormSubmitting(form,true);ui.clearFormError(form);
        try {await ui.postForm(api,data);editor.close();ui.showToast('Elective group saved.');await load();}
        catch(error){ui.showFormError(form,error.message);form.querySelector('.form-error')?.scrollIntoView?.({block:'nearest'});}
        finally{state.busy=false;ui.setFormSubmitting(form,false);if(!$('groupFormModal').hidden)renderMembers();}
    });
    $('confirmArchive')?.addEventListener('click',async()=>{
        if(state.busy || !state.selected)return;state.busy=true;$('confirmArchive').disabled=true;
        const data=new FormData();data.set('action','archive');data.set('id',state.selected.id);Object.entries(context()).forEach(([key,value])=>data.set(key,value));
        try{await ui.postForm(api,data);archive.close();ui.showToast('Elective group archived.');await load();}
        catch(error){ui.showFormError($('archiveGroupModal'),error.message);}
        finally{state.busy=false;$('confirmArchive').disabled=false;}
    });
    render();
})();
