# CSMS-SMS2 Page Guide (Taglish)

Ang CSMS-SMS2 ay ang Curriculum and Subject Management System ng Bestlink College of the Philippines (BCP). Dito inaayos at tinitingnan ang mga curriculum, subjects, at mga rules nito. Ang gumagamit nito ay ang mga staff, admin, at reviewer ng school, hindi ang mga estudyante.

Ginawa ang guide na ito para sa developer na magpapaliwanag ng bawat page sa technical adviser at sa panel. Hindi mo na kailangang magbasa ng code. Lahat ng nakasulat dito ay galing sa code na nasa main branch ngayon.

Paalala: ang data sa system ay draft na galing sa team (BSIT 2026, base sa CHED CMO No. 25, s. 2015). Hindi pa ito BCP-approved. Kapag may hindi ko ma-verify sa code, nakasulat na "Hindi ko ma-verify sa code".

## 1. Mabilis na Overview

### Ano ang system in 5 sentences

- Ang CSMS-SMS2 ay web app na ginawa gamit ang PHP at MySQL/MariaDB (ito ang database).
- Dito nilalagay ang mga academic programs, curricula, subjects, at kung saang year at semester nakalagay ang bawat subject.
- Dito rin sine-set ang prerequisites, electives, grade weighting, at equivalency ng mga subjects.
- May Compliance Validator na nagche-check ng curriculum laban sa mga rules na naka-record sa system, at may Export na nagda-download ng curriculum.
- Bawat user ay may role (RBAC), at ang bawat galaw na mahalaga ay may audit log.

### Main folders

| Folder | Ano ang laman |
|---|---|
| auth/ | Sign-in page (signin.php) |
| dashboard/ | Dashboard, Account Settings, at ang data ng dashboard |
| admin/ | Users, Permissions, Audit Logs |
| modules/curriculum/pages/ | Ang mga page ng 10 modules |
| modules/curriculum/http/ | Mga API endpoint (ang tinatawag ng JavaScript) |
| modules/curriculum/services/ | Business rules (ang "utak" ng bawat module) |
| modules/curriculum/repositories/ | Mga SQL query sa database |
| modules/curriculum/assets/ | JavaScript at CSS ng bawat module |
| shared/ | Login, session, permissions, sidebar, topbar, CIMF panel |
| js/ at css/ | Shared JavaScript at CSS (sidebar, components, dashboard) |
| database/ | Migrations at deploy.php (para sa pag-update ng database) |
| api/v1/ | offerings.php, ang API para sa ibang systems |
| docker/ | Mga file para sa Docker (Hostforge) |
| tests/ | Mga automated test |

### Paano gumagana ang isang page

Halimbawa: ang Academic Strand/Course Assignment page.

1. Binubuksan mo ang `modules/curriculum/pages/academic_program_assignment.php` sa browser.
2. Chine-check ng PHP kung naka-sign in ka at kung may permission ka. Kung wala, ibabalik ka sa sign-in o Access denied.
3. Nag-load ang `assets/program-assignment.js` at humihingi ng data sa API: `modules/curriculum/http/program_assignment_actions.php` at `subject_actions.php`.
4. Chine-check ulit ng API ang permission, tapos tinatawag ang `ProgramSubjectAssignmentService` at `SubjectService` (ang business rules).
5. Ang mga repository ang gumagawa ng SQL query sa table na `program_subject_assignments` at `subjects` sa database.
6. Bumabalik ang sagot bilang JSON (data format), at dini-draw ng JavaScript ang table sa screen.

Kapag may binago (halimbawa New subject), may CSRF token (proteksyon laban sa pekeng request) at may audit log entry.

### Ang 5 roles

Base ito sa `database/ProvisionalRoles.php` at migration 027. Hindi ko tiningnan ang live database, kaya "Hindi ko ma-verify sa code" kung iba ang aktwal na setup doon.

| Role | Pwede | Hindi pwede |
|---|---|---|
| Super Admin | Users, Permissions, Audit Logs; nakikita at nababantayan (monitor) ang lahat ng modules | Mag-submit, mag-approve o mag-return ng curriculum (Staff ang nag-su-submit; Acad - Office lang ang nag-a-approve o nagre-return) |
| Admin | Users (Staff at Acad accounts), Audit Logs, programs, curricula, subjects, assignment, official export, Archives | Permissions, mag-submit, mag-approve o mag-return ng curriculum (monitor lang), mag-manage ng prerequisites at electives |
| Staff | Gumawa ng curriculum at version sa Curriculum Builder, mag-edit ng draft o returned na version, mag-submit for review, gumawa at mag-assign o mag-unassign ng subject, prerequisites, electives, outcome mapping, grade weighting, mag-run ng compliance, draft export | Users, Permissions, Audit Logs, mag-approve, official export |
| Acad - Office | Mag-approve o mag-return ng curriculum, equivalency decisions, mag-verify ng sources, mag-run ng compliance, official export | Mag-edit ng curriculum, mag-create ng subject, Users, Audit Logs |
| Acad - Faculty | Tumingin lang: programs, approved curriculum, subjects at assignments, prerequisites, electives | Lahat ng pag-edit; walang access sa compliance, export, grade weighting, equivalency |

Kapag Acad - Faculty ang user, approved na curriculum versions lang ang nakikita niya, at hindi niya kailanman nakikita ang CHED reference sample (CMO 25).

### Ang 10 modules

| Module | Ano ang ginagawa |
|---|---|
| Curriculum Builder | Gumawa at mag-edit ng curriculum versions at ilagay ang subjects sa year at semester |
| Subject Mapping | I-link ang subjects sa graduate outcomes (IT01 hanggang IT13) at sa course outcomes |
| Pre-requisite Configuration | Mag-set ng prerequisite rules at tingnan ang chain |
| Electives Manager | Gumawa ng elective groups (pumili ng N subjects sa isang pool) |
| Academic Strand/Course Assignment | Ang listahan ng subjects (dati ay hiwalay na Subjects page): gumawa ng subject at i-assign ito sa isang program o strand |
| Subject Offering History | Tingnan kung saan lumalabas ang isang subject sa mga curriculum versions |
| Subject Equivalency Tool | I-record kung equivalent ang dalawang subjects |
| Grade Weighting Setup | Mag-set ng weights (dapat 100%) ng assessment components ng subject |
| CHED / DepEd Compliance Validator | I-check ang curriculum laban sa mga rules na naka-record |
| Curriculum Export Tool | Mag-download ng curriculum bilang CSV o PDF, o mag-print |

## 2. Glossary

- **Curriculum:** ang buong plano ng subjects ng isang program, halimbawa "BSIT 2026".
- **Curriculum version:** isang kopya o bersyon ng curriculum. May status na draft, active, o archived, at may review status (halimbawa under review, approved).
- **Placement:** ang paglalagay ng subject sa isang version, sa isang year at semester. May type na Required o Optional.
- **Subject Master:** ang main na listahan ng lahat ng subjects (table na `subjects`). Wala na itong sariling page: nasa Academic Strand/Course Assignment na ito.
- **Assigned subject:** subject na naka-assign sa isang program o strand. Ang Curriculum Builder ay nagpapakita at naglalagay lang ng subjects na assigned sa program ng curriculum.
- **Reset:** ang Reset button sa context bar ay nililinis ang napiling Program, Curriculum at Version sa lahat ng page, hindi lang sa kasalukuyang page.
- **Prerequisite:** subject na dapat mong ma-take muna bago ang isa pang subject.
- **Elective group:** grupo ng mga subject na pwedeng piliin, halimbawa "pumili ng 1 sa 3". Sa system, "Choose N" ito.
- **Graduate outcome:** ang inaasahang kaya ng graduate. Sa BSIT, may IT01 hanggang IT13 galing sa CMO 25.
- **CLO (Course Learning Outcome):** ang outcome ng isang subject mismo, may kasamang planned assessment.
- **CHED / DepEd:** ang mga ahensya ng gobyerno para sa college (CHED) at basic education (DepEd).
- **CMO:** CHED Memorandum Order, ang opisyal na dokumento ng CHED. Ang ginagamit natin ay CMO No. 25, s. 2015 para sa BSIT.
- **RBAC (role-based access control):** ang access mo ay depende sa role mo.
- **Permission:** isang maliit na pahintulot, halimbawa `subject.create`. Ang role ay koleksyon ng permissions.
- **Session:** ang "naka-sign in" na estado mo. Natatapos ito pagkalipas ng 5 minutes na walang galaw.
- **CSRF token:** isang lihim na code sa bawat form para hindi magamit ng ibang website ang session mo.
- **Audit log:** talaan ng mga mahalagang galaw (sino, ano, kailan).
- **Migration:** SQL file na nag-a-update ng structure ng database, sunud-sunod ang numero (001 hanggang 032, walang 028 at 030).
- **API / endpoint:** isang URL na sumasagot ng data, hindi ng buong page. Halimbawa: `subject_actions.php`.
- **Draft / protected / reference:** ang draft (at ang returned) ay pwedeng i-edit. Ang approved o reference na version ay protektado at hindi na ine-edit; kapag may babaguhin, gagawa ng bagong curriculum (hal. BSIT 2027).
- **CIMF:** ang assistant na nasa kanang bahagi ng page. Nagpapaliwanag lang ito at hindi nagbabago ng data.

## 3. Page-by-page guide

Bawat page ay may parehong template. Ang "Hindi ko ma-verify sa code" ay ginagamit kung hindi ko makumpirma sa code.

### Sign-in page

