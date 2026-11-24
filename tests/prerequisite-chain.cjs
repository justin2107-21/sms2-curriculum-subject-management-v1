'use strict';
// Chain Viewer layout (modules/curriculum/assets/prerequisite-chain.js): pure functions, no DOM, no database.
// Run: node tests/prerequisite-chain.cjs   (CHAIN_MODULE=<path> runs the same checks against another copy, for mutation checks)
const assert = require('node:assert/strict');
require(process.env.CHAIN_MODULE || '../modules/curriculum/assets/prerequisite-chain.js');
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

// 1. What the chain shows: exactly the stored rules, all levels, nothing inferred (Prerequisites / Leads to / Full chain = before / after / both).
const both = C.collect(3, 'both', requires, unlocks);
ok([...both.ids].sort().join() === '1,2,3,4,5,6,7', 'Full chain: all prerequisites (A2, A1) and everything it leads to (A4, B5, B6, X7); Z8 (no rule) is not included');
ok(both.relation.get(3) === 'selected' && both.relation.get(1) === 'before' && both.relation.get(7) === 'after', 'relations: selected / before / after');
ok([...C.collect(3, 'before', requires, unlocks).ids].sort().join() === '1,2,3', 'Prerequisites: all levels');
ok([...C.collect(3, 'after', requires, unlocks).ids].sort().join() === '3,4,5,6,7', 'Leads to: all levels');
ok(C.collect(8, 'both', requires, unlocks).ids.size === 1, 'a subject without rules has no chain');
ok(C.collect(1, 'after', id => [], id => id === 1 ? [2] : id === 2 ? [1] : []).cyclic === true, 'a reachable cycle is reported (the chain is then not drawn)');
const edges = C.edgesWithin(stored, both.ids);
ok(edges.length === 6 && new Set(edges.map(e => e.join('>'))).size === 6, 'stored rules inside the chain, a duplicate rule drawn once');
ok(edges.every(([from, to]) => stored.some(e => e.required_subject_id === from && e.subject_id === to)), 'every edge is a stored rule, from the required subject to the subject that needs it');
ok(C.edgesWithin(stored, C.collect(3, 'before', requires, unlocks).ids).length === 2, 'Prerequisites: only the rules among the prerequisites');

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

