import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const installer = fileURLToPath(new URL('../install.sh', import.meta.url));
const supported = ['darwin', 'linux'].includes(process.platform);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'harbor-bootstrap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'Test Home'), bin = join(root, 'programs');
  mkdirSync(home); mkdirSync(bin);
  const trace = join(root, 'calls.jsonl');
  const stub = (name, source) => writeFileSync(join(bin, name), '#!' + process.execPath + '\n' + source, { mode: 0o700 });
  const record = "const fs=require('node:fs');const args=process.argv.slice(2);fs.appendFileSync(process.env.TRACE,JSON.stringify([require('node:path').basename(process.argv[1]), ...args])+'\\n');";
  stub('id', "console.log('501');");
  stub('uname', "console.log('Linux');");
  stub('tmux', 'process.exit(80);');
  stub('git', record + "if(args[0]!=='clone')process.exit(81);const p=args.at(-1);fs.mkdirSync(p+'/bin',{recursive:true});fs.writeFileSync(p+'/bin/agent-harbor.js','#!/usr/bin/env node\\n',{mode:0o700});");
  stub('npm', record + "if(args.join(' ')!=='ci'||process.env.FAIL_NPM)process.exit(82);");
  stub('node', record + "if(args[0]==='-e')process.exit(0);if(!args[0].endsWith('/bin/agent-harbor.js')||args.slice(1).join(' ')!=='install --no-start')process.exit(83);");
  const run = (extra={}) => spawnSync('/bin/bash', [installer], { cwd: root, encoding: 'utf8',
    env: { ...process.env, HOME: home, PATH: bin + ':/usr/bin:/bin', TRACE: trace, ...extra } });
  const logs = () => (existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').map(JSON.parse) : []);
  return { home, run, logs };
}

test('bootstrap links the user command and prepares the service without starting it', { skip: !supported }, t => {
  const { home, run, logs } = fixture(t);
  const response = run();
  assert.equal(response.status, 0, response.stderr);
  assert.match(response.stdout, /agent-harbor start 4333/);
  const expected = join(home, '.local/share/agent-harbor/checkout/bin/agent-harbor.js');
  assert.equal(readlinkSync(join(home, '.local/bin/agent-harbor')), expected);
  const calls = logs().filter(([,arg])=>arg!=='-e');
  assert.deepEqual(calls.map(([tool])=>tool), ['git','npm','node']);
  assert.ok(calls[0].includes('https://github.com/ng14th/agent-harbor.git'));
  assert.deepEqual(calls.at(-1), ['node',expected,'install','--no-start']);
  assert.match(run().stderr, /already exists/);
  assert.equal(logs().filter(([tool])=>tool==='git').length,1);
});

test('failed npm ci publishes no launcher or partial checkout and keeps existing app data', { skip: !supported }, t => {
  const { home, run, logs } = fixture(t);
  const state = join(home, '.local/share/terminal-monitor');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'keep'), 'original');
  assert.notEqual(run({ FAIL_NPM:'1' }).status, 0);
  assert.equal(readFileSync(join(state, 'keep'), 'utf8'), 'original');
  assert.deepEqual(readdirSync(join(home,'.local/share')), ['terminal-monitor']);
  assert.equal(existsSync(join(home,'.local/bin/agent-harbor')),false);
  assert.equal(logs().some(([tool,arg])=>tool==='node'&&arg!=='-e'),false);
});

test('bootstrap does not replace a pre-existing command', { skip: !supported }, t => {
  const { home, run, logs } = fixture(t);
  const bin=join(home,'.local/bin');
  mkdirSync(bin,{recursive:true});
  const launcher=join(bin,'agent-harbor');
  writeFileSync(launcher,'existing');
  assert.match(run().stderr,/command already exists/);
  assert.equal(readFileSync(launcher,'utf8'),'existing');
  assert.equal(logs().some(([tool])=>tool==='git'),false);
});
