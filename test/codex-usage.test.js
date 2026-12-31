import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';
import { createUsage } from '../server/modules/accounts/usage.js';
import { createCodexUsageReader } from '../server/modules/accounts/codex-usage.js';

const root = mkdtempSync('/tmp/tm-live-usage-'), bin = join(root, 'bin');
const savedPath = process.env.PATH, savedKey = process.env.OPENAI_API_KEY;
let store, accounts, account, home;
before(() => {
  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
const home=process.env.CODEX_HOME;
fs.writeFileSync(path.join(home,'fixture-pid'),String(process.pid));
let pending='';process.stdin.on('data',chunk=>{pending+=chunk.toString();const lines=pending.split('\\n');pending=lines.pop();for(const line of lines){const m=JSON.parse(line);
fs.appendFileSync(path.join(home,'requests.jsonl'),JSON.stringify({method:m.method,home,keyInherited:!!process.env.OPENAI_API_KEY})+'\\n');
let mode='';try{mode=fs.readFileSync(path.join(home,'fixture-mode'),'utf8');}catch{}
if(mode==='timeout')continue;
if(m.method==='initialize')console.log(JSON.stringify({id:m.id,result:{}}));
if(m.method==='account/rateLimits/read'){
 if(mode==='error'){console.log(JSON.stringify({id:m.id,error:{code:401,message:'NEVER_LEAK_SECRET'}}));continue;}
 const result={rateLimits:{primary:{usedPercent:36,windowDurationMins:300,resetsAt:Math.floor(Date.now()/1000)+3600},secondary:{usedPercent:15,windowDurationMins:10080,resetsAt:Math.floor(Date.now()/1000)+86400}}};
 const value=JSON.stringify({id:m.id,result})+'\\n';process.stdout.write(value.slice(0,12));setTimeout(()=>process.stdout.write(value.slice(12)),10);
}
if(m.method==='account/usage/read')setTimeout(()=>console.log(JSON.stringify(mode==='no-activity'?{id:m.id,error:{code:-32601,message:'Unsupported'}}:{id:m.id,result:{summary:{lifetimeTokens:1234567}}})),20);
}});
`, { mode: 0o700 });
  process.env.PATH = `${bin}:${savedPath}`; process.env.OPENAI_API_KEY = 'INHERITED_KEY_MUST_NOT_BE_USED';
  store = openStore(join(root, 'data')); accounts = createAccounts(store, join(root, 'data'), root);
  account = accounts.create({ name: 'Logged-in, no logs', provider: 'codex' }); home = accounts.configPath(account);
  writeFileSync(join(home, 'auth.json'), 'PRIVATE_AUTH_FIXTURE');
});
after(() => { store.db.close(); process.env.PATH = savedPath; if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey; rmSync(root, { recursive: true, force: true }); });

test('live quota and account tokens work without any session logs and use only the selected profile', async () => {
  const usage = createUsage(store, root, accounts);
  const data = (await usage(account.id, true))[0];
  assert.ok(!existsSync(join(home, 'sessions')));
  assert.deepEqual(data.windows.map(window => window.remainingPercent), [64, 85]);
  assert.deepEqual(data.windows.map(window => window.label), ['5 giờ', '7 ngày']);
  assert.equal(data.accountTokens.lifetimeTokens, 1234567); assert.equal(data.tokens, null);
  assert.equal(data.source, 'Quota trực tiếp từ Codex API'); assert.equal(data.quotaError, null);
  const requests = readFileSync(join(home, 'requests.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(requests.every(row => row.home === home && !row.keyInherited));
  assert.ok(requests.every(row => ['initialize', 'initialized', 'account/rateLimits/read', 'account/usage/read'].includes(row.method)));
  assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), 'PRIVATE_AUTH_FIXTURE');
  const count = requests.length;
  assert.equal((await usage())[3].accountId, account.id);
  assert.equal(readFileSync(join(home, 'requests.jsonl'), 'utf8').trim().split('\n').length, count);
});

test('a quota response remains usable when account token activity is unsupported', async () => {
  writeFileSync(join(home, 'fixture-mode'), 'no-activity');
  const data = await createCodexUsageReader(accounts)(account);
  assert.equal(data.windows[0].remainingPercent, 64); assert.equal(data.accountTokens, null);
});

test('refresh errors show a safe reason and retain dated data only for the same login generation', async () => {
  writeFileSync(join(home, 'fixture-mode'), '');
  const usage = createUsage(store, root, accounts);
  const first = (await usage(account.id, true))[0];
  writeFileSync(join(home, 'fixture-mode'), 'error');
  const fallback = (await usage(account.id, true))[0];
  assert.deepEqual(fallback.windows, first.windows); assert.equal(fallback.observedAt, first.observedAt);
  assert.match(fallback.quotaError, /Không đọc được quota/); assert.ok(!JSON.stringify(fallback).includes('NEVER_LEAK_SECRET'));
  assert.match((await usage()).find(row => row.accountId === account.id).quotaError, /Không đọc được quota/);
  store.set(`usageSince:${account.id}`, Date.now());
  const changed = (await usage(account.id, true))[0];
  assert.deepEqual(changed.windows, []); assert.equal(changed.accountTokens, undefined);
});

test('a stalled quota process times out and is terminated without running a model', async () => {
  writeFileSync(join(home, 'fixture-mode'), 'timeout');
  await assert.rejects(createCodexUsageReader(accounts, 300)(account), /chưa trả quota/);
  const pid = Number(readFileSync(join(home, 'fixture-pid'), 'utf8'));
  await delay(50); assert.throws(() => process.kill(pid, 0));
});

test('Codex scans share work per login and retry failures without showing prior login data', async () => {
  const profile = accounts.create({ name: 'Scanned logs', provider: 'codex' });
  const folder = join(accounts.configPath(profile), 'sessions'), log = join(folder, 'sample.jsonl');
  mkdirSync(folder);
  writeFileSync(log, '');
  let scans = 0;
  const usage = createUsage(store, root, accounts, async files => {
    assert.deepEqual(files, [log]);
    if (++scans === 2) throw new Error('Token scan queue full');
    return { tokens: { at: 100, total: { total_tokens: 25 } } };
  });
  const results = await Promise.all(Array.from({ length: 10 }, () => usage(profile.id)));
  assert.equal(scans, 1);
  assert.ok(results.every(([row]) => row.tokens.total_tokens === 25));
  store.set('usageSince:' + profile.id, 101);
  const [failed] = await usage(profile.id);
  assert.equal(failed.tokens, null);
  assert.match(failed.quotaError, /nhật ký Codex/);
  const [retried] = await usage(profile.id);
  assert.equal(retried.tokens, null);
  assert.equal(retried.quotaError, null);
  await usage(profile.id);
  assert.equal(scans, 3);
});