// 4. The layout on the CHED CMO 25 s.2015 sample's real rule graph (the reference version in the database; codes without the CMO25- prefix).
const REF_PLACEMENTS = [[111,"CC101","Introduction to Computing","1st Year","1st Semester"],[120,"MS101","Discrete Mathematics","1st Year","2nd Semester"],[121,"CC103","Computer Programming 2","1st Year","2nd Semester"],[126,"CC104","Data Structures And Algorithms","2nd Year","1st Semester"],[127,"HCI101","Introduction To Human Computer Interaction","1st Year","2nd Semester"],[128,"IPT101","Integrative Programming And Technologies 1","2nd Year","2nd Semester"],[129,"NET101","Networking 1","2nd Year","2nd Semester"],[136,"CC105","Information Management","2nd Year","2nd Semester"],[137,"NET102","Networking 2","3rd Year","1st Semester"],[141,"CC106","Application Development and Emerging Technologies","3rd Year","2nd Semester"],[142,"IAS101","Information Assurance and Security 1","3rd Year","2nd Semester"],[147,"SP101","Social and Professional Issues","3rd Year","2nd Semester"],[148,"IAS102","Information Assurance and Security 2","3rd Year","Summer"],[163,"PT101","Platform Technologies","2nd Year","1st Semester"],[164,"CC102","Computer Programming 1","1st Year","1st Semester"],[165,"MS102","Quantitative Methods (incl. Modeling & Simulation)","2nd Year","2nd Semester"],[166,"PF101","Object-Oriented Programming","2nd Year","1st Semester"],[167,"PF102","Event-Driven Programming","3rd Year","1st Semester"],[168,"HCI102","Human Computer Interaction 2",null,null],[169,"IM101","Fundamentals of Database Systems","3rd Year","1st Semester"],[170,"IPT102","Integrative Programming Technologies 2",null,null],[171,"SIA101","Systems Integration and Architecture 1","3rd Year","1st Semester"],[172,"SIA102","Systems Integration and Architecture 2","4th Year","2nd Semester"],[173,"SP102","Social and Professional Issues 2",null,null],[174,"WS101","Web Systems and Technologies",null,null],[175,"WS102","Web Systems and Technologies 2",null,null],[176,"CAP101","Capstone Project and Research 1","3rd Year","Summer"],[177,"CAP102","Capstone Project and Research 2","4th Year","1st Semester"],[178,"SA101","Systems Administration and Maintenance","4th Year","1st Semester"],[179,"PRAC101","Practicum","4th Year","2nd Semester"]];
const REF_RULES = [[121,164],[126,121],[127,164],[128,163],[128,166],[129,163],[136,121],[137,129],[141,169],[142,171],[148,142],[163,121],[165,120],[166,121],[167,126],[169,136],[170,128],[171,128],[172,171],[173,147],[175,174],[176,141],[176,142],[177,176],[178,148],[179,141],[179,142]]; // [subject_id, required_subject_id]
const refSeq = (y, s) => { const m = /^(\d)/.exec(y || ''); if (!m) return null; const yr = Number(m[1]); if (/^summer$/i.test(s || '')) return (yr - 1) * 3 + 3; const t = /^([12])/.exec(s || ''); return t ? (yr - 1) * 3 + Number(t[1]) : null; };
const refRows = REF_PLACEMENTS.map(([id, code, title, y, s]) => ({ subject_id: id, subject_code: code, subject_title: title, year_level: y, semester: s, period_position: refSeq(y, s) }));
const refStored = REF_RULES.map(([s, r]) => ({ subject_id: s, required_subject_id: r }));
const refRow = id => refRows.find(p => p.subject_id === id), refId = code => refRows.find(p => p.subject_code === code).subject_id;
const refRequires = id => refStored.filter(e => e.subject_id === id).map(e => e.required_subject_id), refUnlocks = id => [...new Set(refStored.filter(e => e.required_subject_id === id).map(e => e.subject_id))];
const wrap = (text, width) => { let lines = 1, cur = 0; String(text).split(/\s+/).forEach(w => { const ww = w.length * 7; if (cur && cur + 3.5 + ww > width) { lines++; cur = ww; } else cur += (cur ? 3.5 : 0) + ww; }); return lines; };
const chainOf = (code, dir, width) => {
    const found = C.collect(refId(code), dir, refRequires, refUnlocks), es = C.edgesWithin(refStored, found.ids);
    const out = C.layout({ bands: C.order(C.bands([...found.ids], refRow), es), edges: es, width, names: [...found.ids].map(id => refRow(id).subject_title), wrap });
    return { found, edges: es, out };
};
// The checks the Chain Viewer must always pass. Exported shape: lists of violations (empty = pass).
const segments = e => e.points.slice(1).map((p, i) => [e.points[i], p]);
function violations(out, boxWidth) {
    const v = { sharedHeads: [], overlaps: [], overCard: [], diagonal: [], wider: out.width > boxWidth + 0.5 ? [out.width + ' > ' + boxWidth] : [] };
    const E = out.edges;
    E.forEach(e => segments(e).forEach(([p, q]) => { if (p[0] !== q[0] && p[1] !== q[1]) v.diagonal.push(e.from + '>' + e.to); }));
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
        const A = E[i], B = E[j];
        if (Math.hypot(A.head[0] - B.head[0], A.head[1] - B.head[1]) < 3) v.sharedHeads.push(A.from + '>' + A.to + ' / ' + B.from + '>' + B.to);
        if (A.from === B.from || A.to === B.to) continue; // fan-out trunks and fan-in buses may share a line
        segments(A).forEach(([a1, a2]) => segments(B).forEach(([b1, b2]) => {
            const ah = a1[1] === a2[1], bh = b1[1] === b2[1]; if (ah !== bh) return;
            const [k, s] = ah ? [1, 0] : [0, 1];
            if (Math.abs(a1[k] - b1[k]) > 0.5) return;
            const lo = Math.max(Math.min(a1[s], a2[s]), Math.min(b1[s], b2[s])), hi = Math.min(Math.max(a1[s], a2[s]), Math.max(b1[s], b2[s]));
            if (hi - lo > 0.5) v.overlaps.push(A.from + '>' + A.to + ' / ' + B.from + '>' + B.to);
        }));
    }
    E.forEach(e => segments(e).forEach(([p, q]) => out.cards.forEach((c, id) => {
        const x1 = Math.min(p[0], q[0]), x2 = Math.max(p[0], q[0]), y1 = Math.min(p[1], q[1]), y2 = Math.max(p[1], q[1]);
        if (x2 > c.x + 0.5 && x1 < c.x + c.w - 0.5 && y2 > c.y + 0.5 && y1 < c.y + c.h - 0.5) v.overCard.push(e.from + '>' + e.to + ' over ' + id);
    })));
    return v;
}
for (const [code, dir, nodes, arrows] of [['CC102', 'both', 22, 24], ['CC103', 'both', 21, 23], ['IPT102', 'both', 6, 6], ['CC103', 'before', 2, 1], ['CC103', 'after', 20, 22]]) {
    const { found, edges: es } = chainOf(code, dir, 1100);
    ok(found.ids.size === nodes && es.length === arrows, code + ' ' + dir + ': ' + nodes + ' subjects and ' + arrows + ' arrows, as stored (' + found.ids.size + '/' + es.length + ')');
}
for (const width of [1104, 734, 700, 520, 320]) for (const [code, dir] of [['CC102', 'both'], ['CC103', 'both'], ['IPT102', 'both'], ['CC103', 'before'], ['CC102', 'after']]) {
    const { out, edges: es, found } = chainOf(code, dir, width), v = violations(out, width), tag = code + ' ' + dir + ' @' + width + ': ';
    ok(out.edges.length === es.length && out.cards.size === found.ids.size, tag + 'every subject placed and every arrow routed');
    ok(v.sharedHeads.length === 0, tag + 'no two arrowheads share a point: ' + v.sharedHeads.slice(0, 3).join(', '));
    ok(v.overlaps.length === 0, tag + 'no two edges of different source and target overlap: ' + v.overlaps.slice(0, 3).join(', '));
    ok(v.overCard.length === 0, tag + 'no edge passes over a card: ' + v.overCard.slice(0, 3).join(', '));
    ok(v.diagonal.length === 0, tag + 'orthogonal routing only: ' + v.diagonal.slice(0, 3).join(', '));
    ok(v.wider.length === 0, tag + 'never wider than the box: ' + v.wider.join());
    ok([...out.cards.values()].every(c => c.h >= 62 && c.h <= 82 && c.w >= 150 && c.w <= 200), tag + 'compact cards (66px high, 150-200px wide)');
}
// Every edge leaves its source from the bottom and enters its target from the top, at its own slot; sources fan out from one point.
{ const { out } = chainOf('CC103', 'both', 1104);
  ok(out.edges.every(e => { const s = out.cards.get(e.from), t = out.cards.get(e.to); return e.points[0][1] === s.y + s.h && e.points[1][1] > s.y + s.h && e.head[1] === t.y && e.points.at(-2)[1] < t.y && e.head[0] > t.x && e.head[0] < t.x + t.w; }), 'every edge leaves from the bottom and enters from the top');
  const bySource = new Map(); out.edges.forEach(e => { if (!bySource.has(e.from)) bySource.set(e.from, new Set()); bySource.get(e.from).add(e.points[0].join()); });
  ok([...bySource.values()].every(s => s.size === 1), 'all edges of one source leave from one point (shared trunk)');
  const heads = new Map(); out.edges.forEach(e => { if (!heads.has(e.to)) heads.set(e.to, []); heads.get(e.to).push(e.head[0]); });
  ok([...heads.values()].every(xs => { const s = [...xs].sort((a, b) => a - b); return s.every((x, i) => i === 0 || x - s[i - 1] >= 8); }), 'entry slots of one card at least 8px apart');
  // A long edge is one straight vertical in its track: CC103 -> CC105 skips a band.
  const long = out.edges.filter(e => Math.abs(out.cards.get(e.to).layer - out.cards.get(e.from).layer) > 1);
  ok(long.length > 0 && long.every(e => segments(e).filter(([p, q]) => p[0] === q[0]).some(([p, q]) => Math.abs(q[1] - p[1]) > out.cards.get(e.from).h)), 'edges that skip bands run one straight vertical through them'); }
