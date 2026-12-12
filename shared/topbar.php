<?php
// Shared application topbar. Authentication and permission checks remain the
// responsibility of the page that includes this presentation component.
$topbarAppRoot = $APP_ROOT ?? '../';
$topbarAvatarInitial = strtoupper(substr((string)($_SESSION['first_name'] ?? 'U'), 0, 1));
// "Signed in as" in the account menu: the session's email address, or the username when there is none. No extra request or query.
$topbarSignedInAs = trim((string)($_SESSION['email'] ?? '')) ?: trim((string)($_SESSION['username'] ?? ''));
$topbarMenuPath = __DIR__ . '/../js/topbar-menu.js';
$topbarMenuVersion = is_file($topbarMenuPath) ? (string)filemtime($topbarMenuPath) : '1';
$topbarClockPath = __DIR__ . '/../js/topbar-clock.js';
$topbarClockVersion = is_file($topbarClockPath) ? (string)filemtime($topbarClockPath) : '1';
$topbarBellPath = __DIR__ . '/../js/notifications.js';
$topbarBellVersion = is_file($topbarBellPath) ? (string)filemtime($topbarBellPath) : '1';
$topbarSessionTimeoutPath = __DIR__ . '/../js/session-timeout.js';
$topbarSessionTimeoutVersion = is_file($topbarSessionTimeoutPath) ? (string)filemtime($topbarSessionTimeoutPath) : '1';
$topbarCurriculumContextPath = __DIR__ . '/../js/curriculum-context.js';
$topbarCurriculumContextVersion = is_file($topbarCurriculumContextPath) ? (string)filemtime($topbarCurriculumContextPath) : '1';
require_once __DIR__ . '/auth.php';
$topbarIdleTimeoutSeconds = CSMS_IDLE_TIMEOUT_SECONDS;
$topbarLastActivity = (int)($_SESSION['_last_activity_at'] ?? time());
$topbarUserId = (int)($_SESSION['user_id'] ?? 0);
require_once __DIR__ . '/authorization.php';
// Acad Faculty (no curriculum.view_unapproved) reads approved BCP versions only; the context bar then explains an empty version list.
$topbarReadScope = $topbarUserId > 0 && !user_can($topbarUserId, 'curriculum.view_unapproved') ? 'restricted' : 'all';
$topbarTokensPath = __DIR__ . '/../css/csms-tokens.css';
$topbarTokensVersion = is_file($topbarTokensPath) ? (string)filemtime($topbarTokensPath) : '1';
?>
<link rel="stylesheet" href="<?= htmlspecialchars($topbarAppRoot . 'css/csms-tokens.css?v=' . $topbarTokensVersion, ENT_QUOTES, 'UTF-8') ?>">
<link rel="stylesheet" href="<?= htmlspecialchars($topbarAppRoot . 'css/session-warning.css?v=' . (is_file(__DIR__ . '/../css/session-warning.css') ? filemtime(__DIR__ . '/../css/session-warning.css') : '1'), ENT_QUOTES, 'UTF-8') ?>">
<link rel="stylesheet" href="<?= htmlspecialchars($topbarAppRoot . 'css/csms-fonts.css?v=' . (is_file(__DIR__ . '/../css/csms-fonts.css') ? filemtime(__DIR__ . '/../css/csms-fonts.css') : '1'), ENT_QUOTES, 'UTF-8') ?>">
<link rel="stylesheet" href="<?= htmlspecialchars($topbarAppRoot . 'css/csms-components.css?v=' . (is_file(__DIR__ . '/../css/csms-components.css') ? filemtime(__DIR__ . '/../css/csms-components.css') : '1'), ENT_QUOTES, 'UTF-8') ?>">
<link rel="stylesheet" href="<?= htmlspecialchars($topbarAppRoot . 'css/csms-ctx-loading.css?v=' . (is_file(__DIR__ . '/../css/csms-ctx-loading.css') ? filemtime(__DIR__ . '/../css/csms-ctx-loading.css') : '1'), ENT_QUOTES, 'UTF-8') ?>">
<?php // Loading layer for the version picker: loaded before <main> so it is in place from the first paint. Without JavaScript it never appears. ?>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/csms-ctx-loading.js?v=' . (is_file(__DIR__ . '/../js/csms-ctx-loading.js') ? filemtime(__DIR__ . '/../js/csms-ctx-loading.js') : '1'), ENT_QUOTES, 'UTF-8') ?>"></script>
<noscript><style>.csms-ctx-load { display: none !important; } main.content.csms-ctx-loading > * { visibility: visible !important; }</style></noscript>
<?php if (getenv('CSMS_DISPOSABLE_PREVIEW') === '1'): ?><p class="synthetic-preview-notice" role="status">Disposable synthetic preview — not BCP academic data. Institutional adoption/approval not verified.</p><?php endif; ?>
<header class="topbar">
  <button class="hamburger" id="hamburgerBtn" type="button" aria-label="Toggle sidebar" aria-controls="sidebar">
    <i class="fa-solid fa-bars" aria-hidden="true"></i>
  </button>
  <span class="topbar-spacer"></span>
  <div class="topbar-right">
    <div class="local-time-display" aria-label="Current time in Manila">
      <time id="localTime">--:--:-- --</time>
    </div>
    <button type="button" class="csms-bell" id="topbarBell" aria-label="Notifications (0 unread)" title="Notifications"
            aria-haspopup="dialog" aria-expanded="false" aria-controls="topbarBellPopup">
      <i class="fa-solid fa-bell" aria-hidden="true"></i><span class="csms-bell__badge" id="topbarBellBadge" aria-hidden="true" hidden></span>
    </button>
    <button type="button" class="avatar" id="topbarUserButton" title="Account menu" aria-label="Open account menu"
            aria-haspopup="menu" aria-expanded="false" aria-controls="topbarUserMenu"><?= htmlspecialchars($topbarAvatarInitial, ENT_QUOTES, 'UTF-8') ?></button>
  </div>
