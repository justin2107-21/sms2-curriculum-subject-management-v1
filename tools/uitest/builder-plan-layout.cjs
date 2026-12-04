'use strict';
// No database, no server: the Curriculum Builder Plan tab with the REAL page markup (builder_workspace.php, $can() resolved from
// database/ProvisionalRoles.php), the real stylesheets and scripts, and fetch() stubbed with stand-in versions. Headless Edge or Chrome.
//
// Plan layout: one block per year level ("1st Year" | "<n> subjects · <u> units"); 1st and 2nd Semester side by side from 1100px
// (stacked below); any other term (Summer, Midyear ...) full width under the pair; an empty column says "No subjects".
//
//   node tools/uitest/builder-plan-layout.cjs                         every case at 1440 / 1280 / 1100 / 1024 px, plus row actions
//   PLAN_SHOTS=<folder> node tools/uitest/builder-plan-layout.cjs      also saves screenshots
//
// Exit code 1 when: a script error occurs, the page or a card scrolls sideways, text overlaps or a subject name is cut, the year
// blocks do not line up, the columns are not side by side at >= 1100px (or not stacked below), a term is missing or invented,
// counts are wrong, the old "year total" text is back, search does not mark a semester with no match, or a row action fails.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!EDGE) { console.error('No Edge or Chrome found.'); process.exit(2); }
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const fileUrl = file => 'file:///' + path.join(ROOT, file).replace(/\\/g, '/');
const PAGE = 'modules/curriculum/pages/builder_workspace.php';

// ---- roles and page markup (as tools/uitest/direct-approval.cjs) ----------------------------------------------------------
const rolesSource = read('database/ProvisionalRoles.php');
const base = ['dashboard.view', 'account.view', 'account.update'];
const ROLES = {};
for (const m of rolesSource.matchAll(/'(\w+)' => \['label' => '([^']+)'[\s\S]*?'permissions' => array_merge\(\$base, \[([\s\S]*?)\]\)\]/g)) {
    ROLES[m[1]] = { label: m[2], permissions: base.concat([...m[3].matchAll(/'([^']+)'/g)].map(x => x[1])) };
}
const USER_ID = { super_admin: 1, admin: 2, acad_office: 9, staff: 7, acad_faculty: 11 };
function pageBody(permissions, userId) {
    const source = read(PAGE);
    let html = source.slice(source.indexOf('<div class="main">'), source.indexOf('<script src="../assets/curriculum-common.js'));
    html = html.replace(/<\?php require __DIR__ \. '\/\.\.\/\.\.\/\.\.\/shared\/topbar\.php'; \?>/, '');
    html = html.replace(/<\?= ui_access_chip\([^)]*\) \?>/g, '');   // header access chip (shared/ui helper): not part of the plan layout
    const start = html.indexOf('<?php foreach (');
    const end = html.indexOf('<?php endforeach; ?>') + '<?php endforeach; ?>'.length;
    html = html.slice(0, start) + ['program', 'curriculum', 'version'].map(key => '<div class="mapping-context-field"><label for="' + key + 'Search">' + key + '</label><div class="record-autocomplete">' +
        '<input type="search" id="' + key + 'Search" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="' + key + 'Options"' + (key === 'program' ? '' : ' disabled') + '/><input type="hidden" id="' + key + 'Id"/>' +
        '<button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear" hidden></button><div class="record-autocomplete-options" id="' + key + 'Options" role="listbox" hidden></div></div></div>').join('') + html.slice(end);
    const can = permission => permissions.includes(permission);
    html = html.replace(/<\?= \$can\('([^']+)'\) \? '1' : '0' \?>/g, (_, p) => can(p) ? '1' : '0').replace(/<\?= \$userId \?>/g, String(userId));
    const IF = /<\?php if \(([^)]*(?:\([^)]*\)[^)]*)*)\): \?>((?:(?!<\?php if )[\s\S])*?)<\?php endif; \?>/;
    while (IF.test(html)) html = html.replace(IF, (_, condition, body) => condition.split('||').some(part => can(part.match(/\$can\('([^']+)'\)/)[1])) ? body : '');
    if (/<\?/.test(html)) throw new Error('Unresolved PHP in the fixture: ' + html.match(/<\?[\s\S]{0,80}/)[0]);
    return html;
}
function pageCss() {
    const source = read(PAGE);
    const own = [...source.matchAll(/<link rel="stylesheet" href="([^"?]+\.css)/g)].map(m => m[1]).filter(href => !/^https?:/.test(href))
        .map(href => path.relative(ROOT, path.resolve(ROOT, 'modules/curriculum/pages', href)).replace(/\\/g, '/'));
    return ['css/csms-tokens.css', 'css/session-warning.css', 'css/csms-fonts.css', 'css/csms-components.css', 'css/csms-ctx-loading.css'].concat(own);
}

