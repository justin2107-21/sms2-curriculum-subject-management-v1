'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
class Element {
 constructor(id){Object.assign(this,{id,value:'',hidden:false,disabled:false,innerHTML:'',textContent:'',handlers:{},dataset:{},attributes:{},style:{}});}
 querySelectorAll(){return [];}
 addEventListener(k,fn){this.handlers[k]=fn;} setAttribute(k,v){this.attributes[k]=v;} focus(){} reset(){Object.values(this.elements||{}).forEach(e=>e.value='');if(this.elements?.required_selections)this.elements.required_selections.value='1';}
 querySelector(){return el(this.id+'Submit');}
}
const elements=new Map(),el=id=>{if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id);};
const root=el('electivesWorkspace');root.dataset={groupApi:'/electives',canManageElectives:'1'};
const form=el('groupForm');form.elements=Object.fromEntries(['group_name','year_level','semester','required_selections','status'].map(k=>[k,el(k)]));
const requests=[],writes=[],modals={},selectors=[];let cascade,selected=false,response,pending;
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const ui={...require('./search-ranking.cjs'),debounce:fn=>fn,escapeHtml:esc,formatUnits:v=>v,statusBadge:s=>esc(s),showToast(){},showFormError:(f,m)=>f.error=m,clearFormError:f=>f.error='',setFormSubmitting(){},
 createModal:element=>{if(!element)return null;return modals[element.id]={open(){element.hidden=false;},close(){element.hidden=true;}};},
 createCascadingAutocomplete:config=>{cascade=config;return{hasSelection:()=>selected};},createAutocomplete:config=>{selectors.push(config);return{clear(){}};},
 fetchJson:async(api,args)=>{requests.push(args);if(pending)return await pending;return response;},postForm:async(api,data)=>{if(globalThis.failNext){globalThis.failNext=false;throw new Error('Refused by server');}writes.push(data);return{success:true};}};
