import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderTeamAgentCard, renderTeamAgentPaths, renderTeamAddAgentCard } from '../apps/admin/src/features/teams/team-agent-cards.js';
import { setLanguage } from '../apps/admin/src/app/i18n.js';

const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const agent = { id:'member-a', name:'<script>x</script>', path:'/tmp/team/a', provider:'codex', model:'gpt-6', effort:'high', accountName:'Account A', instructions:'<img src=x onerror=alert(1)>', accessMode:'ask-leader', sharedCodexPath:'/tmp/shared', personalSkillsPaths:['/tmp/local'] };
const opts = {esc, icon:name=>`<i>${name}</i>`, badge:name=>`<b>${name}</b>`, leaderId:'member-a', skillsPaths:['/tmp/skills'], providerNames:{codex:'Codex'}, sharedFields:{codex:'sharedCodexPath'}};
test('agent configuration card keeps the path beneath identity, permissions, actions, and one leader switch',()=>{
  setLanguage('en');
  const html=renderTeamAgentCard(agent,opts);
  assert.match(html,/data-agent-folder-id="member-a"/);
  assert.match(html,/&lt;script&gt;x&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script>|onerror/);
  assert.ok(html.indexOf('team-agent-path')>html.indexOf('team-agent-identity'));
  assert.match(html,/data-team-leader="member-a"[^>]*aria-checked="true"/);
  assert.match(html,/value="full-access"[^>]*checked disabled/);
  for(const key of ['data-edit-agent','data-edit-agent-skills','data-remove-team-agent','data-agent-readme'])assert.match(html,new RegExp(key+'="member-a"'));
  for(const [key,glyph] of [['data-edit-agent','info'],['data-edit-agent-skills','layers'],['data-remove-team-agent','trash']]) assert.match(html,new RegExp(key+'="member-a"[^>]*><i>'+glyph+'</i><span>[^<]+</span></button>'));
  assert.match(html,/Agent\.md \/ README/);
  assert.doesNotMatch(html,/data-agent-readme-device|data-agent-readme-host/);
  assert.match(html,/View fullscreen/);
  assert.ok(html.indexOf('team-agent-readme')>html.indexOf('agent-access-select'));
  const worker=renderTeamAgentCard({...agent,id:'member-b'},opts);
  assert.match(worker,/data-team-leader="member-b"[^>]*aria-checked="false"/);
  assert.match(worker,/value="ask-leader"[^>]*checked/);
  assert.doesNotMatch(worker,/value="ask-leader"[^>]*disabled/);
});
test('fullscreen readme editor uses the existing import and revision-scoped save wiring',()=>{
  const impl=readFileSync(new URL('../apps/admin/src/features/teams/team-agent-cards.js',import.meta.url),'utf8');
  const view=readFileSync(new URL('../apps/admin/src/features/teams/teams.js',import.meta.url),'utf8');
  const css=readFileSync(new URL('../apps/admin/src/features/teams/team-agent-cards.css',import.meta.url),'utf8');
  assert.match(impl,/renderAgentMarkdownImport\(icon\)/);
  assert.match(impl,/bindAgentMarkdownImport\(form/);
  assert.match(impl,/await save\(next, onProgress\)/);
  assert.match(impl,/\}, \{ progress: true, canSubmit:/);
  assert.match(view,/save: async \(instructions, onProgress\) => \{[\s\S]*?method: 'PUT', onProgress,/);
  assert.match(impl,/fields\.instructions !== instructions/);
  assert.match(view,/revision: agent\.revision, model: agent\.model, effort: agent\.effort, accessMode: agent\.accessMode, instructions/);
  assert.match(view,/import-markdown.*editingTeamId/);
  assert.match(css,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css,/@media\(max-width:820px\).*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css,/#modal:has\(\.team-agent-md-editor\).*width:100vw.*height:100dvh/);
});

test('path summaries preserve up to two entries and expose complete list by count above two',()=>{
 setLanguage('vi');
 const opts={esc,id:'list-a',label:'Skill chung'};
 assert.doesNotMatch(renderTeamAgentPaths(['/a','/b'],opts),/team-agent-path-count/);
 assert.match(renderTeamAgentPaths(['/a','/b'],opts),/\/a[^]*\/b/);
 const result=renderTeamAgentPaths(['/a','/b','/c/<img>'],opts);
 assert.match(result,/3 mục/);
 assert.match(result,/aria-expanded="false" aria-controls="list-a"/);
 assert.match(result,/\/a[^]*\/b[^]*\/c\/&lt;img&gt;/);
 assert.doesNotMatch(result,/<img>/);
 assert.match(renderTeamAgentPaths('/shared',opts),/\/shared/);
});

test('add team agent tile uses existing members dialog and respects the ordinary team limit',()=>{
 setLanguage('en');
 const options={icon:name=>`<i>${name}</i>`};
 assert.equal(renderTeamAddAgentCard(null,options),'');
 assert.equal(renderTeamAddAgentCard({members:Array(10).fill({})},options),'');
 assert.match(renderTeamAddAgentCard({members:[{},{}]},options),/data-add-team-agent[^]*Add agents[^]*Add agent accounts to the team/);
 assert.match(renderTeamAddAgentCard({profileLibrary:true,members:Array(10).fill({})},options),/data-add-team-agent/);
 const view=readFileSync(new URL('../apps/admin/src/features/teams/teams.js',import.meta.url),'utf8');
 assert.match(view,/if \(addCard\) addCard.onclick = addTeamMembers/);
});

test('team card groups account, model and effort on the left; personal, shared and provider directories on the right',()=>{
  setLanguage('vi');
  const html=renderTeamAgentCard(agent,opts);
  const left=html.match(/<dl class="team-agent-account-metadata">([\s\S]*?)<\/dl>/)[1];
  const right=html.match(/<dl class="team-agent-resource-metadata">([\s\S]*?)<\/dl>/)[1];
  assert.ok(left.indexOf('Tài khoản')<left.indexOf('Model')&&left.indexOf('Model')<left.indexOf('Effort'));
  assert.match(left,/<i>model<\/i><span>Model<\/span>/);
  assert.match(left,/<i>effort<\/i><span>Effort<\/span>/);
  assert.match(left,/class="team-agent-model" title="gpt-6">gpt-6/);
  assert.match(left,/class="team-agent-effort">high/);
  assert.ok(right.indexOf('Rules/skills riêng')<right.indexOf('Rules/skills chung')&&right.indexOf('Rules/skills chung')<right.indexOf('Codex dùng chung'));
  assert.match(right,/\/tmp\/local/);assert.match(right,/\/tmp\/skills/);assert.match(right,/\/tmp\/shared/);
});

test('team agent probe displays heartbeat and preserves independent busy/result states',()=>{
  const idle=renderTeamAgentCard(agent,opts);assert.match(idle,/data-team-agent-probe="member-a"[^>]*data-probe-tone="neutral"[^>]*><i>activity<\/i>/);
  const busy=renderTeamAgentCard(agent,{...opts,probeBusy:true});assert.match(busy,/data-team-agent-probe="member-a"[^>]*data-probe-tone="processing"[^>]*aria-busy="true"[^>]*disabled[^>]*><i>activity<\/i>/);
  const success=renderTeamAgentCard(agent,{...opts,probe:{status:'responded',verified:true}});assert.match(success,/data-team-agent-probe="member-a"[^>]*data-probe-tone="complete"/);
});