// ---- stand-in versions ------------------------------------------------------------------------------------------------
let nextId = 1000;
const P = (year, semester, code, title, units, extra) => Object.assign({ id: nextId++, subject_id: nextId + 5000, subject_code: code, subject_title: title, units,
    lecture_units: units, laboratory_units: 0, year_level: year, semester, is_required: 1, sequence_order: null }, extra || {});
const S1 = '1st Semester', S2 = '2nd Semester';
const bsitRows = [
    P('1st Year', S1, 'CCS1102/CC102', 'Fundamentals of Programming (Lecture and Laboratory)', 3), P('1st Year', S1, 'IT101', 'Introduction to Computing', 3),
    P('1st Year', S1, 'GE1', 'Understanding the Self', 3), P('1st Year', S1, 'GE4', 'Mathematics in the Modern World', 3), P('1st Year', S1, 'PE1', 'PATHFit 1: Movement Competency Training', 2),
    P('1st Year', S1, 'NSTP1', 'National Service Training Program 1', 3, { is_required: 0 }),
    P('1st Year', S2, 'CC103', 'Intermediate Programming', 3), P('1st Year', S2, 'IT102', 'Discrete Mathematics for Information Technology', 3), P('1st Year', S2, 'GE5', 'Purposive Communication', 3),
    P('1st Year', S2, 'PE2', 'PATHFit 2: Exercise-based Fitness Activities', 2),
    P('2nd Year', S1, 'CC104', 'Data Structures and Algorithms', 3), P('2nd Year', S1, 'IT201', 'Platform Technologies', 3), P('2nd Year', S1, 'GE2', 'Readings in Philippine History', 3),
    P('2nd Year', S2, 'CC105', 'Information Management', 3), P('2nd Year', S2, 'IT202', 'Object-Oriented Programming', 3), P('2nd Year', S2, 'IT203', 'Networking 1', 3), P('2nd Year', S2, 'GE3', 'The Contemporary World', 3),
    P('3rd Year', S1, 'IT301', 'Advanced Database Systems', 3), P('3rd Year', S1, 'IT302', 'Integrative Programming and Technologies 1', 3),
    P('3rd Year', S2, 'CC106', 'Application Development and Emerging Technologies', 3), P('3rd Year', S2, 'IT303', 'Information Assurance and Security 1', 3), P('3rd Year', S2, 'IT304', 'Systems Integration and Architecture 1', 3),
    P('4th Year', S1, 'IT401', 'Capstone Project and Research 2', 3), P('4th Year', S1, 'IT402', 'Social and Professional Issues', 3),
    P('4th Year', S2, 'IT499', 'Practicum (486 hours)', 6)
];
const chedRows = [
    P('1st Year', S1, 'CMO25-CC101', 'Introduction to Computing', 3), P('1st Year', S1, 'CMO25-CC102', 'Fundamentals of Programming', 3), P('1st Year', S1, 'CMO25-GE-US', 'Understanding the Self', 3),
    P('1st Year', S2, 'CMO25-CC103', 'Intermediate Programming', 3), P('1st Year', S2, 'CMO25-MS101', 'Discrete Mathematics', 3),
    P('2nd Year', S1, 'CMO25-CC104', 'Data Structures and Algorithms', 3), P('2nd Year', S2, 'CMO25-CC105', 'Information Management', 3), P('2nd Year', S2, 'CMO25-IT-NET101', 'Networking 1', 3),
    P('3rd Year', S1, 'CMO25-IT-IAS101', 'Information Assurance and Security 1', 3), P('3rd Year', S2, 'CMO25-CC106', 'Application Development and Emerging Technologies', 3),
    P('3rd Year', 'Summer', 'CMO25-IT-PRAC', 'Practicum (486 hours)', 6),
    P('4th Year', S1, 'CMO25-CAP101', 'Capstone Project and Research 1', 3), P('4th Year', S2, 'CMO25-CAP102', 'Capstone Project and Research 2', 3)
];
const summerRows = [
    P('1st Year', S1, 'IT101', 'Introduction to Computing', 3), P('1st Year', S2, 'IT102', 'Computer Programming 1', 3),
    P('1st Year', 'Summer', 'NSTP3', 'Summer Community Immersion', 3), P('1st Year', 'Midyear', 'BRIDGE1', 'Midyear Bridging Course in Mathematics', 2),
    P('2nd Year', S1, 'IT201', 'Data Structures', 3), P('2nd Year', S2, 'IT202', 'Object-Oriented Programming', 3)
];
const oneSemRows = [
    P('1st Year', S1, 'IT101', 'Introduction to Computing', 3), P('1st Year', S2, 'IT102', 'Computer Programming 1', 3),
    P('2nd Year', S2, 'IT202', 'Object-Oriented Programming', 3), P('2nd Year', S2, 'IT203', 'Web Systems and Technologies', 3),
    P('3rd Year', S1, 'IT301', 'Advanced Database Systems', 3)
];
const shsRows = [
    P('Grade 11', S1, 'CORE-OC', 'Oral Communication in Context', 4), P('Grade 11', S1, 'CORE-GM', 'General Mathematics', 4), P('Grade 11', S2, 'CORE-RW', 'Reading and Writing Skills', 4),
    P('Grade 11', S2, 'CORE-SP', 'Statistics and Probability', 4), P('Grade 12', S1, 'APP-EAPP', 'English for Academic and Professional Purposes', 4), P('Grade 12', S2, 'SPEC-WI', 'Work Immersion', 4)
];
const version = (over) => Object.assign({ id: 31, curriculum_id: 5, version_label: 'BSIT 2026', status: 'draft', version_role: 'unclassified', record_source: null, review_status: 'not_started',
    baseline_version_id: null, curriculum_code: 'BSIT-2026', curriculum_name: 'BS Information Technology 2026', academic_program_id: 1, program_code: 'BSIT',
    program_name: 'Bachelor of Science in Information Technology', program_type: 'college', baseline_version_label: null, baseline_version_role: null, editable: true, references: [],
    snapshot_summary: { placements: 0, complete_snapshots: 0, last_capture: null } }, over);