- **Ano ito:** Ang unang page ng system, dito ka nag-sign in gamit ang username at password.
- **Sino ang pwedeng pumasok:** Kahit sino (public page). Pero ang account ay dapat existing at active. Walang public registration.
- **Ano ang makikita mo:**
  - Title na "Curriculum & Subject Management System" at ang heading na "Sign In to CSMS".
  - Mga field na Username at Password, may button para i-show o i-hide ang password, at may Caps Lock hint.
  - Error box kapag mali ang login.
- **Ano ang pwede mong gawin:**
  - I-type ang username at password, tapos pindutin ang **Sign In**.
  - Kung tama, dadalhin ka sa loading screen (2.5 seconds) at tapos sa Dashboard.
  - Kung kailangan mong palitan ang temporary password, diretso ka sa Account Settings.
- **Saan galing ang data:** Table na `users` (username at password hash), `user_roles` at `roles`. Ang login ay nagsusulat sa `audit_logs` (success at failure). API: `shared/auth_actions.php` (action na `login`).
- **Mga files:** `auth/signin.php`, `shared/auth_actions.php`, `shared/auth.php`, `shared/csrf.php`, `css/auth.css`.
- **Konektado sa:** Dashboard (susunod na page), Account Settings (para sa forced password change). Ang `index.php` ay nagre-redirect dito.
- **Posibleng itanong ng panel:**
  - *Paano naka-save ang password?* Naka-hash gamit ang PHP `password_hash`. Hindi naka-save ang mismong password.
  - *May self-registration ba?* Wala. Ang `auth/register.php` ay sumasagot ng "Not found." Ang admin ang gumagawa ng account.
  - *May Email OTP ba?* Wala. Ang `auth/register2.php` ay nagsasabing "OTP step removed" at nagre-redirect lang sa sign-in.
- **Limitations / Hindi pa tapos:**
  - Walang Email OTP o two-step login.
  - Hindi ko ma-verify sa code kung may lockout pagkatapos ng maraming maling login. Ang nakikita ko lang ay audit log ng bawat failure.

### Dashboard

- **Ano ito:** Ang home page pagkatapos ng sign-in; may mga numero, charts at listahan na iba-iba depende sa role mo.
- **Sino ang pwedeng pumasok:** Lahat ng naka-sign in na may permission na `dashboard.view` (lahat ng 5 roles).
- **Ano ang makikita mo:**
  - Row ng mga stat cards at mga chart (donut, bar, radar) at mga listahan.
  - Super Admin: Active accounts, Need password change, Audit events (7 days), Awaiting review, Accounts by role, Recent role and permission changes.
  - Admin: Active programs, Curricula, Approved versions, Awaiting review, Programs with no curriculum, Official exports.
  - Staff: My drafts, Returned to me, Awaiting decision, Not met checks, at "Needs attention".
  - Acad - Office: Awaiting my review, Average days in review, Approved this month, Returned this month.
  - Acad - Faculty: Approved curricula, Outcomes covered, at Outcome coverage chart. Ang "My subjects" ay naka-"Pending: no faculty-subject link".
  - Filter na Program / Strand at Version (sa ibang role).
- **Ano ang pwede mong gawin:**
  - Pumili ng Program / Strand at Version para i-filter ang mga numero.
  - Mag-click sa isang card o chart para pumunta sa related module.
  - Buksan ang CIMF Assistant (floating button) para ipaliwanag ang dashboard.
- **Saan galing ang data:** Table na `curricula`, `curriculum_versions`, `curriculum_version_review_events`, `curriculum_version_subjects`, `academic_programs`, `audit_logs`, `users` at `user_roles`. API: `dashboard/dashboard_data.php`. Ang mga numero ay kinukuwenta ng `DashboardAnalyticsService`.
- **Mga files:** `dashboard/dashboard.php`, `dashboard/dashboard_data.php`, `dashboard/DashboardAnalyticsService.php`, `dashboard/DashboardAnalyticsRepository.php`, `dashboard/DashboardShaper.php`, `js/curriculum-dashboard.js`, `js/csms-dashboard.js`, `css/csms-dashboard.css`.
- **Konektado sa:** Lahat ng module: ang bawat card ay may link papunta sa Curriculum Builder, Subject Mapping, Users, Audit Logs o Academic Programs.
- **Posibleng itanong ng panel:**
  - *Totoo ba ang mga numero?* Oo, galing sa database. Kapag walang data, "Not available yet" ang lalabas, hindi gawa-gawang numero.
  - *Bakit iba ang dashboard ng bawat role?* Ang `DashboardAnalyticsService` ay may hiwalay na function para sa bawat role.
  - *Ano ang loading screen bago ang dashboard?* `dashboard/loading.php`, welcome screen lang na 2.5 seconds.
- **Limitations / Hindi pa tapos:**
  - Ang "My subjects" ng Acad - Faculty ay hindi pa gumagana dahil wala pang link ng faculty sa subjects.
  - Ang mga numero ay depende sa data na nasa database (draft pa ang laman).

### Academic Programs

- **Ano ito:** Listahan ng mga College programs at Senior High School strands, at doon din gumagawa ng bagong program.
- **Sino ang pwedeng pumasok:** Lahat ng may `program.view` (lahat ng 5 roles).
- **Ano ang makikita mo:**
  - Table na may Code, Program / Strand, Degree Level, Curricula (ilan), at Status.
  - Filter ayon sa category: All, College, Senior High.
  - Program Details dialog kapag nag-click ka ng row.
- **Ano ang pwede mong gawin:**
  - **New Program:** gumawa ng program (Super Admin at Admin).
  - **Edit:** baguhin ang program (Super Admin at Admin).
  - **Archive:** itago ang program (hindi dine-delete; may Restore sa Account Settings, Archives).
  - Sa Program Details: tingnan ang mga curricula at versions (basa lang), at **Open in Builder**. Hindi dito gumagawa o nag-e-edit ng curriculum: sa Curriculum Builder iyon.
- **Saan galing ang data:** Table na `academic_programs`, `curricula`, `curriculum_versions`. API: `modules/curriculum/http/program_actions.php` at `curriculum_actions.php`.
- **Mga files:** `modules/curriculum/pages/academic_programs.php` (ginagamit ang `curriculum_builder.php`), `modules/curriculum/assets/curriculum-builder.js`, `curriculum.css`, `curriculum-common.js`.
- **Konektado sa:** Curriculum Builder (Open in Builder, at doon gumagawa ng curriculum), Academic Strand/Course Assignment (subjects ng bawat program), Dashboard.
- **Posibleng itanong ng panel:**
  - *Bakit walang Delete?* Archive lang, para hindi mawala ang history at may audit.
  - *Saan galing ang listahan ng programs?* Team-provided ito, hindi pa client-confirmed.
  - *Bakit magkahiwalay ang College at SHS?* Dahil magkaiba ang year labels (Year 1-4 vs Grade 11-12).
- **Limitations / Hindi pa tapos:**
  - Ang listahan ng programs ay galing sa team, hindi pa kumpirmado ng BCP.
  - Hindi ko ma-verify sa code kung may limit sa dami ng programs na ipinapakita.

### Curriculum Builder

- **Ano ito:** Ang main workspace kung saan ginagawa at ine-edit ang curriculum versions at inilalagay ang subjects sa year at semester.
- **Sino ang pwedeng pumasok:** May `curriculum.view` (lahat ng roles). Ang pag-edit ay para sa may `curriculum.update` (Super Admin, Admin, Staff).
- **Ano ang makikita mo:**
  - Context bar: Program, Curriculum, Version.
  - Ulo ng version: pangalan, mga chip (status, review status), total units, "Target" units (kung may rule na naka-set), at bilang ng conflicts.
  - Tab na **Plan**: mga subjects na naka-group ayon sa Year at Semester, may units bawat term, at "Find a subject".
  - Tab na **Details and references**: Version details at mga Attached sources.
  - Tab na **Review history**: Date, By, Action, Status, Reason.
- **Ano ang pwede mong gawin:**
  - **Add subject** (o ang "+" sa bawat term): maglagay ng subject sa year at semester. Ang listahan ay subjects lang na assigned sa program ng curriculum (sa Academic Strand/Course Assignment); ang hindi assigned ay tinatanggihan ng server.
  - **Pencil (Edit placement):** palitan ang Type (Required o Optional), Year at Semester.
  - **X:** tanggalin ang subject sa version.
  - **+ New curriculum** (sa dulo ng Curriculum list ng context bar, o sa empty state kapag wala pang curriculum ang program): dito ginagawa ang bagong curriculum, kasama ang unang version nito. Walang laman ang bagong version hanggang maglagay ka ng subjects. **+ New version** ay nasa dulo ng Version list.
  - Sa ⋮ menu: **Edit version details**, **Edit curriculum details**, Compare versions, Graduate outcomes (link papunta sa Subject Mapping).
  - **Edit version details:** pangalan, effective academic year at description. Pwede lang kapag Draft o Returned ang version.
  - **Edit curriculum details:** code at name. Pwede lang habang walang version na under review, approved (kahit archived na) o active. Kapag mayroon, naka-freeze na ang curriculum: gumawa ng bagong curriculum para magbago. Ang CHED reference sample ay hindi kailanman pwedeng i-edit.
  - Kapag naka-block, nakikita pa rin ang menu item pero disabled, at nasa tooltip ang dahilan. Ang bawat pagbabago ay may audit log at may linya sa Review history ng bawat version; ang binago pagkatapos ng huling Return ay may chip na "Changed since return".
  - Direct approval: **Submit for review** (Staff, sa Draft o Returned na may kahit isang subject), tapos **Approve** o **Return for changes** (Acad - Office, may reason). Walang nakakapag-approve ng sarili niyang submission. Ang Super Admin at Admin ay nagmo-monitor lang: hindi sila nag-su-submit, nag-a-approve o nagre-return. Walang classify o revision na kailangan.
  - Kapag Approved: naka-lock na; walang button at walang note sa version card, ang green na **Approved** chip lang sa context bar. Para magbago, gumawa ng bagong curriculum (hal. BSIT 2027).
  - Sa tab na Details and references: **Attach supporting document (optional)**; hindi ito kailangan para mag-submit o ma-approve.
  - **Export** (link papunta sa Export Tool).
  - Ang warning icon sa isang subject ay nagbubukas ng "Prerequisite conflict" dialog.
