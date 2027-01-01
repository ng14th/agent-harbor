import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPromptDecoder } from '../server/modules/terminals/prompt-decoder.js';
import { terminalPayload } from '../apps/admin/src/features/terminals/terminal-input.js';
import { terminalErrorMessage } from '../apps/admin/src/features/terminals/terminal-interaction.js';

test('bracketed prompts keep multiline boundaries across every input split and discard oversized input', () => {
  const value = 'Xin chào\nDòng thứ hai 😀', frame = terminalPayload(value, true);
  for (let split = 0; split <= frame.length; split++) {
    const prompts = [];
    const decode = createPromptDecoder({ submit: value => prompts.push(value), echo() {}, interrupt() {}, end() {} });
    decode(frame.slice(0, split)); decode(frame.slice(split)); assert.deepEqual(prompts, [value]);
  }
  const prompts = []; let interrupts = 0;
  const decode = createPromptDecoder({ submit: value => prompts.push(value), echo() {}, interrupt() { interrupts++; }, end() {} });
  decode('first\r\n'); decode('\x1b'); decode('h\x7fi\r'); decode('cancel\x03'); decode(terminalPayload('x'.repeat(32_001), true)); decode('valid\r');
  assert.equal(interrupts, 1); assert.deepEqual(prompts, ['first', 'i', 'valid']);
});

test('the actual API terminal makes one provider request for a multiline composer submission', async () => {
  const directory = mkdtempSync('/tmp/tm-api-terminal-'), keyFile = join(directory, 'key.json'), hook = join(directory, 'mock.mjs'), observed = join(directory, 'requests.jsonl');
  writeFileSync(keyFile, JSON.stringify({ provider: 'codex', apiKey: 'FIXTURE_ONLY_KEY' }), { mode: 0o600 });
  writeFileSync(hook, `import{appendFileSync}from'node:fs';globalThis.fetch=async(url,options)=>{appendFileSync(${JSON.stringify(observed)},JSON.stringify(JSON.parse(options.body))+'\\n');return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'TERMINAL_OK'}}]}));};`);
  const child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, resolve('server/modules/terminals/api-terminal.js'), 'codex', keyFile, 'fixture-model', directory], { cwd: directory, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.resume();
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
  try {
    const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => resolve(code)); });
    child.stdin.end(terminalPayload('first line\nsecond line', true)); assert.equal(await done, 0);
    const calls = readFileSync(observed, 'utf8').trim().split('\n').map(line => JSON.parse(line)); assert.equal(calls.length, 1);
    assert.equal(calls[0].messages.at(-1).content, 'first line\nsecond line'); assert.ok(output.includes('TERMINAL_OK')); assert.ok(!output.includes('FIXTURE_ONLY_KEY'));
  } finally { clearTimeout(timer); child.kill('SIGTERM'); rmSync(directory, { recursive: true, force: true }); }
});

test('direct API failures expose a visible error that Chat can read and leave the terminal idle', async () => {
  const directory = mkdtempSync('/tmp/tm-api-error-'), keyFile = join(directory, 'key.json'), hook = join(directory, 'mock.mjs'), activityFile = join(directory, 'activity.json');
  writeFileSync(keyFile, JSON.stringify({ provider: 'codex', apiKey: 'FIXTURE_ONLY_KEY' }), { mode: 0o600 });
  writeFileSync(hook, "globalThis.fetch=async()=>new Response(JSON.stringify({error:{message:'MODEL_LIMIT_REACHED'}}),{status:429});");
  const child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, resolve('server/modules/terminals/api-terminal.js'), 'codex', keyFile, 'fixture-model', directory], { cwd: directory, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HARBOR_TERMINAL_ACTIVITY: activityFile } });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.resume();
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
  try {
    const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    child.stdin.end(terminalPayload('Try a request', true));
    assert.equal(await done, 0);
    const lines = output.replaceAll('\r', '').split('\n');
    const failure = terminalErrorMessage({ buffer: { active: { baseY: 0, length: lines.length, getLine: row => ({ translateToString: () => lines[row] }) } } });
    assert.match(failure, /^API Error: .*HTTP 429/);
    assert.doesNotMatch(failure, /FIXTURE_ONLY_KEY|Bạn >/);
    assert.equal(JSON.parse(readFileSync(activityFile)).busy, false);
  } finally { clearTimeout(timer); child.kill('SIGTERM'); rmSync(directory, { recursive: true, force: true }); }
});

