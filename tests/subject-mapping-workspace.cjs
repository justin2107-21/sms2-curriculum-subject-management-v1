'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
class Element {
    constructor(id) {
        Object.assign(this, { id, value: '', hidden: false, disabled: false, textContent: '', handlers: {}, attributes: {}, children: [], style: {},
            dataset: {}, clientWidth: 1000, clientHeight: 600, scrollLeft: 0, scrollTop: 0 });
        this.classes = new Set(); this.scrollIntoView = () => { this.scrolled = true; };
        this.classList = { toggle: (name, on) => on ? this.classes.add(name) : this.classes.delete(name),
            add: name => this.classes.add(name), remove: name => this.classes.delete(name) };
    }
    set innerHTML(value) {
        this.html = value; this.firstElementChild = value ? { style: {} } : null;
        this.graphElements = [];
        if (this.id === 'mappingRelationshipCanvas') {
            for (const match of value.matchAll(/<(button|path)[^>]*data-(open-relationship-mapping|graph-link)="(\d+)"[^>]*>/g)) {
                const node = new Element(match[1]);
                node.dataset[match[2] === 'graph-link' ? 'graphLink' : 'openRelationshipMapping'] = match[3];
                this.graphElements.push(node);
            }
        }
    }
    get innerHTML() { return this.html || ''; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name]; }
    removeAttribute(name) { delete this.attributes[name]; }
    replaceChildren(...items) { this.children = items; this.innerHTML = ''; }
    add(item) { this.children.push(item); }
    focus() {}
    select() { this.selected = true; }
    requestSubmit() { return this.handlers.submit && this.handlers.submit({ preventDefault() {} }); }
    reset() {}
    reportValidity() { return true; }
    querySelector(selector) { return el(this.id + '-save'); }
    querySelectorAll(selector) { return (this.graphElements || []).filter(node => selector === '[data-graph-link]' ? node.dataset.graphLink != null : selector === '[data-open-relationship-mapping]' && node.dataset.openRelationshipMapping != null); }
    setPointerCapture() {}
    contains() { return false; }
    get parentElement() { return this._parent || (this._parent = { querySelector: () => null, contains: () => false }); }
}
const elements = new Map();
const el = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
const program = { id: 1, program_code: 'BSIT', program_name: 'Information Technology', program_type: 'College' };
const curriculum = { id: 2, academic_program_id: 1, curriculum_code: 'IT-2026', curriculum_name: 'Information Technology' };
const version = { id: 3, curriculum_id: 2, version_label: 'V1' };
const row = (id, changes = {}) => ({ id, subject_id: id, curriculum_version_id: 3, academic_program_id: 1,
    curriculum_id: 2, program_code: 'BSIT', curriculum_code: 'IT-2026', curriculum_name: 'IT', version_label: 'V1',
    subject_code: 'S' + id, subject_title: 'Subject ' + id, units: 0.1, year_level: '1st Year', semester: '1st Semester', is_required: 1, ...changes });
let mappings = Array.from({ length: 52 }, (_, index) => row(index + 1));
const edge = { id: 1, curriculum_version_id: 3, subject_id: 2, required_subject_id: 1,
    requirement_type: 'prerequisite', subject_code: 'S2', subject_title: 'Subject 2', required_subject_code: 'S1', required_subject_title: 'Subject 1' };
let requirements = [edge];
let outcomeLinks = [{ id: 501, placement_id: 101, outcome_id: 1 }, { id: 502, placement_id: 102, outcome_id: 1 }];
let workspaceEditable = true, removeRefusal = false;
const IT = n => ({ id: n, outcome_code: 'IT' + String(n).padStart(2, '0'), outcome_text: 'Outcome text number ' + n + ' of the BSIT graduate outcomes', document_code: 'CHED Memorandum Order No. 25, series of 2015', source_section: 'Section 6.3', printed_page: 8, pdf_page_index: 8, coverage_status: 'not_assessed', mapping_count: 0 });
let outcomeRows = [{ ...IT(1), outcome_text: 'Apply knowledge of computing, science, and mathematics appropriate to the discipline', mapping_count: 2 }];
let cloRows = [];
const selectors = {}, calls = [], posted = [];
let delayedVersion = null;
let previewValidation = {valid:true, conflicts:[], relationships:[]};
let delayedTrace = null, delayNextTrace = false;
const root = el('subjectMappingWorkspace');
root.dataset = { programApi: 'programs', curriculumApi: 'curricula', versionApi: 'versions', subjectApi: 'subjects',
    assignmentApi: 'mappings', requirementApi: 'requirements', outcomeApi: 'outcomes', canViewPrograms: '1', canViewSubjects: '1', canManageMappings: '1', canManageOutcomes: '1', canAddMappings: '1', canViewPrerequisites: '1', canManageClos: '1', canManagePlans: '1', cloApi: 'clos' };
el('mappingHighlightPrerequisites').setAttribute('aria-pressed', false);
function autocomplete(config) {
    let selected = null;
    const instance = { clear(notify = true) { selected = null; config.input.value = ''; config.valueInput.value = ''; if (notify) config.onClear?.(); },
        setSelected(item, notify = true) { selected = item; config.valueInput.value = String(config.getId(item)); config.input.value = config.format(item).label; if (notify) config.onSelect?.(item); },
        hasSelection: () => Boolean(selected), getSelectedLabel: () => selected ? config.format(selected).label : '', refresh() {},
        config };
    selectors[config.input.id] = instance;
    return instance;
}
const paginated = (key, rows, params) => ({ [key]: rows.slice((Number(params.page || 1) - 1) * 50, Number(params.page || 1) * 50),
    pagination: { page: Number(params.page || 1), total_records: rows.length, total_pages: Math.ceil(rows.length / 50) || 1 } });