- **Saan galing ang data:** Table na `curricula`, `curriculum_versions`, `curriculum_version_subjects`, `curriculum_version_review_events`, `curriculum_version_references`, `curriculum_subject_requirements`. API: `program_actions.php`, `curriculum_actions.php`, `version_actions.php`, `assignment_actions.php`, `requirement_actions.php`, `review_actions.php`, `version_reference_actions.php`. May audit log ang bawat pagbabago.
- **Mga files:** `modules/curriculum/pages/curriculum_builder.php`, `builder_workspace.php`, `assets/builder-workspace.js`, `builder-workspace.css`, `placement-groups.js`, `CurriculumVersionSubjectService.php`.
- **Konektado sa:** Academic Strand/Course Assignment (aling subjects ang pwedeng ilagay), Prerequisites (conflicts), Subject Mapping, Compliance Validator (target units), Export, Compare Curriculum Versions.
- **Posibleng itanong ng panel:**
  - *Bakit hindi ko ma-edit ang version?* Draft at Returned lang ang pwedeng i-edit. Ang under review, approved, o reference ay protektado. Ang server ang nagde-decide, hindi lang ang button.
  - *Bakit hindi ko mahanap ang isang subject sa Add subject?* Hindi pa ito assigned sa program. I-assign muna ito sa Academic Strand/Course Assignment.
  - *Bakit hindi ko ma-rename ang curriculum?* May version na itong under review, approved o ginagamit, kaya naka-freeze. Gumawa ng bagong curriculum.
  - *Ano ang mangyayari kung ilipat ko ang prerequisite sa mas huling term?* Tatanggihan ng server at ipapakita ang conflict.
  - *Bakit hindi pwedeng i-approve ang sarili kong submission?* Rule ito: ibang tao ang magde-decide.
- **Limitations / Hindi pa tapos:**
  - Ang "Target" units ay lumalabas lang kung may rule na naka-set.
  - Hindi ko ma-verify sa code ang eksaktong dahilan ng bawat status chip; basahin sa screen.

### Subject Mapping

- **Ano ito:** Dito ini-link ang subjects sa graduate outcomes at sa course outcomes ng isang curriculum version.
- **Sino ang pwedeng pumasok:** May `curriculum.view` (lahat ng roles). Ang pag-edit ng links ay para sa `curriculum.outcome_mapping.manage` (Super Admin at Staff); ang CLO ay `curriculum.clo.manage` at ang assessment plan ay `curriculum.assessment_plan.manage` (Super Admin at Staff).
- **Ano ang makikita mo:** Context bar at 4 tabs:
  - **Curriculum Map:** table ng subjects (hilera) laban sa IT01 hanggang IT13 (hanay). May check mark kung naka-link. May search at filter ng year, semester, at mapped o unmapped.
  - **Mapping Review:** 6 na checks: Missing / Invalid Placement, Duplicate Placements, Missing Year / Grade, Missing Semester, Outcomes with no mapped subject, Subjects mapped to no outcome.
  - **Graduate Outcomes:** listahan ng 13 outcomes na may status (Mapped, Incomplete, Unmapped, Not assessed) at bilang ng linked subjects. May "Source details".
  - **Course outcomes:** pumili ng subject placement at tingnan o gumawa ng CLOs at planned assessments.
- **Ano ang pwede mong gawin:**
  - Sa Curriculum Map: i-click ang cell para mag-link o mag-unlink ng subject at outcome (may reason na kailangang isulat).
  - Sa Graduate Outcomes: buksan ang dialog ng isang outcome. Makikita ang Linked subjects, may **Remove link**, **Assess coverage** (Mark Coverage Incomplete o Complete), at ang button na **Map subjects in Curriculum Map**.
  - Sa Course outcomes: **Create CLO**, i-align ang CLO sa outcome, at mag-record ng planned assessment.
  - **Edit placements in Builder** (link).
- **Saan galing ang data:** Table na `curriculum_version_subjects`, `curriculum_outcome_catalog`, `curriculum_version_subject_outcomes`, `curriculum_version_outcome_coverage`, `curriculum_version_course_learning_outcomes`, `curriculum_version_clo_outcome_alignments`, `curriculum_version_clo_assessment_plans`. API: `assignment_actions.php`, `outcome_mapping_actions.php`, `clo_assessment_actions.php`.
- **Mga files:** `modules/curriculum/pages/subject_mapping.php`, `assets/subject-mapping-final.js`, `subject-mapping-final.css`, `subject-mapping-data.js`, `subject-mapping-matrix.js`, `outcomes-presentation.js`.
- **Konektado sa:** Curriculum Builder (placements), Dashboard (Outcome coverage ng Acad - Faculty), Export at Print (CLO at outcome mapping).
- **Posibleng itanong ng panel:**
  - *Saan galing ang IT01 hanggang IT13?* Sa CHED CMO No. 25, s. 2015, Sec. 6.3. Para sa BSIT lang ang catalog.
  - *Ibig sabihin ba ng link ay natupad na ang outcome?* Hindi. Ipinapakita lang nito ang disenyo ng curriculum, hindi ang attainment o compliance.
  - *Bakit walang Subject Trace tab?* Tinanggal ito dahil placement lang ang ipinapakita; nasa Academic Strand/Course Assignment at Builder na iyon.
- **Limitations / Hindi pa tapos:**
  - Walang catalog ng outcomes para sa ibang programs; "No outcome catalog for this program yet" ang lalabas.
  - Wala pang per-subject mapping dialog (13 checkboxes sa isang subject). Ito ang planong susunod.
  - Hindi pa BCP-approved ang mga mapping; draft ang data.

### Pre-requisite Configuration

- **Ano ito:** Dito sine-set at tinitingnan ang prerequisite rules ng mga subject sa isang curriculum version.
- **Sino ang pwedeng pumasok:** May `prerequisite.view` (lahat ng roles). Ang pag-edit ay `prerequisite.manage` (Super Admin at Staff).
- **Ano ang makikita mo:** Context bar at 3 tabs:
  - **Prerequisite Rules:** mga rule na naka-group ayon sa term, may filter ng year, semester, at "All subjects / Has rules / No rules".
  - **Chain Viewer:** diagram ng mga subject at ang mga prerequisite nila. May **Requires** (ano ang kailangan) at **Unlocks** (ano ang mabubuksan), **Fit** at **Reset** para sa view.
  - **Validation Review:** 5 checks: Circular Dependencies, Duplicate Rules, Sequencing Conflicts, Missing Placement, Rule uses a non-active subject.
- **Ano ang pwede mong gawin:**
  - **+ Add Prerequisite** (puwedeng **+ Add another prerequisite**), **Edit Rule**, **Remove Rule** (may confirm).
  - "View in chain" mula sa row menu.
  - Buksan ang Prerequisite Details at ang CIMF para sa paliwanag.
- **Saan galing ang data:** Table na `curriculum_subject_requirements`, `curriculum_version_subjects`, `subjects`, `curriculum_versions`. API: `requirement_actions.php` at `cimf_actions.php`.
- **Mga files:** `modules/curriculum/pages/prerequisite_configuration.php`, `assets/prerequisite-configuration.js`, `prerequisite-configuration.css`, `cimf-prerequisite.js`, `CurriculumSubjectRequirementRepository.php`.
- **Konektado sa:** Curriculum Builder (nagpapakita ng conflicts), Academic Strand/Course Assignment, Dashboard (Prerequisite health), Compliance Validator (may rule na nakadepende sa prerequisite ng NSTP 1 at NSTP 2).
- **Posibleng itanong ng panel:**
  - *Ano ang sequencing conflict?* Kapag ang prerequisite ay nasa parehong term o mas huli kaysa sa subject.
  - *Pwede bang mag-loop ang prerequisites?* Hindi; ang "Circular Dependencies" check ay naghahanap nito.
  - *Draft lang ba ang pwedeng i-edit?* Oo, ang version ay kailangang editable.
- **Limitations / Hindi pa tapos:**
  - Dalawa sa mga naka-save na rule ng CAP101 ay iba sa CMO 25 (nakalista sa docs); hindi pa naaayos dahil ang owner ang magde-decide.
  - Wala itong source field kung saan galing ang bawat rule.

### Electives Manager

- **Ano ito:** Dito ginagawa ang elective groups: pumipili ang student ng N subjects mula sa isang pool sa iisang term.
- **Sino ang pwedeng pumasok:** May `elective.view` (lahat ng roles). Ang pag-edit ay `elective.manage` (Super Admin at Staff).
- **Ano ang makikita mo:** Context bar at 2 tabs:
  - **Elective Groups:** mga group na naka-table ayon sa Year at Semester, may "Choose N", bilang ng subjects sa pool at units. May search at filter ng year, semester, at status (Active, Inactive, Archived).
  - **Validation Review:** 6 na checks: Empty group, Pool smaller than required, Same subject in two groups, Inactive subject in a pool, Group has no placement, Pool subject placed in a different term.
  - Kapag walang group: "No elective groups yet" at ang button na **Create Elective Group**.
