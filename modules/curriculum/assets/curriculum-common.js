(function () {
    'use strict';

    const hamburger = document.getElementById('hamburgerBtn');
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');

    function updateSidebarState() {
        if (!hamburger || !sidebar) return;
        const expanded = !sidebar.classList.contains('collapsed');
        hamburger.setAttribute('aria-expanded', String(expanded));
        if (overlay) {
            overlay.classList.toggle('active', window.innerWidth <= 900 && expanded);
        }
    }

    if (sidebar && window.innerWidth <= 900) {
        sidebar.classList.add('collapsed');
    }
    if (hamburger && sidebar) {
        updateSidebarState();
        hamburger.addEventListener('click', function () {
            sidebar.classList.toggle('collapsed');
            updateSidebarState();
        });
    }
    if (overlay && sidebar) {
        overlay.addEventListener('click', function () {
            sidebar.classList.add('collapsed');
            updateSidebarState();
        });
    }
    window.addEventListener('resize', updateSidebarState);

    document.querySelectorAll('.dropdown-trigger').forEach(function (button) {
        button.addEventListener('click', function () {
            const menu = document.getElementById(button.dataset.target);
            if (!menu) return;
            const wasOpen = menu.classList.contains('open');
            document.querySelectorAll('.dropdown-menu.open').forEach(function (item) {
                item.classList.remove('open');
            });
            document.querySelectorAll('.sidebar-item.open').forEach(function (item) {
                item.classList.remove('open');
            });
            if (!wasOpen) {
                menu.classList.add('open');
                button.classList.add('open');
            }
        });
    });

    // A subject code for a table cell: escaped, with a break opportunity after each "/" (e.g. "CCS1102/<wbr>CC102"), so a long code wraps
    // there first and never runs into the next column (shared .csms-code-cell rules in css/csms-components.css).
    function codeHtml(code) {
        return escapeHtml(code).replaceAll('/', '/<wbr>');
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#039;');
    }

    class CurriculumRequestError extends Error {
        constructor(message, status, code, payload) {
            super(message);
            this.payload = payload || {};
            this.name = 'CurriculumRequestError';
            this.status = status;
            this.code = code || '';
        }
    }

    async function responsePayload(response) {
        try {
            return await response.json();
        } catch (error) {
            throw new CurriculumRequestError('The server returned an unreadable response.', response.status);
        }
    }

    async function fetchJson(endpoint, parameters) {
        const url = new URL(endpoint, window.location.href);
        Object.entries(parameters || {}).forEach(function ([key, value]) {
            if (value !== null && value !== undefined && value !== '') {
                url.searchParams.set(key, String(value));
            }
        });
        const response = await fetch(url, {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' }
        });
        const payload = await responsePayload(response);
        if (!response.ok || !payload.success) {
            throw new CurriculumRequestError(
                payload.message || 'The request could not be completed.',
                response.status, payload.error_code
            );
        }
        return payload;
    }

    async function postForm(endpoint, formData) {
        const token = document.querySelector('meta[name="csrf-token"]')?.content || '';
        const payloadData = formData instanceof FormData ? formData : new FormData();
        payloadData.set('_csrf_token', token);
        const response = await fetch(endpoint, {
            method: 'POST',
            body: payloadData,
            credentials: 'same-origin',
            headers: { Accept: 'application/json' }
        });
        const payload = await responsePayload(response);
        if (!response.ok || !payload.success) {
            throw new CurriculumRequestError(
                payload.message || 'The request could not be completed.',
                response.status, payload.error_code, payload
            );
        }
        return payload;
    }

    function showToast(message, type) {
        const labels = {
            success: 'Success',
            updated: 'Updated',
            warning: 'Attention',
            error: 'Unable to Complete'
        };
        const safeType = Object.prototype.hasOwnProperty.call(labels, type) ? type : 'success';
        let toast = document.querySelector('.toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.className = 'toast';
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            toast.innerHTML = '<div class="toast-label"><span class="toast-dot"></span>' +
                '<span class="toast-title"></span></div><div class="toast-msg"></div>';
            document.body.appendChild(toast);
        }
        toast.setAttribute('role', safeType === 'error' ? 'alert' : 'status');
        toast.setAttribute('aria-live', safeType === 'error' ? 'assertive' : 'polite');
        toast.querySelector('.toast-title').textContent = labels[safeType];
        toast.querySelector('.toast-msg').textContent = message;
        toast.className = 'toast ' + safeType;
        void toast.offsetWidth;
        toast.classList.add('show');
        clearTimeout(toast._hideTimer);
        toast._hideTimer = setTimeout(function () { toast.classList.remove('show'); }, 3800);
    }

    function showFormError(form, message) {
        const errorBox = form?.querySelector('.form-error');
        if (!errorBox) return;
        errorBox.setAttribute('role', 'alert');
        errorBox.textContent = message;
        errorBox.hidden = false;
        errorBox.setAttribute('tabindex', '-1');
        errorBox.focus();
    }

    function clearFormError(form) {
        const errorBox = form?.querySelector('.form-error');
        if (!errorBox) return;
        errorBox.textContent = '';
        errorBox.hidden = true;
    }

    function setFormSubmitting(form, submitting, busyLabel) {
        const button = form?.querySelector('[type="submit"]');
        if (!button) return;
        if (submitting) button.dataset.defaultLabel = button.innerHTML;
        button.disabled = submitting;
        button.innerHTML = submitting
            ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ' + escapeHtml(busyLabel || 'Saving…')
            : (button.dataset.defaultLabel || button.innerHTML);
    }

    function createModal(element, options) {
        if (!element) return null;
        let previousFocus = null;

        function focusableElements() {
            return Array.from(element.querySelectorAll(
                'button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
                'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )).filter(function (item) { return !item.hidden; });
        }

        function dialogContainer() {
            return element.querySelector('[role="dialog"], [role="alertdialog"]') || element.querySelector('.modal-dialog') || element;
        }

        function open() {
            previousFocus = document.activeElement;
            element.hidden = false;
            element.setAttribute('aria-hidden', 'false');
            document.body.classList.add('curriculum-modal-open');
            // Initial focus goes to the dialog container (tabindex="-1"), never to its first control: a first ⓘ would open its
            // tooltip. A caller that already moved focus into the dialog (a form field, a confirm button) keeps it.
            requestAnimationFrame(function () {
                if (element.contains(document.activeElement)) return;
                const target = dialogContainer();
                if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
                target.focus({ preventScroll: true });
            });
        }

        function close() {
            element.hidden = true;
            element.setAttribute('aria-hidden', 'true');
            if (!document.querySelector('.curriculum-modal:not([hidden])')) {
                document.body.classList.remove('curriculum-modal-open');
            }
            // Record lists may be refreshed while a View dialog is open.
            const focusTarget = previousFocus?.isConnected === false ? options?.restoreFocus?.() : previousFocus;
            focusTarget?.focus();
        }

        element.querySelectorAll('[data-modal-close]').forEach(function (button) {
            button.addEventListener('click', close);
        });
        element.setAttribute('aria-hidden', 'true');
        element.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = focusableElements();
            if (!focusable.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogContainer())) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });

        return { open, close };
    }

    function createAutocomplete(options) {
        const input = options?.input;
        const valueInput = options?.valueInput;
        const list = options?.list;
        if (!input || !valueInput || !list || typeof options.search !== 'function') return null;

        const root = options.root || input.parentElement;
        const clearButton = root?.querySelector('[data-autocomplete-clear]');
        const status = options.status || null;
        const delay = Number.isFinite(options.delay) ? options.delay : 300;
        const minimumLength = Number.isFinite(options.minimumLength) ? options.minimumLength : 1;
        let timer = null;
        let requestSequence = 0;
        let items = [];
        let activeIndex = -1;
        let selectedLabel = '';
        let pendingDirection = 0;

        function setExpanded(expanded) {
            list.hidden = !expanded;
            input.setAttribute('aria-expanded', String(expanded));
            if (!expanded) input.removeAttribute('aria-activedescendant');
        }

        function showState(message, kind) {
            items = [];
            activeIndex = -1;
            input.removeAttribute('aria-activedescendant');
            list.replaceChildren();
            const row = document.createElement('div');
            row.className = 'record-autocomplete-state' + (kind ? ' ' + kind : '');
            row.setAttribute('role', kind === 'error' ? 'alert' : 'status');
            row.textContent = message;
            list.appendChild(row);
            if (kind === 'error') {
                const retry = document.createElement('button');
                retry.type = 'button'; retry.className = 'record-autocomplete-option';
                retry.textContent = 'Retry search';
                retry.addEventListener('click', () => { if (!input.disabled) scheduleSearch(true); });
                list.appendChild(retry);
            }
            setExpanded(true);
        }

        function format(item) {
            const result = options.format ? options.format(item) : { label: String(item.label ?? '') };
            return typeof result === 'string' ? { label: result } : result;
        }

        function select(item, notify) {
            if (format(item).disabled) return;
            const id = String(options.getId ? options.getId(item) : item.id ?? '');
            if (!id) return;
            requestSequence += 1;
            clearTimeout(timer);
            const display = format(item);
            selectedLabel = String(display.label ?? '');
            valueInput.value = id;
            input.value = selectedLabel;
            input.classList.add('has-selection');
            input.setCustomValidity('');
            if (status) status.textContent = options.selectedText || 'Selected from matching records.';
            if (clearButton) clearButton.hidden = false;
            setExpanded(false);
            if (notify !== false && options.onSelect) options.onSelect(item, id);
            if (!input.closest('#csmsCimfPanel')) document.dispatchEvent(new CustomEvent('csms:context-changed'));
        }

        function clear(notify) {
            requestSequence += 1;
            clearTimeout(timer);
            selectedLabel = '';
            valueInput.value = '';
            input.value = '';
            input.classList.remove('has-selection');
            input.setCustomValidity('');
            if (clearButton) clearButton.hidden = true;
            list.replaceChildren();
            setExpanded(false);
            if (status) status.textContent = options.helpText || '';
            if (notify !== false && options.onClear) options.onClear();
            if (!input.closest('#csmsCimfPanel')) document.dispatchEvent(new CustomEvent('csms:context-changed'));
        }

        function setSelected(item, notify) {
            select(item, notify);
        }

        function close() {
            requestSequence += 1;
            clearTimeout(timer);
            setExpanded(false);
        }

        function activate(index) {
            if (!items.length) return;
            activeIndex = (index + items.length) % items.length;
            list.querySelectorAll('[role="option"]').forEach(function (option, optionIndex) {
                const active = optionIndex === activeIndex;
                option.setAttribute('aria-selected', active ? 'true' : 'false');
                option.classList.toggle('active', active);
                if (active) {
                    input.setAttribute('aria-activedescendant', option.id);
                    option.scrollIntoView({ block: 'nearest' });
                }
            });
        }

        function render(results) {
            items = Array.isArray(results) ? results : [];
            activeIndex = -1;
            list.replaceChildren();
            if (!items.length) {
                pendingDirection = 0;
                showState(options.noResultsText || 'No matching records found.', 'empty');
                return;
            }
            items.forEach(function (item, index) {
                const display = format(item);
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'record-autocomplete-option';
                button.id = list.id + '-option-' + index;
                button.setAttribute('role', 'option');
                button.setAttribute('aria-selected', 'false');
                button.dataset.optionIndex = String(index);
                if (display.disabled) { button.setAttribute('aria-disabled', 'true'); button.classList.add('is-disabled'); }
                if (display.code) {
                    const code = document.createElement('span');
                    code.className = 'record-autocomplete-code';
                    code.textContent = String(display.code);
                    button.appendChild(code);
                }
                const label = document.createElement('span');
                label.className = 'record-autocomplete-label';
                label.textContent = String(display.title || display.label || '');
                button.appendChild(label);
                if (display.meta) {
                    const meta = document.createElement('span');
                    meta.className = 'record-autocomplete-meta';
                    meta.textContent = String(display.meta);
                    button.appendChild(meta);
                }
                list.appendChild(button);
            });
            setExpanded(true);
            if (pendingDirection) {
                const direction = pendingDirection;
                pendingDirection = 0;
                activate(direction > 0 ? 0 : items.length - 1);
            }
        }

        async function search(query, sequence) {
            if (query.length < minimumLength) return;
            showState(options.loadingText || 'Searching…', 'loading');
            try {
                const results = await options.search(query);
                if (sequence !== requestSequence) return;
                const ranked = searchRecords(Array.isArray(results) ? results : [], query, options.searchFields || (item => {
                    if ('subject_code' in item) return [item.subject_code, item.subject_title];
                    if ('reference_code' in item) return [item.reference_code, item.title, item.issuing_body];
                    if ('version_label' in item) return [item.version_label, item.effective_academic_year];
                    if ('curriculum_code' in item) return [item.curriculum_code, item.curriculum_name];
                    if ('program_code' in item) return [item.program_code, item.program_name];
                    const display = format(item);
                    return display.code || display.title ? [display.code, display.title] : [display.label];
                }));
                if (options.autoSelectSingle && !query && ranked.length === 1) { select(ranked[0]); return; }
                const contextEntity = ranked[0] && !('subject_code' in ranked[0]) && ['program_code','curriculum_code','version_label'].some(key => key in ranked[0]);
                render(ranked.slice(0, options.maxSuggestions || (contextEntity ? 3 : 5)));
            } catch (error) {
                if (sequence !== requestSequence) return;
                showState(error.status === 403 ? 'You do not have permission to view these records.' :
                    (error.status === 401 ? 'Your session has ended. Sign in again.' :
                    (error.message || options.errorText || 'Matching records could not be loaded. Retry the search.')), 'error');
                if (options.onError) options.onError(error);
            }
        }

        function scheduleSearch(immediate) {
            clearTimeout(timer);
            const query = input.value.trim();
            const sequence = ++requestSequence;
            if (query.length < minimumLength) {
                pendingDirection = 0;
                items = [];
                list.replaceChildren();
                setExpanded(false);
                return;
            }
            if (immediate) {
                search(query, sequence);
            } else {
                showState(options.loadingText || 'Searching…', 'loading');
                timer = setTimeout(function () { search(query, sequence); }, delay);
            }
        }

        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', list.id);
        input.setAttribute('autocomplete', 'off');
        if (options.placeholder) input.placeholder = options.placeholder;
        list.setAttribute('role', 'listbox');
        if (clearButton) clearButton.hidden = true;

        input.addEventListener('input', function () {
            pendingDirection = 0;
            if (input.value !== selectedLabel) {
                const hadSelection = Boolean(valueInput.value || selectedLabel);
                selectedLabel = '';
                valueInput.value = '';
                input.classList.remove('has-selection');
                if (clearButton) clearButton.hidden = true;
                if (status) status.textContent = options.helpText || '';
                if (hadSelection && options.onClear) options.onClear();
            }
            input.setCustomValidity('');
            scheduleSearch(false);
        });
        input.addEventListener('focus', function () {
            if (options.showSuggestionsOnFocus && !input.disabled && !valueInput.value) scheduleSearch(true);
        });
        input.addEventListener('keydown', function (event) {
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                if (!items.length) {
                    pendingDirection = 1;
                    scheduleSearch(true);
                }
                else activate(activeIndex + 1);
            } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                if (!items.length) {
                    pendingDirection = -1;
                    scheduleSearch(true);
                }
                else activate(activeIndex <= 0 ? items.length - 1 : activeIndex - 1);
            } else if (event.key === 'Enter' && !list.hidden && activeIndex >= 0) {
                event.preventDefault();
                event.stopPropagation();
                select(items[activeIndex]);
            } else if (event.key === 'Escape' && !list.hidden) {
                event.preventDefault();
                event.stopPropagation();
                close();
            } else if (event.key === 'Tab') {
                close();
            }
        });
        list.addEventListener('mousedown', function (event) {
            if (event.target.closest('[data-option-index]')) event.preventDefault();
        });
        list.addEventListener('click', function (event) {
            const option = event.target.closest('[data-option-index]');
            if (option) select(items[Number(option.dataset.optionIndex)]);
        });
        clearButton?.addEventListener('click', function () {
            clear();
            input.focus();
        });
        document.addEventListener('click', function (event) {
            if (!root?.contains(event.target)) close();
        });

        return {
            clear,
            setSelected,
            hasSelection: function () {
                return Boolean(valueInput.value && selectedLabel && input.value === selectedLabel);
            },
            getSelectedId: function () { return valueInput.value; },
            getSelectedLabel: function () { return selectedLabel; },
            refresh: function () { scheduleSearch(true); },
            close
        };
    }

    function createCascadingAutocomplete(config) {
        const levels = Array.isArray(config?.levels) ? config.levels : [];
        // A cascade is one component: when a role omits its form, none of its
        // dependent inputs should be initialized or updated.
        if (levels.length < 2 || levels.some(level =>
            !level?.input || !level.valueInput || !level.list || typeof level.search !== 'function')) return null;
        const selectors = [];
        // When the page has the Program / Curriculum / Version picker (js/csms-context-bar.js), the picker owns
        // browsing the next list and auto-picking a single option; the engine only keeps selection state.
        const uiManaged = config.uiManaged ?? Boolean(document.querySelector?.('.mapping-context-bar, .pr-selectors, .grade-weighting-context-card'));
        let batching = false;

        function syncAvailability(index) {
            levels.forEach(function (level, levelIndex) {
                if (levelIndex === 0) return;
                const enabled = selectors.slice(0, levelIndex).every(function (selector) {
                    return selector && selector.hasSelection();
                });
                level.input.disabled = !enabled;
                level.input.placeholder = enabled
                    ? (level.placeholder || '')
                    : (level.disabledPlaceholder || 'Select the previous item first');
            });
        }

        function clearFollowing(index) {
            for (let childIndex = index + 1; childIndex < selectors.length; childIndex += 1) {
                selectors[childIndex]?.clear(false);
            }
            syncAvailability(index);
        }

        function showNextSuggestions(index) {
            const nextIndex = index + 1;
            const nextLevel = levels[nextIndex];
            const currentSelector = selectors[index];
            const nextSelector = selectors[nextIndex];
            if (!uiManaged && nextLevel?.showSuggestionsOnEnable && currentSelector && nextSelector && !nextSelector.hasSelection() && !nextLevel.input.disabled) {
                const parentId = currentSelector.getSelectedId();
                // Wait for the selection click to finish bubbling: the outside-click
                // listener would otherwise immediately dismiss the next dropdown.
                setTimeout(function () {
                    if (currentSelector.getSelectedId() !== parentId || nextLevel.input.disabled || nextSelector.hasSelection()) return;
                    const searchOnFocus = nextLevel.focusOnEnable && nextLevel.showSuggestionsOnFocus && document.activeElement !== nextLevel.input;
                    if (nextLevel.focusOnEnable) nextLevel.input.focus();
                    if (!searchOnFocus) nextSelector.refresh();
                }, 0);
            }
        }

        levels.forEach(function (level, index) {
            const selector = createAutocomplete({
                ...level,
                autoSelectSingle: level.autoSelectSingle ?? (!uiManaged && index > 0 && index < 3 && config.autoSelectSingle !== false),
                maxSuggestions: 3,
                onSelect: function (item, id) {
                    clearFollowing(index);
                    syncAvailability(index);
                    if (level.onSelect) level.onSelect(item, id);
                    if (config.onChange) config.onChange(index, item, id, 'select');
                    document.dispatchEvent(new CustomEvent('csms:curriculum-context-selection', { detail: { index, item, action: 'select' } }));
                    showNextSuggestions(index);
                },
                onClear: function () {
                    clearFollowing(index);
                    syncAvailability(index);
                    if (level.onClear) level.onClear();
                    if (config.onChange) config.onChange(index, null, '', 'clear');
                    document.dispatchEvent(new CustomEvent('csms:curriculum-context-selection', { detail: { index, item: null, action: 'clear' } }));
                }
            });
            const setSelectedQuietly = selector.setSelected;
            selector.setSelected = function (item, notify) {
                setSelectedQuietly(item, notify);
                if (notify === false && !batching) {
                    document.dispatchEvent(new CustomEvent('csms:curriculum-context-selection', { detail: { index, item, action: 'select', silent: true } }));
                }
            };
            selectors.push(selector);
        });

        syncAvailability(-1);
        document.dispatchEvent(new CustomEvent('csms:curriculum-context-cascade-ready', { detail: { levels, selectors, restoreSavedContext: config.restoreSavedContext !== false } }));
        return {
            get: function (index) { return selectors[index] || null; },
            setContext: function (items) {
                if (!Array.isArray(items) || items.length !== selectors.length) throw new Error('Incomplete curriculum context.');
                batching = true;
                try { selectors.forEach((selector,index) => selector.setSelected(items[index],false)); } finally { batching = false; }
                syncAvailability(-1);
                items.forEach((item,index) => document.dispatchEvent(new CustomEvent('csms:curriculum-context-selection',{detail:{index,item,action:'select'}})));
            },
            clear: function (index) {
                const start = Number.isInteger(index) ? index : 0;
                selectors[start]?.clear(false);
                clearFollowing(start);
                if (config.onChange) config.onChange(start, null, '', 'reset');
            },
            hasSelection: function () {
                return selectors.length === levels.length && selectors.every(function (selector) {
                    return selector && selector.hasSelection();
                });
            },
            selectors: selectors
        };
    }

    // Presentation labels and existing foundation palette; never an authorization decision.
    function statusLabel(status) {
        return ({not_started:'Not started', awaiting_review:'Awaiting academic review', under_review:'Under review', approved:'Approved', returned:'Returned',
            proposed:'Proposed revision', reference:'Reference', unclassified:'Unclassified', editable:'Editable',
            protected:'Protected', read_only:'Read only', not_assessed:'Not assessed', incomplete:'Incomplete',
            mapped:'Mapped', unmapped:'Unmapped', school_curriculum:'Curriculum source'})[status]
            || String(status || 'Unknown').replaceAll('_', ' ');
    }
    // Subjects the CHED sample importer copied in (record_source set) are stored inactive on purpose. Wherever a subject's status
    // chip is shown they read "Reference only" (the reference style of the "Reference - CHED sample" badge), never "Inactive".
    // subjectStatusKind: 'reference' | 'active' | 'inactive', for status filters. subjectReferenceChip: that chip, or '' for BCP's
    // own subjects, which keep each page's Active / Inactive chip.
    const SUBJECT_REFERENCE_TIP = "Copied from the CHED sample for reference. Not part of BCP's subject list.";
    function subjectStatusKind(record) {
        return record && record.record_source ? 'reference' : record && record.status === 'active' ? 'active' : 'inactive';
    }
    // Type in curriculum (curriculum_version_subjects.is_required) as the shared chip: 1 Required, 0 Optional; any other stored value keeps
    // its own label in grey; none is a dash. One chip for every page (Subjects, Offering History, curriculum history).
    function typeChip(value) {
        if (value === null || value === undefined || value === '') return '—';
        const known = String(value) === '1' ? ['Required', 'csms-chip--type'] : String(value) === '0' ? ['Optional', 'csms-chip--optional'] : [String(value), 'csms-chip--type-unset'];
        return '<span class="csms-chip ' + known[1] + '">' + escapeHtml(known[0]) + '</span>';
    }
    // One derived status chip for a curriculum version (the context bar's precedence: reference > archived > approved > in review >
    // returned > active > draft). version: { reference | record_source, version_status | status, review_status }.
    function versionStatusChip(version) {
        const v = version || {};
        const status = String(v.version_status ?? v.status ?? ''), review = String(v.review_status ?? '');
        const chip = (v.reference || v.record_source) ? ['Reference - CHED sample', 'csms-chip--reference']
            : status === 'archived' ? ['Archived', 'csms-chip--archived']
            : review === 'approved' ? ['Approved', 'csms-chip--approved']
            : review === 'under_review' ? ['In review', 'csms-chip--under_review']
            : review === 'returned' ? ['Returned', 'csms-chip--returned']
            : status === 'active' ? ['Active', 'csms-chip--active'] : ['Draft', 'csms-chip--draft'];
        return '<span class="csms-chip ' + chip[1] + '">' + chip[0] + '</span>';
    }
    // One version count rule: BCP versions only; the CHED sample (record_source) is shown apart, e.g. "1 version + reference".
    // versions: the version records (record_source on the sample). Returns { bcp, references, text }.
    function versionCount(versions) {
        const list = versions || [];
        const references = list.filter(v => v && (v.reference || v.record_source)).length;
        const bcp = list.length - references;
        return { bcp: bcp, references: references,
            text: bcp + (bcp === 1 ? ' version' : ' versions') + (references ? ' + reference' + (references > 1 ? 's' : '') : '') };
    }
    function subjectReferenceChip(record) {
        return subjectStatusKind(record) === 'reference' ? '<span class="csms-chip csms-chip--reference" title="' + escapeHtml(SUBJECT_REFERENCE_TIP) + '">Reference only</span>' : '';
    }
    function statusBadge(status, label) {
        const normalized = String(status || '').toLowerCase();
        const positive = ['active','required','editable','approved','mapped','planned','complete'];
        const pending = ['draft','under_review','awaiting_review','incomplete','returned'];
        const css = normalized === 'reference' ? 'read-only-pill'
            : positive.includes(normalized) ? 'status-active'
            : pending.includes(normalized) ? 'status-draft'
            : normalized === 'archived' ? 'status-archived' : 'status-inactive';
        return '<span class="status-badge ' + css + '">' + escapeHtml(label || statusLabel(normalized)) + '</span>';
    }

    function formatDate(value) {
        if (!value) return '—';
        const date = new Date(String(value).replace(' ', 'T'));
        if (Number.isNaN(date.getTime())) return String(value);
        return new Intl.DateTimeFormat(undefined, {
            year: 'numeric', month: 'short', day: 'numeric'
        }).format(date);
    }

    function formatUnits(value) {
        if (value === null || value === undefined || value === '') return '—';
        const number = Number(value);
        return Number.isFinite(number) ? number.toFixed(2).replace(/\.00$/, '') : '—';
    }

    function setCount(element, count) {
        if (element) element.textContent = count + (count === 1 ? ' record' : ' records');
    }

    function setCountState(element, state) {
        if (!element) return;
        element.textContent = state === 'loading' ? 'Loading...' : 'Not loaded';
        element.dataset.loadState = state;
        element.setAttribute('aria-live','polite');
    }

    function renderPagination(container, pagination, onPage) {
        if (!container || !pagination) return;
        const page = Number(pagination.page);
        const totalPages = Number(pagination.total_pages);
        const total = Number(pagination.total_records);
        const perPage = Number(pagination.per_page);
        const first = total === 0 ? 0 : ((page - 1) * perPage) + 1;
        const last = Math.min(page * perPage, total);

        container.innerHTML = '';
        const summary = document.createElement('span');
        summary.className = 'pagination-summary';
        summary.textContent = total === 0 ? 'No records' : 'Showing ' + first + '–' + last + ' of ' + total;

        const actions = document.createElement('div');
        actions.className = 'pagination-actions';
        const previous = document.createElement('button');
        previous.type = 'button';
        previous.className = 'page-button';
        previous.textContent = 'Previous';
        previous.disabled = page <= 1;
        previous.addEventListener('click', function () { onPage(page - 1); });

        const current = document.createElement('button');
        current.type = 'button';
        current.className = 'page-button current';
        current.textContent = page + ' / ' + totalPages;
        current.disabled = true;

        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'page-button';
        next.textContent = 'Next';
        next.disabled = page >= totalPages;
        next.addEventListener('click', function () { onPage(page + 1); });

        actions.append(previous, current, next);
        container.append(summary, actions);
    }

    function debounce(callback, delay) {
        let timer;
        return function () {
            clearTimeout(timer);
            timer = setTimeout(callback, delay);
        };
    }

    // New CSMS features must reuse established system components and visual patterns. Do not introduce independent styling when an equivalent system pattern exists.
    function normalizeSearch(value) { return String(value ?? '').trim().replace(/\s+/gu, ' ').toLowerCase(); }
    function searchRank(fields, query) {
        const q = normalizeSearch(query);
        if (!q) return 0;
        return Math.min(...fields.map(value => {
            const field = normalizeSearch(value);
            if (field === q) return 0;
            if (field.startsWith(q)) return 1;
            const wordStart = field.indexOf(q);
            if (wordStart >= 0 && (wordStart === 0 || !/[\p{L}\p{N}]/u.test(field[wordStart - 1]))) return 2;
            return field.includes(q) ? 3 : Infinity;
        }));
    }
    function searchRecords(records, query, fields) {
        const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
        return records.map(item => ({ item, values: fields(item).map(normalizeSearch), rank: searchRank(fields(item), query) }))
            .filter(row => Number.isFinite(row.rank))
            .sort((a, b) => a.rank - b.rank || searchRank([a.values[0]], query) - searchRank([b.values[0]], query) || a.values.reduce((result, value, index) => result || compare(value, b.values[index]), 0) || compare(String(a.item.id ?? a.item.subject_id ?? ''), String(b.item.id ?? b.item.subject_id ?? '')))
            .map(row => row.item);
    }
    // ONE label set for documentary sources, used by the Compliance Validator (Add source, Record evidence) and the
    // Curriculum Builder (Attach supporting document, attached sources). Presentation only; every rule is the server's.
    const SOURCE_KIND_LABELS = {
        institutional_curriculum: 'Institutional curriculum', other_document: 'Other document', supporting_document: 'Supporting document',
        ched_sample_curriculum: 'CHED sample curriculum', regulatory_document: 'Regulatory document', institutional_policy: 'Institutional policy',
        unknown: 'Unknown / not classified'
    };
    const SOURCE_KIND_GROUPS = [
        { key: 'curriculum', label: 'Curriculum documents', kinds: ['institutional_curriculum', 'other_document', 'supporting_document', 'ched_sample_curriculum'] },
        { key: 'context', label: 'Regulations and policies', kinds: ['regulatory_document', 'institutional_policy'] },
        { key: 'unknown', label: 'Not classified yet', kinds: ['unknown'] }   // only listed when such a source exists
    ];
    // Purpose of an attachment (curriculum_version_references.reference_purpose), in this order everywhere.
    const SOURCE_PURPOSES = [
        { value: 'school_curriculum', label: 'Curriculum source', help: 'The curriculum document this version follows.' },
        { value: 'regulatory', label: 'Regulatory context', help: 'A CHED/DepEd rule this version must follow (e.g. CMO 25).' },
        { value: 'institutional_policy', label: 'Institutional policy', help: 'A BCP policy that applies.' },
        { value: 'other', label: 'Other', help: 'Any other supporting document.' }
    ];
    const sourceKindLabel = kind => SOURCE_KIND_LABELS[kind] || SOURCE_KIND_LABELS.unknown;
    const sources = {
        KIND_LABELS: SOURCE_KIND_LABELS,
        KIND_GROUPS: SOURCE_KIND_GROUPS,
        KIND_HELP: 'Curriculum documents are curricula (CHED sample, BCP-provided or other). Regulations and policies, such as CMO 25, are context.',
        PURPOSES: SOURCE_PURPOSES,
        // A context-only kind has one fitting purpose; it can never be the curriculum source.
        KIND_PURPOSE: { regulatory_document: 'regulatory', institutional_policy: 'institutional_policy' },
        LOCKED_NOTE: "Regulations can't be the curriculum source.",
        EVIDENCE_SUBJECTS: [
            { value: 'document_identity', label: 'Document identity', help: 'Confirms this is the real document. Needs a file name or link.' },
            { value: 'declared_origin', label: 'Declared origin', help: 'Confirms where it came from (for a BCP-provided curriculum).' },
            { value: 'applicability', label: 'Applicability', help: 'Optional.' }
        ],
        kindLabel: sourceKindLabel,
        purposeLabel: purpose => (SOURCE_PURPOSES.find(item => item.value === purpose) || {}).label || String(purpose || 'Other').replace(/_/g, ' '),
        // Attach window: active sources grouped by kind (curriculum documents first); a source already attached for the
        // chosen purpose is listed but disabled. sources: compliance reference_list rows; attached: the version's references.
        attachGroups: function (list, attached, purpose) {
            const taken = new Set((attached || []).filter(ref => !ref.inherited).map(ref => String(ref.compliance_reference_id) + '|' + ref.reference_purpose));
            const groups = SOURCE_KIND_GROUPS.map(group => ({ key: group.key, label: group.label, options: [] }));
            (list || []).filter(source => source.verification_status !== 'inactive').forEach(function (source) {
                const kind = SOURCE_KIND_LABELS[source.source_kind] ? source.source_kind : 'unknown';
                const already = taken.has(String(source.id) + '|' + purpose);
                groups.find(group => SOURCE_KIND_GROUPS.find(g => g.key === group.key).kinds.includes(kind)).options.push({
                    id: String(source.id), kind: kind, disabled: already,
                    text: [source.reference_code || source.title || 'Reference', sourceKindLabel(source.source_kind), source.issuing_body].filter(Boolean).join(' — ') + (already ? ' (already attached)' : '')
                });
            });
            return groups.filter(group => group.options.length || group.key !== 'unknown');
        }
    };

    // ⓘ tooltips (.csms-info): one shared controller. Opens on mouseenter, and on focus only when the focus came from the keyboard
    // (so a dialog's initial focus or a click never opens one). Hover never closes an open tip; it closes on mouseleave after a
    // short delay (moving onto the tip keeps it open), on blur and on Escape. The open tip carries .is-open (csms-components.css).
    const infoTips = (function () {
        const CLOSE_DELAY = 150;
        let open = null, timer = 0, keyboard = false;
        const on = (type, fn, capture) => { if (typeof document.addEventListener === 'function') document.addEventListener(type, fn, capture); };
        on('keydown', function (event) { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) keyboard = true; }, true);
        on('pointerdown', function () { keyboard = false; }, true);
        const infoOf = node => node && node.closest ? node.closest('.csms-info') : null;
        function cancel() { clearTimeout(timer); timer = 0; }
        function show(info) {
            cancel();
            if (open && open !== info) open.classList.remove('is-open');
            open = info;
            info.classList.add('is-open');
            info.querySelector('.csms-info__btn')?.setAttribute('aria-expanded', 'true');
        }
        function hide() {
            cancel();
            if (!open) return;
            open.classList.remove('is-open');
            open.querySelector('.csms-info__btn')?.setAttribute('aria-expanded', 'false');
            open = null;
        }
        const fromKeyboard = node => { try { return keyboard && node.matches(':focus-visible'); } catch (error) { return keyboard; } };
        on('mouseover', function (event) {
            const info = infoOf(event.target);
            if (!info) return;
            if (info === open) { cancel(); return; }
            if (!info.contains(event.relatedTarget)) show(info);
        });
        on('mouseout', function (event) {
            const info = infoOf(event.target);
            if (!info || info !== open || info.contains(event.relatedTarget)) return;
            cancel();
            timer = setTimeout(function () { if (open === info && !(info.contains(document.activeElement) && fromKeyboard(document.activeElement))) hide(); }, CLOSE_DELAY);
        });
        on('focusin', function (event) {
            const info = infoOf(event.target);
            if (info && fromKeyboard(event.target)) show(info);
        });
        on('focusout', function (event) {
            const info = infoOf(event.target);
            if (info && info === open && !info.contains(event.relatedTarget)) hide();
        });
        // Escape closes an open tip first; a dialog under it stays open.
        on('keydown', function (event) {
            if (event.key === 'Escape' && open) { event.stopPropagation?.(); event.preventDefault?.(); hide(); }
        }, true);
        return { show, hide, isOpen: () => open };
    }());

    window.CurriculumUI = {
        infoTips,
        sources,
        normalizeSearch, searchRank, searchRecords, statusLabel,
        escapeHtml,
        codeHtml,
        fetchJson,
        postForm,
        showToast,
        showFormError,
        clearFormError,
        setFormSubmitting,
        createModal,
        createAutocomplete,
        createCascadingAutocomplete,
        statusBadge,
        subjectStatusKind,
        subjectReferenceChip,
        typeChip,
        versionStatusChip,
        versionCount,
        formatDate,
        formatUnits,
        setCount, setCountState,
        renderPagination,
        debounce
    };
}());
