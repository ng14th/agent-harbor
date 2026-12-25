import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptRequestGroups, promptEntryMatches, promptRequestKey, promptLeaderBadge } from '../apps/admin/src/features/teams/team-prompt-log.js';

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
  assert.deepEqual(groups.map(group=>group.excerpt),['','exact historical task','Current exact prompt tomorrow','']);
  assert.equal(promptRequestGroups(entries,{messages:[{kind:'task',agentId:'user',requestId:'req-1',text:'🐶'.repeat(200)}]})[1].excerpt,'🐶'.repeat(180)+'…');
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

test('original request snapshots win over enriched task/continuation text and retain full multiline content', () => {
  const original='Actual <script> literal request\nSecond line with a long tail '+ '🐶'.repeat(230);
  const run={id:'req-1',requestId:'req-2',taskPrompt:'Current user task snapshot',messages:[
    {kind:'task',agentId:'user',text:'Old first user task without IDs'},
    {kind:'task',agentId:'user',requestId:'req-1',text:'Enriched prompt: attachment references'},
    {kind:'task',agentId:'user',requestId:'req-1',requestContinuation:true,text:'Do not use continuation as request label'},
    {kind:'assignment',agentId:'leader',requestId:'legacy',text:'Generated instruction'},
    {kind:'reply',agentId:'user',requestId:'legacy',text:'Not task'},
  ],harness:{requests:[
    {id:'req-1',prompt:'Enriched prompt after steer',userText:original,startedAt:'2026-12-22T06:59:00Z'},
    {id:'req-2',prompt:'Exact historical harness request'},
  ]}};
  const groups=promptRequestGroups(entries,run), by=id=>groups.find(row=>row.requestId===id);
  assert.equal(by('req-1').text,original);
  assert.equal(by('req-1').at,'2026-12-22T06:59:00Z');
  assert.ok(by('req-1').excerpt.startsWith('Actual <script> literal request Second line'));
  assert.ok(by('req-1').excerpt.endsWith('…'));
  assert.equal(by('req-2').text,'Exact historical harness request');
  assert.equal(by('legacy').text,'');
  assert.equal(by(null).text,'');
  assert.equal(promptRequestGroups(entries,{id:'req-1',messages:[{kind:'task',agentId:'user',text:'Original initial request'}]})[1].text,'Original initial request');
});

test('continuation messages never replace the originating request and unlinked text cannot fill unrelated entries', () => {
  const groups=promptRequestGroups(entries,{messages:[
    {kind:'task',agentId:'user',requestId:'req-2',text:'Original request'},
    {kind:'task',agentId:'user',requestId:'req-2',requestContinuation:true,text:'Continuation marker'},
    {kind:'task',agentId:'user',requestId:'legacy',requestContinuation:true,text:'Only continuation available'},
    {kind:'task',agentId:'worker',requestId:'req-1',text:'Generated task'},
  ]});
  assert.deepEqual(groups.map(group=>group.text),['','','Original request','']);
});


test('leader badge is based on historical prompt role, not agent identity or helper ownership',()=>{
 assert.match(promptLeaderBadge({role:'leader',agentId:'former-worker'}),/<span class="prompt-log-leader">Leader<\/span>/);
 for(const role of ['worker','leader-helper',undefined]) assert.equal(promptLeaderBadge({role,agentId:'current-leader',ownerId:'current-leader'}),'');
});


test('response source requires exact ID, request and agent; never guesses via owner or adjacent entries', async()=>{
 const {responseEntryMatches,responseText,responseExcerpt}=await import('../apps/admin/src/features/teams/team-response-link.js');
 const target={id:'log-a',agentId:'a',requestId:'r1'}, entry={...target,responseAvailable:true,response:'<script>literal</script>'};
 assert.equal(responseEntryMatches(entry,target),true);
 for(const wrong of [{...entry,id:'other'},{...entry,agentId:'helper',ownerId:'a'},{...entry,requestId:'r2'},{...entry,requestId:null}]) assert.equal(responseEntryMatches(wrong,target),false);
 assert.equal(responseText(entry),'<script>literal</script>');
 assert.equal(responseText({...entry,responseAvailable:false}),null);
 assert.equal(responseText({...entry,response:null}),null);
 assert.equal(responseExcerpt('one\n  two 🐶🐶',9),'one two 🐶…');
});