class Data{constructor(f){this.values={};if(f)Object.entries(f.elements).forEach(([k,e])=>this.set(k,e.value));}set(k,v){this.values[k]=v;}append(k,v){(this.values[k]??=[]).push(v);}}
const win={CurriculumUI:ui};
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/placement-groups.js','utf8'),{window:win,Intl,console});
const docListeners={};
vm.runInNewContext(fs.readFileSync('js/csms-menu.js','utf8'),{window:win,console});
vm.runInNewContext(fs.readFileSync('js/csms-review.js','utf8'),{window:win,console});
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/electives-manager.js','utf8'),{document:{getElementById:el,querySelector:()=>el('tabs'),addEventListener:(k,fn)=>{docListeners[k]=fn;}},window:win,FormData:Data,URLSearchParams,console});
const versionState=key=>docListeners['csms:context-version-state']({detail:{key}});
const editor_close=()=>modals.groupFormModal.close();
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const s=(id,year='3rd Year')=>({subject_id:id,subject_status:'active',subject_code:'S'+id,subject_title:id===1?'<script>unsafe</script>':'Subject '+id,units:3,year_level:year,semester:'2nd Semester'});
const base={groups:[{id:10,group_name:'<b>Group</b>',status:'active',year_level:'3rd Year',semester:'2nd Semester',required_selections:1,members:[s(1),s(2)]}],placements:[s(1),s(2),s(3,'4th Year')],years:['3rd Year','4th Year'],terms:['2nd Semester'],prerequisites:[{subject_id:2,subject_code:'S1',subject_title:'Prior'}]};
(async()=>{
 assert.equal(el('groupsPanel').hidden,true);assert.match(el('electiveState').innerHTML,/Select a Program/);
 for(const [i,key]of ['program','curriculum','version'].entries()){assert.equal(cascade.levels[i].minimumLength,0);el(key+'Id').value=String(i+1);}
 response=base;selected=true;cascade.onChange();await tick();
 assert.equal(requests[0].program_id,'1');assert.equal(requests[0].curriculum_version_id,'3');assert.equal(el('createElectiveGroupButton').disabled,false);
 assert.match(el('groupCards').innerHTML,/&lt;b>Group/);assert.doesNotMatch(el('groupCards').innerHTML,/<script>/);assert.match(el('reviewChecks').innerHTML,/csms-check-summary is-passed" role="status"><i class="fa-solid fa-circle-check" aria-hidden="true"><\/i>All 6 checks passed</);assert.equal(el('reviewResult').innerHTML,'');assert.doesNotMatch(el('reviewChecks').innerHTML,/data-review-issue="[a-z]+" aria-expanded="false" aria-controls="[^"]+">/,'every tile is 0: none is clickable');
 el('reviewTab').handlers.click();assert.equal(el('reviewPanel').hidden,false);assert.equal(el('groupsPanel').hidden,true);
 el('groupsTab').handlers.click();el('groupSearch').value='not present';el('groupSearch').handlers.input();assert.match(el('groupCards').innerHTML,/No groups match these filters/);assert.match(el('groupCards').innerHTML,/data-clear-filters/);assert.match(el('groupSummary').innerHTML,/<strong>0<\/strong> groups/);
 root.handlers.click({target:{closest:selector=>selector==='[data-clear-filters]'?{}:null}});assert.equal(el('groupSearch').value,'');assert.match(el('groupSummary').innerHTML,/<strong>1<\/strong> group /);assert.match(el('groupSummary').innerHTML,/<strong>2<\/strong> pool subjects/);
 el('groupSearch').value='subject 2';el('groupSearch').handlers.input();assert.match(el('groupCards').innerHTML,/&lt;b>Group/,'search also matches pool subjects');
 el('groupSearch').value='zzz';el('groupSearch').handlers.input();assert.match(el('groupCards').innerHTML,/No groups match/);el('groupSearch').handlers.keydown({key:'Escape'});assert.equal(el('groupSearch').value,'');assert.match(el('groupCards').innerHTML,/csms-term/);
 assert.equal(el('statusFilter').value,'');el('groupSearch').value='';el('groupSearch').handlers.input();
 // Empty states: a version with no groups shows the honest empty state with the primary action; filters never do.
 {const keep=response;response={...base,groups:[]};cascade.onChange();await tick();
  const empty=el('groupCards').innerHTML;assert.match(empty,/No elective groups yet/);assert.match(empty,/An elective group lets a curriculum require N subjects from a pool in one term./);assert.match(empty,/data-create-group[^>]*>Create Elective Group</);assert.doesNotMatch(empty,/No groups match|data-clear-filters/);
  assert.match(el('reviewResult').innerHTML,/No elective groups to check/);assert.doesNotMatch(el('reviewResult').innerHTML,/No elective group issues detected/);
  root.handlers.click({target:{closest:selector=>selector==='[data-create-group]'?{}:null}});assert.equal(el('groupFormTitle').textContent,'Create Elective Group','the empty-state button opens the same dialog as the header button');
  el('groupSearch').value='zzz';el('groupSearch').handlers.input();assert.doesNotMatch(el('groupCards').innerHTML,/No groups match/,'no groups at all: never claim a filter hid them');assert.match(el('groupCards').innerHTML,/No elective groups yet/);
  el('groupSearch').value='';el('groupSearch').handlers.input();response=keep;cascade.onChange();await tick();assert.match(el('groupCards').innerHTML,/csms-term/);}
 const click=(kind,id)=>root.handlers.click({target:{closest:selector=>selector==='[data-view],[data-edit],[data-archive]'?{dataset:{[kind]:String(id)}}:null}});
 const hit=(selector,dataset,extra={})=>root.handlers.click({target:{closest:s=>s===selector?{dataset,setAttribute(){},focus(){},...extra}:null}});
 // Slice 2: grouped table, row click, row menu, detail dialog.
 {const html=el('groupCards').innerHTML;
  assert.match(html,/class="builder-year" aria-label="3rd Year"/);assert.match(html,/builder-year__pair/);assert.match(html,/2nd Semester<\/strong>/);assert.match(html,/No elective groups<\/p>/,'the empty 1st Semester column says No elective groups');assert.match(html,/1 group</);assert.match(html,/Choose 1/);assert.match(html,/2 subjects \u00b7 6 units/);
  assert.match(html,/<th scope="col">Group<\/th><th scope="col">Required<\/th><th scope="col">Pool<\/th><th scope="col" class="csms-ctable__center">Status<\/th>/);assert.match(html,/csms-chip--approved">Active</);assert.doesNotMatch(html,/data-menu|csms-rowmenu/,'no row menu');
  assert.equal((html.match(/class="csms-row-click"/g)||[]).length,1);assert.match(html,/elective-group-link" href="#" tabindex="-1">&lt;b>Group/);assert.doesNotMatch(html,/<th scope="col">Type<\/th>/,'No Type column');assert.doesNotMatch(html,/data-warn=/);}
 hit('[data-row]',{row:'10'});assert.equal(el('viewGroupModal').hidden,false);assert.match(el('viewGroupTitle').textContent,/Group/);assert.equal(el('viewGroupContext').textContent,'3rd Year \u00b7 2nd Semester');
 {const body=el('viewGroupBody').innerHTML;assert.match(body,/<th class="csms-ctable__code" scope="col">Code<\/th>/);assert.match(body,/Subject 2/);assert.match(body,/&lt;script>unsafe/);assert.doesNotMatch(body,/<script>/);assert.doesNotMatch(body,/curriculum_builder.php|Placements are edited|<th scope="col">Placement/);assert.doesNotMatch(body,/Prerequisite|subject_mapping/);assert.match(body,/id="viewPoolTitle">Subject pool<\/h3><span class="csms-chip csms-chip--type usage-count" role="status">2</);assert.match(body,/usage-chips"><span class="csms-chip csms-chip--approved">Active<\/span><span class="csms-chip csms-chip--type">Choose 1 of 2</);assert.match(body,/href="subjects.php\?subject_id=2">S2</);assert.match(body,/csms-ctable__center"><span class="csms-chip csms-chip--approved">Active<\/span><\/td>/);assert.doesNotMatch(body,/>active</,'status never lowercase text');}
 el('viewGroupModal').hidden=true;
 // Keyboard: Enter on a row opens the group; Edit in the dialog opens the editor.
 el('groupCards').handlers.keydown({key:'Enter',target:{matches:()=>true,dataset:{row:'10'}},preventDefault(){}});assert.equal(el('viewGroupModal').hidden,false);el('viewGroupModal').hidden=true;
 hit('[data-row]',{row:'10'});el('viewEdit').handlers.click();assert.equal(el('groupFormTitle').textContent,'Edit Elective Group');editor_close();
 // Locked version (In review, Approved, Archived, reference): Create, Edit and Archive are disabled with the lock text; nothing opens.
 versionState('approved');assert.equal(el('createElectiveGroupButton').disabled,true);
 hit('[data-row]',{row:'10'});assert.equal(el('viewEdit').disabled,true);assert.equal(el('viewArchive').disabled,true);
 el('viewEdit').handlers.click();assert.equal(el('groupFormModal').hidden,true,'a locked version never opens the editor');el('viewGroupModal').hidden=true;
 versionState('draft');assert.equal(el('createElectiveGroupButton').disabled,false);
 {const lockSrc=fs.readFileSync('modules/curriculum/assets/electives-manager.js','utf8');assert.match(lockSrc,/'Locked: ' \+ label \+ '\. Elective groups can only change on a Draft or Returned version\.'/);}
 click('view',10);assert.match(el('viewGroupBody').innerHTML,/Subject 2/);
 el('createElectiveGroupButton').handlers.click();assert.equal(el('groupFormTitle').textContent,'Create Elective Group');
 form.elements.year_level.value='3rd Year';form.elements.semester.value='2nd Semester';form.elements.group_name.value='New';form.elements.status.value='active';
 const autocomplete=selectors[0];assert.equal((await autocomplete.search('S1')).length,1);autocomplete.onSelect(s(1));assert.equal((await autocomplete.search('S1')).length,0);
 assert.equal((await autocomplete.search('S3')).length,0,'Incompatible placement excluded');
 base.placements.push({...s(4),subject_status:'inactive'});assert.equal((await autocomplete.search('S4')).length,0,'Inactive excluded');
 form.elements.semester.value='';assert.equal((await autocomplete.search('')).length,0,'Placement required');form.elements.semester.value='2nd Semester';
 autocomplete.onSelect(s(1));assert.equal((el('selectedSubjects').innerHTML.match(/data-remove=/g)||[]).length,1);
 {const html=el('selectedSubjects').innerHTML;assert.doesNotMatch(html,/elective-chip/);assert.match(html,/data-remove="1"[^>]*aria-label="Remove S1 from the pool"/);assert.match(html,/<th class="csms-ctable__code" scope="col">Code<\/th>/);assert.match(html,/csms-ctable__num">3</);assert.match(html,/&lt;script>unsafe/);assert.doesNotMatch(html,/<script>/);assert.match(el('poolError').textContent,/at least one more/);assert.equal(el('poolError').hidden,false);assert.equal(el('groupFormSave').disabled,true,'Save disabled with one subject');assert.equal(el('poolCount').textContent,'1');}
 autocomplete.onSelect(s(3,'4th Year'));assert.equal(el('placementWarning').hidden,false);assert.match(el('mappingLink').href,/^curriculum_builder.php\?program_id=1&curriculum_id=2&curriculum_version_id=3&version_id=3$/);
 el('selectedSubjects').handlers.click({target:{closest:()=>({dataset:{remove:'3'}})}});assert.equal(el('placementWarning').hidden,true);
 form.elements.required_selections.value='2';await form.handlers.submit({preventDefault(){}});assert.match(form.error,/two or more/);assert.equal(writes.length,0);
 autocomplete.onSelect(s(2));form.elements.required_selections.value='2';form.elements.required_selections.handlers.input();assert.equal(el('allRequiredWarning').hidden,false);assert.equal(el('poolError').hidden,true);assert.equal(el('poolSummary').textContent,'Students choose 2 of 2 subjects · 2 subjects · 6 units');assert.equal(el('groupFormSave').disabled,false);
 form.elements.required_selections.value='3';form.elements.required_selections.handlers.input();assert.match(el('requiredError').textContent,/Cannot be more than the 2 subjects/);assert.equal(el('requiredError').hidden,false);assert.equal(el('groupFormSave').disabled,true);form.elements.required_selections.value='0';form.elements.required_selections.handlers.input();assert.match(el('requiredError').textContent,/1 or more/);form.elements.required_selections.value='2';form.elements.required_selections.handlers.input();
 form.elements.required_selections.value='1';globalThis.failNext=true;await form.handlers.submit({preventDefault(){}});assert.equal(form.error,'Refused by server','Server refusal is shown inside the dialog');assert.equal(el('groupFormModal').hidden,false,'The dialog stays open');assert.equal(writes.length,0);
 await form.handlers.submit({preventDefault(){}});assert.equal(writes[0].values.action,'create');assert.deepEqual(writes[0].values['subject_ids[]'],[1,2]);assert.equal(writes[0].values.program_id,'1');
 click('edit',10);assert.equal(form.elements.group_name.value,'<b>Group</b>');assert.equal(form.elements.required_selections.value,1);
 click('archive',10);assert.equal(writes.length,1);assert.equal(el('archiveGroupModal').hidden,false);await el('confirmArchive').handlers.click();assert.equal(writes[1].values.action,'archive');assert.equal(writes[1].values.id,10);
 // A stale response cannot resurrect cards after a context reset.
 let release;pending=new Promise(resolve=>{release=resolve;});cascade.onChange();selected=false;el('curriculumId').value='';el('versionId').value='';cascade.onChange();release(base);await tick();pending=null;
 assert.equal(el('createElectiveGroupButton').disabled,true);assert.equal(el('groupsPanel').hidden,true);assert.equal(el('groupCards').innerHTML,'');
 const bad={...base,groups:[{...base.groups[0],members:[s(1),s(3,'4th Year')]},{id:12,group_name:'Dup',status:'active',year_level:'3rd Year',semester:'2nd Semester',required_selections:2,members:[s(1)]},{id:13,group_name:'Inact',status:'active',year_level:'3rd Year',semester:'2nd Semester',required_selections:1,members:[{...s(5),subject_status:'retired'},s(2)]},{id:14,group_name:'Empty',status:'active',year_level:null,semester:null,required_selections:1,members:[]},{id:15,group_name:'Gone',status:'archived',year_level:null,semester:null,required_selections:1,members:[]}]};
 response=bad;selected=true;el('curriculumId').value='2';el('versionId').value='3';cascade.onChange();await tick();
 {const html=el('reviewChecks').innerHTML,count=key=>Number(new RegExp('data-review-issue="'+key+'"[\\s\\S]*?csms-check__count[^>]*>(\\d+)<').exec(html)[1]);
  assert.match(html,/<h3 class="csms-modal-heading">Checks<\/h3><button type="button" class="csms-check-tip" aria-label="About Checks" data-tip="Selected version only; archived groups are not checked\."/,'scope note in the heading tooltip');assert.match(html,/6 checks need attention · 6 items<\/p>/);assert.match(html,/class="csms-check-grid"/);assert.equal(count('empty'),1,'archived groups are not checked');assert.equal(count('small'),1);assert.equal(count('shared'),1);assert.equal(count('inactive'),1);assert.equal(count('noplacement'),1);assert.equal(count('mismatch'),1);
  assert.doesNotMatch(html,/csms-chip--warning|<small>/,'severity is the icon colour and tooltip, not a chip; no description in the tile');assert.match(html,/csms-check-tile is-warning"><span class="csms-check-tile__icon"><i class="fa-solid fa-triangle-exclamation"[^]*?>Same subject in two groups<\/button><button type="button" class="csms-check-tip" aria-label="About Same subject in two groups" data-tip="Warning: /);assert.match(html,/csms-check-tile is-error">[^]*?fa-circle-exclamation/);assert.doesNotMatch(html,/Duplicate|Unmapped|Missing Context/);assert.equal(el('reviewResult').innerHTML,'');}
 el('reviewChecks').handlers.click({target:{closest:sel=>sel==='[data-review-issue]'?{dataset:{reviewIssue:'inactive'},getAttribute:()=>null}:null}});
 {const html=el('reviewChecks').innerHTML;assert.match(html,/Status: retired\./);assert.match(html,/Edit group/);assert.match(html,/<\/div><div class="csms-check-panel" id="reviewList-inactive"/,'the list opens under the grid');assert.match(html,/data-review-issue="inactive" aria-expanded="true"/);}
 el('reviewChecks').handlers.click({target:{closest:sel=>sel==='[data-review-issue]'?{dataset:{reviewIssue:'mismatch'},getAttribute:()=>null}:null}});
 assert.doesNotMatch(el('reviewChecks').innerHTML,/id="reviewList-inactive"|Status: retired/,'one list open at a time');assert.match(el('reviewChecks').innerHTML,/curriculum_builder\.php/);assert.doesNotMatch(el('reviewChecks').innerHTML,/subject_mapping/);assert.match(el('reviewChecks').innerHTML,/placed in 4th Year \/ 2nd Semester/);
 // The warning icon opens that group's issues (the server's message), read in the dialog.
 assert.match(el('groupCards').innerHTML,/data-warn="10"/);hit('[data-warn]',{warn:'10'});assert.equal(el('warnGroupModal').hidden,false);assert.match(el('warnGroupTitle').textContent,/2 issues/);assert.match(el('warnGroupBody').innerHTML,/Pool subject placed in a different term/);assert.match(el('warnGroupBody').innerHTML,/Same subject in two groups/);
 // A group with no term sorts last; an inactive group shows the grey Inactive chip.
 response={...base,groups:[{...base.groups[0],elective_type:'professional'},{...base.groups[0],id:11,group_name:'No term',year_level:null,semester:null,status:'inactive',elective_type:null,members:[]}]};cascade.onChange();await tick();
 {const html=el('groupCards').innerHTML;assert.doesNotMatch(html,/<th scope="col">Type<\/th>/);assert.ok(html.indexOf('No fixed term')>html.indexOf('3rd Year')&&!html.includes('Year level not specified')&&html.includes('Listed in the source without a year or semester (e.g. electives).'),'A group with no term is one No fixed term group, with its tooltip, shown last');assert.match(html,/csms-chip--inactive">Inactive/);assert.match(html,/0 subjects/);}assert.doesNotMatch(el('reviewIssues').innerHTML,/No elective group issues/);
 // CHED reference: the source note appears (and only there); no data is changed by it.
 {response={groups:[],placements:[],years:[],terms:[],prerequisites:[],reference:{label:'CHED',defines_groups:false,printed_electives:[{subject_code:'ELEC 1',subject_title:'Elective <one>',units:3,year_level:null,semester:null}]}};selected=true;cascade.onChange();await tick();
  const ref=el('groupCards').innerHTML;assert.match(ref,/id="referenceNoGroups"/);assert.match(ref,/Listed as "Recommended Electives" in the CHED CMO 25 course list \(printed p\. 18\)/);assert.match(ref,/program of study \(pp\. 20-21\) marks only some of them as electives/);assert.match(ref,/Elective &lt;one>/);assert.equal(el('groupSummary').textContent,'1 reference group · 1 course');
  // Reference card: header totals and counter follow the rows shown; unplaced rows need both term filters on All; status is ignored.
  const course=(code,title,year_level=null,semester=null)=>({subject_code:code,subject_title:title,units:3,year_level,semester});
  response={...response,reference:{label:'CHED',defines_groups:false,printed_electives:[course('AA1','Alpha','3rd Year','2nd Semester'),course('BB2','Bravo','4th Year','1st Semester'),course('CC3','Charlie')]}};cascade.onChange();await tick();
  const view=(search,year,term,status='')=>{el('groupSearch').value=search;el('yearFilter').value=year;el('termFilter').value=term;el('statusFilter').value=status;el('groupSearch').handlers.input();return[el('groupSummary').textContent,el('groupCards').innerHTML,['AA1','BB2','CC3'].filter(code=>el('groupCards').innerHTML.includes('>'+code+'<')).join()];};
  let [count,html,codes]=view('','','','archived');assert.equal(count,'1 reference group · 3 courses');assert.equal(codes,'AA1,BB2,CC3');assert.match(html,/3 courses · 9 units/);assert.match(html,/csms-chip--reference">Reference - CHED CMO 25, p\. 18</);assert.doesNotMatch(html,/data-(menu|edit|archive|row|create-group)/);
  [count,html,codes]=view('','3rd Year','');assert.equal(count,'1 reference group · 1 of 3 courses');assert.equal(codes,'AA1');assert.match(html,/1 course · 3 units/);
  assert.equal(view('','','1st Semester')[2],'BB2');assert.equal(view('bb2','','')[2],'BB2');assert.equal(view('charlie','','')[2],'CC3');assert.equal(view('charlie','3rd Year','')[2],'');
  [count,html]=view('zzz','','');assert.equal(count,'1 reference group · 0 of 3 courses');assert.match(html,/No courses match/);assert.match(html,/0 courses · 0 units/);assert.match(html,/id="referenceElectivesSource"/);
  view('','','');response=base;cascade.onChange();await tick();assert.doesNotMatch(el('groupCards').innerHTML,/Recommended Electives|elective-reference/);}
 // Page markup: balanced tags, and the group dialog's action buttons exist once, inside its own footer (a stray copy once rendered
// Edit and Archive beside the page). The same holds for the create/edit form's Save.
{
  const page = fs.readFileSync('modules/curriculum/pages/electives_manager.php', 'utf8').replace(/<\?(php|=)[\s\S]*?\?>/g, '');
  for (const tag of ['div', 'section', 'form', 'main', 'span', 'button', 'table']) assert.equal((page.match(new RegExp('<' + tag + '(?=[ >\\n])', 'g')) || []).length, (page.match(new RegExp('</' + tag + '>', 'g')) || []).length, 'balanced <' + tag + '> tags');
  // The modal's whole element: from its opening <div> to the matching </div>.
  const block = id => { const open = page.lastIndexOf('<div', page.indexOf('id="' + id + '"')), re = /<div[\s>]|<\/div>/g; re.lastIndex = open; let depth = 0, m; while ((m = re.exec(page))) { depth += m[0] === '</div>' ? -1 : 1; if (!depth) return page.slice(open, re.lastIndex); } assert.fail('unclosed ' + id); };
  const view = block('viewGroupModal'), form = block('groupFormModal');
  for (const id of ['viewArchive', 'viewEdit']) { assert.equal((page.match(new RegExp('id="' + id + '"', 'g')) || []).length, 1, id + ' exists once'); assert.match(view.slice(view.indexOf('class="modal-footer')), new RegExp('id="' + id + '"'), id + ' sits in the group dialog footer'); }
  assert.match(view, /class="modal-footer elective-dialog__footer">[\s\S]*Archive[\s\S]*Edit[\s\S]*data-modal-close>Close<\/button><\/div>\s*<\/section>\s*<\/div>$/, 'footer order Archive, Edit, Close, then the dialog closes');
  assert.equal(page.slice(page.indexOf(view) + view.length, page.indexOf(form)).replace(/<!--[\s\S]*?-->/g, '').trim(), '', 'nothing between the group dialog and the form dialog');
  assert.equal((page.match(/id="groupFormSave"/g) || []).length, 1); assert.match(form.slice(form.indexOf('class="modal-footer')), /id="groupFormSave"/, 'Save sits in the form dialog footer');
  const css = fs.readFileSync('modules/curriculum/assets/electives-manager.css', 'utf8');
  assert.match(css, /\.csms-ctable--plan \.elective-group-link \{ white-space: normal; overflow-wrap: anywhere; \}/, 'the group name wraps inside its cell, never into Required');
}
console.log('PASS: electives mock-DOM context reset/stale response, filters, escaping, review counts, shared year blocks, row click and Enter, no row menu, version lock on Create/Edit/Archive, issues dialog, detail dialog pool table, inline pool validation, modal buttons inside their dialogs, balanced page markup, create/edit/archive confirmation, membership uniqueness and selection validation. Browser rendering is checked separately.');
})().catch(e=>{console.error(e);process.exitCode=1;});
