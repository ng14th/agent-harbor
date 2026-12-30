import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionModelOverride } from '../apps/admin/src/features/teams/team-session-models.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import { getSessionMembers, renderSessionMemberRoster, readSessionMemberSettings, bindSessionMemberRoster } from '../apps/admin/src/features/teams/team-session-members.js';

const catalog = { agents: [{ id: 'one', name: 'Leader', provider: 'codex' }, { id: 'two', name: '<Worker>', provider: 'gemini', accessMode: 'ask-leader' }, { id: 'three', name: 'Third' }] };
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const configuration = { agentIds: ['one', 'two'], leaderId: 'one', members: [{ id: 'one', timeoutSeconds: 90, accessMode: 'default' }, { id: 'two', timeoutSeconds: 120, accessMode: 'full-access' }] };

test('session roster shows saved timeout, options and protected leader; running roster excludes other catalog agents', () => {
  setLanguage('en');
  const members = getSessionMembers({ ...configuration, configurationLocked: true }, catalog);
  assert.deepEqual(members.map(member => [member.id, member.timeoutSeconds]), [['one', 90], ['two', 120]]);
  assert.deepEqual(getSessionMembers(configuration, catalog).map(member => member.id), ['one', 'two', 'three']);
  const changedLeader = getSessionMembers({ ...configuration, members: [{ id: 'one', accessMode: 'full-access' }, { id: 'two', accessMode: 'default' }] }, { ...catalog, leaderId: 'two' });
  assert.equal(changedLeader.find(member => member.id === 'one').accessMode, 'default', 'former leader must not inherit the forced Full Access permission');
  const html = renderSessionMemberRoster({ members, initial: new Set(configuration.agentIds), leaderId: 'one', fixedLeader: 'one', editing: true, locked: true, esc, badge: () => '', providerNames: {} });
  assert.match(html, /Session members/);
  assert.match(html, /Timeout \(seconds\)/);
  assert.match(html, /session-member-provider-tile/);
  assert.match(html, /session-leader-label/);
  assert.match(html, /session-member-timeout-help"><summary aria-label="Timeout per agent turn in seconds/);
  assert.match(html, /id="session-member-timeout-0-hint" class="session-member-timeout-tooltip" role="tooltip"/);
  assert.match(html, /<label for="session-member-timeout-0"><svg/);
  assert.match(html, /id="session-member-timeout-0" type="number"[^>]+aria-describedby="session-member-timeout-0-hint"/);
  assert.match(html, /data-session-member-timeout value="90"/);
  assert.match(html, /data-session-member-timeout value="120"/);
  assert.match(html, /&lt;Worker&gt;/);
  assert.match(html, /name="sessionAgent" value="one" checked disabled/);
  assert.match(html, /data-session-member-editing="true"/);
  assert.match(html, /data-session-member-leader[^>]*>Leader<\/span>/);
  assert.doesNotMatch(html,/data-session-member-leader[^>]*><svg/);
  assert.match(html, /session-member-model-field[^>]*><span class="session-member-field-caption"><svg/);
  assert.match(html, /session-member-effort-field[^>]*><span class="session-member-field-caption"><svg/);
  assert.doesNotMatch(html, /value="three"/);
  assert.equal((html.match(/role="radiogroup"/g)||[]).length,2);
  assert.equal((html.match(/role="radio"/g)||[]).length,6);
  assert.match(html,/data-session-member-access-choice="full-access" aria-checked="true" tabindex="-1" disabled/);
  assert.doesNotMatch(html,/<select data-session-member-access/);
  assert.match(html,/Default<\/button>/);assert.match(html,/Full Access<\/button>/);assert.match(html,/Ask Leader<\/button>/);
  const created = renderSessionMemberRoster({ members: catalog.agents, initial: new Set(['one', 'two']), leaderId: 'one', fixedLeader: 'one', editing: false, locked: false, esc, badge: () => '', providerNames: {} });
  assert.match(created, /role="switch" class="session-switch"/);
  assert.match(created, /data-session-member-timeout value="1800" disabled/);
  assert.match(created, /data-session-member-access data-worker-access="ask-leader" value="ask-leader"/);
  assert.doesNotMatch(created,/data-session-member-access-choice/,'create keeps existing inherited policy');
});

