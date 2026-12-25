import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../apps/admin/src/app/i18n.js';
import { currentTeamActivity, renderTeamLiveActivity } from '../apps/admin/src/features/teams/team-live-activity.js';
const at='2026-12-22T06:00:00Z';
const event=(id,agentId,kind,status)=>({id,agentId,kind,status,at,raw:'SECRET',command:'SECRET'});
const run={cwd:'/Users/mac-dev05/project/terminal-monitor',status:'running',requestId:'r1',members:[{id:'a',name:'Lead',provider:'codex'},{id:'b',name:'Worker',provider:'gemini'}],liveActivity:{requestId:'r1',events:[event('1','a','read','started'),event('1','a','read','completed'),event('2','b','command','started'),event('3','b','raw-secret','started')]}};
test('provider activity displays safe current events and coalesces lifecycle IDs, no raw text',()=>{
 assert.deepEqual(currentTeamActivity(run).map(e=>[e.id,e.status]),[['1','completed'],['2','started']]);
 const markup=renderTeamLiveActivity(run,{esc:String,badge:()=>''});
 assert.match(markup,/Lead/);assert.match(markup,/Worker/);assert.match(markup,/data-state="completed"/);assert.doesNotMatch(markup,/SECRET|raw-secret/);
 assert.deepEqual(currentTeamActivity({...run,status:'idle'}),[]);
 assert.deepEqual(currentTeamActivity({...run,requestId:'r2'}),[]);
 assert.equal(renderTeamLiveActivity({...run,liveActivity:undefined},{esc:String,badge:()=>''}),'');
});

test('two most recent activities stay visible, with expandable older list and actual event detail',()=>{
 const events=Array.from({length:5},(_,i)=>({...event('e'+i,'a','read','completed'),at:new Date(Date.parse(at)+i*1000).toISOString(),startedAt:at,endedAt:new Date(Date.parse(at)+i*1000).toISOString(),detail:{paths:['src/file'+i+'.js','../secret.env'],tool:'Read',exitCode:0,durationMs:i*1000,output:'PRIVATE_RAW'}}));
 const current={...run,liveActivity:{requestId:'r1',events}};
 const markup=renderTeamLiveActivity(current,{esc:String,badge:()=>''});
 assert.match(markup,/class="team-live-history" data-exchanges="live:r1:agent:a"\s*>/);
 const recent=markup.split('class="team-live-recent"')[1];
 assert.equal((recent.match(/data-live-compact/g)||[]).length,2);
 assert.match(recent,/src\/file4\.js/);
 assert.match(recent,/datetime="2026-12-22T06:00:04.000Z"/);
 assert.doesNotMatch(markup,/PRIVATE_RAW|secret.env/);
 const open=renderTeamLiveActivity(current,{esc:String,badge:()=>'',expanded:new Set(['live:r1:agent:a','live:r1:e4'])});
 assert.match(open,/data-exchanges="live:r1:agent:a" open/);
 assert.match(open,/data-exchanges="live:r1:e4" open/);
});

test('each agent has an independent collapse group and exact escaped CLI command preview',()=>{
 const events=['a','b'].flatMap(agentId=>Array.from({length:4},(_,i)=>({...event(agentId+i,agentId,'command','completed'),at:new Date(Date.parse(at)+i*1000).toISOString(),detail:{command:i===0?'curl -H "Authorization: Bearer fakecred" https://example.test':agentId==='a'?'ls -la /Users/mac-dev05/project/terminal-monitor':'printf "<hello>"',output:'PRIVATE_OUTPUT'}})));
 const value={...run,liveActivity:{requestId:'r1',events}};
 const markup=renderTeamLiveActivity(value,{esc:v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),badge:()=>'',expanded:new Set(['live:r1:agent:a'])});
 assert.match(markup,/data-live-agent="a"[^]*data-exchanges="live:r1:agent:a" open/);
 assert.match(markup,/data-live-agent="b"[^]*data-exchanges="live:r1:agent:b"\s*>/);
 assert.equal((markup.match(/class="team-live-recent"/g)||[]).length,2);
 assert.match(markup,/ls -la \/Users\/mac-dev05\/project\/terminal-monitor/);
 assert.match(markup,/class="team-live-preview">printf/);assert.doesNotMatch(markup,/&lt;hello&gt;/);
 assert.doesNotMatch(markup,/fakecred|PRIVATE_OUTPUT|<hello>/);
});


