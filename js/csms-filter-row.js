(function () {
  'use strict';
  // Shared search box behaviour for the search / filter toolbar (.csms-filter-row, .csms-search; design in css/csms-components.css).
  // What it adds to every `.csms-search` box, on every page:
  //   - a clear (X) button, shown only while the box has text; it empties the box, fires one normal 'input' event (so the page's own
  //     debounced filter runs exactly as if the person had deleted the text) and puts focus back in the box,
  //   - Escape empties a box that has text (same event), and does nothing when the box is already empty,
  //   - aria: the button is a real <button> named "Clear search"; the box keeps the page's own label.
  // It never filters anything itself: each page keeps its own filters, debounce and endpoint, so what a filter returns is unchanged.
  var BOX = '.csms-search';

  function clearIcon() {
    var icon = document.createElement('i');
    icon.className = 'fa-solid fa-xmark';
    icon.setAttribute('aria-hidden', 'true');
    return icon;
  }

  function enhance(box) {
    if (box.__csmsSearch) return;
    var input = box.querySelector('input[type="search"]');
    if (!input) return;
    box.__csmsSearch = true;
    var clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'csms-search__clear';
    clear.setAttribute('aria-label', 'Clear search');
    clear.title = 'Clear search';
    clear.hidden = !input.value;
    clear.appendChild(clearIcon());
    box.appendChild(clear);

    function sync() { clear.hidden = !input.value || input.disabled; }
    function empty() {
      input.value = '';
      sync();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && input.value) { event.preventDefault(); event.stopPropagation(); empty(); }
    });
    clear.addEventListener('click', function () { empty(); input.focus(); });
    // A page that sets the value from code (saved filters, the address) fires no event: look again when the box regains focus or is hovered.
    box.addEventListener('mouseenter', sync);
    input.addEventListener('focus', sync);
  }

  function run() { document.querySelectorAll(BOX).forEach(enhance); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
  window.CSMSFilterRow = { enhance: enhance, run: run };
}());
