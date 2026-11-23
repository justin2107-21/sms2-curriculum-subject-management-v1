(function () {
    'use strict';
    // The only place that knows what a mapped / not mapped mark looks like. A contribution level (I/P/D, L/P/O) would replace the check here.
    // A CHED sample mapping carries the letter printed on the CHED map (I/E/D); BCP mappings have no level and keep the check.
    const LEVEL_NAME = { I: 'Introductory', E: 'Enabling', D: 'Demonstrative' };
    function mapCell(mapped, level, inferred) {
        if (mapped && level) {
            // A small badge per letter; the letter itself stays, so the level reads without colour. "*" = inferred from the scan.
            const letter = String(level).replace(/[^A-Za-z]/g, '').toUpperCase();
            const name = LEVEL_NAME[letter] || letter;
            return '<span class="map-level map-level--' + letter.toLowerCase() + '" aria-hidden="true" title="' + name + (inferred ? ' - Inferred from the scan' : '') + '">' + letter + (inferred ? '<span class="map-level__inferred">*</span>' : '') + '</span>' +
                '<span class="sr-only">mapped, CHED sample level ' + letter + ' ' + name + (inferred ? ', inferred from the scan' : '') + '</span>';
        }
        return mapped
            ? '<span class="map-cell map-cell--on" aria-hidden="true"><i class="fa-solid fa-check"></i></span><span class="sr-only">mapped</span>'
            : '<span class="map-cell map-cell--empty" aria-hidden="true">–</span><span class="sr-only">not mapped</span>';
    }
    // placement_id -> Map(outcome id -> mapping id)
    function index(mappings) {
        const byPlacement = new Map();
        byPlacement.levels = new Map();
        byPlacement.inferred = new Set();
        (mappings || []).forEach(m => {
            const key = Number(m.placement_id);
            if (m.level) byPlacement.levels.set(key + ':' + Number(m.outcome_id), m.level);
            if (m.level_inferred) byPlacement.inferred.add(key + ':' + Number(m.outcome_id));
            if (!byPlacement.has(key)) byPlacement.set(key, new Map());
            byPlacement.get(key).set(Number(m.outcome_id), Number(m.id));
        });
        return byPlacement;
    }
    function isMapped(idx, row) { return (idx.get(Number(row.placement_id)) || new Map()).size > 0; }
    // Counts come from the visible rows, so the footer always matches the matrix.
    function counts(rows, outcomes, idx) {
        return outcomes.map(o => rows.filter(r => (idx.get(Number(r.placement_id)) || new Map()).has(Number(o.id))).length);
    }
    function render(rows, outcomes, idx, h) {
        const esc = h.esc, cols = outcomes.length + 2;
        const head = '<tr><th class="map-table__code" scope="col">Code</th><th class="map-table__name" scope="col">Subject name</th>' + outcomes.map(o =>
            '<th scope="col" class="map-table__outcome" data-col="' + Number(o.id) + '" tabindex="0" title="' + esc(o.outcome_text) + '" data-tip="' + esc(o.outcome_text) + '">' +
            '<span class="map-code" aria-hidden="true">' + esc(o.outcome_code) + '</span><span class="sr-only">' + esc(o.outcome_code + ': ' + o.outcome_text) + '</span></th>').join('') + '</tr>';
        let body = '';
        h.group(rows).years.forEach((semesters, year) => semesters.forEach((term, semester) => {
            body += '<tr class="map-table__term"><th colspan="' + cols + '" scope="colgroup"><span>' + esc(h.yearLabel(year) || 'Year level not specified') + ' · ' + esc(semester || 'Semester not specified') +
                ' · ' + term.rows.length + (term.rows.length === 1 ? ' subject' : ' subjects') + '</span></th></tr>';
            term.rows.forEach(r => {
                const set = idx.get(Number(r.placement_id)) || new Map();
                body += '<tr><td class="map-table__code csms-code-cell">' + esc(r.subject_code).replaceAll('/', '/<wbr>') + '</td><td class="map-table__name">' + esc(r.subject_title) + '</td>' +
                    outcomes.map(o => {
                        const on = set.has(Number(o.id));
                        if (!h.editable) return '<td class="map-table__cell" data-col="' + Number(o.id) + '">' + mapCell(on, idx.levels && idx.levels.get(Number(r.placement_id) + ':' + Number(o.id)), idx.inferred && idx.inferred.has(Number(r.placement_id) + ':' + Number(o.id))) + '</td>';
                        const label = (on ? 'Remove mapping of ' : 'Map ') + r.subject_code + ' to ' + o.outcome_code;
                        return '<td class="map-table__cell" data-col="' + Number(o.id) + '"><button type="button" class="map-toggle" aria-pressed="' + on + '" aria-label="' + esc(label) + '" data-placement="' + Number(r.placement_id) + '" data-outcome="' + Number(o.id) + '"' + (on ? ' data-mapping="' + set.get(Number(o.id)) + '"' : '') + '>' + mapCell(on) + '</button></td>';
                    }).join('') + '</tr>';
            });
        }));
        const foot = '<tr><th colspan="2" scope="row">Subjects mapped</th>' + counts(rows, outcomes, idx).map(n => '<td class="map-table__cell">' + n + '</td>').join('') + '</tr>';
        // CHED sample: one legend line for the letters (the notice boxes above the grid were removed); BCP keeps the check legend.
        const legend = h.sample
            ? '<p class="map-legend"' + (h.sample.level_tooltip ? ' title="' + esc(h.sample.level_tooltip) + '"' : '') + '><span class="map-level map-level--i" aria-hidden="true">I</span> Introductory · <span class="map-level map-level--e" aria-hidden="true">E</span> Enabling · <span class="map-level map-level--d" aria-hidden="true">D</span> Demonstrative · <span class="map-level__inferred" aria-hidden="true">*</span> inferred from the scan · <span class="map-cell map-cell--empty" aria-hidden="true">–</span> not mapped. Hover a column heading for the full outcome.</p>'
            : '<p class="map-legend"><span class="map-cell map-cell--on" aria-hidden="true"><i class="fa-solid fa-check"></i></span> mapped · <span class="map-cell map-cell--empty" aria-hidden="true">–</span> not mapped. Hover or focus a column heading for the full outcome. Mapping does not establish attainment, compliance or institutional approval.</p>';
        return '<div class="map-scroll"><table class="map-table"><thead>' + head + '</thead><tbody>' + body + '</tbody><tfoot>' + foot + '</tfoot></table></div>' + legend;
    }
    window.SubjectMappingMatrix = { mapCell, index, isMapped, counts, render };
}());
