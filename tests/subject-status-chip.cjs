'use strict';
// Subject status chip for reference-only subjects. A subject the CHED sample importer copied in (record_source set; stored inactive
// on purpose, see database/seeds/import_cmo25_sample.php) reads "Reference only" in the reference style with its tooltip, through
// ONE shared function (CurriculumUI.subjectReferenceChip / subjectStatusKind in curriculum-common.js); BCP's own subjects keep each
// page's Active / Inactive chip. Runs the real functions in a sandbox and checks every call site. No browser, server or database.
//   node tests/subject-status-chip.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const slice = (source, start, end) => { const from = source.indexOf(start), to = source.indexOf(end, from); assert.ok(from !== -1 && to !== -1, 'found ' + start); return source.slice(from, to); };

const common = read('modules/curriculum/assets/curriculum-common.js');
const ui = vm.runInNewContext(slice(common, 'function escapeHtml(value)', '\n    }\n') + '\n    }\n' + slice(common, 'const SUBJECT_REFERENCE_TIP = ', 'function statusBadge(')
    + '; ({ escapeHtml, subjectStatusKind, subjectReferenceChip });', {});
const tip = "Copied from the CHED sample for reference. Not part of BCP's subject list.";
const ref = { status: 'inactive', record_source: 'ched_cmo25_2015_sample', subject_code: 'CMO25-CC102' };
assert.equal(ui.subjectReferenceChip(ref), '<span class="csms-chip csms-chip--reference" title="' + ui.escapeHtml(tip) + '">Reference only</span>', 'CHED sample copy: Reference only, reference style, tooltip');
assert.equal(ui.subjectReferenceChip({ status: 'inactive', record_source: null }), '', "BCP's own subject: no reference chip");
assert.deepEqual([ref, { status: 'active', record_source: 'x' }, { status: 'active' }, { status: 'inactive' }, { status: 'inactive', record_source: '' }].map(ui.subjectStatusKind),
    ['reference', 'reference', 'active', 'inactive', 'inactive'], 'status kind for filters: reference-only whatever its stored status');

// Subjects page: one statusChip for search hits, Matching subjects, the unplaced list, the program view and details.
const master = read('modules/curriculum/assets/subject-master.js');
const statusChip = vm.runInNewContext(slice(master, 'const statusChip = ', 'const friendly = ') + '; statusChip;', { ui });
assert.equal(statusChip(ref).includes('Reference only'), true);
assert.equal(statusChip({ status: 'inactive' }), '<span class="csms-chip csms-chip--archived">Inactive</span>', "BCP inactive: the red Inactive chip");
assert.equal(statusChip({ status: 'active' }), '<span class="csms-chip csms-chip--approved">Active</span>');
const calls = [...master.matchAll(/statusChip\(([^)]*)\)/g)].map(m => m[1]);
assert.deepEqual(calls.sort(), ['r', 'row', 'row', 'subject'], 'every chip on the page gets the whole record');
// Program view "All statuses" filter: Reference only is its own option and filters by the shared kind (not the stored status).
const page = read('modules/curriculum/pages/subjects.php');
assert.match(page, /<select class="csms-select" id="programStatus"[^>]*><option value="">All statuses<\/option><option value="active">Active<\/option><option value="inactive">Inactive<\/option><option value="reference">Reference only<\/option><\/select>/);
assert.ok(master.includes('(!status || ui.subjectStatusKind(r) === status)') && master.includes("['active', 'inactive', 'reference'].includes(p.get('pst'))"), 'program view filter and its URL value use the shared kind');
const rows = [{ status: 'active' }, { status: 'inactive' }, ref];
assert.deepEqual(['active', 'inactive', 'reference'].map(s => rows.filter(r => ui.subjectStatusKind(r) === s).length), [1, 1, 1], 'each option matches only its own subjects');
// Academic Program Assignment: the same shared chip in the subject rows and the usage dialog.
const pa = read('modules/curriculum/assets/program-assignment.js');
assert.ok(pa.includes('subjectChip({ status: r.subject_status, record_source: r.record_source })') && pa.includes("(ui.subjectReferenceChip(subject) || chip(active ? 'approved' : 'inactive'"), 'Program Assignment uses the shared chip');
console.log('PASS: subject status chip (one shared Reference only chip + kind; Subjects page chips and program-view filter; Program Assignment; BCP Active / Inactive unchanged)');
