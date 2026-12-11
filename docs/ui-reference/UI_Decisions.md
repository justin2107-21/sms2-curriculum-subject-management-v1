# CSMS-SMS2 — UI/UX Decisions (approved by the user, 2026-11-03)

Status: approved direction for the `ui-redesign-pilot` branch. Nothing below is implemented yet.
Design authority: Claude designs the UI/UX using the `ui-ux-pro-max` skill within these rules. The Manus AI design is optional reference only; do not wait for it.
Stack: plain PHP + Bootstrap 5.3 (custom Sass build, compiled CSS committed), vanilla JS, Bootstrap Icons. No React, Tailwind or shadcn.

## D1. Program / Curriculum / Version selector stays on the page
- It is NOT in the header. The header holds only global items: menu toggle, clock, user, notifications.
- On pages that need it (Subject Mapping, Pre-requisite Configuration, and any page that depends on a curriculum version), it sits directly under the page title.
- Dashboard may show a small read-only context line (for example "BSIT · College/CHED"), not a selector.

## D2. Program / Curriculum / Version picker (revised 2026-11-03; replaces the compact bar)
- Three select-like fields in one row under the page header, left-aligned: **label above** each field ("Program", "Curriculum", "Version", 13 px semibold), the field about **40 px** high, white, 1 px border, 8 px radius, value text, chevron on the right, the standard keyboard focus ring. Fields 240 px wide (not full width), a small "›" between them. On phones each field is full width.
- Clicking a field opens a **searchable panel** (the `csms-program-picker.js` pattern): search box, result count, grouped options, arrow keys / Enter / Escape, ARIA combobox and listbox. Program options are grouped College / Senior High; Version options show the status ("PREORAL-2026 · Draft", "FINAL · Active"), active first.
- **Recent:** the Program panel starts with a "Recent" group of the user's last 3 complete contexts (`BSIT / BSIT-DEMO-2026 / PREORAL-2026 · Draft`); choosing one applies all three at once. A recent context whose version is gone is refused and forgotten.
- Choosing a program opens Curriculum, then Version; a list with a single option is picked automatically.
- One small **Reset** link (clears the context everywhere; shown in Phase 1 only). When no version is chosen the row shows "Choose a curriculum version to begin".
- Not pinned (confirmed 2026-11-04): with labels above the fields the row is about 60 px tall, so it scrolls with the page. (The earlier 44 px pinned bar is replaced.)
- Built by `js/csms-context-bar.js` + `css/csms-components.css` on Subject Mapping, Pre-requisite Configuration, Electives Manager, Curriculum Export and Grade Weighting Setup. The page's own autocomplete cascade stays underneath as the engine and the original inputs stay in the page (hidden), so every page keeps its own permission-checked lookups, handlers and IDs. Curriculum Builder's program and curriculum screens do not use this context (they pick by card), and Validate Curriculum uses plain selects, so they are not converted.

## D3. Collapsed summary after choosing: two phases (revised 2026-11-05; reverses the 2026-11-03 removal)
- **Phase 1** is the three fields of D2, while choosing. **Phase 2** starts once Program, Curriculum and Version are all chosen: the fields fold into a read-only summary of small uppercase labels PROGRAM / CURRICULUM / VERSION over bold values, with thin "/" dividers.
- To its right: a **Change** link (reopens Phase 1; a **Done** link there folds it again, and choosing a version folds it automatically) and a **version status chip**: Draft gray, Active green, Archived red. No Reset in Phase 2. Reset stays in Phase 1.
- Built in `js/csms-context-bar.js` and `css/csms-components.css`, so every page that uses the picker gets both phases. A page's action buttons stay on the right of the same row.

## D4. Keep the cascading selection, and one working context across modules
- Each choice narrows the next list to what belongs to it. The next list opens automatically; a single option is picked automatically.
- **One working context** is shared by every module page. Any change on any page is saved and applies to all of them, and is always written to the address (`?program_id=&curriculum_id=&version_id=`) so links work.
- **Resolution order on page load:** (a) ids in the address; (b) the user's saved working context; (c) the version the user last edited: newest audit entry by this user that changed version content (placements, prerequisites/corequisites, electives, grade weighting, version create/clone; viewing and exporting do not count); (d) the newest active version by updated_at among programs the user may access, tie-break by program code; (e) otherwise an empty picker with "Choose a curriculum version to begin".
- **Reset is kept (2026-12-11):** Reset saves an explicit "cleared" mark on the server (`{"cleared":1,"recent":[...]}`). Rules (c) and (d) apply only to a user with nothing saved at all; after a Reset, or when the saved version cannot be opened, every page stays empty until the user picks a version or follows a link that names a program, curriculum or version.
- **Permitted** means the user holds that module's view permission and the version exists in a consistent program > curriculum > version chain. The application has no per-program access rules beyond that. An invalid item fails its rule and the next one is tried.
- **Storage:** per user on the server (`user_preferences`, migration 026; `modules/curriculum/http/working_context_actions.php`): authenticated, CSRF on save, no extra RBAC permission, saves not audit-logged, integers only. `sessionStorage` is the fallback if the request fails.