// A subject goes directly under its main source where it can (a short straight edge).
{ const { out } = chainOf('IPT102', 'both', 1104), ipt101 = out.cards.get(refId('IPT101')), ipt102 = out.cards.get(refId('IPT102'));
  ok(ipt101.x === ipt102.x, 'IPT102 sits directly under IPT101, its only source'); }

// 5. 30+ subjects stay usable: every subject placed, inside the width, still no violation.
const big = Array.from({ length: 36 }, (_, i) => ({ subject_id: 500 + i, subject_code: 'L' + i, subject_title: 'Long chain subject ' + i, year_level: '1st Year', semester: '1st Semester', period_position: (i % 12) + 1 }));
const bigStored = big.slice(1).map((p, i) => ({ subject_id: p.subject_id, required_subject_id: big[i % 9].subject_id }));
const bigChain = C.collect(500, 'both', id => bigStored.filter(e => e.subject_id === id).map(e => e.required_subject_id), id => bigStored.filter(e => e.required_subject_id === id).map(e => e.subject_id));
const bigEdges = C.edgesWithin(bigStored, bigChain.ids);
for (const width of [1104, 734]) {
    const out = C.layout({ bands: C.order(C.bands([...bigChain.ids], id => big.find(p => p.subject_id === id)), bigEdges), edges: bigEdges, width, names: big.map(p => p.subject_title), wrap });
    const v = violations(out, width);
    ok(bigChain.ids.size === 36 && out.cards.size === 36 && out.edges.length === bigEdges.length, '36 subjects @' + width + ': all placed and routed');
    ok(!v.sharedHeads.length && !v.overlaps.length && !v.overCard.length && !v.wider.length, '36 subjects @' + width + ': no violation ' + JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, l]) => [k, l.length]))));
}

// 6. The checks themselves catch violations (a hand-made bad layout).
{ const { out } = chainOf('CC103', 'both', 1104), bad = { ...out, edges: out.edges.map(e => ({ ...e, points: e.points.map(p => [...p]) })) };
  bad.edges[1].head = [...bad.edges[0].head];
  const c = [...out.cards.values()][3]; bad.edges[2].points = [[c.x - 5, c.y + 10], [c.x + c.w + 5, c.y + 10]];
  bad.edges[3].points = bad.edges.find(e => e.from !== bad.edges[3].from && e.to !== bad.edges[3].to).points.map(p => [...p]);
  const v = violations(bad, 1104);
  ok(v.sharedHeads.length > 0 && v.overCard.length > 0 && v.overlaps.length > 0, 'the validator reports shared arrowheads, edges over cards and overlapping edges'); }

console.log('PASS: ' + n + ' chain layout checks (stored edges only, counts, term bands incl. Summer and Term not specified, barycenter, layered routing: no shared arrowheads, no overlaps, no edge over a card, inside the width; 30+ subjects).');
