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
