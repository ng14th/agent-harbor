import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createAccounts } from '../server/modules/accounts/accounts.js';
import { createUsage } from '../server/modules/accounts/usage.js';
import { createAntigravityUsageReader } from '../server/modules/accounts/antigravity-usage.js';
import { createMonitor } from '../server/index.js';
import { createServer } from 'node:net';

function fixture(t) {
  const root = mkdtempSync('/tmp/harbor-agy-usage-'), command = join(root, 'agy');
  const store = openStore(join(root, 'data')), accounts = createAccounts(store, join(root, 'data'), root);
  const account = accounts.create({ name: 'Private quota', provider: 'gemini' }), home = accounts.configPath(account);
  writeFileSync(command, `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),home=process.env.HOME;
fs.appendFileSync(path.join(home,'requests.jsonl'),JSON.stringify({pid:process.pid,home,args:process.argv.slice(2),keyInherited:!!process.env.GEMINI_API_KEY,fileStorage:process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE})+'\\n');
const mode=fs.existsSync(path.join(home,'mode'))?fs.readFileSync(path.join(home,'mode'),'utf8'):'';
if(mode==='timeout'){setInterval(()=>{},1000);return;}
if(mode==='error'){console.error('access_token=PRIVATE_FIXTURE_SECRET');process.exit(1);}
if(mode==='invalid'){console.log('access_token=PRIVATE_FIXTURE_SECRET');process.exit(0);}
console.log(fs.readFileSync(path.join(home,'quota.json'),'utf8'));
`, { mode: 0o700 });
  accounts.cliCommand = () => command;
  const snapshot = { status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: .725, reset_time: '2099-12-26T14:23:04Z' }, { window: 'weekly', remaining_fraction: 0, reset_time: '2020-01-01T00:00:00Z' }] },
    { name: 'Claude and GPT models', buckets: [{ window: '5h', remaining_fraction: 1 }, { window: 'weekly', remaining_fraction: .9 }, { window: '5h', remaining_fraction: null }] },
  ] } }, usage: { total_tokens: 0 } };
  writeFileSync(join(home, 'quota.json'), JSON.stringify(snapshot));
  t.after(() => { store.db.close(); rmSync(root, { recursive: true, force: true }); });
  return { root, store, accounts, account, home, snapshot, read: createAntigravityUsageReader(accounts), requests: () => readFileSync(join(home, 'requests.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) };
}

test('Antigravity reads every model group from the selected profile without running a model or inventing token totals', async t => {
  const f = fixture(t), previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'INHERITED_KEY_MUST_NOT_BE_USED';
  let data;
  try { data = await f.read(f.account); }
  finally { if (previous === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = previous; }
  assert.deepEqual(data.windows.map(row => [row.group, row.label, row.remainingPercent]), [
    ['Gemini Models', '5 giờ', 72.5], ['Gemini Models', '7 ngày', 0], ['Claude and GPT models', '5 giờ', 100], ['Claude and GPT models', '7 ngày', 90],
  ]);
  assert.equal(data.windows[0].resetAt, '2099-12-26T14:23:04.000Z'); assert.equal(data.windows[1].expired, true); assert.equal(data.windows[2].resetAt, null);
  assert.equal(data.tokens, null); assert.equal(data.source, 'Quota trực tiếp từ Antigravity CLI'); assert.ok(Number.isFinite(Date.parse(data.observedAt)));
  assert.deepEqual(f.requests().map(row => [row.args, row.home, row.keyInherited, row.fileStorage]), [[['usage', '--json'], f.home, false, '1']]);
});

test('quota refreshes deduplicate, isolate accounts and retain safe prior data only for the same login generation', async t => {
  const f = fixture(t), usage = createUsage(f.store, f.root, f.accounts);
  const [first, duplicate] = await Promise.all([usage(f.account.id, true), usage(f.account.id, true)]);
  assert.deepEqual(first, duplicate); assert.equal(f.requests().length, 1);
  const count = f.requests().length;
  assert.deepEqual((await usage(f.account.id))[0].windows, first[0].windows); assert.equal(f.requests().length, count);
  const other = f.accounts.create({ name: 'Other profile', provider: 'gemini' });
  const otherHome = f.accounts.configPath(other), otherData = structuredClone(f.snapshot);
  otherData.command.data.groups[0].buckets[0].remaining_fraction = .2;
  writeFileSync(join(otherHome, 'quota.json'), JSON.stringify(otherData));
  assert.equal((await usage(other.id, true))[0].windows[0].remainingPercent, 20);
  assert.equal((await usage(f.account.id))[0].windows[0].remainingPercent, 72.5);
  writeFileSync(join(f.home, 'mode'), 'error');
  const failed = (await usage(f.account.id, true))[0];
  assert.deepEqual(failed.windows, first[0].windows); assert.equal(failed.observedAt, first[0].observedAt);
  assert.match(failed.quotaError, /Không đọc được quota Antigravity/); assert.ok(!JSON.stringify(failed).includes('PRIVATE_FIXTURE_SECRET'));
  f.store.set('usageSince:' + f.account.id, Date.now());
  assert.deepEqual((await usage(f.account.id, true))[0].windows, []);
});

test('missing, malformed and failed quota responses stay unknown and never expose CLI output', async t => {
  const f = fixture(t);
  for (const mode of ['invalid', 'error']) {
    writeFileSync(join(f.home, 'mode'), mode);
    await assert.rejects(f.read(f.account), error => /Không đọc được quota Antigravity/.test(error.message) && !error.message.includes('PRIVATE_FIXTURE_SECRET'));
  }
  writeFileSync(join(f.home, 'mode'), '');
  writeFileSync(join(f.home, 'quota.json'), JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [] } } }));
  await assert.rejects(f.read(f.account), /Không đọc được quota Antigravity/);
  const count = f.requests().length;
  await assert.rejects(f.read({ ...f.account, authMode: 'api-key' }), /không áp dụng API key/);
  await assert.rejects(f.read({ ...f.account, connectionMode: 'api' }), /không áp dụng API key/);
  assert.equal(f.requests().length, count, 'API profiles must not query another CLI sign-in');
});