- **Ano ang pwede mong gawin:**
  - **Create Elective Group:** Group name, Year, Semester, Number of subjects to choose, Status, at Subject pool.
  - **View pool**, **Edit group**, **Archive group** sa row menu.
  - I-click ang warning icon para makita ang issues ng group.
- **Saan galing ang data:** Table na `curriculum_elective_groups`, `curriculum_elective_group_subjects`, `curriculum_version_subjects`. API: `modules/curriculum/http/elective_group_actions.php`.
- **Mga files:** `modules/curriculum/pages/electives_manager.php`, `assets/electives-manager.js`, `electives-manager.css`, `ElectivesWorkspaceService.php`, `ElectivesWorkspaceRepository.php`.
- **Konektado sa:** Curriculum Builder (placements ng subjects), Academic Strand/Course Assignment, Dashboard (bilang ng elective groups), Compliance Validator (rule na 12 units ng professional electives).
- **Posibleng itanong ng panel:**
  - *Bakit walang elective group sa BSIT 2026?* Ang service ay humihingi ng kahit 2 subjects sa pool. Ang IT ELECTIVE 1 hanggang 4 ay tig-iisa ang term kaya hindi sila magkakasya sa isang group. Hindi ito ni-bypass.
  - *Ano ang sinasabi ng CMO 25 tungkol sa electives?* Apat na elective slots na tig-3 units (12 units), at may listahan ng "Recommended Electives". Wala itong rule na nag-uugnay ng slot sa listahan.
  - *Bakit 14 units ang elective sa data natin?* 3 + 3 + 3 + 5 ito sa team dataset. Ang IT ELECTIVE 4 ay 5 units, at hindi pa ito binago.
- **Limitations / Hindi pa tapos:**
  - Wala pang elective groups sa BSIT 2026 hanggang ibigay ng BCP ang listahan ng electives.
  - Walang unit requirement o "Mandatory/Free" na type ang elective groups (naka-hold ito).

### Academic Strand/Course Assignment

- **Ano ito:** Ang listahan ng lahat ng subjects at kung aling program o strand ang naka-assign sa bawat isa. Dito na rin ang dating Subjects page (ang `subjects.php` ay nagre-redirect dito). Ang "assigned" ay hiwalay sa kung saan nakalagay na year at semester ang subject.
- **Sino ang pwedeng pumasok:** May `program_assignment.view` (lahat ng 5 roles). Ang New subject ay `subject.create`; ang pag-assign at unassign ay `program_assignment.manage` (Super Admin, Admin at Staff). Basa lang ang Acad - Office at Acad - Faculty.
- **Ano ang makikita mo:** Dalawang level.
  - **Program list:** mga card ng College degree programs at SHS strands, isang search para sa programs, strands at assigned subjects, at sa dropdown nito ang "Unassigned subjects" (mga subject na walang program, may **Assign to program**).
  - **Program view** (kapag nag-click ka ng isang program): ang assigned subjects ng program na iyon (Code, Title, Units, Curricula, Status), ilang curricula ang gumagamit ng bawat isa, "Not in a curriculum yet", at **Back to programs**.
  - Subject dialog: details ng subject at kung saang curriculum versions ito ginagamit.
- **Ano ang pwede mong gawin:**
  - **New subject:** gumawa ng subject at i-assign ito agad sa isa o higit pang programs (isang transaction).
  - **Assign existing subject:** i-assign sa program ang subject na nasa listahan na.
  - **Unassign:** tanggalin ang assignment. Tinatanggihan ito ng server kapag nakalagay pa ang subject sa isang curriculum ng program: "This subject is placed in a curriculum of this program. Remove it from the curriculum first."
  - Hindi pwedeng paghaluin ang College at SHS: ang subject na pang-SHS ay hindi ma-a-assign sa college program, at ang pang-college ay hindi ma-a-assign sa strand.
  - **Edit** at **Archive** ng subject sa dialog (kapag may permission).
  - **CIMF Assignment Review:** mga subject na hindi pa nasa curriculum at mga subject na walang program.
- **Saan galing ang data:** Table na `subjects`, `program_subject_assignments`, `curriculum_version_subjects`, `curriculum_versions`. API: `modules/curriculum/http/program_assignment_actions.php` at `subject_actions.php`.
- **Mga files:** `modules/curriculum/pages/academic_program_assignment.php` (ang `program_centric_assignment.php` at `subject_centric_assignment.php` ay nagbubukas lang nito, at ang `subjects.php` ay redirect), `assets/program-assignment.js`, `assignment-views.js`, `subject-catalog.js`, `subject-form.js`, `ProgramSubjectAssignmentService.php`, `SubjectService.php`.
- **Konektado sa:** Curriculum Builder (subjects lang na assigned sa program ang pwedeng ilagay), Subject Mapping, Prerequisites, Electives, Equivalency at Grade Weighting (lahat sila ay gumagamit ng subjects dito).
- **Posibleng itanong ng panel:**
  - *Nasaan ang Subjects page?* Pinagsama na ito sa Academic Strand/Course Assignment.
  - *Ano ang pagkakaiba ng assigned at placed?* Assigned ay "pwedeng gamitin ng program." Placed ay "nakalagay sa isang year at semester ng isang version."
  - *Bakit hindi ko ma-unassign ang isang subject?* Nakalagay pa ito sa isang curriculum ng program. Tanggalin muna ito sa Curriculum Builder.
  - *Bakit hindi ma-assign ang subject sa isang strand?* Pang-college ang subject; hindi pwedeng paghaluin ang College at SHS.
- **Limitations / Hindi pa tapos:**
  - Ang kahulugan ng "Strand assignment" para sa SHS ay hindi pa napagpapasyahan ng team (ayon sa handoff doc).
  - Wala pang programs ng ibang strand na may kumpletong data.

### Subject Offering History

- **Ano ito:** Read-only na history ng kung saan lumalabas ang isang subject sa iba't ibang curriculum versions.
- **Sino ang pwedeng pumasok:** May `subject_history.view` at `curriculum.view` (Super Admin, Admin, Staff, Acad - Office).
- **Ano ang makikita mo:**
  - Search ng subject, at table ng mga lugar na kinaroroonan nito: Code, Title, Units, Year & Semester, Type, Version, Status, Stored date.
  - Hiwalay na table ng **Reported offerings** galing sa ibang systems: Academic year, Term, Sections, Enrolled, Flags, Source system, Received.
  - Link na **Compare versions** papunta sa Compare Curriculum Versions.
- **Ano ang pwede mong gawin:**
  - Pumili ng subject at tingnan ang history; buksan ang Subject History Details.
  - **Summarize History with CIMF** (kung naka-on ang AI; ang mga findings ay kinukuwenta ng PHP).
  - **Compare versions** at **View in Subject Mapping** (links).
  - Walang add, edit o delete sa page na ito.
- **Saan galing ang data:** Placement history ay mula sa `curriculum_version_subjects`, `curriculum_version_subject_snapshots` at `curriculum_versions`. Ang reported offerings ay mula sa table na `reported_offerings`, na pinupunan ng ibang systems sa pamamagitan ng `api/v1/offerings.php`. API ng page: `subject_history_actions.php`.
- **Mga files:** `modules/curriculum/pages/subject_history_view.php`, `assets/offering-history.js`, `subject-history.css`, `SubjectOfferingHistoryService.php`, `SubjectOfferingHistoryRepository.php`. Ang `subject_offering_history.php` ay old address na nagre-redirect.
- **Konektado sa:** Curriculum Builder (versions), Subject Mapping, Compare Curriculum Versions, at sa ibang systems na magpapadala ng offerings (API).
- **Posibleng itanong ng panel:**
  - *Bakit walang laman ang Reported offerings?* Wala pang ibang system na nagpapadala. Walang data hanggang may API client at magpadala.
  - *Enrollment ba ito?* Hindi. Placement history lang ito, at ang reported offerings ay hindi vini-verify ng CSMS.
  - *Paano pumapasok ang data ng ibang system?* Sa `api/v1/offerings.php` gamit ang API key (Bearer), HTTPS lang sa production, at may rate limit.
- **Limitations / Hindi pa tapos:**
  - Walang laman ang Reported offerings hanggang may magpadala; walang UI para gumawa ng API client (CLI script lang: `scripts/api-client-create.php`).
  - Walang data tungkol sa instructors o enrollment verification.

### Compare Curriculum Versions

- **Ano ito:** Pahina na nagpapakita ng pagkakaiba ng isang revised na version at ng original nito.
- **Sino ang pwedeng pumasok:** May `subject_history.view` (Super Admin, Admin, Staff, Acad - Office).
- **Ano ang makikita mo:**
  - Pagpili ng curriculum at ng dalawang version.
  - Table na Subject, Change, Original, Revised.
  - Version Change Details dialog.
- **Ano ang pwede mong gawin:**
  - Pumili ng versions at tingnan ang mga added, removed, moved na subjects at iba pang pagbabago.
  - Magtanong sa CIMF (Explain/Summarize Version Changes).
  - Read-only: walang binabago.
