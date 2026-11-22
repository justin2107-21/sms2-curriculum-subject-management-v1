(function () {
    'use strict';
    // The labelled, read-only CHED CMO 25 s.2015 sample reference, shown the same way in every module that has a version picker.
    //
    // One mechanism for all modules: the shared Program / Curriculum / Version cascade already fires 'csms:curriculum-context-selection'
    // for every choice (picker click, saved context, address). When the chosen version carries record_source it is the reference:
    //   - a banner (role="note") is placed under the context bar,
    //   - <html data-csms-reference="1"> is set so a page can hide or explain write controls with CSS,
    //   - 'csms:reference-version' fires ({ reference: true|false }) so a page can show its own empty state.
    // The server stays the authority: every write for the reference is refused there whatever this script does.
    const LABEL = 'Reference - CHED sample';
    const SOURCE = 'CHED CMO 25 s.2015 sample - reference, not BCP data';
    const state = { reference: false, version: null };

    function banner() {
        let node = document.getElementById('csmsReferenceBanner');
        if (node) return node;
        node = document.createElement('div');
        node.id = 'csmsReferenceBanner';
        node.className = 'csms-reference-banner';
        node.setAttribute('role', 'note');
        node.hidden = true;
        node.innerHTML = '<p class="csms-reference-banner__title"><span class="csms-reference-banner__chip">' + LABEL + '</span> '
            + '<strong>' + SOURCE + '</strong></p>'
            + '<p class="csms-reference-banner__text">Read-only. This version shows what the CHED sample really contains; nothing on this page changes it, and it is never counted as BCP data.</p>';
        const anchor = document.querySelector('.csms-ctx-root') || document.querySelector('.mapping-context-bar, .pr-selectors, .grade-weighting-context-card');
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(node, anchor.nextSibling);
        else {
            const main = document.querySelector('main') || document.body;
            main.insertBefore(node, main.firstChild);
        }
        return node;
    }

    function set(reference, version) {
        if (state.reference === reference && (!reference || (state.version && version && state.version.id === version.id))) return;
        state.reference = reference;
        state.version = reference ? version : null;
        const node = banner();
        node.hidden = !reference;
        if (reference) document.documentElement.setAttribute('data-csms-reference', '1');
        else document.documentElement.removeAttribute('data-csms-reference');
        document.dispatchEvent(new CustomEvent('csms:reference-version', { detail: { reference, version: state.version } }));
    }

    document.addEventListener('csms:curriculum-context-selection', function (event) {
        const detail = event.detail || {};
        const index = Number(detail.index);
        if (index === 2 && detail.action !== 'clear' && detail.item) {
            const source = detail.item.record_source;
            set(source !== undefined && source !== null && String(source) !== '', { id: String(detail.item.id), code: detail.item.code || detail.item.version_label || '' });
        } else if (index <= 2) {
            set(false, null);
        }
    });

    window.CSMSReference = {
        label: LABEL,
        source: SOURCE,
        active: function () { return state.reference; },
        version: function () { return state.version; },
        // For a page that learns it from its own server response (a 'context' record carrying record_source / version_role).
        mark: function (reference, version) { set(Boolean(reference), reference ? (version || { id: '', code: '' }) : null); }
    };
}());
