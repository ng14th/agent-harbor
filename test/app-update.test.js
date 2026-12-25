import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

function copyApp(target) {
  for (const file of ['bin/agent-harbor.js', 'common/app-version.js', 'scripts/update.js', 'scripts/update-service.js', 'scripts/service.js', 'scripts/service-linux.js', 'scripts/service-args.js', 'scripts/uninstall-data.js', 'server/runtime/native-runtime.js', 'server/runtime/preview-frames.js']) {
    mkdirSync(dirname(join(target, file)), { recursive: true });
    copyFileSync(resolve(file), join(target, file));
  }
  writeFileSync(join(target, 'server/index.js'), '// fixture app entrypoint\n');
  writeFileSync(join(target, 'package.json'), '{"type":"module","version":"1.0.0"}\n');
  writeFileSync(join(target, 'README.md'), 'fixture\n');
  writeFileSync(join(target, '.gitignore'), 'native-bin/\n');
  // Downloads/checksums are covered separately; this fixture verifies update ordering.
  writeFileSync(join(target, 'scripts/install-native.js'), `
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { appVersion } from '../common/app-version.js';
export async function installNative() {
  appendFileSync(process.env.HARBOR_TEST_CALLS, 'native install ' + appVersion + '\\n');
  if (process.env.HARBOR_TEST_NATIVE_FAIL) throw new Error('Fixture checksum mismatch');
  const folder = fileURLToPath(new URL('../native-bin/' + process.platform + '-' + process.arch + '/', import.meta.url));
  mkdirSync(folder, { recursive: true });
  for (const name of ['harbor-host', 'harbor-transport']) writeFileSync(folder + name, 'fixture binary');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await installNative();
`);
}

