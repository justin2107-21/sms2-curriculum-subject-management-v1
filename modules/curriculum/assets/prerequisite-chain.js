/* Chain Viewer layout for Pre-requisite Configuration: pure functions, no DOM (tests run them in Node).
 *
 * The chain is what the rules table stores: the selected subject, every prerequisite above it (all levels, through the
 * stored rules) and every subject it leads to below it (all levels). Nothing is inferred.
 * Rows are term bands in the server's academic order (period_position = AcademicSequenceValidator::sequenceOrder, so a
 * Summer term follows the 2nd Semester of its year). Subjects without a verifiable term go into one last band,
 * "Term not specified", with no invented position.
 *
 * Layout (a layered graph drawing): every band row is a layer; subjects sit on a column grid shared by all layers, each
 * one under its main source where it can. Between two layers is a gap with one horizontal lane per source (its fan-out
 * bus) and one per target that is reached through a track (its fan-in bus). An edge that skips layers, or goes up or
 * sideways, runs in a reserved vertical track inside a gutter between columns, the same track in every layer it passes,
 * so it is one straight vertical. Every edge leaves its source at one bottom point and enters its target at its own
 * evenly spaced top slot. Lines run only in gaps, gutters and tracks: never over a subject.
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
    // Sizes in px. cardH holds a bold code line and two 16px lines of name at 13px (7px padding, 1px border).
    const SIZE = { cardH: 66, cardH3: 82, cardMin: 150, cardMax: 200, gutter: 22, edgeGutter: 14, track: 10, lane: 9, padTop: 9, padBottom: 11,
        minGap: 22, bandGap: 12, padRight: 6, labelGap: 14, narrowLabel: 22, emptyGap: 6, slotClear: 4 };

    /** SVG path through points with rounded orthogonal corners. */
    function rounded(points, radius = 6) {
        const pts = simplify(points);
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
    /** Drop repeated points and points in the middle of a straight run. */
    function simplify(points) {
        const out = [];
        points.forEach(p => {
            if (out.length && out[out.length - 1][0] === p[0] && out[out.length - 1][1] === p[1]) return;
            if (out.length >= 2) { const a = out[out.length - 2], b = out[out.length - 1]; if ((a[0] === b[0] && b[0] === p[0]) || (a[1] === b[1] && b[1] === p[1])) out.pop(); }
            out.push(p);
        });
        return out;
    }

    const push = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };

    /** Rows (layers) and columns: bands are cut into rows of `cols`; each subject goes under its main source (top-down) after a bottom-up pass from its targets. */
    function place(list, edges, cols) {
        const layers = [], cell = new Map(), ins = new Map(), outs = new Map();
        list.forEach((band, b) => { for (let i = 0, r = 0; i < band.ids.length; i += cols, r++) layers.push({ band: b, row: r, ids: band.ids.slice(i, i + cols) }); });
        layers.forEach((layer, l) => layer.ids.forEach(id => cell.set(id, { layer: l, col: 0 })));
        edges.forEach(([from, to]) => { push(outs, from, to); push(ins, to, from); });
        // Mean column of the neighbours in the nearest layer above (sources) or below (targets).
        const nearest = (id, up) => {
            const own = cell.get(id).layer, others = (up ? ins : outs).get(id) || [];
            let best = up ? -1 : Infinity;
            others.forEach(o => { const l = cell.get(o).layer; if (up ? l < own && l > best : l > own && l < best) best = l; });
            const chosen = others.filter(o => cell.get(o).layer === best && cell.get(o).col > 0);
            return chosen.length ? chosen.reduce((t, o) => t + cell.get(o).col, 0) / chosen.length : null;
        };
        const assign = (layer, desired) => {
            const k = layer.ids.length, start = Math.floor((cols - k) / 2) + 1;
            const items = layer.ids.map((id, i) => { const d = desired(id); return { id, i, d: d === null ? start + i : d }; });
            items.sort((a, b) => a.d - b.d || a.i - b.i);
            let prev = 0; items.forEach(it => { it.c = Math.max(Math.round(it.d), prev + 1); prev = it.c; });
            for (let j = k - 1, limit = cols; j >= 0; j--, limit--) items[j].c = Math.min(items[j].c, limit);
            for (let j = 1; j < k; j++) items[j].c = Math.max(items[j].c, items[j - 1].c + 1);
            layer.ids = items.map(it => it.id); items.forEach(it => { cell.get(it.id).col = it.c; });
        };
        for (let l = layers.length - 1; l >= 0; l--) assign(layers[l], id => nearest(id, false));
        for (let l = 0; l < layers.length; l++) assign(layers[l], id => { const s = nearest(id, true); return s === null ? cell.get(id).col : s; });
        return { layers, cell };
    }

    /** Edges that do not go to the next layer get a gutter and a track there; tracks whose spans meet get different tracks. */
    function assignTracks(plan, edges, cols) {
        const { cell } = plan, used = new Map(), tracks = new Map(), count = Array(cols + 1).fill(0);
        const spans = edges.map(([from, to]) => {
            const s = cell.get(from), t = cell.get(to);
            if (t.layer === s.layer + 1) return null;
            return { key: from + '>' + to, from, to, lo: Math.min(s.layer + 1, t.layer), hi: Math.max(s.layer + 1, t.layer), cs: s.col, ct: t.col };
        }).filter(Boolean).sort((a, b) => a.lo - b.lo || (b.hi - b.lo) - (a.hi - a.lo));
        const clash = (j, span) => (used.get(j) || []).filter(u => u.lo <= span.hi && span.lo <= u.hi);
        spans.forEach(span => {
            const lo = Math.min(span.cs, span.ct), hi = Math.max(span.cs, span.ct), mid = (span.cs + span.ct) / 2;
            const candidates = []; for (let j = Math.max(0, lo - 1); j <= Math.min(cols, hi); j++) candidates.push(j);
            const score = j => clash(j, span).length * 4 + Math.abs(j + 0.5 - mid) + (j === 0 || j === cols ? 0.6 : 0);
            const j = candidates.sort((a, b) => score(a) - score(b))[0];
            const taken = new Set(clash(j, span).map(u => u.k));
            let k = 0; while (taken.has(k)) k++;
            push(used, j, { lo: span.lo, hi: span.hi, k });
            count[j] = Math.max(count[j], k + 1);
            tracks.set(span.key, { gutter: j, k });
        });
        return { tracks, count };
    }

    /** Smallest card width (step 4) at which every name wraps into two lines; wrap(text, innerWidth) gives the line count. */
    function cardWidth(names, wrap) {
        if (!wrap) return { width: SIZE.cardMin, threeLines: false };
        const fits = w => names.every(n => wrap(n, w - 24) <= 2);
        for (let w = SIZE.cardMin; w <= SIZE.cardMax; w += 4) if (fits(w)) return { width: w, threeLines: false };
        return { width: SIZE.cardMax, threeLines: true };
    }

    /**
     * Full layout. options: { bands (ordered, from order()), edges [[from, to]], width (px of the box), names (subject names, for the card width),
     * wrap(text, width) -> lines }. Returns { width, height, narrow, labelWidth, cardWidth, cardHeight, cols, cards: Map(id -> { x, y, w, h, layer, col }),
     * labels: [{ band, y }], separators: [y], edges: [{ from, to, points, d, head }] }.
     */
    function layout(options) {
        const { bands: list, edges, width } = options;
        const narrow = width < 560, labelWidth = narrow ? 0 : (width < 900 ? 120 : 150), x0 = narrow ? 0 : labelWidth + SIZE.labelGap;
        const area = width - x0 - SIZE.padRight;
        const card = cardWidth(options.names || [], options.wrap), cardH = card.threeLines ? SIZE.cardH3 : SIZE.cardH;
        const maxBand = Math.max(1, ...list.map(b => b.ids.length));
        let cols = Math.max(1, Math.min(6, maxBand, Math.floor((area + SIZE.gutter) / (card.width + SIZE.gutter))));
        let plan, tracks, gutterW, cw;
        for (;; cols--) {
            plan = place(list, edges, cols); tracks = assignTracks(plan, edges, cols);
            gutterW = tracks.count.map((n, j) => (j === 0 || j === cols ? SIZE.edgeGutter : SIZE.gutter) + SIZE.track * n);
            cw = Math.floor(Math.min(SIZE.cardMax, (area - gutterW.reduce((t, g) => t + g, 0)) / cols));
            if (cw >= card.width || cols === 1) break;
        }
        // x: gutter j sits right of column j (gutter 0 is left of column 1).
        const gutterLeft = [x0], colLeft = [];
        for (let c = 1; c <= cols; c++) { colLeft[c] = gutterLeft[c - 1] + gutterW[c - 1]; gutterLeft[c] = colLeft[c] + cw; }
        const trackX = key => { const t = tracks.tracks.get(key); return gutterLeft[t.gutter] + gutterW[t.gutter] / 2 + (t.k - (tracks.count[t.gutter] - 1) / 2) * SIZE.track; };
        const { layers, cell } = plan, L = layers.length;
        const cx = id => colLeft[cell.get(id).col] + cw / 2;
        // Gap g is above layer g (gap L below the last layer). Sources use the gap below their layer, track arrivals the gap above their target.
        const gapSources = Array.from({ length: L + 1 }, () => []), gapArrivals = Array.from({ length: L + 1 }, () => []);
        const outs = new Map(), arrivals = new Map();
        edges.forEach(([from, to]) => { push(outs, from, to); if (tracks.tracks.has(from + '>' + to)) push(arrivals, to, from); });
        outs.forEach((_, from) => gapSources[cell.get(from).layer + 1].push(from));
        arrivals.forEach((_, to) => gapArrivals[cell.get(to).layer].push(to));
        const descentX = (from, to) => tracks.tracks.has(from + '>' + to) ? trackX(from + '>' + to) : cx(to);
        const spread = (x, xs) => Math.max(...xs.map(v => Math.abs(v - x)), 0);
        gapSources.forEach(s => s.sort((a, b) => spread(cx(a), outs.get(a).map(t => descentX(a, t))) - spread(cx(b), outs.get(b).map(t => descentX(b, t))) || cx(a) - cx(b)));
        gapArrivals.forEach(s => s.sort((a, b) => spread(cx(a), arrivals.get(a).map(f => trackX(f + '>' + a))) - spread(cx(b), arrivals.get(b).map(f => trackX(f + '>' + b))) || cx(a) - cx(b)));
        // y: gaps and layers from the top.
        const boundary = g => g > 0 && g < L && layers[g].band !== layers[g - 1].band;
        const lanesIn = g => gapSources[g].length + gapArrivals[g].length;
        const gapH = g => {
            const lanes = lanesIn(g), extra = (boundary(g) ? SIZE.bandGap : 0) + (narrow && g < L && layers[g].row === 0 ? SIZE.narrowLabel : 0);
            if (g === 0 || g === L) return (lanes ? SIZE.padTop + lanes * SIZE.lane + SIZE.padBottom : SIZE.emptyGap) + extra;
            return Math.max(SIZE.minGap, SIZE.padTop + lanes * SIZE.lane + SIZE.padBottom) + extra;
        };
        const gapTop = [], layerTop = [];
        let y = 0;
        for (let g = 0; g <= L; g++) { gapTop[g] = y; y += gapH(g); if (g < L) { layerTop[g] = y; y += cardH; } }
        const height = y;
        const laneY = (g, index) => gapTop[g] + (boundary(g) ? SIZE.bandGap : 0) + SIZE.padTop + index * SIZE.lane;
        const sourceLane = from => { const g = cell.get(from).layer + 1; return laneY(g, gapSources[g].indexOf(from)); };
        const arrivalLane = to => { const g = cell.get(to).layer; return laneY(g, gapSources[g].length + gapArrivals[g].indexOf(to)); };
        const cards = new Map();
        cell.forEach((c, id) => cards.set(id, { x: colLeft[c.col], y: layerTop[c.layer], w: cw, h: cardH, layer: c.layer, col: c.col }));
        // Entry slots: evenly spaced along the top edge, in the order the edges arrive from; never on another source's trunk.
        const incoming = new Map(); edges.forEach(([from, to]) => push(incoming, to, from));
        const slot = new Map();
        incoming.forEach((froms, to) => {
            const t = cards.get(to), arriveX = from => tracks.tracks.has(from + '>' + to) ? trackX(from + '>' + to) : cx(from);
            const sorted = [...froms].sort((a, b) => arriveX(a) - arriveX(b));
            const trunks = gapSources[t.layer].map(s => [s, cx(s)]);
            sorted.forEach((from, j) => {
                let x = t.x + (j + 1) * t.w / (sorted.length + 1);
                const own = tracks.tracks.has(from + '>' + to) ? null : from;
                if (trunks.some(([s, tx]) => s !== own && Math.abs(tx - x) < SIZE.slotClear)) x += SIZE.slotClear * 2;
                slot.set(from + '>' + to, Math.round(x * 2) / 2);
            });
        });
        const routed = edges.map(([from, to]) => {
            const s = cards.get(from), t = cards.get(to), key = from + '>' + to, sx = cx(from), tx = slot.get(key), ys = sourceLane(from);
            const points = tracks.tracks.has(key)
                ? [[sx, s.y + s.h], [sx, ys], [trackX(key), ys], [trackX(key), arrivalLane(to)], [tx, arrivalLane(to)], [tx, t.y]]
                : [[sx, s.y + s.h], [sx, ys], [tx, ys], [tx, t.y]];
            const clean = simplify(points);
            return { from, to, points: clean, d: rounded(clean), head: clean[clean.length - 1] };
        });
        const labels = list.map((band, b) => { const first = layers.findIndex(l => l.band === b); return { band: b, y: narrow ? layerTop[first] - SIZE.narrowLabel + 2 : layerTop[first] }; });
        const separators = []; for (let g = 1; g < L; g++) if (boundary(g)) separators.push(gapTop[g] + SIZE.bandGap / 2);
        return { width: gutterLeft[cols] + gutterW[cols], height, narrow, labelWidth, cardWidth: cw, cardHeight: cardH, cols, cards, labels, separators, edges: routed };
    }

    global.PrerequisiteChain = { NO_TERM, SIZE, walk, collect, edgesWithin, termLabel, bands, order, layout, rounded, simplify };
}(typeof window === 'undefined' ? globalThis : window));
