'use strict';
// Shared search / filter toolbar: the one stylesheet block, the one small behaviour (js/csms-filter-row.js) and the markup every converted page uses.
// Static plus a mock-DOM run of the behaviour; no browser. Run: node tests/filter-toolbar-static.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const css = read('css/csms-components.css'), js = read('js/csms-filter-row.js'), topbar = read('shared/topbar.php');

// 1. One stylesheet block (no per-page copies of the clear button).
assert.match(css, /\.csms-search \.csms-search__clear \{/, 'clear button style in the shared stylesheet');
assert.match(css, /\.csms-filter-row \.csms-search \{ flex: 1 1 16rem/, 'shared search box sizing');
assert.match(css, /\.csms-filter-row input\[type="search"\], \.csms-select \{[^}]*height: 40px;[^}]*border-radius: 8px;/, 'shared 40px / 8px control');
const copies = fs.readdirSync(path.join(__dirname, '..', 'modules/curriculum/assets')).filter(f => f.endsWith('.css') && /csms-search__clear/.test(read('modules/curriculum/assets/' + f)));
assert.deepEqual(copies, [], 'no page stylesheet redefines the clear button');
assert.match(topbar, /js\/csms-filter-row\.js/, 'the shared shell loads the behaviour once for every page');

// 2. Behaviour on a mock DOM: button appears with text, click and Escape clear and fire one input event, focus returns, empty Escape does nothing.
class Node { constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.handlers = {}; this.hidden = false; this.className = ''; this.value = ''; this.disabled = false; this.focused = 0; }
  appendChild(c) { this.children.push(c); return c; } setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.handlers[t] ||= []).push(f); } dispatchEvent(e) { (this.handlers[e.type] || []).forEach(f => f(e)); return true; }
  querySelector(sel) { return sel.startsWith('input') ? this.input : null; } focus() { this.focused++; } }
const box = new Node('label'), input = new Node('input'); box.input = input;
let inputs = 0; input.addEventListener('input', () => { inputs++; });
const ctx = { document: { readyState: 'complete', createElement: t => new Node(t), querySelectorAll: () => [box], addEventListener() {} }, window: {}, Event: class { constructor(type) { this.type = type; } } };
vm.runInNewContext(js, ctx);
const clear = box.children[0];
assert.equal(clear.className, 'csms-search__clear'); assert.equal(clear.attrs['aria-label'], 'Clear search'); assert.equal(clear.type, 'button');
assert.equal(clear.hidden, true, 'hidden while the box is empty');
input.value = 'cc10'; input.dispatchEvent({ type: 'input' }); assert.equal(clear.hidden, false, 'shown while the box has text');
inputs = 0; clear.handlers.click[0](); assert.equal(input.value, ''); assert.equal(inputs, 1, 'one input event so the page filter runs once'); assert.equal(input.focused, 1); assert.equal(clear.hidden, true);
input.value = 'x'; let stopped = false; input.handlers.keydown[0]({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped = true; } });
assert.equal(input.value, ''); assert.ok(stopped, 'Escape that clears does not also close a surrounding dialog');
stopped = false; input.handlers.keydown[0]({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped = true; } }); assert.equal(stopped, false, 'Escape on an empty box is left to the page');

// 3. Pages converted so far use the shared markup: <label class="csms-search"> with a screen-reader label and a placeholder, inside .csms-filter-row.
const converted = JSON.parse(fs.existsSync(path.join(__dirname, 'filter-toolbar-pages.json')) ? read('tests/filter-toolbar-pages.json') : '[]');
for (const [file, ids] of converted) {
  const html = read(file);
  for (const id of ids) {
    const m = html.match(new RegExp('<label class="csms-search"[^>]*>(?:(?!</label>).)*<input[^>]*id="' + id + '"[^>]*>', 's'));
    assert.ok(m, `${file}: #${id} is inside <label class="csms-search">`);
    assert.match(m[0], /sr-only|aria-label/, `${file}: #${id} has a label`);
    assert.match(m[0], /placeholder="[^"]+"/, `${file}: #${id} has a placeholder`);
  }
}
console.log(`PASS: shared filter toolbar (stylesheet block, loader, mock-DOM behaviour, ${converted.reduce((n, [, ids]) => n + ids.length, 0)} converted search boxes).`);