- **Saan galing ang data:** `curriculum_versions` at `curriculum_version_subjects` (kinukuwenta ng `CurriculumHistoryComparison`). API: `subject_history_actions.php`.
- **Mga files:** `modules/curriculum/pages/curriculum_history_view.php`, `assets/curriculum-history-comparison.js`, `version-comparison.js`, `CurriculumHistoryComparison.php`.
- **Konektado sa:** Curriculum Builder (menu na "Compare versions" sa More), Subject Offering History (link na Compare versions).
- **Posibleng itanong ng panel:**
  - *Ano ang original?* Ang baseline na version kung saan ginawa ang revision.
  - *Pwede bang mag-compare ng kahit anong dalawang version?* Hindi ko ma-verify sa code ang lahat ng limitasyon; ang page ay para sa revised at recorded original.
  - *Nagbabago ba ang data dito?* Hindi.
- **Limitations / Hindi pa tapos:** Kailangan ng recorded original (baseline) ang revised version para magamit; kung wala, walang maikukumpara.

### Subject Equivalency Tool

- **Ano ito:** Dito nire-record ng tao kung equivalent ba ang dalawang subjects (Subject A at Subject B).
- **Sino ang pwedeng pumasok:** May `equivalency.view` (Super Admin, Admin, Staff, Acad - Office). Ang pag-record, edit, archive ay `equivalency.manage` (Super Admin at Acad - Office).
- **Ano ang makikita mo:**
  - Table na Subject A, Subject B, Decision, Reason, Reviewed by, Reviewed at, Actions.
  - Mga filter: Decision (Equivalent, Not equivalent, Needs review), Status (Active, Archived), Program, petsa, at kung may reason. May "More filters" at "Clear filters".
  - Paging na 10, 20, 50, 100 rows.
- **Ano ang pwede mong gawin:**
  - **Record decision:** pumili ng Subject A at B, Decision, at Reason; may "Compared" na panel na nagpapakita ng paghahambing.
  - **Edit decision**, **Archive**, **Restore**.
  - **Review with CIMF:** paliwanag lang ng pagkakatulad at pagkakaiba.
- **Saan galing ang data:** Table na `subject_equivalencies`, `subjects`, `program_subject_assignments`, `curriculum_version_subjects`, `users`. API: `modules/curriculum/http/equivalency_actions.php`.
- **Mga files:** `modules/curriculum/pages/subject_equivalency.php`, `assets/subject-equivalency.js`, `subject-equivalency.css`, `SubjectEquivalencyService.php`, `SubjectEquivalencyRepository.php`. Ang `equivalency_records.php` at `subject_comparison.php` ay old addresses na nagre-redirect dito.
- **Konektado sa:** Academic Strand/Course Assignment (Subject Master at program filter), CIMF.
- **Posibleng itanong ng panel:**
  - *Awtomatiko ba ang decision?* Hindi. Tao ang nagde-decide; ang CIMF ay nagpapaliwanag lang.
  - *Bakit may "Needs review"?* Para sa mga pares na hindi pa napagpapasyahan.
  - *Nade-delete ba ang decision?* Hindi, naka-archive lang, para may history.
- **Limitations / Hindi pa tapos:**
  - Walang sourced na data para dito; kaunti o walang record. Hindi ko ma-verify ang bilang sa live database.
  - Hindi ko ma-verify sa code kung ginagamit ang mga decision na ito ng ibang module bukod sa pagpapakita at sa CIMF.

### Grade Weighting Setup

- **Ano ito:** Dito sine-set ang bigat (weight, sa percent) ng bawat assessment component ng isang subject sa isang curriculum version.
- **Sino ang pwedeng pumasok:** May `grade_weighting.view` (Super Admin, Admin, Staff, Acad - Office). Ang pag-edit ay `grade_weighting.manage` (Super Admin at Staff).
- **Ano ang makikita mo:**
  - Table na Code, Title, Year & Semester, Components, Total %, Status.
  - Status na **Configured** (100%), **Incomplete**, o **Not configured**.
  - Filter ng status, year level, semester, at paging (10 hanggang 100 rows).
- **Ano ang pwede mong gawin:**
  - Buksan ang subject, **Add component** (pangalan at weight %), at **Save changes**.
  - **Remove configuration** (may confirm).
  - May babala kapag may unsaved changes ("Discard unsaved changes?").
  - **Review with CIMF** para sa paliwanag.
- **Saan galing ang data:** Table na `grade_weighting_schemes`, `grade_weighting_components`, `curriculum_version_subjects`, `subjects`. API: `modules/curriculum/http/grade_weighting_actions.php`.
- **Mga files:** `modules/curriculum/pages/grade_weighting_setup.php`, `assets/grade-weighting.js`, `grade-weighting.css`, `GradeWeightingService.php`, `GradeWeightingRepository.php`.
- **Konektado sa:** Curriculum Builder (placements), Dashboard ng Staff ("incomplete grade weighting" sa Needs attention), CIMF.
- **Posibleng itanong ng panel:**
  - *Bakit dapat 100%?* Ang Configured na status ay kapag ang total ng weights ng subject ay 100.
  - *Saan galing ang weights?* Walang sourced na weights sa system; walang nilagay na numero.
  - *Pwede bang i-edit sa approved version?* Hindi; protektado ang version.
- **Limitations / Hindi pa tapos:**
  - Ang weights ay sadyang walang laman: walang verified source (halimbawa DepEd weights).
  - Mga component weights lang ang laman ng page; hindi ko ma-verify sa code ang ibang grading features.

### CHED / DepEd Compliance Validator

- **Ano ito:** Nagche-check ng isang curriculum version laban sa mga rules at sources na naka-record sa system, at nagpapakita ng resulta.
- **Sino ang pwedeng pumasok:** May `compliance.view` (Super Admin, Admin, Staff, Acad - Office). Mag-run: `compliance.run` (Super Admin, Staff, Acad - Office). Mag-manage ng rules at sources: `compliance.manage` (Super Admin). Mag-verify ng source: `compliance.reference.verify` (Super Admin at Acad - Office).
- **Ano ang makikita mo:** Isang page na may 4 na view (`?view=`):
  - **Results:** Rule, Source, Requirement, Actual, Result, Explanation. Ang Result ay **Met**, **Not met**, o **Cannot determine**.
  - **Rule library:** mga rule (Origin: Library o Custom; Status: Active o Inactive).
  - **Sources:** mga dokumento (CHED, DepEd, Institutional, Other) na may status na Draft, Source confirmed, o Inactive.
  - **History:** mga nakaraang run: Run date, Program, Curriculum, Version, Met, Not met, Cannot determine, Run by.
- **Ano ang pwede mong gawin:**
  - **Check now:** chine-check ang napiling version laban sa mga active na rules, at nase-save ang resulta sa Past checks (History). Nagre-record lang ito ng check; walang binabago sa curriculum. Kailangan ng `compliance.run`.
  - **Add rule** at **Add source** (Super Admin).
  - Buksan ang Details ng isang rule o source; magtanong sa CIMF (Explain Finding, Rule, Reference).
- **Saan galing ang data:** Table na `compliance_rules`, `compliance_library_rules`, `compliance_library_results`, `compliance_references`, `compliance_reference_evidence_events`, `compliance_validation_runs`, `compliance_validation_results`. API: `modules/curriculum/http/compliance_actions.php`.
- **Mga files:** `modules/curriculum/pages/compliance_validator.php`, `assets/compliance-validator.js`, `compliance-validator.css`, `ComplianceValidationService.php`, `ComplianceLibraryCatalog.php`, `ComplianceRuleService.php`, `ComplianceReferenceService.php`. Ang `validate_curriculum.php`, `validation_history.php`, `compliance_rules.php` at `compliance_references.php` ay old addresses na nagre-redirect dito.
- **Konektado sa:** Curriculum Builder (target units), Prerequisites, Electives, Dashboard ng Staff (Not met checks).
- **Posibleng itanong ng panel:**
  - *Ibig sabihin ba ng "Met" ay compliant ang curriculum?* Hindi. Ang "Met" ay para lang sa partikular na rule. Walang "compliant" o "approved" na label sa system.
  - *Ano ang mga rule ngayon?* Anim na library rules: 146 units (CMO 25), GE units (CMO 20), PE (CMO 39), NSTP units, NSTP 1 bago NSTP 2, at 12 units ng professional electives.
  - *Bakit may "Cannot determine"?* Kapag walang data para sa rule, halimbawa wala pang professional elective group o walang classification ng GE subjects.
- **Limitations / Hindi pa tapos:**
  - Ang PE at NSTP ay nakikilala sa exact subject codes dahil wala pang category na naka-store.
  - Ayon sa handoff doc, ang huling run para sa BSIT 2026 ay Met 4, Not met 0, Cannot determine 2. Hindi ko ito ma-verify sa live database.
  - Walang SHS/DepEd rules na naka-load (wala pang verified source).

### Curriculum Export Tool

- **Ano ito:** Nagda-download o nagpi-print ng naka-save na curriculum structure.
- **Sino ang pwedeng pumasok:** May `curriculum_export.view` (Super Admin, Admin, Staff, Acad - Office). Ang draft export ay `curriculum_export.draft` (Super Admin at Staff). Ang official export ay `curriculum_export.official` (Super Admin, Admin, Acad - Office).
- **Ano ang makikita mo:**
  - Context bar (Program, Curriculum, Version) at mga filter ng year level at semester.
  - "Curriculum Structure" na preview.
  - Mga field na Password at Confirm password.
- **Ano ang pwede mong gawin:**
  - **Download CSV** at **Download PDF**: ang file ay AES-256 na naka-password na ZIP. Ang password ay 10 hanggang 128 characters.
  - **Print:** nagbubukas ng print view (`curriculum_print.php`) na may "Print / Save as PDF".
  - Ang approved na version ay kailangan ng official export permission; ang hindi pa approved ay draft export.
