'use strict';
// Code columns: every table, list and dialog that shows a subject, outcome, CLO or program code uses the ONE shared class
// .csms-code-cell (css/csms-components.css), the look of the Subjects Code column. Static; no browser. Run: node tests/code-column-static.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// 1. One shared rule, matching the Subjects Code cell (bold, code blue, no wrap); links underline only on hover / focus.
const css = read('css/csms-components.css');
ok(/\.csms-code-cell \{ font-weight: 700; color: var\(--csms-code-blue, #2163c5\); letter-spacing: normal; white-space: nowrap; \}/.test(css), 'shared .csms-code-cell rule');
ok(/a\.csms-code-cell:hover \{ text-decoration: underline; \}/.test(css) && /a\.csms-code-cell:focus-visible/.test(css), 'link hover and focus');
const assets = 'modules/curriculum/assets';
const copies = fs.readdirSync(path.join(__dirname, '..', assets)).filter(f => f.endsWith('.css') && /\.csms-code-cell\s*[{,]/.test(read(assets + '/' + f)));
ok(copies.length === 0, 'no page stylesheet redefines .csms-code-cell: ' + copies.join(', '));

// 2. Each page's code cells carry the class. [file, markup that must be present]
const A = assets + '/';
const expected = require('./code-column-pages.json');
for (const [file, needles] of expected) {
  const src = read(file);
  for (const needle of needles) ok(src.includes(needle), `${file}: ${needle}`);
  // No code value left on the old thin style (a code-styled cell that holds a name, e.g. an elective group name, is not a code).
  ok(!/<td class="csms-ctable__code">(?:'\s*\+\s*|\$\{)\s*(?:esc|escape|ui\.escapeHtml)\([a-z.?]*_code\b/.test(src), `${file}: no code in <td class="csms-ctable__code"> without the shared class`);
}
console.log(`PASS: ${n} code-column checks (${expected.length} files use the shared .csms-code-cell).`);
