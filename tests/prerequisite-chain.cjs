'use strict';
// Chain Viewer layout (modules/curriculum/assets/prerequisite-chain.js): pure functions, no DOM, no database.
// Run: node tests/prerequisite-chain.cjs
const assert = require('node:assert/strict');
require('../modules/curriculum/assets/prerequisite-chain.js');
const C = globalThis.PrerequisiteChain;
let n = 0; const ok = (cond, label) => { assert.ok(cond, label); n++; };

// Fixture: stored rules as the page has them ({ subject_id, required_subject_id }); period_position as the server sends it
// (AcademicSequenceValidator::sequenceOrder: year 1 = 1, 2, Summer 3; year 2 = 4, 5, Summer 6; ...).
const seq = (year, term) => term === null ? null : (year - 1) * 3 + ({ '1st Semester': 1, '2nd Semester': 2, Summer: 3 })[term];
const place = (id, code, year, term) => ({ subject_id: id, subject_code: code, subject_title: 'Subject ' + code, year_level: year ? year + (year === 1 ? 'st' : year === 2 ? 'nd' : year === 3 ? 'rd' : 'th') + ' Year' : null, semester: term, period_position: year ? seq(year, term) : null });
const placements = [place(1, 'A1', 1, '1st Semester'), place(2, 'A2', 1, '2nd Semester'), place(3, 'A3', 1, 'Summer'), place(4, 'A4', 2, '1st Semester'),
    place(5, 'B5', 2, '1st Semester'), place(6, 'B6', 2, '2nd Semester'), place(7, 'X7', null, null), place(8, 'Z8', 1, '1st Semester')];
const stored = [{ subject_id: 2, required_subject_id: 1 }, { subject_id: 3, required_subject_id: 2 }, { subject_id: 4, required_subject_id: 3 }, { subject_id: 5, required_subject_id: 3 },
    { subject_id: 6, required_subject_id: 4 }, { subject_id: 7, required_subject_id: 4 }, { subject_id: 4, required_subject_id: 3 } /* duplicate rule */];
const row = id => placements.find(p => p.subject_id === id);
const requires = id => stored.filter(e => e.subject_id === id).map(e => e.required_subject_id);
const unlocks = id => [...new Set(stored.filter(e => e.required_subject_id === id).map(e => e.subject_id))];

// 1. What the chain shows: exactly the stored rules, all levels, nothing inferred.
const both = C.collect(3, 'both', requires, unlocks);
ok([...both.ids].sort().join() === '1,2,3,4,5,6,7', 'Both: all prerequisites (A2, A1) and everything unlocked (A4, B5, B6, X7); Z8 (no rule) is not included');
ok(both.relation.get(3) === 'selected' && both.relation.get(1) === 'before' && both.relation.get(7) === 'after', 'relations: selected / before / after');
ok([...C.collect(3, 'before', requires, unlocks).ids].sort().join() === '1,2,3', 'Before: prerequisites only, all levels');
ok([...C.collect(3, 'after', requires, unlocks).ids].sort().join() === '3,4,5,6,7', 'After: unlocked subjects only, all levels');
ok(C.collect(8, 'both', requires, unlocks).ids.size === 1, 'a subject without rules has no chain');
ok(C.collect(1, 'after', id => [], id => id === 1 ? [2] : id === 2 ? [1] : []).cyclic === true, 'a reachable cycle is reported (the chain is then not drawn)');
const edges = C.edgesWithin(stored, both.ids);
ok(edges.length === 6 && new Set(edges.map(e => e.join('>'))).size === 6, 'stored rules inside the chain, a duplicate rule drawn once');
ok(edges.every(([from, to]) => stored.some(e => e.required_subject_id === from && e.subject_id === to)), 'every edge is a stored rule, from the required subject to the subject that needs it');
ok(C.edgesWithin(stored, C.collect(3, 'before', requires, unlocks).ids).length === 2, 'Before: only the rules among the prerequisites');