test('a stalled quota process is terminated at the timeout', async t => {
  const f = fixture(t); writeFileSync(join(f.home, 'mode'), 'timeout');
  await assert.rejects(createAntigravityUsageReader(f.accounts, 300)(f.account), /Không đọc được quota Antigravity/);
  const pid = f.requests().at(-1).pid; assert.throws(() => process.kill(pid, 0));
});

test('an Antigravity terminal queries live quota before status line data arrives and then follows its active model', async t => {
  const root = mkdtempSync('/tmp/harbor-agy-terminal-');
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  const monitor = await createMonitor({ port, dataDir: root, usageHome: root, noVite: true });
  await new Promise(resolve => monitor.server.listen(port, '127.0.0.1', resolve));
  t.after(async () => { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); rmSync(root, { recursive: true, force: true }); });
  const account = monitor.accounts.create({ name: 'Terminal quota', provider: 'gemini' });
  const command = join(root, 'agy-quota');
  writeFileSync(command, `#!${process.execPath}
console.log(JSON.stringify({status:'SUCCESS',command:{name:'usage',data:{groups:[{name:'Gemini Models',buckets:[{window:'5h',remaining_fraction:.8}]}]}}}));`, { mode: 0o700 });
  monitor.accounts.cliCommand = () => command;
  const selection = monitor.accounts.modelSelection(account);
  monitor.accounts.setModelSelection(account, { model: 'gemini-4-neon-high', effort: 'high' }, selection.revision);
  const session = monitor.terminals.create({ name: 'Quota', provider: 'gemini', accountId: account.id, cwd: root }, 'agent', { command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] });
  const origin = `http://127.0.0.1:${port}`, cookie = 'tm_session=' + monitor.store.login().token;
  const read = async () => {
    const response = await fetch(`${origin}/api/sessions/${session.id}/usage`, { headers: { Origin: origin, Cookie: cookie, Connection: 'close' } });
    assert.equal(response.status, 200); return response.json();
  };
  const first = await read();
  assert.equal(first.windows[0].remainingPercent, 80); assert.equal(first.model, 'gemini-4-neon-high');
  monitor.terminals.activity = () => ({ usage: { model: 'claude-opus-5-5-high', windows: [{ group: 'Claude and GPT models', label: '5 giờ', remainingPercent: 25 }] } });
  const active = await read();
  assert.equal(active.windows[0].remainingPercent, 25); assert.equal(active.model, 'claude-opus-5-5-high');
});
