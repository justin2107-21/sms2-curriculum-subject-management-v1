<?php
// Access chip (one look on every page that edits data), at the top right of the page header.
// A page declares the permission(s) that let it edit; any one of them is enough. The chip shows:
//   no permission                        -> grey  "Read-only for your role"
//   permission, page not version-scoped  -> green "Can edit"
//   permission, version-scoped page      -> green "Can edit", or amber "Locked: <In review|Approved|Archived|Reference>"
//                                           when the selected version is locked (js/csms-access-chip.js, from the context bar).
// Display only: every action is still checked by the server.

if (!function_exists('ui_access_chip')) {
    function ui_access_chip(array $permissions, bool $versionScoped = false, string $id = 'pageAccessChip'): string
    {
        $userId = current_user_id();
        $canEdit = false;
        foreach ($permissions as $permission) {
            if ($userId !== null && user_can($userId, (string)$permission)) { $canEdit = true; break; }
        }
        $state = $canEdit ? 'edit' : 'readonly';
        $label = $canEdit ? 'Can edit' : 'Read-only for your role';
        $icon = $canEdit ? 'fa-pen' : 'fa-eye';
        return '<span class="csms-chip csms-access-chip csms-access-chip--' . $state . '" id="' . htmlspecialchars($id, ENT_QUOTES, 'UTF-8') . '"'
            . ' data-csms-access="' . $state . '"' . ($canEdit && $versionScoped ? ' data-version-scoped="1"' : '')
            . ' role="status"><i class="fa-solid ' . $icon . '" aria-hidden="true"></i> <span class="csms-access-chip__label">' . $label . '</span></span>';
    }
}