const ui = {
    ...require('./search-ranking.cjs'),
    escapeHtml: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    formatUnits: value => String(Number(value)), debounce: fn => fn,
    createModal: element => ({ open() { element.hidden = false; }, close() { element.hidden = true; } }),
    createAutocomplete: autocomplete,
    createCascadingAutocomplete(config) {
        const instances = config.levels.map((level, index) => autocomplete({ ...level,
            onSelect(item) { instances.slice(index + 1).forEach(selector => selector.clear(false)); config.onChange(index, item, item.id, 'select'); },
            onClear() { instances.slice(index + 1).forEach(selector => selector.clear(false)); config.onChange(index, null, '', 'clear'); } }));
        return { get: index => instances[index], setContext(items) { instances.forEach((selector,index)=>selector.setSelected(items[index],false)); }, clear() { instances.forEach(selector=>selector.clear(false)); } };
    },
    async fetchJson(endpoint, params) {
        calls.push({ endpoint, params });
        if (endpoint === 'outcomes' && params.action === 'workspace' && String(params.curriculum_version_id) === '21') return { context: { version_id: 21, version_label: 'V1', program_code: 'STEM', editable: true }, catalog_available: false, outcomes: [], placements: [{ placement_id: 900, subject_id: 9, subject_code: 'G1', subject_title: 'General 1', year_level: 'Grade 11', semester: '1st Semester' }], mappings: [], limitations: {} };
        if (endpoint === 'outcomes' && params.action === 'workspace' && String(params.curriculum_version_id) === '22') return { context: { version_id: 22, version_label: 'Empty', program_code: 'BSIT', editable: true }, catalog_available: true, outcomes: outcomeRows, placements: [], mappings: [], limitations: {} };
        if (endpoint === 'outcomes' && params.action === 'workspace') return {context:{version_id:3,version_label:'V1',program_code:'BSIT',curriculum_name:'Information Technology',editable:workspaceEditable},
            outcomes:outcomeRows,
            placements:mappings.map(m=>({...m,placement_id:m.id+100})),mappings:outcomeLinks,limitations:{}};
        if (endpoint === 'clos' && params.action === 'workspace') return { placement: { placement_id: Number(params.placement_id), curriculum_version_id: 3, subject_code: 'S1', subject_title: 'Subject 1', version_label: 'V1', year_level: '1st Year', semester: '1st Semester' }, editable: workspaceEditable, clos: cloRows, alignments: [], plans: [], parent_mappings: [], disclaimer: 'Planning records.' };
        if (params.action === 'preview_placement') return {validation: previewValidation};
        if (endpoint === 'mappings' && params.subject_id && delayNextTrace) {
            delayNextTrace = false;
            return new Promise(resolve => { delayedTrace = () => resolve(paginated('mappings', [row(999, {subject_id:Number(params.subject_id)})], params)); });
        }
        if (endpoint === 'mappings' && String(params.curriculum_version_id) === '88') {
            return new Promise(resolve => { delayedVersion = () => resolve(paginated('mappings', [row(88, { curriculum_version_id: 88 })], params)); });
        }
        if (params.action === 'get') return endpoint === 'programs' ? { program } : endpoint === 'curricula' ? { curriculum } : { version };
        if (endpoint === 'mappings') return paginated('mappings', mappings.filter(item =>
            (!params.academic_program_id || String(item.academic_program_id) === String(params.academic_program_id)) &&
            (!params.curriculum_id || String(item.curriculum_id) === String(params.curriculum_id)) &&
            (!params.curriculum_version_id || String(item.curriculum_version_id) === String(params.curriculum_version_id)) &&
            (!params.subject_id || Number(item.subject_id) === Number(params.subject_id))), params);
        if (endpoint === 'requirements') return paginated('relationships', requirements, params);
        return paginated(endpoint, [], params);
    },
    clearFormError() {}, showFormError(element, message) { element.error = message; }, showToast() {}, setFormSubmitting() {},
    async postForm(endpoint, payload) {
        posted.push(Object.fromEntries(payload));
        if (endpoint === 'outcomes') {
            if (payload.get('action') === 'remove') {
                if (removeRefusal) throw new Error('Withdraw dependent CLO alignments before removing this graduate-outcome mapping.');
                outcomeLinks = outcomeLinks.filter(link => link.id !== Number(payload.get('mapping_id')));
            }
            if (payload.get('action') === 'add') outcomeLinks.push({ id: 600 + outcomeLinks.length, placement_id: Number(payload.get('placement_id')), outcome_id: Number(payload.get('outcome_id')) });
            return { message: 'Saved' };
        }
        if (payload.get('action') === 'remove') mappings = mappings.filter(item => item.id !== Number(payload.get('id')));
        if (payload.get('action') === 'update_mapping') {
            const mapping = mappings.find(item => item.id === Number(payload.get('id')));
            Object.assign(mapping, { year_level: payload.get('year_level'), semester: payload.get('semester'), is_required: payload.get('is_required') });
        }
        if (payload.get('action') === 'map_subject') mappings.push(row(99, { units: 3, subject_id: Number(payload.get('subject_id')),
            year_level: payload.get('year_level'), semester: payload.get('semester'), is_required: payload.get('is_required') }));
        return { message: 'Saved' };
    }
};
class FormDataMock extends Map {
    constructor(form) {
        super();
        if (form?.id === 'editMappingForm') {
            this.set('id', el('editMappingId').value); this.set('year_level', el('editMappingYear').value);
            this.set('semester', el('editMappingSemester').value); this.set('is_required', el('editMappingRequired').value);
            this.set('sequence_order', el('editMappingSequence').value);
        }
        if (form?.id === 'addMappingForm') {
            this.set('academic_program_id', el('addMappingProgramId').value); this.set('curriculum_id', el('addMappingCurriculumId').value);
            this.set('curriculum_version_id', el('addMappingVersionId').value); this.set('subject_id', el('mappingSubjectId').value);
            this.set('year_level', el('addMappingYear').value); this.set('semester', el('addMappingSemester').value); this.set('is_required', '1');
        }
    }
}
let popstateHandler = null;
const context = { window: { CurriculumUI: ui, location: new URL('http://localhost/?program_id=1&curriculum_id=2&version_id=3'), innerWidth: 1440, innerHeight: 900, addEventListener(type, fn) { if (type === 'popstate') popstateHandler = fn; }, history: {pushState(_a,_b,url) { context.window.location = new URL(url); }} },
    document: { getElementById: el, createElement: () => Object.assign(new Element('option'), { offsetWidth: 320, offsetHeight: 60 }),
        body: { appended: [], appendChild(node) { this.appended.push(node); } }, keyHandlers: [], pointerHandlers: [], addEventListener(type, fn) { if (type === 'keydown') this.keyHandlers.push(fn); if (type === 'pointerdown') this.pointerHandlers.push(fn); } },
    Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    URL, URLSearchParams, FormData: FormDataMock, setTimeout, clearTimeout, console };
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/subject-mapping-data.js', 'utf8'), context);
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/subject-mapping-graph.js', 'utf8'), context);
const data = context.window.SubjectMappingData;
assert.equal(data.unitCents(mappings), 520, 'decimal unit totals must be exact');
const badRows = [row(1), row(2, { subject_id: 1 }), row(3, { subject_id: 1, semester: '2nd Semester' }), row(4, { year_level: '  ', semester: null, is_required: null })];
const issues = data.review(badRows);
assert.equal(issues.duplicates.length, 2, 'different semester placements are not duplicates');
assert.equal(issues.missingYear.length, 1); assert.equal(issues.missingSemester.length, 1); assert.equal(issues.placement.length, 1);
const cover = data.outcomeReview([{ id: 1 }, { id: 2 }, { id: 3 }], [{ placement_id: 10 }, { placement_id: 11 }], [{ placement_id: 10, outcome_id: 1 }, { placement_id: 10, outcome_id: 3 }]);
assert.deepEqual(cover.outcomesNoSubject.map(o => o.id), [2]); assert.deepEqual(cover.subjectsNoOutcome.map(p => p.placement_id), [11]);
assert.equal(JSON.stringify(data.outcomeReview([], [], [])), '{"outcomesNoSubject":[],"subjectsNoOutcome":[]}');
assert.equal(data.edges(mappings, [edge, edge, { ...edge, requirement_type: 'corequisite' }, { ...edge, subject_id: 999 }]).length, 1);
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/outcomes-presentation.js', 'utf8'), context);
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/placement-groups.js', 'utf8'), context);
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/subject-mapping-matrix.js', 'utf8'), context);
vm.runInNewContext(fs.readFileSync('js/csms-review.js', 'utf8'), context);
vm.runInNewContext(fs.readFileSync('js/csms-viewport-tip.js', 'utf8'), context);
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/subject-mapping-final.js', 'utf8'), context);
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };
const click = (id, selector, dataset) => el(id).handlers.click({ target: { closest: name => name === selector ? { dataset } : null } });
const rowCount = () => (el('mappingMap').innerHTML.match(/<td class="map-table__code[ "][^>]*>/g) || []).length;
const terms = () => [...el('mappingMap').innerHTML.matchAll(/<tr class="map-table__term"><th colspan="\d+" scope="colgroup"><span>([^<]*)<\/span>/g)].map(m => m[1]);
(async () => {
    await settle();
    // Slice 1: the Curriculum Map tab is a read-only, Builder-style list of the version's placements.
    assert.equal(el('mappingVersionFilter').value, '3');
    assert.deepEqual(terms(), ['1st Year · 1st Semester · 52 subjects']);
    assert.equal(rowCount(), 52); assert.equal(el('mappingCount').textContent, '52 subjects');
    assert.ok(!/data-open-mapping|data-map-year|Place Subject|data-connection/.test(el('mappingMap').innerHTML), 'no placement editing, pills or prerequisite connections in the map');
    // Matrix: outcome columns with full text, check marks, footer counts from the visible rows.
    assert.ok(el('mappingMap').innerHTML.includes('aria-describedby="outcomeTip" data-tip="Apply knowledge of computing'), 'outcome header: viewport tooltip text and aria-describedby');
    assert.ok(!/<th[^>]*map-table__outcome[^>]*title=/.test(el('mappingMap').innerHTML), 'no native title tooltip on the outcome headers');
    {   // Full-height map, the page scrolls; only a floating copy of the header row follows it (no inner scroller, no sticky columns).
        const css = fs.readFileSync('modules/curriculum/assets/subject-mapping-final.css', 'utf8');
        const scrollRules = [...css.matchAll(/\.map-scroll[^{]*\{([^}]*)\}/g)].map(m => m[1]).join(';');
        assert.ok(!/max-height/.test(scrollRules) && /overflow-x: auto; overflow-y: hidden/.test(scrollRules), 'map card: no max-height, sideways scroll only');
        // Only the group-row label text keeps its sticky-left (unchanged); no cell is sticky.
        assert.ok(![...css.matchAll(/(\.map-table[^{]*)\{([^}]*)\}/g)].some(m => /position: sticky/.test(m[2]) && !/__term th span\s*$/.test(m[1])), 'no sticky header cells, columns, group rows or totals row');
        assert.equal(typeof context.window.SubjectMappingMatrix.floatingHeader, 'function', 'floating header row');
        assert.match(css, /\.map-float-head \{ position: fixed;[^}]*background: #fff;[^}]*box-shadow/, 'floating header: fixed, opaque, shadow');
    }
    // Outcome tooltip: one element on <body>, fixed to the viewport; flips left near the right edge; hover / focus / Escape / mouse-out.
    {
        const trigger = { dataset: { tip: 'Full outcome text IT13' }, contains: node => node === trigger, getBoundingClientRect: () => ({ left: 1380, right: 1430, top: 200, bottom: 230 }) };
        trigger.closest = () => trigger;
        const tipNode = () => context.document.body.appended.find(node => node.id === 'outcomeTip');
        root.handlers.mouseover({ target: trigger });
        assert.equal(tipNode().attributes.role, 'tooltip'); assert.equal(tipNode().hidden, false); assert.equal(tipNode().textContent, 'Full outcome text IT13');
        assert.equal(tipNode().style.left, '1110px', 'flips to the left of the trigger near the right edge'); assert.equal(tipNode().style.top, '236px');
        context.document.keyHandlers.forEach(fn => fn({ key: 'Escape' }));
        assert.equal(tipNode().hidden, true, 'Escape closes'); assert.equal(tipNode().textContent, '', 'a closed tooltip describes nothing');
        root.handlers.focusin({ target: trigger }); assert.equal(tipNode().hidden, false, 'opens on keyboard focus (the last input was a key)');
        root.handlers.mouseover({ target: trigger }); assert.equal(tipNode().hidden, false, 'hovering an open tooltip never closes it');
        root.handlers.mouseout({ target: trigger, relatedTarget: null }); assert.equal(tipNode().hidden, false, 'mouse-out closes after a short delay, not at once');
        root.handlers.mouseover({ target: trigger }); await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(tipNode().hidden, false, 'coming back within the delay keeps it open');
        root.handlers.mouseout({ target: trigger, relatedTarget: null }); await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(tipNode().hidden, true, 'mouse-out closes');
        // Focus that follows a pointer press (a click, a dialog's initial focus) never opens it.
        context.document.pointerHandlers.forEach(fn => fn({}));
        root.handlers.focusin({ target: trigger }); assert.equal(tipNode().hidden, true, 'pointer focus does not open the tooltip');
        root.handlers.focusout({ target: trigger });
        assert.equal(context.document.body.appended.filter(node => node.id === 'outcomeTip').length, 1, 'one tooltip element');
    }
    assert.ok(el('mappingMap').innerHTML.includes('<span class="sr-only">IT01: Apply knowledge'));
    assert.equal((el('mappingMap').innerHTML.match(/map-cell--on/g) || []).length, 2 + 1, 'two mapped cells plus the legend sample');
    assert.ok(el('mappingMap').innerHTML.includes('<th colspan="2" scope="row">Subjects mapped</th><td class="map-table__cell">2</td>'));
    assert.equal(context.window.SubjectMappingMatrix.mapCell(false).includes('not mapped'), true);
    assert.equal(el('mappingBuilderLink').hidden, false);
    assert.equal(el('mappingBuilderLink').href, 'curriculum_builder.php?program_id=1&curriculum_id=2&version_id=3');
    assert.equal(el('mappingBuilderLinkLabel').textContent, 'Open in Builder', 'a version without an editable state opens the Builder read-only');
    {
        // The Builder link is a page header action at the right of the context bar (shared Builder markup), shown on every tab; no note above the map.
        const page = fs.readFileSync('modules/curriculum/pages/subject_mapping.php', 'utf8');
        const row = page.slice(page.indexOf('csms-ctx-row'), page.indexOf('id="mappingWorkspaceTabs"'));
        assert.match(row, /<div class="builder-header__actions"><div class="builder-actions"[^>]*><a class="secondary-action-button" id="mappingBuilderLink"/);
        assert.ok(!/mapAccessNote|mapAccessBar|Check mark = this subject|Read-only: this curriculum version/.test(page + fs.readFileSync('modules/curriculum/assets/subject-mapping-final.js', 'utf8')), 'no map note for any version');
        // Placement details: footer buttons, not text links.
        const footer = page.slice(page.indexOf('mapping-details-footer'), page.indexOf('</section>', page.indexOf('mapping-details-footer')));
        for (const [id, label] of [['mappingDetailsSubjectLink', 'Subject record'], ['mappingDetailsVersionLink', 'Curriculum version'], ['mappingDetailsPrerequisiteLink', 'Prerequisites']]) assert.match(footer, new RegExp('class="secondary-action-button" id="' + id + '"><i [^>]+></i> ' + label + '</a>'));
        assert.ok(!/View Subject Record|View Curriculum Version|Manage in Pre-requisite Configuration|mapping-detail-links/.test(page), 'old text links removed');
        assert.ok(page.includes('<?php if ($canViewSubjects): ?><a class="secondary-action-button" id="mappingDetailsSubjectLink"') && page.includes('<?php if ($canViewPrerequisites): ?><a class="secondary-action-button" id="mappingDetailsPrerequisiteLink"'), 'buttons keep their permission checks');
    }
    selectors.mappingVersionInput.setSelected({ ...version, status: 'active', version_role: 'unclassified', review_status: 'draft', baseline_version_id: null }); await settle();
    assert.equal(el('mappingBuilderLinkLabel').textContent, 'Edit placements in Builder', 'an editable version for an editor');
    selectors.mappingVersionInput.setSelected({ ...version, status: 'active', version_role: 'unclassified', review_status: 'approved', baseline_version_id: null }); await settle();
    assert.equal(el('mappingBuilderLinkLabel').textContent, 'Open in Builder', 'an approved version');
    selectors.mappingVersionInput.setSelected(version); await settle();
    el('mappingSubjectSearch').value = 'Subject 52'; el('mappingSubjectSearch').handlers.input();
    assert.equal(rowCount(), 1); assert.equal(el('mappingCount').textContent, '1 subject');
    el('mappingStatusFilter').value = 'mapped'; el('mappingStatusFilter').handlers.change();
    assert.match(el('mappingMap').innerHTML, /No subjects match these filters/);
    el('mappingSubjectSearch').value = ''; el('mappingSubjectSearch').handlers.input();
    el('mappingStatusFilter').value = 'unmapped'; el('mappingStatusFilter').handlers.change(); assert.equal(rowCount(), 50);
    el('mappingStatusFilter').value = ''; el('mappingYearFilter').value = '2nd Year'; el('mappingYearFilter').handlers.change();
    assert.match(el('mappingMap').innerHTML, /No subjects match these filters/);
    el('mappingYearFilter').value = ''; el('mappingYearFilter').handlers.change();
    assert.equal(rowCount(), 52);
    // Terms are grouped and ordered like the Builder; text is escaped.
    mappings = [row(1, { subject_title: '<b>x</b>', semester: '2nd Semester' }), row(2, { year_level: '2nd Year' }), row(3)];
    selectors.mappingVersionInput.setSelected(version); await settle();
    assert.deepEqual(terms(), ['1st Year · 1st Semester · 1 subject', '1st Year · 2nd Semester · 1 subject', '2nd Year · 1st Semester · 1 subject']);
    assert.ok(el('mappingMap').innerHTML.includes('&lt;b&gt;x&lt;/b&gt;'));
    // A slow response for a previous version cannot overwrite the current map.
    selectors.mappingVersionInput.setSelected({ id: 88, curriculum_id: 2, version_label: 'Slow previous version' }); await settle();
    selectors.mappingVersionInput.setSelected(version); await settle();
    delayedVersion(); await settle();
    assert.equal(el('mappingVersionFilter').value, '3'); assert.equal(rowCount(), 3);
    // Slice 3: editing. Cells are buttons; checking asks for a rationale, clearing asks for confirmation; the server's refusal is shown.
    const cell = (placement, mapping) => ({ dataset: { placement: String(placement), outcome: '1', ...(mapping ? { mapping: String(mapping) } : {}) } });
    const clickCell = target => el('mappingMap').handlers.click({ target: { closest: selector => selector === '.map-toggle' ? target : null } });
    const sendAdd = async () => { await el('mapAddForm').handlers.submit({ preventDefault() {} }); await settle(); };
    outcomeLinks = [{ id: 501, placement_id: 101, outcome_id: 1 }, { id: 502, placement_id: 102, outcome_id: 1 }];
    selectors.mappingVersionInput.setSelected(version); await settle();
    assert.match(el('mappingMap').innerHTML, /class="map-toggle" aria-pressed="false" aria-label="Map S3 to IT01"/);
    assert.match(el('mappingMap').innerHTML, /aria-pressed="true" aria-label="Remove mapping of S1 to IT01"/);
    clickCell(cell(103));
    assert.equal(el('mapAddModal').hidden, false); assert.equal(el('mapAddRationale').value, ''); assert.equal(el('mapAddRationale').selected, true);
    assert.equal(posted.length, 0, 'opening the dialog saves nothing');
    assert.equal(el('mapAddContext').textContent, 'S3 Subject 3 \u2192 IT01 Apply knowledge of computing, science, and mathematics appropriate to the discipline'); assert.equal(el('mapAddContext').title, el('mapAddContext').textContent, 'the full text is in the title'); assert.equal(el('mapAddExample').textContent, 'IT01');
    const uiText = ['modules/curriculum/pages/subject_mapping.php', 'modules/curriculum/assets/subject-mapping-final.js', 'modules/curriculum/assets/outcomes-presentation.js'].map(f => fs.readFileSync(f, 'utf8')).join('\n');
    for (const old of ['<span>Rationale', 'Academic rationale', '<strong>Rationale:', "fact('Rationale'", 'Edit rationale', 'Enter the rationale']) assert.ok(!uiText.includes(old), 'no user-facing "' + old + '"');
    assert.ok(uiText.includes('Why does this subject support this outcome?') && uiText.includes('One short sentence. Example: Introduces computing concepts used in') && uiText.includes('Shift+Enter adds a line'), 'new label and helper text');
    assert.ok(/<textarea id="mapAddRationale" name="rationale" rows="4" maxlength="3000" required/.test(uiText), 'still required, same field name and limit');
    await sendAdd(); assert.equal(posted.length, 0, 'a blank rationale is not sent'); assert.equal(el('mapAddModal').hidden, false);
    el('mapAddRationale').value = 'Covers IT01 through lab work.'; await sendAdd();
    assert.deepEqual([posted[0].action, posted[0].placement_id, posted[0].outcome_id, posted[0].rationale], ['add', '103', '1', 'Covers IT01 through lab work.']);
    assert.equal(el('mapAddModal').hidden, true);
    assert.match(el('mappingMap').innerHTML, /aria-label="Remove mapping of S3 to IT01"/);
    clickCell(cell(101, 501));
    assert.equal(el('mapRemoveModal').hidden, false); assert.equal(posted.length, 1, 'opening the confirmation removes nothing');
    await el('mapRemoveConfirm').handlers.click.call(el('mapRemoveConfirm')); await settle();
    assert.deepEqual([posted[1].action, posted[1].mapping_id], ['remove', '501']);
    assert.match(el('mappingMap').innerHTML, /aria-label="Map S1 to IT01"/);
    clickCell(cell(101));
    assert.equal(el('mapAddRationale').value, 'Covers IT01 through lab work.', 'last rationale is prefilled'); assert.equal(el('mapAddRationale').selected, true);
    assert.equal(posted.length, 2, 'the prefilled rationale is not saved until confirmed');
    el('mapAddModal').hidden = true;
    removeRefusal = true; clickCell(cell(102, 502));
    await el('mapRemoveConfirm').handlers.click.call(el('mapRemoveConfirm')); await settle();
    assert.match(el('mapRemoveModal').error, /Withdraw dependent CLO alignments/); assert.equal(el('mapRemoveModal').hidden, false, 'refusal keeps the dialog open');
    assert.match(el('mappingMap').innerHTML, /aria-label="Remove mapping of S2 to IT01"/, 'refused removal leaves the mapping');
    removeRefusal = false; el('mapRemoveModal').hidden = true;
    workspaceEditable = false; selectors.mappingVersionInput.setSelected(version); await settle();
    assert.ok(!/<button|map-toggle/.test(el('mappingMap').innerHTML), 'read-only version has no cell controls');
    workspaceEditable = true; selectors.mappingVersionInput.setSelected(version); await settle();
    // Subject Trace was removed (it showed placement only; the Subjects dialog and the Builder show it). Four tabs; ?tab=trace falls back to the map.
    {
        const page = fs.readFileSync('modules/curriculum/pages/subject_mapping.php', 'utf8'), js = fs.readFileSync('modules/curriculum/assets/subject-mapping-final.js', 'utf8');
        assert.ok(!/mappingTabTrace|mappingPanelTrace|mappingTraceSearch|Subject Trace/.test(page), 'no Subject Trace tab or panel in the page');
        assert.ok(!/mappingTrace|loadTrace|traceScope|'trace'/.test(js), 'no Subject Trace code in the page script');
        assert.deepEqual([...page.slice(page.indexOf('id="mappingWorkspaceTabs"'), page.indexOf('</nav>')).matchAll(/aria-controls="mappingPanel([A-Za-z]+)"/g)].map(m => m[1]), ['Map', 'Review', 'Outcomes', 'Course'], 'four tabs: Curriculum Map, Mapping Review, Graduate Outcomes, Course outcomes');
        assert.ok(['Curriculum Map', 'Mapping Review', 'Graduate Outcomes', 'Course outcomes'].every(label => page.includes('>' + label + '</button>')), 'tab labels');
        el('mappingWorkspaceTabs').handlers.click({ target: { closest: () => ({ id: 'mappingTabReview' }) } }); await settle();
        context.window.location = new URL('http://localhost/?program_id=1&curriculum_id=2&version_id=3&tab=trace'); popstateHandler(); await settle();
        assert.equal(el('mappingPanelMap').hidden, false, '?tab=trace falls back to the default tab');
        assert.equal(el('mappingPanelReview').hidden, true);
    }
    // Mapping Review: structural checks plus the two outcome-coverage checks, each a row with a count and an expandable list.
    outcomeLinks = [{ id: 501, placement_id: 101, outcome_id: 1 }, { id: 502, placement_id: 102, outcome_id: 1 }]; selectors.mappingVersionInput.setSelected(version); await settle();
    const review = () => el('mappingReviewCards').innerHTML;
    const count = key => Number(new RegExp('data-review-issue="' + key + '"[^>]*>.*?<span class="csms-check__count[^"]*">(\\d+)<\/span>').exec(review())[1]);
    const toggle = key => el('mappingReviewCards').handlers.click({ target: { closest: sel => sel === '[data-review-issue]' ? { dataset: { reviewIssue: key }, getAttribute: () => null } : null } });
    ['placement', 'duplicates', 'missingYear', 'missingSemester', 'outcomesNoSubject', 'subjectsNoOutcome'].forEach(key => assert.ok(review().includes('data-review-issue="' + key + '"'), key));
    assert.ok(!review().includes('outcomes never') && !/never reach/i.test(review()), 'no level-based check');
    assert.equal(count('missingYear'), 0); assert.equal(count('outcomesNoSubject'), 0, 'IT01 is mapped'); assert.equal(count('subjectsNoOutcome'), 1, 'S3 has no mapping');
    assert.ok(review().includes('aria-expanded="false"')); assert.ok(!/<td class="csms-ctable__code csms-code-cell">S3/.test(review()));
    assert.match(review(), /1 check needs attention · 1 item<\/p>/);
    toggle('subjectsNoOutcome');
    assert.match(review(), /aria-expanded="true"[^>]*aria-controls="reviewList-subjectsNoOutcome"/);
    assert.match(review(), /<td class="csms-ctable__code csms-code-cell">S3<\/td><td>Subject 3<\/td>/);
    assert.match(review(), /data-review-issue="outcomesNoSubject" aria-expanded="false" aria-controls="reviewList-outcomesNoSubject" disabled>/, 'a check with 0 is a muted tile, not clickable');
    el('mappingReviewCards').handlers.click({ target: { closest: sel => sel === '[data-review-issue]' ? { dataset: { reviewIssue: 'outcomesNoSubject' }, disabled: true, getAttribute: () => null } : null } });
    assert.ok(!review().includes('id="reviewList-outcomesNoSubject"') && review().includes('id="reviewList-subjectsNoOutcome"'), 'an empty check does not expand');
    toggle('subjectsNoOutcome'); assert.ok(!/<td class="csms-ctable__code csms-code-cell">S3/.test(review()), 'second click collapses');
    // Nothing is mapped: every outcome is unsupported and every placement unmapped.
    outcomeLinks = []; selectors.mappingVersionInput.setSelected(version); await settle();
    assert.equal(count('outcomesNoSubject'), 1); assert.equal(count('subjectsNoOutcome'), 3);
    toggle('outcomesNoSubject'); assert.match(review(), /<td class="csms-ctable__code csms-code-cell">IT01<\/td><td>Apply knowledge/);
    outcomeLinks = [{ id: 501, placement_id: 101, outcome_id: 1 }, { id: 502, placement_id: 102, outcome_id: 1 }, { id: 503, placement_id: 103, outcome_id: 1 }];
    selectors.mappingVersionInput.setSelected(version); await settle();
    assert.equal(count('subjectsNoOutcome'), 0); assert.equal(count('outcomesNoSubject'), 0);
    assert.match(review(), /<p class="csms-check-summary is-passed" role="status"><i class="fa-solid fa-circle-check" aria-hidden="true"><\/i>All 6 checks passed<\/p>/); assert.equal(el('mappingReviewResults').innerHTML, '');
    assert.match(review(), /<h3 class="csms-modal-heading">Structural checks<\/h3><button type="button" class="csms-check-tip"[^>]*data-tip="Selected version only\. Checks cover stored labels/, 'scope note in the heading tooltip');
    // ---- Graduate Outcomes tab: one description line, status chips with counts, one compact table; Course outcomes in its own tab.
    const tabClick = id => el('mappingWorkspaceTabs').handlers.click({ target: { closest: () => ({ id }) } });
    const rowsShown = () => (el('outcomeMatrix').innerHTML.match(/<tr class="csms-row-click/g) || []).length;
    const chipN = key => Number((el('outcomeChips').innerHTML.match(new RegExp('data-outcome-filter="' + key + '"[^>]*>[^<]*<span class="outcome-chip__n">(\\d+)')) || [])[1]);
    const chip = key => el('outcomeChips').handlers.click({ target: { closest: () => ({ dataset: { outcomeFilter: key } }) } });
    outcomeRows = [{ ...IT(1), coverage_status: 'mapped', mapping_count: 2 }, { ...IT(2), coverage_status: 'incomplete', mapping_count: 1 }, { ...IT(3), coverage_status: 'unmapped' }, ...Array.from({ length: 10 }, (_, i) => IT(i + 4))];
    outcomeRows[4].mapping_count = 1;
    selectors.mappingVersionInput.setSelected(version); await settle();
    tabClick('mappingTabOutcomes'); await settle();
    assert.equal(context.window.location.searchParams.get('tab'), 'outcomes');
    assert.deepEqual(['all', 'mapped', 'incomplete', 'unmapped', 'not_assessed'].map(chipN), [13, 1, 1, 1, 10], 'chip counts: All 13, Mapped 1, Incomplete 1, Unmapped 1, Not assessed 10');
    for (const key of ['all', 'mapped', 'incomplete', 'unmapped', 'not_assessed']) { chip(key); assert.equal(rowsShown(), chipN(key), 'rows shown equal the count of the ' + key + ' chip'); assert.match(el('outcomeChips').innerHTML, new RegExp('data-outcome-filter="' + key + '" aria-pressed="true"'), 'the active chip is marked'); }
    chip('all');
    {
        // No search box and no intro sentence; the source is an outline button in the status-tab row, named from the catalog data.
        const page = fs.readFileSync('modules/curriculum/pages/subject_mapping.php', 'utf8');
        assert.ok(!/outcomeSearch|Search code or description|outcomeIntro|Official outcomes from CHED|Checks the placements and recorded outcome mappings/.test(page), 'no outcome search, intro sentence or Mapping Review note');
        const toolbar = page.slice(page.indexOf('id="outcomeToolbar"'), page.indexOf('id="outcomeZero"'));
        assert.match(toolbar, /id="outcomeChips"[^]*<button type="button" class="secondary-action-button outcome-source-button" id="viewSourceDetails"[^>]*><i class="fa-solid [^"]+" aria-hidden="true"><\/i> <span id="viewSourceLabel"><\/span><\/button>/, 'source button after the status tabs, label empty until data');
        assert.equal(el('viewSourceLabel').textContent, 'Source: CMO 25 s.2015 §6.3'); assert.equal(el('viewSourceDetails').hidden, false); assert.equal(el('viewSourceDetails').disabled, false);
        assert.match(page, /id="sourceDetailsModal"[^]*?<p class="source-details-lead">Links show curriculum design, not student attainment or compliance\.<\/p><div id="outcomeSources"><\/div>/, 'the sentence opens the Source details dialog');
        const label = window => window.OutcomesPresentation.sourceLabel;
        assert.equal(label(context.window)({ outcomes: [{ document_code: 'DepEd Order No. 8', source_section: 'Annex B' }] }), 'DepEd Order No. 8 Annex B', 'another form is shown as recorded');
        assert.equal(label(context.window)({ outcomes: [] }), '', 'no outcomes, no label');
    }
    assert.equal(el('outcomeZero').hidden, true, 'links exist: no zero-state line');
    assert.match(el('outcomeMatrix').innerHTML, /<td class="csms-ctable__code csms-code-cell"><span>IT01<\/span>/); assert.ok(el('outcomeMatrix').innerHTML.includes('class="outcome-text" title="Outcome text number 1'), 'full text in the tooltip, two lines clamped by CSS');
    for (const [label, tip] of [['Mapped', 'Linked to subjects and reviewed as complete.'], ['Not assessed', 'Linked to subjects, not yet reviewed.'], ['Incomplete', 'Reviewed: needs more subject links.'], ['Unmapped', 'No subject is linked to this outcome.']]) {
        assert.ok(el('outcomeMatrix').innerHTML.includes('outcome-status-tip') && new RegExp('tabindex="0" aria-describedby="outcomeTip" data-tip="' + tip.replace(/[.:]/g, '\\$&') + '">' + label + '<span class="sr-only">: ').test(el('outcomeMatrix').innerHTML), label + ' chip: focusable tooltip with its meaning');
        assert.ok(context.window.OutcomesPresentation.sources({ outcomes: [IT(1)] }).includes('</span></dt><dd>' + tip + '</dd>'), label + ' meaning at the bottom of Source details');
    }
    assert.match(el('outcomeMatrix').innerHTML, /<td class="csms-ctable__num">2<\/td>/); assert.match(el('outcomeMatrix').innerHTML, />View links<\/button>/);
    assert.ok(!/outcomeOverview|outcomeCoverage|academic-notice/.test(fs.readFileSync('modules/curriculum/pages/subject_mapping.php', 'utf8')), 'no stat cards, coverage dropdown or yellow banner');
    el('outcomeMatrix').handlers.click({ target: { closest: () => ({ dataset: { outcomeOpen: '1' } }) } }); assert.equal(el('outcomeViewModal').hidden, false, 'View links opens the same dialog');
    {
        // Graduate Outcomes dialog: no Record Mapping form; statement, coverage, Linked subjects, then Assess coverage as a plain section.
        const html = el('outcomeDetail').innerHTML, at = text => html.indexOf(text);
        assert.ok(!/Record Mapping|data-outcome-add|outcome-add-form|Management Actions/.test(html), 'no Record Mapping form in the dialog');
        assert.ok(!/<details|reference-action-details/.test(html), 'Assess coverage is not a collapsible');
        assert.ok(at('Graduate Outcome</h3>') >= 0 && at('Graduate Outcome</h3>') < at('Coverage Summary') && at('Coverage Summary') < at('Linked subjects') && at('Linked subjects') < at('Assess coverage</h3>'), 'order: outcome, coverage, linked subjects, assess coverage');
        assert.match(html, /data-outcome-assess="1"/); assert.match(html, /Mark Coverage Complete/); assert.match(html, /data-outcome-map="1"[^>]*>[^]*Map subjects in Curriculum Map/);
        assert.equal((html.match(/data-outcome-remove=/g) || []).length, outcomeLinks.filter(link => link.outcome_id === 1).length, 'Remove link is kept for editable versions');
        el('outcomeDetail').handlers.click({ target: { closest: selector => selector === '[data-outcome-map]' ? { dataset: { outcomeMap: '1' } } : null } });
        assert.equal(el('outcomeViewModal').hidden, true, 'the button closes the dialog'); assert.equal(el('mappingPanelMap').hidden, false, 'and shows the Curriculum Map tab'); assert.equal(context.window.location.searchParams.get('tab'), 'map'); assert.match(el('mappingMap').innerHTML, /<th scope="col" class="map-table__outcome" data-col="1"/, 'every outcome column carries data-col so it can be highlighted');
        const openOutcome = async () => { tabClick('mappingTabOutcomes'); await settle(); el('outcomeMatrix').handlers.click({ target: { closest: () => ({ dataset: { outcomeOpen: '1' } }) } }); };
        workspaceEditable = false; selectors.mappingVersionInput.setSelected(version); await settle(); await openOutcome();
        const readOnly = el('outcomeDetail').innerHTML;
        assert.ok(!/data-outcome-map|data-outcome-remove|data-outcome-assess|data-outcome-add/.test(readOnly) && /Read only/.test(readOnly) && /Linked subjects/.test(readOnly), 'a protected version: linked subjects are listed, no action is offered');
        const saved = outcomeLinks; outcomeLinks = []; workspaceEditable = true; selectors.mappingVersionInput.setSelected(version); await settle(); await openOutcome();
        assert.match(el('outcomeDetail').innerHTML, /No subjects linked yet/); assert.match(el('outcomeDetail').innerHTML, /data-outcome-map="1"/, 'the empty state has the same button');
        outcomeLinks = saved; selectors.mappingVersionInput.setSelected(version); await settle();
    }
    el('viewSourceDetails').handlers.click(); assert.equal(el('sourceDetailsModal').hidden, false);
    assert.match(el('outcomeSources').innerHTML, /Important Academic Notice/); assert.match(el('outcomeSources').innerHTML, /fingerprinted/); assert.match(el('outcomeSources').innerHTML, /adoption\/approval is not verified/); assert.match(el('outcomeSources').innerHTML, /Limitation/);
    // All counts zero: one honest line with a button that opens the Curriculum Map; counts show 0, not blank.
    outcomeRows = Array.from({ length: 13 }, (_, i) => IT(i + 1)); selectors.mappingVersionInput.setSelected(version); await settle();
    assert.equal(el('outcomeZero').hidden, false); assert.match(el('outcomeMatrix').innerHTML, /<td class="csms-ctable__num">0<\/td>/);
    el('outcomeOpenMap').handlers.click(); assert.equal(el('mappingPanelMap').hidden, false); assert.equal(context.window.location.searchParams.get('tab'), 'map');
    // Course outcomes: its own deep-linkable tab, the picker starts empty, read-only versions cannot create.
    tabClick('mappingTabCourse'); await settle();
    assert.equal(context.window.location.searchParams.get('tab'), 'course'); assert.equal(el('mappingPanelCourse').hidden, false); assert.equal(el('mappingPanelOutcomes').hidden, true);
    assert.equal(el('cloPlacementSelect').value, '', 'no subject is preselected'); assert.equal(el('cloPlacementSearch').disabled, false);
    assert.match(el('cloAssessmentContent').innerHTML, /Select a subject to view or add its course learning outcomes/);
    el('cloPlacementSearch').handlers.focus(); assert.match(el('cloPlacementOptions').innerHTML, /<div class="csms-picker__group-label" id="cloGroup\d+">1st Year \u00b7 1st Semester<\/div>/, 'grouped by year and semester, shared group header');
    assert.match(el('cloPlacementOptions').innerHTML, /role="option" aria-selected="false" class="record-autocomplete-option csms-picker__option"[^>]*><span class="record-autocomplete-code">/, 'shared picker rows');
    el('cloPlacementOptions').handlers.click({ target: { closest: () => ({ dataset: { placement: '101' } }) } }); await settle();
    assert.equal(el('cloPlacementSelect').value, '101'); assert.match(el('cloAssessmentContent').innerHTML, /No course learning outcomes recorded for this placement/); assert.ok(el('cloAssessmentContent').innerHTML.includes('data-clo-create'));
    el('cloAssessmentContent').handlers.click({ target: { closest: () => ({ dataset: { cloCreate: '' } }) } });
    assert.equal(el('cloCreateModal').hidden, false, 'Create CLO opens its own dialog'); assert.equal(el('cloCreateSequence').value, 1, 'next free sequence is pre-filled');
    assert.ok(!/<details|reference-action-details/.test(el('cloDetail').innerHTML), 'no inner collapsible Create CLO heading');
    const page = fs.readFileSync('modules/curriculum/pages/subject_mapping.php', 'utf8'); const dialog = page.slice(page.indexOf('<div class="curriculum-modal" id="cloCreateModal"'), page.indexOf('id="sidebarOverlay"'));
    assert.ok(dialog.includes('class="curriculum-modal"') && !dialog.includes('<details') && (dialog.match(/>Cancel</g) || []).length === 1 && (dialog.match(/>Create CLO</g) || []).length === 1, 'shared dialog shell, one Cancel and one Create CLO, no duplicate Close');
    cloRows = [{ id: 9, clo_code: 'CLO 2', clo_statement: 'x', sequence_order: 2, record_state: 'active', review_state: 'draft', origin: 'manual' }];
    el('cloPlacementOptions').handlers.click({ target: { closest: () => ({ dataset: { placement: '102' } }) } }); await settle();
    el('cloAssessmentContent').handlers.click({ target: { closest: () => ({ dataset: { cloCreate: '' } }) } }); assert.equal(el('cloCreateSequence').value, 3, 'sequence continues after the highest existing number');
    workspaceEditable = false; el('cloPlacementOptions').handlers.click({ target: { closest: () => ({ dataset: { placement: '103' } }) } }); await settle();
    assert.ok(!el('cloAssessmentContent').innerHTML.includes('data-clo-create'), 'a read-only version cannot create CLOs'); assert.match(el('cloAssessmentContent').innerHTML, /Read only/);
    workspaceEditable = true; cloRows = []; outcomeRows = [{ ...IT(1), outcome_text: 'Apply knowledge of computing, science, and mathematics appropriate to the discipline', mapping_count: 2 }]; tabClick('mappingTabMap');
    // Another program: context clears, SHS grade levels are offered.
    selectors.mappingProgramInput.setSelected({ id: 7, program_code: 'STEM', program_name: 'STEM', program_type: 'SHS' }); await settle();
    assert.equal(el('mappingVersionFilter').value, ''); assert.equal(el('mappingBuilderLink').hidden, true);
    mappings = [];
    selectors.mappingCurriculumInput.setSelected({ ...curriculum, id: 20, academic_program_id: 7 });
    selectors.mappingVersionInput.setSelected({ ...version, id: 21, curriculum_id: 20 }); await settle();
    assert.match(el('mappingMap').innerHTML, /No outcome catalog for this program yet./);
    assert.ok(!el('mappingMap').innerHTML.includes('<table'), 'no empty or invented matrix without a catalog');
    assert.match(el('mappingReviewCards').innerHTML, /No outcome catalog for this program yet./);
    assert.ok(!/outcomesNoSubject|subjectsNoOutcome/.test(el('mappingReviewCards').innerHTML), 'no outcome checks without a catalog, not zero');
    assert.ok(el('mappingReviewCards').innerHTML.includes('data-review-issue="missingYear"'), 'structural checks still apply');
    // An empty version (no placements, normal for a new curriculum): the empty state, no error, on the map and Graduate Outcomes tabs.
    selectors.mappingProgramInput.setSelected(program); selectors.mappingCurriculumInput.setSelected(curriculum);
    selectors.mappingVersionInput.setSelected({ ...version, id: 22 }); await settle();
    assert.match(el('mappingMap').innerHTML, /No subjects placed in this version yet./);
    assert.ok(!/is-error/.test(el('mappingMap').innerHTML), 'an empty version is not an error');
    tabClick('mappingTabOutcomes'); await settle();
    assert.match(el('outcomeMatrix').innerHTML, /No subjects placed in this version yet./);
    console.log('PASS: complete pagination, editing (rationale dialog with prefill, remove confirmation, server refusal shown, read-only version), Builder-style map (terms, order, escaping, filters, Builder link), stale-response guard, Subject Trace removed (four tabs, ?tab=trace falls back), outcome dialog without Record Mapping, Mapping Review, empty state');
})().catch(error => { console.error(error); process.exitCode = 1; });
