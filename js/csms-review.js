(function () {
    'use strict';
    // Shared review component. The page supplies plain data; this file owns the markup, expand/collapse, focus and the action buttons.
    //   const review = CsmsReview.create(target, { esc, onAction(action, id) {}, layout: 'tiles' });
    //   review.render([{ title, note, checks: [{ key, label, hint, severity, rows, columns: [{ header, code, cell(row) }], actions(row) }] },
    //                  { empty: '<div class="csms-empty">...</div>' }]);
    // layout 'tiles' (validation checks: Electives, Pre-requisite, Subject Mapping): a summary line ("All n checks passed" or
    //   "k checks need attention · t items"), then per section a .csms-modal-heading with the note in an (i) tooltip and a grid of
    //   check tiles (name, (i) with the hint, status icon, count). A tile with items is a button; it opens the affected records in
    //   one list under the grid (one open at a time). A tile with 0 is muted and not clickable.
    // Default layout (Program Assignment's reconcile preview): compact rows (label, hint, count) that expand in place.
    // severity: 'warning' shows amber (the count still counts); any other check with items is an error (red).
    // cell() and actions() return HTML the page has already escaped. An action is any element with data-review-action and data-review-id.
    function create(target, options) {
        const esc = options.esc, tiles = options.layout === 'tiles';
        const expanded = new Set();
        let sections = [], openKey = '';
        const tipId = (target.id || 'csmsReview') + 'Tip';
        if (tiles && window.CsmsViewportTip) window.CsmsViewportTip({ root: target, trigger: '.csms-check-tip[data-tip]', id: tipId });
        function table(check) {
            const head = check.columns.map(c => '<th' + (c.code ? ' class="csms-ctable__code"' : '') + ' scope="col">' + esc(c.header) + '</th>').join('') +
                (check.actions ? '<th class="csms-ctable__action" scope="col"><span class="sr-only">Action</span></th>' : '');
            const body = check.rows.map(row => '<tr>' + check.columns.map(c => '<td' + (c.code ? ' class="csms-ctable__code csms-code-cell"' : '') + '>' + c.cell(row) + '</td>').join('') +
                (check.actions ? '<td class="csms-ctable__action">' + check.actions(row) + '</td>' : '') + '</tr>').join('');
            return '<table class="csms-ctable"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
        }
        function checkRow(check) {
            const count = check.rows.length, open = expanded.has(check.key) && count > 0;
            return '<div class="csms-check' + (open ? ' is-open' : '') + '"><h3><button type="button" class="csms-check__head" data-review-issue="' + check.key + '" aria-expanded="' + open + '" aria-controls="reviewList-' + check.key + '"' + (count ? '' : ' aria-disabled="true"') + '>' +
                '<i class="fa-solid fa-chevron-right csms-check__chev" aria-hidden="true"></i><span class="csms-check__label">' + esc(check.label) + (check.severity === 'warning' ? ' <span class="csms-chip csms-chip--warning">Warning</span>' : '') + '<small>' + esc(check.hint) + '</small></span>' +
                '<span class="csms-check__count' + (count ? ' has-issues' : '') + '">' + count + '</span></button></h3>' +
                '<div class="csms-check__list" id="reviewList-' + check.key + '"' + (open ? '' : ' hidden') + '>' + (open ? table(check) : '') + '</div></div>';
        }
        // ---- tiles ----
        const tip = (text, label) => '<button type="button" class="csms-check-tip" aria-label="' + esc(label) + '" data-tip="' + esc(text) + '" aria-describedby="' + tipId + '"><i class="fa-solid fa-circle-info" aria-hidden="true"></i></button>';
        const kindOf = check => !check.rows.length ? 'ok' : check.severity === 'warning' ? 'warning' : 'error';
        const ICON = { ok: ['fa-circle-check', 'Passed'], warning: ['fa-triangle-exclamation', 'Warning'], error: ['fa-circle-exclamation', 'Needs attention'] };
        function tile(check) {
            const count = check.rows.length, kind = kindOf(check), open = openKey === check.key && count > 0;
            const hint = (check.severity === 'warning' ? 'Warning: ' : '') + (check.hint || '');
            return '<div class="csms-check-tile is-' + kind + (open ? ' is-open' : '') + (count ? '' : ' is-muted') + '">' +
                '<span class="csms-check-tile__icon"><i class="fa-solid ' + ICON[kind][0] + '" aria-hidden="true"></i><span class="sr-only">' + ICON[kind][1] + ': </span></span>' +
                '<button type="button" class="csms-check-tile__btn" data-review-issue="' + esc(check.key) + '" aria-expanded="' + open + '" aria-controls="reviewList-' + esc(check.key) + '"' + (count ? '' : ' disabled') + '>' + esc(check.label) + '</button>' +
                tip(hint, 'About ' + check.label) +
                '<span class="csms-check__count csms-check-tile__count' + (count ? ' has-issues' : '') + '">' + count + '</span></div>';
        }
        function panel(section) {
            const check = (section.checks || []).find(c => c.key === openKey && c.rows.length);
            if (!check) return '';
            return '<div class="csms-check-panel" id="reviewList-' + esc(check.key) + '" role="region" aria-labelledby="reviewListTitle-' + esc(check.key) + '">' +
                '<div class="csms-check-panel__head"><h4 class="csms-modal-heading" id="reviewListTitle-' + esc(check.key) + '">' + esc(check.label) + '</h4><span class="csms-chip csms-chip--type">' + check.rows.length + (check.rows.length === 1 ? ' item' : ' items') + '</span></div>' +
                '<div class="csms-table-scroll">' + table(check) + '</div></div>';
        }
        function summary() {
            const checks = sections.flatMap(s => s.checks || []);
            if (!checks.length) return '';
            const failing = checks.filter(c => c.rows.length), items = failing.reduce((n, c) => n + c.rows.length, 0);
            return failing.length
                ? '<p class="csms-check-summary is-attention" role="status"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>' + failing.length + (failing.length === 1 ? ' check needs' : ' checks need') + ' attention · ' + items + (items === 1 ? ' item' : ' items') + '</p>'
                : '<p class="csms-check-summary is-passed" role="status"><i class="fa-solid fa-circle-check" aria-hidden="true"></i>All ' + checks.length + (checks.length === 1 ? ' check' : ' checks') + ' passed</p>';
        }
        function tileSection(section) {
            return '<section class="csms-checkset" aria-label="' + esc(section.title) + '"><div class="csms-checkset__head"><h3 class="csms-modal-heading">' + esc(section.title) + '</h3>' +
                (section.note ? tip(section.note, 'About ' + section.title) : '') + '</div>' +
                '<div class="csms-check-grid">' + section.checks.map(tile).join('') + '</div>' + panel(section) + '</section>';
        }
        function render(next) {
            if (next) sections = next;
            if (tiles) {
                if (openKey && !sections.some(s => (s.checks || []).some(c => c.key === openKey && c.rows.length))) openKey = '';
                target.innerHTML = summary() + sections.map(section => section.empty ? section.empty : tileSection(section)).join('');
                return;
            }
            target.innerHTML = sections.map(section => section.empty ? section.empty :
                '<div class="csms-term csms-checks"><header><strong>' + esc(section.title) + '</strong><span class="csms-term__count">' + esc(section.note || '') + '</span></header>' + section.checks.map(checkRow).join('') + '</div>').join('');
        }
        function total() { return sections.reduce((sum, s) => sum + (s.checks || []).reduce((n, c) => n + c.rows.length, 0), 0); }
        target.addEventListener('click', event => {
            const action = event.target.closest('[data-review-action]');
            if (action) { options.onAction(action.dataset.reviewAction, Number(action.dataset.reviewId)); return; }
            const head = event.target.closest('[data-review-issue]');
            if (!head || head.disabled || head.getAttribute('aria-disabled') === 'true') return;
            const key = head.dataset.reviewIssue;
            if (tiles) openKey = openKey === key ? '' : key;
            else if (expanded.has(key)) expanded.delete(key); else expanded.add(key);
            render();
            target.querySelector('[data-review-issue="' + key + '"]')?.focus();
        });
        return { render, total, reset() { expanded.clear(); openKey = ''; } };
    }
    window.CsmsReview = { create };
}());