test('collapsed agents retain actual execution instead of later generic processing, with safe exact detail and no updated field',()=>{
 const events=[
   {...event('cmd','a','command','completed'),detail:{command:"/bin/zsh -lc 'rtk proxy node studio/kitten.mjs .venv/lib/python*/site-packages/imageio_ffmpeg/binaries/ffmpeg-*'",commandName:'rtk proxy node',tool:'commandExecution',exitCode:0}},
   {...event('skill','a','read','completed'),detail:{skillName:'video-creator',toolName:'Read',paths:['skills/video-creator/SKILL.md']}},
   {...event('tool','a','tool','completed'),detail:{tool:'collabAgentToolCall'}},
   {...event('message','a','processing','started'),detail:{tool:'agentMessage',command:'echo not-real-command'}},
   {...event('bad','b','command','started'),detail:{commandHidden:true,commandName:'curl',toolName:'SECRET_KEY',skillName:'credential',command:'curl -H "Authorization: bearer fakecred"'}},
 ];
 const html=renderTeamLiveActivity({...run,liveActivity:{requestId:'r1',events}},{esc:v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),badge:()=>''});
 const recent=html.split('class="team-live-recent"')[1].split('</ul>')[0].match(/<li[^>]+data-live-compact[^>]*>[^]*?<\/li>/g).join('');
 assert.match(recent,/rtk proxy node studio\/kitten\.mjs/);assert.match(recent,/video-creator/);
 assert.doesNotMatch(recent,/not-real-command|collabAgentToolCall/);
 assert.doesNotMatch(html,/agentMessage|not-real-command|fakecred|SECRET_KEY|credential|Cập nhật|Updated/);
 assert.match(html,/class="team-live-preview">curl/);
 assert.match(html,/live:r1:message/);assert.match(html,/live:r1:tool/);
});


test('skill and rule evidence rows are distinct; only validated observed evidence is labeled read or invoked',()=>{
 setLanguage('vi');
 const events=[
  {...event('read-rule','a','read','completed'),detail:{ruleName:'AGENTS.md',ruleEvidence:'read',paths:['AGENTS.md']}},
  {...event('read-skill','a','read','started'),detail:{skillName:'video-creator',skillEvidence:'read'}},
  {...event('invoked','a','tool','completed'),detail:{skillName:'video-creator',skillEvidence:'invoked'}},
  {...event('failed','a','tool','failed'),detail:{skillName:'video-creator',skillEvidence:'invoked'}},
  {...event('recorded','b','read','completed'),detail:{skillName:'legacy-skill'}},
  {...event('unsafe','b','tool','completed'),detail:{ruleName:'/outside/.env',ruleEvidence:'read',skillName:'SECRET_TOKEN',skillEvidence:'invoked'}},
 ];
 const current={...run,liveActivity:{requestId:'r1',events}};
 const html=renderTeamLiveActivity(current,{esc:String,badge:()=>''});
 const statuses=currentTeamActivity(current).map(e=>e.detail);
 assert.equal(statuses[0].ruleName,'AGENTS.md');assert.equal(statuses[0].ruleEvidence,'read');
 assert.equal(statuses[4].skillEvidence,undefined);assert.equal(statuses[5].ruleName,undefined);assert.equal(statuses[5].skillName,undefined);
 assert.match(html,/Skill áp dụng/);assert.match(html,/Rule áp dụng/);
 assert.match(html,/AGENTS\.md<\/code> <span class="team-live-resource-evidence">\(Đã đọc\)/);
 assert.match(html,/video-creator<\/code> <span class="team-live-resource-evidence">\(Đang đọc\)/);
 assert.match(html,/video-creator<\/code> <span class="team-live-resource-evidence">\(Đã gọi\)/);
 assert.match(html,/video-creator<\/code> <span class="team-live-resource-evidence">\(Gọi không thành công\)/);
 assert.match(html,/legacy-skill<\/code> <span class="team-live-resource-evidence">\(Được ghi nhận\)/);
 assert.doesNotMatch(html,/SECRET_TOKEN|outside\/.env|Skill: <code>/);
 assert.ok(html.indexOf('Lệnh CLI')<html.indexOf('Skill áp dụng')&&html.indexOf('Skill áp dụng')<html.indexOf('Rule áp dụng')&&html.indexOf('Rule áp dụng')<html.indexOf('team-live-timing'));
});