function row(id, checked, seconds, mode) {
  const input = Object.assign(new EventTarget(), { value: id, checked, dataset:{sessionMemberEditing:'true'} });
  const timeout = Object.assign(new EventTarget(), { value: String(seconds) });
  const access = Object.assign(new EventTarget(), { value: mode, dataset: { workerAccess: mode } });
  const marker = { hidden: false };
  const nodes = { '[name="sessionAgent"]': input, '[data-session-member-timeout]': timeout, '[data-session-member-access]': access, '[data-session-member-leader]': marker };
  return { input, timeout, access, marker, querySelector: key => nodes[key] };
}

test('removal respects leader and min 2, selected settings only, validates integer bounds and restores worker policy', () => {
  const leader = row('one', true, 150, 'default'), worker = row('two', true, 90, 'ask-leader'), third = row('three', true, 75, 'full-access');
  const form = Object.assign(new EventTarget(), { querySelectorAll: () => [leader, worker, third] });
  bindSessionMemberRoster(form, { getLeader: () => 'one', syncLeader() {} });
  assert.equal(leader.input.disabled, true); assert.equal(leader.access.value, 'full-access'); assert.equal(leader.access.disabled, true);
  assert.equal(worker.input.disabled, false); assert.equal(worker.access.value, 'ask-leader');
  third.input.checked = !third.input.checked; third.input.dispatchEvent(new Event('change')); assert.equal(third.timeout.disabled, true); assert.equal(worker.input.disabled, true);
  assert.deepEqual(readSessionMemberSettings(form, 'one'), { one: { timeoutSeconds: 150, accessMode: 'full-access' }, two: { timeoutSeconds: 90, accessMode: 'ask-leader' } });
  for (const invalid of ['', '0', '1.5', '86401', 'NaN']) { worker.timeout.value = invalid; assert.equal(readSessionMemberSettings(form, 'one'), null); }
  worker.timeout.value = '86400'; assert.equal(readSessionMemberSettings(form, 'one').two.timeoutSeconds, 86400);
  third.input.checked = !third.input.checked; third.input.dispatchEvent(new Event('change')); assert.equal(third.timeout.disabled, false); assert.equal(readSessionMemberSettings(form, 'one').three.accessMode, 'full-access');
});


test('session model overrides use exact agent revision and fail closed during invalid or pending changes', () => {
  const model = { value:'default', options:[{value:'default',disabled:false},{value:'new-model',disabled:false}], matches:()=>false };
  const effort = { value:'high', options:[{value:'high',disabled:false},{value:'',disabled:false},{value:'medium',disabled:false}] };
  const row = { dataset:{initialModel:'default',initialEffort:'high',modelRevision:'agent-rev',modelState:'loading'}, querySelector:key=>key==='[data-session-member-model]'?model:effort };
  assert.deepEqual(sessionModelOverride(row), {}, 'unchanged snapshot never requires catalog');
  model.value='new-model';
  assert.equal(sessionModelOverride(row),null,'pending model change cannot submit');
  row.dataset.modelState='ready';effort.value='medium';
  assert.deepEqual(sessionModelOverride(row),{model:'new-model',effort:'medium',modelRevision:'agent-rev'});
  row.dataset.modelConnection='api';
  assert.equal(sessionModelOverride(row),null,'direct API cannot override effort');
  effort.value='';
  assert.deepEqual(sessionModelOverride(row),{model:'new-model',effort:null,modelRevision:'agent-rev'});
  for (const invalid of ['-bad', '.bad', '/bad', ':bad', 'bad model', 'a'.repeat(101)]) {
    model.value=invalid; model.matches=()=>true;
    assert.equal(sessionModelOverride(row),null, `invalid model name: ${invalid}`);
  }
  model.value='a/model-v1:beta.2';
  assert.deepEqual(sessionModelOverride(row),{model:'a/model-v1:beta.2',effort:null,modelRevision:'agent-rev'});
  row.dataset.modelRevision='';
  assert.equal(sessionModelOverride(row),null);
  assert.deepEqual(sessionModelOverride({querySelector:()=>null}),{},'readonly roster has no model overrides');
});

