'use strict';
// No database, no server: renders the Curriculum Builder with the REAL page markup (modules/curriculum/pages/builder_workspace.php,
// its $can() checks resolved per role from database/ProvisionalRoles.php), the real stylesheets and the real scripts
// (curriculum-common.js, placement-groups.js, builder-workspace.js). fetch() is stubbed with one fixture version per state;
// the version is chosen through the cascade's own selectors, as the context bar does. Headless Edge or Chrome.
//
// Direct approval: Draft / Returned -> "Submit for review" (Staff); In review -> "Approve" + "Return for changes"
// (Acad Office, not the submitter; the submitter gets "Waiting for Acad Office to review."); Approved -> a note only.
//
//   node tools/uitest/direct-approval.cjs                     every state x every role, the dialogs, layout at 1440 / 1280 / 1024 px
//   APPROVAL_SHOTS=<folder> node tools/uitest/direct-approval.cjs   also saves screenshots (Draft / In review / Returned / Approved
//                                                                    for Staff, Acad Office and Acad Faculty, and the dialogs)
//
// Exit code 1 when: a script error occurs, a role gets other buttons or notes than expected, any classify / revision /
// Path to approval control or text is on the page, a dialog has the wrong wording, or the page scrolls horizontally.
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

// ---- roles: permission lists from database/ProvisionalRoles.php -------------------------------------------------------
const rolesSource = read('database/ProvisionalRoles.php');
const base = ['dashboard.view', 'account.view', 'account.update'];
const ROLES = {};
for (const m of rolesSource.matchAll(/'(\w+)' => \['label' => '([^']+)'[\s\S]*?'permissions' => array_merge\(\$base, \[([\s\S]*?)\]\)\]/g)) {
    ROLES[m[1]] = { label: m[2], permissions: base.concat([...m[3].matchAll(/'([^']+)'/g)].map(x => x[1])) };
}
const ROLE_ORDER = ['super_admin', 'admin', 'acad_office', 'staff', 'acad_faculty'];
const USER_ID = { super_admin: 1, admin: 2, acad_office: 9, staff: 7, acad_faculty: 11 };   // 7 = the Staff user who submitted
for (const key of ROLE_ORDER) if (!ROLES[key]) { console.error('Role not found in ProvisionalRoles.php: ' + key); process.exit(2); }

// ---- the page markup with $can() resolved -------------------------------------------------------------------------
function pageBody(permissions, userId) {
    const source = read(PAGE);
    let html = source.slice(source.indexOf('<div class="main">'), source.indexOf('<script src="../assets/curriculum-common.js'));
    html = html.replace(/<\?php require __DIR__ \. '\/\.\.\/\.\.\/\.\.\/shared\/topbar\.php'; \?>/, '');
    // The three context fields (a PHP foreach) are recreated with the same ids.
    const start = html.indexOf('<?php foreach (');
    const end = html.indexOf('<?php endforeach; ?>') + '<?php endforeach; ?>'.length;
    html = html.slice(0, start) + ['program', 'curriculum', 'version'].map(key => '<div class="mapping-context-field"><label for="' + key + 'Search">' + key + '</label><div class="record-autocomplete">' +
        '<input type="search" id="' + key + 'Search" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="' + key + 'Options"' + (key === 'program' ? '' : ' disabled') + '/><input type="hidden" id="' + key + 'Id"/>' +
        '<button type="button" class="record-autocomplete-clear" data-autocomplete-clear aria-label="Clear" hidden></button><div class="record-autocomplete-options" id="' + key + 'Options" role="listbox" hidden></div></div></div>').join('') + html.slice(end);
    const can = permission => permissions.includes(permission);
    html = html.replace(/<\?= \$can\('([^']+)'\) \? '1' : '0' \?>/g, (_, p) => can(p) ? '1' : '0').replace(/<\?= \$userId \?>/g, String(userId));
    const IF = /<\?php if \(([^)]*(?:\([^)]*\)[^)]*)*)\): \?>((?:(?!<\?php if )[\s\S])*?)<\?php endif; \?>/;
    while (IF.test(html)) html = html.replace(IF, (_, condition, body) => {
        const value = condition.split('||').some(part => can(part.match(/\$can\('([^']+)'\)/)[1]));
        return value ? body : '';
    });
    if (/<\?/.test(html)) throw new Error('Unresolved PHP in the fixture: ' + html.match(/<\?[\s\S]{0,80}/)[0]);
    return html;
}
function pageCss() {
    const source = read(PAGE);
    const own = [...source.matchAll(/<link rel="stylesheet" href="([^"?]+\.css)/g)].map(m => m[1]).filter(href => !/^https?:/.test(href))
        .map(href => path.relative(ROOT, path.resolve(ROOT, 'modules/curriculum/pages', href)).replace(/\\/g, '/'));
    return ['css/csms-tokens.css', 'css/session-warning.css', 'css/csms-fonts.css', 'css/csms-components.css', 'css/csms-ctx-loading.css'].concat(own);
}

