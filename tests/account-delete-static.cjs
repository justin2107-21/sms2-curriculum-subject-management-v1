'use strict';
// Admin account deletion (Users > Edit User): Super Admin only, inactive accounts only. Static; no database, no browser.
// The behaviour over real HTTP is in tests/account-delete-http.php. Run: node tests/account-delete-static.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').split('\r\n').join('\n');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const between = (source, from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, 'section not found: ' + from); return source.slice(a, b); };
// Every needle is present, in this order.
const inOrder = (source, needles, label) => { let at = -1; for (const needle of needles) { const i = source.indexOf(needle, at + 1); ok(i > at, `${label}: ${needle}`); at = i; } };

// 1. Endpoint: method and CSRF first, then the signed-in account and user.manage; a blocked delete is a 409.
const actions = read('admin/account_actions.php');
inOrder(actions, ["==='delete'){require_http_method(['POST']);require_valid_csrf_token();}", 'require_authenticated_user(true);', "require_permission('user.manage',true);",
    "if($action==='delete'){$service->delete($_POST,(int)current_user_id());json_response(true,'Account deleted.');}"], 'delete request order');
ok(actions.includes('catch(AccountDeletionBlocked $e){json_response(false,$e->getMessage(),[],409);}') && actions.includes('catch(AccountAccessDenied $e){json_response(false,$e->getMessage(),[],403);}'), '409 for linked records, 403 for the role');

