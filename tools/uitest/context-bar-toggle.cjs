'use strict';
// No database, no server: measures what moves when "Change" is clicked on the shared context bar (js/csms-context-bar.js).
// For each page that has the bar it writes a static HTML fixture that loads that page's real stylesheets, the shared topbar
// stylesheets and the real picker script, recreates the markup around the bar (the bar, the page's right-side actions and the
// first card below), selects a version, then clicks "Change". It reports the bounding boxes in view mode and in edit mode.
//
//   node tools/uitest/context-bar-toggle.cjs                 all pages at 1440, 1280 and 1024 px
//   node tools/uitest/context-bar-toggle.cjs 1440,800 builder_workspace   chosen widths / one page
//   CTX_SHOTS=<folder> node tools/uitest/context-bar-toggle.cjs ...       also saves view and edit screenshots
//
// Exit code 1 when, at any width measured, anything outside the bar moves or the bar changes size.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!EDGE) { console.error('No Edge or Chrome found.'); process.exit(2); }
const url = file => 'file:///' + path.join(ROOT, file).replace(/\\/g, '/');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

const TOPBAR_CSS = ['css/csms-tokens.css', 'css/session-warning.css', 'css/csms-fonts.css', 'css/csms-components.css', 'css/csms-ctx-loading.css'];
function pageCss(page) {
    const source = read('modules/curriculum/pages/' + page + '.php');
    return [...source.matchAll(/<link rel="stylesheet" href="([^"?]+\.css)/g)].map(m => m[1]).filter(href => !/^https?:/.test(href))
        .map(href => path.relative(ROOT, path.resolve(ROOT, 'modules/curriculum/pages', href)).replace(/\\/g, '/'));
}
const mainClass = page => (read('modules/curriculum/pages/' + page + '.php').match(/<main [^>]*class="([^"]+)"/) || [, 'content'])[1];

// The bar as the pages write it: three fields with the shared autocomplete markup, hidden by the picker once it is built.
const field = (key, label) => `<div class="mapping-context-field"><label for="${key}Search">${label}</label><div class="record-autocomplete"><input type="search" id="${key}Search" autocomplete="off"/><input type="hidden" id="${key}Id"/><div class="record-autocomplete-options" hidden></div></div></div>`;
const sep = '<span class="mapping-context-separator" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>';
const bar = (attrs) => `<section ${attrs}>${field('program', 'Program / Strand')}${sep}${field('curriculum', 'Curriculum')}${sep}${field('version', 'Curriculum Version')}</section>`;
const prBar = `<section class="pr-panel pr-selectors" aria-label="Curriculum prerequisite context">${['program', 'curriculum', 'version'].map(k => `<label class="form-field"><span>${k}</span><div class="record-autocomplete"><input type="search" id="${k}Search"/><input type="hidden" id="${k}Id"/><div class="record-autocomplete-options" hidden></div></div></label>`).join('<span class="pr-context-separator" aria-hidden="true"></span>')}</section>`;
const card = '<section class="mapping-workspace-panel csms-panel" data-measure="card"><div class="csms-filter-row"><label class="csms-search"><input type="search" placeholder="Search code or title"/></label></div><p>First card below the bar.</p></section>';
const header = title => `<div class="mapping-workspace-header"><div><h1 class="page-title">${title}</h1><p class="page-subtitle">Static fixture: no database.</p></div></div>`;