- **Saan galing ang data:** `curriculum_versions`, `curriculum_version_subjects`, at (sa print) ang outcome mapping at CLOs. API: `modules/curriculum/http/export_actions.php`.
- **Mga files:** `modules/curriculum/pages/curriculum_export.php`, `curriculum_print.php`, `assets/curriculum-export.js`, `curriculum-export.css`, `CurriculumExportService.php`, `CurriculumExportRepository.php`, `shared/lib/fpdf/` (PDF).
- **Konektado sa:** Curriculum Builder (Export link), Subject Mapping (outcome data sa print).
- **Posibleng itanong ng panel:**
  - *Bakit may password ang download?* Para protektado ang file; ang password ay hindi sine-save.
  - *Official ba ang export?* Hindi. Nakasulat sa report na galing ito sa naka-save na data at hindi opisyal na dokumento ng CHED, DepEd, o accreditation.
  - *Bakit may "Encrypted export is not available"?* Kapag walang PHP zip extension sa server. Naka-install ito sa Docker image.
- **Limitations / Hindi pa tapos:**
  - Ang laman ay draft data ng team, hindi BCP-approved.
  - Hindi ko ma-verify sa code kung may export ng ibang format bukod sa CSV, PDF at Print.

### Users

- **Ano ito:** Listahan ng mga account at dito rin gumagawa at nag-e-edit ng account at ng role nito.
- **Sino ang pwedeng pumasok:** May `user.manage`: Super Admin at Admin. Ang Admin ay may limit: Staff at Acad accounts lang ang pwede niyang i-manage.
- **Ano ang makikita mo:**
  - Toolbar sa taas: search (username, name, o email), filter ng Role at Status, "Clear filters" (lumalabas kapag may filter), at bilang ng accounts (halimbawa "3 of 55 accounts").
  - Table na Username, Name, Email, RBAC Roles, Status, Created, Actions. Ang unang 6 na column ay pwedeng i-sort (click ang header; ulitin para baliktarin; may arrow).
  - Kapag walang tugma: "No accounts match these filters." at button na Clear filters.
- **Ano ang pwede mong gawin:**
  - **Create User:** Username, Email, First name, Last name, Role, Status. Gagawa ang system ng random na temporary password at ipapakita ito nang isang beses sa "Temporary Login" dialog.
  - **Edit User:** baguhin ang detalye, role, o status ng account (hindi sarili mong account).
  - **Delete account** (Super Admin lang, sa ibaba ng Edit User): permanenteng pag-delete, at **Inactive** na account lang. Kung Active pa, naka-disable ang button; itakda muna sa Inactive at i-save. Kailangang i-type nang eksakto ang username (case-sensitive). Hindi ito pwede sa sarili mong account. Walang ganitong section ang Admin. Para lang ito sa account na **nagawa nang mali o hindi kailanman nagamit**: dapat walang activity history at walang naka-link na record. Kapag nakapag-sign in na o may nagawa na ang account, tatanggihan ito at mananatiling deactivated.
  - Mag-search, mag-filter, at mag-sort. Ang filter at sort ay naka-save sa URL, kaya nananatili kapag nag-refresh.
- **Saan galing ang data:** Table na `users`, `user_roles`, `roles`. API: `admin/account_actions.php` (action na `get`, `save`, at `delete`). May audit log ang create, update, role assignment, activate, deactivate, at delete (`USER_DELETE`). Ang search, filter, at sort ay ginagawa sa browser, galing sa rows na ibinigay ng server.
- **Mga files:** `admin/users.php`, `admin/account_form.php`, `admin/AccountAdministration.php`, `admin/SystemAdminRepository.php`, `js/users-list.js`, `js/account-administration.js`, `css/system-admin.css`.
- **Konektado sa:** Permissions (ang role ang may permissions), Audit Logs (lahat ng galaw dito ay naka-log), Sign-in (ang account na ginawa dito ang magagamit), Dashboard ng Super Admin (accounts at password change).
- **Posibleng itanong ng panel:**
  - *Isa lang ba ang role ng bawat account?* Oo, sa page na ito isang role ang nase-save bawat account (pinapalitan ang dating role).
  - *Paano nakukuha ng bagong user ang password?* Temporary password na random; kailangan niya itong palitan sa unang sign-in.
  - *Pwede bang i-delete ang user dito?* Ang normal na paraan ay i-deactivate (Inactive). Super Admin lang ang pwedeng permanenteng mag-delete, at kapag Inactive na ang account, na-type ang username, walang activity history, at walang naka-link na record. Walang self-service na pag-delete ng account.
  - *Bakit ayaw ma-delete ang isang Inactive na account?* May activity history ito (halimbawa nakapag-sign in, nagpalit ng password, o may na-save na pagbabago), o may naka-link na record (halimbawa nag-archive siya ng record, o nasa curriculum review o outcome records). Pinapanatili itong deactivated para naka-link pa rin ang history sa tao.
  - *Kung gumawa ako ng account nang mali, ma-delete ko pa ba kahit may audit log ng paggawa?* Oo. Ang paggawa, pag-assign ng role at pag-deactivate ng admin ay naka-record sa admin na gumawa, hindi sa account, kaya hindi ito binibilang na history ng account. Ganoon din ang maling pag-sign in.
  - *Ano ang mangyayari sa audit log ng na-delete na account?* Wala itong sariling activity, kaya walang history na mawawalan ng link. Nananatili ang mga entry tungkol sa account (paggawa, role, deactivate). May bagong `USER_DELETE` entry na may username at role.
- **Limitations / Hindi pa tapos:**
  - Walang "Reset password" na button dito.
  - Ang unang 100 accounts lang ang kinukuha ng page; kapag mas marami, may nakasulat na "Showing the first 100".
  - Ang account na may lumang (legacy) role ay hindi ine-edit dito, kaya hindi rin ito maide-delete sa page. Ganoon din ang account na walang role o maraming role.

### Permissions

- **Ano ito:** Ipinapakita ang lahat ng permissions at kung aling roles ang may hawak, at dito rin binabago ang permissions ng role.
- **Sino ang pwedeng pumasok:** May `rbac.manage`: Super Admin lang.
- **Ano ang makikita mo:**
  - Table na Permission, Module, Description, Assigned Roles.
  - Isang card bawat role (maliban sa Super Admin) na may mga checkbox ng permissions.
- **Ano ang pwede mong gawin:**
  - I-check o i-uncheck ang permission ng role, tapos **Save Permissions**.
  - Hindi mo mababago ang permissions ng sarili mong role (protektado).
  - Hindi pwedeng lumampas sa pinapayagang listahan ng role; at ang `dashboard.view`, `account.view`, `account.update` ay laging kailangan.
- **Saan galing ang data:** Table na `permissions`, `roles`, `role_permissions`. API: `admin/account_actions.php` (action na `permissions`). May audit log (`RBAC_PERMISSION_CHANGE`).
- **Mga files:** `admin/permissions.php`, `admin/role_permission_forms.php`, `admin/AccountAdministration.php`, `database/ProvisionalRoles.php`.
- **Konektado sa:** Users (role assignment), lahat ng pages (ang sidebar at ang access ay nakadepende sa permissions).
- **Posibleng itanong ng panel:**
  - *Saan nakalagay ang permissions?* Sa database, at ang server ang nagche-check, hindi lang ang button.
  - *Bakit "provisional" ang roles?* Nakasulat sa page: "subject to client validation": hindi pa kumpirmado ng client ang final na setup.
  - *Pwede bang bigyan ng admin ang sarili ng mas mataas na permission?* Hindi; Super Admin lang ang may access dito at hindi niya mababago ang sariling role.
- **Limitations / Hindi pa tapos:**
  - Provisional pa ang roles at permissions hanggang ma-validate ng client.
  - Walang bagong permission na pwedeng gawin sa page na ito; mga existing lang.

### Audit Logs

- **Ano ito:** Talaan ng mga mahalagang galaw sa system (login, edit, approve, atbp.).
- **Sino ang pwedeng pumasok:** May `audit.view`: Super Admin at Admin.
- **Ano ang makikita mo:**
  - Table na Timestamp, User, Action, Entity, Entity ID, Description, IP Address.
  - 20 rows bawat page, may Previous at Next.
- **Ano ang pwede mong gawin:**
  - Basahin ang mga log at lumipat ng page.
  - Read-only: hindi pwedeng mag-edit o mag-delete.
- **Saan galing ang data:** Table na `audit_logs` (kasama ang pangalan ng user galing sa `users`). Isinusulat ito ng `shared/audit.php` tuwing may mahalagang galaw.
- **Mga files:** `admin/audit_logs.php`, `shared/audit.php`, `css/system-admin.css`.
- **Konektado sa:** Lahat ng modules na nagsusulat ng audit entry; Dashboard (Audit events ng Super Admin).
- **Posibleng itanong ng panel:**
  - *Ano ang nilolog?* Halimbawa: login success at failure, user at role changes, permission changes, at mga pagbabago sa curriculum.
  - *Pwede bang burahin ang log?* Walang button o page para doon.
  - *Tama ba ang IP address?* Ang nilalagay ay `REMOTE_ADDR`, kaya sa likod ng proxy ay ang IP ng proxy ang lalabas.
- **Limitations / Hindi pa tapos:**
  - Walang search o filter sa page na ito (ayon sa code).
  - Ang IP ay maaaring proxy IP kapag naka-deploy sa likod ng proxy.

### Account Settings

