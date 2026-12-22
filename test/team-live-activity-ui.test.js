import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentTeamActivity, renderTeamLiveActivity } from '../src/features/teams/team-live-activity.js';
const at='2026-12-22T06:00:00Z';
const event=(id,agentId,kind,status)=>({id,agentId,kind,status,at,raw:'SECRET',command:'SECRET'});
const run={status:'running',requestId:'r1',members:[{id:'a',name:'Lead',provider:'codex'},{id:'b',name:'Worker',provider:'gemini'}],liveActivity:{requestId:'r1',events:[event('1','a','read','started'),event('1','a','read','completed'),event('2','b','command','started'),event('3','b','raw-secret','started')]}};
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
 assert.match(markup,/class="team-live-history" data-exchanges="live:r1"\s*>/);
 const recent=markup.split('class="team-live-recent"')[1];
 assert.equal((recent.match(/class="team-live-entry"/g)||[]).length,2);
 assert.match(recent,/src\/file4\.js/);
 assert.match(recent,/datetime="2026-12-22T06:00:04.000Z"/);
 assert.doesNotMatch(markup,/PRIVATE_RAW|secret.env/);
 const open=renderTeamLiveActivity(current,{esc:String,badge:()=>'',expanded:new Set(['live:r1','live:r1:e4'])});
 assert.match(open,/data-exchanges="live:r1" open/);
 assert.match(open,/data-exchanges="live:r1:e4" open/);
});