test('API terminal resume keeps the same conversation and does not replay a completed prompt', async () => {
  const directory = mkdtempSync('/tmp/tm-api-resume-'), keyFile = join(directory, 'key.json'), hook = join(directory, 'mock.mjs'), observed = join(directory, 'requests.jsonl');
  const id = '12345678-1234-4234-8234-123456789abc', activityFile = join(directory, 'activity.json');
  writeFileSync(keyFile, JSON.stringify({ provider: 'codex', apiKey: 'FIXTURE_ONLY_KEY' }), { mode: 0o600 });
  writeFileSync(hook, `import{appendFileSync}from'node:fs';globalThis.fetch=async(url,options)=>{appendFileSync(${JSON.stringify(observed)},JSON.stringify(JSON.parse(options.body))+'\\n');return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'SAVED_ANSWER'}}]}));};`);
  async function run(prompt) {
    const child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, resolve('server/modules/terminals/api-terminal.js'), 'codex', keyFile, 'fixture-model', directory], { cwd: directory, stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, HARBOR_API_SESSION_ID: id, HARBOR_TERMINAL_ACTIVITY: activityFile } });
    child.stderr.resume(); const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    try { const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); }); child.stdin.end(terminalPayload(prompt)); assert.equal(await done, 0); }
    finally { clearTimeout(timer); child.kill('SIGTERM'); }
  }
  try {
    await run('first prompt'); await run('second prompt');
    const requests = readFileSync(observed, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].messages.slice(1).map(message => message.content), ['first prompt', 'SAVED_ANSWER', 'second prompt']);
    assert.equal(JSON.parse(readFileSync(activityFile)).busy, false);
    assert.equal(JSON.parse(readFileSync(activityFile)).sessionId, id);
    assert.equal(JSON.parse(readFileSync(activityFile)).ready, true);
    assert.equal(JSON.parse(readFileSync(activityFile)).controlSupported, true);
    assert.deepEqual(JSON.parse(readFileSync(activityFile)).completedTurns.map(turn => turn.response), ['SAVED_ANSWER', 'SAVED_ANSWER']);
    assert.equal(JSON.parse(readFileSync(join(directory, 'api-sessions', id + '.json'))).history.length, 4);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});


test('standalone direct API terminal obtains selected rule text via scoped resource references', async () => {
  const directory = realpathSync(mkdtempSync('/tmp/tm-api-rules-'));
  const cwd = join(directory, 'workspace'), library = join(directory, 'team-rules');
  mkdirSync(cwd); mkdirSync(library);
  const rule = join(library, 'style.md'), keyFile = join(directory, 'key.json'), hook = join(directory, 'mock.mjs'), observed = join(directory, 'requests.jsonl');
  writeFileSync(rule,'SELECTED_STYLE_RULE');
  writeFileSync(join(library,'credentials.md'),'PRIVATE_SOURCE_SECRET');
  writeFileSync(keyFile, JSON.stringify({ provider: 'codex', apiKey: 'FIXTURE_ONLY_KEY' }), { mode: 0o600 });
  writeFileSync(hook, `import {appendFileSync} from 'node:fs';let n=0;globalThis.fetch=async(url,options)=>{appendFileSync(${JSON.stringify(observed)},JSON.stringify(JSON.parse(options.body))+'\\n');return new Response(JSON.stringify({choices:[{message:++n===1?{role:'assistant',content:null,tool_calls:[{id:'rule',type:'function',function:{name:'read_file',arguments:JSON.stringify({path:'rule-0:style.md'})}}]}:{role:'assistant',content:'TERMINAL_RULE_OK'}}]}));};`);
  const child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, resolve('server/modules/terminals/api-terminal.js'), 'codex', keyFile, 'fixture-model', directory], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: {...process.env,HARBOR_API_RESOURCE_LIBRARIES:JSON.stringify([library]),HARBOR_API_SHARED_RESOURCES:'[]'} });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.resume();
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
  try {
    const done = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => resolve(code)); });
    child.stdin.end(terminalPayload('Follow the selected rules', true));
    assert.equal(await done, 0);
    const requests = readFileSync(observed,'utf8').trim().split('\n').map(line=>JSON.parse(line));
    assert.equal(requests.length,2);
    assert.ok(requests[0].messages[0].content.includes('rule-0:style.md'));
    assert.ok(!requests[0].messages[0].content.includes(library));
    assert.ok(requests[1].messages.some(message=>message.role==='tool' && message.content==='SELECTED_STYLE_RULE'));
    assert.doesNotMatch(JSON.stringify(requests),/PRIVATE_SOURCE_SECRET|FIXTURE_ONLY_KEY|credentials\.md/);
    assert.match(output,/TERMINAL_RULE_OK/);
  } finally { clearTimeout(timer); child.kill('SIGTERM'); rmSync(directory, { recursive: true, force: true }); }
});
