import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, copyFileSync, cpSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { serviceArgs } from '../scripts/service-args.js';

const script = resolve('scripts/service-linux.js');

test('service arguments accept no-start for install and decimal TCP ports for start', () => {
  for (const value of ['1', '4333', '65535']) assert.deepEqual(serviceArgs(['start', value]), { command: 'start', port: Number(value) });
  assert.deepEqual(serviceArgs(['start']), { command: 'start' });
  assert.deepEqual(serviceArgs(['install', '--no-start']), { command: 'install', noStart: true });
  for (const value of ['', '0', '65536', '-1', '4.5', '4e3', '4333x', ' 4333', 'Infinity', '--no-start']) {
    assert.throws(() => serviceArgs(['start', value]), /Port must be/);
  }
  for (const args of [[], ['unknown'], ['install', '4333'], ['install', '--no-start', '4333'], ['restart', '--no-start'], ['restart', '4333'], ['start', '4333', 'extra']]) {
    assert.throws(() => serviceArgs(args), /Usage:/);
  }
});

for (const platform of ['darwin', 'linux']) test(`${platform} start saves the requested port and origin, and later starts preserve them`, () => {
  const home = mkdtempSync(join(tmpdir(), 'harbor-service-port-'));
  try {
    const app = join(home, 'app');
    for (const directory of ['scripts', 'bin', 'dist', 'shared']) mkdirSync(join(app, directory), { recursive: true });
    writeFileSync(join(app, 'package.json'), '{"type":"module","version":"1.0.0"}');
    copyFileSync(resolve('shared/app-version.js'), join(app, 'shared/app-version.js'));
    writeFileSync(join(app, 'dist/index.html'), 'fixture');
    for (const name of ['service.js', 'service-linux.js', 'service-args.js', 'update-service.js', 'uninstall-data.js']) copyFileSync(resolve('scripts', name), join(app, 'scripts', name));
    copyFileSync(resolve('bin/agent-harbor.js'), join(app, 'bin/agent-harbor.js'));
    for (const file of ['scripts/install-native.js', 'server/runtime/native-runtime.js', 'server/runtime/preview-frames.js']) {
      mkdirSync(join(app, file, '..'), { recursive: true });
      copyFileSync(resolve(file), join(app, file));
    }
    writeFileSync(join(app,'server/index.js'),'// fixture app entrypoint');
    const native = join(app, 'native-bin', `${platform}-${process.arch}`); mkdirSync(native, { recursive: true });
    for (const name of ['harbor-host', 'harbor-transport']) writeFileSync(join(native, name), 'fixture native runtime');
    const calls = join(home, 'service-calls');
    const bin = join(home, 'bin'); mkdirSync(bin);
    const fake = join(bin, platform === 'darwin' ? 'launchctl' : 'systemctl');
    writeFileSync(fake, `#!/bin/sh
if [ "$2" = show ]; then
cat <<EOT
FragmentPath=$HOME/.config/systemd/user/agent-harbor.service
WorkingDirectory=$HARBOR_TEST_APP
ExecStart={ path=$HARBOR_TEST_NODE ; argv[]=$HARBOR_TEST_NODE $HARBOR_TEST_APP/server/index.js ; }
ActiveState=active
MainPID=111
EOT
exit 0
fi
printf "%s\\n" "$*" >> "$HARBOR_TEST_CALLS"
`); chmodSync(fake, 0o755);
    const service = join(app, 'scripts', platform === 'darwin' ? 'service.js' : 'service-linux.js');
    const awaitRoot = realpathSync(app);
    const run = (...args) => {
      // Exercise Linux argument forwarding through the public CLI on either test host.
      const entry = platform === 'linux' && args[0] !== 'install' ? join(app, 'bin/agent-harbor.js') : service;
      const source = `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} }); process.argv = [process.execPath, ${JSON.stringify(entry)}, ...${JSON.stringify(args)}]; await import(${JSON.stringify(pathToFileURL(entry).href)});`;
      return spawnSync(process.execPath, ['--input-type=module', '-e', source], {
        env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, HARBOR_TEST_CALLS: calls, HARBOR_TEST_APP: awaitRoot, HARBOR_TEST_NODE: process.execPath }, encoding: 'utf8',
      });
    };
    const config = join(home, platform === 'darwin' ? 'Library/LaunchAgents/io.agentharbor.app.plist' : '.config/systemd/user/agent-harbor.service');
    let result = run('start', '4333');
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Run agent-harbor install first/);
    assert.equal(existsSync(calls), false);
    result = run('install');
    assert.equal(result.status, 0, result.stderr);
    const original = readFileSync(config, 'utf8');
    result = run('start', '4333');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /http:\/\/localhost:4333/);
    const updated = readFileSync(config, 'utf8');
    assert.equal(updated, original.replaceAll('4310', '4333'));
    if (platform === 'darwin') assert.match(readFileSync(calls, 'utf8'), /bootout [^\n]+\nbootstrap /);
    else assert.match(readFileSync(calls, 'utf8'), /--user daemon-reload\n--user restart agent-harbor\.service/);
    for (const args of [['stop'], ['start'], ['restart']]) {
      result = run(...args);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(config, 'utf8'), updated);
    }
    const beforeInvalid = readFileSync(calls, 'utf8');
    for (const args of [['start', '0'], ['start', '65536'], ['start', 'bad'], ['start', '4333', 'extra'], ['restart', '4333']]) {
      assert.notEqual(run(...args).status, 0);
      assert.equal(readFileSync(config, 'utf8'), updated);
      assert.equal(readFileSync(calls, 'utf8'), beforeInvalid);
    }
    result = run('start', '4444');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(config, 'utf8'), original.replaceAll('4310', '4444'));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('macOS installer uses loopback without consuming private VPN deployment settings', () => {
  const home = mkdtempSync(join(tmpdir(), 'harbor-service-'));
  try {
    const app = join(home, 'app');
    mkdirSync(join(app, 'scripts'), { recursive: true });
    mkdirSync(join(app, 'dist'));
    writeFileSync(join(app, 'dist/index.html'), 'fixture');
    for (const name of ['service.js', 'uninstall-data.js', 'service-args.js']) copyFileSync(resolve('scripts', name), join(app, 'scripts', name));
    writeFileSync(join(app, 'package.json'), '{"type":"module"}');
    const bin = join(home, 'bin'); mkdirSync(bin);
    const fake = join(bin, 'launchctl');
    writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HARBOR_TEST_CALLS"\n'); chmodSync(fake, 0o755);
    const data = join(home, '.local/share/terminal-monitor'); mkdirSync(data, { recursive: true });
    const deployment = join(data, 'deployment.json');
    const saved = '{"vpnAddress":"192.0.2.10"}\n';
    writeFileSync(deployment, saved);
    const calls = join(home, 'launchctl-calls');
    const source = `Object.defineProperty(process, 'platform', { value: 'darwin' }); process.argv[2] = 'install'; await import(${JSON.stringify(pathToFileURL(join(app, 'scripts/service.js')).href)});`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, HARBOR_TEST_CALLS: calls, VPN_ADDRESS: '192.0.2.10' }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const plist = readFileSync(join(home, 'Library/LaunchAgents/io.agentharbor.app.plist'), 'utf8');
    assert.match(plist, /<key>HOST<\/key><string>127\.0\.0\.1<\/string>/);
    assert.match(plist, /<key>PORT<\/key><string>4310<\/string>/);
    assert.match(plist, /<key>PUBLIC_ORIGIN<\/key><string>http:\/\/localhost:4310<\/string>/);
    assert.match(plist, /<key>ALLOWED_CLIENT_CIDRS<\/key><string>127\.0\.0\.1\/32,::1\/128<\/string>/);
    assert.ok(plist.includes(join(app, 'server/index.js')));
    assert.doesNotMatch(plist, /TLS_CERT_FILE|TLS_KEY_FILE|VPN_ONLY|LOCAL_PORT|192\.0\.2\.10/);
    assert.equal(readFileSync(deployment, 'utf8'), saved);
    assert.match(readFileSync(calls, 'utf8'), /bootstrap .*io\.agentharbor\.app\.plist/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('Linux user service stays on host loopback and uninstall removes app data only', () => {
  const home = mkdtempSync(join(tmpdir(), 'harbor-service-'));
  const bin = join(home, 'bin'); mkdirSync(bin);
  const calls = join(home, 'systemctl-calls');
  const fake = join(bin, 'systemctl');
  writeFileSync(fake, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HARBOR_TEST_CALLS"\n'); chmodSync(fake, 0o755);
  const data = join(home, '.local/share/terminal-monitor'); mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'keep.txt'), 'preserved');
  const profile = join(home, '.codex'); mkdirSync(profile);
  writeFileSync(join(profile, 'config.toml'), 'external profile');
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, HARBOR_TEST_CALLS: calls };
  const run = action => spawnSync(process.execPath, [script, action], { env, encoding: 'utf8' });
  try {
    assert.equal(run('install').status, 0);
    const unit = join(home, '.config/systemd/user/agent-harbor.service');
    const source = readFileSync(unit, 'utf8');
    assert.match(source, /Environment="HOST=127\.0\.0\.1"/);
    assert.match(source, /Environment="PORT=4310"/);
    assert.match(source, /WantedBy=default\.target/);
    assert.match(readFileSync(calls, 'utf8'), /--user enable --now agent-harbor\.service/);
    assert.equal(run('uninstall').status, 0);
    assert.equal(existsSync(unit), false);
    assert.equal(existsSync(data), false);
    assert.equal(readFileSync(join(profile, 'config.toml'), 'utf8'), 'external profile');
    assert.match(readFileSync(calls, 'utf8'), /--user disable --now agent-harbor\.service/);
    assert.equal(run('uninstall').status, 0);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

for (const platform of ['darwin', 'linux']) test(`${platform} no-start prepares a fresh install, preserves an existing one, and starts explicitly on 4333`, () => {
  const home = mkdtempSync(join(tmpdir(), 'harbor-service-deferred-'));
  try {
    const app = join(home, 'app space & 100%');
    for (const directory of ['scripts', 'bin', 'shared', 'server/runtime']) mkdirSync(join(app, directory), { recursive: true });
    writeFileSync(join(app, 'package.json'), '{"type":"module","version":"1.0.0"}');
    for (const file of ['scripts/service.js', 'scripts/service-linux.js', 'scripts/service-args.js', 'scripts/update-service.js', 'scripts/uninstall-data.js', 'bin/agent-harbor.js', 'shared/app-version.js', 'server/runtime/native-runtime.js', 'server/runtime/preview-frames.js']) {
      copyFileSync(resolve(file), join(app, file));
    }
    const prep = join(home, 'prepare-calls'), calls = join(home, 'service-calls');
    writeFileSync(join(app, 'scripts/install-native.js'), `
      import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
      import { join } from 'node:path';
      export function installNative({ root }) {
        appendFileSync(process.env.HARBOR_TEST_PREP, 'native\\n');
        const prefix = join(root, 'native-bin', process.platform + '-' + process.arch);
        mkdirSync(prefix, { recursive: true });
        for (const name of ['harbor-host', 'harbor-transport']) writeFileSync(join(prefix, name), 'fixture native runtime');
      }`);
    const bin = join(home, 'bin'); mkdirSync(bin);
    const manager = join(bin, platform === 'darwin' ? 'launchctl' : 'systemctl');
    writeFileSync(manager, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HARBOR_TEST_CALLS"\n', { mode: 0o755 });
    writeFileSync(join(bin, 'npm'), `#!/bin/sh
printf 'npm %s\\n' "$*" >> "$HARBOR_TEST_PREP"
case "$1" in
ci) mkdir -p node_modules/express ;;
run) mkdir -p dist; printf 'fixture build' > dist/index.html ;;
*) exit 1 ;;
esac
`, { mode: 0o755 });
    const platformHook = join(home, 'platform.mjs');
    writeFileSync(platformHook, `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });`);
    const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, HARBOR_TEST_PREP: prep, HARBOR_TEST_CALLS: calls,
      NODE_OPTIONS: `--import=${pathToFileURL(platformHook).href}` };
    const run = (root, ...args) => spawnSync(process.execPath, [join(root, 'bin/agent-harbor.js'), ...args], { env, encoding: 'utf8' });
    const config = join(home, platform === 'darwin' ? 'Library/LaunchAgents/io.agentharbor.app.plist' : '.config/systemd/user/agent-harbor.service');
    const prepare = run(app, 'install', '--no-start');
    assert.equal(prepare.status, 0, prepare.stderr);
    assert.match(prepare.stdout, /installed without starting/);
    assert.equal(existsSync(calls), false, 'preparation must not invoke the service manager');
    const originalPrep = readFileSync(prep, 'utf8');
    assert.equal(originalPrep, 'native\nnpm ci\nnpm run build\n');
    assert.equal(readFileSync(join(app, 'dist/index.html'), 'utf8'), 'fixture build');
    const prepared = readFileSync(config, 'utf8');
    assert.match(prepared, /localhost:4310/);
    if (platform === 'darwin') assert.match(prepared, /RunAtLoad<\/key><false\/><key>KeepAlive<\/key><false\/>/);
    else assert.match(prepared, /^# Agent Harbor: deferred start/);

    const explicit = run(app, 'start', '4333');
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.match(explicit.stdout, /http:\/\/localhost:4333/);
    const started = readFileSync(config, 'utf8'), serviceLog = readFileSync(calls, 'utf8');
    assert.match(started, /localhost:4333/);
    if (platform === 'darwin') {
      assert.match(started, /RunAtLoad<\/key><true\/><key>KeepAlive<\/key><true\/>/);
      assert.match(serviceLog, /bootout [^\n]+\nbootstrap /);
    } else {
      assert.doesNotMatch(started, /deferred start/);
      assert.equal(serviceLog, '--user daemon-reload\n--user enable --now agent-harbor.service\n');
    }

    const existing = run(app, 'install', '--no-start');
    assert.equal(existing.status, 0, existing.stderr);
    assert.match(existing.stdout, /left unchanged/);
    const other = join(home, 'other checkout'); cpSync(app, other, { recursive: true });
    const refused = run(other, 'install', '--no-start');
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /different installation/);
    assert.equal(readFileSync(config, 'utf8'), started);
    assert.equal(readFileSync(calls, 'utf8'), serviceLog);
    assert.equal(readFileSync(prep, 'utf8'), originalPrep, 'an existing service must not rebuild or download');
  } finally { rmSync(home, { recursive: true, force: true }); }
});
