(function () {
  'use strict';
  // Account menu behind the top bar avatar (markup in shared/topbar.php, styles in css/csms-components.css).
  const trigger = document.getElementById('topbarUserButton');
  const popup = document.getElementById('topbarUserPopup');
  if (!trigger || !popup) return;
  const items = Array.from(popup.querySelectorAll('[role="menuitem"]'));
  let signingOut = false;

  function position() {
    const bar = trigger.closest('header') || trigger;
    popup.style.top = (bar.getBoundingClientRect().bottom + 8) + 'px';
    popup.style.right = Math.max(8, document.documentElement.clientWidth - trigger.getBoundingClientRect().right) + 'px';
  }

  function focusItem(index) { items[(index + items.length) % items.length].focus(); }

  function open(index) {
    popup.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    position();
    focusItem(index);
  }

  function close(returnFocus) {
    if (popup.hidden) return;
    popup.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.focus();
  }

  // Sign out: POST action=logout with the CSRF token to shared/auth_actions.php, then go to the sign-in page.
  async function signOut() {
    if (signingOut) return;
    signingOut = true;
    const body = new FormData();
    body.set('action', 'logout');
    body.set('_csrf_token', popup.dataset.csrfToken);
    await fetch(popup.dataset.logoutUrl, { method: 'POST', body: body }).then(function (response) { return response.json(); }).catch(function () {});
    window.location.href = popup.dataset.signinUrl;
  }

  trigger.addEventListener('click', function () { if (popup.hidden) open(0); else close(true); });
  trigger.addEventListener('keydown', function (event) {
    if (!popup.hidden || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    event.stopPropagation();
    open(event.key === 'ArrowUp' ? items.length - 1 : 0);
  });

  items.forEach(function (item) {
    item.addEventListener('click', function () {
      close(true);
      if (item.id === 'topbarSignOut') signOut();
    });
  });

  // Capture phase, so an open menu gets the key or click first: its Escape must not also close a dialog under it.
  document.addEventListener('keydown', function (event) {
    if (popup.hidden) return;
    const current = items.indexOf(document.activeElement);
    let next = null;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey)) next = current + 1;
    else if (event.key === 'ArrowUp' || event.key === 'Tab') next = current < 0 ? items.length - 1 : current - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === ' ' && current >= 0 && items[current].tagName === 'A') { event.preventDefault(); items[current].click(); return; }
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    focusItem(next);
  }, true);

  document.addEventListener('click', function (event) {
    if (popup.hidden || popup.contains(event.target) || trigger.contains(event.target)) return;
    // Focus goes back to the avatar unless the click put it on another control.
    const active = document.activeElement;
    close(!active || active === document.body || popup.contains(active));
  }, true);

  window.addEventListener('resize', function () { if (!popup.hidden) position(); });
  window.addEventListener('scroll', function () { if (!popup.hidden) position(); }, { passive: true });
}());
