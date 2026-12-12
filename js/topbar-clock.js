(function (root) {
  'use strict';

  // Topbar clock: "10:41:30 AM" in Manila time, whatever the device's own time zone. Updated every second.
  const TIME_ZONE = 'Asia/Manila';
  let formatter = null;

  function formatLocalTime(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
    }
    const parts = {};
    formatter.formatToParts(date).forEach(function (part) { parts[part.type] = part.value; });
    return parts.hour + ':' + parts.minute + ':' + parts.second + ' ' + String(parts.dayPeriod || '').toUpperCase();
  }

  root.Sms2LocalTime = { formatLocalTime: formatLocalTime, timeZone: TIME_ZONE };

  if (typeof document === 'undefined' || root.__sms2TopbarClockStarted) {
    return;
  }

  const timeElement = document.getElementById('localTime');
  if (!timeElement) {
    return;
  }

  root.__sms2TopbarClockStarted = true;
  let clockTimer = null;

  // The UI font (DM Sans, as bundled) has no tabular figures, so each DIGIT gets a fixed cell (colons and the space stay natural,
  // the colons get a little air in CSS): the time never changes width.
  function render(text) {
    const nodes = [];
    for (const char of text) {
      if (char >= '0' && char <= '9') {
        const cell = document.createElement('span');
        cell.className = 'local-time-digit';
        cell.textContent = char;
        nodes.push(cell);
      } else if (char === ':') {
        const colon = document.createElement('span');
        colon.className = 'local-time-colon';
        colon.textContent = char;
        nodes.push(colon);
      } else if (nodes.length && typeof nodes[nodes.length - 1] === 'string') {
        nodes[nodes.length - 1] += char;
      } else {
        nodes.push(char);
      }
    }
    timeElement.replaceChildren.apply(timeElement, nodes);
  }

  function updateLocalTime() {
    const now = new Date();
    render(formatLocalTime(now));
    timeElement.dateTime = now.toISOString();
    // Next tick just after the second changes; re-aligned every time so the seconds never skip or drift.
    clockTimer = root.setTimeout(updateLocalTime, 1000 - (now.getTime() % 1000) + 20);
  }

  updateLocalTime();
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    root.clearTimeout(clockTimer);
    updateLocalTime();
  });

  root.addEventListener('beforeunload', function () {
    if (clockTimer !== null) {
      root.clearTimeout(clockTimer);
      clockTimer = null;
    }
    root.__sms2TopbarClockStarted = false;
  }, { once: true });
})(typeof window !== 'undefined' ? window : globalThis);