const PAGES = {
    builder_workspace: { title: 'Curriculum Builder', body: () => `<section class="mapping-workspace-shell"><div class="builder-context-row csms-ctx-row">${bar('class="mapping-context-bar" aria-label="Curriculum context"')}
        <div class="builder-header__actions" data-measure="actions"><div class="builder-actions"><button type="button" class="secondary-action-button" data-measure="btn">Submit for review</button></div><div class="builder-actions"><a class="secondary-action-button" data-measure="btn">Export</a><a class="secondary-action-button" data-measure="btn">Graduate outcomes</a></div></div></div>
        <section class="builder-version"><header class="builder-header" data-measure="card"><div class="builder-head__left"><p class="builder-eyebrow">Version workspace</p><h2>Version</h2></div></header></section></section>` },
    academic_program_assignment: { title: 'Academic Strand/Course Assignment', body: () => `<section class="mapping-workspace-shell"><div class="assignment-context-row csms-ctx-row">${bar('class="mapping-context-bar" aria-label="Curriculum context"')}
        <div class="assignment-context-actions" data-measure="actions"><button type="button" class="button-muted" data-measure="btn">CIMF Assignment Review</button><span class="assignment-reconcile"><button type="button" class="button-muted" data-measure="btn">Assign placed subjects</button></span></div></div>
        <section class="assignment-panel" data-measure="card"><p>First card below the bar.</p></section></section>` },
    curriculum_export: { title: 'Export Tool', body: () => `<section class="mapping-workspace-shell export-workspace"><div class="export-top csms-ctx-row">${bar('class="mapping-context-bar export-context-picker" aria-label="Select curriculum context"')}
        <div class="export-actions" data-measure="actions"><div class="csms-filter-row export-toolbar"><select class="csms-select"><option>All year levels</option></select><select class="csms-select"><option>All semesters / terms</option></select><button type="button" class="primary-action-button" data-measure="btn">Download CSV</button><button type="button" class="primary-action-button" data-measure="btn">Download PDF</button></div></div></div>${card}</section>` },
    subjects: { title: 'Subjects', body: () => `<section class="mapping-workspace-shell" id="subjectWorkspace" data-view="program"><div class="subject-drill" id="drillBar"><p class="subject-back-row"><a class="button-muted" data-measure="btn">All programs</a></p>${bar('class="mapping-context-bar" aria-label="Curriculum context"')}<a class="button-muted subject-drill__export" data-measure="btn">Export</a></div>${card}</section>` },
    subject_mapping: { title: 'Subject Mapping' },
    prerequisite_configuration: { title: 'Pre-requisite Configuration', bar: prBar },
    electives_manager: { title: 'Electives Manager', bar: bar('class="mapping-context-bar elective-context" aria-label="Curriculum context"') },
    subject_history_view: { title: 'Subject Offering History' },
    curriculum_history_view: { title: 'Curriculum History' },
    compliance_validator: { title: 'Compliance Validator' },
    grade_weighting_setup: { title: 'Grade Weighting Setup' }
};
const plain = page => `<section class="mapping-workspace-shell">${PAGES[page].bar || bar('class="mapping-context-bar" aria-label="Curriculum context"')}${card}</section>`;

const controller = read('js/curriculum-context.js');
const partsSource = controller.slice(controller.indexOf('function parts(index, item) {'), controller.indexOf('// What is kept about each level'));

// The CHED sample is the widest real context; a short draft is the narrowest.
const CONTEXTS = {
    reference: [{ id: 1, program_code: 'BSIT', program_name: 'Bachelor of Science in Information Technology', program_type: 'college' }, { id: 10, curriculum_code: 'BSIT-CMO25-2015', curriculum_name: 'CHED CMO 25 s.2015' }, { id: 100, version_label: 'CHED CMO 25 s.2015 Sample (Reference)', status: 'active', review_status: 'not_started', record_source: 'cmo25' }],
    draft: [{ id: 2, program_code: 'BSCS', program_name: 'Bachelor of Science in Computer Science', program_type: 'college' }, { id: 20, curriculum_code: 'BSCS-2024', curriculum_name: 'BSCS 2024' }, { id: 200, version_label: 'v1', status: 'draft', review_status: 'under_review' }]
};