- **Ano ito:** Page para sa sarili mong account: profile, password, at (kung may permission) ang Archives.
- **Sino ang pwedeng pumasok:** Lahat ng may `account.view` (lahat ng 5 roles). Ang tab na Archives ay para sa may `archive.view`: Super Admin, Admin, Staff.
- **Ano ang makikita mo:**
  - **Profile Information:** pangalan at iba pang detalye ng profile.
  - **Change Password:** Current Password, New Password, Confirm New Password.
  - Walang self-service na pag-delete ng account. Ang admin ang nagde-deactivate ng account sa Users page. Ang Sign out ay nasa menu ng profile avatar sa top bar.
  - **Archives** (`?tab=archives`): table ng mga naka-archive na record: Record, Module, Original Context, Archived On, Archived By, Status, Actions. May filter ng Module (Academic Programs, Curricula, Subjects, Elective Groups), petsa, at status.
- **Ano ang pwede mong gawin:**
  - **Save Changes** sa profile (first name, last name, email).
  - **Update Password:** hindi bababa sa 12 characters kung kailangan mong palitan ang temporary password; hindi lalampas sa 72.
  - **Walang pag-delete ng sariling account:** walang button para dito. Kung kailangang isara ang account, ide-deactivate ito ng admin sa Users page.
  - **Restore Record:** ibalik ang naka-archive na record (may `archive.restore`).
- **Saan galing ang data:** Table na `users`; at para sa Archives, `academic_programs`, `curricula`, `curriculum_versions`, `subjects`, `curriculum_elective_groups`. API: `shared/auth_actions.php` (`update_profile`, `change_password`; walang self-service na pag-delete ng account, kaya ang `delete_account` ay palaging tumatanggi ng 403) at `dashboard/archive_actions.php` (`list`, `details`, `restore`).
- **Mga files:** `dashboard/account.php`, `dashboard/archive_actions.php`, `shared/auth_actions.php`, `js/archives.js`, `css/account.css`, `css/archives.css`, `ArchiveCenterService.php`.
- **Konektado sa:** Sign-in (forced password change ay dito ang punta), Academic Programs, Academic Strand/Course Assignment (subjects), Electives (dito ibinabalik ang naka-archive), at lahat ng page (Profile sa menu ng profile avatar).
- **Posibleng itanong ng panel:**
  - *Saan ibinabalik ang naka-archive na program o subject?* Sa Account Settings, tab na Archives.
  - *Bakit hindi ko ma-delete ang account ko?* Walang self-service na pag-delete ng account, at walang account na permanenteng dine-delete. Ang admin ang nagde-deactivate ng account sa Users page.
  - *Ano ang mangyayari sa temporary password?* Pagkatapos mag-sign in, dadalhin ka rito para magpalit.
- **Limitations / Hindi pa tapos:**
  - Wala pang "Forgot password" o email reset (walang email OTP o email sending).
  - Hindi ko ma-verify sa code ang lahat ng field ng Profile Information maliban sa first name, last name, at email.

### CIMF Assistant

- **Ano ito:** Ang floating assistant (bilog na button sa kanang ibaba, "Ask CIMF") na nagbubukas ng maliit na chat panel sa itaas ng button para tumulong tungkol sa kasalukuyang page. Read-only ito. Sa phone, buong screen ang panel.
- **Sino ang pwedeng pumasok:** Lumalabas lang ito kung may permission ka sa page at sa profile ng CIMF para doon. Ang Acad - Faculty ay approved versions lang ang nababasa ng CIMF, at hindi nito binabasa ang CHED reference sample.
- **Ano ang makikita mo:**
  - Header na "CIMF Assistant" na may pangalan ng page ("<Page> · Answers from your records"), at mga button na **New chat**, **Expand/Collapse** at **Close**.
  - Welcome message ("Hi <pangalan>! ...") na may mga action ng page bilang chips (halimbawa Check readiness, Explain results, Review brief).
  - Chat thread: ang tanong mo ay nasa kanan; ang sagot ng CIMF ay card sa kaliwa: verdict, mga finding na may severity (Needs action, Review, OK), source (Rule-based, AI suggestion, System guide), **Open →** na link, mga bilang, **Copy** at **Regenerate**, at caption na "Analysed: <program> · <curriculum> · <version> (<status>)" o "From the system guide".
  - Habang nagbabasa: "Reading stored records...". Kapag nagbago ang napiling version, may divider na "Now analysing <curriculum> · <version>".
  - Text box na lumalaki hanggang 4 na linya (Enter = send, Shift+Enter = bagong linya) at 2 hanggang 3 suggested na tanong sa itaas nito.
- **Ano ang pwede mong gawin:**
  - Pumili ng action, o magtanong tungkol sa records ng page o kung paano gumagana ang CSMS. Ang tanong tungkol sa CSMS ay sinasagot mula sa Page Guide na ito.
  - Ang typed na tanong ay sinasagot ng AI mula sa records na pwede mong mabasa (napiling version, mga subject at outcome na binanggit mo, at ang Page Guide), kasama ang huling 6 na mensahe ng usapan. May chip kung anong uri ang sagot (AI answer, AI suggestion, AI explanation, How to) at "Based on" na mga chip papunta sa record o page.
  - Kapag utos na magbago (halimbawa "map CC101 to IT01 for me"), hindi ito gagawin ng CIMF; ipapaliwanag nito ang steps sa CSMS. Kapag walang kinalaman sa CSMS, isang magiliw na pangungusap ang sagot.
  - Kapag hindi maabot ang AI, sinasagot pa rin mula sa records o Page Guide ("Rule-based only"); kung wala, "CIMF can't reach the AI right now. Try the actions above."
  - May **Stop** habang dumarating ang sagot, at 👍/👎 sa bawat sagot (isang audit entry, walang buong tanong).
  - Kapag kailangan ng version pero wala pang napili (pati pagkatapos ng Reset), ang sagot ay "Pick a curriculum version first."
  - Ang usapan ay naka-save lang sa tab na ito; nabubura ito sa **New chat** at sa pag-sign out. Esc ang pagsara.
  - Hindi ito makakagawa, makakabago, makakabura, makaka-approve o makaka-assign.
- **Saan galing ang data:** Ang mga bilang, check results at blockers ay galing sa server queries. Ang AI (Groq o OpenAI, kung naka-on) ay nagbibigay lang ng payo. Nilolog ang AI requests sa `cimf_ai_logs`. API: `modules/curriculum/http/global_cimf_actions.php`.
- **Mga files:** `shared/cimf_panel.php`, `js/cimf-panel.js`, `css/cimf-panel.css`, `CIMFAssistantService.php`, `CIMFScope.php`, `CIMFGuide.php`, `CIMFConfig.php`.
- **Konektado sa:** Halos lahat ng pages: ang bawat page ay may sariling profile (halimbawa `prerequisite_configuration`, `compliance_validator`).
- **Posibleng itanong ng panel:**
  - *Nagbabago ba ng data ang CIMF?* Hindi. Nagpapaliwanag lang ito ng mga naka-save na record.
  - *Paano kung walang AI?* Lumalabas pa rin ang mga finding mula sa system, na may notice na "Rule-based only". Naka-off ang AI bilang default (`CIMF_AI_ENABLED=false`).
  - *Saan nanggagaling ang AI?* Sa external provider (Groq o OpenAI) gamit ang API key na nasa environment, hindi nasa code.
- **Limitations / Hindi pa tapos:**
  - Ang sagot ng AI ay payo lang; sinusuri ng server ang bawat "Based on" at link, pero tao pa rin ang nagpapasya.
  - Taglish ang Page Guide, kaya Taglish ang mga quote nito.

### Iba pang page

- **Ano ito:** Mga page at endpoint na wala sa sidebar o hindi mo karaniwang makikita.
- **Sino ang pwedeng pumasok:** Depende sa bawat isa (tingnan sa ibaba).
- **Ano ang makikita mo:**
  - **Loading screen** (`dashboard/loading.php`): "Magandang Buhay BCPian!" at "Please wait", 2.5 seconds, tapos Dashboard.
  - **Access denied** (`shared/access_denied.php`): lumalabas kapag wala kang permission.
  - **Health check** (`health.php`): sumasagot ng `{"status":"ok"}`. Ginagamit ito ng Docker. Hindi nito tine-test ang database.
  - **Curriculum print view** (`modules/curriculum/pages/curriculum_print.php`): printable na "Curriculum Structure" na may outcome mapping at CLOs; galing sa Print button ng Export.
  - **Offering API** (`api/v1/offerings.php`): hindi page; API para sa ibang systems (Bearer key, HTTPS sa production).
  - **Analytics endpoint** (`dashboard/analytics.php`): JSON ng isang version (kailangan ng `dashboard.view` at `curriculum.view`).
  - **Reports** (`reports_tab/reports.php`): lumang template page na "Reports" na may "Quick Links" papuntang Dashboard at Account Settings. Wala ito sa sidebar.
  - **Redirects:** `index.php` at `home_tab/overview.php`, `auth/register2.php`, `curricula.php`, `compliance_*.php`, `validate_curriculum.php`, `validation_history.php`, `equivalency_records.php`, `subject_comparison.php`, `subject_offering_history.php`, `program_centric_assignment.php`, `subject_centric_assignment.php` at `subjects.php` (papunta sa Academic Strand/Course Assignment).
  - **Hindi nagagamit:** `auth/register.php` (404 na "Not found."), `shared/setup.php` (404 maliban sa development na naka-on ang setup flag).
