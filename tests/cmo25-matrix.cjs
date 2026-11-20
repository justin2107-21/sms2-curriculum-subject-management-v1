'use strict';
// DB-free regression for the Subject Mapping matrix renderer: CHED sample levels, inferred marker, BCP check marks unchanged.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const window = {}; vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/subject-mapping-matrix.js', 'utf8'), { window });
const M = window.SubjectMappingMatrix; let checks = 0; const ok = (c, m) => { assert.ok(c, m); checks++; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const outcomes = [{ id: 1, outcome_code: 'IT01', outcome_text: 'a' }, { id: 2, outcome_code: 'IT02', outcome_text: 'b' }, { id: 3, outcome_code: 'IT03', outcome_text: 'c' }];
const rows = [{ placement_id: 10, subject_code: 'CC101', subject_title: 'Intro', year_level: '1st Year', semester: '1st Semester' }];
const group = rs => ({ years: new Map([['1st Year', new Map([['1st Semester', { rows: rs }]])]]) });
const helpers = extra => ({ esc, group, yearLabel: y => y, editable: false, ...extra });

// CHED sample: confident E, inferred I, unmapped
const sampleMappings = [{ id: 1, placement_id: 10, outcome_id: 1, level: 'E', level_inferred: 0 }, { id: 2, placement_id: 10, outcome_id: 3, level: 'I', level_inferred: 1 }];
const sample = { label: 'CHED CMO 25 s.2015 sample - reference, not BCP data', level_label: 'CHED sample level as printed (I/E/D)', level_tooltip: 'tip', alignment_note: 'Planned/sample alignment, not measured attainment.' };
const html = M.render(rows, outcomes, M.index(sampleMappings), helpers({ sample }));
ok(html.includes('map-cell--level') && /map-cell--level[^>]*>E</.test(html), 'confident level shows its letter');
ok(/map-cell--inferred[^>]*title="Level inferred from scan glyph \(legend not printed in CMO 25\)"[^>]*>I\*</.test(html), 'inferred level shows I* with the inferred tooltip');
ok((html.match(/map-cell--inferred/g) || []).length === 1, 'only the inferred cell is marked');
ok(html.includes('sample - reference, not BCP data') && html.includes('CHED sample level as printed (I/E/D)') && html.includes('not measured attainment'), 'label, level label and alignment note are shown');
ok(html.includes('inferred from the scan glyph'), 'inferred cell has a screen-reader text');
ok((html.split('<tbody>')[1].split('</tbody>')[0].match(/map-cell--on/g) || []).length === 2, 'exactly the two mapped cells in the table body are on');

// BCP mapping: no level -> the usual check mark, no CHED text
const bcp = M.render(rows, outcomes, M.index([{ id: 5, placement_id: 10, outcome_id: 2 }]), helpers({}));
ok(bcp.includes('fa-check') && !bcp.includes('map-cell--level') && !bcp.includes('map-sample-note') && !bcp.includes('CHED'), 'BCP mapping keeps the check mark and shows no CHED text');
console.log(`PASS: ${checks} Subject Mapping matrix checks`);