function fixture(page, context) {
    const css = pageCss(page).concat(TOPBAR_CSS).map(href => `<link rel="stylesheet" href="${url(href)}">`).join('\n');
    const body = PAGES[page].body ? PAGES[page].body() : plain(page);
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">${css}</head>
<body><aside class="sidebar"></aside><div class="main"><header class="topbar"></header><main class="${mainClass(page)}">${header(PAGES[page].title)}${body}</main></div>
<pre id="result" hidden></pre>
<script>window.CSMSWorkingContext = { parts: (function () { ${partsSource} return parts; }()), current: function () { return { program: null, curriculum: null, version: null }; }, recent: function () { return []; }, apply: async function () { return false; }, forget: function () {} };</script>
<script src="${url('js/csms-context-bar.js')}"></script>
<script>
document.addEventListener('DOMContentLoaded', function () {
  const items = ${JSON.stringify(CONTEXTS[context])};
  const barEl = document.querySelector('.mapping-context-bar, .pr-selectors');
  const inputs = barEl.querySelectorAll('input[type=search]');
  const chosen = [null, null, null];
  const levels = [0, 1, 2].map(function (i) { return { input: inputs[i], search: async function () { return [items[i]]; }, format: function () { return { label: '' }; } }; });
  const selectors = [0, 1, 2].map(function (i) { return { hasSelection: function () { return Boolean(chosen[i]); }, setSelected: function (item) { chosen[i] = item; }, getSelectedLabel: function () { return ''; }, clear: function () { chosen[i] = null; } }; });
  document.dispatchEvent(new CustomEvent('csms:curriculum-context-cascade-ready', { detail: { levels: levels, selectors: selectors } }));
  items.forEach(function (item, i) { chosen[i] = item; document.dispatchEvent(new CustomEvent('csms:curriculum-context-selection', { detail: { index: i, item: item, action: 'select' } })); });
  const box = function (el) { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
  const measure = function () {
    const out = { bar: box(barEl) };
    document.querySelectorAll('[data-measure]').forEach(function (el, n) { out[el.dataset.measure + n + ':' + (el.textContent.trim().slice(0, 22) || el.className)] = box(el); });
    return out;
  };
  setTimeout(function () {
    const view = measure();
    const viewHtml = document.querySelector('.csms-ctx').className;
    if (location.search.indexOf('view') === -1) document.querySelector('.csms-ctx-change').click();   // ?view: stay in view mode (screenshots)
    const edit = measure();
    const fields = [...document.querySelectorAll('.csms-ctx-field')].map(function (f) { const t = f.querySelector('.csms-ctx-value'); return { w: Math.round(f.getBoundingClientRect().width), cut: t.scrollWidth > t.clientWidth + 1 }; });
    const overflow = document.documentElement.scrollWidth > innerWidth;
    document.getElementById('result').textContent = JSON.stringify({ width: innerWidth, view: view, edit: edit, fields: fields, overflow: overflow, modes: [viewHtml, document.querySelector('.csms-ctx').className] });
  }, 300);
});
</script></body></html>`;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ctx-toggle-'));
const widths = (process.argv[2] || '1440,1280,1024').split(',').map(Number);
const only = process.argv[3];
let failed = false;
for (const context of Object.keys(CONTEXTS)) {
    for (const page of Object.keys(PAGES).filter(p => !only || p === only)) {
        const file = path.join(tmp, page + '-' + context + '.html');
        fs.writeFileSync(file, fixture(page, context));
        for (const width of widths) {
            let dom;
            try {
                dom = execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', '--hide-scrollbars',
                    '--window-size=' + width + ',900', '--virtual-time-budget=3000', '--dump-dom', 'file:///' + file.replace(/\\/g, '/')],
                    { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
            } catch (error) { console.log(page, context, width, 'browser failed'); failed = true; continue; }
            const json = (dom.match(/<pre id="result"[^>]*>([^<]*)<\/pre>/) || [])[1];
            if (!json) { console.log(page, context, width, 'no result'); failed = true; continue; }
            const r = JSON.parse(json.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
            const moved = Object.keys(r.view).filter(key => key !== 'bar' && r.view[key].join() !== r.edit[key].join());
            const barChanged = r.view.bar.join() !== r.edit.bar.join();
            const bad = Boolean(moved.length || barChanged);
            if (bad) failed = true;
            if (process.env.CTX_SHOTS) {
                fs.mkdirSync(process.env.CTX_SHOTS, { recursive: true });
                for (const mode of ['view', 'edit']) {
                    execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', '--hide-scrollbars',
                        '--window-size=' + width + ',520', '--virtual-time-budget=3000', '--screenshot=' + path.join(process.env.CTX_SHOTS, `${page}-${context}-${width}-${mode}.png`),
                        'file:///' + file.replace(/\\/g, '/') + (mode === 'view' ? '?view' : '')], { stdio: 'ignore', timeout: 60000 });
                }
            }
            const line = Object.keys(r.view).map(key => key.split(':')[0].replace(/\d+$/, '') + (key.includes(':') ? '(' + key.split(':')[1] + ')' : '') + ' ' + r.view[key].join(',') + (r.view[key].join() === r.edit[key].join() ? ' =' : ' -> ' + r.edit[key].join(','))).join(' | ');
            console.log(`${bad ? 'MOVES' : 'ok   '} ${page} [${context}] ${width}px: ${line}; fields ${r.fields.map(f => f.w + (f.cut ? '…' : '')).join('/')}${r.overflow ? ' PAGE-OVERFLOW' : ''}`);
        }
    }
}
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