// 2. Term bands: the server's sequence order, Summer after the 2nd Semester, one last band without a term.
const bands = C.bands([...both.ids], row);
ok(bands.map(b => b.label).join(' | ') === '1st Year - 1st Semester | 1st Year - 2nd Semester | 1st Year - Summer | 2nd Year - 1st Semester | 2nd Year - 2nd Semester | Term not specified', 'bands in sequence order, Summer after the 2nd Semester');
ok(bands.at(-1).key === 'none' && bands.at(-1).position === null && bands.at(-1).ids.join() === '7', 'Term not specified: one band, last, no invented position');
ok(bands.find(b => b.position === 4).ids.join() === '4,5', 'subjects of the same term share one band');
ok(C.termLabel(row(7)) === null && C.termLabel(row(3)) === '1st Year - Summer', 'term label from the placement, none when the term is not verifiable');

// 3. Barycenter ordering reduces crossings.
const crossings = (list, es) => { const pos = new Map(); list.forEach(b => b.ids.forEach((id, i) => pos.set(id, i))); const band = new Map(); list.forEach((b, i) => b.ids.forEach(id => band.set(id, i)));
    let c = 0; es.forEach(([a, b], i) => es.slice(i + 1).forEach(([x, y]) => { if (band.get(a) === band.get(x) && band.get(b) === band.get(y) && (pos.get(a) - pos.get(x)) * (pos.get(b) - pos.get(y)) < 0) c++; })); return c; };
const crossing = [{ key: '1', ids: [11, 12] }, { key: '2', ids: [21, 22] }], crossEdges = [[11, 22], [12, 21]];
const before = crossings(crossing, crossEdges); C.order(crossing, crossEdges);
ok(before === 1 && crossings(crossing, crossEdges) === 0, 'barycenter sweeps remove a crossing that code order creates');

// 4. Geometry: never wider than the box, at any width; two rows of labels when narrow.
for (const width of [320, 390, 560, 700, 734, 768, 900, 1024, 1120, 1440, 1920]) {
    const g = C.columns(width), used = (g.narrow ? 0 : g.gutter + 24) + g.cols * 210 + (g.cols - 1) * g.gap + 16;
    ok(g.cols >= 1 && g.cols <= 6 && (used <= width || g.cols === 1), 'columns fit the width ' + width + ' (' + g.cols + ' cols)');
}
ok(C.columns(500).narrow === true && C.columns(500).gutter === 0 && C.columns(1440).narrow === false, 'band label above the subjects when narrow, in a gutter otherwise');

// 5. Grid: rows centred on whole columns (one column grid for every band); 30+ subjects stay on the grid.
const big = [{ key: '1', ids: Array.from({ length: 40 }, (_, i) => 100 + i) }, { key: '2', ids: [200] }];
const cells = C.grid(big, 3);
ok(cells.size === 41 && new Set([...cells.values()].map(c => c.band + ':' + c.row + ':' + c.col)).size === 41, '40 subjects in one band: every subject has its own cell');
ok([...cells.values()].every(c => c.col >= 1 && c.col <= 3) && Math.max(...[...cells.values()].filter(c => c.band === 0).map(c => c.row)) === 14, 'wraps inside the band (14 rows of 3), never wider than the grid');
ok(cells.get(200).col === 2 && cells.get(139).col === 2, 'a short row is centred on whole columns');
const long = Array.from({ length: 35 }, (_, i) => ({ subject_id: 300 + i, subject_code: 'L' + i, period_position: (i % 12) + 1, year_level: 'Y', semester: 'S' }));
const longStored = long.slice(1).map((p, i) => ({ subject_id: p.subject_id, required_subject_id: long[i].subject_id }));
const longChain = C.collect(317, 'both', id => longStored.filter(e => e.subject_id === id).map(e => e.required_subject_id), id => longStored.filter(e => e.required_subject_id === id).map(e => e.subject_id));
const longBands = C.order(C.bands([...longChain.ids], id => long.find(p => p.subject_id === id)), C.edgesWithin(longStored, longChain.ids));
ok(longChain.ids.size === 35 && longBands.length === 12 && C.grid(longBands, 2).size === 35, 'a 35-subject chain: all levels collected, 12 term bands, every subject placed');