## D5. Manus design (optional reference): what to take and what to leave
| Take | Leave |
|---|---|
| Breadcrumb above the title | Green sidebar (keep BCP navy) |
| Sidebar groups: Workspace, Curriculum, Setup | Serif headings (one sans font) |
| White cards with clear titles and a small link-out icon | Number badges (01 to 05) on menu items |
| Quiet, airy spacing | "Developer demo" box in the sidebar |
| Search with keyboard shortcut (later phase) | Three dropdowns in the header |
| | Prototype and "synthetic data" banners |

**D5 override (approved by the user, 2026-11-03):** the "one sans font, no serif headings" rule is replaced, starting with the **dashboard only**: **DM Sans** for the interface and **Newsreader** (serif) for page and card titles. Both are self-hosted (variable woff2 or ttf) under `assets/ui/dist/fonts/` with their SIL Open Font Licence files; no Google Fonts or other CDN link. Other pages keep the current system font until the user extends the override.

**D5 extension (approved 2026-11-03, Batch 5):** the **page title (h1) uses Newsreader 700 on every page**, same size and position as the dashboard title, so headers match everywhere. The face is declared once in `css/csms-fonts.css` (loaded by `shared/topbar.php`). The interface font on other pages stays the system font; DM Sans remains dashboard-only.

## D6. Text size floor
- Body 16px, tables and menus 14px, nothing below 12px. Contrast at least 4.5:1.

- **Partial addresses:** an address with a program and/or curriculum but no version opens the newest active version under it (active first, then most recently updated; read scope applies to every candidate). Old Curricula links rely on this. Choosing the program or curriculum only is not possible, because the working context is always a full chain.

## D12. Sidebar (Curriculum Builder slice 5)
- Sections in order: **Main** (Dashboard); **Records** (Academic Programs, Subjects); **Curriculum**, the ten official modules as plain links in this order: Curriculum Builder, Subject Mapping, Pre-requisite Configuration, Electives Manager, Academic Strand/Course Assignment, Subject Offering History, Subject Equivalency Tool, Grade Weighting Setup, CHED / DepEd Compliance Validator, Curriculum Export Tool; **Setup** (Users, Permissions, Audit Logs, Account Settings), each shown only to roles with the permission.
- System Settings page removed (display-only; Users and Permissions are in the sidebar). The session inactivity timeout is 300 seconds, a fixed value in code (CSMS_IDLE_TIMEOUT_SECONDS in shared/auth.php); it is not editable in the app. The `settings.view` permission is kept but unused.
- Account deletion: admins deactivate accounts; only a Super Admin can permanently delete one, and only while it is Inactive, by typing its username in Users > Edit User. Deactivation keeps accountability, so deletion is only for accounts created by mistake or never used. The rule: Super Admin only, inactive only, typed confirmation, no activity history (no audit_logs or cimf_ai_logs row made by the account; administrator actions done to it do not count), no linked records. There is no self-service deletion. Rules: Roles_and_Permissions.md, "Deleting accounts".
- No dropdowns. Modules with several views link to their first view, and every view page shows a small view switcher under the title (`pages/_module_views.php`): Program-centric/Subject-centric, Subject history/Curriculum version history, Subject comparison/Equivalency records, and the four Compliance views. The module's sidebar link stays active on every view.
- The classic Curricula list is retired; `curricula.php` redirects to the Builder with the same ids. Subjects is titled "Subjects" with subtitle "Master list of subjects used across curricula".

## D7. Current-sidebar fixes to include
- "Academic Strand/Course Assignment" must not break mid-word.
- Raise the contrast of section headings (MAIN, CURRICULUM & SUBJECT MANAGEMENT); measure it.
- Consistent indentation of sub-items and one active-item style everywhere.

## D8. Smaller page items (Subject Mapping)
- Remove the duplicate year filter (keep the pills or the dropdown, not both).
- Show "52 placements" next to the heading and unit totals.
- Reserve space for the floating CIMF button so it does not cover content.
- **Update 2026-11-05:** CIMF launcher overlap accepted temporarily; CIMF button will be redesigned later. (A reserved strip beside the dashboard was tried and reverted; page margins stay equal on both sides. The bottom padding that clears the launcher at the end of the page stays.)