test('processing fallback lists only same-agent completed evidence from the current request, dedupes and ignores pending or legacy',()=>{
 setLanguage('vi');
 const events=[
  {...event('read','a','read','completed'),detail:{skillName:'video-creator',skillEvidence:'read',ruleName:'AGENTS.md',ruleEvidence:'read'}},
  {...event('repeat','a','tool','completed'),detail:{skillName:'video-creator',skillEvidence:'invoked'}},
  {...event('pending','a','read','started'),detail:{ruleName:'CLAUDE.md',ruleEvidence:'read'}},
  {...event('legacy','a','read','completed'),detail:{skillName:'legacy-skill'}},
  {...event('other','b','read','completed'),detail:{ruleName:'GEMINI.md',ruleEvidence:'read'}},
  event('processing','a','processing','started'),
 ];
 const value={...run,liveActivity:{requestId:'r1',events}};
 const html=renderTeamLiveActivity(value,{esc:String,badge:()=>''});
 const processing=html.split('data-exchanges="live:r1:processing"')[1].split('</li>')[0];
 assert.match(processing,/video-creator<\/code> <span class="team-live-resource-evidence">\(Đã gọi trong yêu cầu\)/);
 assert.match(processing,/AGENTS\.md<\/code> <span class="team-live-resource-evidence">\(Đã đọc trong yêu cầu\)/);
 assert.equal((processing.match(/video-creator/g)||[]).length,1);
 assert.doesNotMatch(processing,/CLAUDE\.md|GEMINI\.md|legacy-skill/);
 assert.equal(renderTeamLiveActivity({...value,requestId:'another'},{esc:String,badge:()=>''}),'');
});

test('command-derived evidence cannot be attributed to a different legacy resource label',()=>{
 const item={...event('legacy','a','command','completed'),detail:{command:'cat skills/actual/SKILL.md',skillName:'legacy-name'}};
 const [row]=currentTeamActivity({...run,liveActivity:{requestId:'r1',events:[item]}});
 assert.equal(row.detail.skillName,'legacy-name');
 assert.equal(row.detail.skillEvidence,undefined);
 const other={...item,detail:{command:'cat rules/build.md',ruleName:'rules/legacy.md'}};
 const [rule]=currentTeamActivity({...run,liveActivity:{requestId:'r1',events:[other]}});
 assert.equal(rule.detail.ruleName,'rules/legacy.md');
 assert.equal(rule.detail.ruleEvidence,undefined);
});


test('realtime response events carry only exact current-request metadata, never raw response preview',()=>{
 const events=[
  {...event('valid','a','response','completed'),detail:{promptLogId:'prompt-a',responseRequestId:'r1',response:'SECRET_RESPONSE'}},
  {...event('wrong-request','a','response','completed'),detail:{promptLogId:'prompt-b',responseRequestId:'r0'}},
  {...event('wrong-kind','a','command','completed'),detail:{promptLogId:'prompt-c',responseRequestId:'r1'}},
  {...event('not-finished','b','response','started'),detail:{promptLogId:'prompt-d',responseRequestId:'r1'}},
 ];
 const value={...run,liveActivity:{requestId:'r1',events}};
 const html=renderTeamLiveActivity(value,{esc:String,badge:()=>''});
 assert.match(html,/data-response-log-id="prompt-a" data-response-agent-id="a" data-response-request-id="r1"/);
 assert.doesNotMatch(html,/prompt-b|prompt-c|prompt-d|SECRET_RESPONSE/);
 assert.equal((html.match(/class="text-button team-live-response-source"/g)||[]).length,1);
});


test('RTK badge and count come from validated actual command labels, not skill or rule assumptions',()=>{
 const events=[
 {...event('rtk','a','command','completed'),detail:{commandHidden:true,commandName:'rtk proxy node'}},
 {...event('non-rtk','a','command','completed'),detail:{commandName:'git status'}},
 {...event('bad','b','processing','completed'),detail:{commandName:'rtk fake-value'}},
 ];
 const html=renderTeamLiveActivity({...run,liveActivity:{requestId:'r1',events}},{esc:String,badge:()=>''});
 assert.match(html,/RTK · 1/);assert.match(html,/class="team-live-preview">rtk proxy node/);
 assert.doesNotMatch(html,/RTK · 2|RTK\.md|fake-value/);
});