// 6. Routing: no edge passes over a subject it does not connect (adjacent rows, several rows down, upward, same row).
const sample = d => { // points along an SVG path made of M / L / Q / C commands
    const tokens = d.match(/[MLQC]|-?\d+(\.\d+)?(e-?\d+)?/g), pts = []; let i = 0, cur = null, cmd = null; const num = () => Number(tokens[i++]);
    while (i < tokens.length) { if (/[MLQC]/.test(tokens[i])) cmd = tokens[i++];
        if (cmd === 'M') cur = [num(), num()];
        else if (cmd === 'L') { const p = [num(), num()]; for (let t = 0; t <= 1; t += .02) pts.push([cur[0] + (p[0] - cur[0]) * t, cur[1] + (p[1] - cur[1]) * t]); cur = p; }
        else if (cmd === 'Q') { const c = [num(), num()], p = [num(), num()]; for (let t = 0; t <= 1; t += .02) pts.push([(1 - t) ** 2 * cur[0] + 2 * (1 - t) * t * c[0] + t * t * p[0], (1 - t) ** 2 * cur[1] + 2 * (1 - t) * t * c[1] + t * t * p[1]]); cur = p; }
        else if (cmd === 'C') { const a = [num(), num()], b = [num(), num()], p = [num(), num()]; for (let t = 0; t <= 1; t += .02) { const u = 1 - t; pts.push([u ** 3 * cur[0] + 3 * u * u * t * a[0] + 3 * u * t * t * b[0] + t ** 3 * p[0], u ** 3 * cur[1] + 3 * u * u * t * a[1] + 3 * u * t * t * b[1] + t ** 3 * p[1]]); } cur = p; } }
    return pts;
};
const colW = 200, gap = 36, left = 184, rowH = 82, rowGap = 40, cols = 3;
const at = (r, c) => ({ left: left + c * (colW + gap), right: left + c * (colW + gap) + colW, top: 16 + r * (rowH + rowGap), bottom: 16 + r * (rowH + rowGap) + rowH, row: r, col: c + 1 });
const nodes = new Map([[1, at(0, 1)], [2, at(1, 0)], [3, at(1, 1)], [4, at(1, 2)], [5, at(2, 0)], [6, at(2, 1)], [7, at(2, 2)], [8, at(3, 1)], [9, at(4, 0)], [10, at(4, 2)]]);
const rows = [0, 1, 2, 3, 4].map(r => ({ top: 16 + r * (rowH + rowGap), bottom: 16 + r * (rowH + rowGap) + rowH }));
const lanes = [left - 12, left + colW + gap / 2, left + 2 * colW + gap + gap / 2, left + 3 * colW + 2 * gap + 8];
const routeEdges = [[1, 3], [1, 2], [1, 4], [2, 6], [1, 8], [1, 9], [2, 10], [5, 6], [5, 7], [9, 1], [10, 3], [4, 5]];
const routed = C.route({ nodes, rows, lanes, edges: routeEdges });
ok(routed.length === routeEdges.length, 'every edge is routed');
let hits = [];
routed.forEach(e => sample(e.d).forEach(([x, y]) => nodes.forEach((r, id) => { if (id === e.from || id === e.to) return; if (x > r.left + 1 && x < r.right - 1 && y > r.top + 1 && y < r.bottom - 1) hits.push(e.from + '>' + e.to + ' over ' + id); })));
ok(hits.length === 0, 'no edge crosses a subject: ' + [...new Set(hits)].join(', '));
const ends = e => { const p = sample(e.d); return [p[0], p.at(-1)]; };
ok(routed.every(e => { const [a, b] = ends(e), s = nodes.get(e.from), t = nodes.get(e.to); const near = (pt, r) => pt[0] >= r.left - 4 && pt[0] <= r.right + 4 && pt[1] >= r.top - 4 && pt[1] <= r.bottom + 4; return near(a, s) && near(b, t); }), 'each edge starts at the required subject and ends at the subject that needs it');
ok(routed.every(e => sample(e.d).every(([x]) => x >= lanes[0] - 20 && x <= lanes.at(-1) + 20)), 'edges stay inside the diagram width');

console.log('PASS: ' + n + ' chain layout checks (collect, stored edges only, term bands incl. Summer and Term not specified, barycenter, width, grid, 30+ subjects, routing).');