test('create roster puts leader first; saved sessions only expose editable controls with backend capability and revision',()=>{
  setLanguage('vi');
  const members=[{...catalog.agents[1],model:'worker-model',effort:'low',revision:'worker-rev'}, {...catalog.agents[0],model:'leader-model',effort:'high',revision:'leader-rev'}];
  const params={members,initial:new Set(['one','two']),leaderId:'one',fixedLeader:'one',esc,badge:()=>'',providerNames:{}};
  const html=renderSessionMemberRoster({...params,editing:false});
  assert.ok(html.indexOf('data-session-member="one"')<html.indexOf('data-session-member="two"'));
  assert.match(html,/data-model-revision="leader-rev"/);
  assert.match(html,/data-session-member-model disabled><option value="leader-model"/);
  assert.match(html,/data-session-member-effort disabled><option value="high"/);
  const edit=renderSessionMemberRoster({...params,editing:true});
  assert.doesNotMatch(edit,/data-session-member-model|data-session-member-effort/);
  assert.match(edit,/<input value="leader-model" readonly title="leader-model">/);
});


test('changing a legacy derived leader moves the existing card first without dropping settings or focus', () => {
  const before = row('one',true,180,'default'), after = row('two',true,90,'ask-leader'), third = row('three',true,75,'full-access');
  for (const member of [before,after,third]) member.input.dataset = {}; // create roster, not edit
  const children = [before,after,third], ownerDocument = { activeElement: after.timeout };
  let refocused = false;
  after.timeout.focus = ({preventScroll}) => { refocused = preventScroll; };
  const parentNode = { insertBefore(node,reference) { children.splice(children.indexOf(node),1); children.splice(children.indexOf(reference),0,node); } };
  for (const child of children) Object.assign(child,{parentNode,ownerDocument,contains: node=>node===child.timeout});
  const form = Object.assign(new EventTarget(),{querySelectorAll:()=>children,querySelector:()=>children[0]});
  let id='one';
  bindSessionMemberRoster(form,{getLeader:()=>id,syncLeader:()=>{if(!before.input.checked) id='two';}});
  assert.equal(children[0],before);
  before.input.checked=false; before.input.dispatchEvent(new Event('change'));
  assert.equal(children[0],after);
  assert.equal(after.timeout.value,'90');
  assert.equal(after.marker.hidden,false);
  assert.equal(before.marker.hidden,true);
  assert.equal(after.access.value,'full-access');
  assert.equal(refocused,true);
});


test('editable saved members use session-specific revisions and unsupported members remain explicit', () => {
  setLanguage('vi');
  const config={...configuration, members:[{id:'one',model:'saved-model',effort:'high',modelEditable:true,modelRevision:'saved-one'}, {id:'two',model:'api-fixed',connectionMode:'api',modelEditable:false,modelEditWarning:'API retains its conversation model'}]};
  const members=getSessionMembers(config,{...catalog,agents:catalog.agents.map(member=>({...member,revision:'library-'+member.id}))});
  assert.equal(members[0].savedSessionMember,true); assert.equal(members[2].savedSessionMember,false);
  const html=renderSessionMemberRoster({members,initial:new Set(['one','two']),leaderId:'one',fixedLeader:'one',editing:true,esc,badge:()=>'',providerNames:{}});
  const one=html.split('data-session-member="one"')[1].split('data-session-member="two"')[0];
  const two=html.split('data-session-member="two"')[1].split('data-session-member="three"')[0];
  const three=html.split('data-session-member="three"')[1];
  assert.match(one,/data-model-revision="saved-one"/);assert.match(one,/data-session-member-model disabled/);assert.match(one,/data-session-member-effort disabled/);
  assert.match(two,/readonly title="api-fixed"/);assert.match(two,/API retains its conversation model/);assert.doesNotMatch(two,/data-session-member-model/);
  assert.match(three,/data-model-revision="library-three"/);assert.match(three,/data-session-member-model/);
});

test('resumed sessions never silently reset an explicit effort',()=>{
 const model={value:'different',options:[{value:'different',disabled:false}],matches:()=>false}; const effort={value:'',options:[{value:'',disabled:true},{value:'high',disabled:false}]};
 const row={dataset:{initialModel:'saved',initialEffort:'high',modelRevision:'session-rev',modelState:'ready',modelRequiresExplicitEffort:'true'},querySelector:key=>key==='[data-session-member-model]'?model:effort};
 assert.equal(sessionModelOverride(row),null); effort.value='high'; assert.deepEqual(sessionModelOverride(row),{model:'different',effort:'high',modelRevision:'session-rev'});
});