// ---- fixture data -------------------------------------------------------------------------------------------------
const cmo25 = { compliance_reference_id: 1, reference_purpose: 'regulatory', reference_code_snapshot: 'CMO 25 s.2015', reference_title_snapshot: 'CMO 25 s.2015',
    source_kind_snapshot: 'regulatory_document', issuing_body_snapshot: 'CHED', current_source_url: null, verification_status: 'verified', attachment_matches_current_source: true,
    current_notes: 'Program requirements, Article IV', linked_by_username: 'staff1', linked_at: '2026-11-13 10:00:00', evidence_events: [], current_assessments: {} };
const draft = { id: 31, curriculum_id: 5, version_label: 'BSIT 2026', status: 'draft', version_role: 'unclassified', record_source: null, review_status: 'not_started', baseline_version_id: null,
    curriculum_code: 'BSIT-2026', curriculum_name: 'BS Information Technology 2026', academic_program_id: 1, program_code: 'BSIT', program_name: 'Bachelor of Science in Information Technology',
    baseline_version_label: null, baseline_version_role: null, editable: true, references: [cmo25], snapshot_summary: { placements: 3, complete_snapshots: 0, last_capture: null } };
const submitBy = actor => ({ action: 'submit', actor_user_id: actor, actor_name: actor === 7 ? 'Staff One' : 'Super Admin', created_at: '2026-12-01 10:00:00', new_status: 'under_review', comments: '' });
const returnEvent = { action: 'return', actor_user_id: 9, actor_name: 'Acad Office', created_at: '2026-12-02 11:00:00', new_status: 'returned', comments: 'Fix the PE units.' };
const approveEvent = { action: 'approve', actor_user_id: 9, actor_name: 'Acad Office', created_at: '2026-12-02 11:00:00', new_status: 'approved', comments: 'Meets CMO 25.' };
const v = over => Object.assign({}, draft, over);
const h = (status, over) => Object.assign({ review_status: status, can_submit: false, submit_blocker: null, can_decide: status === 'under_review', events: [] }, over);
const STATES = {
    'draft': { ws: v({}), review: h('not_started', { can_submit: true }) },
    'draft-no-subjects': { ws: v({}), review: h('not_started', { submit_blocker: 'Add at least one subject before submitting for review.' }), empty: true },
    'in-review': { ws: v({ review_status: 'under_review', editable: false }), review: h('under_review', { events: [submitBy(7)] }) },
    'in-review-submitted-by-super-admin': { ws: v({ review_status: 'under_review', editable: false }), review: h('under_review', { events: [submitBy(1)] }) },
    'returned': { ws: v({ review_status: 'returned' }), review: h('returned', { can_submit: true, events: [returnEvent, submitBy(7)] }) },
    'approved': { ws: v({ review_status: 'approved', editable: false }), review: h('approved', { events: [approveEvent, submitBy(7)] }) },
    'old-revision-draft': { ws: v({ id: 32, version_label: 'BSIT 2026 rev 1', version_role: 'proposed', baseline_version_id: 30, baseline_version_label: 'BSIT 2026 reference', baseline_version_role: 'reference' }), review: h('not_started', { can_submit: true }) },
    'reference': { ws: v({ version_role: 'reference', status: 'active', editable: false }), review: h('not_started', { submit_blocker: 'A protected reference cannot be submitted for review.' }) },
    'ched-sample': { ws: v({ version_role: 'reference', record_source: 'cmo25_sample', status: 'active', editable: false, version_label: 'CMO No. 25, s. 2015' }), review: h('not_started', { submit_blocker: 'The CHED sample is a reference, not BCP data, so it cannot be submitted for review.' }) },
    'archived': { ws: v({ status: 'archived', review_status: 'approved', editable: false }), review: h('approved', { events: [approveEvent, submitBy(7)] }) }
};
const SUBMIT = ['Submit for review'], DECIDE = ['Approve', 'Return for changes'];
const WAIT = 'Waiting for Acad Office to review.', APPROVED = '' /* Approved: no note at all; the green chip says it */, EMPTY = 'Add at least one subject before submitting for review.';
// Expected header buttons and note per state and role (from the role's permissions in ProvisionalRoles.php).
function expected(state, roleKey) {
    const p = ROLES[roleKey].permissions, submit = p.includes('curriculum.review.submit'), decide = p.includes('curriculum.review.decide');
    switch (state) {
        case 'draft': case 'returned': case 'old-revision-draft': return { buttons: submit ? SUBMIT : [], note: '' };
        case 'draft-no-subjects': return { buttons: [], note: submit ? EMPTY : '' };
        case 'in-review': return decide && USER_ID[roleKey] !== 7 ? { buttons: DECIDE, note: '' } : { buttons: [], note: WAIT };
        case 'in-review-submitted-by-super-admin': return decide && USER_ID[roleKey] !== 1 ? { buttons: DECIDE, note: '' } : { buttons: [], note: WAIT };
        case 'approved': return { buttons: [], note: APPROVED };
        default: return { buttons: [], note: '' };   // reference, CHED sample, archived
    }
}
const SOURCES = [
    { id: 1, reference_code: 'CMO 25 s.2015', title: 'CMO 25 s.2015', source_kind: 'regulatory_document', issuing_body: 'CHED', verification_status: 'verified' },
    { id: 20, reference_code: 'BCP-BSIT-2026', title: 'BCP BSIT curriculum 2026', source_kind: 'institutional_curriculum', issuing_body: 'BCP Registrar', verification_status: 'verified' }
];
// Page 2 of the source list (the dialog reads every page): one more active source and an inactive one it must leave out.
const SOURCES_PAGE_2 = [
    { id: 21, reference_code: 'SRC-PAGE-2', title: 'BCP grading policy', source_kind: 'institutional_policy', issuing_body: 'BCP', verification_status: 'draft' },
    { id: 22, reference_code: 'WITHDRAWN-1', title: 'Withdrawn memo', source_kind: 'regulatory_document', issuing_body: 'CHED', verification_status: 'inactive' }
];
const PLACEMENTS = [['IT101', 'Introduction to Computing', 3], ['GE1', 'Understanding the Self', 3], ['PE1', 'PATHFit 1', 2]]
    .map(([code, title, units], i) => ({ id: 500 + i, subject_id: 900 + i, subject_code: code, subject_title: title, units, lecture_units: units, laboratory_units: 0, year_level: '1', semester: 'First Semester', is_required: 1, sequence_order: i + 1 }));

