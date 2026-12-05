(function () {
    'use strict';
    const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
    // Display label only: "3rd Yr", "3rd", "Year 3" and "3" read as "3rd Year". Anything else (Grade 11, Summer Bridge) is kept as stored.
    function yearLabel(raw) {
        const text = String(raw ?? '').trim();
        const match = /^(?:(\d+)(?:st|nd|rd|th)?(?:\s*(?:yr|year))?|(?:year|yr)\s*(\d+))$/i.exec(text);
        const n = match ? Number(match[1] || match[2]) : 0;
        if (!n || n > 9) return text;
        const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
        return n + suffix + ' Year';
    }
    // Which column a stored term label belongs to: 1 (1st Semester, "1", "Sem 1", "First Semester", "1st Term"), 2 (the same for
    // the second), or 0 for every other term (Summer, Midyear, 3rd Term, anything else), which is shown on its own.
    function termSlot(raw) {
        const text = String(raw ?? '').trim().replace(/\s+/g, ' ');
        const match = /^(?:(1|2)(?:st|nd)?(?: ?(?:sem|semester|term))?|(?:sem|semester|term) ?(1|2)|(first|second)(?: (?:sem|semester|term))?)$/i.exec(text);
        if (!match) return 0;
        if (match[3]) return /^first$/i.test(match[3]) ? 1 : 2;
        return Number(match[1] || match[2]);
    }
    // Placements without a year level or a semester (e.g. CHED sample electives) form ONE group, "No fixed term", shown last.
    // In group() it is the year key '' with the semester key ''.
    const NO_TERM = 'No fixed term';
    const NO_TERM_TIP = 'Listed in the source without a year or semester (e.g. electives).';
    const isUnfixed = row => !String(row.year_level ?? '').trim() || !String(row.semester ?? '').trim();
    let tipSeq = 0;
    // The group's heading text with the shared ⓘ tooltip (the .csms-info controller in curriculum-common.js).
    function noTermHeading(esc) {
        const tipId = 'csmsNoTermTip' + (++tipSeq);
        return esc(NO_TERM) + ' <span class="csms-info csms-no-term-info"><button type="button" class="csms-info__btn" aria-label="About ' + esc(NO_TERM) + '" aria-describedby="' + tipId + '"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button><span class="csms-info__tip" role="tooltip" id="' + tipId + '">' + esc(NO_TERM_TIP) + '</span></span>';
    }
    function group(rows) {
        const years = new Map();
        let cents = 0;
        const sorted = rows.slice().sort((a, b) =>
            Number(isUnfixed(a)) - Number(isUnfixed(b)) ||
            compare(a.year_level || '', b.year_level || '') ||
            compare(a.semester || '', b.semester || '') ||
            compare(a.subject_code, b.subject_code) || Number(a.id) - Number(b.id));
        sorted.forEach(row => {
            const unfixed = isUnfixed(row);
            const yearKey = unfixed ? '' : row.year_level;
            const semesterKey = unfixed ? '' : row.semester;
            if (!years.has(yearKey)) years.set(yearKey, new Map());
            const semesters = years.get(yearKey);
            if (!semesters.has(semesterKey)) semesters.set(semesterKey, { rows: [], cents: 0 });
            const semester = semesters.get(semesterKey);
            semester.rows.push(row);
            const value = Math.round(Number(row.units) * 100);
            semester.cents += value;
            cents += value;
        });
        return { years, count: rows.length, cents };
    }
    async function load(fetchPage, isCurrent) {
        let page = 1;
        let total = null;
        const rows = [];
        const seen = new Set();
        while (true) {
            const payload = await fetchPage(page);
            if (!isCurrent()) return null;
            const meta = payload.pagination;
            if (total === null) total = Number(meta.total_records);
            if (total !== Number(meta.total_records) || Number(meta.page) !== page) {
                throw new Error('Placements changed while loading. Please select the version again.');
            }
            for (const row of payload.assignments) {
                if (seen.has(String(row.id))) throw new Error('Placements changed while loading. Please reload the version.');
                seen.add(String(row.id));
                rows.push(row);
            }
            if (page >= Number(meta.total_pages)) break;
            page++;
        }
        if (rows.length !== total) throw new Error('The complete placement list could not be loaded. Please reload the version.');
        return rows;
    }
    function render(rows, ui, canRemove) {
        const data = group(rows);
        const esc = ui.escapeHtml;
        const units = cents => esc(ui.formatUnits(cents / 100));
        let html = '';
        data.years.forEach((semesters, year) => {
            html += '<details class="placement-year" open><summary>' + (year ? esc(year) : noTermHeading(esc)) + '</summary><div class="placement-year-body">';
            semesters.forEach((semester, label) => {
                html += '<details class="placement-semester" open><summary><span>' + esc(label || NO_TERM) +
                    '</span><span class="placement-group-total">' + semester.rows.length + ' Subjects / ' +
                    units(semester.cents) + ' Units</span></summary><div class="table-scroll"><table class="domain-table placement-table">' +
                    '<thead><tr><th>Subject</th><th>Units</th><th>Placement</th>' + (canRemove ? '<th>Actions</th>' : '') + '</tr></thead><tbody>';
                semester.rows.forEach(row => {
                    const required = Number(row.is_required) === 1;
                    html += '<tr><td><span class="record-code">' + esc(row.subject_code) + '</span><br><span class="record-name">' +
                        esc(row.subject_title) + '</span></td><td>' + esc(ui.formatUnits(row.units)) +
                        '</td><td><span class="placement-indicator ' + (required ? 'placement-required' : 'placement-optional') + '">' +
                        (required ? 'Required' : 'Optional') + '</span></td>';
                    if (canRemove) html += '<td class="row-actions"><button type="button" class="row-action-button destructive-action" data-remove-assignment="' +
                        Number(row.id) + '" data-subject-label="' + esc(row.subject_code + ' — ' + row.subject_title) +
                        '"><i class="fa-solid fa-link-slash" aria-hidden="true"></i> Remove</button></td>';
                    html += '</tr>';
                });
                html += '</tbody></table></div></details>';
            });
            html += '</div></details>';
        });
        return { html, summary: data.count + ' Subjects / ' + ui.formatUnits(data.cents / 100) + ' Units' };
    }
    // Year blocks, shared by the Curriculum Builder Plan tab and the Pre-requisite Rules tab (markup .builder-year*, CSS in
    // css/csms-components.css): one block per year level; 1st and 2nd Semester side by side (both columns, so the pairs line up
    // year to year; an empty one is drawn by termCard with term = null); any other term (Summer, Midyear, 3rd Term ...) full width
    // below the pair, with its stored label. grouped = group(rows); termCard(year, yearName, name, term|null, extraClass) draws one
    // card; yearCount(count, cents) the year's escaped count text; options.emptySlots = false leaves an absent column out (filters).
    function renderYears(grouped, termCard, yearCount, options) {
        const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const emptySlots = !options || options.emptySlots !== false;
        // The label an empty column uses: the one this version already uses for that column elsewhere, else the default.
        const slotLabel = { 1: '', 2: '' };
        grouped.years.forEach(semesters => semesters.forEach((term, name) => { const slot = termSlot(name); if (slot && !slotLabel[slot]) slotLabel[slot] = name; }));
        slotLabel[1] = slotLabel[1] || '1st Semester';
        slotLabel[2] = slotLabel[2] || '2nd Semester';
        let html = '';
        grouped.years.forEach(function (semesters, year) {
            if (year === '') {
                // "No fixed term": one full-width card, no semester columns.
                const term = semesters.get('');
                html += '<section class="builder-year builder-year--no-term" aria-label="' + esc(NO_TERM) + '"><header class="builder-year__head"><h3>' + noTermHeading(esc) + '</h3><span class="builder-year__count">' + yearCount(term.rows.length, term.cents) + '</span></header>'
                    + termCard(year, NO_TERM, NO_TERM, term, ' builder-term--wide builder-term--no-term') + '</section>';
                return;
            }
            let yearCents = 0, count = 0;
            const pair = { 1: null, 2: null }, others = [];
            semesters.forEach(function (term, name) {
                yearCents += term.cents; count += term.rows.length;
                const slot = termSlot(name);
                if (slot && !pair[slot]) pair[slot] = [name, term];
                else others.push([name, term]);   // a second label for the same column (e.g. "Sem 1" next to "1st Semester") is not merged
            });
            const yearName = year;
            html += '<section class="builder-year" aria-label="' + esc(yearName) + '"><header class="builder-year__head"><h3>' + esc(yearName) + '</h3><span class="builder-year__count">' + yearCount(count, yearCents) + '</span></header>';
            if (pair[1] || pair[2]) {
                html += '<div class="builder-year__pair">' + [1, 2].map(slot => pair[slot]
                    ? termCard(year, yearName, pair[slot][0], pair[slot][1], '')
                    : emptySlots ? termCard(year, yearName, slotLabel[slot], null, ' builder-term--empty') : '').join('') + '</div>';
            }
            others.forEach(([name, term]) => { html += termCard(year, yearName, name, term, ' builder-term--wide'); });
            html += '</section>';
        });
        return html;
    }
    // A page's subject list grouped by its placement in one curriculum version, drawn as the Builder Plan tab's year blocks (renderYears):
    // per year 1st and 2nd Semester side by side (stacked below 1100px), an empty one "No subjects", any other term full width below,
    // then "Not placed in this version" full width last. Shared by Academic Strand/Course Assignment and Subject Offering History.
    // options.placement(record) -> { year_level, semester } or null (not placed); options.table(records) -> the card's table HTML;
    // options.id(record) -> a stable id for ordering; options.emptySlots = false leaves an empty semester column out (while filtering). Same for every program, curriculum, version and role.
    function renderVersionGroups(records, options) {
        const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const count = n => n + (n === 1 ? ' subject' : ' subjects');
        const notPlaced = 'Not placed in this version';
        const placed = [], rest = [];
        records.forEach(record => {
            const at = options.placement(record);
            if (at) placed.push(Object.assign({}, record, { id: options.id ? options.id(record) : record.id, year_level: yearLabel(at.year_level), semester: at.semester || '', __record: record }));
            else rest.push(record);
        });
        // One semester card; the year is read out with it.
        const termCard = (year, yearName, name, term, extraClass) => '<article class="csms-term builder-term' + extraClass + '"><header><strong><span class="sr-only">' + esc(yearName) + ' · </span>' + esc(name || NO_TERM) + '</strong>'
            + '<span class="csms-term__count">' + (term ? count(term.rows.length) : '') + '</span></header>' + (term ? options.table(term.rows.map(r => r.__record)) : '<p class="builder-term__empty">No subjects</p>') + '</article>';
        return (placed.length ? renderYears(group(placed), termCard, n => count(n), { emptySlots: options.emptySlots !== false }) : '')
            + (rest.length ? '<section class="builder-year" aria-label="' + notPlaced + '"><header class="builder-year__head"><h3>' + notPlaced + '</h3><span class="builder-year__count">' + count(rest.length) + '</span></header>'
                + '<article class="csms-term builder-term builder-term--wide">' + options.table(rest) + '</article></section>' : '');
    }
    window.CurriculumPlacementView = { group, load, render, yearLabel, termSlot, renderYears, renderVersionGroups, NO_TERM, NO_TERM_TIP, isUnfixed };
}());
