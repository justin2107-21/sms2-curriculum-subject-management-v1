/* Chain Viewer layout for Pre-requisite Configuration: pure functions, no DOM (tests run them in Node).
 *
 * The chain is what the rules table stores: the selected subject, every prerequisite above it (all levels, through the
 * stored rules) and every subject it unlocks below it (all levels). Nothing is inferred.
 * Rows are term bands in the server's academic order (period_position = AcademicSequenceValidator::sequenceOrder, so a
 * Summer term follows the 2nd Semester of its year). Subjects without a verifiable term go into one last band,
 * "Term not specified", with no invented position. Inside a band the subjects are ordered to reduce crossings
 * (barycenter sweeps) and placed on a column grid that every band shares, so edges can run in the lanes between columns
 * and in the gaps between rows without crossing a subject.
 */
(function (global) {
    'use strict';
    const NO_TERM = 'Term not specified';

    /** Subjects reachable from start through next(), and whether a cycle is reachable (the chain is then not drawn). */
    function walk(start, next) {
        const seen = new Set(), path = new Set();
        let cyclic = false;
        (function visit(node) {
            if (path.has(node)) { cyclic = true; return; }
            if (seen.has(node)) return;
            seen.add(node); path.add(node);
            next(node).forEach(visit);
            path.delete(node);
        })(start);
        return { seen, cyclic };
    }

    /**
     * The chain of a subject. dir: 'before' (prerequisites only), 'after' (unlocked subjects only) or 'both'.
     * requires(id) gives the stored required subject ids of a subject, unlocks(id) the subjects that require it.
     * Returns { ids, relation: Map(id -> 'selected' | 'before' | 'after'), cyclic }.
     */
    function collect(focus, dir, requires, unlocks) {
        const relation = new Map([[focus, 'selected']]);
        let cyclic = false;
        if (dir !== 'after') { const up = walk(focus, requires); cyclic = cyclic || up.cyclic; up.seen.forEach(id => { if (!relation.has(id)) relation.set(id, 'before'); }); }
        if (dir !== 'before') { const down = walk(focus, unlocks); cyclic = cyclic || down.cyclic; down.seen.forEach(id => { if (!relation.has(id)) relation.set(id, 'after'); }); }
        return { ids: new Set(relation.keys()), relation, cyclic };
    }

    /** Stored rules whose two subjects are both in the chain, once per pair: [required subject, subject that needs it]. */
    function edgesWithin(stored, ids) {
        const seen = new Set(), out = [];
        stored.forEach(e => {
            const from = Number(e.required_subject_id), to = Number(e.subject_id), key = from + '>' + to;
            if (ids.has(from) && ids.has(to) && !seen.has(key)) { seen.add(key); out.push([from, to]); }
        });
        return out;
    }

    /** Term label of a placement row, e.g. "1st Year - 1st Semester"; null when the term is not verifiable. */
    function termLabel(p) {
        if (!p || p.period_position === null || p.period_position === undefined) return null;
        return [p.year_level, p.semester].filter(Boolean).join(' - ');
    }

    /**
     * Term bands, earliest first; the "Term not specified" band last. row(id) gives the placement (period_position from the server).
     * Inside a band subjects start in code order. Returns [{ key, label, position, ids }].
     */
    function bands(ids, row) {
        const byKey = new Map();
        ids.forEach(id => {
            const p = row(id), position = p && p.period_position !== null && p.period_position !== undefined ? Number(p.period_position) : null;
            const key = position === null ? 'none' : String(position);
            if (!byKey.has(key)) byKey.set(key, { key, position, label: position === null ? NO_TERM : (termLabel(p) || NO_TERM), ids: [] });
            byKey.get(key).ids.push(id);
        });
        const code = id => String((row(id) || {}).subject_code || id);
        const list = [...byKey.values()];
        list.forEach(b => b.ids.sort((a, c) => code(a).localeCompare(code(c), undefined, { numeric: true })));
        return list.sort((a, c) => (a.position === null) - (c.position === null) || (a.position ?? 0) - (c.position ?? 0));
    }

    /** Barycenter ordering inside bands (alternating down and up sweeps) to reduce edge crossings. Mutates band.ids. */
    function order(list, edges, sweeps = 4) {
        const bandOf = new Map(); list.forEach((b, i) => b.ids.forEach(id => bandOf.set(id, i)));
        const neighbours = new Map();
        edges.forEach(([a, b]) => { [[a, b], [b, a]].forEach(([x, y]) => { if (!neighbours.has(x)) neighbours.set(x, []); neighbours.get(x).push(y); }); });
        const positions = () => { const m = new Map(); list.forEach(b => b.ids.forEach((id, i) => m.set(id, (i + 0.5) / b.ids.length))); return m; };
        for (let s = 0; s < sweeps; s++) {
            const down = s % 2 === 0, indices = list.map((_, i) => i);
            (down ? indices : indices.reverse()).forEach(bi => {
                const pos = positions(), band = list[bi];
                const key = new Map(band.ids.map(id => {
                    const ns = (neighbours.get(id) || []).filter(n => down ? bandOf.get(n) < bi : bandOf.get(n) > bi);
                    return [id, ns.length ? ns.reduce((t, n) => t + pos.get(n), 0) / ns.length : pos.get(id)];
                }));
                band.ids.sort((a, b) => key.get(a) - key.get(b) || pos.get(a) - pos.get(b));
            });
        }
        return list;
    }

    /** Grid geometry for a container width: gutter for the band labels (none when narrow: the label goes above), columns, gap. */
    function columns(width) {
        const narrow = width < 560, gutter = narrow ? 0 : (width < 900 ? 128 : 160), gap = 36, minCard = 210, pad = 16;
        const available = Math.max(minCard, width - gutter - (narrow ? 0 : 24) - pad);
        return { narrow, gutter, gap, cols: Math.max(1, Math.min(6, Math.floor((available + gap) / (minCard + gap)))) };
    }

    /** Grid cells: each band fills rows of `cols`, every row centred on whole columns so all bands share one column grid. */
    function grid(list, cols) {
        const cells = new Map();
        list.forEach((band, b) => {
            for (let start = 0, r = 1; start < band.ids.length; start += cols, r++) {
                const rowIds = band.ids.slice(start, start + cols), first = Math.floor((cols - rowIds.length) / 2) + 1;
                rowIds.forEach((id, i) => cells.set(id, { band: b, row: r, col: first + i }));
            }
        });
        return cells;
    }

    /** SVG path through points with rounded corners. */
    function rounded(points, radius = 8) {
        const pts = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
        let d = 'M' + pts[0][0] + ',' + pts[0][1];
        for (let i = 1; i < pts.length - 1; i++) {
            const [px, py] = pts[i - 1], [cx, cy] = pts[i], [nx, ny] = pts[i + 1];
            const inLen = Math.hypot(cx - px, cy - py), outLen = Math.hypot(nx - cx, ny - cy), r = Math.min(radius, inLen / 2, outLen / 2);
            const a = [cx - (cx - px) / inLen * r, cy - (cy - py) / inLen * r], b = [cx + (nx - cx) / outLen * r, cy + (ny - cy) / outLen * r];
            d += ' L' + a[0] + ',' + a[1] + ' Q' + cx + ',' + cy + ' ' + b[0] + ',' + b[1];
        }
        const last = pts[pts.length - 1];
        return d + ' L' + last[0] + ',' + last[1];
    }

    /**
     * Edge paths from measured geometry. nodes: Map(id -> { left, top, right, bottom, row, col }) with row = global row index
     * (rows ordered top to bottom); rows: [{ top, bottom }]; lanes: x positions between columns (and outside the first and last);
     * edges: [[from, to]]. Adjacent rows: a gentle curve inside the gap between them. Further rows: down into the gap, along the
     * nearest lane, into the gap next to the target. Same row: side to side when neighbours, otherwise through the gap below.
     * Returns [{ from, to, d }]; every segment stays in a gap or a lane, never over a subject.
     */
    function route(geometry) {
        const { nodes, rows, lanes, edges } = geometry, ARROW = 2;
        const gapBelow = i => i + 1 < rows.length ? (rows[i].bottom + rows[i + 1].top) / 2 : rows[i].bottom + 12;
        const gapAbove = i => i > 0 ? gapBelow(i - 1) : rows[0].top - 12;
        const cx = n => (n.left + n.right) / 2;
        const plan = edges.map(([from, to]) => {
            const s = nodes.get(from), t = nodes.get(to);
            if (!s || !t) return null;
            let sSide, tSide;
            if (s.row < t.row) { sSide = 'bottom'; tSide = 'top'; }
            else if (s.row > t.row) { sSide = 'top'; tSide = 'bottom'; }
            else if (Math.abs(s.col - t.col) === 1) { sSide = t.col > s.col ? 'right' : 'left'; tSide = t.col > s.col ? 'left' : 'right'; }
            else { sSide = 'bottom'; tSide = 'bottom'; }
            return { from, to, s, t, sSide, tSide };
        }).filter(Boolean);
        // Spread several edges that meet one side of a subject, in the order of the subject at their other end.
        const attach = new Map();
        plan.forEach(p => { [[p.from, p.sSide, p.t, p, 's'], [p.to, p.tSide, p.s, p, 't']].forEach(([id, side, other, item, end]) => {
            if (side === 'left' || side === 'right') return;
            const key = id + ':' + side; if (!attach.has(key)) attach.set(key, []);
            attach.get(key).push({ other: cx(other), item, end });
        }); });
        attach.forEach((list, key) => {
            const n = nodes.get(Number(key.split(':')[0])), step = Math.min(14, (n.right - n.left - 24) / Math.max(1, list.length));
            list.sort((a, b) => a.other - b.other).forEach((a, i) => { a.item[a.end + 'x'] = cx(n) + (i - (list.length - 1) / 2) * step; });
        });
        const laneUse = new Map(), gapUse = new Map();
        const nudge = (map, key, size) => { const k = map.get(key) || 0; map.set(key, k + 1); return ((k % 5) - 2) * size; };
        return plan.map(p => {
            const { s, t } = p;
            if (p.sSide === 'right' || p.sSide === 'left') {
                const y = (Math.max(s.top, t.top) + Math.min(s.bottom, t.bottom)) / 2;
                const x0 = p.sSide === 'right' ? s.right : s.left, x1 = p.sSide === 'right' ? t.left - ARROW : t.right + ARROW;
                return { from: p.from, to: p.to, d: 'M' + x0 + ',' + y + ' L' + x1 + ',' + y };
            }
            const x0 = p.sx, x1 = p.tx;
            const y0 = p.sSide === 'bottom' ? s.bottom : s.top;
            const y1 = p.tSide === 'top' ? t.top - ARROW : t.bottom + ARROW;
            if (s.row !== t.row && Math.abs(s.row - t.row) === 1) {
                const ym = (y0 + y1) / 2;
                return { from: p.from, to: p.to, d: 'M' + x0 + ',' + y0 + ' C' + x0 + ',' + ym + ' ' + x1 + ',' + ym + ' ' + x1 + ',' + y1 };
            }
            if (s.row === t.row) {
                const g = gapBelow(s.row) + nudge(gapUse, s.row, 3);
                return { from: p.from, to: p.to, d: rounded([[x0, y0], [x0, g], [x1, g], [x1, y1]]) };
            }
            const down = s.row < t.row;
            const g1 = (down ? gapBelow(s.row) : gapAbove(s.row)) + nudge(gapUse, down ? s.row : s.row - 1, 3);
            const g2 = (down ? gapAbove(t.row) : gapBelow(t.row)) + nudge(gapUse, down ? t.row - 1 : t.row, 3);
            const lane = lanes.reduce((best, l) => Math.abs(l - x0) + Math.abs(l - x1) < Math.abs(best - x0) + Math.abs(best - x1) ? l : best, lanes[0]);
            const lx = lane + nudge(laneUse, lane, 3);
            return { from: p.from, to: p.to, d: rounded([[x0, y0], [x0, g1], [lx, g1], [lx, g2], [x1, g2], [x1, y1]]) };
        });
    }

    global.PrerequisiteChain = { NO_TERM, walk, collect, edgesWithin, termLabel, bands, order, columns, grid, route, rounded };
}(typeof window === 'undefined' ? globalThis : window));
