'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sandbox = { window: {}, Intl, Map, Set };
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/placement-groups.js', 'utf8'), sandbox);
const label = sandbox.window.CurriculumPlacementView.yearLabel;
for (const [raw, want] of [['3rd Yr', '3rd Year'], ['3rd yr', '3rd Year'], ['3rd', '3rd Year'], ['3', '3rd Year'], ['Year 3', '3rd Year'], ['1st Year', '1st Year'],
    ['2nd yr', '2nd Year'], ['4th Year', '4th Year'], ['11', '11'], ['Grade 11', 'Grade 11'], ['Summer Bridge', 'Summer Bridge'], ['', ''], [null, '']]) {
    assert.equal(label(raw), want, String(raw));
}
console.log('PASS: year label helper (any version, unknown values kept as stored)');

// Builder Plan columns: 1 = left (1st Semester), 2 = right (2nd Semester), 0 = its own full-width card under the pair.
const slot = sandbox.window.CurriculumPlacementView.termSlot;
for (const [raw, want] of [['1st Semester', 1], ['2nd Semester', 2], ['1', 1], ['2', 2], ['1st', 1], ['2nd sem', 2], ['Sem 1', 1], ['Semester 2', 2],
    ['First Semester', 1], ['second semester', 2], ['1st Term', 1], ['2nd  Term', 2], ['  1st Semester ', 1],
    ['Summer', 0], ['Midyear', 0], ['3rd Term', 0], ['3', 0], ['3rd Semester', 0], ['12th Semester', 0], ['1st Semester Summer', 0], ['', 0], [null, 0]]) {
    assert.equal(slot(raw), want, String(raw));
}
console.log('PASS: term column helper (1st / 2nd pair; Summer, Midyear, 3rd Term and anything else on its own)');
