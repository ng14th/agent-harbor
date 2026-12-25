import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderedTeamAgents, filterTeamAgents } from '../apps/admin/src/features/teams/team-agent-filter.js';
const agents = [
  { id:'a',name:'Worker one',provider:'codex' },
  { id:'b',name:'Đức Leader',provider:'gemini' },
  { id:'c',name:'Worker two',provider:'claude' },
  { id:'d',name:'Đức Worker',provider:'gemini' },
];
test('selected leader is first, other cards retain their order, catalog unchanged', () => {
  assert.deepEqual(orderedTeamAgents(agents, 'b').map(a=>a.id), ['b','a','c','d']);
  assert.deepEqual(orderedTeamAgents(agents,'c').map(a=>a.id), ['c','a','b','d']);
  assert.deepEqual(orderedTeamAgents(agents,null).map(a=>a.id), ['a','b','c','d']);
  assert.deepEqual(agents.map(a=>a.id), ['a','b','c','d']);
});
test('name search ignores accents and case, type filter combines with search and only shows matching leaders', () => {
  assert.deepEqual(filterTeamAgents(agents,'b','DUC','gemini').map(a=>a.id),['b','d']);
  assert.deepEqual(filterTeamAgents(agents,'b','worker','claude').map(a=>a.id),['c']);
  assert.deepEqual(filterTeamAgents(agents,'b','missing','all'),[]);
  assert.deepEqual(filterTeamAgents(agents,'b','','all').map(a=>a.id),['b','a','c','d']);
});
