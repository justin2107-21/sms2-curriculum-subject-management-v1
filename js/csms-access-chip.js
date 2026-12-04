// Access chip on a version-scoped page (shared/ui/access_chip.php): follows the selected version's one status, which the
// context bar reports with 'csms:context-version-state' (detail { key }: a js/csms-context-bar.js status key, '' for none).
// Only a chip that the server rendered as "Can edit" and marked data-version-scoped changes; "Read-only for your role" never does.
(function () {
  'use strict';
  const LOCKED = { in_review: 'In review', approved: 'Approved', archived: 'Archived', reference: 'Reference', ched_reference: 'Reference' };
  function paint(key) {
    document.querySelectorAll('.csms-access-chip[data-version-scoped="1"]').forEach(function (chip) {
      const locked = LOCKED[key] || '';
      chip.dataset.csmsAccess = locked ? 'locked' : 'edit';
      chip.classList.toggle('csms-access-chip--edit', !locked);
      chip.classList.toggle('csms-access-chip--locked', Boolean(locked));
      const icon = chip.querySelector('i');
      if (icon) icon.className = 'fa-solid ' + (locked ? 'fa-lock' : 'fa-pen');
      const label = chip.querySelector('.csms-access-chip__label');
      if (label) label.textContent = locked ? 'Locked: ' + locked : 'Can edit';
    });
  }
  document.addEventListener('csms:context-version-state', function (event) { paint(String((event.detail && event.detail.key) || '')); });
})();