const CASES = {
    'bsit-approved': { ws: version({ review_status: 'approved', editable: false }), rows: bsitRows, role: 'acad_office',
        years: { '1st Year': [['1st Semester', '2nd Semester'], []], '2nd Year': [['1st Semester', '2nd Semester'], []], '3rd Year': [['1st Semester', '2nd Semester'], []], '4th Year': [['1st Semester', '2nd Semester'], []] } },
    'ched-sample': { ws: version({ version_role: 'reference', record_source: 'cmo25_2015_sample', status: 'active', editable: false, version_label: 'CHED CMO 25 s.2015 Sample (Reference)' }), rows: chedRows, role: 'staff',
        years: { '1st Year': [['1st Semester', '2nd Semester'], []], '2nd Year': [['1st Semester', '2nd Semester'], []], '3rd Year': [['1st Semester', '2nd Semester'], ['Summer']], '4th Year': [['1st Semester', '2nd Semester'], []] } },
    'summer-term': { ws: version({ review_status: 'under_review', editable: false }), rows: summerRows, role: 'staff',
        years: { '1st Year': [['1st Semester', '2nd Semester'], ['Midyear', 'Summer']], '2nd Year': [['1st Semester', '2nd Semester'], []] } },
    'empty-semester': { ws: version({}), rows: oneSemRows, role: 'staff', editable: true, empties: ['2nd Year · 1st Semester', '3rd Year · 2nd Semester'],
        years: { '1st Year': [['1st Semester', '2nd Semester'], []], '2nd Year': [['1st Semester', '2nd Semester'], []], '3rd Year': [['1st Semester', '2nd Semester'], []] } },
    'shs-strand': { ws: version({ program_code: 'STEM', program_name: 'Science, Technology, Engineering and Mathematics', program_type: 'senior_high', curriculum_code: 'STEM-2026', curriculum_name: 'STEM 2026', review_status: 'approved', editable: false }), rows: shsRows, role: 'acad_faculty',
        years: { 'Grade 11': [['1st Semester', '2nd Semester'], []], 'Grade 12': [['1st Semester', '2nd Semester'], []] } },
    'staff-draft': { ws: version({}), rows: bsitRows, role: 'staff', editable: true,
        years: { '1st Year': [['1st Semester', '2nd Semester'], []], '2nd Year': [['1st Semester', '2nd Semester'], []], '3rd Year': [['1st Semester', '2nd Semester'], []], '4th Year': [['1st Semester', '2nd Semester'], []] } }
};