test('edit-session permission radiogroup retains a single selection, keyboard navigation, membership and leader guards', () => {
  const make=(id,joined,mode)=>{
    const r=row(id,joined,180,mode), group={attributes:{},setAttribute(k,v){this.attributes[k]=v;}};
    const choices=['default','full-access','ask-leader'].map(value=>Object.assign(new EventTarget(),{dataset:{sessionMemberAccessChoice:value},attributes:{},setAttribute(k,v){this.attributes[k]=v;},focus(){this.focused=true;}}));
    const original=r.querySelector;
    r.querySelector=key=>key==='[data-session-member-access-group]'?group:original(key);
    r.querySelectorAll=key=>key==='[data-session-member-access-choice]'?choices:[];
    return {...r,group,choices};
  };
  const lead=make('one',true,'default'), worker=make('two',true,'ask-leader'), third=make('three',true,'default');
  const form=Object.assign(new EventTarget(),{querySelectorAll:()=>[lead,worker,third]});
  bindSessionMemberRoster(form,{getLeader:()=> 'one',syncLeader(){}});
  const [def,full,ask]=worker.choices;
  assert.deepEqual(lead.choices.map(x=>[x.attributes['aria-checked'],x.disabled,x.tabIndex]),[['false',true,-1],['true',true,-1],['false',true,-1]]);
  assert.equal(lead.group.attributes['aria-disabled'],'true');
  assert.deepEqual(worker.choices.map(x=>x.attributes['aria-checked']),['false','false','true']);
  full.dispatchEvent(new Event('click'));assert.equal(worker.access.value,'full-access');assert.equal(full.tabIndex,0);assert.equal(ask.tabIndex,-1);
  const press=(choice,key)=>{const e=Object.assign(new Event('keydown',{cancelable:true}),{key});choice.dispatchEvent(e);assert.equal(e.defaultPrevented,true);};
  press(full,'Home');assert.equal(worker.access.value,'default');assert.equal(def.focused,true);
  press(def,'ArrowLeft');assert.equal(worker.access.value,'ask-leader');assert.equal(ask.tabIndex,0);
  worker.input.checked=false;worker.input.dispatchEvent(new Event('change'));
  assert.ok(worker.choices.every(x=>x.disabled));assert.equal(worker.group.attributes['aria-disabled'],'true');
  full.dispatchEvent(new Event('click'));assert.equal(worker.access.value,'ask-leader');
  assert.equal(readSessionMemberSettings(form,'one').two,undefined);
  worker.input.checked=true;worker.input.dispatchEvent(new Event('change'));
  assert.ok(worker.choices.every(x=>!x.disabled));assert.equal(worker.access.value,'ask-leader');assert.equal(ask.attributes['aria-checked'],'true');
  lead.choices[0].dispatchEvent(new Event('click'));assert.equal(lead.access.value,'full-access');
  assert.equal(readSessionMemberSettings(form,'one').two.accessMode,'ask-leader');
});

test('new Admin roster has independent checks and uses configured default timeout, while edit retains snapshot',()=>{
  const members=[{id:'one',name:'Lead',timeoutSeconds:240},{id:'two',name:'Worker',timeoutSeconds:330}];
  const opts={members,initial:new Set(['one','two']),leaderId:'one',fixedLeader:'one',esc,badge:()=>'',providerNames:{}};
  const created=renderSessionMemberRoster({...opts,editing:false});
  assert.equal((created.match(/data-session-agent-probe="/g)||[]).length,2);assert.match(created,/data-session-agent-probe="one"[^>]*><svg[^>]*><path d="M3 12h3/);
  assert.match(created,/data-session-member-timeout value="240"/);assert.match(created,/data-session-member-timeout value="330"/);
  assert.doesNotMatch(renderSessionMemberRoster({...opts,editing:true}),/data-session-agent-probe="/);
});

test('unlocked repair roster never restores an agent absent from the current library',()=>{
 const repaired={...configuration,configurationLocked:false,requiresMemberConfiguration:true,leaderId:null};
 const available={agents:[catalog.agents[1],catalog.agents[2]],leaderId:null};
 const rows=getSessionMembers(repaired,available);
 assert.deepEqual(rows.map(row=>row.id),['two','three']);
 assert.equal(rows[0].savedSessionMember,true);
 assert.equal(rows[1].savedSessionMember,false);
});
