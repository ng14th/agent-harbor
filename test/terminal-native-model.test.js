import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTerminals } from '../server/modules/terminals/terminals.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'harbor-model-input-')), activityFile = join(root, 'activity.json'), stateFile = join(root, 'state.json'), logFile = join(root, 'calls.jsonl');
  const row = { id: 'fixture', name: 'Fixture', kind: 'agent', provider: 'codex', cwd: root, accountId: 'account' };
  const state = { screen: '\n\n────────\n\x1b[1m›\x1b[0m \x1b[2mSummarize recent commits\x1b[0m\n────────\nGPT model', cursor: '2\t3', programState: '', confirm: true };
  const save = () => writeFileSync(stateFile, JSON.stringify(state)); save();
  const activity = value => writeFileSync(activityFile, JSON.stringify({ ready: true, busy: false, ...value })); activity({});
  const values = new Map([['terminalLifecycle', { fixture: { phase: 'running', activityFile, lastActiveAt: Date.now() } }]]);
  const store = { get: key => values.get(key), set: (key, value) => values.set(key, value), terminals: { reviewSessions: () => [], agentIds: () => [{ id: row.id }], list: () => [row] } };
  const fake = [
    '#!' + process.execPath,
    "const fs=require('node:fs'),path=require('node:path'),root=__dirname,a=process.argv.slice(2);",
    String.raw`fs.appendFileSync(path.join(root,'calls.jsonl'),JSON.stringify(a)+'\n');`,
    "const state=JSON.parse(fs.readFileSync(path.join(root,'state.json'),'utf8'));",
    String.raw`if(a.includes('list-panes')){if(!state.stopped)process.stdout.write('fixture\t101\tcodex\t0\t1\t42\t/tmp\t'+state.programState+'\t\n');}`,
    String.raw`else if(a.includes('display-message'))process.stdout.write(state.cursor+'\n'+state.screen+'\n');`,
    String.raw`else if(a.includes('capture-pane')){let confirmation='';try{if(state.confirm)confirmation='\nModel changed to '+fs.readFileSync(path.join(root,'model'),'utf8');}catch{}process.stdout.write('› stale history draft\n'+confirmation+'\n'+state.screen);}`,
    String.raw`else if(a.includes('send-keys')&&a.includes('-l')){const command=a.at(-1),model=command.match(/^\/model (\S+)/)?.[1];if(model)fs.writeFileSync(path.join(root,'model'),model);}`,
  ].join('\n');
  writeFileSync(join(root, 'tmux'), fake, { mode: 0o700 });
  const previousPath = process.env.PATH; process.env.PATH = root + ':' + previousPath;
  t.after(() => { process.env.PATH = previousPath; rmSync(root, { recursive: true, force: true }); });
  const terminals = createTerminals(store, root, { get: () => ({ connectionMode: 'cli' }) });
  const calls = () => { try { return readFileSync(logFile, 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };
  return { terminals, state, save, activity, calls, values };
}

test('native model changes use the active styled composer and confirm the CLI before returning', async t => {
  const f = fixture(t);
  assert.equal(f.terminals.modelAvailability('fixture').available, true, 'arbitrary CLI suggestions and leading blank rows are accepted');
  await f.terminals.applyModelSelection('fixture', { model: 'fast', effort: 'low' });
  const sends = f.calls().filter(args => args.includes('send-keys'));
  assert.equal(sends.length, 2);
  assert.equal(sends[0].at(-1), '/model fast --reasoning=low');
  assert.equal(sends[1].at(-1), 'Enter');
  assert.equal(f.terminals.activity('fixture').busy, false);
});

test('native model changes preserve real drafts and cannot use stale prompt lines or unknown readiness', async t => {
  const f = fixture(t), choice = { model: 'fast', effort: 'low' };
  f.state.screen = '\n\n────────\n› Ask Codex to do anything\n────────'; f.save();
  assert.match(f.terminals.modelAvailability('fixture').unavailableReason, /nội dung chưa gửi/);
  await assert.rejects(f.terminals.applyModelSelection('fixture', choice), error => error.status === 409 && /nội dung chưa gửi/.test(error.message));
  f.state.screen = '────────\n› keep this draft\n  › \n────────'; f.state.cursor = '4\t2'; f.save();
  await assert.rejects(f.terminals.applyModelSelection('fixture', choice), error => error.status === 409 && /nội dung chưa gửi/.test(error.message));
  f.state.screen = '────────\n› keep this draft\n  ────────\n  › \n────────'; f.state.cursor = '4\t3'; f.save();
  await assert.rejects(f.terminals.applyModelSelection('fixture', choice), error => error.status === 409 && /nội dung chưa gửi/.test(error.message));
  f.state.screen = '› stale prompt\nWork in progress'; f.state.cursor = '2\t1'; f.save();
  assert.match(f.terminals.modelAvailability('fixture').unavailableReason, /CLI chưa sẵn sàng/);
  await assert.rejects(f.terminals.applyModelSelection('fixture', choice), { status: 409 });
  f.activity({ ready: false });
  assert.match(f.terminals.modelAvailability('fixture').unavailableReason, /CLI chưa sẵn sàng/);
  f.activity({ busy: true });
  assert.match(f.terminals.modelAvailability('fixture').unavailableReason, /hoàn tất lượt hiện tại/);
  f.activity({}); f.state.programState = 'blocked'; f.save();
  assert.match(f.terminals.modelAvailability('fixture').unavailableReason, /hoàn tất lượt hiện tại/);
  assert.equal(f.calls().filter(args => args.includes('send-keys')).length, 0, 'no control keys erase or submit the draft');
});

test('hibernated model settings can be stored without sending commands to a sleeping CLI', async t => {
  const f = fixture(t);
  f.values.get('terminalLifecycle').fixture.phase = 'hibernated';
  f.state.stopped = true; f.save();
  assert.equal(f.terminals.modelAvailability('fixture').available, true);
  await f.terminals.applyModelSelection('fixture', { model: 'fast', effort: 'low' });
  assert.equal(f.calls().filter(args => args.includes('send-keys')).length, 0);
});
