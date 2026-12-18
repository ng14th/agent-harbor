import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminals } from '../server/modules/terminals/terminals.js';
import { nativeSubagentsSupported, terminalSubagentLaunch, createTerminalSubagentOptions, validateTerminalSubagents } from '../server/modules/terminals/terminal-subagents.js';
import { writeActivity } from '../server/modules/terminals/terminal-activity.js';
import { hibernateAfter } from '../server/modules/terminals/terminal-lifecycle.js';

test('native provider options apply subagent-only settings without changing the primary model or effort', () => {
  const settings = { maxConcurrent: 5, model: 'chosen', effort: 'high' };
  assert.deepEqual(terminalSubagentLaunch('codex', true, settings).args, ['-c', 'agents.enabled=true', '-c', 'agents.max_concurrent_threads_per_session=5', '-c', 'agents.default_subagent_model="chosen"', '-c', 'agents.default_subagent_reasoning_effort="high"']);
  const claude = terminalSubagentLaunch('claude', true, settings);
  assert.equal(claude.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS, '5');
  assert.equal(claude.env.CLAUDE_CODE_SUBAGENT_MODEL, 'chosen');
  assert.equal(claude.env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE, '1');
  assert.equal(claude.env.CLAUDE_CODE_SUBAGENT_EFFORT, 'high');
  assert.equal(JSON.parse(claude.args[1])['harbor-helper'].effort, 'high');
  assert.equal(claude.env.CLAUDE_CODE_EFFORT_LEVEL, undefined);
  assert.ok(!claude.args.includes('--model') && !claude.args.includes('--effort'));
  assert.deepEqual(terminalSubagentLaunch('claude', false, settings), { args: [], env: {} });
  const automatic = terminalSubagentLaunch('codex', true).args.join(' ');
  assert.ok(!automatic.includes('default_subagent_model') && !automatic.includes('default_subagent_reasoning_effort'));
  assert.equal(nativeSubagentsSupported({ provider: 'gemini' }), false);
  assert.equal(nativeSubagentsSupported({ provider: 'codex', connectionMode: 'api' }), false);
  assert.throws(() => terminalSubagentLaunch('gemini', true), /CLI/);
});

test('terminal catalog reads Claude model-specific metadata and rejects unsupported model/effort pairs', async t => {
  const path = mkdtempSync('/tmp/harbor-terminal-models-'), command = join(path, 'claude');
  t.after(() => rmSync(path, { recursive: true, force: true }));
  writeFileSync(command, `#!${process.execPath}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);console.log(JSON.stringify({type:'control_response',response:{request_id:m.request_id,subtype:'success',response:{models:[{value:'sonnet',supportsEffort:true,supportedEffortLevels:['high']},{value:'haiku'}]}}}));});`, { mode: 0o700 });
  const accounts = { get: () => ({ id: 'account', provider: 'claude' }), configPath: () => path, cliCommand: () => command, environment: () => ({ unset: [], values: {} }) };
  const options = await createTerminalSubagentOptions(accounts, path)('account');
  assert.equal(options.supported, true); assert.deepEqual(options.models.map(model => [model.id, model.efforts]), [['sonnet', ['high']], ['haiku', []]]);
  await assert.rejects(validateTerminalSubagents({ enabled: true, settings: { model: 'haiku', effort: 'high' } }, options), /không được/);
  assert.deepEqual(await validateTerminalSubagents({ enabled: true, settings: { model: 'sonnet', effort: 'high' } }, options), { maxConcurrent: 3, model: 'sonnet', effort: 'high' });
});

test('saved terminal settings defer active CLI changes, survive service reload and apply to exact conversation resume', async () => {
  const directory = mkdtempSync('/tmp/harbor-terminal-subagents-'), store = openStore(directory), trace = join(directory, 'trace.json');
  const script = join(directory, 'fixture.cjs');
  writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(trace)},JSON.stringify({args:process.argv.slice(2),limit:process.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS}));console.log('ready');setInterval(()=>{},1000);`);
  const profile = join(directory, 'profile'); mkdirSync(profile); writeFileSync(join(profile, 'settings.json'), '{"model":"primary","effortLevel":"low"}');
  const accounts = { get: () => ({ id: 'account', provider: 'claude' }), cliCommand: () => process.execPath, configPath: () => profile, args: () => [script], environment: () => ({ unset: [], values: {} }) };
  let clock = Date.now(), terminals = createTerminals(store, directory, accounts, { now: () => clock });
  try {
    const settings = { maxConcurrent: 4, model: 'sonnet', effort: 'high' };
    const session = terminals.create({ name: 'Native', provider: 'claude', accountId: 'account', cwd: directory, subagentsEnabled: true, subagentSettings: settings });
    const waitFor = async condition => { for (let i = 0; i < 100; i++) { if (condition()) return; await delay(25); } assert.fail('Fixture did not become ready'); };
    await waitFor(() => { try { return JSON.parse(readFileSync(trace)).limit === '4'; } catch { return false; } });
    const first = terminals.subagentConfiguration(session.id), pid = terminals.list()[0].pid;
    assert.deepEqual(first.settings, settings); assert.equal(first.revision, first.appliedRevision);
    const next = terminals.setSubagents(session.id, { enabled: true, settings: { maxConcurrent: 2, model: null, effort: null }, revision: first.revision });
    assert.equal(next.deferred, true); assert.equal(terminals.list()[0].pid, pid);
    assert.throws(() => terminals.setSubagents(session.id, { enabled: false, revision: first.revision }), { status: 409 });
    assert.throws(() => terminals.setSubagents(session.id, { enabled: false, revision: next.revision, extra: true }));
    terminals = createTerminals(store, directory, accounts, { now: () => clock });
    assert.deepEqual(terminals.subagentConfiguration(session.id).settings, next.settings);
    const activityFile = store.get('terminalLifecycle')[session.id].activityFile, conversation = '11111111-2222-4333-8444-555555555555';
    writeActivity(activityFile, { busy: false, hasConversation: true, sessionId: conversation });
    terminals.sweepIdle(); clock += hibernateAfter; terminals.sweepIdle();
    assert.equal(terminals.list()[0].status, 'hibernated');
    terminals.resume(session.id);
    await waitFor(() => JSON.parse(readFileSync(trace)).limit === '2');
    const launch = JSON.parse(readFileSync(trace));
    assert.ok(launch.args.includes('--resume') && launch.args.includes(conversation));
    assert.equal(launch.args.includes('--model'), false);
    const applied = terminals.subagentConfiguration(session.id); assert.equal(applied.appliedRevision, applied.revision);
    assert.equal(readFileSync(join(profile, 'settings.json'), 'utf8'), '{"model":"primary","effortLevel":"low"}');
  } finally { for (const session of terminals.list()) terminals.remove(session.id); store.db.close(); rmSync(directory, { recursive: true, force: true }); }
});
