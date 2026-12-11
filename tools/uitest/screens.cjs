'use strict';
// Logged-in UI check: drives headless Edge over the DevTools protocol (no extra packages),
// signs in through the real sign-in form, screenshots each URL at 1440 and 390 px and
// records console errors, exceptions and failed requests in report.json.
// Credentials come from the environment (UITEST_USER / UITEST_PASS), never from argv or output.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const arg = (name, fallback) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const base = arg('base', 'http://127.0.0.1:8090/sms-csms');
const role = arg('role', 'admin');
const out = path.resolve(arg('out', '.'));
const urls = arg('urls', '/dashboard/dashboard.php').split(',').filter(Boolean);
const widths = arg('widths', '1440,390').split(',').map(Number);
const idle = arg('idle', '');
const port = Number(arg('cdp-port', '9340'));
const viewportHeight = Number(arg('height', '0')); // 0 = 900 (844 on phones)
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const user = process.env.UITEST_USER;
  const pass = process.env.UITEST_PASS;
  if (!user || !pass) throw new Error('UITEST_USER and UITEST_PASS must be set.');
  fs.mkdirSync(out, { recursive: true });
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'csms-uitest-edge-'));
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,900', 'about:blank']);
  const report = { role, base, pages: [], login: null, idle: null, failures: [] };
  try {
    let target;
    for (let i = 0; i < 60 && !target; i++) {
      await sleep(250);
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch {}
    }
    if (!target) throw new Error('Edge did not start.');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let seq = 0;
    const pending = new Map();
    let issues = [];
    let loadResolve = null;
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || { error: m.error }); pending.delete(m.id); return; }
      const p = m.params || {};
      if (m.method === 'Page.loadEventFired' && loadResolve) { loadResolve(); loadResolve = null; }
      if (m.method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'assert')) {
        issues.push({ kind: 'console', text: p.args.map(a => a.value ?? a.description ?? '').join(' ') });
      }
      if (m.method === 'Runtime.exceptionThrown') {
        issues.push({ kind: 'exception', text: p.exceptionDetails.exception?.description || p.exceptionDetails.text });
      }
      if (m.method === 'Log.entryAdded' && p.entry.level === 'error') {
        issues.push({ kind: 'log', text: `${p.entry.text} ${p.entry.url || ''}`.trim() });
      }
      if (m.method === 'Network.responseReceived' && p.response.status >= 400) {
        issues.push({ kind: 'http', text: `${p.response.status} ${p.response.url}` });
      }
      if (m.method === 'Network.loadingFailed' && !p.canceled) {
        issues.push({ kind: 'network', text: `${p.errorText} (${p.type})` });
      }
    };
    const send = (method, params = {}) => new Promise(r => { pending.set(++seq, r); ws.send(JSON.stringify({ id: seq, method, params })); });
    const evaluate = expr => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }).then(r => r.result?.value);
    const navigate = async url => {
      const loaded = new Promise(r => { loadResolve = r; });
      await send('Page.navigate', { url });
      await Promise.race([loaded, sleep(15000)]);
    };
    // Charts animate; screenshots must show final bars, not a frame of the animation.
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const setWidth = w => send('Emulation.setDeviceMetricsOverride', { width: w, height: viewportHeight || (w < 600 ? 844 : 900), deviceScaleFactor: 1, mobile: w < 600 });
    const shot = async file => {
      const metrics = await send('Page.getLayoutMetrics');
      const size = metrics.cssContentSize || metrics.contentSize;
      const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: size.width, height: Math.min(size.height, 12000), scale: 1 } });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    };
    // Viewport only: fixed dialogs are not reliable in a beyond-viewport capture.
    const shotView = async file => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); };
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await send(`${domain}.enable`);

    // Sidebar check, run on every visited page: a real mouse click on the burger must flip the
    // sidebar's collapsed state, and a second click must restore it. Pages without a burger
    // and sidebar are reported as "n/a"; a page with only one of them fails.
    const sidebarState = () => evaluate(`(() => { const s = document.getElementById('sidebar'); return s ? s.classList.contains('collapsed') : null; })()`);
    const clickBurger = async () => {
      const spot = await evaluate(`(() => {
        const b = document.getElementById('hamburgerBtn'); b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, hitIsBurger: !!hit && (hit === b || b.contains(hit)), hit: hit ? (hit.id || hit.className || hit.tagName) : null };
      })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
      }
      await sleep(400);
      return spot;
    };
    async function sidebarCheck() {
      const has = await evaluate(`({ burger: !!document.getElementById('hamburgerBtn'), sidebar: !!document.getElementById('sidebar') })`);
      if (!has.burger && !has.sidebar) return { status: 'n/a' };
      if (!has.burger || !has.sidebar) return { status: 'fail', reason: `missing ${has.burger ? 'sidebar' : 'burger'}` };
      const start = await sidebarState();
      const first = await clickBurger();
      const afterFirst = await sidebarState();
      // Step 2: click the burger again. On narrow screens the open sidebar covers the burger (on
      // every page, by design); closing then means tapping the dimmed area outside the sidebar.
      const burgerReachable = await evaluate(`(() => { const b = document.getElementById('hamburgerBtn'); const r = b.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (h === b || b.contains(h)); })()`);
      let closedVia = 'burger', second = { hitIsBurger: true };
      if (burgerReachable) {
        second = await clickBurger();
      } else {
        closedVia = 'overlay';
        const spot = await evaluate(`(() => { const x = window.innerWidth - 8, y = Math.round(window.innerHeight / 2); const h = document.elementFromPoint(x, y); return { x, y, hit: h ? (h.id || h.className || h.tagName) : null }; })()`);
        second = { hitIsBurger: false, hit: spot.hit };
        if (spot.hit === 'sidebar-overlay' || spot.hit === 'sidebarOverlay') {
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
            await send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
          }
          await sleep(400);
        }
      }
      const afterSecond = await sidebarState();
      const result = { status: 'pass', start, afterFirst, afterSecond, firstHitIsBurger: first.hitIsBurger, closedVia };
      if (!first.hitIsBurger) { result.status = 'fail'; result.reason = `first click landed on ${first.hit}, not the burger`; }
      else if (afterFirst === start) { result.status = 'fail'; result.reason = 'first click did not change the sidebar state'; }
      else if (afterSecond !== start) { result.status = 'fail'; result.reason = closedVia === 'burger' ? 'second click did not restore the sidebar state' : `burger covered and the overlay click (${second.hit}) did not restore the sidebar state`; }
      return result;
    }

    // Sign in through the real form.
    await setWidth(1440);
    await navigate(`${base}/auth/signin.php`);
    await evaluate(`new Promise(r => { const t = setInterval(() => { if (document.getElementById('username')) { clearInterval(t); r(true); } }, 100); })`);
    for (const [id, value] of [['username', user], ['password', pass]]) {
      await evaluate(`document.getElementById('${id}').focus(); true`);
      await send('Input.insertText', { text: value });
    }
    const loginNav = new Promise(r => { loadResolve = r; });
    await evaluate(`document.getElementById('btnSignin').click(); true`);
    await Promise.race([loginNav, sleep(15000)]);
    const landed = await evaluate('location.pathname');
    report.login = { ok: !/signin\.php$/.test(landed), landed, issues };
    issues = [];
    if (!report.login.ok) throw new Error(`Login failed for role ${role}; still on ${landed}.`);

    for (const url of arg('probe', '') === 'ctxfirst' ? [] : urls) { // ctxfirst measures each page's first load itself
      for (const width of widths) {
        issues = [];
        await setWidth(width);
        await navigate(base + url);
        await sleep(1500); // charts and fonts settle
        const finalPath = await evaluate('location.pathname + location.search');
        const name = `${role}-${url.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '')}-${width}.png`;
        if (!['superdash', 'rerender', 'staffheader', 'faculty', 'sidebaractive', 'ctxfirst', 'subjectmerge', 'ctxreset'].includes(arg('probe', ''))) await shot(path.join(out, name)); // superdash: DOM checks only, no screenshots
        const overflow = await evaluate('document.documentElement.scrollWidth > window.innerWidth');
        const contentOverflow = await evaluate('(() => { const c = document.querySelector("main.content, .main .content"); return c ? c.scrollWidth - c.clientWidth : 0; })()');
        const sidebar = await sidebarCheck();
        if (sidebar.status === 'fail') report.failures.push(`${role} ${url} @${width}: sidebar burger — ${sidebar.reason}`);
        report.pages.push({ url, width, finalPath, screenshot: name, horizontalOverflow: overflow, contentOverflow, sidebar, issues });
      }
    }

    // ---- Context picker helpers (Program / Curriculum / Version) ----
    const pickerState = () => evaluate('(() => { const u = document.querySelector(".csms-ctx"); if (!u) return null; const f = [...u.querySelectorAll(".csms-ctx-field")]; const r = u.querySelector(".csms-ctx-reset"); const h = u.querySelector(".csms-ctx-hint"); const rect = u.getBoundingClientRect(); const root = u.closest(".csms-ctx-root"); const rr = root.getBoundingClientRect(); return { values: f.map(x => x.querySelector(".csms-ctx-value").textContent), titles: f.map(x => x.querySelector(".csms-ctx-trigger").title), disabled: f.map(x => x.querySelector(".csms-ctx-trigger").disabled), openPanel: f.findIndex(x => !x.querySelector(".csms-ctx-panel").hidden), resetVisible: !!r && !r.hidden, hintVisible: !!h && !h.hidden, hintText: h ? h.textContent : "", rowH: Math.round(rect.height), left: Math.round(rect.left), fieldW: f.map(x => Math.round(x.getBoundingClientRect().width)), fieldH: f.map(x => Math.round(x.querySelector(".csms-ctx-trigger").getBoundingClientRect().height)), search: location.search, path: location.pathname.split("/").pop() }; })()');
    const openField = async index => { await evaluate('document.querySelectorAll(".csms-ctx-trigger")[' + index + '].click(); true'); await sleep(700); };
    const clickOption = prefer => evaluate('((prefer) => { const p = [...document.querySelectorAll(".csms-ctx-panel")].find(x => !x.hidden); if (!p) return null; const opts = [...p.querySelectorAll("[role=option]")]; const o = opts.find(x => prefer && x.textContent.includes(prefer)) || opts.find(x => !x.classList.contains("is-recent")) || opts[0]; if (!o) return null; const t = o.textContent; o.click(); return t; })(' + JSON.stringify(prefer || '') + ')');
    const panelText = () => evaluate('(() => { const p = [...document.querySelectorAll(".csms-ctx-panel")].find(x => !x.hidden); return p ? { text: p.innerText.slice(0, 600), options: p.querySelectorAll("[role=option]").length, groups: [...p.querySelectorAll(".csms-ctx-group")].map(g => g.textContent) } : null; })()');
    // Choose a program by typing in the open Program panel, then follow the chain: levels with one option pick themselves,
    // otherwise the next panel is open and gets the preferred option (comma list: curriculum text, version text).
    async function choosePath(programText, prefer) {
      const prefers = (prefer || '').split(',');
      await openField(0);
      await evaluate('(() => { const s = document.querySelector(".csms-ctx-panel:not([hidden]) .csms-ctx-search"); s.focus(); return true; })()');
      await send('Input.insertText', { text: programText });
      await sleep(900);
      const picked = [await clickOption('')];
      for (let step = 0; step < 3; step++) {
        await sleep(1300);
        const s = await pickerState();
        if (!s.hintVisible) break;
        if (s.openPanel < 0) break;
        picked.push(await clickOption(prefers[step] || ''));
      }
      await sleep(1500);
      return picked;
    }
    async function runChosenFlow(url, programText, prefer, isNav) { return null; }

    if (arg('ctxnav', '') === '1') {
      // Shared working context across pages: choose on the FIRST url, then open each following url bare (like a sidebar
      // click) and record whether the context arrived; then reload (F5) on the last page.
      const program = arg('program', 'UITEST-PA');
      const prefer = arg('prefer', '');
      const stored = () => evaluate('(() => { const o = {}; for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); if (/csms/i.test(k)) o[k] = sessionStorage.getItem(k); } return o; })()');
      report.ctxnav = { steps: [] };
      await setWidth(widths[0]);
      await navigate(base + urls[0]);
      await sleep(1800);
      report.ctxnav.picked = await choosePath(program, prefer);
      report.ctxnav.chosenOn = { url: urls[0], state: await pickerState(), storage: await stored() };
      for (const url of urls.slice(1)) {
        issues = [];
        await navigate(base + url);
        await sleep(3500);
        report.ctxnav.steps.push({ url, state: await pickerState(), storage: await stored(), issues: issues.length });
      }
      await send('Page.reload');
      await sleep(3500);
      report.ctxnav.afterReload = { state: await pickerState(), storage: await stored() };
    }

    if (arg('ctxflow', '') === '1') {
      // The picker on each page in --urls: look, open a panel, choose a program through the real UI (auto-open and
      // auto-pick), reload from the address, then Reset. --program=UITEST-PA, --prefer="curriculumText,versionText".
      const program = arg('program', 'UITEST-PA');
      const prefer = arg('prefer', '');
      report.ctxflow = {};
      for (const url of urls) {
        issues = [];
        const o = {};
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(2200);
        o.initial = await pickerState();
        if (!o.initial) { report.ctxflow[url] = { noPicker: true }; continue; }
        await shot(path.join(out, role + '-picker-' + url.split('/').pop().replace('.php', '') + '-initial-' + widths[0] + '.png'));
        await openField(0);
        o.programPanel = await panelText();
        await shot(path.join(out, role + '-picker-' + url.split('/').pop().replace('.php', '') + '-open-' + widths[0] + '.png'));
        await evaluate('document.querySelector(".csms-ctx-trigger").click(); true');
        o.picked = await choosePath(program, prefer);
        o.complete = await pickerState();
        await shot(path.join(out, role + '-picker-' + url.split('/').pop().replace('.php', '') + '-chosen-' + widths[0] + '.png'));
        if (/version_id=/.test(o.complete.search)) {
          await navigate(base + url.split('?')[0] + o.complete.search);
          await sleep(3000);
          o.reloadFromUrl = await pickerState();
        }
        await evaluate('(() => { const b = document.querySelector(".csms-ctx-reset"); if (b) b.click(); return !!b; })()');
        await sleep(900);
        o.afterReset = await pickerState();
        o.issues = issues;
        report.ctxflow[url] = o;
      }
    }

    // Scenario fixture ids (created by tools/uitest/seed-fixtures.php); not secrets. Never reads passwords.
    const fx = {};
    try {
      for (const line of fs.readFileSync(path.join(__dirname, '..', '..', '.env.uitest'), 'utf8').split(/\r?\n/)) {
        const m = /^UITEST_FX_([A-Z]+)=(\d+)$/.exec(line);
        if (m) fx[m[1]] = m[2];
      }
    } catch (_) { /* no env file */ }
    if (arg('ctxscenario', '') === '1') {
      if (!fx.PA) throw new Error('Scenario fixtures missing: run tools/uitest/setup-db.ps1.');
      // The shared working context end to end (UI_Decisions D2 / working-context rules). Starts with an empty session.
      const P = '/modules/curriculum/pages/';
      const pages = { mapping: P + 'subject_mapping.php', prereq: P + 'prerequisite_configuration.php', electives: P + 'electives_manager.php',
        export: P + 'curriculum_export.php', weighting: P + 'grade_weighting_setup.php' };
      const clickOptionExcluding = text => evaluate('((text) => { const p = [...document.querySelectorAll(".csms-ctx-panel")].find(x => !x.hidden); if (!p) return null; const o = [...p.querySelectorAll("[role=option]")].find(x => !x.classList.contains("is-recent") && !x.textContent.includes(text)); if (!o) return null; const t = o.textContent; o.click(); return t; })(' + JSON.stringify(text) + ')');
      const visit = async (key, query, shotName, settle) => {
        issues = [];
        await navigate(base + pages[key] + (query || ''));
        await sleep(settle || 3500);   // pages with their own link handling wait about 4 s before falling back
        if (shotName) await shot(path.join(out, role + '-ctx-' + shotName + '-' + widths[0] + '.png'));
        return { page: key, state: await pickerState(), issues: issues.length, forbidden: issues.some(i => i.kind === 'http' && String(i.text).startsWith('403') && String(i.text).includes(pages[key])) };
      };
      report.ctxscenario = [];
      // A step that throws is recorded (with its error) and fails the run; it can never silently disappear.
      const failStep = arg('fail-step', '');   // self-test: --fail-step=I makes that step throw
      const step = async (name, fn) => {
        try {
          if (failStep && name.startsWith(failStep + '.')) throw new Error('injected failure for the self-test');
          report.ctxscenario.push(Object.assign({ name }, await fn()));
        } catch (error) {
          report.ctxscenario.push({ name, error: String(error && error.message || error) });
          report.failures.push('scenario step "' + name + '" threw: ' + String(error && error.message || error));
        }
      };
      await setWidth(widths[0]);
      await navigate(base + '/dashboard/dashboard.php');
      await sleep(800);
      const api = base + '/modules/curriculum/http/working_context_actions.php';
      const post = (fields, withToken) => evaluate('((api, fields, withToken) => { const s = document.querySelector("script[src*=\\"curriculum-context.js\\"]"); const b = new URLSearchParams(fields); if (withToken && s) b.set("_csrf_token", s.dataset.csrfToken); return fetch(api, { method: "POST", body: b, credentials: "same-origin" }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) })); })(' + JSON.stringify(api) + ',' + JSON.stringify(fields) + ',' + JSON.stringify(withToken) + ')');
      const get = query => evaluate('fetch(' + JSON.stringify(api + query) + ', { credentials: "same-origin" }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }))');
      const scenarioModule = 'subject_mapping';
      await navigate(base + pages.mapping);
      await sleep(1500);
      await post({ action: 'save', module: scenarioModule, clear: '1' }, true);
      await navigate(base + '/dashboard/dashboard.php');
      await sleep(500);
      await evaluate('sessionStorage.clear(); true');
      await step('A. Subject Mapping after a Reset: nothing is picked', async () => {
        const r = await visit('mapping', '', 'A-default');
        r.rule = (await get('?action=read&module=' + scenarioModule)).body.rule;
        return r;
      });
      await step('B. choose UITEST-PA / UITEST-CA / UITEST-A on Subject Mapping', async () => { const picked = await choosePath('UITEST-PA', 'UITEST-CA,UITEST-A'); await shot(path.join(out, role + '-ctx-B-chosen-' + widths[0] + '.png')); return { picked, state: await pickerState() }; });
      await step('C1. open Pre-requisite', () => visit('prereq', '', 'C1-prereq'));
      await step('C2. open Electives', () => visit('electives', '', 'C2-electives'));
      await step('D1. on Electives choose another version', async () => {
        await openField(2);
        const panel = await panelText();
        const picked = await clickOption('UITEST-B');
        await sleep(2200);
        await shot(path.join(out, role + '-ctx-D1-changed-' + widths[0] + '.png'));
        return { panel: panel && panel.text.replace(/\s+/g, ' ').slice(0, 160), picked, state: await pickerState() };
      });
      await step('D2. open Subject Mapping', () => visit('mapping', '', 'D2-mapping'));
      await step('D3. open Export', () => visit('export', '', 'D3-export'));
      await step('E1. link with other ids (UITEST-PB) on Export', () => visit('export', `?program_id=${fx.PB}&curriculum_id=${fx.CB}&version_id=${fx.VD}`, 'E1-link'));
      await step('E2. then Grade Weighting follows it', () => visit('weighting', '', 'E2-weighting'));
      await step('F1. invalid link on Export (missing version) falls back to saved', () => visit('export', `?program_id=${fx.PA}&curriculum_id=${fx.CA}&version_id=99999`, 'F1-invalid-export'));
      await step('F2. invalid link on Pre-requisite falls back to saved', () => visit('prereq', `?program_id=${fx.PA}&curriculum_id=${fx.CA}&version_id=99999`, 'F2-invalid-prereq', 8000));
      await step('F3. invalid link on Subject Mapping falls back to saved', () => visit('mapping', `?program_id=${fx.PA}&curriculum_id=${fx.CA}&version_id=99999`, 'F3-invalid-mapping', 8000));
      await step('G. reload (F5) on Subject Mapping', async () => { await send('Page.reload'); await sleep(8000); return { state: await pickerState() }; });
      await step('H. endpoint guards', async () => ({ guards: {
        saveWithoutCsrf: (await post({ action: 'save', module: scenarioModule, program_id: fx.PB, curriculum_id: fx.CB, version_id: fx.VD }, false)).status,
        readByPost: (await post({ action: 'read', module: scenarioModule }, true)).status,
        saveMismatchedChain: (await post({ action: 'save', module: scenarioModule, program_id: fx.PA, curriculum_id: fx.CB, version_id: fx.VD }, true)).status,
        unknownModule: (await get('?action=read&module=nope')).status,
        saveGet: (await get('?action=save&module=' + scenarioModule)).status,
      } }));
      await step('I. sign out, sign in on an empty session', async () => {
        const logout = await evaluate('((u) => { const t = document.querySelector("script[src*=\\"curriculum-context.js\\"]").dataset.csrfToken; return fetch(u, { method: "POST", body: new URLSearchParams({ action: "logout", _csrf_token: t }), credentials: "same-origin" }).then(r => ({ status: r.status })); })(' + JSON.stringify(base + '/shared/auth_actions.php') + ')');
        const anonymous = await get('?action=read&module=' + scenarioModule);
        await evaluate('sessionStorage.clear(); true');
        await navigate(base + '/auth/signin.php');
        await evaluate(`new Promise(r => { const t = setInterval(() => { if (document.getElementById('username')) { clearInterval(t); r(true); } }, 100); })`);
        for (const [id, value] of [['username', user], ['password', pass]]) {
          await evaluate(`document.getElementById('${id}').focus(); true`);
          await send('Input.insertText', { text: value });
        }
        const back = new Promise(r => { loadResolve = r; });
        await evaluate(`document.getElementById('btnSignin').click(); true`);
        await Promise.race([back, sleep(15000)]);
        const r = await visit('mapping', '', 'I-after-signin', 5000);
        r.logoutStatus = logout.status;
        r.anonymousRead = anonymous.status;
        await openField(0);
        const opened = await panelText();
        r.recentGroups = opened ? opened.groups : null;   // null means the panel did not open: the check below fails, the step still reports
        return r;
      });
    }

    // Academic Strand/Course Assignment (DOM checks only, no screenshots, read only). Every role: the tabs, the access chip, which
    // buttons sit in the tab row, the program's flat table with "Used in", the catalog's tabs / filters / pagination, the subject dialog
    // opened from a row, no Subjects link in the sidebar and the old Subjects URL redirect. Program: --program=<id>.
    if (arg('probe', '') === 'subjectmerge') {
      // Read only: one view (program list, Unassigned subjects, one program), spacing against Offering History and Academic Programs.
      const P = `${base}/modules/curriculum/pages/program_centric_assignment.php`, pid = arg('program', '');
      const waitFor = async (expr, ms = 12000) => { for (let t = 0; t < ms; t += 200) { if (await evaluate(`(() => { try { return !!(${expr}); } catch (e) { return false; } })()`)) return true; await sleep(200); } return false; };
      // [left gutter, right gutter, header-to-first-block gap].
      const spacing = first => `(() => { const m = document.querySelector('main.content'), h = m.querySelector(':scope > .page-title-bar'), e = document.querySelector('${first}'); if (!h || !e) return location.pathname.split('/').pop(); const c = m.getBoundingClientRect(), b = e.getBoundingClientRect(); return [Math.round(b.left - c.left), Math.round(c.right - b.right), Math.round(b.top - h.getBoundingClientRect().bottom)]; })()`;
      const between = (a, b) => `Math.round(document.querySelector('${b}').getBoundingClientRect().top - document.querySelector('${a}').getBoundingClientRect().bottom)`;
      const pick = async (id, value) => { await evaluate(`(() => { const s = document.getElementById('${id}'); s.value = '${value}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`); await sleep(1300); };
      const type = async (id, value) => { await evaluate(`(() => { const s = document.getElementById('${id}'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`); await sleep(1500); };
      const buttons = `[...new Set([...document.querySelectorAll('main.content button.primary-action-button, main.content .assignment-actions button.button-muted, main.content [data-assign]')].filter(b => b.offsetParent).map(b => b.textContent.trim()))]`;
      const sideways = `document.documentElement.scrollWidth > document.documentElement.clientWidth`;
      const r = report.subjectMerge = { role };
      await setWidth(1440);
      const click = async sel => { await evaluate(`(() => { const e = document.querySelector('${sel}'); if (!e) return false; e.click(); return true; })()`); await sleep(1800); };
      const view = () => evaluate(`({ url: location.search, view: document.getElementById('programAssignmentWorkspace').dataset.view, q: document.getElementById('subjectFind').value, level: document.getElementById('cardLevel').value, cards: document.querySelectorAll('#cardGroups a.csms-program-card').length, scroll: Math.round(scrollY), back: document.getElementById('backLabel')?.textContent, heading: document.getElementById('programHeading')?.textContent })`);
      const api = path => evaluate(`fetch('../http/${path}', { credentials: 'same-origin' }).then(r => r.json()).then(j => j.data || j)`);
      await navigate(P); await waitFor(`document.querySelector('a.csms-program-card')`);
      const cards = (await api('subject_actions.php?action=program_cards&per_page=100')).programs;
      const shs = cards.find(c => c.level === 'shs'), empty = cards.find(c => !Number(c.assigned_count));
      r.list = await evaluate(`({ counts: document.querySelectorAll('main .csms-ctx-row__count').length, space: ${spacing('#cardsView .csms-filter-row')}, toContent: ${between('#cardsView .csms-filter-row', '#programList')}, sideways: ${sideways} })`);
      // Scroll position on the full list: in-page back, browser back, and a refresh.
      await evaluate('scrollTo(0, 700); true'); await sleep(600);
      r.scrollSaved = (await view()).scroll;
      const last = 'document.querySelectorAll("#cardGroups a.csms-program-card")';
      const openVisible = async () => { await evaluate('(() => { const a = [...' + last + '].find(x => x.getBoundingClientRect().top > 100); a.click(); return true; })()'); await sleep(2000); };
      await openVisible(); await click('#backToList'); r.scrollInPageBack = (await view()).scroll;
      await openVisible(); await evaluate('history.back(); true'); await sleep(2000); r.scrollBrowserBack = (await view()).scroll;
      await navigate(await evaluate('location.href')); await sleep(3000); r.scrollRefresh = (await view()).scroll;
      await evaluate('scrollTo(0, 0); true'); await sleep(500);
      // Filtered list, scrolled, open a card, then the in-page back button.
      await pick('cardLevel', 'college'); await type('subjectFind', 'bs');
      await evaluate('scrollTo(0, 400); true'); await sleep(500);
      r.before = await view();
      await evaluate(`(() => { const a = [...document.querySelectorAll('#cardGroups a.csms-program-card')].find(x => x.dataset.program === '${pid}') || document.querySelector('#cardGroups a.csms-program-card'); a.click(); return true; })()`); await sleep(2000);
      r.opened = await view();
      await click('#backToList'); r.inPageBack = await view();
      await evaluate('history.forward(); true'); await sleep(2000); r.forward = await view();
      await navigate(await evaluate('location.href')); await sleep(2500); r.refreshProgram = await view();
      await click('#backToList'); r.backAfterRefresh = await view();
      await navigate(await evaluate('location.href')); await sleep(2500); r.refreshList = await view();
      // A direct link (no list entry before it): back uses the saved filter.
      await navigate(`${P}?program_id=${pid}`); await waitFor(`document.querySelector('#programSubjectRows tr[data-row]')`);
      r.direct = await view();
      r.program = await evaluate(`({ totals: document.getElementById('programTotals').textContent, counts: document.querySelectorAll('main .csms-ctx-row__count').length, heads: [...document.querySelectorAll('#programSubjectPanel th')].map(t => t.textContent), cells: [...document.querySelectorAll('#programSubjectRows tr')].slice(0, 10).map(t => t.cells[3].textContent).join(','), align: getComputedStyle(document.querySelector('#programSubjectRows td:nth-child(4)')).textAlign, options: [...document.getElementById('usedFilter').options].map(o => o.textContent).slice(-2), sideways: ${sideways} })`);
      // The first locked and the first editable subject of the program: the dialog's footer buttons.
      const rows = (await api(`program_assignment_actions.php?action=program_subjects&program_id=${pid}&per_page=50`)).subjects;
      const found = {};
      for (const row of rows) { const sub = (await api(`subject_actions.php?action=get&id=${row.subject_id}`)).subject; const k = sub.editable === false ? 'locked' : 'editable'; if (!found[k]) found[k] = row.subject_code; if (found.locked && found.editable) break; }
      for (const [kind, code] of Object.entries(found)) {
        await type('assignmentSearch', code);
        await click('#programSubjectRows tr[data-row]');
        r['dialog_' + kind] = await evaluate(`({ code: document.getElementById('subjectDialogTitle').textContent, buttons: [...document.querySelectorAll('#subjectDialogFooter button')].map(b => b.textContent.trim() + (b.disabled ? ' (disabled: ' + (b.parentElement.title || '').slice(0, 40) + ')' : '')), usedIn: document.querySelectorAll('.subject-used-table tbody tr').length })`);
        await click('#subjectDialogX');
      }
      await click('#backToList'); r.directBack = await view();
      for (const [name, card] of [['strand', shs], ['emptyProgram', empty]]) {
        if (!card) { r[name] = 'none'; continue; }
        await navigate(`${P}?program=${card.id}`); await sleep(2500);
        r[name] = await evaluate(`({ code: document.getElementById('programHeading').textContent.split(' ')[0], back: document.getElementById('backLabel').textContent, toolbar: !document.getElementById('assignmentFilters').hidden, table: !document.getElementById('programSubjectPanel').hidden, empty: document.getElementById('programEmpty').hidden ? null : document.getElementById('programEmpty').innerText.replace(/\\s+/g, ' '), sideways: ${sideways} })`);
      }
      if (empty && role === 'staff') {
        await click('#programEmpty [data-empty-action="assignButton"]');
        r.emptyAssign = await evaluate(`!document.getElementById('assignModal').hidden`);
        await click('#assignModal .modal-close-button');
        await click('#programEmpty [data-empty-action="newSubjectButton"]');
        r.emptyNew = await evaluate(`!document.getElementById('subjectDialog').hidden && document.getElementById('subjectDialogContext').textContent`);
      }
      r.issues = issues;
    }

    // The old review-panel flow drove the retired Curricula page; the Builder probe (-Probe builder -BuilderFlow) covers review dialogs.
    if (arg('probe', '') === 'nav') {
      // Sidebar sections, links and the active link per page, plus the in-module view links.
      report.navProbe = {};
      for (const url of urls) {
        for (const width of widths) {
          await setWidth(width);
          await navigate(base + url);
          await sleep(2500);
          if (width < 700) { await evaluate(`(() => { const b = document.querySelector('.menu-toggle, #menuToggle, .burger, [aria-controls="sidebar"]'); if (b) b.click(); return true; })()`); await sleep(500); }
          report.navProbe[url.split('/').pop() + '@' + width] = await evaluate(`(() => ({
            path: location.pathname.split('/').pop(), title: (document.querySelector('h1') || {}).textContent.trim().slice(0, 50),
            sections: [...document.querySelectorAll('.sidebar-nav .brand-title')].map(e => e.textContent.trim()),
            links: [...document.querySelectorAll('.sidebar-nav a.sidebar-item')].map(a => a.textContent.trim().replace(/\s+/g, ' ')),
            active: [...document.querySelectorAll('.sidebar-nav a.sidebar-item.active')].map(a => a.textContent.trim().replace(/\s+/g, ' ')),
            dropdowns: document.querySelectorAll('.sidebar-nav [data-sidebar-menu-toggle], .sidebar-nav .sidebar-builder-submenu').length,
            views: [...document.querySelectorAll('.module-views a')].map(a => a.textContent.trim() + (a.classList.contains('is-active') ? '*' : '')),
            overflow: document.documentElement.scrollWidth > innerWidth
          }))()`);
          if (url.includes('subject_history_view') || url.includes('validate_curriculum') || url === urls[0]) await shotView(path.join(out, `${role}-nav-${url.split('/').pop().replace(/[^a-z0-9]+/gi, '_')}-${width}.png`));
        }
      }
    }

    if (arg('probe', '') === 'runa') {
      // Run A consistency: computed styles per page (compared with Subject Mapping by the caller), double-X check, console issues, one viewport screenshot.
      report.runa = {};
      for (const url of urls) {
        for (const width of widths) {
          await setWidth(width);
          issues = [];
          await navigate(base + url);
          await sleep(2500);
          const name = url.split('/').pop().split('?')[0];
          report.runa[name + '@' + width] = await evaluate(`(() => {
            const cs = (el, props) => el ? Object.fromEntries(props.map(p => [p, getComputedStyle(el)[p]])) : null;
            const tab = document.querySelector('.module-views a.is-active, .csms-tabs [aria-selected="true"], .builder-tabs [aria-selected="true"]');
            const sel = document.querySelector('.csms-select, #historyProgram, #weightingProgramSearch');
            const th = document.querySelector('.csms-ctable thead th, .domain-table thead th');
            const td = document.querySelector('.csms-ctable tbody td, .domain-table tbody td');
            const code = document.querySelector('.csms-ctable__code, strong.csms-ctable__code');
            const searches = [...document.querySelectorAll('input[type="search"]')].filter(i => i.offsetParent);
            return {
              title: (document.querySelector('h1') || {}).textContent.trim().slice(0, 50),
              tab: cs(tab, ['fontSize', 'fontWeight', 'color', 'borderBottomColor', 'minHeight']),
              select: cs(sel, ['height', 'paddingRight', 'backgroundPosition', 'fontSize', 'borderRadius']),
              th: cs(th, ['fontSize', 'fontWeight', 'paddingTop', 'paddingLeft', 'backgroundColor']),
              td: cs(td, ['fontSize', 'paddingTop', 'paddingLeft', 'color']),
              code: cs(code, ['color']),
              nativeCancelShown: searches.filter(i => getComputedStyle(i, '::-webkit-search-cancel-button').display !== 'none' && i.closest('.record-autocomplete')).length,
              viewSwitcherDark: !!document.querySelector('.module-views a.is-active') && getComputedStyle(document.querySelector('.module-views a.is-active')).backgroundColor,
              infoTips: document.querySelectorAll('.csms-info').length,
              banners: document.querySelectorAll('.curriculum-notice, .history-state-notice, .equivalency-authority-notice').length,
              overflow: document.documentElement.scrollWidth > innerWidth
            };
          })()`);
          report.runa[name + '@' + width].issues = issues.slice();
          await shotView(path.join(out, `${role}-runa-${name.replace(/[^a-z0-9]+/gi, '_')}-${width}.png`));
          // Row-click dialog check (Equivalency records): open the first row, report horizontal overflow, capture it.
          if (name === 'equivalency_records.php') {
            await evaluate(`document.querySelector('#equivalencyRows [data-row]')?.click()`); await sleep(500);
            report.runa[name + '@' + width].dialog = await evaluate(`(() => { const d = document.querySelector('#equivalencyDetailsModal .modal-dialog'); const b = document.querySelector('#equivalencyDetailsModal .confirmation-body'); return d ? { open: !document.getElementById('equivalencyDetailsModal').hidden, hScroll: d.scrollWidth > d.clientWidth || b.scrollWidth > b.clientWidth, bodyPadding: getComputedStyle(b).paddingLeft, rows: document.querySelectorAll('#equivalencyDetails dt').length } : null; })()`);
            await shotView(path.join(out, `${role}-runa-dialog-equivalency.png`));
            await evaluate(`document.querySelector('#equivalencyDetailsModal [data-modal-close]')?.click()`); await sleep(300);
          }
          // Double-X check: fill the first visible autocomplete, show its clear button, capture the field.
          const box = await evaluate(`(() => { const i = [...document.querySelectorAll('.record-autocomplete input[type=search]')].find(e => e.offsetParent && !e.disabled); if (!i) return null; i.value = 'ab'; i.dispatchEvent(new Event('input', { bubbles: true })); const b = i.parentElement.querySelector('[data-autocomplete-clear]'); if (b) b.hidden = false; i.scrollIntoView({ block: 'center' }); const r = i.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
          if (box) { await sleep(300); const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, box.x + box.w - 160), y: Math.max(0, box.y - 6), width: 170, height: box.h + 12, scale: 3 } }); fs.writeFileSync(path.join(out, `${role}-runa-x-${name.replace(/[^a-z0-9]+/gi, '_')}.png`), Buffer.from(r.data, 'base64')); }

        }
      }
    }

    if (arg('probe', '') === 'sidebar') {
      // Sidebar measurements (D7): headings and their contrast, every label (lines, mid-word breaks), indents, active style.
      const collect = () => {
        const parse = c => { const m = c.match(/[\d.]+/g).map(Number); return m.slice(0, 3); };
        const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const ratio = (fg, bg) => { const a = lum(parse(fg)) + 0.05, b = lum(parse(bg)) + 0.05; return Math.round((Math.max(a, b) / Math.min(a, b)) * 100) / 100; };
        const side = document.getElementById('sidebar');
        const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; } return 'rgb(255, 255, 255)'; };
        const brokenWords = el => {
          const out = [];
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const text = n.textContent; const re = /\S+/g; let m;
            while ((m = re.exec(text))) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); const tops = new Set([...r.getClientRects()].map(x => Math.round(x.top))); if (tops.size > 1) out.push(m[0]); }
          }
          return out;
        };
        // Background actually seen behind an element: every translucent layer composited over the sidebar colour.
        const baseBg = parse(getComputedStyle(side).backgroundColor);
        const layerOf = e => { const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g); return m && (m.length < 4 || Number(m[3]) > 0) ? { rgb: m.slice(0, 3).map(Number), a: m.length < 4 ? 1 : Number(m[3]) } : null; };
        const effective = el => { const layers = []; for (let e = el; e && e !== side; e = e.parentElement) { const l = layerOf(e); if (l) layers.push(l); } let out = baseBg; for (const l of layers.reverse()) out = out.map((v, i) => Math.round(l.rgb[i] * l.a + v * (1 - l.a))); return 'rgb(' + out.join(', ') + ')'; };
        const radiusOf = el => { for (let e = el; e && e !== side; e = e.parentElement) { if (layerOf(e)) return getComputedStyle(e).borderRadius + ' on ' + (e === el ? 'item' : String(e.className).split(' ')[0]); } return '-'; };
        const headings = [...side.querySelectorAll('.brand-title')].map(el => { const cs = getComputedStyle(el); return { text: el.textContent.trim(), fs: cs.fontSize, fw: cs.fontWeight, color: cs.color, contrast: ratio(cs.color, bgOf(el)) }; });
        const items = [...side.querySelectorAll('.sidebar-item, .sidebar-submenu-item')].filter(el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0).map(el => {
          const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); const sub = el.classList.contains('sidebar-submenu-item');
          const label = el.querySelector('span:not(.sidebar-submenu-chevron)') || el; const tr = document.createRange(); tr.selectNodeContents(label); const rects = [...tr.getClientRects()].filter(x => x.width > 0); const lr = rects.length ? rects.reduce((a, b) => (b.left < a.left ? b : a)) : label.getBoundingClientRect(); const lcs = getComputedStyle(label); const lineTops = new Set(rects.map(x => Math.round(x.top)));
          const icon = el.querySelector('i:not(.sidebar-submenu-chevron)');
          const lines = lineTops.size;
          return { text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), sub, active: el.classList.contains('active'), fs: cs.fontSize, fw: cs.fontWeight, color: cs.color, bg: cs.backgroundColor, radius: cs.borderRadius, left: Math.round(r.left), iconLeft: icon ? Math.round(icon.getBoundingClientRect().left) : null, iconW: icon ? Math.round(icon.getBoundingClientRect().width) : null, iconFs: icon ? getComputedStyle(icon).fontSize : null, textLeft: Math.round(lr.left), w: Math.round(r.width), h: Math.round(r.height), lines, broken: brokenWords(label), effBg: effective(el), effRadius: radiusOf(el), contrast: ratio(cs.color, effective(el)) };
        });
        const burger = document.getElementById('hamburgerBtn');
        let burgerInfo = null;
        if (burger) { const r = burger.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); burgerInfo = { x: Math.round(r.left), y: Math.round(r.top), reachable: !!hit && (hit === burger || burger.contains(hit)), hit: hit ? (hit.id || String(hit.className).split(' ')[0] || hit.tagName) : null }; }
        const sr = side.getBoundingClientRect();
        return { headings, items, burger: burgerInfo, sidebar: { left: Math.round(sr.left), top: Math.round(sr.top), w: Math.round(sr.width), h: Math.round(sr.height), collapsed: side.classList.contains('collapsed') }, vw: innerWidth };
      };
      report.sidebarProbe = {};
      for (const url of urls) {
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(1500);
        // open every submenu group so their items can be measured
        await evaluate('(() => { document.querySelectorAll("#sidebar .sidebar-item.dropdown-trigger, #sidebar [data-sidebar-menu-toggle]").forEach(b => { if (b.getAttribute("aria-expanded") !== "true") b.click(); }); return true; })()');
        await sleep(700);
        report.sidebarProbe[url] = await evaluate('(' + collect.toString() + ')()');
        if (widths[0] <= 900) {
          await evaluate('(() => { const s = document.getElementById("sidebar"); if (s.classList.contains("collapsed")) document.getElementById("hamburgerBtn").click(); return true; })()');
          await sleep(600);
          report.sidebarProbe[url].open = await evaluate('(' + collect.toString() + ')()');
          await shot(path.join(out, role + '-sidebar-open-' + url.split('/').pop().replace('.php', '') + '-' + widths[0] + '.png'));
        }
      }
    }

    if (arg('probe', '') === 'context') {
      // Which pages have a Program / Curriculum / Version selector, what kind, and how tall is it?
      const collector = '(() => {' +
        'const hit = [...document.querySelectorAll("[class*=context], [class*=selectors], [class*=selector]")].filter(e => { const f = e.querySelectorAll("input:not([type=hidden]), select"); const r = e.getBoundingClientRect(); return f.length >= 2 && f.length <= 6 && r.height > 30 && r.width > 400 && !e.closest("dialog, .modal-dialog, [hidden]"); });' +
        'const top = hit.filter(e => !hit.some(o => o !== e && o.contains(e)));' +
        'return top.slice(0, 3).map(e => { const r = e.getBoundingClientRect(); const f = [...e.querySelectorAll("input:not([type=hidden]), select")]; return { tag: e.tagName.toLowerCase(), cls: String(e.className).split(" ").slice(0, 3).join("."), id: e.id, h: Math.round(r.height), w: Math.round(r.width), fields: f.map(x => x.tagName.toLowerCase() + (x.id ? "#" + x.id : "")), clearButtons: e.querySelectorAll("[data-autocomplete-clear], .record-autocomplete-clear").length, kind: e.querySelector(".record-autocomplete") ? "autocomplete" : "native-select" }; }); })()';
      report.contextProbe = {};
      for (const url of urls) {
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(2000);
        report.contextProbe[url] = await evaluate(collector);
      }
    }

    if (arg('probe', '') === 'headers') {
      // Page header probe: title element, its header container, subtitle and header actions, per page.
      const collector = '(() => {' +
        'const h = document.querySelector(".main .content h1, main h1, .main h1, h1"); if (!h) return { none: true };' +
        'const cs = e => getComputedStyle(e);' +
        'let box = h; while (box.parentElement && !/(title-bar|page-header|header|workspace-header|landing-header)/i.test(String(box.className)) && box.parentElement.tagName !== "MAIN" && !box.parentElement.classList.contains("content")) box = box.parentElement;' +
        'const br = box.getBoundingClientRect(), hr = h.getBoundingClientRect(), hc = cs(h), bc = cs(box);' +
        'const sub = [...box.querySelectorAll("p, .page-subtitle, .dashboard-subtitle")].find(p => p.getBoundingClientRect().width > 0 && !p.closest("button"));' +
        'const acts = [...box.querySelectorAll("button, a[class*=button], a[class*=btn]")].filter(b => b.getBoundingClientRect().width > 0).map(b => ({ txt: (b.textContent || "").trim().slice(0, 24), cls: String(b.className).split(" ")[0], right: Math.round(b.getBoundingClientRect().right), top: Math.round(b.getBoundingClientRect().top - br.top) }));' +
        'const mainL = document.querySelector(".main") ? document.querySelector(".main").getBoundingClientRect().left : 0; const host = box.parentElement || document.body; const kids = [...host.children].filter(k => k !== box && k.getBoundingClientRect().height > 8 && k.getBoundingClientRect().width > 100 && !/^(SCRIPT|STYLE|LINK)$/.test(k.tagName) && cs(k).position !== "fixed").slice(0, 8).map(k => ({ cls: String(k.className).split(" ")[0] || k.tagName.toLowerCase(), left: Math.round(k.getBoundingClientRect().left - mainL), w: Math.round(k.getBoundingClientRect().width) }));return { kids, boxLeft: Math.round(br.left - mainL), boxW: Math.round(br.width), h1cls: String(h.className), h1fs: hc.fontSize, h1fw: hc.fontWeight, h1ff: hc.fontFamily.split(",")[0], h1color: hc.color, boxcls: String(box.className).split(" ").slice(0, 3).join("."), boxtag: box.tagName.toLowerCase(), boxh: Math.round(br.height), boxpad: bc.padding, boxbg: bc.backgroundColor, boxborder: bc.borderBottomWidth + " " + bc.borderBottomColor, h1x: Math.round(hr.left), h1y: Math.round(hr.top), sub: sub ? { cls: String(sub.className).split(" ")[0], fs: cs(sub).fontSize, color: cs(sub).color, txt: sub.textContent.trim().slice(0, 40) } : null, acts, mainw: Math.round(document.querySelector(".main") ? document.querySelector(".main").getBoundingClientRect().width : 0) }; })()';
      report.headerProbe = {};
      for (const url of urls) {
        issues = [];
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(2000);
        report.headerProbe[url] = await evaluate(collector);
      }
    }

    if (arg('probe', '') === 'styles') {
      // Design-consistency probe: computed styles of buttons, form controls and tables on each page (static
      // state only; modals and JS-opened panels are not opened). Used to measure before/after a styling batch.
      const collector = '(() => {' +
        'const rgb = v => v;' +
        'const fp = (el, extra) => { const c = getComputedStyle(el), r = el.getBoundingClientRect();' +
        ' return Object.assign({ cls: (el.className && el.className.baseVal === undefined ? String(el.className) : "").trim().split(/\\s+/).slice(0, 3).join("."), tag: el.tagName.toLowerCase(),' +
        ' h: Math.round(r.height), fs: c.fontSize, fw: c.fontWeight, pad: c.padding, rad: c.borderRadius, bg: c.backgroundColor, fg: c.color, bd: c.borderTopWidth + " " + c.borderTopColor, vis: r.width > 0 && r.height > 0, id: el.id || "", txt: (el.textContent || "").trim().replace(/ +/g, " ").slice(0, 22), par: (el.parentElement && typeof el.parentElement.className === "string" ? el.parentElement.className : "").trim().split(/ +/).slice(0, 2).join("."), dis: !!el.disabled }, extra || {}); };' +
        'const out = { buttons: [], fields: [], th: [], td: [], tables: [], empties: [] };' +
        'document.querySelectorAll("button, a[class*=button], a[class*=btn], input[type=submit], input[type=button]").forEach(el => { const f = fp(el); if (f.vis) out.buttons.push(f); });' +
        'document.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=search]), select, textarea").forEach(el => { const f = fp(el, { type: el.type || "" }); if (f.vis) out.fields.push(f); });' +
        'document.querySelectorAll("table").forEach(t => { const f = fp(t); if (f.vis) out.tables.push(f); });' +
        'document.querySelectorAll("th").forEach(el => { const f = fp(el, { ta: getComputedStyle(el).textAlign }); if (f.vis) out.th.push(f); });' +
        'document.querySelectorAll("td").forEach(el => { const t = el.textContent.trim(); const f = fp(el, { ta: getComputedStyle(el).textAlign, numeric: /^[-+]?[0-9][0-9,.]*%?$/.test(t), tab: getComputedStyle(el).fontVariantNumeric }); if (f.vis) out.td.push(f); });' +
        'document.querySelectorAll("[class*=empty], [class*=state]").forEach(el => { const c = String(el.className); if (!/empty|no-results|state/.test(c) || el.children.length > 8) return; const f = fp(el); if (f.vis) out.empties.push(f); });' +
        'return out; })()';
      report.styleProbe = {};
      for (const url of urls) {
        issues = [];
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(2200);
        report.styleProbe[url] = await evaluate(collector);
        // Keyboard focus: after one real Tab press (so :focus-visible applies), focus each control and check that
        // an outline or box-shadow shows. Sidebar and the page's own skip targets are included on purpose.
        for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        report.styleProbe[url].focus = await evaluate('(() => { const els = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex=\\"0\\"]")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled; }).slice(0, 80); const missing = []; for (const e of els) { e.focus({ focusVisible: true }); const c = getComputedStyle(e); const ring = (c.outlineStyle !== "none" && parseFloat(c.outlineWidth) > 0) || (c.boxShadow && c.boxShadow !== "none"); if (!ring) missing.push({ tag: e.tagName.toLowerCase(), cls: String(e.className).split(" ")[0], id: e.id || "" }); } return { checked: els.length, missing }; })()');
      }
    }

    if (arg('warnpreview', '') === '1') {
      // Quick look at the timeout warning: a second copy of session-timeout.js with short timers is added to the
      // real, logged-in page (16 s timeout, 12 s warning window => opens after 4 s idle). Visual and keyboard
      // check only; the real 240 s / 300 s timing is covered by -IdleSeconds.
      const results = {};
      for (const width of widths) {
        issues = [];
        await setWidth(width);
        await navigate(base + '/dashboard/dashboard.php');
        await sleep(800);
        await evaluate('(() => { window.__actions = []; const f = window.fetch; window.fetch = function (u, o) { try { if (o && o.body && o.body.get) window.__actions.push(o.body.get("action")); } catch (e) {} return f.apply(this, arguments); }; return true; })()');
        // The page's own (300 s) copy must not tell the short copy about activity through localStorage, or the short
        // copy would treat it as another tab and dismiss its warning. Drop activity writes for this harness only.
        await evaluate('(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k) { if (String(k).indexOf("csms:last-activity:") === 0) return; return set.apply(this, arguments); }; return true; })()');
        await evaluate('(() => { const src = document.querySelector("script[src*=\\"session-timeout.js\\"]"); const s = document.createElement("script"); s.src = src.src; for (const [k, v] of Object.entries(src.dataset)) s.dataset[k] = v; s.dataset.timeoutSeconds = "16"; s.dataset.warningSeconds = "12"; document.body.appendChild(s); return true; })()');
        let opened = null;
        for (let i = 0; i < 24 && !opened; i++) {
          await sleep(500);
          opened = await evaluate('(() => { const d = document.getElementById("csmsSessionWarning"); if (!d || !d.open) return null; const r = d.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight, focus: document.activeElement.id, count: document.getElementById("csmsSessionWarningCount").textContent }; })()');
        }
        const raw = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(out, role + '-warning-preview-' + width + '.png'), Buffer.from(raw.data, 'base64'));
        const centered = !!opened && Math.abs(opened.left + opened.width / 2 - opened.vw / 2) < 20 /* page scrollbar */ && Math.abs(opened.top + opened.height / 2 - opened.vh / 2) < 2;
        // Tab must stay inside the dialog (focus trap); Escape must keep the session ("Stay signed in").
        const tabbed = [];
        for (let i = 0; i < 4; i++) {
          for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
          tabbed.push(await evaluate('(() => { const a = document.activeElement; const d = document.getElementById("csmsSessionWarning"); return (a ? (a.id || a.tagName) : null) + (a && d.contains(a) ? " (in dialog)" : " (OUTSIDE)"); })()'));
        }
        const actionsBefore = await evaluate('window.__actions.length');
        for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await sleep(1500);
        const afterEscape = await evaluate('({ open: document.getElementById("csmsSessionWarning").open, path: location.pathname, focus: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null })');
        // Did Escape call the keep-alive, and did a fresh warning cycle start afterwards (timer reset)?
        const keepAliveCalls = (await evaluate('window.__actions.slice(' + actionsBefore + ')')).filter(a => a === 'activity').length;
        await sleep(5500);
        const reopened = await evaluate('(() => { const d = document.getElementById("csmsSessionWarning"); return { open: d.open, count: d.open ? document.getElementById("csmsSessionWarningCount").textContent : null, path: location.pathname }; })()');
        results[width] = { opened, centered, tabbed, afterEscape, keepAliveCallsAfterEscape: keepAliveCalls, reopenedAfterStay: reopened, issues };
      }
      report.warnPreview = results;
    }

    if (arg('probe', '') === 'programs') {
      // Academic Programs: row menu, record modal and its keyboard behaviour. Super Admin also clicks through
      // Edit and Archive on UITEST-PA (sms_db_uitest only, rebuild afterwards) with --programwrite=1.
      report.programsProbe = {};
      const rowOf = code => `[...document.querySelectorAll('#programRows tr[data-record-view]')].find(r => r.querySelector('.record-code').textContent.trim() === '${code}')`;
      const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: code || k }); };
      for (const width of widths) {
        issues = [];
        await setWidth(width);
        await navigate(`${base}/modules/curriculum/pages/academic_programs.php`);
        await sleep(1200);
        const result = {};
        await shotView(path.join(out, `${role}-programs-list-${width}.png`));
        result.counts = await evaluate(`[...document.querySelectorAll('[data-program-tab]')].map(b => b.innerText.replace(/[\\r\\n]+/g, ' ').trim())`);
        for (const code of ['ASD', 'BSIT']) {
          result['menu' + code] = await evaluate(`(() => { const row = ${rowOf(code)}; const t = row.querySelector('[data-row-menu]'); if (!t) return null; t.click(); const l = t.parentElement.querySelector('.row-menu__list'); const r = l.getBoundingClientRect(); return { status: row.querySelector('.status-badge')?.textContent, inView: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, items: [...l.querySelectorAll('button')].map(b => b.textContent) }; })()`);
          if (result['menu' + code]) { await shotView(path.join(out, `${role}-programs-menu-${code}-${width}.png`)); await evaluate(`document.body.click(); true`); }
        }
        result.actionsHeader = await evaluate(`(() => { const th = document.querySelector('#programPanel th:last-child'); return { text: th.innerText, clipped: th.scrollWidth > th.clientWidth, right: Math.round(th.getBoundingClientRect().right), tableScroll: document.querySelector('#programPanel .table-scroll').scrollWidth - document.querySelector('#programPanel .table-scroll').clientWidth }; })()`);
        await evaluate(`document.querySelector('[data-program-tab="shs"]').click(); true`);
        await sleep(700);
        result.shsRows = await evaluate(`document.querySelectorAll('#programRows tr[data-record-view]').length`);
        await evaluate(`document.querySelector('[data-program-tab=""]').click(); true`);
        await sleep(700);
        await evaluate(`${rowOf('BSIT')}.querySelector('.record-name').click(); true`);
        await sleep(1400);
        const modalState = `(() => { const m = document.getElementById('programDetailsModal'); const d = m.querySelector('.modal-dialog').getBoundingClientRect(); const a = document.activeElement; return { open: !m.hidden, w: Math.round(d.width), h: Math.round(d.height), focusInside: m.contains(a), focusRow: a.dataset ? a.dataset.recordView || null : null, summary: [...m.querySelectorAll('.program-record__summary dd')].map(x => x.textContent), blocks: m.querySelectorAll('.program-record__curriculum').length, links: m.querySelectorAll('.program-record__curriculum a').length, footer: [...m.querySelectorAll('.modal-footer button')].filter(b => !b.hidden).map(b => b.textContent.trim()), bodyScrolls: getComputedStyle(m.querySelector('.modal-body')).overflowY }; })()`;
        result.modal = await evaluate(modalState);
        result.collapse = await evaluate(`[...document.querySelectorAll('#programDetailsModal details.program-record__curriculum')].map(d => d.open)`);
        await shotView(path.join(out, `${role}-programs-modal-${width}.png`));
        for (let i = 0; i < 30; i++) await key('Tab');
        result.afterTabs = (await evaluate(modalState)).focusInside;
        await key('Escape');
        await sleep(200);
        result.afterEscape = await evaluate(modalState);
        await evaluate(`${rowOf('BSIT')}.querySelector('.record-name').click(); true`);
        await sleep(600);
        await evaluate(`document.querySelector('#programDetailsModal .modal-backdrop').click(); true`);
        await sleep(200);
        result.afterBackdrop = await evaluate(modalState);
        if (arg('programwrite', '') === '1' && width === widths[0]) {
          await evaluate(`${rowOf('UITEST-PA')}.querySelector('.record-name').click(); true`);
          await sleep(1000);
          await evaluate(`document.getElementById('programDetailsEdit').click(); true`);
          await sleep(800);
          result.editDialog = await evaluate(`({ open: !document.getElementById('programModal').hidden, title: document.getElementById('programModalTitle').textContent, subtitle: document.getElementById('programModalContext').textContent, code: document.getElementById('programCode').value })`);
          await shotView(path.join(out, `${role}-programs-edit-${width}.png`));
          await evaluate(`document.getElementById('programName').value = 'UI test program edited'; document.getElementById('programSubmitButton').click(); true`);
          await sleep(1200);
          result.afterEdit = await evaluate(`(() => { const r = ${rowOf('UITEST-PA')}; return { name: r.querySelector('.record-name').textContent, formOpen: !document.getElementById('programModal').hidden }; })()`);
          await evaluate(`${rowOf('UITEST-PA')}.querySelector('[data-row-menu]').click(); ${rowOf('UITEST-PA')}.querySelector('[data-archive-program]').click(); true`);
          await sleep(800);
          result.archiveDialog = await evaluate(`({ open: !document.getElementById('programArchiveModal').hidden, message: document.getElementById('programArchiveMessage').textContent })`);
          await shotView(path.join(out, `${role}-programs-archive-${width}.png`));
          await evaluate(`document.getElementById('confirmProgramArchive').click(); true`);
          await sleep(1400);
          result.afterArchive = await evaluate(`({ rowGone: !${rowOf('UITEST-PA')}, dialogOpen: !document.getElementById('programArchiveModal').hidden, toast: document.querySelector('[class*=toast]')?.textContent || '' })`);
          // An inactive program (set up by the caller on UITEST-PB): archive it from the menu, restore it from Archives, expect it inactive again.
          result.inactiveBefore = await evaluate(`({ status: ${rowOf('UITEST-PB')}.querySelector('.status-badge').textContent, items: (${rowOf('UITEST-PB')}.querySelector('[data-row-menu]').click(), [...${rowOf('UITEST-PB')}.querySelectorAll('.row-menu__list button')].map(b => b.textContent)) })`);
          await shotView(path.join(out, `${role}-programs-menu-inactive-${width}.png`));
          await evaluate(`${rowOf('UITEST-PB')}.querySelector('[data-archive-program]').click(); true`);
          await sleep(700);
          await evaluate(`document.getElementById('confirmProgramArchive').click(); true`);
          await sleep(1400);
          result.inactiveArchived = await evaluate(`({ rowGone: !${rowOf('UITEST-PB')}, toast: document.querySelector('[class*=toast]')?.textContent || '' })`);
          await navigate(`${base}/dashboard/account.php?tab=archives`);
          await sleep(1800);
          result.inArchives = await evaluate(`(() => { const r = [...document.querySelectorAll('#archiveRows tr')].find(t => t.textContent.includes('UITEST-PB')); if (!r) return null; r.querySelector('.archive-actions button:nth-child(2)').click(); return true; })()`);
          await sleep(1200);
          result.restoreConfirm = await evaluate(`({ open: !document.getElementById('archiveConfirmModal').hidden, title: document.getElementById('archiveConfirmTitle').textContent })`);
          await shotView(path.join(out, `${role}-archives-restore-${width}.png`));
          await evaluate(`document.getElementById('archiveConfirmRestore').click(); true`);
          await sleep(1500);
          await navigate(`${base}/modules/curriculum/pages/academic_programs.php`);
          await sleep(1200);
          result.restoredInactive = await evaluate(`(() => { const r = ${rowOf('UITEST-PB')}; return r ? { status: r.querySelector('.status-badge').textContent, items: [...r.querySelectorAll('.row-menu__list button')].map(b => b.textContent) } : null; })()`);
        }
        result.issues = issues.slice();
        report.programsProbe[width] = result;
      }
    }

    if (arg('probe', '') === 'planedit') {
      // Plan controls for this role; with --builderflow=1 also add, move, a refused move and remove, in the browser.
      report.planEdit = {};
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        await navigate(base + urls[0]);
        await sleep(3000);
        const counts = `({ add: !document.getElementById('builderAddOpen').hidden, termAdd: document.querySelectorAll('.builder-term__add').length, move: document.querySelectorAll('[data-edit]').length, remove: document.querySelectorAll('[data-remove]').length, rows: document.querySelectorAll('.builder-subjects tbody tr').length, overflow: document.documentElement.scrollWidth > innerWidth })`;
        result.controls = await evaluate(counts);
        await evaluate(`document.querySelector('.builder-tabs').scrollIntoView(); window.scrollBy(0, -70); true`);
        await sleep(300);
        await shotView(path.join(out, `${role}-plan-controls-${width}.png`));
        if (arg('builderflow', '') === '1' && result.controls.move) {
          await evaluate(`document.querySelector('.builder-term__add').click(); true`);
          await sleep(400);
          const box = `document.getElementById('builderAddSubject')`;
          await evaluate(`(() => { const i = ${box}; i.focus(); i.value = 'a'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
          await sleep(1400);
          result.addTerm = await evaluate(`[document.getElementById('builderAddYear').value, document.getElementById('builderAddSemester').value]`);
          await shotView(path.join(out, `${role}-plan-add-${width}.png`));
          result.picked = await evaluate(`(() => { const o = document.querySelector('#builderAddOptions [role=option]'); if (!o) return null; const text = o.textContent; o.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); o.click(); return text; })()`);
          await sleep(300);
          await evaluate(`document.getElementById('builderAddForm').requestSubmit(); true`);
          await sleep(2500);
          result.afterAdd = await evaluate(counts);
          result.focusAfterAdd = await evaluate(`document.activeElement.getAttribute('aria-label')`);
          // Open the edit dialog on the new row; the focused edit button belongs to it.
          await evaluate(`document.activeElement.click(); true`);
          await sleep(300);
          result.menu = await evaluate(`({ open: !document.getElementById('builderEditModal').hidden, type: document.getElementById('builderEditType').value, year: document.getElementById('builderEditYear').value, semester: document.getElementById('builderEditSemester').value })`);
          await shotView(path.join(out, `${role}-plan-menu-${width}.png`));
          await evaluate(`(() => { document.getElementById('builderEditYear').value = '4th Year'; document.getElementById('builderEditSemester').value = '2nd Semester'; document.getElementById('builderEditForm').requestSubmit(); return true; })()`);
          await sleep(2500);
          result.afterMove = await evaluate(`[...document.querySelectorAll('.builder-term')].map(t => t.querySelector('header strong').textContent)`);
          await shotView(path.join(out, `${role}-plan-moved-${width}.png`));
          // Refused move: GE4 is a prerequisite of GE1 and cannot go later.
          await evaluate(`[...document.querySelectorAll('[data-edit]')].find(b => b.closest('tr').textContent.includes('GE4')).click(); true`);
          await sleep(300);
          await evaluate(`(() => { document.getElementById('builderEditYear').value = '2nd Year'; document.getElementById('builderEditForm').requestSubmit(); return true; })()`);
          await sleep(1500);
          result.refused = await evaluate(`(() => { const m = document.getElementById('builderConflictModal'); return { open: !m.hidden, context: document.getElementById('builderConflictSubject').textContent, body: document.getElementById('builderConflictBody').textContent.slice(0, 160) }; })()`);
          await shotView(path.join(out, `${role}-plan-refused-${width}.png`));
          await evaluate(`document.querySelector('#builderConflictModal [data-modal-close]').click(); true`);
          await sleep(300);
          // Refused remove: GE4 has prerequisite links.
          await evaluate(`[...document.querySelectorAll('[data-remove]')].find(b => b.getAttribute('aria-label').includes('GE4')).click(); true`);
          await sleep(300);
          await evaluate(`document.getElementById('builderRemoveForm').requestSubmit(); true`);
          await sleep(1200);
          result.removeRefused = await evaluate(`document.querySelector('#builderRemoveForm .form-error').textContent`);
          await shotView(path.join(out, `${role}-plan-remove-refused-${width}.png`));
          await evaluate(`document.querySelector('#builderRemoveModal [data-modal-close]').click(); true`);
          await sleep(300);
          // Remove the row added above: the one in 4th Year.
          await evaluate(`document.querySelector('.builder-term:last-of-type, .builder-terms .builder-term'); [...document.querySelectorAll('.builder-term')].find(t => t.querySelector('header strong').textContent.includes('4th Year')).querySelector('[data-remove]').click(); true`);
          await sleep(300);
          await evaluate(`document.getElementById('builderRemoveForm').requestSubmit(); true`);
          await sleep(2500);
          result.afterRemove = await evaluate(counts);
          result.focusAfterRemove = await evaluate(`document.activeElement.id`);
        }
        report.planEdit[width] = result;
      }
    }

    if (arg('probe', '') === 'mappingtabs') {
      // Subject Mapping: Mapping Review with every check expanded; overflow and console are reported per width.
      report.mappingTabs = {};
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        await navigate(base + urls[0]);
        await sleep(3500);
        await evaluate(`document.getElementById('mappingTabReview').click(); true`);
        await sleep(600);
        result.checks = await evaluate(`[...document.querySelectorAll('.mapping-check__head')].map(b => b.querySelector('.mapping-check__label').firstChild.textContent + ': ' + b.querySelector('.mapping-check__count').textContent)`);
        await shotView(path.join(out, `${role}-review-collapsed-${width}.png`));
        for (const key of ['outcomesNoSubject', 'subjectsNoOutcome']) await evaluate(`(() => { const b = document.querySelector('[data-review-issue="${key}"]:not([aria-disabled])'); if (b) b.click(); return true; })()`);
        await sleep(400);
        result.expanded = await evaluate(`document.querySelectorAll('.mapping-check.is-open').length`);
        await evaluate(`window.scrollTo(0, 0); true`);
        await shotView(path.join(out, `${role}-review-expanded-${width}.png`));
        result.overflow = await evaluate(`document.documentElement.scrollWidth > innerWidth`);
        report.mappingTabs[width] = result;
      }
    }

    if (arg('probe', '') === 'mappingdedupe') {
      // Subject Mapping after Subject Trace was removed: tab bar, ?tab=trace fallback, Graduate Outcomes dialog (--outcome=<id>), the button to the map,
      // then (second URL) the Subjects details dialog with its placements. Pass --urls=<subject_mapping url with version_id>,<subjects.php?subject_id=N>.
      report.mappingDedupe = {};
      const outcome = arg('outcome', '3');
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        issues = [];
        await navigate(base + urls[0]);
        await sleep(4000);
        result.tabs = await evaluate(`[...document.querySelectorAll('#mappingWorkspaceTabs [role=tab]')].map(t => t.textContent.trim())`);
        await shotView(path.join(out, `${role}-mapping-tabs-${width}.png`));
        await navigate(base + urls[0] + '&tab=trace');
        await sleep(3500);
        result.traceFallback = await evaluate(`({ active: (document.querySelector('#mappingWorkspaceTabs .is-active') || {}).textContent, mapVisible: !document.getElementById('mappingPanelMap').hidden })`);
        await navigate(base + urls[0] + '&tab=outcomes');
        await sleep(4000);
        result.opened = await evaluate(`(() => { const r = document.querySelector('#outcomeMatrix tr[data-outcome-open="${outcome}"]'); if (!r) return false; r.click(); return true; })()`);
        await sleep(600);
        result.dialog = await evaluate(`(() => { const d = document.getElementById('outcomeDetail'); return { headings: [...d.querySelectorAll('h3')].map(h => h.textContent), text: d.innerText, buttons: [...d.querySelectorAll('button')].map(b => b.textContent.trim()), details: d.querySelectorAll('details').length, recordMapping: /Record Mapping/.test(d.innerText) }; })()`);
        await shotView(path.join(out, `${role}-mapping-outcome-dialog-${width}.png`));
        await evaluate(`(() => { const d = document.getElementById('outcomeDetail'); d.scrollTop = d.scrollHeight; return true; })()`);
        await sleep(200);
        await shotView(path.join(out, `${role}-mapping-outcome-dialog-bottom-${width}.png`));
        result.toMap = await evaluate(`(() => { const b = document.querySelector('#outcomeDetail [data-outcome-map]'); if (!b) return null; b.click(); return new Promise(r => setTimeout(() => r({ dialogHidden: document.getElementById('outcomeViewModal').hidden, mapTab: !document.getElementById('mappingPanelMap').hidden, highlighted: document.querySelectorAll('.is-focus-col').length, focus: (document.activeElement || {}).dataset ? document.activeElement.dataset.col : null }), 600)); })()`);
        if (result.toMap) await shotView(path.join(out, `${role}-mapping-column-${width}.png`));
        if (urls[1]) {
          await navigate(base + urls[1]);
          await sleep(4500);
          result.subjectDialog = await evaluate(`(() => { const d = document.getElementById('subjectDialog') || document.querySelector('.curriculum-modal:not([hidden])'); return d ? d.innerText : null; })()`);
          await shotView(path.join(out, `${role}-subject-dialog-${width}.png`));
        }
        result.issues = issues.length;
        report.mappingDedupe[width] = result;
      }
    }

    if (arg('probe', '') === 'usersfilter') {
      // Users page: toolbar, filters, sorting, empty state, address state after a reload. Reports counts and states only (no emails or names).
      report.usersFilter = {};
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        issues = [];
        await navigate(base + urls[0]);
        await sleep(3000);
        const q = expr => evaluate(expr);
        const rowsText = `[...document.querySelectorAll('#usersTable tbody tr:not(#usersNoMatch)')].filter(r => !r.hidden)`;
        result.initial = await q(`({ rows: ${rowsText}.length, count: document.getElementById('usersCount').textContent, roles: [...document.querySelectorAll('#usersRole option')].map(o => o.textContent), clearHidden: document.getElementById('usersClear').hidden, ariaSort: [...document.querySelectorAll('#usersTable th[data-sort]')].map(t => t.getAttribute('aria-sort')), overflowX: document.documentElement.scrollWidth > innerWidth, paddingBottom: getComputedStyle(document.querySelector('main.content')).paddingBottom })`);
        await shotView(path.join(out, `${role}-users-${width}.png`));
        result.sorts = {};
        for (const key of ['username', 'name', 'email', 'role', 'status', 'created']) {
          const first = await q(`(() => { const b = document.querySelector('#usersTable th[data-sort="${key}"] button'); b.click(); const th = b.closest('th'); return { aria: th.getAttribute('aria-sort'), arrow: th.querySelector('.system-admin-sort__icon').innerHTML.includes('fa-arrow-up'), arrows: document.querySelectorAll('.system-admin-sort__icon i').length, order: [...document.querySelectorAll('#usersTable tbody tr:not(#usersNoMatch)')].map(r => r.cells[0].textContent.trim().length).join(',') }; })()`);
          const second = await q(`(() => { const b = document.querySelector('#usersTable th[data-sort="${key}"] button'); b.click(); const th = b.closest('th'); return { aria: th.getAttribute('aria-sort'), arrow: th.querySelector('.system-admin-sort__icon').innerHTML.includes('fa-arrow-down'), url: location.search }; })()`);
          result.sorts[key] = { first: [first.aria, first.arrow, first.arrows], second: [second.aria, second.arrow, second.url] };
        }
        await shotView(path.join(out, `${role}-users-sorted-${width}.png`));
        result.keyboard = await q(`(() => { const b = document.querySelector('#usersTable th[data-sort="status"] button'); b.focus(); return { tag: document.activeElement.tagName, focusable: document.activeElement === b }; })()`);
        result.search = await q(`(() => { const i = document.getElementById('usersSearch'); i.value = 'zzzz-no-such'; i.dispatchEvent(new Event('input', { bubbles: true })); return new Promise(r => setTimeout(() => r({ rows: ${rowsText}.length, empty: !document.getElementById('usersNoMatch').hidden, emptyText: document.getElementById('usersNoMatch').textContent.trim(), count: document.getElementById('usersCount').textContent, clearShown: !document.getElementById('usersClear').hidden, url: location.search }), 400)); })()`);
        await shotView(path.join(out, `${role}-users-empty-${width}.png`));
        result.clearFromEmpty = await q(`(() => { document.getElementById('usersNoMatchClear').click(); return { rows: ${rowsText}.length, empty: !document.getElementById('usersNoMatch').hidden, url: location.search }; })()`);
        result.roleFilter = {};
        const optionCount = await q(`document.querySelectorAll('#usersRole option').length`);
        for (let i = 1; i < optionCount; i++) {
          result.roleFilter[i] = await q(`(() => { const s = document.getElementById('usersRole'); s.selectedIndex = ${i}; s.dispatchEvent(new Event('change', { bubbles: true })); return { label: s.options[${i}].textContent, rows: ${rowsText}.length, count: document.getElementById('usersCount').textContent }; })()`);
        }
        await q(`(() => { const s = document.getElementById('usersRole'); s.selectedIndex = 0; s.dispatchEvent(new Event('change', { bubbles: true })); const t = document.getElementById('usersStatus'); t.value = 'inactive'; t.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
        result.status = await q(`({ rows: ${rowsText}.length, count: document.getElementById('usersCount').textContent, url: location.search })`);
        // Reload keeps the view (what Create User / Edit User do after saving).
        const before = await q(`location.search`);
        await navigate(base + urls[0] + before);
        await sleep(3000);
        result.afterReload = await q(`({ url: location.search, status: document.getElementById('usersStatus').value, rows: ${rowsText}.length, count: document.getElementById('usersCount').textContent, ariaSort: [...document.querySelectorAll('#usersTable th[data-sort]')].map(t => t.getAttribute('aria-sort')).join(',') })`);
        await shotView(path.join(out, `${role}-users-reloaded-${width}.png`));
        result.editButtonsAfterSort = await q(`document.querySelectorAll('[data-admin-edit]').length`);
        result.issues = issues.length;
        report.usersFilter[width] = result;
      }
    }

    if (arg('probe', '') === 'signinshot') {
      // Sign-in page without a session. Pass --urls=/auth/signin.php,/auth/signin_main_tmp.php (a temporary copy of main's page) to compare.
      // For the real page it also shows the Email OTP step through window.csmsOtp.show (no mail is sent) and exercises the digit boxes.
      report.signin = {};
      for (const width of widths) {
        await setWidth(width);
        for (const url of urls) {
          const tag = /main_tmp/.test(url) ? 'main' : 'new';
          await send('Network.clearBrowserCookies');
          await navigate(base + url);
          await sleep(1500);
          await shotView(path.join(out, `signin-${tag}-password-${width}.png`));
          if (tag !== 'new') continue;
          await evaluate(`(() => { document.getElementById('authErrorText').textContent = 'Invalid username or password.'; document.getElementById('authError').hidden = false; return true; })()`);
          await shotView(path.join(out, `signin-new-error-${width}.png`));
          await evaluate(`(() => { document.getElementById('authError').hidden = true; window.csmsOtp.show({ email_hint: 'j*****@example.com', expires_in: 300, resend_in: 45 }); return true; })()`);
          await sleep(700);
          await shotView(path.join(out, `signin-new-otp-empty-${width}.png`));
          const behaviour = await evaluate(`(() => {
            const boxes = [...document.querySelectorAll('#stepOtp .otp-box')], out = {};
            const type = (box, text) => { box.focus(); box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); };
            type(boxes[0], '4'); out.advance = document.activeElement === boxes[1];
            type(boxes[1], '8'); type(boxes[2], '2');
            boxes[3].focus(); boxes[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })); out.backspace = document.activeElement === boxes[2];
            boxes.forEach(b => { b.value = ''; });
            const paste = new Event('paste', { bubbles: true, cancelable: true }); paste.clipboardData = { getData: () => ' 482-913 ' };
            boxes[2].focus(); boxes[2].dispatchEvent(paste); out.pasteFilled = boxes.map(b => b.value).join('');
            out.pasteFocus = boxes.indexOf(document.activeElement);
            boxes[0].focus(); boxes[0].value = '123456'; boxes[0].dispatchEvent(new Event('input', { bubbles: true })); out.autofill = boxes.map(b => b.value).join('');
            out.attrs = { mode: boxes[0].inputMode, ac: boxes[0].autocomplete, count: boxes.length };
            out.resend = { text: document.getElementById('btnResend').textContent, disabled: document.getElementById('btnResend').disabled };
            out.countdown = document.getElementById('otpCountdown').textContent;
            return out; })()`);
          await evaluate(`(() => { const boxes = [...document.querySelectorAll('#stepOtp .otp-box')]; '482913'.split('').forEach((d, i) => { boxes[i].value = d; }); return true; })()`);
          await shotView(path.join(out, `signin-new-otp-filled-${width}.png`));
          report.signin[width] = { behaviour, overflowX: await evaluate('document.documentElement.scrollWidth > innerWidth') };
        }
      }
    }

    if (arg('probe', '') === 'prereq') {
      // Pre-requisite Configuration: viewport shots of each tab, chrome measurements, and (with --builderflow=1) a row click.
      report.prereq = {};
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        await navigate(base + urls[0]);
        await sleep(3500);
        await shotView(path.join(out, `${role}-prereq-rules-${width}.png`));
        await evaluate(`(() => { const b = document.querySelector('.csms-info__btn'); if (b) b.focus(); return true; })()`);
        await sleep(300);
        await shotView(path.join(out, `${role}-prereq-tip-${width}.png`));
        await evaluate(`document.activeElement.blur(); true`);
        result.chrome = await evaluate(`(() => { const sel = [...document.querySelectorAll('.csms-filter-row select')]; const x = document.querySelector('.record-autocomplete-clear:not([hidden])'); const r = x && x.getBoundingClientRect(); return { tabs: document.querySelectorAll('.csms-tabs [role=tab]').length, badge: !!document.getElementById('readOnlyBadge'), clippedSelects: sel.filter(e => e.scrollWidth > e.clientWidth + 1).length, selectHeights: sel.map(e => Math.round(e.getBoundingClientRect().height)), clearSize: r ? [Math.round(r.width), Math.round(r.height)] : null, overflow: document.documentElement.scrollWidth > innerWidth, iw: innerWidth, rows: document.querySelectorAll('#ruleCards tbody tr, #ruleCards article').length }; })()`);
        if (arg('builderflow', '') === '1') {
          result.rowClick = await evaluate(`(() => { const r = document.querySelector('#ruleCards tr.csms-row-click'); if (!r) return null; r.click(); const m = [...document.querySelectorAll('.curriculum-modal')].find(m => !m.hidden); return m ? m.id : 'none'; })()`);
          await sleep(500);
          await shotView(path.join(out, `${role}-prereq-dialog-${width}.png`));
        }
        await evaluate(`document.querySelectorAll('.curriculum-modal').forEach(m => { m.hidden = true; }); true`);
        result.menu = await evaluate(`(() => { const b = document.querySelector('#ruleCards .csms-rowmenu'); if (!b) return null; b.click(); const m = document.getElementById('prRowMenu'); const out = { open: !m.hidden, items: [...m.querySelectorAll('button')].map(i => i.textContent), cls: m.className }; return out; })()`);
        report.prereq[width] = result;
      }
    }

    if (arg('probe', '') === 'electivesempty') {
      // Electives Manager empty states: groups tab and Validation Review as they stand (use a version with no groups), plus the filtered state.
      // Pass --urls=/modules/curriculum/pages/electives_manager.php?version_id=<id>. Reports the visible text so it can be checked for wording.
      report.electivesEmpty = {};
      for (const width of widths) {
        await setWidth(width);
        issues = [];
        await navigate(base + urls[0]);
        await sleep(4500);
        const result = {};
        result.groups = await evaluate(`(() => { const c = document.getElementById('groupCards'); return { text: c.innerText, createButtons: [...document.querySelectorAll('#createElectiveGroupButton, #groupCards [data-create-group]')].map(b => b.textContent.trim()) }; })()`);
        await shotView(path.join(out, `${role}-electives-empty-groups-${width}.png`));
        result.review = await evaluate(`(() => { document.getElementById('reviewTab').click(); return new Promise(r => setTimeout(() => r(document.getElementById('reviewPanel').innerText), 300)); })()`);
        await shotView(path.join(out, `${role}-electives-empty-review-${width}.png`));
        result.wording = await evaluate(`/compliant|approved|official/i.test(document.querySelector('main, body').innerText)`);
        result.issues = issues.length;
        report.electivesEmpty[width] = result;
      }
    }

    if (arg('probe', '') === 'electives') {
      // Electives Manager: chrome measurements, grouped table, row click, row menu (keyboard), issues dialog, review tab; viewport shots.
      // Needs the fixtures from tools/uitest/elective-fixtures.php (version PREORAL-2026). Pass --urls=/modules/curriculum/pages/electives_manager.php?version_id=<id>
      report.electives = {};
      const key = async (k, code, vk) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: code || k, windowsVirtualKeyCode: vk || 0 }); };
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        issues = [];
        await navigate(base + urls[0]);
        await sleep(4500);
        await shotView(path.join(out, `${role}-electives-groups-${width}.png`));
        result.chrome = await evaluate(`(() => { const sel = [...document.querySelectorAll('.csms-filter-row select')]; return { tabs: document.querySelectorAll('.csms-tabs [role=tab]').length, oldTabs: document.querySelectorAll('.elective-tabs').length, badge: !!document.getElementById('readOnlyBadge'), create: !!document.getElementById('createElectiveGroupButton'), clippedSelects: sel.filter(e => e.scrollWidth > e.clientWidth + 1).length, selectHeights: sel.map(e => Math.round(e.getBoundingClientRect().height)), summary: document.getElementById('groupSummary').textContent, terms: document.querySelectorAll('#groupCards .csms-term').length, rows: document.querySelectorAll('#groupCards tbody tr').length, warns: document.querySelectorAll('#groupCards .csms-warn').length, menus: document.querySelectorAll('#groupCards .csms-rowmenu').length, overflow: document.documentElement.scrollWidth > innerWidth, iw: innerWidth, docW: document.documentElement.scrollWidth, state: document.getElementById('electiveState').hidden ? 'hidden' : document.getElementById('electiveState').textContent, first: (document.querySelector('#groupCards tbody tr') || {}).innerText }; })()`);
        result.codeColor = await evaluate(`(() => { const td = document.querySelector('#groupCards td.csms-ctable__code'); return td ? getComputedStyle(td).color : null; })()`);
        result.rowClick = await evaluate(`(() => { const r = document.querySelector('#groupCards tr.csms-row-click'); if (!r) return null; r.focus(); r.click(); const m = [...document.querySelectorAll('.curriculum-modal')].find(m => !m.hidden); return m ? { id: m.id, title: m.querySelector('h2').textContent, rows: m.querySelectorAll('tbody tr').length, edit: !!m.querySelector('#viewEdit') } : 'none'; })()`);
        await sleep(400);
        result.dialogGeom = await evaluate(`(() => { const m = [...document.querySelectorAll('.curriculum-modal')].find(m => !m.hidden); if (!m) return null; const d = m.querySelector('.modal-dialog').getBoundingClientRect(), mr = m.getBoundingClientRect(); return { scrollX: Math.round(scrollX), docW: document.documentElement.scrollWidth, innerWidth, vv: visualViewport && [Math.round(visualViewport.width), Math.round(visualViewport.offsetLeft)], modal: [Math.round(mr.left), Math.round(mr.width)], dialog: [Math.round(d.left), Math.round(d.width)], position: getComputedStyle(m).position }; })()`);
        await shotView(path.join(out, `${role}-electives-detail-${width}.png`));
        await key('Escape', 'Escape', 27); await sleep(400);
        result.afterEscape = await evaluate(`(() => [...document.querySelectorAll('.curriculum-modal')].filter(m => !m.hidden).length)()`);
        // Row menu by keyboard: focus the button, Enter opens, ArrowDown moves, Escape returns focus to the button.
        result.menu = await evaluate(`(() => { const b = document.querySelector('#groupCards .csms-rowmenu'); b.focus(); b.click(); const m = document.getElementById('electiveRowMenu'); return { open: !m.hidden, items: [...m.querySelectorAll('button')].map(i => i.textContent), focusedFirst: document.activeElement === m.querySelector('button'), expanded: b.getAttribute('aria-expanded') }; })()`);
        await shotView(path.join(out, `${role}-electives-menu-${width}.png`));
        await key('ArrowDown', 'ArrowDown', 40); await sleep(100);
        result.menuDown = await evaluate(`document.activeElement.textContent`);
        await key('Escape', 'Escape', 27); await sleep(200);
        result.menuEscape = await evaluate(`(() => ({ closed: document.getElementById('electiveRowMenu').hidden, focusOnButton: document.activeElement.classList.contains('csms-rowmenu') }))()`);
        result.warn = await evaluate(`(() => { const w = document.querySelector('#groupCards .csms-warn'); if (!w) return null; w.click(); const m = document.getElementById('warnGroupModal'); return { open: !m.hidden, title: document.getElementById('warnGroupTitle').textContent, items: [...m.querySelectorAll('.elective-issue-item strong')].map(e => e.textContent) }; })()`);
        await sleep(300);
        await shotView(path.join(out, `${role}-electives-issues-${width}.png`));
        await key('Escape', 'Escape', 27); await sleep(300);
        result.empty = await evaluate(`(() => { const s = document.getElementById('groupSearch'); s.value = 'zzzz-none'; s.dispatchEvent(new Event('input')); return new Promise(r => setTimeout(() => { const o = document.getElementById('groupCards').innerText; s.value = ''; s.dispatchEvent(new Event('input')); r(o); }, 400)); })()`);
        // Review tab: shared component, all checks expanded.
        result.review = await evaluate(`(() => { document.getElementById('reviewTab').click(); document.querySelectorAll('#reviewChecks .csms-check__head:not([aria-disabled=true])').forEach(h => h.click()); const heads = [...document.querySelectorAll('#reviewChecks .csms-check')].map(c => c.querySelector('.csms-check__label').firstChild.textContent.trim() + ':' + c.querySelector('.csms-check__count').textContent); return { heads, warning: !!document.querySelector('#reviewChecks .csms-chip--warning'), oldCards: document.querySelectorAll('.elective-counter').length, builderLinks: document.querySelectorAll('#reviewChecks a[href*=curriculum_builder]').length, overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
        await sleep(300);
        await shotView(path.join(out, `${role}-electives-review-${width}.png`));
        // Edit dialog (managers only): pool chips, table and the live message.
        await evaluate(`document.getElementById('groupsTab').click(); true`);
        result.editor = await evaluate(`(() => { const g = [...document.querySelectorAll('#groupCards tr[data-row]')].find(r => /Small pool/.test(r.textContent)); if (!g) return null; g.querySelector('.csms-rowmenu').click(); const item = document.querySelector('#electiveRowMenu [data-menu-action=edit]'); if (!item) return 'no-edit-item'; item.click(); const m = document.getElementById('groupFormModal'); return new Promise(r => setTimeout(() => r({ open: !m.hidden, chips: m.querySelectorAll('.elective-chip').length, rows: m.querySelectorAll('.elective-pool tbody tr').length, message: document.getElementById('poolMessage').textContent, warn: document.getElementById('poolMessage').classList.contains('is-warning') }), 300)); })()`);
        await sleep(300);
        await shotView(path.join(out, `${role}-electives-editor-${width}.png`));
        await key('Escape', 'Escape', 27); await sleep(300);
        result.issues = issues.length;
        report.electives[width] = result;
      }
    }

    if (arg('probe', '') === 'cmpstyles') {
      // Computed styles of tabs, filter controls and table text, plus the gap between the context bar and the tabs, per page.
      report.cmpStyles = {};
      await setWidth(widths[0]);
      for (const url of urls) {
        await navigate(base + url);
        await sleep(3500);
        report.cmpStyles[url] = await evaluate(`(() => {
          const q = s => document.querySelector(s);
          const cs = (e, extra = []) => { if (!e) return null; const c = getComputedStyle(e); const o = { ff: c.fontFamily.split(',')[0], fs: c.fontSize, fw: c.fontWeight, color: c.color, h: Math.round(e.getBoundingClientRect().height) }; extra.forEach(k => o[k] = c[k]); return o; };
          const ctx = q('.mapping-context-bar, .pr-selectors'), tabs = q('.csms-tabs');
          const filter = q('.mapping-map-toolbar, .csms-filter-row');
          const input = filter && filter.querySelector('input[type=search]'), select = filter && filter.querySelector('select');
          const td = q('.csms-ctable td, .map-table td');
          return { gapCtxToTabs: ctx && tabs ? Math.round(tabs.getBoundingClientRect().top - ctx.getBoundingClientRect().bottom) : null, tabsTop: tabs && Math.round(tabs.getBoundingClientRect().top),
            tab: cs(q('.csms-tabs [role=tab][aria-selected=true]'), ['padding', 'minHeight', 'borderBottomColor']), tabInactive: cs(q('.csms-tabs [role=tab][aria-selected=false]')), input: cs(input, ['padding', 'borderRadius', 'borderColor']), select: cs(select, ['padding', 'borderRadius', 'borderColor', 'backgroundPosition', 'appearance']),
            td: cs(td, ['padding']), th: cs(q('.csms-ctable thead th'), ['padding']), termHeader: cs(q('.csms-term > header')), note: cs(q('.csms-panel__note, .pr-note')) };
        })()`);
      }
    }

    if (arg('probe', '') === 'prereqchain') {
      // Chain Viewer: Both, then After, for the linked subject (subject_id in the URL); toolbar, canvas fit and overflow.
      report.prereqChain = {};
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        await navigate(base + urls[0]);
        await sleep(3500);
        await evaluate(`document.getElementById('tab-chain').click(); true`);
        await sleep(900);
        const measure = `(() => { const v = document.getElementById('chainViewport'), c = document.getElementById('chainCanvas'), r = v.getBoundingClientRect(), t = c.getBoundingClientRect(); const bar = document.querySelector('.pr-chain-toolbar').getBoundingClientRect(); const pick = document.getElementById('focusSearch'); return { nodes: c.querySelectorAll('.pr-chain-node').length, arrows: c.querySelectorAll('path[marker-end]').length, chips: c.querySelectorAll('.pr-chain-chip').length, viewport: [Math.round(r.width), Math.round(r.height), Math.round(r.bottom)], canvasFits: t.right <= r.right + 1 && t.bottom <= r.bottom + 1, scrollable: v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1, toolbarH: Math.round(bar.height), pickerW: Math.round(pick.getBoundingClientRect().width), pickerClipped: pick.scrollWidth > pick.clientWidth + 1, pickerValue: pick.value, clears: document.querySelectorAll('#panel-chain .record-autocomplete-clear:not([hidden])').length, overflow: document.documentElement.scrollWidth > innerWidth, innerH: innerHeight }; })()`;
        result.both = await evaluate(measure);
        await shotView(path.join(out, `${role}-chain-both-${width}.png`));
        await evaluate(`document.querySelector('[data-dir=after]').click(); true`);
        await sleep(500);
        result.after = await evaluate(measure);
        await shotView(path.join(out, `${role}-chain-after-${width}.png`));
        await evaluate(`document.querySelector('#panel-chain .csms-info__btn').focus(); true`);
        await sleep(300);
        await shotView(path.join(out, `${role}-chain-tip-${width}.png`));
        report.prereqChain[width] = result;
      }
    }

    if (arg('probe', '') === 'review') {
      // Review tabs (Pre-requisite Validation Review and Subject Mapping Mapping Review): every check with findings expanded.
      report.review = {};
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        await navigate(base + urls[0]);
        await sleep(3500);
        const tabId = await evaluate(`document.getElementById('tab-review') ? 'tab-review' : 'mappingTabReview'`);
        await evaluate(`document.getElementById('${tabId}').click(); true`);
        await sleep(800);
        result.checks = await evaluate(`[...document.querySelectorAll('.csms-check__head')].map(b => b.querySelector('.csms-check__label').firstChild.textContent + ': ' + b.querySelector('.csms-check__count').textContent)`);
        for (let i = 0; i < 6; i++) { await evaluate(`(() => { const b = [...document.querySelectorAll('.csms-check__head')].filter(x => x.getAttribute('aria-disabled') !== 'true' && x.getAttribute('aria-expanded') === 'false')[0]; if (b) b.click(); return true; })()`); await sleep(150); }
        result.expanded = await evaluate(`document.querySelectorAll('.csms-check.is-open').length`);
        await shotView(path.join(out, `${role}-review-${width}.png`));
        result.overflow = await evaluate(`document.documentElement.scrollWidth > innerWidth`);
        report.review[width] = result;
      }
    }

    if (arg('probe', '') === 'ctxreset') {
      // Reset holds on every page until an explicit choice; icons have their button's text colour. No screenshots. --urls: a Builder address
      // with a version. Every page opens with an empty sessionStorage, as a new tab does, so only the server's saved state counts.
      const P = '/modules/curriculum/pages/';
      const result = report.ctxresetProbe = { pages: {}, followed: {}, icons: {} };
      const fresh = async (url, wait) => { await evaluate('sessionStorage.clear(); true'); await navigate(base + url); await sleep(wait || 3500); };
      const bar = () => evaluate(`(() => { const u = document.querySelector('.csms-ctx'); const w = window.CSMSWorkingContext.current(); return { bar: u ? (u.classList.contains('is-summary') ? [...u.querySelectorAll('.csms-ctx-sum-value')] : [...u.querySelectorAll('.csms-ctx-value')]).map(v => v.textContent).join(' / ') : 'no context bar', hint: u && !u.querySelector('.csms-ctx-hint').hidden && !u.classList.contains('is-summary') ? u.querySelector('.csms-ctx-hint').textContent : '', version: w.version && w.version.code, search: location.search, covered: !!document.querySelector('.csms-ctx-loading') }; })()`);
      const icons = async name => { result.icons[name] = await evaluate(`[...document.querySelectorAll('.main :is(.primary-action-button, .button-primary, .secondary-action-button, .button-muted)')].filter(b => b.getClientRects().length && b.querySelector('i')).map(b => { const i = getComputedStyle(b.querySelector('i')), c = getComputedStyle(b); return b.textContent.trim().slice(0, 28) + ': ' + (i.color === c.color ? 'ok ' : 'WRONG ') + i.color + ' on ' + c.backgroundColor + ' ' + i.fontSize; })`); };
      const reset = async () => { await evaluate(`document.querySelector('.csms-ctx-change')?.click(); true`); await sleep(300); await evaluate(`document.querySelector('.csms-ctx-reset').click(); true`); await sleep(1200); };
      const others = ['subject_mapping.php', 'prerequisite_configuration.php', 'grade_weighting_setup.php', 'academic_program_assignment.php', 'curriculum_export.php', 'compliance_validator.php', 'electives_manager.php', 'subject_history_view.php', 'curriculum_history_view.php', 'curriculum_builder.php'];
      await setWidth(widths[0]);
      await fresh(urls[0]);
      result.before = await bar();
      await icons('builder');
      await reset();
      result.afterReset = await bar();
      for (const page of others) { await fresh(P + page); result.pages[page] = await bar(); }
      await fresh(P + 'grade_weighting_setup.php');
      result.picked = await choosePath('UITEST-PA', 'UITEST-CA,UITEST-B');
      for (const page of others) { await fresh(P + page); result.followed[page] = (await bar()).bar; }
      await reset();
      await fresh(P + 'academic_programs.php');
      await icons('programs');
      await evaluate(`(() => { const i = document.getElementById('programSearch'); i.value = 'UITEST-PA'; i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit(); return true; })()`);
      await sleep(1500);
      await evaluate(`(() => { const r = document.querySelector('#programRows tr'); (r.querySelector('button, a') || r).click(); return true; })()`);
      await sleep(2500);
      const href = await evaluate(`(document.querySelector('a.program-record__open') || {}).href || ''`);
      result.openInBuilder = { href: href.split('?')[1] || '' };
      if (href) {
        await navigate(href);
        await sleep(3500);
        Object.assign(result.openInBuilder, await bar());
        await fresh(P + 'compliance_validator.php');
        result.openInBuilder.thenCompliance = (await bar()).bar;
      }
      // The Builder's empty state (a program without a curriculum: --program=<id>) and the Assignment page of a program.
      await fresh(P + 'curriculum_builder.php?program_id=' + arg('program', '0'));
      await icons('emptyState');
      const hover = await evaluate(`(() => { const b = document.querySelector('[data-new-curriculum]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + 12, y: r.top + 12 }; })()`);
      if (hover) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hover }); await sleep(400); await icons('emptyStateHover'); }
      await fresh(P + 'academic_program_assignment.php?program=' + fx.PA);
      await icons('assignment');
      // End on a Reset, so no version stays saved for the test user.
      await fresh(urls[0]);
      await reset();
    }

    if (arg('probe', '') === 'versions') {
      // Selector footers (+ New curriculum / + New version) and the More menu in the version header, for this role.
      // With --builderflow=1 also the create and rename flows in the browser.
      report.versionsProbe = {};
      const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: code || k, windowsVirtualKeyCode: { Escape: 27, Enter: 13, ArrowUp: 38, ArrowDown: 40 }[k] || 0, text: k === 'Enter' && type === 'keyDown' ? '\r' : undefined }); };
      const openLevel = async index => {
        await evaluate(`(() => { const c = document.querySelector('.csms-ctx-change'); if (c) c.click(); return true; })()`);
        await sleep(300);
        await evaluate(`document.querySelectorAll('.csms-ctx-trigger')[${index}].click(); true`);
        await sleep(1500);
      };
      const levelState = index => evaluate(`(() => { const f = document.querySelectorAll('.csms-ctx-field')[${index}]; const b = f.querySelector('.csms-ctx-footer-btn'); const foot = f.querySelector('.csms-ctx-footer'); return { footer: foot.hidden ? '' : b.textContent, options: [...f.querySelectorAll('[role=option]')].map(o => o.textContent.trim().replace(/\\s+/g, ' ')).slice(0, 8) }; })()`);
      const openMore = async () => {
        await evaluate(`(() => { const b = document.getElementById('builderMoreBtn'); b.focus(); b.click(); return true; })()`);
        await sleep(300);
      };
      const moreItems = () => evaluate(`[...document.querySelectorAll('#builderMoreMenu [role=menuitem]')].map(x => x.textContent.trim())`);
      for (const width of widths) {
        const result = {};
        await setWidth(width);
        await navigate(base + urls[0]);
        await sleep(3000);
        result.page = await evaluate(`({ oldButtons: !!document.getElementById('builderVersionsOpen') || !!document.getElementById('builderVersionsModal') || !!document.getElementById('builderNewCurriculum'), more: !document.getElementById('builderMore').hidden, overflow: document.documentElement.scrollWidth > innerWidth, title: document.getElementById('builderVersionTitle').textContent })`);
        result.header = await evaluate(`(() => { const top = e => Math.round(e.getBoundingClientRect().bottom); return { line: document.querySelector('.csms-ctx-summary').innerText.replace(/\\s+/g, ' ').trim(), buttons: [...document.querySelectorAll('.builder-header__actions :is(a, button)')].map(b => b.textContent.trim() + (b.classList.contains('primary-action-button') ? ' (primary)' : '')), oneRow: Math.abs(top(document.querySelector('.csms-ctx')) - top(document.querySelector('.builder-header__actions'))) < 8 }; })()`);
        await shotView(path.join(out, `${role}-header-more-${width}.png`));
        if (result.page.more) {
          await openMore();
          result.more = await moreItems();
          await shotView(path.join(out, `${role}-more-menu-${width}.png`));
          await key('Escape');
          await sleep(300);
          result.moreClosed = await evaluate(`({ hidden: document.getElementById('builderMoreMenu').hidden, focus: document.activeElement.id })`);
        }
        await openLevel(2);
        result.versionLevel = await levelState(2);
        await shotView(path.join(out, `${role}-version-dropdown-${width}.png`));
        await key('Escape');
        await sleep(300);
        await openLevel(1);
        result.curriculumLevel = await levelState(1);
        await shotView(path.join(out, `${role}-curriculum-dropdown-${width}.png`));
        // The foot action stays when a search finds nothing; ArrowDown past the last option reaches it and Enter opens the form (nothing is saved).
        await send('Input.insertText', { text: 'zzzz' });
        await sleep(1500);
        result.curriculumFiltered = await evaluate(`(() => { const f = document.querySelectorAll('.csms-ctx-field')[1]; const r = f.querySelector('.csms-ctx-footer').getBoundingClientRect(); return { options: f.querySelectorAll('[role=option]').length, footerVisible: r.height > 0 && r.bottom <= innerHeight }; })()`);
        await key('Escape');
        await sleep(300);
        if (result.curriculumLevel.footer) {
          await openLevel(1);
          for (let i = 0; i < 60 && !(await evaluate(`document.activeElement.classList.contains('csms-ctx-footer-btn')`)); i += 1) await key('ArrowDown');
          result.footerFocused = await evaluate(`document.activeElement.textContent`);
          await key('Enter');
          await sleep(2000);
          result.keyboardDialog = await evaluate(`({ open: !document.getElementById('builderCurriculumModal').hidden, title: document.getElementById('builderCurriculumTitle').textContent, program: document.querySelector('#builderCurriculumForm [name=academic_program_id]').selectedOptions[0]?.textContent })`);
          await key('Escape');
          await sleep(400);
          result.focusAfterDialog = await evaluate(`document.activeElement.className`);
        }
        if (arg('builderflow', '') === '1' && width === widths[0]) {
          const stamp = String(Date.now()).slice(-5);
          const clickFooter = async index => { await openLevel(index); await evaluate(`document.querySelectorAll('.csms-ctx-footer-btn')[${index}].click(); true`); await sleep(1200); };
          const submit = async (form, fields) => { await evaluate(`(() => { const f = document.getElementById('${form}'); ${Object.entries(fields).map(([n, v]) => `f.elements.${n}.value = '${v}';`).join(' ')} f.requestSubmit(); return true; })()`); await sleep(3500); };
          const where = () => evaluate(`({ url: location.search, title: document.getElementById('builderVersionTitle').textContent, selector: [...document.querySelectorAll('.csms-ctx-sum-value')].map(v => v.textContent).join(' / ') })`);
          if (result.curriculumLevel.footer) {
            await clickFooter(1);
            result.newCurriculumDialog = await evaluate(`({ title: document.getElementById('builderCurriculumTitle').textContent, program: document.querySelector('#builderCurriculumForm [name=academic_program_id]').selectedOptions[0]?.textContent })`);
            await shotView(path.join(out, `${role}-new-curriculum-${width}.png`));
            await submit('builderCurriculumForm', { curriculum_code: 'P5-' + stamp, curriculum_name: 'Probe curriculum ' + stamp, first_version_label: 'P5V1-' + stamp });
            result.afterCurriculum = await where();
          }
          // New version from the Version dropdown.
          await clickFooter(2);
          await shotView(path.join(out, `${role}-new-version-${width}.png`));
          await submit('builderVersionForm', { version_label: 'P5V-' + stamp });
          result.afterVersion = await where();
          // Rename version from More.
          await openMore();
          result.moreOnNew = await moreItems();
          await evaluate(`[...document.querySelectorAll('#builderMoreMenu [role=menuitem]')].find(x => x.textContent === 'Rename version').click(); true`);
          await sleep(600);
          result.renameDialog = await evaluate(`({ title: document.getElementById('builderVersionFormTitle').textContent, label: document.querySelector('#builderVersionForm [name=version_label]').value, yearHidden: document.getElementById('builderVersionYearField').hidden })`);
          await shotView(path.join(out, `${role}-rename-version-${width}.png`));
          await submit('builderVersionForm', { version_label: 'P5R-' + stamp });
          result.afterRename = await where();
          // Rename curriculum from More (the server may refuse it, e.g. when a protected version exists).
          await openMore();
          await evaluate(`[...document.querySelectorAll('#builderMoreMenu [role=menuitem]')].find(x => x.textContent === 'Rename curriculum').click(); true`);
          await sleep(1500);
          await shotView(path.join(out, `${role}-rename-curriculum-${width}.png`));
          await submit('builderCurriculumForm', { curriculum_name: 'Probe renamed ' + stamp });
          result.afterCurriculumRename = await evaluate(`({ url: location.search, error: (document.querySelector('#builderCurriculumForm .form-error') || {}).textContent || '', dialogOpen: !document.getElementById('builderCurriculumModal').hidden, selector: document.getElementById('curriculumSearch').value })`);
          await shotView(path.join(out, `${role}-rename-curriculum-result-${width}.png`));
        }
        report.versionsProbe[width] = result;
      }
    }

    if (arg('probe', '') === 'subjects') {
      // Subjects overview: one search box (real typing, 300 ms debounce), the Academic Programs level tabs with pills, no header
      // New subject (it sits in the opened program and the unplaced list). Read-only: nothing is created or changed.
      report.subjectsProbe = {};
      const page = `${base}/modules/curriculum/pages/subjects.php`;
      const key = async (k, code, vk, text) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: code || k, windowsVirtualKeyCode: vk, text: type === 'keyDown' ? text : undefined }); };
      const facts = () => evaluate(`(() => {
        const vis = e => !!e && !e.closest('[hidden]') && e.getClientRects().length > 0;
        const tabs = [...document.querySelectorAll('#cardLevel [data-program-tab]')].map(b => ({ text: b.innerText.replace(/\\s+/g, ' ').trim(), pressed: b.getAttribute('aria-pressed') }));
        const cards = [...document.querySelectorAll('#cardGroups .csms-program-card')].filter(vis).map(c => (c.querySelector('.csms-program-card__code') || c.querySelector('.csms-program-card__name')).textContent.trim());
        const hits = [...document.querySelectorAll('#subjectMatchesList .subject-hit')].filter(vis).map(h => h.innerText.replace(/\\s+/g, ' ').trim());
        const empty = document.getElementById('cardNoMatch');
        return { url: location.search, value: document.getElementById('subjectFind').value, placeholder: document.getElementById('subjectFind').placeholder, tabs, group: document.getElementById('cardLevel').getAttribute('role') + '|' + document.getElementById('cardLevel').getAttribute('aria-label'),
          cards, hits, matchesHead: vis(document.getElementById('subjectMatchesHead')) ? document.getElementById('subjectMatchesHead').innerText.replace(/\\s+/g, ' ') : null,
          empty: vis(empty) ? empty.innerText.replace(/\\s+/g, ' ').trim() : null, status: document.getElementById('cardStatus').textContent,
          headerNew: !!document.querySelector('.mapping-workspace-header #newSubjectButton'), newVisible: vis(document.getElementById('newSubjectButton')),
          oldControls: ['cardFilter', 'cardFilterWrap', 'cardCount', 'findResults'].filter(id => document.getElementById(id)),
          overflow: document.documentElement.scrollWidth > innerWidth, contentOverflow: (() => { const c = document.querySelector('main.content'); return c ? c.scrollWidth - c.clientWidth : 0; })() };
      })()`);
      const typeSearch = async q => {
        await evaluate(`(() => { const i = document.getElementById('subjectFind'); i.focus(); i.select(); return true; })()`);
        await key('Backspace', 'Backspace', 8);
        if (q) await send('Input.insertText', { text: q });
        await sleep(1600);
      };
      const tab = async level => { await evaluate(`document.querySelector('#cardLevel [data-program-tab="${level}"]').click(); true`); await sleep(1100); };
      const tabStyles = () => evaluate(`(() => { const cs = (e, p) => e ? Object.fromEntries(p.map(k => [k, getComputedStyle(e)[k]])) : null; const g = document.querySelector('.program-tabs'); const on = g.querySelector('.program-tab[aria-pressed="true"]'), off = g.querySelector('.program-tab[aria-pressed="false"]');
        const P = ['fontSize', 'fontWeight', 'fontFamily', 'height', 'paddingTop', 'paddingLeft', 'borderRadius', 'backgroundColor', 'color', 'boxShadow', 'gap'];
        return { group: cs(g, ['backgroundColor', 'padding', 'borderRadius', 'gap', 'display']), on: cs(on, P), off: cs(off, P), pill: cs(on.querySelector('.program-tab__count'), ['fontSize', 'fontWeight', 'paddingLeft', 'borderRadius', 'backgroundColor', 'color', 'minWidth']), role: g.getAttribute('role'), label: g.getAttribute('aria-label') }; })()`);
      const crop = async (file, selector) => {
        const box = await evaluate(`(() => { const e = document.querySelector('${selector}'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
        await sleep(200);
        const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.w + 16, height: box.h + 16, scale: 2 } });
        fs.writeFileSync(path.join(out, file), Buffer.from(r.data, 'base64'));
      };
      for (const width of widths) {
        issues = [];
        await setWidth(width);
        const res = {};
        await navigate(page);
        await sleep(2200);
        res.overview = await facts();
        await shotView(path.join(out, `${role}-subjects-overview-${width}.png`));
        res.subjectTabs = await tabStyles();
        await crop(`${role}-tabs-subjects-${width}.png`, '.program-tabs');
        for (const level of ['college', 'shs', '']) { await tab(level); res['tab_' + (level || 'all')] = await facts(); if (level) await shotView(path.join(out, `${role}-subjects-tab-${level}-${width}.png`)); }
        for (const q of ['CC101', 'Computing', 'BSIT', 'Information Technology', 'zzqx']) {
          await typeSearch(q);
          const name = q.replace(/\W+/g, '');
          res['q_' + name] = await facts();
          await shotView(path.join(out, `${role}-subjects-q-${name}-${width}.png`));
          if (q === 'Computing' || q === 'BSIT') {
            for (const level of ['college', 'shs']) { await tab(level); res['q_' + name + '_' + level] = await facts(); await shotView(path.join(out, `${role}-subjects-q-${name}-${level}-${width}.png`)); }
            await tab('');
          }
        }
        // Escape clears and restores the normal overview; then the same through an emptied box.
        await evaluate(`document.getElementById('subjectFind').focus(); true`);
        await key('Escape', 'Escape', 27);
        await sleep(1600);
        res.afterEscape = await facts();
        await typeSearch('BSIT'); await typeSearch('');
        res.afterClear = await facts();
        // Keyboard: Tab from the search box reaches the first tab; Enter and Space press a tab.
        await evaluate(`document.getElementById('subjectFind').focus(); true`);
        await key('Tab', 'Tab', 9);
        res.tabFromSearch = await evaluate(`document.activeElement.innerText.replace(/\\s+/g, ' ').trim()`);
        await key('Tab', 'Tab', 9);
        await key('Enter', 'Enter', 13, '\r');
        await sleep(1100);
        res.enterOnCollege = (await facts()).tabs;
        await key('Tab', 'Tab', 9);
        await key(' ', 'Space', 32, ' ');
        await sleep(1100);
        res.spaceOnShs = (await facts()).tabs;
        // Opened program and the unplaced list: New subject is there.
        await navigate(page + '?program_id=109');
        await sleep(4500);
        res.program = await facts();
        await shotView(path.join(out, `${role}-subjects-program-${width}.png`));
        await navigate(page + '?view=unplaced');
        await sleep(2000);
        res.unplaced = await facts();
        await shotView(path.join(out, `${role}-subjects-unplaced-${width}.png`));
        // Academic Programs, for the side-by-side tab comparison.
        await navigate(`${base}/modules/curriculum/pages/academic_programs.php`);
        await sleep(1800);
        res.programTabs = await tabStyles();
        res.programTabTexts = await evaluate(`[...document.querySelectorAll('[data-program-tab]')].map(b => b.innerText.replace(/\\s+/g, ' ').trim())`);
        await crop(`${role}-tabs-academic-programs-${width}.png`, '.program-tabs');
        await shotView(path.join(out, `${role}-academic-programs-${width}.png`));
        res.issues = issues.slice();
        report.subjectsProbe[width] = res;
      }
    }

    if (arg('probe', '') === 'ctxlayout') {
      // Phase 1 geometry of the context picker on each page: field boxes, label and separator styles, gaps.
      report.ctxLayout = {};
      for (const url of urls) {
        for (const width of widths) {
          await setWidth(width);
          await navigate(base + url);
          await sleep(2500);
          await evaluate(`(() => { const c = document.querySelector('.csms-ctx-change'); if (c) c.click(); return true; })()`);
          await sleep(300);
          report.ctxLayout[url + '@' + width] = await evaluate(`(() => { const r = e => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; }; const root = document.querySelector('.csms-ctx-root'); if (!root) return null; const fields = [...root.querySelectorAll('.csms-ctx-field')]; const l = root.querySelector('.csms-ctx-label'); const s = root.querySelector('.csms-ctx-sep'); const t = root.querySelector('.csms-ctx-trigger'); const cs = e => getComputedStyle(e); return { root: r(root), bg: cs(root).backgroundColor, pad: cs(root).padding, fields: fields.map(r), label: [cs(l).fontSize, cs(l).fontWeight, cs(l).color, l.textContent], sep: s ? [cs(s).fontSize, s.textContent] : null, trigger: [cs(t).height, cs(t).fontSize, cs(t).borderRadius] }; })()`);
          await shotView(path.join(out, `${role}-ctx-` + url.replace(/[^a-z0-9]+/gi, '_').slice(-40) + `-${width}.png`));
        }
      }
    }

    if (arg('probe', '') === 'sidebaractive') {
      // Active sidebar item: no edge bar, fill/bold/colour kept, aria-current kept, icon and text positions. No screenshots.
      report.sidebarActive = {};
      for (const url of urls) {
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(1200);
        report.sidebarActive[url] = await evaluate(`(() => { const a = document.querySelector('#sidebar .sidebar-item.active, #sidebar .sidebar-submenu-item.active'); if (!a) return null; const g = a.closest('.nav-group') || a; const cs = getComputedStyle(g), ca = getComputedStyle(a); const r = e => Math.round(e.getBoundingClientRect().left); const other = [...document.querySelectorAll('#sidebar .sidebar-item:not(.active)')].find(x => x.offsetParent);
          return { label: a.textContent.trim(), ariaCurrent: a.getAttribute('aria-current'), groupShadow: cs.boxShadow, itemShadow: ca.boxShadow, before: getComputedStyle(a, '::before').content, bg: cs.backgroundColor, weight: ca.fontWeight, color: ca.color, iconColor: getComputedStyle(a.querySelector('i')).color,
            iconLeft: r(a.querySelector('i')), otherIconLeft: other ? r(other.querySelector('i')) : null, paddingLeft: ca.paddingLeft, otherPaddingLeft: other ? getComputedStyle(other).paddingLeft : null }; })()`);
      }
    }

    if (arg('probe', '') === 'ctxfirst') {
      // First load of each --urls page in order, no reload: the context bar values once the saved context has been applied,
      // the page's "No curriculum version selected" state, and the saved context the server holds. No screenshots.
      report.ctxfirst = [];
      const state = () => evaluate(`(() => {
        const bar = document.querySelector('.csms-ctx'); const vis = id => { const e = document.getElementById(id); return !!e && !e.hidden && !!e.getClientRects().length; };
        const values = bar ? [...bar.querySelectorAll('.csms-ctx-field .csms-ctx-value')].map(x => x.textContent.trim()) : null;
        const summary = bar ? [...document.querySelectorAll('.csms-ctx-sum-value')].map(x => x.textContent.trim()) : null;
        return { path: location.pathname.split('/').pop(), search: location.search, http: document.title, values, summary,
          noVersion: ['exportEmpty', 'resultsNoVersion'].filter(vis), loading: ['resultsLoading'].filter(vis),
          exportEmpty: vis('exportEmpty') ? [...document.querySelectorAll('#exportEmpty strong, #exportEmpty span')].filter(e => !e.hidden).map(e => e.textContent.trim()) : null };
      })()`);
      for (const url of urls) {
        issues = [];
        // Steps between page loads: !clear (the bar's own "clear saved context" request) and !pick:<label> (choose a version
        // in the context bar on the current page, as a user would).
        if (url === '!clear') {
          report.ctxfirst.push({ step: url, result: await evaluate(`(() => { const s = document.querySelector('script[data-context-api]'); const b = new URLSearchParams({ action: 'save', module: 'builder', clear: '1', _csrf_token: s.dataset.csrfToken }); try { sessionStorage.clear(); } catch (e) {} return fetch(s.dataset.contextApi, { method: 'POST', body: b, credentials: 'same-origin' }).then(r => r.status); })()`) });
          continue;
        }
        // !pick:<label> picks a version; !pick0:/!pick1: a program / curriculum; !list2 opens the version list and reads it.
        if (url === '!list2') {
          if (!(await panelText())) await openField(2);   // the bar may already have opened it after a curriculum pick
          report.ctxfirst.push({ step: url, list: await panelText() });
          await evaluate('(() => { document.body.click(); return true; })()');
          continue;
        }
        const pickMatch = url.match(/^!pick([012]?):(.*)$/);
        if (pickMatch) {
          await evaluate('(() => { const c = document.querySelector(".csms-ctx-change"); if (c && c.offsetParent) c.click(); return true; })()');
          await sleep(400);
          await openField(pickMatch[1] === '' ? 2 : Number(pickMatch[1]));
          const picked = await clickOption(pickMatch[2]);
          await sleep(2000);
          report.ctxfirst.push(Object.assign({ step: url, picked }, await state()));
          continue;
        }
        await setWidth(widths[0]);
        // --fresh=1: as in a new tab (sessionStorage empty), so only the server-saved context can apply.
        if (arg('fresh', '') === '1') await evaluate('(() => { try { sessionStorage.clear(); } catch (e) {} return true; })()');
        await navigate(base + url);
        let st = null;
        for (let i = 0; i < 20; i += 1) {   // up to 8 s for the saved context to apply
          await sleep(400);
          st = await state();
          const v = st && (st.summary && st.summary.length ? st.summary : st.values);
          if (v && v.length === 3 && v.every(x => x && !/^Choose/.test(x)) && !(st.noVersion || []).length) break;
        }
        st.saved = await evaluate(`fetch('${base}/modules/curriculum/http/working_context_actions.php?action=read&module=builder', { credentials: 'same-origin' }).then(r => r.json()).then(d => d.context ? [d.rule, d.context.version.id, d.context.version.code].join(' ') : 'none').catch(e => 'err ' + e)`);
        st.url = url; st.issues = issues;
        report.ctxfirst.push(st);
      }
    }

    if (arg('probe', '') === 'rerender') {
      // Dashboards: after the first load and after every re-render (BSIT, then All programs, three times) the KPI row
      // is visible exactly once, no card repeats, and the row stays where the layout puts it. No screenshots.
      report.rerender = {};
      const count = () => evaluate(`(() => {
        const seen = e => e.getClientRects().length > 0, results = document.getElementById('dashboardResults');
        const rows = [...results.querySelectorAll('.csms-stat-row')].filter(seen);
        const tally = list => list.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {});
        return { rows: rows.length, kpis: tally([...results.querySelectorAll('.csms-stat')].filter(seen).map(x => x.querySelector('.csms-stat__label').textContent)),
          cards: tally([...results.querySelectorAll('.csms-card')].filter(seen).map(x => x.dataset.chart)),
          order: [...document.getElementById('analyticsGrid').children].map(x => x.dataset.chart),
          rowTop: rows.length ? Math.round(rows[0].getBoundingClientRect().top + scrollY) : null,
          firstCardTop: Math.round(((results.querySelector('#analyticsGrid .csms-card') || results).getBoundingClientRect().top) + scrollY) };
      })()`);
      const choose = code => evaluate(`(() => { const s = document.getElementById('dashboardProgram'); if (!s) return false;
        const o = [...s.options].find(x => ${JSON.stringify(code)} === 'all' ? x.value === 'all' : x.dataset.code === ${JSON.stringify(code)}); if (!o) return false;
        s.value = o.value; s.dispatchEvent(new Event('change')); return true; })()`);
      for (const url of urls) {
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(2500);
        const steps = [['load', await count()]];
        await sleep(5000);
        steps.push(['after wait', await count()]);
        for (let round = 1; round <= 3; round++) for (const code of ['BSIT', 'all']) {
          if (!await choose(code)) continue;
          await sleep(2000);
          steps.push([code + ' ' + round, await count()]);
        }
        report.rerender[url] = steps;
        for (const [step, c] of steps) {
          const wrong = [];
          if (c.rows !== 1) wrong.push('visible KPI rows ' + c.rows);
          if (Object.values(c.kpis).some(n => n !== 1)) wrong.push('repeated KPI ' + JSON.stringify(c.kpis));
          if (Object.values(c.cards).some(n => n !== 1)) wrong.push('repeated card ' + JSON.stringify(c.cards));
          if (c.rowTop >= c.firstCardTop) wrong.push('KPI row is not above the cards');
          if (role === 'acadoffice' && c.order.slice(0, 2).join() !== 'review_outcomes,curriculum_status') wrong.push('the two charts are not the first cards');
          if (wrong.length) report.failures.push(`${role} ${url} ${step}: ${wrong.join('; ')}`);
        }
      }
    }

    if (arg('probe', '') === 'staffheader') {
      // Staff header: pickers on the title row, one line; closed texts short, open lists full; Version only with a program. No screenshots.
      report.staffHeader = {};
      for (const url of urls) for (const width of widths) {
        await setWidth(width);
        await navigate(base + url);
        await sleep(1800);
        const read = () => evaluate(`(() => {
          const box = e => e.getBoundingClientRect(), head = document.querySelector('.csms-dash-header'), title = head.firstElementChild, form = document.getElementById('dashboardFilter');
          const triggers = [...form.querySelectorAll('.csms-picker__trigger')].filter(t => t.getClientRects().length);
          return { sameRow: box(form).top < box(title).bottom && box(form).left >= box(title).right - 1, right: Math.round(box(head).right - box(form).right),
            lines: new Set(triggers.map(t => Math.round(box(t).top))).size, closed: triggers.map(t => t.innerText.trim()), w: triggers.map(t => Math.round(box(t).width)), h: triggers.map(t => Math.round(box(t).height)),
            versionShown: !!document.getElementById('dashboardVersionWrap').getClientRects().length, value: document.getElementById('dashboardVersion').value,
            overflow: document.documentElement.scrollWidth > innerWidth };
        })()`);
        const open = index => evaluate(`(() => { const u = [...document.querySelectorAll('#dashboardFilter .csms-picker')][${index}]; u.querySelector('.csms-picker__trigger').click();
          const p = u.querySelector('.csms-picker__panel'), r = p.getBoundingClientRect(); const rows = [...p.querySelectorAll('[role=option]')]; const out = { rows: rows.length, sample: (rows[1] || rows[0]).innerText.split(String.fromCharCode(10)).join(' | '), chips: p.querySelectorAll('[role=option] .csms-chip').length, search: !!p.querySelector('input[type=search]'), inView: r.left >= 0 && r.right <= innerWidth };
          u.querySelector('.csms-picker__trigger').click(); return out; })()`);
        const state = await read();
        state.programList = await open(0);
        if (state.versionShown) state.versionList = await open(1);
        report.staffHeader[url + '@' + width] = state;
        const program = /program=/.test(url), wrong = [];
        if (!state.sameRow || state.lines !== 1 || state.overflow) wrong.push('pickers are not on the title row');
        if (state.versionShown !== program) wrong.push('version picker visibility');
        if (program && (state.closed[0] !== 'BSIT' || / \(|·\s*(Draft|Active)\s*\(/.test(state.closed[1]) || state.versionList.chips !== state.versionList.rows || !state.versionList.inView)) wrong.push('version picker texts');
        if (!state.programList.search || !state.programList.sample.includes('|') || !state.programList.inView) wrong.push('program list');
        if (wrong.length) report.failures.push(`${role} ${url} @${width}: ${wrong.join('; ')}`);
      }
    }

    if (arg('probe', '') === 'faculty') {
      // Faculty dashboard: cards, selector, KPI texts, and the charts following a click on the approved list. No screenshots.
      report.faculty = {};
      for (const url of urls) {
        await setWidth(widths[0]);
        issues = [];
        await navigate(base + url);
        await sleep(2200);
        const read = () => evaluate(`(() => { const r = document.getElementById('dashboardResults'), cards = [...r.querySelectorAll('.csms-card')];
          return { kpis: [...r.querySelectorAll('.csms-stat')].map(x => x.innerText.split(String.fromCharCode(10)).join(' | ')), versionPicker: !!document.getElementById('dashboardVersion'),
            cards: cards.map(c => { const b = c.getBoundingClientRect(); return { key: c.dataset.chart, box: Math.round(b.top + scrollY) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height), canvases: c.querySelectorAll('canvas').length,
              sub: (c.querySelector('.csms-card__desc') || {}).textContent || '', title: c.querySelector('.csms-card__title').innerText.trim(), selector: c.querySelectorAll('.csms-card__select').length, state: (c.querySelector('.csms-state-compact') || {}).textContent || '' }; }),
            rows: [...r.querySelectorAll('li[data-version]')].map(x => (x.classList.contains('is-selected') ? '* ' : '') + x.querySelector('strong').textContent),
            banned: /pending|not available/i.test(r.innerText), overflow: document.documentElement.scrollWidth > innerWidth, search: location.search }; })()`);
        const out = { load: await read() };
        if (out.load.rows.length > 1) {
          await evaluate(`document.querySelectorAll('#dashboardResults li[data-version]')[1].querySelector('.csms-queue__select').click(); true`);
          await sleep(2000);
          out.clicked = await read();
          const term = s => s.cards.find(c => c.key === 'term_load').sub;
          if (term(out.clicked) === term(out.load) || !out.clicked.rows[1].startsWith('* ')) report.failures.push(`${role} ${url}: charts did not follow the list click`);
        }
        out.issues = issues.slice();
        if (out.load.versionPicker || out.load.banned || out.load.overflow || out.issues.length) report.failures.push(`${role} ${url}: version picker, banned label, overflow or script issue`);
        report.faculty[url] = out;
      }
    }

    if (arg('probe', '') === 'superdash') {
      // Role dashboards (Super Admin, Admin): card order, two per row, checks, charts or empty states, for each --urls page. No screenshots.
      report.superdash = {};
      for (const url of urls) for (const width of widths) { const key = url + '@' + width;
        issues = [];
        await setWidth(width);
        await navigate(base + url);
        await sleep(2200);
        report.superdash[key] = (await evaluate(`(() => { try {
          const grid = document.getElementById('analyticsGrid');
          const cards = [...grid.children].map(c => { const b = c.getBoundingClientRect(); return { key: c.dataset.chart, top: Math.round(b.top + scrollY), left: Math.round(b.left), w: Math.round(b.width), h: Math.round(b.height),
            canvases: c.querySelectorAll('canvas').length, empty: (c.querySelector('.csms-state-compact, .csms-state__reason') || {}).textContent || '',
            link: (c.querySelector('.csms-card__link') || {}).textContent ? c.querySelector('.csms-card__link').textContent.trim() : '', table: !!c.querySelector('details summary'),
            legend: [...c.querySelectorAll('.csms-legend li')].map(l => l.textContent.trim()), infos: c.querySelectorAll('.csms-info').length, swatches: [...c.querySelectorAll('.csms-legend__swatch')].map(x => getComputedStyle(x).backgroundColor).join(' '), bodyH: Math.round((c.querySelector('.csms-card__body') || c).getBoundingClientRect().height), kids: [...(c.querySelector('.csms-card__body') || c).children].map(k => k.className + ':' + Math.round(k.getBoundingClientRect().height)).join(','), gapAbove: (() => { const bd = c.querySelector('.csms-card__body'), f = bd && bd.firstElementChild; return f ? Math.round(f.getBoundingClientRect().top - bd.getBoundingClientRect().top) : null; })(), note: [...c.querySelectorAll('.csms-card__line, .csms-card__aside > p')].map(x => x.textContent.trim()).join(' ¦ '), items: [...c.querySelectorAll('.csms-list li strong, .csms-queue li, .csms-facts > div')].map(x => x.innerText.split(String.fromCharCode(10)).join(' | ')), axis: [...c.querySelectorAll('canvas')].map(x => window.Chart && Chart.getChart(x) ? (Chart.getChart(x).data.labels || []).join(', ') : '') }; });
          return { columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length, pairs: grid.classList.contains('csms-chart-grid--pairs'),
            stats: [...document.querySelectorAll('#dashboardResults .csms-stat')].map(x => x.innerText.split(String.fromCharCode(10)).join(' | ')),
            checks: [...document.querySelectorAll('.csms-checks li')].map(li => ({ text: li.innerText.split(String.fromCharCode(10)).join(' | '), href: (li.querySelector('a') || {}).href || null, clear: li.classList.contains('is-clear') })),
            filter: !!document.getElementById('dashboardProgram'), statInfos: document.querySelectorAll('#metricGrid .csms-info').length, listsGrid: document.getElementById('dashboardLists').children.length,
            overflowX: document.documentElement.scrollWidth > innerWidth, cards }; } catch (e) { return { error: String(e) }; }
        })()`)) || { error: "no result" };
        report.superdash[key].issues = issues;
      }
    }

    if (arg('probe', '') === 'fonts') {
      // Every visible text node: first font family and size. Lists anything not DM Sans / Newsreader, or below 12 px.
      report.fontProbe = {};
      for (const url of urls) {
        await setWidth(widths[0]);
        await navigate(base + url);
        await sleep(1800);
        report.fontProbe[url] = await evaluate(`(() => { const out = { families: {}, small: {}, ready: document.fonts.check('14px "DM Sans"') && document.fonts.check('14px "Newsreader"') }; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (!n.textContent.trim()) continue; const e = n.parentElement; if (!e || ['SCRIPT','STYLE','NOSCRIPT','OPTION'].includes(e.tagName) || !e.getClientRects().length) continue; const c = getComputedStyle(e); if (c.visibility === 'hidden' || e.closest('.sr-only, .visually-hidden')) continue; const f = c.fontFamily.split(',')[0].replace(/"/g, '').trim(); out.families[f] = (out.families[f] || 0) + 1; const s = parseFloat(c.fontSize); if (s < 12) { const k = (e.className && String(e.className).split(' ')[0] || e.tagName) + ' ' + c.fontSize; out.small[k] = (out.small[k] || 0) + 1; } } return out; })()`);
      }
    }

    if (arg('probe', '') === 'builder') {
      // Curriculum Builder: header, tabs and the first action's dialog, for each URL (one version each) and width.
      report.builderProbe = {};
      const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: code || k }); };
      for (const url of urls) {
        for (const width of widths) {
          issues = [];
          await setWidth(width);
          await navigate(base + url);
          await sleep(3200);
          const collect = `(() => { const t = id => (document.getElementById(id) || {}).textContent || ''; const v = document.getElementById('builderVersion');
            return { shown: v && !v.hidden, state: t('builderState').slice(0, 120), title: t('builderVersionTitle'), sub: t('builderVersionSub'), lastEdit: t('builderLastEdit'), summary: (() => { const s = document.querySelector('.csms-ctx-summary'); return s && !s.hidden ? s.innerText.replace(/[\\r\\n]+/g, ' | ') : ''; })(), chips: [...document.querySelectorAll('.csms-ctx-summary .csms-chip')].map(x => x.className.split('--')[1] + ':' + x.textContent), badges: [...document.querySelectorAll('#builderVersionBadges .status-badge')].map(b => b.textContent.trim()).join(' | '),
              steps: [...document.querySelectorAll('.builder-step')].map(s => (s.classList.contains('is-done') ? 'done:' : s.classList.contains('is-current') ? 'now:' : 'todo:') + s.querySelector('.builder-step__name').firstChild.textContent.trim()),
              units: t('builderUnits'), target: t('builderTarget'), conflicts: t('builderConflicts').trim(),
              actions: [...document.querySelectorAll('#builderActions button')].map(b => b.textContent.trim()), next: document.getElementById('builderNext').hidden ? '' : t('builderNext'),
              links: [...document.querySelectorAll('#builderLinks a')].map(a => a.textContent.trim()), note: t('builderPlanNote').trim(),
              terms: document.querySelectorAll('.builder-term').length, subjects: document.querySelectorAll('.builder-subjects tbody tr').length, flags: document.querySelectorAll('.builder-subjects tbody tr.has-conflict').length,
              overflow: document.documentElement.scrollWidth > innerWidth, tabs: [...document.querySelectorAll('.builder-tabs [role=tab]')].map(b => b.textContent) }; })()`;
          const result = { page: await evaluate(collect) };
          await shotView(path.join(out, `${role}-builder-${url.match(/version_id=(\d+)/)[1]}-${width}.png`));
          await evaluate(`window.scrollTo(0, 0); true`);
          await shotView(path.join(out, `${role}-builder-selector-summary-${width}.png`));
          await evaluate(`document.querySelector('.csms-ctx-change').click(); true`);
          await sleep(300);
          result.phase1 = await evaluate(`({ fields: document.querySelectorAll('.csms-ctx-field').length && getComputedStyle(document.querySelector('.csms-ctx-field')).display !== 'none', summaryHidden: document.querySelector('.csms-ctx-summary').hidden, done: !document.querySelector('.csms-ctx-done').hidden, reset: !document.querySelector('.csms-ctx-reset').hidden })`);
          await shotView(path.join(out, `${role}-builder-selector-edit-${width}.png`));
          await evaluate(`document.querySelector('.csms-ctx-done').click(); true`);
          await sleep(300);
          result.phase2again = await evaluate(`!document.querySelector('.csms-ctx-summary').hidden`);
          if (arg('builderflow', '') === '1' && result.page.actions.length) {
            await evaluate(`document.querySelector('#builderActions button').click(); true`);
            await sleep(1500);
            result.dialog = await evaluate(`(() => { const m = document.querySelector('.curriculum-modal:not([hidden])'); return m ? { id: m.id, title: m.querySelector('h2').textContent, text: m.querySelector('form') ? m.querySelector('form').innerText.slice(0, 260) : '' } : null; })()`);
            await shotView(path.join(out, `${role}-builder-dialog-${url.match(/version_id=(\d+)/)[1]}-${width}.png`));
            result.dialogAttach = await evaluate(`(() => { const b = document.getElementById('builderClassifyAttachOpen'); if (!b || b.offsetParent === null) return null; b.click(); return true; })()`);
            if (result.dialogAttach) { await sleep(900); result.dialogAttach = await evaluate(`document.querySelector('.curriculum-modal:not([hidden])').id`); }
            await evaluate(`document.querySelector('.curriculum-modal:not([hidden]) [data-modal-close]').click(); true`);
            await sleep(300);
          }
          const tag = url.match(/version_id=(\d+)/)[1];
          await evaluate(`document.querySelector('.builder-tabs').scrollIntoView(); window.scrollBy(0, -70); true`);
          await sleep(200);
          await shotView(path.join(out, `${role}-builder-plan-${tag}-${width}.png`));
          result.search = await evaluate(`(() => { const box = document.getElementById('builderPlanSearch'); const st = () => document.getElementById('builderPlanSearchStatus').textContent; const marked = () => document.querySelectorAll('tr.is-match, tr.is-dimmed').length; const key = (k, s) => box.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: !!s, bubbles: true })); box.value = 'GE1'; box.dispatchEvent(new Event('input')); const typing = marked(); key('Enter'); const one = st() + '/' + document.querySelectorAll('tr.is-dimmed').length; key('Escape'); const esc = marked() + ':' + box.value; box.value = 'GE'; box.dispatchEvent(new Event('input')); key('Enter'); const a = st(); key('Enter'); const b = st(); key('ArrowDown'); const c = st(); key('ArrowUp'); const d = st(); key('Enter', true); const e = st(); return { typing, one, esc, steps: [a, b, c, d, e], access: document.getElementById('builderAccessBadge').textContent.trim() }; })()`);
          await sleep(700);
          result.searchCentred = await evaluate(`(() => { const r = document.querySelector('tr.is-current-match'); if (!r) return null; const b = r.getBoundingClientRect(); return Math.round(Math.abs((b.top + b.bottom) / 2 - innerHeight / 2)); })()`);
          await shotView(path.join(out, `${role}-builder-search-${tag}-${width}.png`));
          await evaluate(`document.getElementById('tabDetails').click(); document.querySelector('.builder-tabs').scrollIntoView(); window.scrollBy(0, -70); true`);
          await sleep(300);
          await shotView(path.join(out, `${role}-builder-details-${tag}-${width}.png`));
          result.details = await evaluate(`({ facts: document.querySelectorAll('#builderDetails > div').length, refs: document.querySelectorAll('#builderReferences li.builder-source').length, attach: !!document.getElementById('builderAttachOpen') && !document.getElementById('builderAttachOpen').hidden })`);
          await evaluate(`document.getElementById('tabReview').click(); true`);
          await sleep(300);
          await shotView(path.join(out, `${role}-builder-review-${tag}-${width}.png`));
          result.conflictLabel = await evaluate(`(() => { document.getElementById('tabPlan').click(); const b = document.querySelector('.builder-conflict-btn'); if (!b) return null; const l = b.getAttribute('aria-label'); b.focus(); b.click(); return l; })()`);
          await sleep(500);
          result.conflictModal = result.conflictLabel ? await evaluate(`(() => { const m = document.getElementById('builderConflictModal'); try { return { open: !m.hidden, title: m.querySelector('h2').textContent, subject: document.getElementById('builderConflictSubject').textContent, cards: m.querySelectorAll('.builder-conflict-card').length, text: m.querySelector('.builder-conflict-body').innerText.replace(/\\s+/g, ' | ').slice(0, 420), titleFont: getComputedStyle(m.querySelector('h2')).fontFamily.split(',')[0] }; } catch (e) { return { error: String(e) }; } })()`) : null;
          if (result.conflictModal) {
            await shotView(path.join(out, `${role}-builder-conflict-modal-${tag}-${width}.png`));
            await key('Escape');
            await sleep(300);
            result.conflictClosed = await evaluate(`({ closed: document.getElementById('builderConflictModal').hidden, focusBack: document.activeElement && document.activeElement.className })`);
          }
          result.tabKeys = await evaluate(`(() => { const t = document.getElementById('tabReview'); t.focus(); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); const a = document.activeElement.id; document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); return [a, document.activeElement.id]; })()`);
          result.exportHref = await evaluate(`[...document.querySelectorAll('#builderLinks a')].filter(a => a.href.includes('curriculum_export')).map(a => a.getAttribute('href'))[0] || ''`);
          result.classifyAttach = await evaluate(`(() => { const b = document.getElementById('builderClassifyAttachOpen'); return b ? true : false; })()`);
          result.history = await evaluate(`document.querySelectorAll('#builderHistory li.builder-event').length + ':' + document.querySelector('#builderHistory').textContent.slice(0, 80)`);
          if (result.exportHref) {
            await navigate(base + '/modules/curriculum/pages/' + result.exportHref.replace(/&amp;/g, '&'));
            await sleep(3000);
            result.exportContext = await evaluate(`[...document.querySelectorAll('.csms-ctx-trigger')].map(t => t.textContent.trim())`);
            await shotView(path.join(out, `${role}-export-${tag}-${width}.png`));
          }
          result.issues = issues.slice();
          (report.builderProbe[url] = report.builderProbe[url] || {})[width] = result;
        }
      }
    }

    if (arg('picker', '') === '1') {
      // Dashboard Program / Strand picker: open, search, keyboard-select, then back/forward.
      const results = {};
      for (const width of widths) {
        issues = [];
        await setWidth(width);
        await navigate(`${base}/dashboard/dashboard.php`);
        await sleep(800);
        const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: code || k, windowsVirtualKeyCode: { ArrowDown: 40, Enter: 13, Escape: 27 }[k] || 0 }); };
        await evaluate(`document.querySelector('.csms-picker__trigger').click(); true`);
        await sleep(200);
        const opened = await evaluate(`({ expanded: document.querySelector('.csms-picker__trigger').getAttribute('aria-expanded'), focus: document.activeElement.className, count: document.querySelector('.csms-picker__count').textContent })`);
        await send('Input.insertText', { text: 'zzzz' });
        await sleep(300);
        const emptyText = await evaluate(`document.querySelector('.csms-picker .record-autocomplete-state').textContent`);
        await shot(path.join(out, `${role}-picker-empty-${width}.png`));
        await evaluate(`const s = document.querySelector('.csms-picker__search'); s.value = ''; s.dispatchEvent(new Event('input')); true`);
        await send('Input.insertText', { text: 'crim' });
        await sleep(300);
        const filtered = await evaluate(`document.querySelector('.csms-picker__count').textContent`);
        await shot(path.join(out, `${role}-picker-open-${width}.png`));
        await key('ArrowDown');
        await key('Enter');
        await sleep(1500);
        const chosen = await evaluate(`({ url: location.search, trigger: document.querySelector('.csms-picker__value').textContent, panelHidden: document.querySelector('.csms-picker__panel').hidden, focus: document.activeElement.className })`);
        await shot(path.join(out, `${role}-picker-chosen-${width}.png`));
        await evaluate('history.back(); true');
        await sleep(1500);
        const back = await evaluate(`({ url: location.search, trigger: document.querySelector('.csms-picker__value').textContent })`);
        results[width] = { opened, emptyText, filtered, chosen, back, issues };
      }
      report.picker = results;
    }

    if (idle && arg('nojs', '') === '1') {
      // Server-only check: JavaScript off, wait past the timeout, then request a page.
      const seconds = Number(idle);
      await send('Emulation.setScriptExecutionDisabled', { value: true });
      await navigate(`${base}/dashboard/dashboard.php`);
      const before = await evaluate('location.pathname');
      await sleep((seconds + 5) * 1000);
      await navigate(`${base}/dashboard/dashboard.php`);
      const after = await evaluate('location.pathname + location.search');
      report.idle = { javascript: false, seconds, before, afterIdlePlus5s: after };
    } else if (idle) {
      // Idle check with the warning. No input at all unless --stay=1, which clicks "Stay signed in" with a real
      // mouse click --stay-delay seconds after the warning opens. Records when the warning opens and what it
      // says, focus, whether the session is still alive past the original timeout, and when sign-out happens.
      const seconds = Number(idle);
      const stay = arg('stay', '') === '1';
      const stayDelay = Number(arg('stay-delay', '10'));
      issues = [];
      await setWidth(widths[0]);
      await navigate(base + '/dashboard/dashboard.php');
      const probe = () => evaluate('(() => { const d = document.getElementById("csmsSessionWarning"); const open = !!(d && d.open); const q = id => open ? d.querySelector("#" + id).textContent : null;' +
        ' return { path: location.pathname, open, count: q("csmsSessionWarningCount"), unit: q("csmsSessionWarningUnit"), title: q("csmsSessionWarningTitle"), text: q("csmsSessionWarningText"),' +
        ' buttons: open ? [...d.querySelectorAll("button")].map(b => b.textContent) : null, focus: open ? (document.activeElement && document.activeElement.id) : null,' +
        ' role: open ? d.getAttribute("role") : null, modal: open ? d.matches(":modal") : null }; })()').catch(() => null);
      const start = Date.now();
      const warnings = [];
      let loggedOutAt = null, stayAt = null, afterStay = null, alive = null, wasOpen = false, stayClicked = false;
      const deadline = seconds + (stay ? seconds : 0) + 90;
      while ((Date.now() - start) / 1000 < deadline) {
        await sleep(1000);
        const t = Math.round((Date.now() - start) / 1000);
        const state = await probe();
        if (!state) continue; // navigation in progress
        if (/signin\.php$/.test(state.path)) { loggedOutAt = t; break; }
        if (state.open && !wasOpen) {
          warnings.push({ at: t, count: state.count, unit: state.unit, title: state.title, text: state.text, buttons: state.buttons, focus: state.focus, role: state.role, modal: state.modal });
          await shot(path.join(out, role + '-timeout-warning-' + widths[0] + '-' + warnings.length + '.png'));
        }
        wasOpen = state.open;
        if (stay && !stayClicked && state.open && t >= warnings[0].at + stayDelay) {
          const spot = await evaluate('(() => { const b = document.getElementById("csmsSessionWarningStay"); const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const h = document.elementFromPoint(x, y); return { x, y, hitIsButton: h === b }; })()');
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
          stayClicked = true; stayAt = t;
          await sleep(1500);
          afterStay = await probe();
          afterStay.activeElement = await evaluate('document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null');
          afterStay.hitIsButton = spot.hitIsButton;
        }
        if (stay && stayClicked && alive === null && t >= seconds + 15) {
          // Past the original timeout: the session must still be valid (an authenticated request is not redirected).
          alive = { at: t, path: state.path, dialogOpen: state.open, server: await evaluate("fetch('" + base + "/dashboard/dashboard.php', { redirect: 'manual', credentials: 'include' }).then(r => r.type + ' ' + r.status)") };
        }
      }
      // Server-side check: once signed out, the old cookie must be rejected without JavaScript.
      const server = await evaluate("fetch('" + base + "/dashboard/dashboard.php', { redirect: 'manual', credentials: 'include' }).then(r => r.type + ' ' + r.status)");
      report.idle = { expectedSeconds: seconds, stay, warnings, stayAt, afterStay, aliveAfterOriginalTimeout: alive, loggedOutAt, serverAfterIdle: server, issues };
    }
    ws.close();
  } finally {
    edge.kill();
    fs.writeFileSync(path.join(out, `report-${role}.json`), JSON.stringify(report, null, 2));
    setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} }, 1500);
  }
  console.log(JSON.stringify({ role, login: report.login.ok,
    pages: report.pages.map(p => ({ url: p.url, width: p.width, issues: p.issues.length, overflow: p.horizontalOverflow, sidebar: p.sidebar && p.sidebar.status })),
    failures: report.failures,
    idle: report.idle }, null, 1));
  if (report.failures.length) { console.error('FAILED: ' + report.failures.join(' | ')); process.exitCode = 1; }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
