<?php
require_once __DIR__.'/../shared/bootstrap.php';
require_permission('user.manage');
require_once __DIR__.'/AccountAdministration.php';
$adminRoles=(new AccountAdministration(authorization_connection()))->assignableRoles((int)current_user_id());
$prototypeDefinitions=ProvisionalRoles::definitions();
// Reflects the server rule in AccountAdministration::delete(): only a Super Admin gets any of the delete markup.
$canDeleteAccounts=in_array(ProvisionalRoles::SUPER_ADMIN,get_user_roles((int)current_user_id()),true);
?>
<div class="curriculum-modal" id="adminAccountModal" hidden><div class="modal-backdrop" data-modal-close></div>
<section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="adminAccountTitle">
<div class="modal-header"><div><h2 id="adminAccountTitle">Create User</h2><p class="modal-context">Provisional user roles used for prototype development and evaluation, subject to client validation.</p></div><button class="modal-close-button" type="button" data-modal-close aria-label="Close">&times;</button></div>
<form id="adminAccountForm" class="domain-form"><input type="hidden" name="action" value="save"><input type="hidden" name="id">
<div class="form-grid">
<div class="form-field"><label for="adminUsername">Username</label><input id="adminUsername" name="username" autocomplete="off" required maxlength="60" pattern="[A-Za-z0-9_.-]{3,60}"></div>
<div class="form-field"><label for="adminEmail">Email</label><input id="adminEmail" name="email" type="email" autocomplete="off" required maxlength="150"></div>
<div class="form-field"><label for="adminFirstName">First Name</label><input id="adminFirstName" name="first_name" autocomplete="off" required maxlength="100"></div>
<div class="form-field"><label for="adminLastName">Last Name</label><input id="adminLastName" name="last_name" autocomplete="off" required maxlength="100"></div>
<div class="form-field"><label for="adminRole">Role</label><select id="adminRole" name="role_id" required><option value="">Select role</option>
<?php $roleGroups=[];foreach($adminRoles as $role)$roleGroups[$role['user_type']][]=$role;foreach($roleGroups as $type=>$group): if(count($group)>1): ?><optgroup label="<?= htmlspecialchars((string)$type,ENT_QUOTES,'UTF-8') ?>"><?php endif; foreach($group as $role): ?><option value="<?= (int)$role['id'] ?>"><?= htmlspecialchars($role['display_name'],ENT_QUOTES,'UTF-8') ?></option><?php endforeach; if(count($group)>1): ?></optgroup><?php endif; endforeach; ?>
</select></div><div class="form-field"><label for="adminActive">Account Status</label><select id="adminActive" name="is_active"><option value="1">Active</option><option value="0">Inactive</option></select></div>
</div><p class="form-error" id="adminAccountMessage" role="alert" hidden></p>
<div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary">Save User</button></div></form>
<?php // Password reset (Edit User only). The server decides who may reset whom (AccountAdministration::resettable); this only reflects it. ?>
<div class="admin-delete admin-reset" id="adminResetSection" hidden>
<h3>Password</h3>
<p class="admin-delete__hint" id="adminResetHint" hidden></p>
<div class="admin-reset__actions"><button type="button" class="button-muted" id="adminSendReset">Send reset link</button><button type="button" class="button-muted" id="adminTempOpen">Set temporary password</button></div>
<p class="form-error" id="adminResetError" role="alert" hidden></p>
</div>
<?php if($canDeleteAccounts): ?>
<div class="admin-delete" id="adminDeleteSection" data-self-id="<?= (int)current_user_id() ?>" hidden>
<h3>Delete account</h3>
<p class="admin-delete__hint" id="adminDeleteHint">Set the status to Inactive first to enable deletion.</p>
<button type="button" class="admin-delete__open" id="adminDeleteOpen" disabled>Delete account</button>
</div>
<?php endif; ?>
</section></div>
<?php if($canDeleteAccounts): // after the Edit User modal, so it is drawn on top of it ?>
<div class="curriculum-modal" id="adminDeleteModal" hidden><div class="modal-backdrop" data-modal-close></div>
<section class="modal-dialog modal-dialog-small" role="alertdialog" aria-modal="true" aria-labelledby="adminDeleteTitle" aria-describedby="adminDeleteWarning">
<div class="modal-header"><div><h2 id="adminDeleteTitle">Delete account?</h2></div><button class="modal-close-button" type="button" data-modal-close aria-label="Close">&times;</button></div>
<form id="adminDeleteForm" class="domain-form" novalidate><input type="hidden" name="action" value="delete"><input type="hidden" name="id">
<p class="admin-delete__warning" id="adminDeleteWarning">This permanently deletes the account and cannot be undone.</p>
<div class="form-field"><label for="adminDeleteConfirm">Type <span class="admin-delete__username" id="adminDeleteUsername"></span> to confirm</label><input id="adminDeleteConfirm" name="confirm_username" type="text" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
<p class="form-error" role="alert" hidden></p>
<div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-danger" id="adminDeleteSubmit" disabled>Delete</button></div></form>
</section></div>
<?php endif; ?>
<div class="curriculum-modal" id="adminTempModal" hidden><div class="modal-backdrop" data-modal-close></div>
<section class="modal-dialog modal-dialog-small" role="alertdialog" aria-modal="true" aria-labelledby="adminTempTitle" aria-describedby="adminTempWarning">
<div class="modal-header"><div><h2 id="adminTempTitle">Set a temporary password?</h2></div><button class="modal-close-button" type="button" data-modal-close aria-label="Close">&times;</button></div>
<form id="adminTempForm" class="domain-form" novalidate><input type="hidden" name="action" value="set_temp_password"><input type="hidden" name="id"><input type="hidden" name="confirm_identity" value="1">
<p class="admin-delete__warning" id="adminTempWarning"><strong>Verify the person's identity in person before continuing.</strong></p>
<p class="admin-delete__hint">Use this only when the person has no working email. The password is shown once; they must choose a new one at their next sign-in, and it stops working after 24 hours. Their open sessions are signed out.</p>
<p class="form-error" role="alert" hidden></p>
<div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary" id="adminTempSubmit">I verified their identity &ndash; set password</button></div></form>
</section></div>
<div class="curriculum-modal" id="adminCredentialModal" hidden><div class="modal-backdrop" data-modal-close></div><section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="adminCredentialTitle"><div class="modal-header"><h2 id="adminCredentialTitle">Temporary Login</h2><button class="modal-close-button" type="button" data-modal-close aria-label="Close">&times;</button></div><div class="domain-form"><p>Shown once. Share securely with the account holder. A password change is required on first login.</p><p class="admin-credential"><output id="adminTemporaryCredential"></output><button type="button" class="button-muted" id="adminCredentialCopy"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copy</button></p><p class="admin-delete__hint" id="adminCredentialExpiry" hidden>It stops working after 24 hours.</p><span class="admin-credential__status" id="adminCredentialCopied" role="status" aria-live="polite"></span></div><div class="modal-actions"><button type="button" class="button-primary" data-modal-close>Done</button></div></section></div>