// 2. Service: the rules in order, inside one transaction.
const service = read('admin/AccountAdministration.php'), remove = between(service, 'public function delete(array $input,int $actor): void {', 'public function savePermissions(');
inOrder(remove, [
    "if(!in_array(ProvisionalRoles::SUPER_ADMIN,get_user_roles($actor),true))throw new AccountAccessDenied(",
    '$this->db->begin_transaction();',
    "SELECT username,is_active FROM users WHERE id=? FOR UPDATE",
    "throw new InvalidArgumentException('Account not found.')",
    "if($id===$actor)throw new InvalidArgumentException('You cannot delete your own account.')",
    "if((int)$user['is_active']!==0)throw new InvalidArgumentException('Deactivate the account first.')",
    'if(in_array(ProvisionalRoles::SUPER_ADMIN,$roles,true))$this->assertAnotherSuperAdmin($id);',
    "if(($input['confirm_username']??null)!==$user['username'])throw new InvalidArgumentException('Type the username to confirm.')",
    'foreach(self::ARCHIVE_TABLES as $table)', 'WHERE archived_by=?',
    'foreach(self::ACTIVITY_TABLES as $table)', 'SELECT 1 FROM $table WHERE user_id=? LIMIT 1',
    "if($acted)throw new AccountDeletionBlocked('This account has activity history and cannot be deleted. Keep it deactivated so the history stays linked to the person.')",
    "prepare('DELETE FROM users WHERE id=?')",
    "if($s->sqlstate==='23000'",
    'if($s->affected_rows!==1)',
    "audit_log_required('USER_DELETE','user',$id,",
    '$this->db->commit();',
    '}catch(Throwable $e){$this->db->rollback();throw $e;}'
], 'delete rules');
for (const table of ['academic_programs', 'curricula', 'subjects', 'curriculum_elective_groups', 'subject_equivalencies']) ok(between(service, 'private const ARCHIVE_TABLES=', ';').includes(`'${table}'`), 'archived_by is checked on ' + table);
// Every table that ever gained an archived_by column is in that list.
const archived = new Set();
for (const file of fs.readdirSync(path.join(__dirname, '..', 'database/migrations'))) for (const statement of read('database/migrations/' + file).split(';')) {
    const table = statement.match(/(?:ALTER|CREATE) TABLE\s+(\w+)/i); if (table && /(?:ADD COLUMN\s+|^\s*)archived_by\s+INT/im.test(statement)) archived.add(table[1]);
}
ok(archived.size === 5 && [...archived].every(t => between(service, 'private const ARCHIVE_TABLES=', ';').includes(`'${t}'`)), 'no archived_by table is missed: ' + [...archived].join(', '));
// "Activity history" = any row in these tables where the account is the actor. It relies on user_id being the actor, never the target.
ok(service.includes("private const ACTIVITY_TABLES=['audit_logs','cimf_ai_logs'];") && !/FROM \$table WHERE user_id=\?[^"]*(AND|OR)\s/.test(remove), 'activity history is any audit_logs or cimf_ai_logs row by the account, unfiltered');
ok(read('shared/audit.php').includes("$userId = function_exists('current_user_id') ? current_user_id() : null;"), 'audit rows record the acting user, so admin actions done to an account do not count as its history');
const audit = remove.match(/audit_log_required\('USER_DELETE'[^;]*;/)[0];
ok(audit.includes("['username'=>$user['username'],'role'=>implode(', ',$roles)]") && !/email|password/i.test(audit), 'the audit entry holds the username and role, no email or password data');
const messages = [...remove.matchAll(/new (?:AccountDeletionBlocked|InvalidArgumentException|AccountAccessDenied)\('([^']*)'\)/g)].map(m => m[1]);
ok(messages.includes('This account has linked records and cannot be deleted. Keep it deactivated.') && messages.length >= 7 && !messages.some(m => /sql|select|delete from|foreign key|archived_by|_/i.test(m)), 'refusal messages show no SQL or table names');

// 3. Screen: delete markup only for a Super Admin; the button follows the saved status; typed username enables Delete; no double submit.
const form = read('admin/account_form.php'), js = read('js/account-administration.js'), list = read('js/users-list.js');
ok(form.includes('$canDeleteAccounts=in_array(ProvisionalRoles::SUPER_ADMIN,get_user_roles((int)current_user_id()),true);') && (form.match(/<\?php if\(\$canDeleteAccounts\):/g) || []).length === 2, 'both delete blocks are Super Admin only');
const outside = form.replace(/<\?php if\(\$canDeleteAccounts\):[\s\S]*?<\?php endif; \?>/g, '');
ok(!/adminDelete|Delete account/.test(outside), 'nothing about deletion is rendered for other roles');
ok(form.includes('Set the status to Inactive first to enable deletion.') && form.includes('>Delete account?</h2>') && form.includes('This permanently deletes the account and cannot be undone.')
    && /id="adminDeleteSubmit" disabled>Delete<\/button>/.test(form) && /<label for="adminDeleteConfirm">Type /.test(form) && form.indexOf('id="adminAccountModal"') < form.indexOf('id="adminDeleteModal"'), 'texts, labelled field, Delete starts disabled, the dialog is above Edit User');
ok(js.includes("deleteSection.hidden = !user || String(user.id) === deleteSection.dataset.selfId;") && js.includes("const active = !user || String(user.is_active) !== '0';") && js.includes('button.disabled = active;'), 'hidden for your own account, disabled while Active');
ok(js.includes('input.value === deleteTarget.username') && js.includes('if (deleting || !typedMatches()) return;') && js.includes("'Deleting…'") && js.includes("event.key === 'Escape'") && js.includes('requestAnimationFrame(() => input.focus());'), 'exact match, no double submit, loading state, focus on the field');
ok(js.includes('window.CsmsUsersList?.remove(row);') && js.includes('ui.showToast(result.message, \'success\');') && js.includes('ui.showFormError(deleteForm, error.message);') && /records\.splice\(index, 1\);\s*row\.remove\(\);\s*render\(false\);/.test(list), 'success removes the row and recounts; a refusal shows inside the dialog');

// 4. Self-service deletion stays refused.
const auth = read('shared/auth_actions.php'), own = between(auth, "case 'delete_account': {", "log_application_error('Authentication action failed'");
ok(!/DELETE\s+FROM\s+`?users/i.test(auth) && own.includes("respond(false, 'You cannot delete your own account. Contact an administrator.', [], 403);"), 'delete_account still deletes nothing and refuses');
console.log(`PASS: ${n} account-deletion checks (endpoint order, server rules, audit, screen wiring, no self-service deletion).`);
