'use strict';
// Shared ⓘ tooltip controller (CurriculumUI.infoTips, .csms-info) and shared modal initial focus (CurriculumUI.createModal), in a
// small fake DOM: a dialog opens with focus on its container, never on an ⓘ; a tip opens on mouseenter and on keyboard focus only;
// hovering an open tip never closes it; it closes on mouseleave after a short delay, on blur and on Escape (before the dialog).
// Run: node tests/info-tip-modal.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const docHandlers = {};
class Node {
    constructor(name, parent) { this.name = name; this.parent = parent || null; this.children = []; this.attributes = {}; this.handlers = {}; this.classes = new Set(); this.hidden = false; this.focusVisible = false; if (parent) parent.children.push(this); }
    get classList() { const c = this.classes; return { add: k => c.add(k), remove: k => c.delete(k), contains: k => c.has(k), toggle: (k, on) => (on ?? !c.has(k)) ? c.add(k) : c.delete(k) }; }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) { return this.attributes[k]; }
    hasAttribute(k) { return k in this.attributes; }
    addEventListener(type, fn) { (this.handlers[type] ??= []).push(fn); }
    contains(node) { for (let n = node; n; n = n.parent) if (n === this) return true; return false; }
    closest(selector) { for (let n = this; n; n = n.parent) if (n.is(selector)) return n; return null; }
    is(selector) { return selector.split(',').map(s => s.trim()).some(s => s === '.' + this.name || (s.startsWith('.') && this.classes.has(s.slice(1))) || (s.startsWith('[role=') && s.includes(this.attributes.role || '§'))); }
    all() { return this.children.flatMap(c => [c, ...c.all()]); }
    querySelector(selector) { return this.all().find(n => n.is(selector)) || null; }
    querySelectorAll(selector) { return selector.startsWith('button') ? this.all().filter(n => n.name === 'button') : this.all().filter(n => n.is(selector)); }
    matches(selector) { return selector === ':focus-visible' ? this.focusVisible : this.is(selector); }
    focus() { document.activeElement = this; }
}
const body = new Node('body');
const document = { body, activeElement: body, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: (type, fn) => (docHandlers[type] ??= []).push(fn) };
const fire = (type, event) => (docHandlers[type] || []).forEach(fn => fn(event));
const frames = [];
const context = { window: { addEventListener() {}, innerWidth: 1440, location: { search: '' } }, document, console, setTimeout, clearTimeout, requestAnimationFrame: fn => frames.push(fn), Node: function () {}, URLSearchParams, Intl };
vm.runInNewContext(read('modules/curriculum/assets/curriculum-common.js'), context);
const ui = context.window.CurriculumUI;

// A Compliance-style modal whose first control is an ⓘ in the heading.
const modal = new Node('curriculum-modal', body); modal.classes.add('curriculum-modal');
const dialog = new Node('modal-dialog', modal); dialog.classes.add('modal-dialog'); dialog.setAttribute('role', 'dialog');
const info = new Node('csms-info', dialog); info.classes.add('csms-info');
const button = new Node('button', info); button.classes.add('csms-info__btn');
const tip = new Node('csms-info__tip', info); tip.classes.add('csms-info__tip');
const close = new Node('button', dialog);

(async () => {
    const m = ui.createModal(modal);
    fire('pointerdown', {});                  // the row click that opens the dialog
    m.open(); frames.splice(0).forEach(fn => fn());
    assert.equal(document.activeElement, dialog, 'initial focus is the dialog container');
    assert.equal(dialog.getAttribute('tabindex'), '-1', 'the container gets tabindex="-1"');
    fire('focusin', { target: dialog });
    assert.equal(info.classList.contains('is-open'), false, 'no tooltip on open');

    // A caller that already focused a field keeps it.
    m.close(); m.open(); close.focus(); frames.splice(0).forEach(fn => fn());
    assert.equal(document.activeElement, close, 'an explicit focus inside the dialog is kept');

    // Pointer focus on the ⓘ (a click) does not open it; mouseenter does, and hovering again never closes it.
    button.focusVisible = false; fire('focusin', { target: button });
    assert.equal(info.classList.contains('is-open'), false, 'pointer focus does not open the tip');
    fire('mouseover', { target: button, relatedTarget: dialog });
    assert.equal(info.classList.contains('is-open'), true, 'mouseenter opens');
    fire('mouseover', { target: button, relatedTarget: tip });
    fire('mouseover', { target: tip, relatedTarget: button });
    assert.equal(info.classList.contains('is-open'), true, 'hover over the ⓘ or the tip never closes it');
    // Mouseleave closes after a short delay; coming back within it keeps it open.
    fire('mouseout', { target: button, relatedTarget: dialog });
    assert.equal(info.classList.contains('is-open'), true, 'not closed at once');
    fire('mouseover', { target: button, relatedTarget: dialog });
    await new Promise(r => setTimeout(r, 200));
    assert.equal(info.classList.contains('is-open'), true, 'back within the delay: still open');
    fire('mouseout', { target: tip, relatedTarget: dialog });
    await new Promise(r => setTimeout(r, 200));
    assert.equal(info.classList.contains('is-open'), false, 'closed after mouseleave');

    // Keyboard focus opens; blur closes; Escape closes the tip before the dialog.
    fire('keydown', { key: 'Tab' }); button.focusVisible = true;
    fire('focusin', { target: button });
    assert.equal(info.classList.contains('is-open'), true, 'keyboard focus opens');
    fire('focusout', { target: button, relatedTarget: close });
    assert.equal(info.classList.contains('is-open'), false, 'blur closes');
    fire('focusin', { target: button });
    let stopped = false;
    fire('keydown', { key: 'Escape', stopPropagation: () => { stopped = true; }, preventDefault() {} });
    assert.equal(info.classList.contains('is-open'), false, 'Escape closes');
    assert.equal(stopped, true, 'Escape on an open tip does not reach the dialog');

    // The CSS shows a tip only when the controller opened it (no :hover / :focus-within).
    const css = read('css/csms-components.css');
    assert.ok(css.includes('.csms-info.is-open .csms-info__tip { visibility: visible; opacity: 1; pointer-events: auto; }') && !/\.csms-info:(hover|focus-within)/.test(css), 'tip visibility comes from .is-open only');
    assert.ok(/\.curriculum-modal \.modal-context \{[^}]*white-space: normal;[^}]*overflow: visible;[^}]*text-overflow: clip;/.test(css), 'modal subtitle wraps, never clipped');
    console.log('PASS: shared ⓘ tooltip (mouseenter / keyboard focus only, delayed mouseleave, blur, Escape) and modal initial focus on the container');
})().catch(error => { console.error(error); process.exit(1); });