test('update fast-forwards a real checkout, keeps port/data, and refuses dirty or divergent work', { skip: process.platform === 'win32' }, () => {
  const home = mkdtempSync('/tmp/harbor-update-');
  const bin = join(home, 'bin'); mkdirSync(bin);
  const calls = join(home, 'commands');
  writeFileSync(join(bin,'npm'), `#!/bin/sh
printf 'npm %s\\n' "$*" >> "$HARBOR_TEST_CALLS"
if [ "$HARBOR_TEST_BUILD_FAIL" = 1 ] && [ "$1" = run ]; then exit 1; fi
`,{mode:0o755});
  writeFileSync(join(bin,process.platform==='darwin'?'launchctl':'systemctl'),`#!/bin/sh
if [ "$1" = print ]; then
  [ -f "$HARBOR_TEST_RUNNING" ] || exit 1
  cat <<EOT
    path = $HARBOR_TEST_SERVICE
    working directory = $HARBOR_TEST_APP
    arguments = {
        $HARBOR_TEST_NODE
        $HARBOR_TEST_APP/server/index.js
    }
    pid = $(cat "$HARBOR_TEST_RUNNING")
EOT
  exit 0
fi
if [ "$2" = show ]; then
  [ -f "$HARBOR_TEST_SERVICE" ] || exit 1
  if [ -f "$HARBOR_TEST_RUNNING" ]; then state=active; pid=$(cat "$HARBOR_TEST_RUNNING"); else state=inactive; pid=0; fi
  cat <<EOT
FragmentPath=$HARBOR_TEST_SERVICE
WorkingDirectory=$HARBOR_TEST_APP
ExecStart={ path=$HARBOR_TEST_NODE ; argv[]=$HARBOR_TEST_NODE $HARBOR_TEST_APP/server/index.js ; }
ActiveState=$state
MainPID=$pid
EOT
  exit 0
fi
printf '%s %s\\n' '${process.platform==='darwin'?'launchctl':'systemctl'}' "$*" >> "$HARBOR_TEST_CALLS"
case "$1" in bootout) rm -f "$HARBOR_TEST_RUNNING";; bootstrap|kickstart) printf '221' > "$HARBOR_TEST_RUNNING";; esac
`,{mode:0o755});
  const env = { ...process.env, HOME: home, PATH: bin + ':' + process.env.PATH, HARBOR_TEST_CALLS: calls };
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const remote = join(home, 'origin.git'), writer = join(home, 'writer'), app = join(home, 'app');
  const run = (...args) => spawnSync(process.execPath, [join(app, 'bin/agent-harbor.js'), ...args], { env, encoding: 'utf8' });
  try {
    git(home, 'init', '--bare', '-b', 'main', remote);
    git(home, 'clone', remote, writer); copyApp(writer);
    git(writer, 'add', '.'); git(writer, 'commit', '-m', 'fixture initial'); git(writer, 'push', '-u', 'origin', 'main');
    git(home, 'clone', remote, app);
    writeFileSync(join(writer, 'package.json'), '{"type":"module","version":"1.0.1"}\n');
    git(writer, 'add', '.'); git(writer, 'commit', '-m', 'fixture update'); git(writer, 'push');
    const label = 'vn.fixture.custom';
    const service = join(home, process.platform === 'darwin' ? 'Library/LaunchAgents/'+label+'.plist' : '.config/systemd/user/'+label+'.service');
    mkdirSync(dirname(service), { recursive: true });
    const actualApp = realpathSync(app), node = process.execPath;
    const config = process.platform==='darwin' ? `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>${label}</string><key>WorkingDirectory</key><string>${actualApp}</string><key>ProgramArguments</key><array><string>${node}</string><string>${actualApp}/server/index.js</string></array><key>EnvironmentVariables</key><dict><key>PORT</key><string>4333</string></dict></dict></plist>` : `[Service]\nWorkingDirectory="${actualApp}"\nExecStart="${node}" "${actualApp}/server/index.js"\nEnvironment="PORT=4333"\n`;
    writeFileSync(service,config);
    const running=join(home,'running');writeFileSync(running,'111');
    Object.assign(env,{HARBOR_TEST_SERVICE:realpathSync(service),HARBOR_TEST_APP:actualApp,HARBOR_TEST_NODE:node,HARBOR_TEST_RUNNING:running});
    const data = join(home, '.local/share/terminal-monitor/keep.txt');
    mkdirSync(dirname(data), { recursive: true }); writeFileSync(data, 'retained user data');
    let result = run('update');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Agent Harbor 1\.0\.1/);
    assert.equal(git(app, 'rev-parse', 'HEAD'), git(writer, 'rev-parse', 'HEAD'));
    assert.equal(readFileSync(service, 'utf8'), config);
    assert.equal(readFileSync(data, 'utf8'), 'retained user data');
    assert.match(readFileSync(calls, 'utf8'), /npm ci\nnative install 1\.0\.1\nnpm run build\n/);
    assert.match(readFileSync(calls, 'utf8'), process.platform === 'darwin' ? /launchctl bootstrap/ : /systemctl --user restart vn\.fixture\.custom\.service/);
    const beforeBuildFail=readFileSync(calls,'utf8');
    env.HARBOR_TEST_BUILD_FAIL='1';
    assert.notEqual(run('update').status,0);
    assert.equal(readFileSync(calls,'utf8'),beforeBuildFail+'npm ci\nnative install 1.0.1\nnpm run build\n');
    delete env.HARBOR_TEST_BUILD_FAIL;
    writeFileSync(running,'111');
    result=run('restart'); assert.equal(result.status,0,result.stderr);
    assert.equal(readFileSync(service,'utf8'),config);
    rmSync(running);
    const beforeStopped=readFileSync(calls,'utf8');
    result=run('update');assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,/left stopped/);
    assert.equal(readFileSync(calls,'utf8'),beforeStopped+'npm ci\nnative install 1.0.1\nnpm run build\n');
    rmSync(service);
    const beforeCustom = readFileSync(calls, 'utf8');
    result = run('update'); assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No matching running launchd\/systemd user service/);
    assert.equal(readFileSync(calls, 'utf8'), beforeCustom + 'npm ci\nnative install 1.0.1\nnpm run build\n');
    const beforeNativeFailure = readFileSync(calls, 'utf8');
    env.HARBOR_TEST_NATIVE_FAIL = '1';
    result = run('update'); assert.notEqual(result.status, 0);
    assert.match(result.stderr, /checksum mismatch/);
    assert.equal(readFileSync(calls, 'utf8'), beforeNativeFailure + 'npm ci\nnative install 1.0.1\n');
    delete env.HARBOR_TEST_NATIVE_FAIL;
    const beforeRejected = readFileSync(calls, 'utf8');
    writeFileSync(join(app, 'README.md'), 'uncommitted work\n');
    result = run('update'); assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Commit or stash/);
    assert.equal(readFileSync(join(app, 'README.md'), 'utf8'), 'uncommitted work\n');
    writeFileSync(join(app, 'README.md'), 'fixture\n');
    writeFileSync(join(app, 'notes.txt'), 'untracked work');
    assert.notEqual(run('update').status, 0);
    assert.equal(readFileSync(calls, 'utf8'), beforeRejected);
    rmSync(join(app, 'notes.txt'));
    writeFileSync(join(app, 'README.md'), 'local committed work\n');
    git(app, 'add', '.'); git(app, 'commit', '-m', 'fixture local work');
    const localHead = git(app, 'rev-parse', 'HEAD');
    writeFileSync(join(writer, 'package.json'), '{"type":"module","version":"1.0.2"}\n');
    git(writer, 'add', '.'); git(writer, 'commit', '-m', 'fixture divergent update'); git(writer, 'push');
    result = run('update'); assert.notEqual(result.status, 0);
    assert.match(result.stderr, /fast-forward/i);
    assert.equal(git(app, 'rev-parse', 'HEAD'), localHead);
    assert.equal(readFileSync(calls, 'utf8'), beforeRejected);
    assert.equal(readFileSync(data, 'utf8'), 'retained user data');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('packaged copies reject Git updates before dependency or service changes', () => {
  const app = mkdtempSync('/tmp/harbor-update-package-');
  try {
    copyApp(app);
    const result = spawnSync(process.execPath, [join(app, 'scripts/update.js')], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Updates require a Git checkout/);
    assert.equal(JSON.parse(readFileSync(join(app, 'package.json'))).version, '1.0.0');
  } finally { rmSync(app, { recursive: true, force: true }); }
});
