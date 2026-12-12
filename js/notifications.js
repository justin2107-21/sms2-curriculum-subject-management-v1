(function () {
  'use strict';
  // Topbar bell (markup in shared/topbar.php, styles in css/csms-components.css, API in shared/notification_actions.php).
  // Polling: every 20 s while the tab is visible, paused while hidden, immediately on return or focus, 60 s after an
  // error, never two requests at once. The poll is passive on the server, so it never keeps an idle session alive.
  const bell = document.getElementById('topbarBell');
  const popup = document.getElementById('topbarBellPopup');
  if (!bell || !popup) return;
  const badge = document.getElementById('topbarBellBadge');
  const list = document.getElementById('topbarBellList');
  const empty = document.getElementById('topbarBellEmpty');
  const readAll = document.getElementById('topbarBellReadAll');
  const toast = document.getElementById('topbarBellToast');
  const api = popup.dataset.api;
  const appRoot = popup.dataset.appRoot || '';
  const POLL_MS = 20000;
  const ERROR_MS = 60000;
  const TOAST_MS = 5000;
  const ICONS = {
    review_submitted: 'fa-paper-plane', review_approved: 'fa-circle-check', version_approved: 'fa-circle-check',
    review_returned: 'fa-rotate-left', role_changed: 'fa-user-shield', account_activated: 'fa-user-check', account_deactivated: 'fa-user-slash', password_reset: 'fa-key'
  };
  const exact = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

  const state = { items: [], unread: 0, latestId: 0, loaded: false, serverNow: 0, fetchedAt: 0 };
  let timer = null;
  let inflight = null;
  let failed = false;
  let stopped = false;
  let toastTimer = null;

  // ---- data --------------------------------------------------------------------------------------------------
  function request(method, params) {
    const options = { method: method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
    let url = api;
    if (method === 'GET') url += '?' + new URLSearchParams(params).toString();
    else {
      const body = new URLSearchParams(params);
      body.set('_csrf_token', popup.dataset.csrfToken);
      options.body = body;
    }
    return fetch(url, options).then(function (response) {
      if (response.status === 401) { stopped = true; throw new Error('signed out'); }
      return response.json().then(function (data) {
        if (!response.ok || !data.success) throw new Error(data.message || 'Request failed');
        return data;
      });
    });
  }

  function apply(data, incremental) {
    state.serverNow = data.now || Math.floor(Date.now() / 1000);
    state.fetchedAt = Date.now();
    const known = new Set(state.items.map(function (item) { return item.id; }));
    const fresh = (data.items || []).filter(function (item) { return !known.has(item.id); });
    state.items = incremental ? fresh.concat(state.items).slice(0, 10) : (data.items || []);
    const arrived = state.loaded && data.latest_id > state.latestId ? fresh.filter(function (item) { return item.unread && item.id > state.latestId; }) : [];
    state.unread = data.unread || 0;
    state.latestId = Math.max(state.latestId, data.latest_id || 0);
    state.loaded = true;
    renderBadge();
    if (!popup.hidden) renderList();
    if (arrived.length && popup.hidden) showToast(arrived);
  }

  function poll() {
    if (stopped || inflight || document.hidden) return inflight;
    clearTimeout(timer);
    const params = { action: 'feed' };
    if (state.loaded && state.latestId > 0) params.since_id = state.latestId;
    inflight = request('GET', params).then(function (data) {
      failed = false;
      apply(data, Boolean(params.since_id));
    }).catch(function () { failed = true; }).finally(function () {
      inflight = null;
      schedule();
    });
    return inflight;
  }

  function schedule() {
    clearTimeout(timer);
    if (stopped || document.hidden) return;
    timer = setTimeout(poll, failed ? ERROR_MS : POLL_MS);
  }

  function reloadAll() {
    if (stopped) return Promise.resolve();
    return request('GET', { action: 'feed' }).then(function (data) { apply(data, false); }).catch(function () {});
  }

  // ---- rendering ---------------------------------------------------------------------------------------------
  function renderBadge() {
    const n = state.unread;
    badge.hidden = n === 0;
    badge.textContent = n > 9 ? '9+' : String(n);
    bell.setAttribute('aria-label', 'Notifications (' + n + ' unread)');
    readAll.disabled = n === 0;
  }

  function relative(ts) {
    const now = state.serverNow + Math.round((Date.now() - state.fetchedAt) / 1000);
    const seconds = Math.max(0, now - ts);
    if (seconds < 60) return 'Just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    const days = Math.floor(hours / 24);
    return days + (days === 1 ? ' day ago' : ' days ago');
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderList() {
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    list.replaceChildren();
    state.items.forEach(function (item) {
      const li = el('li');
      const link = el('a', 'csms-notify__item' + (item.unread ? ' is-unread' : ''));
      link.href = item.link ? appRoot + item.link : '#';
      link.dataset.id = item.id;
      const icon = el('i', 'csms-notify__icon fa-solid ' + (ICONS[item.type] || 'fa-bell'));
      icon.setAttribute('aria-hidden', 'true');
      const text = el('span', 'csms-notify__text');
      const when = new Date(item.created_ts * 1000);
      const time = el('time', 'csms-notify__time', relative(item.created_ts));
      time.dateTime = when.toISOString();
      time.title = exact.format(when);
      const body = el('span', 'csms-notify__body', item.body);
      body.title = item.body;
      text.append(el('strong', '', item.title), body, time);
      if (item.unread) text.append(el('span', 'csms-notify__sr', 'Unread'));
      const dot = el('span', item.unread ? 'csms-notify__dot' : '');
      dot.setAttribute('aria-hidden', 'true');
      link.append(icon, text, dot);
      li.append(link);
      list.append(li);
    });
    empty.hidden = state.items.length > 0;
    const again = focused && list.querySelector('[data-id="' + focused + '"]');
    if (again) again.focus();
    else if (focused) (list.querySelector('.csms-notify__item') || bell).focus();
  }

  function showToast(arrived) {
    const first = arrived[0];
    const label = arrived.length > 1 ? arrived.length + ' new notifications' : 'New: ' + first.title + (first.context ? ' · ' + first.context : '');
    const icon = el('i', 'fa-solid fa-bell');
    icon.setAttribute('aria-hidden', 'true');
    toast.replaceChildren(icon, el('span', '', label));
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.hidden = true; }, TOAST_MS);
  }

  // ---- dropdown ----------------------------------------------------------------------------------------------
  function position() {
    const bar = bell.closest('header') || bell;
    popup.style.top = (bar.getBoundingClientRect().bottom + (window.innerWidth < 640 ? 0 : 8)) + 'px';
    popup.style.right = Math.max(8, document.documentElement.clientWidth - bell.getBoundingClientRect().right) + 'px';
  }

  function focusables() {
    return Array.from(popup.querySelectorAll('#topbarBellReadAll:not(:disabled), .csms-notify__item'));
  }

  function open() {
    popup.hidden = false;
    bell.setAttribute('aria-expanded', 'true');
    toast.hidden = true;
    renderList();
    position();
    const first = popup.querySelector('.csms-notify__item') || readAll;
    if (first && !first.disabled) first.focus();
    else { popup.setAttribute('tabindex', '-1'); popup.focus(); }
    reloadAll(); // the newest state, including reads made in another tab
  }

  function close(returnFocus) {
    if (popup.hidden) return;
    popup.hidden = true;
    bell.setAttribute('aria-expanded', 'false');
    if (returnFocus) bell.focus();
  }

  bell.addEventListener('click', function () { if (popup.hidden) open(); else close(true); });

  readAll.addEventListener('click', function () {
    readAll.disabled = true;
    request('POST', { action: 'read_all' }).then(function (data) { apply(data, false); }).catch(function () { renderBadge(); });
  });

  list.addEventListener('click', function (event) {
    const link = event.target.closest('.csms-notify__item');
    if (!link) return;
    event.preventDefault();
    const id = Number(link.dataset.id);
    const item = state.items.find(function (entry) { return entry.id === id; });
    const go = function () { if (item && item.link) window.location.href = appRoot + item.link; };
    if (!item || !item.unread) { go(); return; }
    request('POST', { action: 'read', id: String(id) }).then(function (data) { apply(data, false); }).catch(function () {}).finally(go);
  });

  // Capture phase like the account menu: Escape closes this and nothing under it.
  document.addEventListener('keydown', function (event) {
    if (popup.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const items = focusables();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement);
    let next = null;
    if (event.key === 'ArrowDown') next = current + 1;
    else if (event.key === 'ArrowUp') next = current < 0 ? items.length - 1 : current - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Tab') {
      if (current < 0) return;
      next = event.shiftKey ? current - 1 : current + 1;
      if (next < 0 || next >= items.length) { close(false); return; } // Tab out of the list closes it
    }
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[(next + items.length) % items.length].focus();
  }, true);

  document.addEventListener('click', function (event) {
    if (popup.hidden || popup.contains(event.target) || bell.contains(event.target)) return;
    const active = document.activeElement;
    close(!active || active === document.body || popup.contains(active));
  }, true);
  window.addEventListener('resize', function () { if (!popup.hidden) position(); });

  // ---- visibility ----------------------------------------------------------------------------------------------
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { clearTimeout(timer); return; }
    poll();
  });
  window.addEventListener('focus', function () { if (!inflight) poll(); });

  window.CSMSNotifications = { poll: poll, state: state };
  poll();
})();
