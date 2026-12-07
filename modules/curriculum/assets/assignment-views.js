(function () {
    'use strict';
    // Academic Strand/Course Assignment is one page with two views: the program list (subject-catalog.js) and one program
    // (program-assignment.js). The address holds the state: ?level=&q= for the list, &program= for the opened program. This file switches
    // the views, keeps history and the list's scroll position, and owns the one subject dialog and the one assign dialog both views use.
    const root = document.getElementById('programAssignmentWorkspace'), ui = window.CurriculumUI, parts = window.CSMSSubjectForm;
    if (!root || !ui || !parts) return;
    const $ = id => document.getElementById(id);
    const SAVED = 'csms.assignment.list';
    const canBrowse = root.dataset.canBrowse === '1';
    const views = {};
    let restoring = false;

    const params = () => new URLSearchParams(window.location.search);
    // program_id and lvl / cf are the older names (redirects and links from other pages).
    const programId = () => { const p = params(), id = Number(p.get('program') || p.get('program_id')); return canBrowse && Number.isInteger(id) && id > 0 ? id : 0; };
    const filters = p => ({ level: p.get('level') || p.get('lvl') || 'all', q: p.get('q') || p.get('cf') || '' });
    function address({ level, q, program }) {
        const p = new URLSearchParams();
        if (level && level !== 'all') p.set('level', level);
        if (q) p.set('q', q);
        if (program) p.set('program', program);
        const query = p.toString();
        return window.location.pathname + (query ? '?' + query : '');
    }
    const saved = () => { try { return JSON.parse(window.sessionStorage.getItem(SAVED)); } catch (error) { return null; } };
    const save = value => { try { window.sessionStorage.setItem(SAVED, JSON.stringify(value)); } catch (error) { /* private mode: the address still holds the filters */ } };

    // The list's own history entry keeps its scroll position and Unassigned page.
    function remember() {
        if (restoring || programId() || !views.list) return;
        const kept = { scroll: Math.round(window.scrollY), page: views.list.page() };
        window.history.replaceState(kept, '');
        save({ ...views.list.filters(), ...kept });
    }
    async function render() {
        const id = programId();
        document.querySelectorAll('.curriculum-modal:not([hidden])').forEach(m => m.querySelector('.modal-close-button')?.click());
        root.dataset.view = id ? 'program' : 'cards';
        $('cardsView').hidden = Boolean(id);
        if ($('programView')) $('programView').hidden = !id;
        window.CSMSCIMF?.updateContext?.();
        if (id) { window.scrollTo(0, 0); await views.program.show(id); return; }
        const kept = window.history.state;
        restoring = true;
        try { await views.list.show(filters(params()), kept); window.scrollTo(0, kept?.scroll || 0); }
        finally { restoring = false; }
    }
    function openProgram(id) {
        remember();
        window.history.pushState({ fromList: true }, '', address({ ...views.list.filters(), program: id }));
        render();
    }
    // The in-page back button: the previous history entry when it is this list, else the list with the filters kept in the address or saved.
    function back() {
        if (window.history.state?.fromList) { window.history.back(); return; }
        const p = params(), last = saved();
        const target = p.has('level') || p.has('q') || !last ? filters(p) : last;
        const same = last && last.level === target.level && last.q === target.q;
        window.history.pushState(same ? { scroll: last.scroll, page: last.page } : null, '', address({ level: target.level, q: target.q }));
        render();
    }
    function listChanged() {
        if (programId()) return;
        window.history.replaceState(window.history.state, '', address(views.list.filters()));
        remember();
    }

    const reload = () => (programId() ? views.program : views.list).reload();
    const subjects = parts.create({ api: root.dataset.subjectApi, assignApi: root.dataset.assignmentApi, canCreate: root.dataset.canCreate === '1',
        canUpdate: root.dataset.canUpdate === '1', canAssign: root.dataset.canManage === '1', canBrowse, page: root.dataset.page, onSaved: reload });
    const assign = parts.assignDialog(root.dataset.assignmentApi, reload);
    window.CSMSPageCIMFContext = () => {
        const id = programId(), subject = subjects?.current()?.subject;
        return { ...(id ? { view: 'program', academic_program_id: id } : {}), ...(subject ? { subject_id: subject.id } : {}) };
    };
    window.CSMSAssignmentViews = { register: (name, view) => { views[name] = view; }, subjects, assign, openProgram, back, listChanged, address };

    document.addEventListener('DOMContentLoaded', () => {
        window.history.scrollRestoration = 'manual';
        const p = params();
        if (p.has('program_id') || p.has('lvl') || p.has('cf')) window.history.replaceState(window.history.state, '', address({ ...filters(p), program: programId() }));
        window.addEventListener('popstate', render);
        window.addEventListener('pagehide', remember);
        window.addEventListener('scroll', ui.debounce(remember, 150), { passive: true });
        // Program list: New subject, assigned to the programs / strands chosen in the form (at least one).
        $('newSubjectMainButton')?.addEventListener('click', () => subjects?.openCreate(null));
        $('backToList')?.addEventListener('click', event => {
            if (event.button || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault(); back();
        });
        const open = Number(root.dataset.openSubject);
        render();
        if (open > 0) subjects?.openDetails(open);
    });
}());
