(function () {
    'use strict';
    const ui = window.CurriculumUI;
    const form = document.getElementById('adminAccountForm');
    const modal = ui.createModal(document.getElementById('adminAccountModal'));
    const credential = ui.createModal(document.getElementById('adminCredentialModal'));
    const credentialShell = document.getElementById('adminCredentialModal');
    if (credentialShell) new MutationObserver(() => {
        const output = document.getElementById('adminTemporaryCredential');
        if (credentialShell.hidden && output.textContent) {
            output.textContent = ''; window.location.reload();
        }
    }).observe(credentialShell, {attributes:true, attributeFilter:['hidden']});
    // Delete account. The markup exists only for a Super Admin, and the server decides every rule; this only reflects them.
    const deleteSection = document.getElementById('adminDeleteSection');
    const deleteShell = document.getElementById('adminDeleteModal');
    const deleteForm = document.getElementById('adminDeleteForm');
    let deleteTarget = null, deleting = false, confirmModal = null;
    // Follows the saved status (what the server will check), not an unsaved change in the Status field.
    function showDeleteSection(user, row) {
        if (!deleteSection) return;
        deleteTarget = user ? { id: String(user.id), username: user.username, row } : null;
        deleteSection.hidden = !user || String(user.id) === deleteSection.dataset.selfId;
        const active = !user || String(user.is_active) !== '0';
        const button = document.getElementById('adminDeleteOpen');
        button.disabled = active;
        document.getElementById('adminDeleteHint').hidden = !active;
        if (active) button.setAttribute('aria-describedby', 'adminDeleteHint'); else button.removeAttribute('aria-describedby');
    }
    if (deleteShell) {
        const input = document.getElementById('adminDeleteConfirm'), submit = document.getElementById('adminDeleteSubmit');
        const typedMatches = () => Boolean(deleteTarget) && input.value === deleteTarget.username;
        // While the request runs the dialog cannot be closed. Registered before createModal so it sees Escape first.
        deleteShell.addEventListener('keydown', event => { if (deleting && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); } });
        deleteShell.addEventListener('click', event => { if (deleting && event.target.closest('[data-modal-close]')) event.stopPropagation(); }, true);
        confirmModal = ui.createModal(deleteShell);
        const setBusy = busy => {
            deleting = busy;
            if (busy) input.focus(); // disabling the focused button would drop focus out of the dialog
            input.readOnly = busy;
            deleteForm.querySelectorAll('[data-modal-close]').forEach(button => { button.disabled = busy; });
            deleteShell.querySelector('.modal-close-button').disabled = busy;
            ui.setFormSubmitting(deleteForm, busy, 'Deleting…');
            if (!busy) submit.disabled = !typedMatches();
        };
        input.addEventListener('input', () => { submit.disabled = deleting || !typedMatches(); });
        document.getElementById('adminDeleteOpen').addEventListener('click', event => {
            if (!deleteTarget) return;
            deleteForm.reset(); deleteForm.elements.id.value = deleteTarget.id; ui.clearFormError(deleteForm); submit.disabled = true;
            document.getElementById('adminDeleteUsername').textContent = deleteTarget.username;
            event.currentTarget.focus(); // focus returns here when the dialog closes
            confirmModal.open();
            requestAnimationFrame(() => input.focus()); // the text field, never the red button
        });
        deleteForm.addEventListener('submit', async event => {
            event.preventDefault();
            if (deleting || !typedMatches()) return;
            ui.clearFormError(deleteForm);
            const data = new FormData(deleteForm);
            setBusy(true);
            try {
                const result = await ui.postForm('account_actions.php', data);
                const row = deleteTarget.row;
                window.CsmsUsersList?.remove(row);
                confirmModal.close(); modal.close();
                ui.showToast(result.message, 'success');
                document.getElementById('usersSearch')?.focus(); // the row's Edit User button is gone
                setBusy(false);
            } catch (error) {
                setBusy(false);
                ui.showFormError(deleteForm, error.message);
            }
        });
    }
    // Password reset (Edit User). The server decides every rule (AccountAdministration::resettable); this only reflects what it returned.
    const resetSection = document.getElementById('adminResetSection');
    const resetError = document.getElementById('adminResetError');
    const sendButton = document.getElementById('adminSendReset');
    const tempOpen = document.getElementById('adminTempOpen');
    const tempShell = document.getElementById('adminTempModal');
    const tempForm = document.getElementById('adminTempForm');
    const tempModal = tempShell ? ui.createModal(tempShell) : null;
    let resetTarget = null;
    function showResetSection(user) {
        if (!resetSection) return;
        resetTarget = user ? { id: String(user.id), username: user.username } : null;
        const reset = user && user.reset;
        resetSection.hidden = !reset;
        resetError.hidden = true;
        if (!reset) return;
        const hint = document.getElementById('adminResetHint');
        const message = !reset.allowed ? reset.reason : (!reset.has_email ? 'This account has no working email: use Set temporary password.' : '');
        hint.textContent = message; hint.hidden = !message;
        sendButton.hidden = tempOpen.hidden = !reset.allowed;
        sendButton.disabled = !reset.has_email;
    }
    sendButton?.addEventListener('click', async () => {
        if (!resetTarget) return;
        resetError.hidden = true; sendButton.disabled = true;
        const data = new FormData(); data.set('action', 'send_reset_link'); data.set('id', resetTarget.id);
        try { const result = await ui.postForm('account_actions.php', data); ui.showToast(result.message, 'success'); }
        catch (error) { resetError.textContent = error.message; resetError.hidden = false; }
        finally { sendButton.disabled = false; }
    });
    tempOpen?.addEventListener('click', event => {
        if (!resetTarget || !tempModal) return;
        tempForm.elements.id.value = resetTarget.id; ui.clearFormError(tempForm);
        event.currentTarget.focus();
        tempModal.open();
        requestAnimationFrame(() => tempForm.querySelector('[data-modal-close]').focus()); // Cancel first, never the confirm button
    });
    tempForm?.addEventListener('submit', async event => {
        event.preventDefault();
        ui.clearFormError(tempForm);
        ui.setFormSubmitting(tempForm, true, 'Setting…');
        try {
            const result = await ui.postForm('account_actions.php', new FormData(tempForm));
            tempModal.close(); modal.close();
            document.getElementById('adminTemporaryCredential').textContent = result.username + ': ' + result.temporary_password;
            document.getElementById('adminCredentialExpiry').hidden = false;
            credential.open();
        } catch (error) { ui.showFormError(tempForm, error.message); }
        finally { ui.setFormSubmitting(tempForm, false); }
    });
    document.getElementById('adminCredentialCopy')?.addEventListener('click', async () => {
        const text = document.getElementById('adminTemporaryCredential').textContent.replace(/^[^:]*: /, '');
        const status = document.getElementById('adminCredentialCopied');
        try { await navigator.clipboard.writeText(text); status.textContent = 'Copied.'; }
        catch { status.textContent = 'Copy failed: select the password and copy it.'; }
    });
    document.getElementById('adminNewUser')?.addEventListener('click', () => {
        showDeleteSection(null); showResetSection(null);
        form.reset(); form.elements.id.value = ''; document.getElementById('adminAccountTitle').textContent = 'Create User';
        document.getElementById('adminAccountMessage').hidden = true; modal.open();
    });
    document.querySelectorAll('[data-admin-edit]').forEach(button => button.addEventListener('click', async () => {
        try {
            const {user} = await ui.fetchJson('account_actions.php', {action:'get', id:button.dataset.adminEdit});
            form.reset(); ['id','username','email','first_name','last_name','is_active'].forEach(key => form.elements[key].value = user[key]);
            form.elements.role_id.value = user.role_ids[0] || ''; showDeleteSection(user, button.closest('tr')); showResetSection(user);
document.getElementById('adminAccountTitle').textContent = 'Edit User';
            document.getElementById('adminAccountMessage').hidden = true; modal.open();
        } catch (error) { ui.showToast(error.message, 'error'); }
    }));
    form?.addEventListener('submit', async event => {
        event.preventDefault(); const button = form.querySelector('[type="submit"]'); button.disabled = true;
        try {
            const data = await ui.postForm('account_actions.php', new FormData(form)); modal.close();
            if (data.temporary_password) {
                document.getElementById('adminTemporaryCredential').textContent = data.user.username + ': ' + data.temporary_password;
                credential.open();
            } else window.location.reload();
        } catch (error) { const msg=document.getElementById('adminAccountMessage');msg.textContent=error.message;msg.hidden=false; }
        finally { button.disabled=false; }
    });
    document.querySelectorAll('[data-role-permissions]').forEach(form => form.addEventListener('submit', async event => {
        event.preventDefault(); const button=form.querySelector('[type="submit"]');button.disabled=true;
        try { await ui.postForm('account_actions.php', new FormData(form)); ui.showToast('Role permissions saved.', 'success'); }
        catch(error){ui.showToast(error.message,'error');} finally{button.disabled=false;}
    }));
})();