## D9. Session idle timeout: 5 minutes, with a 60-second warning (approved 2026-11-03)
- Replaces the open "3 vs 5 minutes" question. Idle timeout is **300 seconds**.
- **One source of truth:** `CSMS_IDLE_TIMEOUT_SECONDS` in `shared/auth.php`, with the warning window `CSMS_IDLE_WARNING_SECONDS = 60` next to it. The topbar (and the Bootstrap layout) pass both to `js/session-timeout.js` through `data-timeout-seconds` and `data-warning-seconds`; the script has no numbers of its own. Warning time = timeout − window = **240 s**.
- **Server stays authoritative:** a request after 300 s idle is signed out and redirected to sign-in even with JavaScript off. The warning is display only.
- **Warning modal** (native `<dialog>`, `role="alertdialog"`, focus trapped, background inert): "You'll be signed out in N seconds due to inactivity", a per-second countdown, **Stay signed in** (primary, focused) and **Sign out**. Screen readers get the message on open and announcements at 30 s and 10 s, not every tick. Escape means "Stay signed in" (it never signs out or silently hides the warning).
- **Stay signed in** POSTs `action=activity` to `shared/auth_actions.php`, the existing keep-alive: POST only, CSRF-checked, authenticated, refreshes the server's last-activity time, answers 401 once the session has expired (the client then goes to sign-in). No new endpoint. If the request fails (network, 403) the modal shows an error, the countdown continues and the user can retry or sign out.
- While the warning is open, ordinary mouse/keyboard activity is ignored; only the buttons, or activity in another tab of the same user, dismiss it.
- The keep-alive heartbeat now has a trailing call, so the server's clock is never more than a moment behind the browser's. Without it the "60 seconds" could be up to 30 s too long.
- Tests: `tests/session-timeout-config.php` (DB-free) and the logged-in idle checks (`tools/uitest/run.ps1 -IdleSeconds 300 [-Stay]`).

## D10. Program filter placement on dashboards (approved 2026-11-05)
- **Most cards are program-scoped** (Admin, Staff, Acad Office, Acad Faculty): keep the page-level Program / Strand filter in the page header.
- **Only one card is program-scoped** (Super Admin: Curriculum pipeline by program): no page-level filter. A compact filter sits inside that card's header, right of the title: a small button showing "All programs ▾" that opens the same searchable panel (search, All / College / Senior High, count). It filters only that card. The URL parameter `?program=` is kept.
- The server enforces it: for Super Admin the program filter narrows the pipeline only; the other cards, including Awaiting review, count all programs. Their "View in module" links carry no program. Test: `tests/dashboard-role-payload.php`.
- Rule of thumb for a new profile: count its program-scoped cards; several means page-level, one means card-level.

## D11. Heading font and one surface radius (approved 2026-11-05)
- **Fonts system-wide (replaces the dashboard-only scope in D5):** DM Sans for all body and interface text, Newsreader for titles, both declared once in `css/csms-fonts.css`. No separate code font. Nothing below 12 px.
- **All headings use Newsreader, the page-title font:** page titles, card and section titles, modal titles and tab-panel headings on every page, through `css/csms-components.css`. This extends D5. Body text is unchanged.
- **One radius:** cards, table containers, tab bars, panels and modals use `--csms-radius-surface` (12px). Exceptions: the full-width page header band, and the full-screen phone sheet of the program modal.

## D13. Electives Manager (approved 2026-11-07; plan in `Electives_Plan.md`)
- **Same standard as Pre-requisite and Subject Mapping:** `csms-tabs`, `csms-filter-row` / `csms-select`, `csms-term` + `csms-ctable` tables grouped by Year / Semester, `csms-row-click` rows, `csms-empty`, `csms-info` tooltip, `CsmsReview` for Validation Review, and the shared `csms-menu` row menu (`js/csms-menu.js`). Group names use the Code blue. A "Read-only for your role" badge is shown by permission only.
- **Groups:** college only (SHS categories are not supported; said in the info tooltip). Archived groups are hidden by default. A group with no term sorts last. The summary is derived from the loaded rows ("N groups · M pool subjects"); no unit targets are hardcoded (they belong to the Compliance Validator).
- **Validation Review (six checks, computed in the browser from the workspace):** empty group; pool smaller than required (by subject count until a units column exists); same subject in two groups (a **warning**, not an error: the schema allows it); inactive subject in a pool (real status shown; active groups only); group has no placement; pool subject placed in a different term. Dropped: Duplicate (the unique key makes it impossible), Unmapped Subjects and Missing Context (covered by the placement checks). Fix links go to the Curriculum Builder. Archived groups are not checked. Legacy rows are flagged, never changed.
- **Create/edit dialog:** pool picker as removable chips plus a small table (Code, Subject, Units) and a live message when the pool is smaller than the requirement; server refusals are shown inside the dialog. Save rules are unchanged.
- **Not built (on hold):** elective type, required units, Free/Mandatory behaviour (slice 5, migration 028), pending the client's answers.

## Constraints that still apply
- Functionality is never sacrificed. No page may load both legacy and Bootstrap CSS. Migrate page by page; pilot page = Pre-requisite Configuration. The legacy UI stays the default until a page is approved.
- UI UX Pro Max output is advisory. Its auto design system for this project (dark glassmorphism, green accent) was rejected as a poor fit.
- Do not touch auth, authorization, CSRF, CIMF behavior, the database, migrations or permissions as part of UI work.