function fixture(state, roleKey, options) {
    const data = STATES[state];
    const ws = data.ws;
    const placements = data.empty ? [] : PLACEMENTS;
    const version = { id: ws.id, version_label: ws.version_label, status: ws.status, review_status: ws.review_status, version_role: ws.version_role, record_source: ws.record_source, effective_academic_year: '2026-2027' };
    const responses = {
        'program_actions.php|list': { programs: [{ id: 1, program_code: 'BSIT', program_name: ws.program_name, program_type: 'college' }] },
        'curriculum_actions.php|list': { curricula: [{ id: 5, curriculum_code: 'BSIT-2026', curriculum_name: ws.curriculum_name, academic_program_id: 1, status: 'active' }] },
        'version_actions.php|list': { versions: [version] },
        'version_actions.php|builder_summary': { summary: { placed_units: data.empty ? 0 : 8, target: { value: 146, rule_name: 'BSIT total units' }, last_edit: { at: '2026-12-01 09:30:00', by: 'Staff One' } } },
        'version_reference_actions.php|workspace': { workspace: ws },
        'review_actions.php|history': data.review,
        'assignment_actions.php|list': { assignments: placements, pagination: { total_records: placements.length, page: 1, total_pages: 1 } },
        'requirement_actions.php|workspace': { review: { sequencing: [], cycles: [] } },
        'compliance_actions.php|reference_list': { references: SOURCES, pagination: { total_records: SOURCES.length + SOURCES_PAGE_2.length, page: 1, total_pages: 2 } },
        'compliance_actions.php|reference_list|2': { references: SOURCES_PAGE_2, pagination: { total_records: SOURCES.length + SOURCES_PAGE_2.length, page: 2, total_pages: 2 } }
    };
    const stub = `
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason && e.reason.message || e.reason)));
const RESPONSES = ${JSON.stringify(responses)};
window.fetch = async function (url) {
  const u = new URL(String(url), location.href); const page = u.searchParams.get('page');
  const key = u.pathname.split('/').pop() + '|' + (u.searchParams.get('action') || '') + (u.searchParams.get('action') === 'reference_list' && page && page !== '1' ? '|' + page : '');
  const body = RESPONSES[key]; if (!body) window.__errors.push('unstubbed ' + key);
  return new Response(JSON.stringify(Object.assign({ success: true, message: 'ok' }, body || {})), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
document.addEventListener('csms:curriculum-context-cascade-ready', function (event) {
  const s = event.detail.selectors;
  setTimeout(function () { s[0].setSelected(RESPONSES['program_actions.php|list'].programs[0]); s[1].setSelected(RESPONSES['curriculum_actions.php|list'].curricula[0]); s[2].setSelected(RESPONSES['version_actions.php|list'].versions[0]); }, 0);
});`;
    const open = options.open === 'attach' ? "document.getElementById('tabDetails').click(); const b = document.getElementById('builderAttachOpen'); if (b && !b.hidden) b.click(); else window.__errors.push('no attach button');" + (options.purpose ? " setTimeout(function () { const f = document.getElementById('builderAttachForm'); f.elements.reference_purpose.value = '" + options.purpose + "'; f.elements.reference_purpose.dispatchEvent(new Event('change')); }, 200);" : '')
        : options.open ? "const b = document.querySelector('[data-builder-action=\"" + options.open + "\"]'); if (b) b.click(); else window.__errors.push('no " + options.open + " button');" : '';
    const measure = `
setTimeout(function () {
  ${open}
  setTimeout(function () {
    const shown = el => Boolean(el) && !el.hidden && el.getClientRects().length > 0;
    const review = document.getElementById('builderReviewModal');
    const out = {
      errors: window.__errors,
      buttons: [...document.querySelectorAll('#builderActions button')].map(b => b.textContent.trim()),
      note: shown(document.getElementById('builderNext')) ? document.getElementById('builderNext').textContent : '',
      more: [...document.querySelectorAll('#builderMoreMenu [role="menuitem"]')].map(i => i.textContent.trim()),
      attachButton: (b => b && !b.hidden ? b.textContent.trim() : '')(document.getElementById('builderAttachOpen')),
      attachLocked: (b => b && !b.hidden ? b.textContent.trim() : '')(document.getElementById('builderAttachLocked')),
      // Every control and text on the page and in its dialogs (hidden ones too): none may ask to classify or create a revision.
      forbidden: ((b => { b.querySelectorAll('script').forEach(s => s.remove()); return b.textContent; })(document.body.cloneNode(true)).match(/Classify as reference|Create revision|Path to approval|classifies it as a protected reference|revision is created from it|Changes start from a new revision/g) || []),
      forbiddenIds: ['builderPath', 'builderClassifyModal', 'builderCloneModal'].filter(id => document.getElementById(id)),
      lastEdit: document.getElementById('builderLastEdit').textContent,
      sub: document.getElementById('builderVersionSub').textContent,
      oldNote: /To change it, create a new curriculum/.test((b => { b.querySelectorAll('script').forEach(s => s.remove()); return b.textContent; })(document.body.cloneNode(true))),
      // The more-actions button against the unit tiles and the card's right edge (inside its padding).
      moreSpot: (m => { if (!m || m.hidden) return null; const b = document.getElementById('builderMoreBtn').getBoundingClientRect(), s = document.querySelector('.builder-stats').getBoundingClientRect(), hd = document.querySelector('.builder-header'), h = hd.getBoundingClientRect(), pad = parseFloat(getComputedStyle(hd).paddingRight) + parseFloat(getComputedStyle(hd).borderRightWidth);
        return { dy: Math.round(((b.top + b.bottom) / 2 - (s.top + s.bottom) / 2) * 10) / 10, gapRight: Math.round((h.right - pad - b.right) * 10) / 10, top: Math.round(b.top), left: Math.round(b.left), inCard: Math.round(b.top - h.top), cardTop: Math.round(h.top), cardH: Math.round(h.height) }; })(document.getElementById('builderMore')),
      details: [...document.querySelectorAll('#builderDetails > div')].map(d => d.querySelector('dt').textContent),
      adoption: ([...document.querySelectorAll('#builderDetails > div')].find(d => d.querySelector('dt').textContent === 'Institutional adoption') || { querySelector: () => ({ textContent: '' }) }).querySelector('dd').textContent,
      dialog: review && !review.hidden ? { title: document.getElementById('builderReviewTitle').textContent, label: document.getElementById('builderReviewLabel').textContent,
        button: document.getElementById('builderReviewSubmit').textContent, required: document.querySelector('#builderReviewForm textarea').required } : null,
      attachDialog: (m => m && !m.hidden ? { title: document.getElementById('builderAttachTitle').textContent, help: document.getElementById('builderAttachPurposeHelp').textContent,
        groups: [...document.querySelectorAll('#builderAttachForm optgroup')].map(g => g.label),
        options: [...document.querySelectorAll('#builderAttachForm select[name="compliance_reference_id"] option')].filter(o => o.value).map(o => o.textContent + (o.disabled ? ' [disabled]' : '')),
        more: (a => a ? a.textContent.trim() : '')(document.querySelector('#builderAttachMore a')) } : null)(document.getElementById('builderAttachModal')),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
    };
    const pre = document.createElement('pre'); pre.id = 'fixtureResult'; pre.textContent = JSON.stringify(out); document.body.appendChild(pre);
    ${options.forShot ? "pre.style.display = 'none';" : ''}
  }, 400);
}, 1200);`;
    const css = pageCss().map(href => '<link rel="stylesheet" href="' + fileUrl(href) + '"/>').join('\n');
    const scripts = ['curriculum-common.js', 'placement-groups.js', 'builder-workspace.js'].map(f => '<script src="' + fileUrl('modules/curriculum/assets/' + f) + '"></script>').join('\n');
    return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/>' + css + '</head><body>' +
        pageBody(ROLES[roleKey].permissions, USER_ID[roleKey]) + '<script>' + stub + '</script>' + scripts + '<script>' + measure + '</script></body></html>';
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'csms-approval-'));
function render(state, roleKey, width, options) {
    const file = path.join(tmp, [state, roleKey, width, options.open || '', options.purpose || ''].join('-') + '.html');
    fs.writeFileSync(file, fixture(state, roleKey, options));
    const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', '--hide-scrollbars', '--window-size=' + width + ',' + (options.height || 1000), '--virtual-time-budget=4000'];
    if (options.shot) {
        execFileSync(EDGE, args.concat(['--screenshot=' + options.shot, 'file:///' + file.replace(/\\/g, '/')]), { stdio: 'ignore', timeout: 60000 });
        return null;
    }
    const dom = execFileSync(EDGE, args.concat(['--dump-dom', 'file:///' + file.replace(/\\/g, '/')]), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = dom.match(/<pre id="fixtureResult"[^>]*>([\s\S]*?)<\/pre>/);
    if (!m) throw new Error('No result for ' + file);
    return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
}

const problems = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
console.log('Header buttons and note per state and role (Draft = not started).\n');
for (const state of Object.keys(STATES)) {
    console.log('== ' + state);
    for (const roleKey of ROLE_ORDER) {
        const r = render(state, roleKey, 1280, {});
        const want = expected(state, roleKey);
        console.log('  ' + ROLES[roleKey].label.padEnd(15) + (r.buttons.length ? r.buttons.map(b => '[' + b + ']').join(' ') : '(no button)') + (r.note ? '  | ' + r.note : '') + (r.attachButton ? '  | Details: [' + r.attachButton + ']' : '') + (r.attachLocked ? '  | Details: ' + r.attachLocked : ''));
        if (r.errors.length) problems.push(state + ' ' + roleKey + ': script errors ' + r.errors.join('; '));
        if (!same(r.buttons, want.buttons)) problems.push(state + ' ' + roleKey + ': buttons ' + JSON.stringify(r.buttons) + ', expected ' + JSON.stringify(want.buttons));
        if (r.note !== want.note) problems.push(state + ' ' + roleKey + ': note "' + r.note + '", expected "' + want.note + '"');
        if (r.forbidden.length || r.forbiddenIds.length) problems.push(state + ' ' + roleKey + ': classify / revision UI on the page: ' + r.forbidden.concat(r.forbiddenIds).join(', '));
        if (r.more.some(item => /classif|revision/i.test(item))) problems.push(state + ' ' + roleKey + ': menu offers ' + r.more.join(', '));
        if (roleKey === 'acad_faculty' && (r.buttons.length || r.attachButton)) problems.push(state + ': Acad Faculty sees a button');
        if (r.attachButton && r.attachButton !== 'Attach supporting document (optional)') problems.push(state + ' ' + roleKey + ': attach label "' + r.attachButton + '"');
        // Attach follows the edit rule: the button on Draft / Returned, a one-line hint on In review / Approved, nothing otherwise.
        const mayAttach = ROLES[roleKey].permissions.includes('curriculum.reference.attach');
        const wantAttach = mayAttach && ['draft', 'draft-no-subjects', 'returned', 'old-revision-draft'].includes(state);
        const wantLocked = mayAttach && ['in-review', 'in-review-submitted-by-super-admin', 'approved'].includes(state) ? 'Attachments are locked after submission.' : '';
        if (Boolean(r.attachButton) !== wantAttach) problems.push(state + ' ' + roleKey + ': attach button ' + (r.attachButton ? 'shown' : 'hidden') + ', expected ' + (wantAttach ? 'shown' : 'hidden'));
        if (r.attachLocked !== wantLocked) problems.push(state + ' ' + roleKey + ': attach hint "' + r.attachLocked + '", expected "' + wantLocked + '"');
        if (r.overflow > 0) problems.push(state + ' ' + roleKey + ': horizontal scroll ' + r.overflow + 'px');
        if (r.oldNote) problems.push(state + ' ' + roleKey + ': the old "create a new curriculum" note is on the page');
        if (r.sub !== 'Bachelor of Science in Information Technology') problems.push(state + ' ' + roleKey + ': subtitle "' + r.sub + '", expected the program name only');
        // Details: who approved it and when, from the review history; anything else is plainly not approved.
        const wantAdoption = STATES[state].review.review_status === 'approved' ? /^Approved by Acad Office on (Dec 2, 2026|2 Dec 2026)$/ : /^Not yet approved$/;
        if (!wantAdoption.test(r.adoption)) problems.push(state + ' ' + roleKey + ': adoption "' + r.adoption + '", expected ' + wantAdoption);
        if (roleKey === 'staff' && ['draft', 'approved'].includes(state)) console.log('    Details > Institutional adoption: "' + r.adoption + '"');
        if (roleKey === 'super_admin' && ['draft', 'old-revision-draft', 'reference'].includes(state)) console.log('    card: "' + r.lastEdit + '"  details: ' + r.details.join(', '));
    }
}

console.log('\n== Dialogs');
const DIALOGS = [
    ['draft', 'staff', 'submit', { title: 'Submit for review', label: 'Comment (optional)', button: 'Submit for review', required: false }],
    ['in-review', 'acad_office', 'approve', { title: 'Approve', label: 'Reason (required)', button: 'Approve', required: true }],
    ['in-review', 'acad_office', 'return', { title: 'Return for changes', label: 'Reason (required)', button: 'Return for changes', required: true }]
];
for (const [state, roleKey, open, want] of DIALOGS) {
    const r = render(state, roleKey, 1280, { open });
    console.log('  ' + open.padEnd(8) + JSON.stringify(r.dialog));
    if (r.errors.length) problems.push('dialog ' + open + ': ' + r.errors.join('; '));
    if (!same(r.dialog, want)) problems.push('dialog ' + open + ': ' + JSON.stringify(r.dialog) + ', expected ' + JSON.stringify(want));
}
const attach = render('draft', 'staff', 1280, { open: 'attach' });
console.log('  attach  ' + JSON.stringify(attach.attachDialog));
if (attach.errors.length) problems.push('attach dialog: ' + attach.errors.join('; '));
if (!attach.attachDialog || attach.attachDialog.title !== 'Attach supporting document' || /reference/i.test(attach.attachDialog.help)) problems.push('attach dialog: ' + JSON.stringify(attach.attachDialog));
// Every active source, regulations included, across pages; the attached CMO 25 is marked for its purpose; the Sources link for compliance.view.
if (attach.attachDialog) {
    const opts = attach.attachDialog.options.join(' | ');
    if (!/BCP-BSIT-2026/.test(opts) || !/SRC-PAGE-2/.test(opts) || /WITHDRAWN/.test(opts)) problems.push('attach dialog sources: ' + opts);
    if (attach.attachDialog.more !== "Need a document that isn't listed? A Super Admin adds it in Compliance Validator → Sources.") problems.push('attach dialog link: "' + attach.attachDialog.more + '"');
}
for (const state of ['returned', 'old-revision-draft']) {
    const r = render(state, 'super_admin', 1280, { open: 'attach' });
    if (r.errors.length || !r.attachDialog) problems.push('attach dialog on ' + state + ' (Super Admin): ' + (r.errors.join('; ') || 'did not open'));
}
const attachRegulatory = render('draft', 'staff', 1280, { open: 'attach', purpose: 'regulatory' });
console.log('  attach (Regulatory context) ' + JSON.stringify(attachRegulatory.attachDialog && attachRegulatory.attachDialog.options));
if (!attachRegulatory.attachDialog || !attachRegulatory.attachDialog.options.includes('CMO 25 s.2015 — Regulatory document — CHED (already attached) [disabled]')) problems.push('attach dialog: CMO 25 not marked (already attached) for Regulatory context');

console.log('\n== Layout: horizontal scroll and the ⋯ button at 1440 / 1280 / 1024 px');
for (const width of [1440, 1280, 1024]) {
    const spots = new Set();
    for (const state of Object.keys(STATES)) for (const roleKey of ['super_admin', 'acad_office']) {
        const r = render(state, roleKey, width, {});
        if (r.overflow > 0) problems.push(width + ' ' + state + ' ' + roleKey + ': horizontal scroll ' + r.overflow + 'px');
        if (!r.moreSpot) { if (roleKey === 'super_admin') problems.push(width + ' ' + state + ': no ⋯ button for Super Admin'); continue; }
        // Right edge of the card, vertically centred on the unit tiles, and the same spot on every version.
        if (Math.abs(r.moreSpot.dy) > 1) problems.push(width + ' ' + state + ' ' + roleKey + ': ⋯ is ' + r.moreSpot.dy + 'px off the middle of the unit tiles');
        if (Math.abs(r.moreSpot.gapRight) > 1) problems.push(width + ' ' + state + ' ' + roleKey + ': ⋯ is ' + r.moreSpot.gapRight + 'px from the card\'s right edge');
        spots.add(r.moreSpot.left + ',' + r.moreSpot.inCard);   // inside the card: the card itself sits lower when the page header wraps
    }
    if (spots.size > 1) problems.push(width + ' px: ⋯ is not in the same place on every version: ' + [...spots].join(' / '));
    console.log('  ' + width + ' px: ⋯ at ' + [...spots].join(' / ') + ' (left, px below the card top), centred on the unit tiles');
}

if (process.env.APPROVAL_SHOTS) {
    fs.mkdirSync(process.env.APPROVAL_SHOTS, { recursive: true });
    for (const state of ['draft', 'in-review', 'returned', 'approved']) for (const roleKey of ['staff', 'acad_office', 'acad_faculty']) {
        render(state, roleKey, 1280, { forShot: true, height: 900, shot: path.join(process.env.APPROVAL_SHOTS, state + '-' + roleKey + '.png') });
    }
    render('draft', 'staff', 1280, { forShot: true, open: 'submit', height: 800, shot: path.join(process.env.APPROVAL_SHOTS, 'dialog-submit-staff.png') });
    render('in-review', 'acad_office', 1280, { forShot: true, open: 'return', height: 800, shot: path.join(process.env.APPROVAL_SHOTS, 'dialog-return-acad_office.png') });
    render('draft', 'staff', 1280, { forShot: true, open: 'attach', height: 800, shot: path.join(process.env.APPROVAL_SHOTS, 'dialog-attach-staff.png') });
    render('in-review', 'acad_office', 1024, { forShot: true, height: 900, shot: path.join(process.env.APPROVAL_SHOTS, 'layout-1024-in-review-acad_office.png') });
    console.log('\nScreenshots: ' + process.env.APPROVAL_SHOTS);
}
fs.rmSync(tmp, { recursive: true, force: true });
if (problems.length) { console.log('\nFAIL\n  ' + problems.join('\n  ')); process.exit(1); }
console.log('\nPASS: the expected buttons and notes for every state and role, no classify / revision / Path to approval UI, the dialog wording, no approved note, the program name alone under the title, the more-actions button centred at the right edge, no horizontal scroll.');
