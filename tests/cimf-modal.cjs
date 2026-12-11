'use strict';
// The legacy filename is retained; the supported interface is the global CIMF panel (js/cimf-panel.js): header chips, the page's
// actions, one result card (severity and source chips, Open links, tiles, Copy, Regenerate), the ask box and the fixed footer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const elements = new Map();
class Element {
  constructor(id) { this.id=id; this.hidden=true; this.dataset={}; this.style={}; this.value=''; this.innerHTML=''; this.textContent=''; this.listeners={}; this.attributes={}; this.classes=new Set(); this.classList={toggle:(name,on)=>{ if(on===undefined?!this.classes.has(name):on) this.classes.add(name); else this.classes.delete(name); },contains:name=>this.classes.has(name)}; }
  addEventListener(type, fn) { this.listeners[type]=fn; }
  setAttribute(name,value) { this.attributes[name]=value; }
  focus() { this.focused=true; }
  contains(target) { return target?.id?.startsWith('csmsCimf'); }
  querySelector() { return null; }
  requestSubmit() { this.listeners.submit({preventDefault(){}}); }
}
function get(id) { if (!elements.has(id)) elements.set(id,new Element(id)); return elements.get(id); }
const document = {getElementById:get, addEventListener(type,fn){this[type]=fn;}};
const panel=get('csmsCimfPanel');
panel.dataset={profile:'curriculum_builder',fields:JSON.stringify(['academic_program_id','curriculum_id','curriculum_version_id','version_a_id']),api:'/mock-cimf',route:'modules/curriculum/pages/curriculum_builder.php',pageToken:'synthetic-token',csrf:'synthetic-csrf',root:'../../../'};
let version='9', requests=[], failWith=null, copied='';
const PANEL={chips:[{label:'BSIT',kind:'type'},{label:'Draft',kind:'draft'},{label:'Staff',kind:'reference'}],actions:[{key:'readiness',label:'Check readiness',description:'Submit blockers and checks.'},{key:'term_load',label:'Summarize term load',description:'Units per term.'}],suggestions:['Is this version ready to submit?','Who approves a curriculum?']};
const CARD={title:'Check readiness',verdict:'2 items to fix',tone:'bad',findings:[{severity:'action',source:'rule',text:'Grade weighting complete for 0 of 3 <script>',href:'modules/curriculum/pages/grade_weighting_setup.php?version_id=9'},{severity:'review',source:'ai',text:'Look at weighting first.',href:'modules/curriculum/pages/curriculum_builder.php'}],tiles:[{label:'Placements',value:'3'}],rule_only:true,notice:'Rule-based only: AI advice is not available right now.',
  choose:{field:'version_a_id',label:'Compare with',value:4,options:[{id:4,label:'V1'},{id:5,label:'V2'}]}};