- **Ano ang pwede mong gawin:** Karamihan ay walang gagawin; redirect lang ito sa tamang page.
- **Saan galing ang data:** Ang print view ay galing sa `curriculum_versions` at mga related table; ang health at redirects ay walang data.
- **Mga files:** `health.php`, `dashboard/loading.php`, `shared/access_denied.php`, `modules/curriculum/pages/curriculum_print.php`, `api/v1/offerings.php`, `reports_tab/reports.php`.
- **Konektado sa:** Sign-in at Dashboard (loading), Export (print), ibang systems (API), Docker (health).
- **Posibleng itanong ng panel:**
  - *Bakit may mga file na redirect lang?* Para gumana pa rin ang mga lumang link o bookmark nang hindi nasisira.
  - *Totoo bang may Reports module?* Wala. Ang `reports.php` ay natirang template at wala sa sidebar.
  - *May Student module ba?* Wala sa sidebar. Ang `shared/student_actions.php` ay lumang endpoint na hiwalay sa curriculum system.
- **Limitations / Hindi pa tapos:**
  - Ang `reports.php` at ang Docker health check ay hindi bahagi ng user flow.
  - Hindi ko ma-verify sa code kung gumagana pa ang lumang `shared/student_actions.php` sa kasalukuyang database.

## 4. Paano mag-demo

Suggested 5-minute demo. Gamitin ang Super Admin account para makita ang lahat. Sabihin sa simula: "Draft ang data namin, galing sa team, at hindi pa BCP-approved."

1. **Sign-in (30 seconds).** Ipakita ang Sign-in page. Sabihin: "Walang public registration at walang Email OTP. Ang admin ang gumagawa ng account. Pagkatapos ng 5 minutes na walang galaw, automatic sign-out."
2. **Dashboard (30 seconds).** Ipakita ang mga stat cards. Sabihin: "Iba ang dashboard ng bawat role, at galing sa database ang mga numero."
3. **Academic Programs (30 seconds).** Hanapin ang BSIT, i-click ang row, tapos **Open in Builder**. Sabihin: "Archive lang, walang hard delete."
4. **Curriculum Builder (1 minute).** Buksan ang BSIT 2026 (Draft). Ipakita ang Plan tab, units kada term, at i-click ang pencil (Edit placement) para ipakita ang Type, Year, Semester. Buksan ang Review history. Sabihin: "Draft lang ang pwedeng i-edit. Ang approved o reference na version ay protektado, at ang server ang nagbabantay nito."
5. **Subject Mapping (45 seconds).** Ipakita ang Curriculum Map (subjects laban sa IT01 hanggang IT13). Pumunta sa Graduate Outcomes, buksan ang isang outcome, at ipakita ang Linked subjects at ang button na "Map subjects in Curriculum Map". Sabihin: "Disenyo lang ang ipinapakita, hindi attainment o compliance."
6. **Pre-requisites at Electives (45 seconds).** Sa Pre-requisites, ipakita ang Chain Viewer at Validation Review. Sa Electives, ipakita ang "No elective groups yet". Sabihin: "Honest na walang laman ang electives hanggang ibigay ng BCP ang listahan."
7. **Compliance Validator (45 seconds).** I-click ang **Run validation** at ipakita ang Met, Not met, at Cannot determine. Sabihin: "Hindi namin sinasabing compliant ang curriculum. Ang bawat rule ay may source at section."
8. **Export, Users, Audit Logs, at CIMF (45 seconds).** Ipakita ang password-protected na export. Sa Users, ipakita ang search, filter, at sort. Sa Audit Logs, ipakita ang mga huling galaw. Buksan ang CIMF at sabihin: "Nagpapaliwanag lang ito at hindi nagbabago ng data."

Tip: gawin muna ang buong demo bago ang presentation, at siguraduhing may naka-sign in na session at hindi pa nag-time out.

## 5. Mga madalas na tanong ng panel

1. **Ano ang problemang sinosolusyunan ng system?**
   - Nasa iisang lugar ang curriculum, subjects, prerequisites, electives at mga rule checks, may roles at audit log, kaysa nakakalat sa mga file.
2. **Paano ang security?**
   - May sign-in na may password hash, session na nagtatapos sa 5 minutes na walang galaw, CSRF token sa mga form, at permissions na tine-check ng server sa bawat request. May audit log ang mahahalagang galaw.
3. **Sino ang nag-a-approve ng curriculum?**
   - Direct approval: ang Staff ang nag-su-submit (Submit for review), at ang Acad - Office lang ang nag-a-approve o nagre-return (Return for changes, may reason). Walang nakakapag-approve ng sarili niyang submission. Ang Super Admin at Admin ay nagmo-monitor lang; hindi sila nag-su-submit o nag-a-approve. (In English: only Staff submits; only the Academic Office approves or returns, never their own submission; Super Admin and Admin monitor only.)
4. **Compliant o official ba ang resulta ng Compliance Validator?**
   - Hindi. Ang resulta ay Met, Not met, o Cannot determine para sa bawat rule lang. Walang label na "compliant", "approved" o "official" ang system.
5. **Saan galing ang data ng BSIT 2026?**
   - Team dataset na tumutugon sa CHED CMO No. 25, s. 2015. Draft ito, at hindi pa BCP-approved o client-confirmed ang buong listahan.
6. **Bakit walang Email OTP?**
   - Hindi ito naitayo. Tinanggal ang OTP step: ang `auth/register2.php` ay nagre-redirect lang sa sign-in.
7. **Bakit walang elective groups at walang laman ang ibang modules?**
   - Ang electives ay naghihintay sa listahan ng BCP, at hindi tumatanggap ng pool na iisang subject ang service. Ang Subject Offering History ay walang reported offerings hanggang may ibang system na magpadala. Ang Equivalency at Grade Weighting ay walang sourced na data.
8. **Paano ina-update ang database kapag may bagong version ng system?**
   - Sa migrations (SQL files na 001 hanggang 032, walang 028 at 030) na pinapatakbo ng `database/deploy.php`. May journal para hindi maulit ang isang migration.
9. **Anong technology ang gamit at saan ito ide-deploy?**
   - PHP at MariaDB. Ang Docker image ay PHP 8.2 na may Apache. Handa ang mga Docker file para sa Hostforge, pero hindi pa ito na-deploy o na-test doon ayon sa deployment doc.
10. **Paano gumagana ang CIMF at ligtas ba ito?**
    - Ang mga bilang at resulta ay galing sa server queries; ang AI ay nagbibigay lang ng payo, at may "Rule-based only" na sagot kapag naka-off o hindi maabot ang AI. Hindi ito pwedeng gumawa, magbago, magbura, mag-approve o mag-assign. Naka-off ito bilang default at nangangailangan ng AI key sa environment.
11. **Saan gumagawa ng bagong curriculum?**
    - Sa Curriculum Builder: **+ New curriculum** sa Curriculum list ng context bar, o sa empty state kapag wala pang curriculum ang program. Hindi na ito ginagawa sa Academic Programs.
12. **Ano ang nakikita ng Acad - Faculty?**
    - Approved na curriculum versions lang, basa lang. Hindi niya nakikita ang CHED reference sample.

## 6. Listahan ng mga page na na-cover at mga hindi ma-verify

### Mga page na may buong template sa section 3

- Sign-in page
- Dashboard (kasama ang loading screen)
- Academic Programs
- Curriculum Builder (tabs: Plan, Details and references, Review history)
- Subject Mapping (tabs: Curriculum Map, Mapping Review, Graduate Outcomes, Course outcomes)
- Pre-requisite Configuration (tabs: Prerequisite Rules, Chain Viewer, Validation Review)
- Electives Manager (tabs: Elective Groups, Validation Review)
- Academic Strand/Course Assignment
- Subject Offering History
- Compare Curriculum Versions
- Subject Equivalency Tool
- Grade Weighting Setup
- CHED / DepEd Compliance Validator (views: Results, Rule library, Sources, History)
- Curriculum Export Tool (kasama ang print view)
- Users
- Permissions
- Audit Logs
- Account Settings (kasama ang Archives tab)
- CIMF Assistant (floating button at panel)
- Iba pang page (loading, Access denied, health check, print view, Offering API, analytics endpoint, Reports, redirects)

### Mga page na wala sa sidebar

- Nasa sidebar: Dashboard, Academic Programs, ang 10 modules (ang Subjects ay nasa Academic Strand/Course Assignment na), at sa Setup ang Users, Permissions, Audit Logs, Account Settings.
- Wala sa sidebar: Compare Curriculum Versions, Archives tab (nasa Account Settings), print view, loading screen, Access denied, health check, Offering API, analytics endpoint, Reports (`reports_tab/reports.php`), at ang mga redirect page.
- Ang `academic_programs.php` ay nasa sidebar pero ang laman ay galing sa `curriculum_builder.php`. Ang Curriculum Builder mismo ay `curriculum_builder.php` na nagbubukas ng `builder_workspace.php`.

### Hindi ko ma-verify sa code

- Ang aktwal na permissions ng bawat role sa live database (ang sinulat ko ay base sa `ProvisionalRoles.php` at migration 027).
- Kung may lockout pagkatapos ng maraming maling login.
- Ang bilang ng laman ng database (equivalency, reported offerings, audit logs, compliance runs).
- Gaano katumpak ang sagot ng AI ng CIMF.
- Kung ginagamit pa ang lumang `shared/student_actions.php`; walang page na tumatawag dito.
- Ang `shared/ui/` (layout, sidebar, page_header, card, context_bar): hindi ko nakitang ginagamit ng mga page.
- Ang `modules/curriculum/pages/_module_views.php`: hindi ko nakitang kasama ito sa anumang page.
- Ang `archives.php` na nakalista sa CIMF registry: walang ganitong page; ang Archives ay nasa Account Settings.
- Ang pag-deploy sa Hostforge: hindi pa ito na-test ayon sa deployment doc.
