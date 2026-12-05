// Shared viewport tooltip (built for Subject Mapping's outcome headers): one element on <body>, fixed to the viewport, so no scroll
// container or dialog edge clips it. It opens on mouseenter, and on focus only when the focus came from the keyboard (a dialog's
// initial focus or a click never opens it). Hover never closes it: it closes on mouseleave after a short delay (moving onto the
// tip keeps it open), on blur and on Escape. It wraps at 320 px,
// and flips to the left of its trigger (or above it) near the viewport edge. Triggers match `trigger`, carry data-tip (the text) and
// aria-describedby="<id>"; the text is cleared on close so a closed tooltip describes nothing.
// Usage: window.CsmsViewportTip({ root, trigger: '.selector[data-tip]', id: 'someTip', className: 'csms-viewport-tip' })
(function () {
    'use strict';
    const CLOSE_DELAY = 150;
    let keyboard = false;
    const on = (type, fn, capture) => { if (typeof document.addEventListener === 'function') document.addEventListener(type, fn, capture); };
    on('keydown', event => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) keyboard = true; }, true);
    on('pointerdown', () => { keyboard = false; }, true);
    const fromKeyboard = node => { try { return keyboard && node.matches(':focus-visible'); } catch (error) { return keyboard; } };
    window.CsmsViewportTip = function (options) {
        const root = options.root, TRIGGER = options.trigger, GAP = 6, EDGE = 8;
        let tip = null, current = null, timer = 0;
        function element() {
            if (tip) return tip;
            tip = document.createElement('div');
            tip.id = options.id; tip.className = options.className || 'csms-viewport-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
            tip.addEventListener('mouseenter', cancel);
            tip.addEventListener('mouseleave', later);
            document.body.appendChild(tip);
            return tip;
        }
        function place() {
            if (!current || !tip) return;
            const r = current.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
            if (r.bottom < 0 || r.top > vh) { hide(); return; }
            const w = tip.offsetWidth, h = tip.offsetHeight;
            let left = r.left;
            if (left + w > vw - EDGE) left = r.right - w;            // flip: right edges aligned, tooltip opens to the left
            left = Math.max(EDGE, Math.min(left, vw - EDGE - w));
            let top = r.bottom + GAP;
            if (top + h > vh - EDGE && r.top - GAP - h >= EDGE) top = r.top - GAP - h;
            tip.style.left = Math.round(left) + 'px'; tip.style.top = Math.round(top) + 'px';
        }
        function cancel() { clearTimeout(timer); timer = 0; }
        function later() { cancel(); timer = setTimeout(() => { if (!(current && current.contains(document.activeElement) && fromKeyboard(document.activeElement))) hide(); }, CLOSE_DELAY); }
        function show(trigger) {
            cancel();
            const text = trigger.dataset.tip; if (!text) return;
            element(); current = trigger;
            tip.textContent = text; tip.hidden = false; place();
        }
        function hide() {
            cancel();
            current = null;
            if (tip) { tip.hidden = true; tip.textContent = ''; }
        }
        const triggerOf = target => target && target.closest ? target.closest(TRIGGER) : null;
        // mouseenter opens (or keeps open); it never toggles an open tip off.
        root.addEventListener('mouseover', event => { const t = triggerOf(event.target); if (!t) return; if (t === current) cancel(); else show(t); });
        root.addEventListener('mouseout', event => { const t = triggerOf(event.target); if (t && t === current && !t.contains(event.relatedTarget) && event.relatedTarget !== tip) later(); });
        root.addEventListener('focusin', event => { const t = triggerOf(event.target); if (t && fromKeyboard(event.target)) show(t); });
        root.addEventListener('focusout', event => { if (triggerOf(event.target) === current) hide(); });
        // Escape closes an open tip first; a dialog under it stays open.
        document.addEventListener('keydown', event => { if (event.key === 'Escape' && current) { event.stopPropagation?.(); event.preventDefault?.(); hide(); } }, true);
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', hide);
        return { show, hide };
    };
}());
