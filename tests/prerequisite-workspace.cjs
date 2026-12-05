'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
class Element {
 constructor(id){Object.assign(this,{id,value:'',hidden:false,disabled:false,checked:false,textContent:'',dataset:{},style:{},handlers:{},attributes:{},clientWidth:900,clientHeight:520,scrollTop:0,scrollLeft:0,tabIndex:0});}
 addEventListener(name,fn){(this.handlers[name] ||= []).push(fn);}
 async emit(name,event={}){for(const fn of this.handlers[name]||[])await fn({target:this,preventDefault(){},...event});}
 setAttribute(k,v){this.attributes[k]=v;} hasAttribute(k){return k==='data-add-focused'&&this.dataset.addFocused!==undefined;}
 getAttribute(k){return this.attributes[k];} focus(){} reset(){} scrollIntoView(){}
 closest(){return this;} matches(s){return s==='[data-row]'&&this.article;}
 querySelector(s){return s==='svg' && this.innerHTML?.includes('<svg') ? {} : null;}
 click(){return docClick({target:this});}
}
const elements=new Map(),el=id=>{if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id);};
const tabs=['rules','chain','review'].map(t=>{const e=el('tab-'+t);e.dataset.tab=t;return e;});
const root=el('prerequisiteWorkspace');root.dataset={requirementApi:'req',programApi:'program',curriculumApi:'curriculum',versionApi:'version',canManageRequirements:'1'};
const p=(id,extra={})=>({period_position:1,subject_id:id,subject_code:'CC'+id,subject_title:'Subject '+id,year_level:'1st Year',semester:'1st Semester',...extra});
const e=(id,t,r)=>({id,subject_id:t,required_subject_id:r});
let workspaceVersion;let placements=Array.from({length:105},(_,i)=>p(i+1)),edges=[e(1,3,1),e(2,3,2),e(3,4,3)],review={cycles:[],duplicates:[],sequencing:[],missing:[]};
const programs=[{id:1,program_code:'BSIT',program_name:'College IT',program_type:'College'},{id:2,program_code:'SHS',program_name:'Senior High',program_type:'SHS'}],curriculum={id:3,academic_program_id:1,curriculum_code:'DEMO'},version={id:4,curriculum_id:3,version_label:'TEST'};
const requests=[],posts=[],autocomplete={},modals={},errors=[],toasts=[];let cascade,docClick;
const ui={...require('./search-ranking.cjs'),escapeHtml:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),debounce:fn=>fn,showToast:(m,t)=>toasts.push([m,t]),clearFormError:()=>{},showFormError:(f,m)=>errors.push(m),
 createModal:element=>element?(modals[element.id]={open(){element.hidden=false;},close(){element.hidden=true;}}):null,
 createAutocomplete(options){const c={...options,clear(notify){options.input.value='';options.valueInput.value='';if(notify!==false)options.onClear?.();},setSelected(p,notify){options.valueInput.value=String(options.getId(p));options.input.value=options.format(p).label;if(notify!==false)options.onSelect?.(p);}};autocomplete[options.input.id]=c;return c;},
 createCascadingAutocomplete(config){cascade=config;const controls=config.levels.map(o=>this.createAutocomplete(o));return{get:i=>controls[i]};},
 async fetchJson(url,q){requests.push([url,q]);if(q.action==='preview_sequence')return {validation:{valid:!q.required_ids.split(',').some(id=>Number(id)===2 && Number(q.subject_id)===1),conflicts:[{message:'A prerequisite must be placed in an earlier academic period.'}]}};if(url==='req')return{placements:placements.map(p=>({...p})),relationships:edges.map(e=>({...e})),review,version:workspaceVersion};if(url==='program')return{programs,program:programs[0]};if(url==='curriculum')return{curricula:[curriculum],curriculum};if(url==='version')return{versions:[version],version};throw Error(url);},
 async postForm(url,data){posts.push(Object.fromEntries(data));posts.at(-1).required=data.getAll('required_subject_ids[]');posts.at(-1).expected=data.getAll('expected_ids[]');return{message:'Saved'};}
};
const document={getElementById:el,querySelector:s=>el(s),querySelectorAll:s=>s==='[data-tab]'?tabs:[],addEventListener:(event,fn)=>{if(event==='click')docClick=fn;}};
const win={CurriculumUI:ui};vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/placement-groups.js','utf8'),{window:win,console});
vm.runInNewContext(fs.readFileSync('js/csms-review.js','utf8'),{window:win,console});
vm.runInNewContext(fs.readFileSync('js/csms-menu.js','utf8'),{window:win,console});
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/prerequisite-chain.js','utf8'),{window:win,console});
vm.runInNewContext(fs.readFileSync('modules/curriculum/assets/prerequisite-configuration.js','utf8'),{window:win,document,location:{search:''},URLSearchParams,FormData,requestAnimationFrame:fn=>fn(),setTimeout,console});
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const click=async dataset=>{const b=new Element('button');b.dataset=dataset;await docClick({target:b});await settle();};
async function context(program=programs[0]){[program,curriculum,version].forEach((p,i)=>{cascade.levels[i].valueInput.value=String(p.id);});cascade.onChange(0,program);cascade.onChange(1,curriculum);cascade.onChange(2,version);await settle();}
(async()=>{
 await settle();assert.equal(requests.length,0,'No unrelated records loaded without context');
 await context();assert.equal((el('ruleCards').innerHTML.match(/class="csms-row-click"/g)||[]).length,105);
 assert.equal((el('ruleCards').innerHTML.match(/data-row="3"/g)||[]).length,1,'One row per target subject');assert(el('ruleCards').innerHTML.includes('<h3>1st Year</h3>')&&el('ruleCards').innerHTML.includes('<span class="sr-only">1st Year \u00b7 </span>1st Semester</strong>'),'Grouped by year (the Builder year block) and semester (its card)');
 assert(el('ruleCards').innerHTML.includes('CC1, CC2'),'Requires column lists the required codes');assert(el('ruleSummary').innerHTML.replace(/<[^>]+>/g,'').includes('105 subjects \u00b7 2 with rules \u00b7 103 without'));
 el('stateFilter').value='with';await el('stateFilter').emit('change');assert.equal((el('ruleCards').innerHTML.match(/class="csms-row-click"/g)||[]).length,2);
 el('ruleSearch').value='Subject 3';await el('ruleSearch').emit('input');assert.equal((el('ruleCards').innerHTML.match(/class="csms-row-click"/g)||[]).length,1);
 el('yearFilter').value='2nd Year';await el('yearFilter').emit('change');assert(el('ruleCards').innerHTML.includes('No subjects match'));
 el('yearFilter').value='';el('ruleSearch').value='';el('stateFilter').value='without';await el('stateFilter').emit('change');assert.equal((el('ruleCards').innerHTML.match(/class="csms-row-click"/g)||[]).length,103);
 el('semesterFilter').value='2nd Semester';await el('semesterFilter').emit('change');assert(el('ruleCards').innerHTML.includes('No subjects match'));el('semesterFilter').value='';
 assert.equal((await autocomplete.focusSearch.search('Subject')).length,105,'All matching candidates reach the shared ranking and suggestion limit');
 await autocomplete.curriculumSearch.search('DEMO');assert.equal(requests.at(-1)[1].academic_program_id,'1');assert.equal(requests.at(-1)[1].per_page,50);
 await autocomplete.versionSearch.search('TEST');assert.equal(requests.at(-1)[1].curriculum_id,'3');
 await el('semesterFilter').emit('change'); {const html=el('ruleCards').innerHTML,tables=(html.match(/<table /g)||[]).length;assert(tables>=1&&(html.match(/<table class="csms-ctable pr-table"><colgroup><col class="pr-col-code"><col class="pr-col-subject"><col class="pr-col-requires"><col class="pr-col-actions"><\/colgroup>/g)||[]).length===tables,'Every semester table uses the one shared column layout (Code, Subject, Requires, actions)');}
 await click({details:'3'});assert(el('detailsBody').innerHTML.includes('CC1'));assert(el('detailsBody').innerHTML.includes('CC2'));assert(el('detailsBody').innerHTML.includes('CC4'));
 // Prerequisite Details: the subject in the header, sentence-case lists with counts, actions in the footer.
 assert.equal(el('detailsModalTitle').innerHTML,'<strong class="pr-dialog-code">CC3</strong> - Subject 3','Header title: CODE - Subject name, code bold');
 assert.equal(el('detailsModalContext').textContent,'1st Year - 1st Semester','Header subtitle: year and semester');
 {const b=el('detailsBody').innerHTML;
  assert(b.includes('Required before this subject <span class="pr-dialog-section__count">(2)</span>')&&b.includes('Subjects that depend on this subject <span class="pr-dialog-section__count">(1)</span>'),'Sentence-case section titles with counts');
  assert.equal((b.match(/<li class="pr-dialog-item"><strong class="csms-code-cell">CC\d<\/strong><span class="pr-dialog-item__title">Subject \d<\/span><span class="pr-dialog-item__term">1st Year · 1st Semester<\/span><\/li>/g)||[]).length,3,'One row per subject: shared code style, name, year and semester');
  assert(!/REQUIRED BEFORE|eyebrow|<button/.test(b),'No all-caps titles and no buttons in the scrolling body (AI Review is in the footer)');}
 assert.equal(el('cimfSubjectReview').dataset.cimfSubject,'3','AI Review targets the clicked subject');assert.equal(el('cimfSubjectReview').hidden,false,'AI Review shown when the CIMF panel is on the page');
 assert.equal(el('detailsEdit').hidden,false,'Edit actions stay for a role that may manage an editable version');
 // View chain: closes the dialog and does what the row menu's "View in chain" does.
 await el('detailsChain').emit('click');assert.equal(el('detailsModal').hidden,true,'View chain closes the dialog');assert.equal(el('panel-chain').hidden,false,'View chain opens the Chain Viewer');assert.equal(el('focusId').value,'3','View chain selects the subject');
 await click({tab:'rules'});
 await click({details:'50'});{const b=el('detailsBody').innerHTML;assert.equal((b.match(/<p class="pr-dialog-none">None<\/p>/g)||[]).length,2,'Empty lists show one quiet "None" each');assert.equal((b.match(/\(0\)/g)||[]).length,2);}el('detailsModal').hidden=true;
 await click({tab:'chain'});assert.equal(el('versionId').value,'4');assert.equal(el('panel-rules').hidden,true);
 // Chain Viewer: one diagram, prerequisites above the selected subject and what it leads to below (Prerequisites / Leads to / Full chain, default Full chain).
 const chainHtml=()=>el('chainCanvas').innerHTML,chainNodes=()=>(chainHtml().match(/class="pr-chain-node[ "]/g)||[]).length;
 assert.equal(el('tab-chain').attributes['aria-selected'],'true');
 autocomplete.focusSearch.setSelected(placements[3]);assert.equal(chainNodes(),4,'Full chain: CC4, the subject it requires (CC3) and the prerequisites of CC3 (CC1, CC2)');
 assert(chainHtml().includes('<p class="pr-chain-legend">Arrows point from a required subject to the subject that needs it.</p>'),'One legend line above the diagram');
 assert(!/required before|pr-chain-chip|<text/i.test(chainHtml()),'No repeated "required before" labels and no SVG text on the arrows');assert.deepEqual([...chainHtml().matchAll(/<path data-edge="(\d+>\d+)" d="M[^"]+"\/>/g)].map(m=>m[1]).sort(),['1>3','2>3','3>4'],'one arrow per stored rule, from the required subject to the subject that needs it');
 assert(/<h4 class="pr-chain-band__label" id="prChainBand0" style="top:[\d.]+px;width:\d+px">1st Year - 1st Semester<\/h4>/.test(chainHtml()),'Term band labelled in the gutter');
 assert(/<button type="button" class="pr-chain-node is-selected" data-chain-node="4"[^>]*aria-label="CC4 - Subject 4, 1st Year - 1st Semester, selected subject" aria-current="true">/.test(chainHtml()),'Selected subject highlighted, with code, name, term and relation');
 assert(/data-chain-node="1"[^>]*title="CC1 - Subject 1&#10;1st Year - 1st Semester" aria-label="CC1 - Subject 1, 1st Year - 1st Semester, prerequisite of CC4"/.test(chainHtml()),'Hover title and aria-label of a prerequisite');
 assert(!/data-chain-node="\d+"[^>]*data-row=/.test(chainHtml())&&!/<button[^>]*data-row=/.test(chainHtml()),'A node re-centres the chain; it does not open the rule dialog');
 {const cards=[...chainHtml().matchAll(/data-chain-node="\d+" style="left:([\d.]+)px;top:([\d.]+)px;width:([\d.]+)px;height:([\d.]+)px"/g)].map(m=>m.slice(1).map(Number));assert.equal(cards.length,chainNodes(),'every card is laid out');assert(cards.every(([x,,w,h])=>x+w<=900&&h>=62&&h<=82&&w>=150&&w<=200),'compact cards inside the box width (900px in this fixture): no horizontal overflow');}
 await click({dir:'after'});assert(chainHtml().includes('This subject does not lead to other subjects.'),'Leads to: a last-term subject leads nowhere');
 await click({dir:'before'});assert.equal(chainNodes(),4);assert(!chainHtml().includes('leads to it'));
 await click({dir:'both'});assert(!chainHtml().includes('centerChain'),'no Center on subject button: the selected card is scrolled into view instead');
 autocomplete.focusSearch.setSelected(placements[0]);await click({dir:'before'});assert(chainHtml().includes('This subject has no prerequisites.'));
 await click({dir:'after'});assert.equal(chainNodes(),3,'Leads to for CC1: the full downstream chain CC1, CC3, CC4');assert(chainHtml().includes('CC4 - Subject 4, 1st Year - 1st Semester, CC1 leads to it'));
 await click({dir:'both'});autocomplete.focusSearch.setSelected(placements[49]);assert(chainHtml().includes('This subject has no prerequisite chain.'),'Full chain: a subject with neither prerequisites nor subjects it leads to');
 // Re-centre: a click on a node (a <button>, so Enter and Space work too) selects it and updates the subject box.
 autocomplete.focusSearch.setSelected(placements[3]);await click({chainNode:'3'});assert.equal(el('focusId').value,'3','Subject box follows the re-centred subject');assert.equal(el('focusSearch').value,'CC3 — Subject 3');
 assert(/class="pr-chain-node is-selected" data-chain-node="3"/.test(chainHtml()),'The clicked subject is now the selected one');assert(chainHtml().includes('CC4 - Subject 4, 1st Year - 1st Semester, CC3 leads to it'),'Relations follow the new centre');
 // Term bands in the server's academic order (Summer after the 2nd Semester), and one last band for subjects without a term.
 {const saved=[placements,edges];placements=[p(1,{year_level:'3rd Year',semester:'Summer',period_position:9}),p(2,{year_level:'4th Year',semester:'1st Semester',period_position:10}),p(3,{year_level:'3rd Year',semester:'2nd Semester',period_position:8}),p(4,{year_level:null,semester:null,period_position:null})];edges=[e(1,1,3),e(2,2,1),e(3,4,2)];await context();
  await click({tab:'chain'});autocomplete.focusSearch.setSelected(placements[0]);
  assert.deepEqual([...chainHtml().matchAll(/class="pr-chain-band__label"[^>]*>([^<]+)</g)].map(m=>m[1]),['3rd Year - 2nd Semester','3rd Year - Summer','4th Year - 1st Semester','Term not specified'],'Bands in sequence order, Summer after the 2nd Semester, no-term band last');
  assert(/data-chain-band="none"[\s\S]*data-chain-node="4"/.test(chainHtml())&&chainHtml().includes('CC4 - Subject 4, Term not specified, CC1 leads to it'),'A subject without a term sits in the Term not specified band');
  [placements,edges]=saved;await context();await click({tab:'chain'});}
 await click({tab:'review'});assert(el('reviewChecks').innerHTML.includes('csms-check-summary is-passed')&&el('reviewChecks').innerHTML.includes('All 5 checks passed'),'all-clear summary line');assert.equal(el('reviewResult').innerHTML,'');assert(el('reviewChecks').innerHTML.includes('<h3 class="csms-modal-heading">Checks</h3><button type="button" class="csms-check-tip" aria-label="About Checks" data-tip="Selected version only."'),'scope note in the heading tooltip');
 await el('addRequirementButton').emit('click');assert.equal(el('editorModal').hidden,false);
 autocomplete.targetSearch.setSelected(placements[3]);autocomplete.requiredSearch.setSelected(placements[0]);assert(el('relationshipPreview').innerHTML.includes('REQUIRED BEFORE'));
 await el('ruleForm').emit('submit');assert.equal(posts.at(-1).action,'create');assert.equal(posts.at(-1).subject_id,'4');assert.equal(posts.at(-1).required_subject_id,'1');
 await click({edit:'3'});assert.equal(el('targetField').hidden,true);autocomplete.requiredSearch.setSelected(placements[4]);await el('appendRequired').emit('click');await el('ruleForm').emit('submit');assert.deepEqual(posts.at(-1).required,['1','2','5']);assert.deepEqual(posts.at(-1).expected,['1','2']);
 const n=posts.length;await click({remove:'3'});assert.equal(posts.length,n,'Remove requires confirmation');assert(el('removeMessage').innerHTML.includes('CC1'));assert.equal(el('removeModal').hidden,false);await el('confirmRemove').emit('click');assert.equal(posts.at(-1).action,'update_rule');assert.deepEqual(posts.at(-1).required,[]);
 // Slice 3: cycles are still reported in both directions; long codes stay inside their cards.
 const savedEdges=edges;edges=[e(1,1,2),e(2,2,1)];placements=[p(1),p(2)];await context();autocomplete.focusSearch.setSelected(placements[0]);assert(el('chainCanvas').innerHTML.includes('circular dependency'));await click({dir:'after'});assert(el('chainCanvas').innerHTML.includes('circular dependency'));await click({dir:'before'});assert(el('chainCanvas').innerHTML.includes('circular dependency'));await click({dir:'both'});
 placements=[p(1,{subject_code:'CCS1102/CC102/LONGCODE-EXTRA'}),p(2)];edges=[e(1,2,1)];await context();autocomplete.focusSearch.setSelected(placements[1]);assert(el('chainCanvas').innerHTML.includes('CCS1102/CC102/LONGCODE-EXTRA'));assert(el('chainCanvas').innerHTML.includes('title="CCS1102/CC102/LONGCODE-EXTRA'),'Full code available as a tooltip when the card truncates it');edges=savedEdges;placements=Array.from({length:105},(_,i)=>p(i+1));await context();
 // Slice 2: row click, menu, warning modal, earlier-term picker.
 await click({row:'3'});assert.equal(el('editorModal').hidden,false,'Row click opens the edit dialog');el('editorModal').hidden=true;
 await click({menu:'3'});assert.equal(el('prRowMenu').hidden,false);assert(el('prRowMenu').innerHTML.includes('Edit rule')&&el('prRowMenu').innerHTML.includes('Remove rule')&&el('prRowMenu').innerHTML.includes('View in chain'));
 {const item=new Element('item');item.dataset={menuAction:'chain',subject:'3'};await el('prRowMenu').emit('click',{target:item});await settle();}assert.equal(el('prRowMenu').hidden,true);assert.equal(el('panel-chain').hidden,false);assert.equal(el('focusId').value,'3');await click({tab:'rules'});
 placements=[p(1),p(2,{year_level:'2nd Year',period_position:3}),p(3,{year_level:'2nd Year',period_position:3}),p(4,{semester:null,period_position:null})];edges=[];review={cycles:[],duplicates:[],sequencing:[{...e(1,2,3),message:'CC3 is placed in the same term as CC2.'}],missing:[]};
 await context();assert(el('ruleCards').innerHTML.includes('data-warn="2"'),'Warning icon on the conflicted subject');{const html=el('ruleCards').innerHTML;assert((html.match(/<table /g)||[]).length>=2&&(html.match(/<table /g)||[]).length===(html.match(/<colgroup><col class="pr-col-code">/g)||[]).length,'Several term tables share the one column layout');}assert(!el('ruleCards').innerHTML.includes('data-warn="1"'));
 await click({warn:'2'});assert.equal(el('warnModal').hidden,false);assert(el('warnBody').innerHTML.includes('same term as CC2'));assert(el('warnTitle').textContent.includes('1 issue'));el('warnModal').hidden=true;
 await click({edit:'2'});assert.deepEqual((await autocomplete.requiredSearch.search('CC')).map(x=>x.subject_code),['CC1'],'Only earlier-term subjects: not same-term, not unverifiable, not itself');assert.equal(el('requiredHint').hidden,true);
 await click({edit:'1'});assert.equal((await autocomplete.requiredSearch.search('CC')).length,0);assert.equal(el('requiredHint').hidden,false);assert(el('requiredHint').textContent.includes('No earlier-term subjects'));
 await click({edit:'4'});assert(el('requiredHint').textContent.includes('incomplete'));el('editorModal').hidden=true;
 review={};
 placements=[p(1,{year_level:'Grade 11'}),p(2,{year_level:'Grade 12'}),p(3,{year_level:'Grade 11',semester:null})];edges=[];
 await context(programs[1]);assert(el('yearFilter').innerHTML.includes('All Grades'));assert(el('yearFilter').innerHTML.includes('Grade 12'));
 await el('addRequirementButton').emit('click');autocomplete.targetSearch.setSelected(placements[0]);autocomplete.requiredSearch.setSelected(placements[1]);await settle();assert.equal(el('sequenceWarning').hidden,false);assert.equal(el('saveRule').disabled,true);
 autocomplete.requiredSearch.setSelected(placements[2]);assert.equal(el('editorMapping').hidden,false);
 review={cycles:[[1,2,1]],duplicates:[e(2,2,1)],sequencing:[{...e(3,1,2),message:'Same term.'}],missing:[e(4,1,3)]};await context(programs[1]);
 const reviewHtml=()=>el('reviewChecks').innerHTML,toggleCheck=key=>el('reviewChecks').emit('click',{target:{closest:sel=>sel==='[data-review-issue]'?{dataset:{reviewIssue:key},getAttribute:()=>null}:null}});
 assert(!el('reviewResult').innerHTML.includes('No prerequisite'));for(const label of ['Circular Dependencies','Duplicate Rules','Sequencing Conflicts','Missing Placement','Rule uses a non-active subject'])assert(reviewHtml().includes(label),label);
 assert.equal((reviewHtml().match(/class="csms-check__count csms-check-tile__count has-issues"/g)||[]).length,4,'Four checks have findings, the inactive-subject check is empty');assert(reviewHtml().includes('4 checks need attention'),'summary line');assert(/data-review-issue="inactive" aria-expanded="false" aria-controls="reviewList-inactive" disabled>/.test(reviewHtml()),'a 0 tile is not clickable');
 await toggleCheck('cycles');assert(reviewHtml().includes('CC1 \u2192 CC2 \u2192 CC1'));await toggleCheck('sequencing');assert(reviewHtml().includes('Same term.'));assert(!reviewHtml().includes('CC1 \u2192 CC2 \u2192 CC1'),'one list open at a time');assert(reviewHtml().includes('Open in Builder'));assert(reviewHtml().includes('data-review-action="edit"'));
 await toggleCheck('sequencing');assert(!reviewHtml().includes('Same term.'),'Second click collapses');
 // Non-active subject check: any status other than active counts, and the row shows the real status.
 placements=[p(1),p(2,{subject_status:'inactive'}),p(3,{subject_status:'archived'}),p(4,{subject_status:'active'})];edges=[e(1,3,1),e(2,2,1),e(3,4,1)];review={cycles:[],duplicates:[],sequencing:[],missing:[]};await context();
 assert(/data-review-issue="inactive"[^>]*>.*?csms-check__count[^"]*has-issues">2</.test(reviewHtml()),'Two rules touch a non-active subject');
 await toggleCheck('inactive');assert(reviewHtml().includes('CC2 (inactive)')&&reviewHtml().includes('CC3 (archived)')&&!reviewHtml().includes('CC4 ('),'Rows show the actual status; active subjects are not listed');
 assert(el('reviewResult').innerHTML==='','Findings hide the all-clear message');
 // CHED reference (read-only): a course without a printed term has no per-row note, its dialog says "Term not specified", no write controls.
 ['stateFilter','yearFilter','semesterFilter'].forEach(id=>{el(id).value='';}); workspaceVersion={editable:false,sample:'CHED CMO 25 s.2015 sample - reference, not BCP data'};placements=[p(1),p(2,{year_level:null,semester:null,period_position:null})];edges=[e(1,2,1)];review={cycles:[],duplicates:[],sequencing:[],missing:[e(1,2,1)]};await context();
 assert(!el('ruleCards').innerHTML.includes('Term not specified'),'No per-row term note in the rules table');assert(el('ruleCards').innerHTML.includes('No fixed term')&&!el('ruleCards').innerHTML.includes('Year level not specified'),'The group header reads No fixed term');assert(!el('ruleCards').innerHTML.includes('data-warn="2"'),'A missing printed term is not a warning in the reference');
 await click({row:'2'});assert.equal(el('detailsModal').hidden,false,'Row opens the read-only details dialog');assert.equal(el('detailsModalContext').textContent,'Term not specified','Dialog subtitle for a course without a printed term');
 assert.equal(el('detailsEdit').hidden,true);assert.equal(el('detailsRemove').hidden,true);assert.equal(el('addRequirementButton').hidden,true,'No write controls for the reference');el('detailsModal').hidden=true;
 workspaceVersion=undefined;
 placements=[p(1,{subject_title:'<script>bad</script>'})];edges=[];review={};el('stateFilter').value='';await context();assert(el('ruleCards').innerHTML.includes('&lt;script>'));assert(!el('ruleCards').innerHTML.includes('<script>'));
 // Requires wording. The first term is the earliest period_position that has placements (computed, any program; here SHS Grade 11).
 placements=[p(11,{period_position:3,year_level:'Grade 11',semester:'1st Semester'}),p(12,{period_position:3,year_level:'Grade 11',semester:'1st Semester'}),p(13,{period_position:4,year_level:'Grade 11',semester:'2nd Semester'}),p(14,{period_position:5,year_level:'Grade 12',semester:'1st Semester'})];edges=[e(9,14,13)];review={};await context(programs[1]);
 {const h=el('ruleCards').innerHTML,rowOf=id=>{const i=h.indexOf('data-row="'+id+'"');return h.slice(i,h.indexOf('</tr>',i));};
  assert(rowOf(11).includes('None (first term)')&&rowOf(11).includes('The first term has no earlier term to require a subject from.')&&rowOf(11).includes('aria-describedby="prFirstTip11"'),'the earliest term (Grade 11 · 1st Semester) reads None (first term), with its hover / focus tooltip');
  assert(rowOf(13).includes('<span class="pr-none">None</span>')&&!rowOf(13).includes('first term'),'a later subject with no rule reads None');
  assert(rowOf(14).includes('<span class="pr-requires">CC13</span>'),'subjects with rules: the codes, unchanged');
  assert(!h.includes('pr-col-issues')&&(rowOf(11).match(/<td/g)||[]).length===4,'columns: Code, Subject, Requires, actions');
  assert(h.includes('<h3>Grade 11</h3>')&&h.includes('<h3>Grade 12</h3>')&&h.includes('builder-term--empty')&&h.includes('<p class="builder-term__empty">No subjects</p>'),'Builder year blocks; an empty semester shows No subjects');}
 await click({menu:'11'});assert(!el('prRowMenu').innerHTML.includes('Add prerequisite')&&!el('prRowMenu').innerHTML.includes('Edit rule')&&el('prRowMenu').innerHTML.includes('View in chain'),'first-term row menu: no Add prerequisite');
 await click({menu:'13'});assert(el('prRowMenu').innerHTML.includes('Add prerequisite'),'a later subject without a rule can get one');
 await click({menu:'14'});assert(el('prRowMenu').innerHTML.includes('Edit rule')&&el('prRowMenu').innerHTML.includes('Remove rule'),'a subject with a rule: Edit and Remove');
 el('detailsModal').hidden=true;el('editorModal').hidden=true;await click({row:'11'});assert.equal(el('detailsModal').hidden,false,'a first-term row opens its details, not an editor with nothing to add');assert.equal(el('editorModal').hidden,true);
 el('semesterFilter').value='1st Semester';await el('semesterFilter').emit('change');assert(!el('ruleCards').innerHTML.includes('builder-term--empty'),'with a filter on, a filtered-out semester is left out, not shown as No subjects');el('semesterFilter').value='';
 console.log('PASS: prerequisite UI scenarios: cascade scoping, 105 subjects, combined filters, grouped rules, capped search, details, branching chain, stored edges, dependents, fit/reset, add/edit/remove confirmation, SHS, warnings, review counts, escaping.');
})().catch(e=>{console.error(e);process.exitCode=1;});