function fixture(caseKey, options) {
    const c = CASES[caseKey], ws = c.ws, placements = c.rows;
    const units = placements.reduce((sum, row) => sum + row.units, 0);
    const v = { id: ws.id, version_label: ws.version_label, status: ws.status, review_status: ws.review_status, version_role: ws.version_role, record_source: ws.record_source, effective_academic_year: '2026-2027' };
    const responses = {
        'program_actions.php|list': { programs: [{ id: 1, program_code: ws.program_code, program_name: ws.program_name, program_type: ws.program_type }] },
        'curriculum_actions.php|list': { curricula: [{ id: 5, curriculum_code: ws.curriculum_code, curriculum_name: ws.curriculum_name, academic_program_id: 1, status: 'active' }] },
        'version_actions.php|list': { versions: [v] },
        'version_actions.php|builder_summary': { summary: { placed_units: units, target: null, last_edit: null } },
        'version_reference_actions.php|workspace': { workspace: ws },
        'review_actions.php|history': { review_status: ws.review_status, can_submit: false, submit_blocker: null, can_decide: false, events: [] },
        'assignment_actions.php|list': { assignments: placements, pagination: { total_records: placements.length, page: 1, total_pages: 1 } },
        'requirement_actions.php|workspace': { review: { sequencing: [], cycles: [] } }
    };
    const stub = `
window.__errors = []; window.__posts = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason && e.reason.message || e.reason)));
const RESPONSES = ${JSON.stringify(responses)};
window.fetch = async function (url, init) {
  const u = new URL(String(url), location.href);
  if (init && init.method === 'POST') {
    const body = Object.fromEntries(init.body instanceof FormData ? init.body.entries() : new URLSearchParams(String(init.body || '')).entries());
    window.__posts.push(u.pathname.split('/').pop() + '|' + JSON.stringify(body));
    return new Response(JSON.stringify({ success: true, message: 'Saved.' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  const key = u.pathname.split('/').pop() + '|' + (u.searchParams.get('action') || '');
  const body = RESPONSES[key]; if (!body) window.__errors.push('unstubbed ' + key);
  return new Response(JSON.stringify(Object.assign({ success: true, message: 'ok' }, body || {})), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
document.addEventListener('csms:curriculum-context-cascade-ready', function (event) {
  const s = event.detail.selectors;
  setTimeout(function () { s[0].setSelected(RESPONSES['program_actions.php|list'].programs[0]); s[1].setSelected(RESPONSES['curriculum_actions.php|list'].curricula[0]); s[2].setSelected(RESPONSES['version_actions.php|list'].versions[0]); }, 0);
});`;
    const measure = `
setTimeout(function () {
  const plan = document.getElementById('builderPlan');
  const R = el => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width) }; };
  const hit = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
  const titleOf = card => card.querySelector('header strong').textContent;
  const out = { viewport: innerWidth, errors: window.__errors, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, problems: [] };
  out.years = [...plan.querySelectorAll('.builder-year')].map(function (year) {
    const head = year.querySelector('.builder-year__head');
    const name = head.querySelector('h3'), count = head.querySelector('.builder-year__count');
    if (hit(R(name), R(count))) out.problems.push('year header text overlaps: ' + name.textContent);
    const pairCards = [...year.querySelectorAll('.builder-year__pair > .builder-term')];
    const wide = [...year.querySelectorAll(':scope > .builder-term--wide')];
    return { name: name.textContent, count: count.textContent, pair: pairCards.map(c => ({ title: titleOf(c), box: R(c), empty: c.classList.contains('builder-term--empty'), text: c.querySelector('.builder-term__empty:not([hidden])') ? c.querySelector('.builder-term__empty:not([hidden])').textContent : '' })),
      wide: wide.map(c => ({ title: titleOf(c), box: R(c) })), box: R(year) };
  });
  plan.querySelectorAll('.builder-term').forEach(function (card) {
    const t = titleOf(card);
    const header = card.querySelector('header'), strong = header.querySelector('strong'), count = header.querySelector('.csms-term__count');
    if (hit(R(strong), R(count))) out.problems.push(t + ': header text overlaps');
    if (/total/i.test(header.textContent)) out.problems.push(t + ': header still says "total"');
    const scroll = card.querySelector('.csms-table-scroll');
    if (scroll && scroll.scrollWidth > scroll.clientWidth + 1) out.problems.push(t + ': card scrolls sideways by ' + (scroll.scrollWidth - scroll.clientWidth) + 'px');
    card.querySelectorAll('tbody tr').forEach(function (row) {
      const code = row.querySelector('.builder-code'), title = row.querySelector('.builder-title-text'), unitsCell = row.querySelector('.builder-subjects__units');
      if (getComputedStyle(code).whiteSpace !== 'nowrap') out.problems.push(t + ': code wraps');
      if (code.scrollWidth > code.clientWidth + 1 && code.title !== code.textContent) out.problems.push(t + ': cut code without a tooltip');
      if (getComputedStyle(title).textOverflow === 'ellipsis' || title.scrollWidth > title.clientWidth + 1) out.problems.push(t + ': subject name cut: ' + title.textContent);
      const cells = [...row.children].map(R);
      for (let i = 1; i < cells.length; i++) if (cells[i].l < cells[i - 1].r - 1) out.problems.push(t + ': cells overlap in ' + code.textContent);
      if (getComputedStyle(unitsCell).textAlign !== 'right') out.problems.push(t + ': units not right-aligned');
      out.maxTitleLines = Math.max(out.maxTitleLines || 0, Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight || 20)));
      if (code.scrollWidth > code.clientWidth + 1) (out.ellipsized = out.ellipsized || []).push(code.textContent);
    });
  });
  out.actions = { edit: plan.querySelectorAll('[data-edit]').length, remove: plan.querySelectorAll('[data-remove]').length, add: plan.querySelectorAll('.builder-term__add').length, rows: plan.querySelectorAll('tbody tr').length };
  out.total = (plan.querySelector('.builder-total') || {}).textContent || '';
  out.unitsTile = (document.getElementById('builderUnits') || {}).textContent || '';
  ${options.flow ? `
  // Search: a code only in 1st Year 1st Semester. The other semester of that year says "No matching subjects"; the match's own card does not.
  const box = document.getElementById('builderPlanSearch');
  box.value = 'ccs1102'; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const firstYear = plan.querySelector('.builder-year');
  out.search = { status: document.getElementById('builderPlanSearchStatus').textContent,
    notes: [...firstYear.querySelectorAll('.builder-year__pair > .builder-term')].map(c => { const n = c.querySelector('.builder-term__nomatch'); return Boolean(n && !n.hidden); }),
    otherYears: [...plan.querySelectorAll('.builder-year')].slice(1).every(y => [...y.querySelectorAll('.builder-term__nomatch')].every(n => !n.hidden)) };
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  out.searchCleared = [...plan.querySelectorAll('.builder-term__nomatch')].every(n => n.hidden) && !plan.querySelector('tr.is-dimmed');
  // Row actions in the right-hand (2nd Semester) column: edit opens with that row's year and term; saving posts update_mapping.
  const right = firstYear.querySelectorAll('.builder-year__pair > .builder-term')[1];
  right.querySelector('[data-edit]').click();
  out.edit = { open: !document.getElementById('builderEditModal').hidden, year: document.getElementById('builderEditYear').value, semester: document.getElementById('builderEditSemester').value };
  document.getElementById('builderEditSemester').value = '1st Semester';
  document.getElementById('builderEditForm').requestSubmit();
  setTimeout(function () {
    out.posts = window.__posts.slice();
    document.querySelectorAll('[data-modal-close]').forEach(b => { const m = b.closest('.curriculum-modal'); if (m && !m.hidden) b.click(); });
    const right2 = plan.querySelector('.builder-year').querySelectorAll('.builder-year__pair > .builder-term')[1];
    right2.querySelector('[data-remove]').click();
    out.remove = { open: !document.getElementById('builderRemoveModal').hidden, text: document.getElementById('builderRemoveText').textContent };
    document.querySelectorAll('#builderRemoveModal [data-modal-close]')[0].click();
    const add = right2.querySelector('.builder-term__add'); add.click();
    out.add = { open: !document.getElementById('builderAddModal').hidden, year: document.getElementById('builderAddYear').value, semester: document.getElementById('builderAddSemester').value };
    finish();
  }, 900);` : 'finish();'}
  function finish() { const pre = document.createElement('pre'); pre.id = 'fixtureResult'; pre.textContent = JSON.stringify(out); document.body.appendChild(pre); ${options.forShot ? "pre.style.display = 'none';" : ''} }
}, 1600);`;
    const shot = options.forShot ? `setTimeout(function () { const tabs = document.querySelector('.builder-tabs') || document.getElementById('builderPlan'); window.scrollTo(0, tabs.getBoundingClientRect().top + scrollY - 12); }, 1500);` : '';
    // Screenshots also load the page's own icon stylesheet (as builder_workspace.php does), so the edit / remove / "+" icons show.
    const icons = options.forShot ? '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>' : '';
    const css = pageCss().map(href => '<link rel="stylesheet" href="' + fileUrl(href) + '"/>').join('\n') + icons;
    const scripts = ['curriculum-common.js', 'placement-groups.js', 'builder-workspace.js'].map(f => '<script src="' + fileUrl('modules/curriculum/assets/' + f) + '"></script>').join('\n');
    return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/>' + css + '</head><body>' +
        pageBody(ROLES[c.role].permissions, USER_ID[c.role]) + '<script>' + stub + '</script>' + scripts + '<script>' + measure + shot + '</script></body></html>';
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csms-plan-'));
// Headless Edge gives a viewport narrower than --window-size; measure the difference once so each width is the real viewport.
const FRAME = (function () {
    const file = path.join(tmp, 'viewport.html');
    fs.writeFileSync(file, '<!DOCTYPE html><html><body><script>document.write("<pre id=v>" + innerWidth + "</pre>")</script></body></html>');
    const dom = execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1200,800', '--dump-dom', 'file:///' + file.replace(/\\/g, '/')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 });
    return 1200 - Number(dom.match(/<pre id="v">(\d+)/)[1]);
}());
function render(caseKey, width, options) {
    const file = path.join(tmp, [caseKey, width, options.flow ? 'flow' : '', options.forShot ? 'shot' : ''].join('-') + '.html');
    fs.writeFileSync(file, fixture(caseKey, options));
    const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', '--hide-scrollbars', '--window-size=' + (width + FRAME) + ',' + (options.height || 1000), '--virtual-time-budget=5000'];
    if (options.shot) { execFileSync(EDGE, args.concat(['--screenshot=' + options.shot, 'file:///' + file.replace(/\\/g, '/')]), { stdio: 'ignore', timeout: 60000 }); return null; }
    const dom = execFileSync(EDGE, args.concat(['--dump-dom', 'file:///' + file.replace(/\\/g, '/')]), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = dom.match(/<pre id="fixtureResult"[^>]*>([\s\S]*?)<\/pre>/);
    if (!m) throw new Error('No result for ' + file);
    return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
}

const problems = [];
const units = rows => rows.reduce((s, r) => s + r.units, 0);
const fmt = n => (Number.isInteger(n) ? String(n) : n.toFixed(1));
for (const caseKey of Object.keys(CASES)) {
    const c = CASES[caseKey];
    console.log('== ' + caseKey + ' (' + ROLES[c.role].label + ')');
    for (const width of [1440, 1280, 1100, 1024]) {
        const r = render(caseKey, width, {});
        const p = s => problems.push(caseKey + ' @' + width + ': ' + s);
        if (r.errors.length) p('script errors ' + r.errors.join('; '));
        if (r.viewport !== width) p('viewport is ' + r.viewport + 'px');
        if (r.overflow > 0) p('page scrolls sideways by ' + r.overflow + 'px');
        r.problems.forEach(p);
        // Years, terms and counts as the data has them (no invented term, none dropped).
        const want = c.years;
        if (JSON.stringify(r.years.map(y => y.name)) !== JSON.stringify(Object.keys(want))) p('years ' + JSON.stringify(r.years.map(y => y.name)));
        const sideBySide = width >= 1100;
        let firstCol = null, secondCol = null;
        r.years.forEach(function (y) {
            const w = want[y.name]; if (!w) return;
            const titles = y.pair.map(t => t.title.replace(y.name + ' · ', ''));
            if (JSON.stringify(titles) !== JSON.stringify(w[0])) p(y.name + ' pair ' + JSON.stringify(titles));
            const wide = y.wide.map(t => t.title.replace(y.name + ' · ', ''));
            if (JSON.stringify(wide) !== JSON.stringify(w[1])) p(y.name + ' other terms ' + JSON.stringify(wide));
            const rows = c.rows.filter(row => row.year_level === y.name);
            const wantCount = rows.length + (rows.length === 1 ? ' subject' : ' subjects') + ' · ' + fmt(units(rows)) + ' units';
            if (y.count !== wantCount) p(y.name + ' header "' + y.count + '", expected "' + wantCount + '"');
            const [a, b] = y.pair.map(t => t.box);
            if (sideBySide) {
                if (!(b.l >= a.r) || a.t !== b.t || Math.abs(a.w - b.w) > 1) p(y.name + ': 1st and 2nd Semester are not side by side, top-aligned and equal: ' + JSON.stringify([a, b]));
            } else if (!(b.t >= a.b) || a.l !== b.l) p(y.name + ': 1st and 2nd Semester are not stacked below 1100px');
            y.wide.forEach(t => { if (t.box.l !== a.l || t.box.r !== (sideBySide ? b.r : a.r) || t.box.t < Math.max(a.b, b.b)) p(y.name + ' ' + t.title + ': not full width under the pair'); });
            // The pairs line up year to year.
            if (!firstCol) { firstCol = a; secondCol = b; }
            else if (a.l !== firstCol.l || a.w !== firstCol.w || b.l !== secondCol.l || b.w !== secondCol.w) p(y.name + ': columns do not line up with the first year');
            y.pair.forEach(t => { if (t.empty && t.text !== 'No subjects') p(y.name + ' ' + t.title + ': empty column says "' + t.text + '"'); });
        });
        (c.empties || []).forEach(label => { const [yn, tn] = label.split(' · '); const y = r.years.find(x => x.name === yn); if (!y || !y.pair.some(t => t.empty && t.title.endsWith(tn))) p('no "No subjects" placeholder for ' + label); });
        const wantTotal = 'Total ' + fmt(units(c.rows)) + ' units · ' + c.rows.length + ' subjects';
        if (r.total !== wantTotal) p('total "' + r.total + '", expected "' + wantTotal + '"');
        const editable = Boolean(c.editable);
        if (editable ? (r.actions.edit !== r.actions.rows || r.actions.remove !== r.actions.rows) : (r.actions.edit || r.actions.remove || r.actions.add)) p('row actions ' + JSON.stringify(r.actions));
        if (editable) {
            const termCards = Object.values(c.years).reduce((n, [pair, other]) => n + pair.length + other.length, 0);   // empty columns included
            if (r.actions.add !== termCards) p('"+" buttons ' + r.actions.add + ', expected one per card (' + termCards + ')');
        }
        console.log('  ' + String(width).padEnd(5) + (sideBySide ? 'side by side' : 'stacked     ') + '  ' + r.years.map(y => y.name + ' [' + y.pair.map(t => t.title.replace(y.name + ' · ', '') + (t.empty ? ' (empty)' : '')).join(' | ') + ']' + (y.wide.length ? ' + ' + y.wide.map(t => t.title.replace(y.name + ' · ', '')).join(', ') : '')).join('  ') +
            '  card ' + (r.years[0] ? r.years[0].pair[0].box.w : 0) + 'px' + (r.ellipsized ? '  … ' + r.ellipsized.join(', ') : '') + '  title lines ≤ ' + r.maxTitleLines);
    }
}

console.log('\n== Editable Draft as Staff: search, edit, remove and add in the right-hand column');
for (const width of [1440, 1024]) {
    const r = render('staff-draft', width, { flow: true });
    const p = s => problems.push('staff-draft flow @' + width + ': ' + s);
    if (r.errors.length) p('script errors ' + r.errors.join('; '));
    console.log('  ' + width + ' search ' + JSON.stringify(r.search) + ' cleared ' + r.searchCleared);
    if (!r.search || r.search.status !== '1 of 1' || JSON.stringify(r.search.notes) !== '[false,true]' || !r.search.otherYears) p('search ' + JSON.stringify(r.search));
    if (!r.searchCleared) p('Escape did not restore the plan');
    console.log('  ' + width + ' edit ' + JSON.stringify(r.edit) + ' posted ' + JSON.stringify(r.posts));
    if (!r.edit || !r.edit.open || r.edit.year !== '1st Year' || r.edit.semester !== '2nd Semester') p('edit dialog ' + JSON.stringify(r.edit));
    if (!(r.posts || []).some(x => /^assignment_actions\.php\|.*"action":"update_mapping".*"semester":"1st Semester"/.test(x))) p('edit did not post update_mapping: ' + JSON.stringify(r.posts));
    console.log('  ' + width + ' remove ' + JSON.stringify(r.remove) + ' add ' + JSON.stringify(r.add));
    if (!r.remove || !r.remove.open || !/from 1st Year/.test(r.remove.text) || !/2nd Semester/.test(r.remove.text)) p('remove dialog ' + JSON.stringify(r.remove));
    if (!r.add || !r.add.open || r.add.year !== '1st Year' || r.add.semester !== '2nd Semester') p('add dialog ' + JSON.stringify(r.add));
}
// "+" on an empty column: the Add dialog opens on that year and term.
{
    const file = path.join(tmp, 'empty-add.html');
    let html = fixture('empty-semester', {});
    html = html.replace("finish();\n  function finish() {", "const e = document.querySelector('.builder-term--empty .builder-term__add'); if (e) { e.click(); out.emptyAdd = { open: !document.getElementById('builderAddModal').hidden, year: document.getElementById('builderAddYear').value, semester: document.getElementById('builderAddSemester').value }; }\n  finish();\n  function finish() {");
    fs.writeFileSync(file, html);
    const dom = execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', '--window-size=' + (1440 + FRAME) + ',1000', '--virtual-time-budget=5000', '--dump-dom', 'file:///' + file.replace(/\\/g, '/')], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
    const r = JSON.parse(dom.match(/<pre id="fixtureResult"[^>]*>([\s\S]*?)<\/pre>/)[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    console.log('  empty column "+" ' + JSON.stringify(r.emptyAdd));
    if (!r.emptyAdd || !r.emptyAdd.open || r.emptyAdd.year !== '2nd Year' || r.emptyAdd.semester !== '1st Semester') problems.push('empty column "+": ' + JSON.stringify(r.emptyAdd));
}

if (process.env.PLAN_SHOTS) {
    fs.mkdirSync(process.env.PLAN_SHOTS, { recursive: true });
    const shots = [['bsit-approved', 1440, 2300], ['bsit-approved', 1024, 3900], ['ched-sample', 1440, 2000], ['summer-term', 1440, 1350], ['empty-semester', 1440, 1500], ['shs-strand', 1440, 1300], ['staff-draft', 1440, 2300], ['staff-draft', 1100, 2600]];
    for (const [caseKey, width, height] of shots) render(caseKey, width, { forShot: true, height, shot: path.join(process.env.PLAN_SHOTS, caseKey + '-' + width + '.png') });
    console.log('\nScreenshots: ' + process.env.PLAN_SHOTS);
}
fs.rmSync(tmp, { recursive: true, force: true });
if (problems.length) { console.log('\nFAIL\n  ' + problems.join('\n  ')); process.exit(1); }
console.log('\nPASS: one block per year with its own count, 1st | 2nd Semester side by side from 1100px and stacked below, other terms full width under the pair, empty columns say "No subjects", columns line up year to year, no sideways scroll or overlapping or cut text, counts and total, search marks a semester with no match, and edit / remove / add work in an editable Draft.');
