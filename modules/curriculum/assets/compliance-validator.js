(function () {
    'use strict';

    // CHED/DepEd Compliance Validator: one page, four views (Check version | Rules | Sources | Past checks; ?view= results | rules | sources | history). Rules and sources are data entered by
    // people; the validator is deterministic PHP over stored curriculum data. Nothing here gives an overall verdict: the page shows
    // each rule's status (Met / Not met / Cannot determine from stored data) and counts, never an overall verdict.
    const root = document.getElementById('complianceWorkspace');
    const ui = window.CurriculumUI;
    if (!root || !ui) return;

    const $ = id => document.getElementById(id);
    const esc = ui.escapeHtml;
    const api = root.dataset.complianceApi;
    const canRun = root.dataset.canRun === '1', canManage = root.dataset.canManage === '1', canVerify = root.dataset.canVerify === '1';
    const SEARCH_MIN = 2;
    const VIEWS = ['results', 'rules', 'sources', 'history'];
    const RESULT_CHIP = { PASS: ['Met', 'csms-chip--approved'], FAIL: ['Not met', 'csms-chip--returned'], NOT_EVALUATED: ['Cannot determine', 'csms-chip--draft'], PENDING_BCP: ['Pending BCP confirmation', 'csms-chip--type'] };
    // Check version order: what needs work first.
    const RESULT_ORDER = { FAIL: 0, NOT_EVALUATED: 1, PENDING_BCP: 2, PASS: 3 };
    const PAGE_ALL = 100;   // Rules, Sources and Past checks show everything on one page (largest page the API allows).
    const MODE_LABEL = { evaluate: 'Checked in runs', display_only: 'Shown for reference', pending_bcp: 'Pending BCP confirmation' };
    const RULE_TYPES = { MIN_TOTAL_UNITS: 'Minimum total units', MAX_TOTAL_UNITS: 'Maximum total units', REQUIRED_SUBJECT: 'Required subject', MIN_SUBJECT_UNITS: 'Minimum subject units', MAX_SUBJECT_UNITS: 'Maximum subject units', COMPONENT_UNITS: 'Units by component', GE_UNITS: 'General education units', PE_UNITS: 'Physical education', NSTP_REQUIREMENT: 'NSTP requirement', NSTP_PREREQUISITE: 'NSTP prerequisite', NSTP_COMPONENTS: 'NSTP components', SHS_HOURS: 'Senior High hours', GRADING_WEIGHTS: 'Grading weights' };
    const SOURCE_STATUS = { draft: ['Draft', 'csms-chip--draft'], verified: ['Source confirmed', 'csms-chip--approved'], inactive: ['Inactive', 'csms-chip--archived'] };
    // One kind label set with the Curriculum Builder, and the kind groups / evidence help lines (curriculum-common.js).
    const sourceLabels = ui.sources;
    const SOURCE_KINDS = sourceLabels.KIND_LABELS;
    const CATEGORIES = { CHED: 'CHED', DEPED: 'DepEd', INSTITUTIONAL: 'Institutional', OTHER: 'Other' };
    const SUBJECTS = { document_identity: 'Document identity', declared_origin: 'Declared origin', applicability: 'Applicability' };
    const EVIDENCE_RESULT = { confirmed: ['Confirmed', 'csms-chip--approved'], not_confirmed: ['Not confirmed', 'csms-chip--returned'], not_assessed: ['Not assessed', 'csms-chip--draft'] };
    const state = { view: root.dataset.view, run: null, version: null, contextTicket: 0, versionItem: null, panelLocked: false, dialog: null, lists: {} };

    // ---------- shared context bar ----------
    const cascade = ui.createCascadingAutocomplete({ levels: ['program', 'curriculum', 'version'].map((key, index) => ({
        input: $(key + 'Search'), valueInput: $(key + 'Id'), list: $(key + 'Options'), minimumLength: 0, showSuggestionsOnFocus: true, showSuggestionsOnEnable: true,
        placeholder: index === 0 ? 'Search program code or name' : 'Search ' + key, disabledPlaceholder: index === 1 ? 'Choose program first' : 'Choose curriculum first',
        search: async query => (await ui.fetchJson(api, { action: 'context_options', level: key, ...ctxIds(), search: query })).options,
        format: item => ({ label: [item.code, item.title].filter(Boolean).join(' — '), code: item.code, title: item.title || '' })
    })), onChange: (index, item, id, action) => {
        // The selected version record, as in the Export Tool: record_source marks the CHED reference. A change above it clears it.
        state.versionItem = index === 2 && action === 'select' ? item : null;
        scheduleContext();
    } });
    const isReference = () => Boolean(state.versionItem?.record_source);
    function ctxIds() {
        const out = {};
        [['program_id', 0], ['curriculum_id', 1]].forEach(([key, i]) => { const id = cascade?.get(i)?.getSelectedId?.(); if (id) out[key] = id; });
        return out;
    }
    const programId = () => cascade.get(0).getSelectedId() || '';
    const curriculumId = () => cascade.get(1).getSelectedId() || '';
    const versionId = () => cascade.get(2).getSelectedId() || '';

    // ---------- small helpers ----------
    const dateTime = value => {
        if (!value) return '—';
        const date = new Date(String(value).replace(' ', 'T'));
        return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
    };
    const personName = r => [r.run_by_first_name, r.run_by_last_name].filter(Boolean).join(' ').trim() || r.run_by_username || 'Unknown user';
    const chip = (pair, extra) => '<span class="csms-chip ' + pair[1] + '">' + esc(pair[0]) + '</span>' + (extra || '');
    const demoChip = '<span class="csms-chip csms-chip--type" title="Development seed data">Demo: not a real source</span>';
    const num = value => ui.formatUnits(value);
    // Short source: the code and the first part of the section ("CMO 25 s.2015 · Sec. 8.1"). The full section is in the dialogs.
    function shortSection(label) {
        const first = String(label || '').split(/[;(]/)[0].trim().replace(/^Art\.\s+[IVXLC]+\s+/i, '').replace(/^Section\s+/i, 'Sec. ');
        const numbered = first.match(/^(Secs?\.|Table)\s*[\d.]+(?:\s*[-–]\s*[\d.]+)?/i);
        return numbered ? numbered[0] : first;
    }
    function shortSource(row) {
        const code = row.reference_code || row.reference_title || (row.source_label ? 'BCP reply' : '') || row.reference_identifier_snapshot || '';
        return [code, shortSection(row.section_label)].filter(Boolean).join(' · ');
    }
    // The code opens the source's details; without a stored source it is plain text.
    const sourceLink = row => {
        const text = shortSource(row);
        if (!text) return '<span class="csms-sub">—</span>';
        const id = Number(row.compliance_reference_id || 0);
        return id ? '<button type="button" class="compliance-link csms-code-cell" data-source-id="' + id + '" title="' + esc(text) + '">' + esc(text) + '</button>' : '<span class="compliance-source-text csms-code-cell" title="' + esc(text) + '">' + esc(text) + '</span>';
    };
    const resultChip = status => chip(RESULT_CHIP[status] || RESULT_CHIP.NOT_EVALUATED);
    // Dialog titles: the rule's short name, without a trailing citation such as "(CMO 25 s.2015 Sec. 8.1)".
    const shortTitle = name => String(name || '').replace(/\s*\((?=[^()]*(?:CMO|DepEd|\bDO\b|\bDM\b|\bRA\b|Sec\.|Art\.|\bs\.\s*\d{4}))[^()]*\)\s*$/i, '').trim() || String(name || '');
    // Dialog subtitle: "<source code> · <section> · p. <page>".
    const sourceLine = row => [row.reference_code || row.reference_title || row.source_label || row.reference_identifier_snapshot, row.section_label, row.source_page ? 'p. ' + row.source_page : ''].filter(Boolean).join(' · ');
    // One short sentence (the first one), ending with a full stop.
    const oneSentence = value => { const first = String(value || '').trim().split(/(?<=[.!?])\s+/)[0] || ''; return first && !/[.!?]$/.test(first) ? first + '.' : first; };
    const hasValue = value => !['', '—', '-'].includes(String(value ?? '').trim());
    function requirementText(rule) {
        const subject = rule.subject_code ? rule.subject_code + (rule.subject_title ? ' — ' + rule.subject_title : '') : 'The chosen subject';
        const n = rule.numeric_value === null || rule.numeric_value === undefined ? '' : num(rule.numeric_value);
        return ({ MIN_TOTAL_UNITS: 'At least ' + n + ' units in total (all placements)', MAX_TOTAL_UNITS: 'At most ' + n + ' units in total (all placements)', REQUIRED_SUBJECT: subject + ' must be placed in the version',
            MIN_SUBJECT_UNITS: subject + ': at least ' + n + ' units', MAX_SUBJECT_UNITS: subject + ': at most ' + n + ' units' })[rule.rule_type] || rule.rule_type;
    }
    const appliesTo = rule => rule.origin === 'library' ? ({ all_college: 'All college programs', senior_high: 'Senior High School', program_code: 'Program ' + (rule.applies_to_value || '') })[rule.applies_to_kind] || '—'
        : rule.program_code ? 'Program ' + rule.program_code : (rule.curriculum_code ? 'Curriculum ' + rule.curriculum_code : '—');
    // One status chip per rule; what it means (checked in runs, reference only, pending, source not confirmed) is its tooltip and is in the rule dialog.
    function ruleUse(rule) {
        if (rule.origin !== 'library') return rule.verification_status === 'verified' ? 'Checked in runs' : 'Source not confirmed: not checked';
        return rule.evaluation_mode === 'evaluate' && rule.source_class === 'public_regulation' && rule.verification_status !== 'verified' ? 'Source not confirmed: not checked' : MODE_LABEL[rule.evaluation_mode] || '';
    }
    function ruleStatusChip(rule) {
        const active = rule.origin === 'library' ? Number(rule.active) === 1 : rule.technical_status === 'active';
        const use = ruleUse(rule);
        const pair = !active ? ['Inactive', 'csms-chip--archived'] : rule.evaluation_mode === 'pending_bcp' ? ['Pending BCP', 'csms-chip--type'] : rule.evaluation_mode === 'display_only' ? ['Reference only', 'csms-chip--type']
            : use.startsWith('Source not confirmed') ? ['Not checked', 'csms-chip--draft'] : ['Active', 'csms-chip--approved'];
        return '<span class="csms-chip ' + pair[1] + '" title="' + esc(use) + '">' + esc(pair[0]) + '</span>';
    }

    // ---------- views and the address ----------
    const OWN_KEYS = ['q', 'type', 'status', 'origin', 'applies', 'demo', 'per_page', 'page', 'only'];
    function writeUrl(extra, push) {
        const params = new URLSearchParams(window.location.search);
        params.delete('tab');
        OWN_KEYS.forEach(key => params.delete(key));
        params.set('view', state.view);
        Object.entries(extra || {}).forEach(([key, value]) => { if (value !== '' && value !== null && value !== undefined && String(value) !== '20' || (key === 'page' && Number(value) > 1)) params.set(key, String(value)); });
        const url = window.location.pathname + '?' + params.toString();
        if (url !== window.location.pathname + window.location.search) window.history[push ? 'pushState' : 'replaceState'](null, '', url);
    }
    function showView(view, push) {
        if (!VIEWS.includes(view)) view = 'results';
        state.view = view;
        VIEWS.forEach(name => { $('view' + name.charAt(0).toUpperCase() + name.slice(1)).hidden = name !== view; });
        document.querySelectorAll('#complianceViews [role="tab"]').forEach(link => {
            const active = link.dataset.view === view;
            link.setAttribute('aria-selected', active ? 'true' : 'false');
            if (active) link.removeAttribute('tabindex'); else link.setAttribute('tabindex', '-1');
        });
        // The context bar stays on every tab (it drives Check version and Past checks). The add buttons sit at its right end, one per view.
        if ($('ruleAdd')) $('ruleAdd').hidden = view !== 'rules';
        if ($('sourceAdd')) $('sourceAdd').hidden = view !== 'sources';
        if (push) writeUrl({}, true);
        if (view === 'results') loadResultsContext();
        else lists[view].load(true);
    }
    document.querySelectorAll('#complianceViews [role="tab"]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); if (link.dataset.view !== state.view) { Object.values(lists).forEach(list => list.reset()); showView(link.dataset.view, true); } }));

    // ---------- generic server-side list (search 2 characters, filters, empty states; everything on one page) ----------
    function makeList(config) {
        const view = config.view, ids = config.ids;
        const list = { loaded: false, request: 0, records: new Map(), rows: [] };
        const el = key => $(ids[key]);
        function params() {
            const out = { action: config.action, page: 1, per_page: PAGE_ALL };
            const q = el('search')?.value.trim() || '';
            if (q.length >= SEARCH_MIN) out.search = q;
            Object.entries(config.filters(list)).forEach(([key, value]) => { if (value) out[key] = value; });
            return out;
        }
        list.reset = () => {};
        list.read = () => {
            const p = new URLSearchParams(window.location.search);
            if (p.get('view') !== view) return;
            if (el('search')) el('search').value = p.get('q') || '';
            config.readFilters(p);
        };
        list.write = push => {
            const q = el('search')?.value.trim() || '';
            writeUrl({ q, ...config.writeFilters() }, push);
        };
        function states(which, message) {
            el('empty').hidden = which !== 'empty';
            el('noMatch').hidden = which !== 'nomatch';
            el('error').hidden = which !== 'error';
            el('wrap').hidden = which !== 'list';
            if (which === 'error') $(ids.errorText).textContent = message || '';
        }
        const filtering = () => Boolean((el('search')?.value.trim().length >= SEARCH_MIN) || Object.values(config.filters(list)).some(Boolean));
        list.load = async function (fromView) {
            if (fromView) list.read();
            const ticket = ++list.request;
            try {
                const payload = await ui.fetchJson(api, params());
                if (ticket !== list.request) return;
                list.loaded = true;
                list.records.clear();
                const rows = payload[config.key] || [];
                list.rows = rows;
                rows.forEach(record => list.records.set(rowKey(record), record));
                ui.setCount(el('count'), Number(payload.pagination.total_records));
                config.loaded?.(rows);
                if (!rows.length) { states(filtering() ? 'nomatch' : 'empty'); return; }
                el('rows').innerHTML = (config.render ? config.render(rows) : rows.map(config.row).join(''));
                states('list');
            } catch (error) {
                if (ticket !== list.request) return;
                states('error', error.message);
            }
        };
        const reload = () => { list.write(false); list.load(); };
        const later = ui.debounce(() => { if (el('search') && el('search').value.trim().length === 1) return; reload(); }, 300);
        el('search')?.addEventListener('input', later);
        config.controls.forEach(id => $(id)?.addEventListener('change', reload));
        el('rows').addEventListener('click', event => {
            const link = event.target.closest('[data-source-id]');
            if (link) { event.stopPropagation(); openSource(Number(link.dataset.sourceId)); return; }
            const tr = event.target.closest('[data-row]');
            if (tr) config.open(list.records.get(tr.dataset.row));
        });
        el('rows').addEventListener('keydown', event => { if (event.target.matches?.('[data-row]') && ['Enter', ' '].includes(event.key)) { event.preventDefault(); config.open(list.records.get(event.target.dataset.row)); } });
        return list;
    }
    const rowKey = record => (record.origin ? record.origin + ':' : '') + record.id;
    const rowAttrs = (record, label) => 'class="csms-row-click" tabindex="0" data-row="' + esc(rowKey(record)) + '" aria-haspopup="dialog" aria-label="Open ' + esc(label) + '"';
    const checked = id => Boolean($(id)?.checked);
    const countChips = run => '<span class="compliance-mini">' + chip(['Met ' + Number(run.met_count ?? run.passed_count), 'csms-chip--approved']) + chip(['Not met ' + Number(run.not_met_count ?? run.failed_count), 'csms-chip--returned']) +
        chip(['Cannot determine ' + Number(run.cannot_determine_count ?? run.not_evaluated_count), 'csms-chip--draft']) + '</span>';
    // Past checks: consecutive identical checks (same version, same counts, same person, within 5 minutes of the previous one) are one row with ×N.
    const SAME_RUN_WINDOW = 5 * 60 * 1000;
    const runTime = run => new Date(String(run.created_at).replace(' ', 'T')).getTime();
    const runSignature = run => [run.curriculum_version_id, run.rules_evaluated, run.passed_count, run.failed_count, run.not_evaluated_count, run.run_by ?? run.run_by_username].join('|');
    function collapseRuns(runs) {
        const groups = [];
        runs.forEach(run => {
            const last = groups[groups.length - 1];
            const prev = last && last.runs[last.runs.length - 1];
            if (prev && runSignature(prev) === runSignature(run) && Math.abs(runTime(prev) - runTime(run)) <= SAME_RUN_WINDOW) last.runs.push(run);
            else groups.push({ run, runs: [run] });
        });
        return groups;
    }

    const lists = {
        rules: makeList({
            view: 'rules', action: 'rule_list', key: 'rules', controls: ['ruleStatus', 'ruleApplies', 'ruleDemo'],
            ids: { search: 'ruleSearch', count: 'ruleCount', rows: 'ruleRows', wrap: 'ruleWrap', empty: 'ruleEmpty', noMatch: 'ruleNoMatch', error: 'ruleError', errorText: 'ruleErrorText' },
            filters: () => ({ technical_status: $('ruleStatus').value, applies_to: $('ruleApplies').value, include_demo: checked('ruleDemo') ? '1' : '' }),
            readFilters: p => { $('ruleStatus').value = p.get('status') || ''; $('ruleApplies').value = p.get('applies') || ''; if ($('ruleDemo')) $('ruleDemo').checked = p.get('demo') === '1'; },
            writeFilters: () => ({ status: $('ruleStatus').value, applies: $('ruleApplies').value, demo: checked('ruleDemo') ? '1' : '' }),
            row: rule => '<tr ' + rowAttrs(rule, rule.rule_name || rule.title) + '><td class="compliance-name"><strong title="' + esc(rule.rule_name || rule.title) + '">' + esc(rule.rule_name || rule.title) + '</strong><span class="csms-sub">' + esc(rule.rule_code || 'Custom rule') + '</span>' + (Number(rule.is_demo) ? demoChip : '') + '</td><td>' + sourceLink(rule) + '</td><td>' + esc(appliesTo(rule)) + '</td><td>' +
                ruleStatusChip(rule) + '</td></tr>',
            open: rule => rule && (rule.origin === 'library' ? openLibraryRule(rule.id) : openRule(rule.id))
        }),
        sources: makeList({
            view: 'sources', action: 'reference_list', key: 'references', controls: ['sourceType', 'sourceStatus', 'sourceDemo'],
            ids: { search: 'sourceSearch', count: 'sourceCount', rows: 'sourceRows', wrap: 'sourceWrap', empty: 'sourceEmpty', noMatch: 'sourceNoMatch', error: 'sourceError', errorText: 'sourceErrorText' },
            filters: () => ({ reference_type: $('sourceType').value, verification_status: $('sourceStatus').value, include_demo: checked('sourceDemo') ? '1' : '' }),
            readFilters: p => { $('sourceType').value = p.get('type') || ''; $('sourceStatus').value = p.get('status') || ''; if ($('sourceDemo')) $('sourceDemo').checked = p.get('demo') === '1'; },
            writeFilters: () => ({ type: $('sourceType').value, status: $('sourceStatus').value, demo: checked('sourceDemo') ? '1' : '' }),
            // The status filter appears only when a source that is not confirmed exists (or a status is already chosen).
            loaded: rows => { if (rows.some(ref => ref.verification_status !== 'verified') || $('sourceStatus').value) $('sourceStatus').hidden = false; },
            row: ref => '<tr ' + rowAttrs(ref, ref.reference_code || ref.title) + '><td class="compliance-name"><span class="compliance-source-head"><span class="compliance-link csms-code-cell">' + esc(ref.reference_code || '—') + '</span>' + sourceStatusMark(ref) + '</span><span class="csms-sub compliance-clamp" title="' + esc(ref.title || '') + '">' + esc(ref.title || '') + '</span>' + (Number(ref.is_demo) ? demoChip : '') +
                '</td><td class="compliance-oneline" title="' + esc(ref.issuing_body) + '">' + esc(ref.issuing_body) + '</td><td>' + esc(ref.reference_year || '—') + '</td><td>' + esc(SOURCE_KINDS[ref.source_kind] || ref.source_kind) + '</td><td class="compliance-center">' + Number(ref.rule_count || 0) + '</td></tr>',
            open: ref => ref && openSource(ref.id)
        }),
        history: makeList({
            view: 'history', action: 'history_list', key: 'runs', controls: ['historyOnlyVersion', 'historyDemo'],
            ids: { search: 'historySearch', count: 'historyCount', rows: 'historyRows', wrap: 'historyWrap', empty: 'historyEmpty', noMatch: 'historyNoMatch', error: 'historyError', errorText: 'historyErrorText' },
            filters: () => ({ curriculum_version_id: checked('historyOnlyVersion') ? versionId() : '', include_demo: checked('historyDemo') ? '1' : '' }),
            // "Only the selected version" is on unless the address says only=0.
            readFilters: p => { $('historyOnlyVersion').checked = p.get('only') !== '0'; if ($('historyDemo')) $('historyDemo').checked = p.get('demo') === '1'; },
            writeFilters: () => ({ only: checked('historyOnlyVersion') ? '' : '0', demo: checked('historyDemo') ? '1' : '' }),
            render: runs => collapseRuns(runs).map(group => {
                const run = group.run, n = group.runs.length;
                const version = (checked('historyOnlyVersion') ? '' : run.program_code + ' · ') + run.curriculum_code + ' · ' + run.version_label;
                return '<tr ' + rowAttrs(run, 'the check of ' + dateTime(run.created_at)) + '><td class="compliance-oneline">' + esc(dateTime(run.created_at)) + (n > 1 ? ' <span class="csms-chip csms-chip--type compliance-times" title="' + n + ' identical checks within 5 minutes">×' + n + '</span>' : '') + '</td><td class="compliance-oneline" title="' + esc(version) + '">' + esc(version) + '</td><td>' + countChips(run) + '</td><td class="compliance-oneline">' + esc(personName(run)) + '</td></tr>';
            }).join(''),
            open: run => run && openRun(run.id)
        })
    };
    // Confirmed sources get a small green check; the others an amber chip with their status.
    function sourceStatusMark(ref) {
        if (ref.verification_status === 'verified') return '<span class="compliance-confirmed" title="Source confirmed" aria-label="Source confirmed" role="img"><i class="fa-solid fa-circle-check" aria-hidden="true"></i></span>';
        return '<span class="csms-chip csms-chip--warning">' + esc((SOURCE_STATUS[ref.verification_status] || SOURCE_STATUS.draft)[0]) + '</span>';
    }
    // Past checks follow the selected version when "Only the selected version" is on.
    document.addEventListener('csms:context-changed', () => { if (state.view === 'history' && checked('historyOnlyVersion')) lists.history.load(); });

    // ---------- Check version ----------
    function scheduleContext() { clearTimeout(state.timer); state.timer = setTimeout(loadResultsContext, 250); }
    function resultsStates(which) {
        $('resultsLoading').hidden = which !== 'loading';
        $('resultsNoVersion').hidden = which !== 'noVersion';
        $('resultsPanel').hidden = !['before', 'norules', 'body'].includes(which);
        $('resultsBeforeRun').hidden = which !== 'before';
        $('resultsNoRules').hidden = which !== 'norules';
        $('resultsBody').hidden = which !== 'body';
        if ($('resultsReference')) $('resultsReference').hidden = which !== 'reference';
    }
    // One compact list for Check version and for a past check: rule name, short source, result chip; a row opens the rule check.
    const sortedResults = run => (run.results || []).slice().sort((a, b) => (RESULT_ORDER[a.result_status] ?? 1) - (RESULT_ORDER[b.result_status] ?? 1));
    function resultsList(run, scope) {
        const rows = sortedResults(run).map(result => {
            const demo = String(result.rule_name_snapshot || '').startsWith('DEV-DEMO');
            return '<tr class="csms-row-click" tabindex="0" data-result="' + esc(String(result.id)) + '" aria-haspopup="dialog" aria-label="Open the check of ' + esc(result.rule_name_snapshot) + '"><td class="compliance-name"><strong title="' + esc(result.rule_name_snapshot) + '">' + esc(result.rule_name_snapshot) + '</strong>' + (demo ? demoChip : '') + '</td><td>' + sourceLink(result) + '</td><td>' + resultChip(result.result_status) + '</td></tr>';
        }).join('');
        return '<table class="csms-ctable compliance-table compliance-table--results" data-results="' + scope + '"><thead><tr><th scope="col">Rule</th><th scope="col">Source</th><th scope="col">Result</th></tr></thead><tbody>' + rows + '</tbody></table>';
    }
    function countsHtml(run) {
        return chip(['Met ' + Number(run.met_count ?? run.passed_count), 'csms-chip--approved']) + chip(['Not met ' + Number(run.not_met_count ?? run.failed_count), 'csms-chip--returned']) +
            chip(['Cannot determine ' + Number(run.cannot_determine_count ?? run.not_evaluated_count), 'csms-chip--draft']) +
            (Number(run.pending_count) > 0 ? chip(['Pending BCP confirmation ' + Number(run.pending_count), 'csms-chip--type']) : '');
    }
    const lastChecked = run => 'Last checked ' + dateTime(run.created_at) + ' by ' + personName(run);
    function showRun(run) {
        state.run = run;
        $('resultsCounts').innerHTML = countsHtml(run);
        $('resultsCaption').textContent = lastChecked(run);
        $('resultsList').innerHTML = resultsList(run, 'current');
        resultsStates('body');
        window.CSMSCIMF?.updateContext?.();
    }
    // The latest stored check of a version (or null): Past checks' first row for that version, then its results.
    async function latestRun(version) {
        const history = await ui.fetchJson(api, { action: 'history_list', curriculum_version_id: version, page: 1, per_page: 10 });
        const latest = (history.runs || [])[0];
        return latest ? (await ui.fetchJson(api, { action: 'run_get', id: latest.id })).run : null;
    }
    async function loadResultsContext() {
        const ticket = ++state.contextTicket, version = versionId();
        state.run = null;
        syncRunButton();
        if (!version) { resultsStates('noVersion'); return; }
        // The CHED reference is shown and selectable but never validated: no run, no stored result.
        if (isReference()) { resultsStates('reference'); window.CSMSContextLoading?.contentLoaded(version); return; }
        resultsStates('loading');
        try {
            const run = await latestRun(version);
            if (ticket !== state.contextTicket) return;
            if (!run) { resultsStates('before'); return; }
            showRun(run);
        } catch (error) {
            if (ticket !== state.contextTicket) return;
            resultsStates('before');
            ui.showToast(error.message || 'The version could not be loaded.', 'error');
            window.CSMSContextLoading?.contentFailed();
        } finally {
            if (ticket === state.contextTicket) window.CSMSContextLoading?.contentLoaded(version);
        }
    }
    // Check now: one request at a time (disabled with a spinner while it runs), then the latest check of the selected version is
    // read back from the server and shown, with one toast of the counts. A failure shows the server's message.
    const RUN_LABEL = '<i class="fa-solid fa-play" aria-hidden="true"></i> <span>Check now</span>';
    const RUN_BUSY = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> <span>Checking…</span>';
    function syncRunButton() {
        const button = $('runValidation');
        if (!button) return;
        button.disabled = state.running || !versionId() || isReference();
        button.setAttribute('aria-busy', state.running ? 'true' : 'false');
        button.innerHTML = state.running ? RUN_BUSY : RUN_LABEL;
    }
    $('runValidation')?.addEventListener('click', async () => {
        const version = versionId();
        if (!version || state.running) return;
        state.running = true;
        syncRunButton();
        const data = new FormData();
        data.set('action', 'validation_run');
        data.set('curriculum_version_id', version);
        if ($('runIncludeDemo')?.checked) data.set('include_demo', '1');
        try {
            const payload = await ui.postForm(api, data);
            ++state.contextTicket;   // a context load that started earlier must not overwrite this result
            if (!payload.run) { state.run = null; resultsStates('norules'); ui.showToast(payload.message, 'warning'); return; }
            const run = versionId() === version ? await latestRun(version) : null;
            if (run && versionId() === version) showRun(run);
            const s = payload.summary || {};
            ui.showToast('Checked ' + Number(s.rules_evaluated) + (Number(s.rules_evaluated) === 1 ? ' rule' : ' rules') + ' · ' + Number(s.passed) + ' met · ' + Number(s.failed) + ' not met · ' + Number(s.not_evaluated) + ' cannot determine', 'success');
            if (lists.history.loaded) lists.history.load();
        } catch (error) { ui.showToast(error.message || 'The version could not be checked.', 'error'); }
        finally { state.running = false; syncRunButton(); }
    });
    // A row opens the rule check; a source code opens the source.
    function resultsClick(event, getRun) {
        const link = event.target.closest('[data-source-id]');
        if (link) { event.stopPropagation(); openSource(Number(link.dataset.sourceId)); return; }
        const tr = event.target.closest('[data-result]');
        const run = getRun();
        if (tr && run) openRuleCheck((run.results || []).find(r => String(r.id) === tr.dataset.result), run);
    }
    function resultsKey(event, getRun) {
        if (!event.target.matches?.('[data-result]') || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        resultsClick(event, getRun);
    }
    $('resultsList').addEventListener('click', event => resultsClick(event, () => state.run));
    $('resultsList').addEventListener('keydown', event => resultsKey(event, () => state.run));

    // ---------- dialog shell (read-only details, and the create / edit forms) ----------
    const dialogEl = $('complianceDialog');
    const dialog = ui.createModal(dialogEl, { restoreFocus: () => $('complianceViews').querySelector('[role="tab"][aria-selected="true"]') });
    const form = $('complianceForm');
    // Shared modal look: an eyebrow (kicker), the record as the title, its source or context underneath; body; footer buttons.
    function setDialog(head, body, buttons, wide) {
        $('complianceDialogKicker').textContent = head.kicker || '';
        $('complianceDialogKicker').hidden = !head.kicker;
        $('complianceDialogTitle').textContent = head.title;
        $('complianceDialogBadge').innerHTML = head.badge || '';
        $('complianceDialogBadge').hidden = !head.badge;
        $('complianceDialogInfo').innerHTML = head.info ? infoTip('complianceDialogInfoTip', head.info[0], head.info[1]) : '';
        $('complianceDialogInfo').hidden = !head.info;
        $('complianceDialogContext').textContent = head.context || '';
        $('complianceDialogContext').hidden = !head.context;
        $('complianceDialogBody').innerHTML = body;
        dialogEl.querySelector('.modal-dialog').classList.toggle('compliance-dialog--wide', Boolean(wide));
        const footer = $('complianceDialogFooter');
        footer.innerHTML = '';
        buttons.forEach(spec => {
            const button = document.createElement('button');
            button.type = spec.submit ? 'submit' : 'button';
            button.className = spec.cls || 'button-muted';
            button.innerHTML = spec.html;
            if (spec.id) button.id = spec.id;
            if (spec.click) button.addEventListener('click', spec.click);
            footer.appendChild(button);
        });
    }
    const closeButton = { html: 'Close', click: () => closeDialog() };
    function closeDialog() { state.dialog = null; dialog.close(); window.CSMSCIMF?.updateContext?.(); }
    $('complianceDialogX').addEventListener('click', closeDialog);
    $('complianceBackdrop').addEventListener('click', closeDialog);
    dialogEl.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDialog(); } }, true);
    const EVIDENCE_TEXT = 'Evidence is a locator and fingerprint recorded by a person. It is not a stored document.';
    // The seeded evidence note is shown in plain words (the stored text is unchanged).
    const EVIDENCE_NOTE_PLAIN = { 'Fingerprint of the local copy reported by the user; pointer only, not a stored document; institutional adoption not assessed': 'Unique code of the exact file reviewed. The file itself is not stored here.' };
    const evidenceRationale = text => EVIDENCE_NOTE_PLAIN[String(text).trim().replace(/\.$/, '')] || text;
    const SOURCE_CONFIRM_TEXT = 'A source is confirmed only after a recorded, confirmed document-identity assessment; institutional adoption is not assessed.';
    const infoTip = (id, label, text) => '<span class="csms-info"><button type="button" class="csms-info__btn" aria-label="' + esc(label) + '" aria-describedby="' + id + '"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="' + id + '">' + esc(text) + '</span></span>';
    const evidenceHead = (id, label, text, side) => '<div class="compliance-section-row"><h3 class="compliance-section">' + label + '</h3>' + (side || '') + infoTip(id, 'About evidence', text || EVIDENCE_TEXT) + '</div>';
    const sectionHead = (label, side) => '<div class="compliance-section-row"><h3 class="compliance-section">' + esc(label) + '</h3>' + (side || '') + '</div>';
    // Compact two-column details: [label, value, wide?].
    const grid = rows => '<dl class="compliance-grid">' + rows.filter(Boolean).map(([label, value, wide]) => '<div' + (wide ? ' class="compliance-grid__wide"' : '') + '><dt>' + esc(label) + '</dt><dd>' + value + '</dd></div>').join('') + '</dl>';
    // In a dialog: a source code opens the source; a copy button copies its value.
    $('complianceDialogBody').addEventListener('click', event => {
        const copy = event.target.closest?.('[data-copy]');
        if (copy) { navigator.clipboard?.writeText(copy.dataset.copy).then(() => ui.showToast('Fingerprint copied.', 'success'), () => ui.showToast('The fingerprint could not be copied.', 'error')); return; }
        const link = event.target.closest?.('[data-source-id]');
        if (link) openSource(Number(link.dataset.sourceId));
    });
    const detail = rows => '<dl class="csms-detail-list compliance-detail">' + rows.filter(Boolean).map(([label, value]) => '<dt>' + esc(label) + '</dt><dd>' + value + '</dd>').join('') + '</dl>';
    const field = (label, control, hint) => '<label class="form-field"><span>' + esc(label) + '</span>' + control + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</label>';
    // Document kind, grouped: curriculum documents (can become the reference in the Builder), then regulations and policies.
    const kindSelect = current => '<select class="csms-select" name="source_kind" aria-describedby="sourceKindHelp">' + sourceLabels.KIND_GROUPS.map(group => '<optgroup label="' + esc(group.label) + '">' +
        group.kinds.map(kind => '<option value="' + esc(kind) + '"' + (current === kind ? ' selected' : '') + '>' + esc(SOURCE_KINDS[kind]) + '</option>').join('') + '</optgroup>').join('') + '</select>';
    const select = (name, options, current) => '<select class="csms-select" name="' + name + '">' + Object.entries(options).map(([value, label]) => '<option value="' + esc(value) + '"' + (String(current) === value ? ' selected' : '') + '>' + esc(label) + '</option>').join('') + '</select>';
    const picker = (id, label, placeholder, hint) => '<div class="form-field"><label for="' + id + 'Search"><span>' + esc(label) + '</span></label><span class="record-autocomplete"><input type="search" id="' + id + 'Search" placeholder="' + esc(placeholder) + '" autocomplete="off"/><input type="hidden" name="' + id + '" id="' + id + 'Id"/><button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear ' + esc(label) + '" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button><span class="record-autocomplete-options" id="' + id + 'Options" role="listbox" aria-label="' + esc(label) + ' suggestions" hidden></span></span>' + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</div>';
    function makePicker(id, action, key, format, extra) {
        return ui.createAutocomplete({ input: $(id + 'Search'), valueInput: $(id + 'Id'), list: $(id + 'Options'), minimumLength: 0, delay: 250, loadingText: 'Searching…', noResultsText: 'Nothing matches.',
            search: async query => (await ui.fetchJson(api, { action, page: 1, per_page: 20, search: query, ...(extra ? extra() : {}) }))[key] || [], getId: item => item.id, format });
    }
    const afterSave = async message => { ui.showToast(message, 'success'); closeDialog(); await Promise.all(Object.values(lists).filter(list => list.loaded).map(list => list.load())); };
    async function submitForm(action, extra) {
        ui.clearFormError(form);
        const data = new FormData(form);
        data.set('action', action);
        Object.entries(extra || {}).forEach(([key, value]) => data.set(key, value));
        const submit = $('complianceDialogFooter').querySelector('[type="submit"]');
        if (submit) submit.disabled = true;
        try { const payload = await ui.postForm(api, data); await afterSave(payload.message); }
        catch (error) { ui.showFormError(form, error.message); }
        finally { if (submit) submit.disabled = false; }
    }
    form.addEventListener('submit', event => { event.preventDefault(); state.dialog?.submit?.(); });
    const errorBox = '<div class="form-error" role="alert" hidden></div>';

    // ---------- rule dialogs ----------
    // Library rules are read-only: a manager can only switch one off or on again; its numbers and text never change here.
    // Rule dialog body (library and custom rules): Requirement, Source (one line, opens the source), Applies to, Note.
    function ruleBody(rule, requirement, note) {
        const line = sourceLine(rule);
        const id = Number(rule.compliance_reference_id || 0);
        const source = !line ? '<span class="csms-sub">—</span>' : id ? '<button type="button" class="compliance-link compliance-link--wrap" data-source-id="' + id + '">' + esc(line) + '</button>' : esc(line);
        return detail([['Requirement', requirement], ['Source', source], ['Applies to', esc(appliesTo(rule))], note ? ['Note', esc(note)] : null]);
    }
    async function openLibraryRule(id) {
        try {
            const rule = { ...(await ui.fetchJson(api, { action: 'library_rule_get', id })).rule, origin: 'library' };
            state.dialog = { kind: 'libraryRule', rule };
            const toggle = Number(rule.active) === 1 ? ['Deactivate rule', '0', 'fa-ban'] : ['Activate rule', '1', 'fa-check'];
            setDialog({ kicker: 'Library rule', title: shortTitle(rule.title), context: sourceLine(rule), badge: ruleStatusChip(rule) + (Number(rule.is_demo) ? ' ' + demoChip : ''),
                info: ['About library rules', 'Library rules are recorded from their sources and are not edited here. Pending rules are never evaluated, and no overall verdict is given.'] }, errorBox + ruleBody(rule, esc(rule.requirement_text), rule.note),
            [canManage ? { html: '<i class="fa-solid ' + toggle[2] + '" aria-hidden="true"></i> ' + toggle[0], click: async () => {
                const data = new FormData(); data.set('action', 'library_rule_active'); data.set('id', rule.id); data.set('active', toggle[1]);
                try { const payload = await ui.postForm(api, data); await afterSave(payload.message); } catch (error) { ui.showFormError(form, error.message); }
            } } : null, closeButton].filter(Boolean));
            dialog.open();
        } catch (error) { ui.showToast(error.message, 'error'); }
    }

    async function openRule(id) {
        try {
            const rule = (await ui.fetchJson(api, { action: 'rule_get', id })).rule;
            state.dialog = { kind: 'rule', rule };
            setDialog({ kicker: 'Rule', title: shortTitle(rule.rule_name), context: sourceLine(rule), badge: ruleStatusChip(rule) + (Number(rule.is_demo) ? ' ' + demoChip : ''),
                info: ['About rules', 'A rule is checked against a version only when it is active and its source is confirmed.'] }, errorBox + ruleBody(rule, esc(requirementText(rule)), rule.description),
            [canManage ? { html: '<i class="fa-solid fa-pen" aria-hidden="true"></i> Edit rule', click: () => openRuleForm(rule) } : null, closeButton].filter(Boolean));
            dialog.open();
            window.CSMSCIMF?.updateContext?.();
        } catch (error) { ui.showToast(error.message, 'error'); }
    }
    function openRuleForm(rule) {
        const edit = Boolean(rule);
        const locked = edit && Number(rule.has_history);
        state.dialog = { kind: 'ruleForm', rule, submit: () => submitForm(edit ? 'rule_update' : 'rule_create', edit ? { id: rule.id } : {}) };
        setDialog({ kicker: 'Rules', title: edit ? 'Edit rule' : 'Add rule', context: edit ? rule.rule_name : '' }, errorBox + (locked ? '<p class="compliance-evidence-note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> This rule has validation history. Its source, scope, type, subject and number can no longer be changed; create a new rule instead.</p>' : '') +
            '<div class="compliance-form-grid">' + picker('compliance_reference_id', 'Source', 'Search code or title', 'Only rules from a confirmed source are checked.') +
            field('Rule name', '<input type="text" name="rule_name" maxlength="180" value="' + esc(rule?.rule_name || '') + '"/>') +
            field('Rule type', select('rule_type', RULE_TYPES, rule?.rule_type || 'MIN_TOTAL_UNITS')) +
            '<div id="ruleNumberField">' + field('Number (units)', '<input type="text" inputmode="decimal" name="numeric_value" value="' + esc(rule?.numeric_value === null || rule?.numeric_value === undefined ? '' : num(rule.numeric_value)) + '"/>', 'Total units are the units of all placements of the version.') + '</div>' +
            '<div id="ruleSubjectField">' + picker('subject_id', 'Subject', 'Search subject code or title') + '</div>' +
            field('Applies to', select('scope_type', { program: 'An academic program', curriculum: 'One curriculum' }, rule?.curriculum_id ? 'curriculum' : 'program')) + '<div id="ruleScopeField">' + picker('scope_id', 'Program or curriculum', 'Search') + '</div>' +
            field('Status', select('technical_status', { active: 'Active', inactive: 'Inactive' }, rule?.technical_status || 'active')) +
            '<div class="form-field-wide">' + field('Description (optional)', '<textarea name="description" rows="2" maxlength="4000">' + esc(rule?.description || '') + '</textarea>') + '</div></div>',
            [{ html: 'Cancel', click: closeDialog }, { html: edit ? 'Save rule' : 'Add rule', cls: 'primary-action-button', submit: true }], true);
        dialog.open();
        const refPicker = makePicker('compliance_reference_id', 'reference_list', 'references', item => ({ label: [item.reference_code || item.title, item.issuing_body].filter(Boolean).join(' — '), code: item.reference_code || '', title: item.issuing_body || '' }));
        const subjectPicker = makePicker('subject_id', 'subject_options', 'subjects', item => ({ label: item.subject_code + ' — ' + item.subject_title, code: item.subject_code, title: item.subject_title }));
        let scopePicker = null;
        const typeSelect = form.elements.rule_type, scopeSelect = form.elements.scope_type;
        const syncType = () => {
            const type = typeSelect.value;
            $('ruleNumberField').hidden = type === 'REQUIRED_SUBJECT';
            $('ruleSubjectField').hidden = !['REQUIRED_SUBJECT', 'MIN_SUBJECT_UNITS', 'MAX_SUBJECT_UNITS'].includes(type);
        };
        const syncScope = () => {
            const isProgram = scopeSelect.value === 'program';
            $('scope_idSearch').value = ''; $('scope_idId').value = '';
            scopePicker = makePicker('scope_id', isProgram ? 'program_options' : 'curriculum_options', isProgram ? 'programs' : 'curricula',
                item => isProgram ? { label: item.program_code + ' — ' + item.program_name, code: item.program_code, title: item.program_name } : { label: item.curriculum_code + ' — ' + item.curriculum_name, code: item.curriculum_code, title: item.curriculum_name });
            $('scope_idSearch').placeholder = isProgram ? 'Search program code or name' : 'Search curriculum code or name';
        };
        typeSelect.addEventListener('change', syncType); scopeSelect.addEventListener('change', syncScope);
        syncType(); syncScope();
        if (edit) {
            refPicker?.setSelected({ id: rule.compliance_reference_id, reference_code: rule.reference_code, title: rule.reference_title, issuing_body: rule.issuing_body }, false);
            if (rule.subject_id) subjectPicker?.setSelected({ id: rule.subject_id, subject_code: rule.subject_code, subject_title: rule.subject_title }, false);
            if (rule.academic_program_id) scopePicker?.setSelected({ id: rule.academic_program_id, program_code: rule.program_code, program_name: rule.program_name }, false);
            else if (rule.curriculum_id) scopePicker?.setSelected({ id: rule.curriculum_id, curriculum_code: rule.curriculum_code, curriculum_name: rule.curriculum_name }, false);
        }
    }
    $('ruleAdd')?.addEventListener('click', () => openRuleForm(null));

    // ---------- source dialogs ----------
    async function openSource(id) {
        try {
            const ref = (await ui.fetchJson(api, { action: 'reference_get', id })).reference;
            state.dialog = { kind: 'source', reference: ref };
            const events = ref.evidence_events || [];
            const fingerprint = sha => '<span class="compliance-sha"><span class="compliance-sha__label">File fingerprint (SHA-256)</span><code title="' + esc(sha) + '">' + esc(sha.length > 24 ? sha.slice(0, 12) + '…' + sha.slice(-8) : sha) + '</code><button type="button" class="compliance-copy" data-copy="' + esc(sha) + '" aria-label="Copy file fingerprint (SHA-256)" title="Copy"><i class="fa-regular fa-copy" aria-hidden="true"></i></button></span>';
            const cards = events.map(e => '<li class="compliance-evidence-card"><div class="compliance-evidence-card__head">' + chip(EVIDENCE_RESULT[e.result] || EVIDENCE_RESULT.not_assessed) + '<span class="compliance-evidence-card__about">' + esc(SUBJECTS[e.verification_subject] || e.verification_subject) + '</span><span class="compliance-evidence-card__when"' + (e.recorded_by_username ? ' title="Recorded by ' + esc(e.recorded_by_username) + '"' : '') + '>' + esc(dateTime(e.created_at)) + '</span></div>' +
                (e.evidence_locator ? '<p class="compliance-evidence-card__locator">' + esc(e.evidence_locator) + '</p>' : '') + (e.evidence_sha256 ? fingerprint(String(e.evidence_sha256)) : '') + (e.rationale ? '<p class="compliance-evidence-card__why">' + esc(evidenceRationale(e.rationale)) + '</p>' : '') + '</li>').join('');
            const link = ref.source_url ? '<a href="' + esc(ref.source_url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(ref.source_url) + '">' + esc(String(ref.source_url).replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] || ref.source_url) + ' <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>' : '—';
            setDialog({ kicker: 'Source', title: ref.reference_code || ref.title, context: ref.reference_code ? ref.title : '' }, errorBox +
                sectionHead('Details', '<span class="compliance-section-chips">' + chip(SOURCE_STATUS[ref.verification_status] || SOURCE_STATUS.draft) + (Number(ref.is_demo) ? ' ' + demoChip : '') + '</span>') + grid([
                    ['Issuing body', esc(ref.issuing_body || '—') + (CATEGORIES[ref.reference_type] ? ' <span class="csms-sub">' + esc(CATEGORIES[ref.reference_type]) + '</span>' : '')],
                    ['Year', esc(ref.reference_year || '—') + (ref.effective_date ? ' <span class="csms-sub">effective ' + esc(ref.effective_date) + '</span>' : '')],
                    ['Kind', esc(SOURCE_KINDS[ref.source_kind] || ref.source_kind)], ['Link', link], ['Rules using it', String(Number(ref.rule_count || 0))],
                    ref.notes ? ['Notes', esc(ref.notes), true] : null
                ]) + evidenceHead('evidenceTipDetail', 'Evidence (' + events.length + ')', EVIDENCE_TEXT + ' ' + SOURCE_CONFIRM_TEXT) +
                (cards ? '<ul class="compliance-evidence-list" aria-label="Evidence">' + cards + '</ul>' : '<p class="compliance-none">No evidence has been recorded for this source yet.</p>'),
            [canVerify ? { html: '<i class="fa-solid fa-stamp" aria-hidden="true"></i> Record evidence', click: () => openEvidenceForm(ref) } : null, canManage ? { html: '<i class="fa-solid fa-pen" aria-hidden="true"></i> Edit source', click: () => openSourceForm(ref) } : null, closeButton].filter(Boolean));
            dialog.open();
            window.CSMSCIMF?.updateContext?.();
        } catch (error) { ui.showToast(error.message, 'error'); }
    }
    function openSourceForm(ref) {
        const edit = Boolean(ref);
        const statuses = edit ? { draft: 'Draft', verified: 'Source confirmed', inactive: 'Inactive' } : { draft: 'Draft', inactive: 'Inactive' };
        state.dialog = { kind: 'sourceForm', reference: ref, submit: () => submitForm(edit ? 'reference_update' : 'reference_create', edit ? { id: ref.id, supersedes_reference_id: ref.supersedes_reference_id || '' } : {}) };
        setDialog({ kicker: 'Sources', title: edit ? 'Edit source' : 'Add source', context: edit ? ref.reference_code || ref.title : '' }, errorBox + evidenceHead('evidenceTipForm', 'About evidence') + '<p class="compliance-evidence-note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> A new source starts as Draft. "Source confirmed" is reached by recording a confirmed document-identity evidence assessment.</p>' +
            '<div class="compliance-form-grid">' + field('Category', select('reference_type', CATEGORIES, ref?.reference_type || 'CHED')) + '<label class="form-field"><span>Document kind</span>' + kindSelect(ref?.source_kind || 'regulatory_document') + '<small id="sourceKindHelp">' + esc(sourceLabels.KIND_HELP) + '</small></label>' +
            field('Code (for example CMO 25 s.2015)', '<input type="text" name="reference_code" maxlength="120" value="' + esc(ref?.reference_code || '') + '"/>') + field('Title', '<input type="text" name="title" maxlength="255" value="' + esc(ref?.title || '') + '"/>') +
            field('Issuing body', '<input type="text" name="issuing_body" maxlength="180" value="' + esc(ref?.issuing_body || '') + '"/>') + field('Effective date (optional)', '<input type="date" name="effective_date" value="' + esc(ref?.effective_date || '') + '"/>') +
            field('Link (optional, http or https)', '<input type="url" name="source_url" maxlength="1000" value="' + esc(ref?.source_url || '') + '"/>') + field('Source status', select('verification_status', statuses, ref?.verification_status || 'draft')) +
            '<div class="form-field-wide">' + field('Notes (optional)', '<textarea name="notes" rows="2">' + esc(ref?.notes || '') + '</textarea>') + '</div></div>',
            [{ html: 'Cancel', click: closeDialog }, { html: edit ? 'Save source' : 'Add source', cls: 'primary-action-button', submit: true }], true);
        dialog.open();
    }
    $('sourceAdd')?.addEventListener('click', () => openSourceForm(null));
    function openEvidenceForm(ref) {
        state.dialog = { kind: 'evidence', reference: ref, submit: () => submitForm('reference_evidence', { id: ref.id }) };
        setDialog({ kicker: 'Source', title: 'Record evidence', context: ref.reference_code || ref.title }, errorBox + '<p class="compliance-evidence-note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> Evidence is a locator and fingerprint recorded by a person. It is not a stored document. Nothing is uploaded.</p>' +
            '<div class="compliance-form-grid">' + '<label class="form-field"><span>About</span>' + select('verification_subject', SUBJECTS, 'document_identity') + '<small id="evidenceAboutHelp" aria-live="polite"></small></label>' + field('Result', select('result', { confirmed: 'Confirmed', not_confirmed: 'Not confirmed', not_assessed: 'Not assessed' }, 'confirmed')) +
            '<div class="form-field-wide">' + field('Locator (file name, address or page)', '<input type="text" name="evidence_locator" maxlength="1000"/>') + '</div>' + '<div class="form-field-wide">' + field('SHA-256 fingerprint (64 hexadecimal characters, optional)', '<input type="text" name="evidence_sha256" maxlength="64" autocomplete="off"/>') + '</div>' +
            '<div class="form-field-wide">' + field('Rationale', '<textarea name="rationale" rows="3" maxlength="2000"></textarea>') + '</div></div>',
            [{ html: 'Cancel', click: () => openSource(ref.id) }, { html: 'Record assessment', cls: 'primary-action-button', submit: true }], true);
        // One help line that follows the chosen "About".
        const about = form.elements.verification_subject;
        const aboutHelp = () => { $('evidenceAboutHelp').textContent = (sourceLabels.EVIDENCE_SUBJECTS.find(item => item.value === about.value) || {}).help || ''; };
        about.setAttribute('aria-describedby', 'evidenceAboutHelp');
        about.addEventListener('change', aboutHelp);
        aboutHelp();
        dialog.open();
    }

    // ---------- past check dialog, and the rule check (opened from Check version or from a past check) ----------
    async function openRun(id) {
        try {
            const run = (await ui.fetchJson(api, { action: 'run_get', id })).run;
            state.dialog = { kind: 'run', run };
            setDialog({ kicker: 'Past check', title: run.curriculum_code + ' · ' + run.version_label, context: run.program_code + ' · checked ' + dateTime(run.created_at) + ' by ' + personName(run) },
                '<p class="compliance-summary"><span class="compliance-summary__chips">' + countsHtml(run) + '</span></p><div class="csms-page-table" id="runResultsList">' + resultsList(run, 'run') + '</div>', [closeButton], true);
            $('runResultsList').addEventListener('click', event => resultsClick(event, () => state.dialog?.run));
            $('runResultsList').addEventListener('keydown', event => resultsKey(event, () => state.dialog?.run));
            dialog.open();
            window.CSMSCIMF?.updateContext?.();
        } catch (error) { ui.showToast(error.message, 'error'); }
    }
    const ruleCheckEl = $('ruleCheckDialog');
    const ruleCheck = ui.createModal(ruleCheckEl, { restoreFocus: () => $('complianceViews').querySelector('[role="tab"][aria-selected="true"]') });
    // Its own Escape: closes only the rule check, not a past-check dialog under it.
    ruleCheckEl.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
    function openRuleCheck(result) {
        if (!result) return;
        const section = (label, html) => '<section class="compliance-check-section"><h3 class="csms-modal-heading">' + label + '</h3>' + html + '</section>';
        const text = value => '<p>' + esc(value || '—') + '</p>';
        const needsWhy = ['FAIL', 'NOT_EVALUATED'].includes(result.result_status);
        const why = needsWhy ? oneSentence(result.missing_data_text) || oneSentence(result.explanation) || 'The stored data does not show what this rule needs.' : '';
        $('ruleCheckTitle').textContent = shortTitle(result.rule_name_snapshot);
        $('ruleCheckSource').textContent = sourceLine(result);
        $('ruleCheckBadge').innerHTML = resultChip(result.result_status);
        $('ruleCheckBody').innerHTML = section('Requirement', text(result.requirement_snapshot)) + (hasValue(result.actual_value_snapshot) ? section('Found', text(result.actual_value_snapshot)) : '') + (why ? section('Why', text(why)) : '');
        ruleCheck.open();
    }

    // ---------- CIMF reads what the page shows; it never runs or changes validation ----------
    window.CSMSPageCIMFContext = () => {
        const out = { academic_program_id: programId(), curriculum_id: curriculumId(), curriculum_version_id: versionId() };
        const d = state.dialog;
        if (d?.kind === 'rule') out.rule_id = d.rule.id;
        else if (d?.kind === 'source') out.reference_id = d.reference.id;
        else if (d?.kind === 'run') { out.run_id = d.run.id; out.curriculum_version_id = d.run.curriculum_version_id; }
        else if (state.view === 'results' && state.run) out.run_id = state.run.id;
        return out;
    };

    // ---------- start ----------
    window.addEventListener('popstate', () => { const view = new URLSearchParams(window.location.search).get('view') || 'results'; showView(view, false); });
    async function start() {
        showView(state.view, false);
        if (state.view === 'results') resultsStates('loading');
        try {
            if (!(await ui.fetchJson(api, { action: 'context_options', level: 'program', search: '' })).options.length && state.view === 'results') { resultsStates('noVersion'); }
        } catch (error) { ui.showToast(error.message || 'Programs could not be loaded.', 'error'); }
        setTimeout(() => { if (state.view === 'results' && !versionId() && !state.run) resultsStates('noVersion'); }, 4000);
    }
    start();
}());
