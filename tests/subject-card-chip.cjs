'use strict';
// Subjects page (Subject Master) program / strand cards: the ONE status chip from the per-bucket version counts the server
// sends (version_statuses; each visible version is in exactly one bucket). Runs the real cardChip() and STATUS_CHIPS from
// modules/curriculum/assets/subject-catalog.js in a sandbox. No browser, no server, no database.
//   node tests/subject-card-chip.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'modules', 'curriculum', 'assets', 'subject-catalog.js'), 'utf8');
const pick = (start, end) => {
    const from = source.indexOf(start), to = source.indexOf(end, from);
    assert.ok(from !== -1 && to !== -1, 'subject-catalog.js contains ' + start);
    return source.slice(from, to);
};
const code = pick('const STATUS_CHIPS = ', 'const CARD_CHIP_ORDER = ') + pick('const CARD_CHIP_ORDER = ', 'const statusBreakdown');
const cardChip = vm.runInNewContext(code + '; cardChip;', {});
const label = statuses => { const chip = cardChip(statuses); return chip ? chip[0] + ' ' + chip[1] : null; };

const cases = [
    ['only approved', { approved: 1 }, 'Approved csms-chip--approved'],
    ['approved + draft', { approved: 1, draft: 3 }, 'Approved csms-chip--approved'],
    ['approved + in review + returned + active + draft + archived', { approved: 1, in_review: 1, returned: 1, active: 1, draft: 1, archived: 1 }, 'Approved csms-chip--approved'],
    ['only in_review', { in_review: 2 }, 'In review csms-chip--under_review'],
    ['in_review + returned + active', { in_review: 1, returned: 1, active: 1 }, 'In review csms-chip--under_review'],
    ['only returned', { returned: 1 }, 'Returned csms-chip--returned'],
    ['returned + draft + archived', { returned: 1, draft: 4, archived: 2 }, 'Returned csms-chip--returned'],
    ['only active', { active: 1 }, 'Active csms-chip--active'],
    ['active + draft', { active: 1, draft: 3 }, 'Active csms-chip--active'],
    ['only draft', { draft: 2 }, 'Draft csms-chip--draft'],
    ['draft + archived', { draft: 2, archived: 5 }, 'Draft csms-chip--draft'],
    ['only archived', { archived: 3 }, 'Archived csms-chip--archived'],
    ['nothing visible (empty object)', {}, null],
    ['nothing visible (missing)', undefined, null],
    ['nothing visible (zero counts)', { approved: 0, draft: 0, archived: 0 }, null],
    ['counts as strings', { approved: '1', archived: '2' }, 'Approved csms-chip--approved']
];
for (const [name, statuses, want] of cases) assert.equal(label(statuses), want, name);
console.log('PASS: Subjects card chip, ' + cases.length + ' cases (Approved > In review > Returned > Active > Draft; Archived only when every visible version is archived; no chip when none is visible).');