const window={addEventListener(){},CSMSPageCIMFContext:()=>({academic_program_id:'1',curriculum_id:'2',curriculum_version_id:version})};
const sandbox={window,document,innerWidth:1440,localStorage:{getItem(){return null;},setItem(){}},AbortController,FormData,setTimeout:(fn)=>{fn();return 1;},clearTimeout(){},
  navigator:{clipboard:{writeText:async text=>{copied=text;}}},location:{replace(){throw Error('Unexpected redirect');}},
  fetch:async(url,options)=>{ requests.push({url,options}); if(failWith) return {ok:false,status:503,json:async()=>({success:false,message:failWith})};
    const op=options.body.get('operation'); return {ok:true,status:200,json:async()=>({success:true,...(op==='panel'?{panel:PANEL}:op==='typed'?{card:{state:'fixed',verdict:'I can only answer about this page.',findings:[],tiles:[]}}:{card:CARD})})}; }};
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../js/cimf-panel.js'),'utf8'),sandbox);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const click=id=>get(id).listeners.click({target:get(id)});
const delegate=(id,selector,dataset)=>get(id).listeners.click({target:{closest:s=>s===selector?{dataset}:null}});
const last=()=>requests[requests.length-1].options.body;
(async()=>{
  click('csmsCimfLauncher'); await tick();
  assert.equal(panel.hidden,false); assert.equal(requests.length,1); assert.equal(last().get('operation'),'panel');
  for(const [key,value] of Object.entries({profile:'curriculum_builder',route:'modules/curriculum/pages/curriculum_builder.php',page_token:'synthetic-token',_csrf_token:'synthetic-csrf'})) assert.equal(last().get(key),value);
  assert.deepEqual(JSON.parse(last().get('context')),{academic_program_id:'1',curriculum_id:'2',curriculum_version_id:'9'});
  assert.match(get('csmsCimfChips').innerHTML,/csms-chip csms-chip--type">BSIT<\/span>.*Staff/);
  assert.match(get('csmsCimfActions').innerHTML,/data-cimf-action="readiness"><strong>Check readiness<\/strong><span>Submit blockers and checks.<\/span>/);
  assert.match(get('csmsCimfSuggestions').innerHTML,/Who approves a curriculum\?/);
  assert.equal(get('csmsCimfEmpty').hidden,true,'a version is picked: no empty state');
  // An action: one result card with severity and source chips, Open links, tiles, Copy and Regenerate; text is escaped.
  delegate('csmsCimfActions','[data-cimf-action]',{cimfAction:'readiness'}); await tick();
  assert.equal(last().get('operation'),'card'); assert.equal(last().get('action'),'readiness');
  assert.equal(get('csmsCimfHome').hidden,true); assert.equal(get('csmsCimfResult').hidden,false);
  const card=get('csmsCimfCard').innerHTML;
  assert.match(card,/cimf-verdict--bad">2 items to fix/); assert.match(card,/Needs action/); assert.match(card,/Rule-based<\/span>/); assert.match(card,/AI suggestion<\/span>/);
  assert.match(card,/href="\.\.\/\.\.\/\.\.\/modules\/curriculum\/pages\/grade_weighting_setup\.php\?version_id=9">Open/);
  assert.match(card,/&lt;script&gt;/); assert.doesNotMatch(card,/<script>/);
  assert.match(card,/cimf-notice cimf-notice--rule">Rule-based only/); assert.match(card,/data-cimf-copy/); assert.match(card,/data-cimf-regenerate/);
  get('csmsCimfCard').listeners.click({target:{closest:s=>s==='[data-cimf-copy]'?{}:null}}); await tick();
  assert.match(copied,/2 items to fix/); assert.match(copied,/AI suggestion · Human review required · No records are changed/);
  const before=requests.length; get('csmsCimfCard').listeners.click({target:{closest:s=>s==='[data-cimf-regenerate]'?{}:null}}); await tick();
  assert.equal(requests.length,before+1); assert.equal(last().get('action'),'readiness');
  // Compare with: the chosen version goes into the context and the card is fetched again.
  get('csmsCimfCard').listeners.change({target:{closest:()=>({dataset:{cimfChoose:'version_a_id'},value:'5'})}}); await tick();
  assert.equal(JSON.parse(last().get('context')).version_a_id,'5');
  click('csmsCimfBack'); assert.equal(get('csmsCimfHome').hidden,false); assert.equal(get('csmsCimfResult').hidden,true);
  // Ask box: a suggestion and a typed question go to the server's guard ("typed"); the fixed answer is shown as is.
  delegate('csmsCimfSuggestions','[data-cimf-question]',{cimfQuestion:'Who approves a curriculum?'}); await tick();
  assert.equal(last().get('operation'),'typed'); assert.equal(last().get('question'),'Who approves a curriculum?');
  get('csmsCimfQuestion').value='approve this version'; get('csmsCimfAsk').listeners.submit({preventDefault(){}}); await tick();
  assert.equal(last().get('question'),'approve this version'); assert.match(get('csmsCimfCard').innerHTML,/I can only answer about this page\./);
  // The page's selection changes (also Reset): the panel reloads its chips and actions and leaves the card.
  const count=requests.length; version='10'; document['csms:context-changed'](); await tick();
  assert.equal(requests.length,count+1); assert.equal(last().get('operation'),'panel'); assert.equal(get('csmsCimfHome').hidden,false);
  // Shortcuts from pages map to the card that answers them (Prerequisite "AI Review" opens the subject's chain).
  let closed=0; get('detailsModal').querySelector=selector=>selector==='.modal-header [data-modal-close]'?{click(){closed++;}}:null;
  document.click({target:{closest:selector=>selector==='[data-cimf-subject]'?{dataset:{cimfSubject:'77'}}:null}}); await tick(); await tick();
  assert.equal(closed,1); assert.equal(last().get('action'),'chain'); assert.equal(JSON.parse(last().get('context')).subject_id,undefined,'subject_id is not a Builder field');
  // A failed request: one clear message with the error style, no raw error; the next request clears it.
  failWith='CIMF could not complete this request. Existing CSMS functions remain available.';
  click('csmsCimfBack'); delegate('csmsCimfActions','[data-cimf-action]',{cimfAction:'readiness'}); await tick();
  assert.equal(get('csmsCimfStatus').textContent,failWith); assert.equal(get('csmsCimfStatus').classList.contains('is-error'),true);
  failWith=null; delegate('csmsCimfActions','[data-cimf-action]',{cimfAction:'readiness'}); await tick();
  assert.equal(get('csmsCimfStatus').classList.contains('is-error'),false);
  click('csmsCimfClose'); assert.equal(panel.hidden,true); assert.equal(get('csmsCimfLauncher').focused,true);
  console.log('PASS: CIMF panel: chips, page actions, result card (severity and source chips, escaped text, Open links, tiles, Rule-based only notice, Copy, Regenerate, Compare with), ask box, context reload, page shortcut, error style.');
})().catch(error=>{console.error(error);process.exitCode=1;});
