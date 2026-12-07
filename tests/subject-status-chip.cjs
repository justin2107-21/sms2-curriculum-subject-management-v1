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

// Subject dialog: the one statusChip of subject-form.js.
const master = read('modules/curriculum/assets/subject-form.js');
const statusChip = vm.runInNewContext(slice(master, 'const statusChip = ', 'const friendly = ') + '; statusChip;', { ui });
assert.equal(statusChip(ref).includes('Reference only'), true);
assert.equal(statusChip({ status: 'inactive' }), '<span class="csms-chip csms-chip--archived">Inactive</span>', "BCP inactive: the red Inactive chip");
assert.equal(statusChip({ status: 'active' }), '<span class="csms-chip csms-chip--approved">Active</span>');
const list = read('modules/curriculum/assets/subject-catalog.js');
assert.ok(master.includes('statusChip(subject)') && list.includes('referenceChip(row)') && list.includes('ui.statusBadge(row.status)'), 'dialog chip gets the whole record; the Unassigned list marks reference copies');
const rows = [{ status: 'active' }, { status: 'inactive' }, ref];
assert.deepEqual(['active', 'inactive', 'reference'].map(s => rows.filter(r => ui.subjectStatusKind(r) === s).length), [1, 1, 1], 'each kind matches only its own subjects');
// Academic Strand/Course Assignment tables: status is the shared badge; a reference-only copy gets the small "Reference" chip by its code.
const pa = read('modules/curriculum/assets/program-assignment.js'), form = read('modules/curriculum/assets/subject-form.js');
assert.ok(pa.includes('referenceChip(r)') && pa.includes('ui.statusBadge(r.subject_status)') && form.includes("record?.record_source ? ' <span class=\"csms-chip csms-chip--reference\""), 'Program table: Reference chip only for reference-only subjects');
console.log('PASS: subject status chip (one shared Reference only chip + kind; subject dialog; Reference chip in the tables; BCP Active / Inactive unchanged)');
