<?php
require_once __DIR__ . '/../shared/bootstrap.php';
if (is_authenticated()) {
    header('Location: ../dashboard/dashboard.php');
    exit;
}
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <?php require __DIR__ . '/../shared/favicon.php'; ?>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <meta name="referrer" content="no-referrer"/>
  <title>CSMS | Forgot password</title>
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
      <h2>Forgot your password?</h2>
      <p class="auth-reset__lead" id="forgotLead">Enter your username or email. If the account exists, we will email you a link to choose a new password.</p>
      <div class="auth-error" id="authError" role="alert" hidden><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> <span id="authErrorText"></span></div>
      <div class="auth-success" id="authDone" role="status" hidden></div>
      <form id="forgotForm" style="width:100%" novalidate>
        <div class="form-group">
          <label for="identifier"><i class="fa-solid fa-user" aria-hidden="true"></i> Username or email <span class="required-mark" aria-hidden="true">*</span></label>
          <input type="text" id="identifier" name="identifier" autocomplete="username" autocapitalize="none" spellcheck="false" required aria-required="true" maxlength="150" />
        </div>
        <button type="submit" class="btn-signin" id="btnForgot">Send reset link <i class="fa-solid fa-paper-plane" aria-hidden="true"></i></button>
      </form>
      <p class="auth-reset__links"><a class="auth-link" href="signin.php"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Back to sign in</a></p>
    </div>
  </div>
</div>
<script>
document.getElementById('forgotForm').addEventListener('submit', async function (event) {
    event.preventDefault();
    const input = document.getElementById('identifier'), btn = document.getElementById('btnForgot'), error = document.getElementById('authError');
    const value = input.value.trim();
    error.hidden = true;
    if (!value) { document.getElementById('authErrorText').textContent = 'Enter your username or email.'; error.hidden = false; input.focus(); return; }
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    const body = new FormData();
    body.set('action', 'forgot'); body.set('identifier', value);
    body.set('_csrf_token', document.querySelector('meta[name="csrf-token"]').content);
    try {
        const data = await fetch('../shared/password_reset_actions.php', { method: 'POST', body: body }).then(r => r.json());
        if (!data.success) throw new Error(data.message || 'Unable to complete the request.');
        document.getElementById('forgotForm').hidden = true;
        document.getElementById('forgotLead').hidden = true;
        const done = document.getElementById('authDone');
        done.textContent = data.message; done.hidden = false;
    } catch (e) {
        document.getElementById('authErrorText').textContent = e.message; error.hidden = false;
        btn.disabled = false; btn.removeAttribute('aria-busy');
    }
});
</script>
</body>
</html>
