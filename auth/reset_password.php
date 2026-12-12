<?php
require_once __DIR__ . '/../shared/bootstrap.php';
require_once __DIR__ . '/../shared/db.php';
require_once __DIR__ . '/../shared/NotificationService.php';
header('Referrer-Policy: no-referrer');
header('Cache-Control: no-store');
if (is_authenticated()) {
    header('Location: ../dashboard/dashboard.php');
    exit;
}
// The link is checked here without using it up; the password is set by shared/password_reset_actions.php.
$resetToken = is_string($_GET['token'] ?? null) ? $_GET['token'] : '';
$resetValid = (new PasswordResetService($conn))->inspect($resetToken) !== null;
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <?php require __DIR__ . '/../shared/favicon.php'; ?>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <meta name="referrer" content="no-referrer"/>
  <title>CSMS | Reset password</title>
  <link rel="stylesheet" href="../css/auth.css?v=<?= (int)filemtime(__DIR__ . '/../css/auth.css') ?>" />
  <link rel="stylesheet" href="../css/csms-tokens.css?v=<?= (int)filemtime(__DIR__ . '/../css/csms-tokens.css') ?>" />
  <link rel="stylesheet" href="../css/auth-reset.css?v=<?= (int)filemtime(__DIR__ . '/../css/auth-reset.css') ?>" />
  <meta name="csrf-token" content="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>"/>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css"/>
</head>
<body class="csms-signin">
<div class="outer">
  <div class="card">
    <div class="left">
      <div class="left-top">
        <img src="../images/BCP_LOGO.png" alt="BCP Logo" class="left-logo"/>
        <p class="left-school">Bestlink College of the Philippines</p>
      </div>
      <div class="left-body">
        <h1>Curriculum &amp; Subject Management System</h1>
        <p class="subtitle">Student Management System 2</p>
      </div>
    </div>
    <div class="right">
      <img class="bcp-logo" src="../images/BCP_LOGO.png" alt="Bestlink College of the Philippines Logo" />
      <h2>Choose a new password</h2>
      <?php if (!$resetValid): ?>
      <div class="auth-error" role="alert"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> <span>This reset link is invalid or has expired.</span></div>
      <p class="auth-reset__links"><a class="auth-link" href="forgot_password.php">Request a new link</a></p>
      <?php else: ?>
      <div class="auth-error" id="authError" role="alert" hidden><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> <span id="authErrorText"></span></div>
      <div class="auth-success" id="authDone" role="status" hidden></div>
      <form id="resetForm" style="width:100%" novalidate>
        <input type="hidden" id="token" value="<?= htmlspecialchars($resetToken, ENT_QUOTES, 'UTF-8') ?>" />
        <div class="form-group">
          <label for="new_password"><i class="fa-solid fa-lock" aria-hidden="true"></i> New password <span class="required-mark" aria-hidden="true">*</span></label>
          <input type="password" id="new_password" name="new_password" autocomplete="new-password" required aria-required="true" maxlength="72" />
        </div>
        <div class="form-group">
          <label for="confirm_password"><i class="fa-solid fa-lock" aria-hidden="true"></i> Confirm new password <span class="required-mark" aria-hidden="true">*</span></label>
          <input type="password" id="confirm_password" name="confirm_password" autocomplete="new-password" required aria-required="true" maxlength="72" />
        </div>
        <p class="auth-reset__hint">Use 6 to 72 characters.</p>
        <button type="submit" class="btn-signin" id="btnReset" style="margin-top:14px">Change password <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>
      </form>
      <p class="auth-reset__links" id="resetLinks"><a class="auth-link" href="signin.php">Back to sign in</a></p>
      <?php endif; ?>
    </div>
  </div>
</div>
<?php if ($resetValid): ?>
<script>
document.getElementById('resetForm').addEventListener('submit', async function (event) {
    event.preventDefault();
    const btn = document.getElementById('btnReset'), error = document.getElementById('authError');
    const first = document.getElementById('new_password'), second = document.getElementById('confirm_password');
    const fail = text => { document.getElementById('authErrorText').textContent = text; error.hidden = false; };
    error.hidden = true;
    if (!first.value || !second.value) { fail('Enter and confirm the new password.'); first.focus(); return; }
    if (first.value !== second.value) { fail('The two passwords do not match.'); second.focus(); return; }
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    const body = new FormData();
    body.set('action', 'reset'); body.set('token', document.getElementById('token').value);
    body.set('new_password', first.value); body.set('confirm_password', second.value);
    body.set('_csrf_token', document.querySelector('meta[name="csrf-token"]').content);
    try {
        const data = await fetch('../shared/password_reset_actions.php', { method: 'POST', body: body }).then(r => r.json());
        if (!data.success) throw new Error(data.message || 'Unable to complete the request.');
        document.getElementById('resetForm').hidden = true;
        const done = document.getElementById('authDone');
        done.textContent = data.message; done.hidden = false;
        document.getElementById('resetLinks').innerHTML = '<a class="auth-link" href="signin.php">Go to sign in</a>';
    } catch (e) {
        fail(e.message); btn.disabled = false; btn.removeAttribute('aria-busy');
    }
});
</script>
<?php endif; ?>
</body>
</html>
