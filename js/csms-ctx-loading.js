(function () {
  'use strict';
  // Loading layer for the Program / Curriculum / Version picker. On a page with the picker, everything under the page title is covered
  // from the first paint until (a) js/curriculum-context.js has finished its automatic selection (csms:curriculum-context-resolved) and
  // (b) the page has finished its first content load for the version it ended on (window.CSMSContextLoading.contentLoaded(version)).
  // It never chooses anything itself: which program, curriculum and version get picked is decided by js/curriculum-context.js as before.
  // Loaded by shared/topbar.php before <main>, so the layer is in place before the content under the title is ever painted.
  const ROOTS = '.mapping-context-bar, .pr-selectors, .grade-weighting-context-card';
  const TEXT = { loading: 'Loading curriculum...', slow: 'Taking longer than usual.', failed: 'Could not load. Check your connection.' };
  const SLOW_MS = 8000;
  const KEEP = 'data-csms-ctx-keep';

  let state = 'idle';          // idle (no picker) | picking | loading | slow | failed | ready | dismissed
  let main = null, title = null, layer = null, text = null, actions = null;
  let cascadeSeen = false, resolved = false, finalVersion = '', slowTimer = 0, titleWatch = null;
  // pageFill: the page marks <main data-ctx-page-fill> when it will show its (initially hidden) picker and may fill it itself after
  // the shared selection. Then "nothing picked" is only known once the page reports pickerSettled().
  let pageFill = false, settled = null;
  const loaded = new Set();    // versions whose first content load the page reported, also before the selection was known
  const busy = () => state === 'picking' || state === 'loading' || state === 'slow';

  // ---- the layer, created while the page is parsed ----
  // A mutation callback runs before the browser paints, so the layer and the hidden content appear in the same frame as the picker.
  const parsing = new MutationObserver(scan);
  parsing.observe(document.documentElement, { childList: true, subtree: true });
  function scan() {
    if (layer) return;
    const content = document.querySelector('main.content');
    const root = content && content.querySelector(ROOTS);
    if (!root) return;
    parsing.disconnect();
    pageFill = content.hasAttribute('data-ctx-page-fill');
    if (root.closest('[hidden]') && !pageFill) return;   // a hidden picker that the page will not show (Subjects cards view) is not covered
    cover(content, root);
  }

  function cover(content, root) {
    main = content;
    const first = main.firstElementChild;
    title = first && first !== root && !first.contains(root) ? first : null;
    if (title) title.setAttribute(KEEP, '');
    layer = document.createElement('div');
    layer.className = 'csms-ctx-load';
    layer.setAttribute(KEEP, '');
    layer.setAttribute('role', 'status');
    layer.setAttribute('aria-live', 'polite');
    layer.innerHTML = '<div class="csms-ctx-load__box"><span class="csms-ctx-load__ring" aria-hidden="true"></span>' +
      '<p class="csms-ctx-load__text">' + TEXT.loading + '</p>' +
      '<div class="csms-ctx-load__actions" hidden><button type="button" class="primary-action-button" data-ctx-retry>Retry</button>' +
      '<button type="button" class="button-muted" data-ctx-manual>Choose manually</button></div></div>';
    text = layer.querySelector('.csms-ctx-load__text');
    actions = layer.querySelector('.csms-ctx-load__actions');
    if (title) title.after(layer); else main.prepend(layer);
    main.classList.add('csms-ctx-host', 'csms-ctx-loading');
    place();
    // The title can wrap, and the content area changes width when the sidebar opens or closes.
    if (typeof ResizeObserver === 'function') { titleWatch = new ResizeObserver(place); titleWatch.observe(main); if (title) titleWatch.observe(title); }
    window.addEventListener('resize', place);
    markBusy(true);
    layer.querySelector('[data-ctx-retry]').addEventListener('click', retry);
    layer.querySelector('[data-ctx-manual]').addEventListener('click', function () { end('dismissed'); });
    state = 'picking';
    slowTimer = setTimeout(slow, SLOW_MS);
  }

  // The layer starts at the bottom edge of the page title (which wraps on small screens) and runs to the bottom of the content area.
  // The ring and text are fixed to the visible area: from where the layer starts on the unscrolled page to the bottom of the screen,
  // and as wide as the layer (the content area beside the sidebar).
  function place() {
    if (!layer || !main || !main.contains(layer)) return;
    layer.style.top = (title ? title.offsetTop + title.offsetHeight : 0) + 'px';
    const area = layer.getBoundingClientRect();
    layer.style.setProperty('--csms-ctx-top', Math.max(0, Math.round(area.top + window.scrollY)) + 'px');
    layer.style.setProperty('--csms-ctx-left', Math.round(area.left) + 'px');
    layer.style.setProperty('--csms-ctx-width', Math.round(area.width) + 'px');
  }

  // Everything in the content area except the title and the layer is the covered content.
  function markBusy(on) {
    if (!main) return;
    Array.from(main.children).forEach(function (child) {
      if (!child.hasAttribute(KEEP)) child.setAttribute('aria-busy', on ? 'true' : 'false');
    });
  }

  function show(message, withActions, modifier) {
    text.textContent = message;
    actions.hidden = !withActions;
    layer.classList.remove('is-slow', 'is-failed');
    if (modifier) layer.classList.add(modifier);
  }

  // Not ready after about 8 seconds: say so and offer a way out. The ring keeps turning: the work is still running and can still finish.
  function slow() {
    if (!busy()) return;
    state = 'slow';
    show(TEXT.slow, true, 'is-slow');
  }

  function fail() {
    if (!busy()) return;
    state = 'failed';
    clearTimeout(slowTimer);
    show(TEXT.failed, true, 'is-failed');
  }

  // Once the shared selection has finished: which version is the picker ending on?
  function decide() {
    if (!resolved || !busy()) return;
    if (!finalVersion) {
      if (pageFill && !settled) return;                      // the page may still fill the picker
      if (settled && settled.version) finalVersion = settled.version;
      else if (settled && settled.failed) { fail(); return; }
      // Nothing to pick (no saved or default context, or it is gone): the picker waits for the user, so the layer goes at once.
      else { end('ready'); return; }
    }
    if (state === 'picking') state = 'loading';
    check();
  }

  function check() {
    if (busy() && resolved && finalVersion && loaded.has(finalVersion)) end('ready');
  }

  // ready: the content is shown and the layer fades out (150 ms). dismissed ("Choose manually"): the same, and focus goes to the picker.
  function end(how) {
    if (!layer || state === 'ready' || state === 'dismissed') return;
    const hadFocus = layer.contains(document.activeElement);
    state = how;
    clearTimeout(slowTimer);
    if (titleWatch) titleWatch.disconnect();
    window.removeEventListener('resize', place);
    main.classList.remove('csms-ctx-loading');
    markBusy(false);
    // A page that has not shown its picker yet shows it now, so that "Choose manually" has something to use.
    if (how === 'dismissed') document.dispatchEvent(new CustomEvent('csms:context-loading-dismissed'));
    const leaving = layer;
    layer.classList.add('is-leaving');
    const remove = function () { leaving.remove(); main.classList.remove('csms-ctx-host'); };
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) remove();
    else { leaving.addEventListener('transitionend', remove, { once: true }); setTimeout(remove, 400); }
    if (how === 'dismissed' || hadFocus) {
      const root = main.querySelector(ROOTS);
      const target = root && Array.from(root.querySelectorAll('button, input:not([type="hidden"]), [tabindex]:not([tabindex="-1"])'))
        .find(function (control) { return !control.disabled && control.getClientRects().length && getComputedStyle(control).visibility !== 'hidden'; });
      if (target) target.focus();
    }
  }

  // Retry runs the automatic selection and the content load again by reloading: the address already holds the chosen ids, so the
  // same rules pick the same context. (Re-selecting in place would clear the picker if the lookups fail again.)
  function retry() {
    state = 'loading';
    show(TEXT.loading, false, '');
    window.location.reload();
  }

  // ---- signals ----
  document.addEventListener('csms:curriculum-context-cascade-ready', function () { cascadeSeen = true; });
  document.addEventListener('csms:curriculum-context-resolved', function (event) {
    if (!layer || resolved || !busy()) return;
    const detail = event.detail || {};
    resolved = true;
    if (detail.failed) { fail(); return; }
    if (detail.applied && detail.versionId) finalVersion = String(detail.versionId);
    decide();
  });
  // A page with the picker that never built its picker engine (for example a script error) waits for nothing.
  document.addEventListener('DOMContentLoaded', function () {
    parsing.disconnect();
    if (!layer) return;
    place();
    markBusy(busy());
    if (!cascadeSeen) end('ready');
  });
  // Restored from the back / forward cache in the middle of loading: never leave the layer in place.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted && layer && busy()) end('ready');
  });

  // Called by the page scripts at the end of their first content load (success), or when that load fails.
  window.CSMSContextLoading = {
    contentLoaded: function (versionId) {
      if (versionId === undefined || versionId === null || versionId === '') return;
      loaded.add(String(versionId));
      check();
    },
    contentFailed: function () { fail(); },
    // Only used with data-ctx-page-fill: the page's own filling of the picker has finished on this version ('' = still empty).
    pickerSettled: function (versionId, failed) {
      if (!layer || !pageFill || !busy()) return;
      settled = { version: versionId ? String(versionId) : '', failed: Boolean(failed) };
      decide();
    },
    // The page switched to a view without the picker.
    pickerHidden: function () { if (layer && busy()) end('ready'); },
    state: function () { return state; }
  };
}());