</header>
<?php // Outside the header on purpose: the sticky header is its own stacking layer, which would keep the menu under dialogs. ?>
<div class="csms-usermenu" id="topbarUserPopup" hidden
     data-logout-url="<?= htmlspecialchars($topbarAppRoot . 'shared/auth_actions.php', ENT_QUOTES, 'UTF-8') ?>"
     data-signin-url="<?= htmlspecialchars($topbarAppRoot . 'auth/signin.php', ENT_QUOTES, 'UTF-8') ?>"
     data-csrf-token="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>">
  <div class="csms-usermenu__who" id="topbarUserWho">
    <span class="csms-usermenu__label">Signed in as</span>
    <strong class="csms-usermenu__identity" id="topbarUserIdentity" title="<?= htmlspecialchars($topbarSignedInAs, ENT_QUOTES, 'UTF-8') ?>"><?= htmlspecialchars($topbarSignedInAs, ENT_QUOTES, 'UTF-8') ?></strong>
  </div>
  <div id="topbarUserMenu" role="menu" aria-label="Account" aria-describedby="topbarUserWho">
    <div class="csms-usermenu__divider" role="separator"></div>
    <a class="csms-usermenu__item" role="menuitem" tabindex="-1" href="<?= htmlspecialchars($topbarAppRoot . 'dashboard/account.php', ENT_QUOTES, 'UTF-8') ?>"><i class="fa-solid fa-user" aria-hidden="true"></i><span>Profile</span></a>
    <div class="csms-usermenu__divider" role="separator"></div>
    <button type="button" class="csms-usermenu__item" role="menuitem" tabindex="-1" id="topbarSignOut"><i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i><span>Sign out</span></button>
  </div>
</div>
<?php // Notifications (js/notifications.js): outside the header for the same stacking reason as the account menu. ?>
<section class="csms-notify" id="topbarBellPopup" role="dialog" aria-labelledby="topbarBellTitle" hidden
         data-api="<?= htmlspecialchars($topbarAppRoot . 'shared/notification_actions.php', ENT_QUOTES, 'UTF-8') ?>"
         data-app-root="<?= htmlspecialchars($topbarAppRoot, ENT_QUOTES, 'UTF-8') ?>"
         data-csrf-token="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>">
  <div class="csms-notify__head">
    <h2 class="csms-notify__title" id="topbarBellTitle">Notifications</h2>
    <button type="button" class="csms-link csms-notify__all" id="topbarBellReadAll" disabled>Mark all as read</button>
  </div>
  <ul class="csms-notify__list" id="topbarBellList" aria-labelledby="topbarBellTitle"></ul>
  <p class="csms-empty csms-notify__empty" id="topbarBellEmpty" hidden>You're all caught up.</p>
</section>
<div class="csms-notify-toast" id="topbarBellToast" role="status" aria-live="polite" aria-atomic="true" hidden></div>
<?php require __DIR__ . '/cimf_panel.php'; ?>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/topbar-clock.js?v=' . $topbarClockVersion, ENT_QUOTES, 'UTF-8') ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/topbar-menu.js?v=' . $topbarMenuVersion, ENT_QUOTES, 'UTF-8') ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/notifications.js?v=' . $topbarBellVersion, ENT_QUOTES, 'UTF-8') ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/session-timeout.js?v=' . $topbarSessionTimeoutVersion, ENT_QUOTES, 'UTF-8') ?>"
        data-timeout-seconds="<?= $topbarIdleTimeoutSeconds ?>"
        data-warning-seconds="<?= CSMS_IDLE_WARNING_SECONDS ?>"
        data-last-activity="<?= $topbarLastActivity ?>"
        data-user-id="<?= $topbarUserId ?>"
        data-logout-url="<?= htmlspecialchars($topbarAppRoot . 'shared/auth_actions.php', ENT_QUOTES, 'UTF-8') ?>"
        data-signin-url="<?= htmlspecialchars($topbarAppRoot . 'auth/signin.php?reason=session_timeout', ENT_QUOTES, 'UTF-8') ?>"
        data-csrf-token="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/csms-live-states.js?v=' . (is_file(__DIR__ . '/../js/csms-live-states.js') ? filemtime(__DIR__ . '/../js/csms-live-states.js') : '1'), ENT_QUOTES, 'UTF-8') ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/csms-filter-row.js?v=' . (is_file(__DIR__ . '/../js/csms-filter-row.js') ? filemtime(__DIR__ . '/../js/csms-filter-row.js') : '1'), ENT_QUOTES, 'UTF-8') ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/csms-access-chip.js?v=' . (is_file(__DIR__ . '/../js/csms-access-chip.js') ? filemtime(__DIR__ . '/../js/csms-access-chip.js') : '1'), ENT_QUOTES, 'UTF-8') ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/csms-context-bar.js?v=' . (is_file(__DIR__ . '/../js/csms-context-bar.js') ? filemtime(__DIR__ . '/../js/csms-context-bar.js') : '1'), ENT_QUOTES, 'UTF-8') ?>" data-read-scope="<?= $topbarReadScope ?>"></script>
<script src="<?= htmlspecialchars($topbarAppRoot . 'js/curriculum-context.js?v=' . $topbarCurriculumContextVersion, ENT_QUOTES, 'UTF-8') ?>" data-context-api="<?= htmlspecialchars($topbarAppRoot . 'modules/curriculum/http/working_context_actions.php', ENT_QUOTES, 'UTF-8') ?>" data-csrf-token="<?= htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') ?>" data-user-id="<?= $topbarUserId ?>"></script>
