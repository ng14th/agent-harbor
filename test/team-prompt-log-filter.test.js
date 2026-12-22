import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptRequestGroups, promptEntryMatches, promptRequestKey } from '../src/features/teams/team-prompt-log.js';

const entries = [
  { id:'legacy-1', agentId:'leader', at:'2026-12-22T07:00:00Z' },
  { id:'a', requestId:'req-1', agentId:'leader', at:'2026-12-22T07:01:00Z' },
  { id:'b', requestId:'req-2', agentId:'worker', at:'2026-12-22T07:02:00Z' },
  { id:'c', requestId:'req-1', agentId:'worker', at:'2026-12-22T07:03:00Z' },
  { id:'d', requestId:'req-2', agentId:'helper', ownerId:'leader', at:'2026-12-22T07:04:00Z' },
  { id:'e', requestId:'legacy', agentId:'worker', at:'2026-12-22T07:05:00Z' },
  { id:'f', requestId:null, agentId:'leader', at:'2026-12-22T07:06:00Z' },
];

test('request choices use exact IDs in journal order; missing IDs are explicitly separate from real IDs', () => {
  const groups = promptRequestGroups(entries);
  assert.deepEqual(groups.map(group => [group.key,group.number,group.count,group.at]), [
    ['legacy',null,2,entries[0].at],
    ['request:req-1',1,2,entries[1].at],
    ['request:req-2',2,2,entries[2].at],
    ['request:legacy',3,1,entries[5].at],
  ]);
  assert.equal(promptRequestKey({requestId:'legacy'}),'request:legacy');
});

test('only exact request-linked context is shown; unlinked historical messages are not guessed', () => {
  const groups=promptRequestGroups(entries,{requestId:'req-2',taskPrompt:'Current exact prompt \n tomorrow',messages:[
    {kind:'task',agentId:'user',text:'old unlinked user task',at:entries[1].at},
    {kind:'task',agentId:'user',requestId:'req-1',text:'exact historical task'},
    {kind:'reply',agentId:'worker',requestId:'legacy',text:'not user content'},
  ]});
  assert.deepEqual(groups.map(group=>group.excerpt),['','exact historical task','','']);
  assert.equal(promptRequestGroups(entries,{messages:[{kind:'task',agentId:'user',requestId:'req-1',text:'🐶'.repeat(100)}]})[1].excerpt,'🐶'.repeat(70)+'…');
});

test('agent and request filters combine, retain owner helper rows, and can show no matches', () => {
  const ids=(agent,request)=>entries.filter(entry=>promptEntryMatches(entry,agent,request)).map(entry=>entry.id);
  assert.deepEqual(ids('',''),entries.map(row=>row.id));
  assert.deepEqual(ids('leader','request:req-2'),['d']);
  assert.deepEqual(ids('worker','request:req-1'),['c']);
  assert.deepEqual(ids('worker','legacy'),[]);
  assert.deepEqual(ids('leader','legacy'),['legacy-1','f']);
  assert.deepEqual(ids('worker','request:legacy'),['e']);
});
