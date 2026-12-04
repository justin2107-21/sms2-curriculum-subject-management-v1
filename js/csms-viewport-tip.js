// Shared viewport tooltip (built for Subject Mapping's outcome headers): one element on <body>, fixed to the viewport, so no scroll
// container or dialog edge clips it. It opens on hover and keyboard focus, closes on Escape and mouse-out / blur, wraps at 320 px,
// and flips to the left of its trigger (or above it) near the viewport edge. Triggers match `trigger`, carry data-tip (the text) and
// aria-describedby="<id>"; the text is cleared on close so a closed tooltip describes nothing.
// Usage: window.CsmsViewportTip({ root, trigger: '.selector[data-tip]', id: 'someTip', className: 'csms-viewport-tip' })
(function () {
    'use strict';
    window.CsmsViewportTip = function (options) {
        const root = options.root, TRIGGER = options.trigger, GAP = 6, EDGE = 8;
        let tip = null, current = null;
        function element() {
            if (tip) return tip;
            tip = document.createElement('div');
            tip.id = options.id; tip.className = options.className || 'csms-viewport-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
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
        function show(trigger) {
            const text = trigger.dataset.tip; if (!text) return;
            element(); current = trigger;
            tip.textContent = text; tip.hidden = false; place();
        }
        function hide() {
            current = null;
            if (tip) { tip.hidden = true; tip.textContent = ''; }
        }
        const triggerOf = target => target && target.closest ? target.closest(TRIGGER) : null;
        root.addEventListener('mouseover', event => { const t = triggerOf(event.target); if (t && t !== current) show(t); });
        root.addEventListener('mouseout', event => { const t = triggerOf(event.target); if (t && t === current && !t.contains(event.relatedTarget)) hide(); });
        root.addEventListener('focusin', event => { const t = triggerOf(event.target); if (t) show(t); });
        root.addEventListener('focusout', event => { if (triggerOf(event.target) === current) hide(); });
        document.addEventListener('keydown', event => { if (event.key === 'Escape' && current) hide(); });
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', hide);
        return { show, hide };
    };
}());
