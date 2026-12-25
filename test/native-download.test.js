import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appVersion } from '../common/app-version.js';
import { installNative, nativeAsset, nativeNames, nativeTarget, sha256 } from '../scripts/install-native.js';
import { nativeBinary, createNativeHost } from '../server/runtime/native-runtime.js';

function fixture(target = 'linux-x64') {
  const root = mkdtempSync(join(tmpdir(), 'harbor-download-')), requests = [], runs = [];
  const assets = new Map(), manifest = { version: appVersion, target, protocol: 1, binaries: {} };
  for (const name of nativeNames) {
    const file = nativeAsset(name, target), bytes = Buffer.from(`${name} binary`);
    assets.set(file, bytes); manifest.binaries[name] = { file, sha256: sha256(bytes) };
  }
  const manifestFile = `native-manifest-${target}.json`;
  const [platform, arch] = target.split('-');
  const options = {
    root, platform, arch,
    fetchRelease: async url => {
      assert.ok(url.startsWith(`https://github.com/ng14th/agent-harbor/releases/download/v${appVersion}/`));
      const file = url.split('/').at(-1); requests.push(file);
      return file === manifestFile ? new Response(JSON.stringify(manifest)) : assets.has(file) ? new Response(assets.get(file)) : new Response('', { status: 404 });
    },
    runVersion: path => { runs.push(path); assert.ok(existsSync(path)); return `${nativeNames.find(name => path.includes(name))} ${appVersion}`; },
  };
  return { root, requests, runs, assets, manifest, options, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test('installer detects supported OS/CPU and installs the verified binary pair for all six targets', async () => {
  assert.equal(nativeTarget(), `${process.platform}-${process.arch}`);
  assert.throws(() => nativeTarget('linux', 'ia32'), /Unsupported native target/);
  for (const platform of ['linux', 'darwin', 'win32']) for (const arch of ['x64', 'arm64']) {
    const f = fixture(`${platform}-${arch}`);
    try {
      const destination = await installNative(f.options);
      assert.equal(destination, join(f.root, 'native-bin', `${platform}-${arch}`));
      assert.deepEqual(JSON.parse(readFileSync(join(destination, 'manifest.json'))), f.manifest);
      for (const name of nativeNames) {
        const binary = join(destination, name + (platform === 'win32' ? '.exe' : ''));
        assert.equal(sha256(readFileSync(binary)), f.manifest.binaries[name].sha256);
      }
      assert.equal(f.runs.length, 2);
      f.requests.length = 0;
      await installNative(f.options);
      assert.deepEqual(f.requests, [`native-manifest-${platform}-${arch}.json`], 'matching binaries are reused after checks');
      assert.deepEqual(readdirSync(join(f.root, 'native-bin')), [`${platform}-${arch}`]);
    } finally { f.clean(); }
  }
});

test('invalid checksums, versions and failed downloads preserve the previous installation', async () => {
  for (const scenario of ['checksum', 'manifest-version', 'target', 'protocol', 'binary-version', 'missing', 'filename']) {
    const f = fixture();
    const destination = join(f.root, 'native-bin/linux-x64');
    mkdirSync(destination, { recursive: true }); writeFileSync(join(destination, 'harbor-host'), 'previous binary');
    if (scenario === 'checksum') f.assets.set(f.manifest.binaries['harbor-transport'].file, Buffer.from('corrupt'));
    if (scenario === 'manifest-version') f.manifest.version = '1.1.0';
    if (scenario === 'target') f.manifest.target = 'darwin-x64';
    if (scenario === 'protocol') f.manifest.protocol = 2;
    if (scenario === 'binary-version') f.options.runVersion = () => 'harbor-host 1.1.0';
    if (scenario === 'missing') f.assets.clear();
    if (scenario === 'filename') f.manifest.binaries['harbor-host'].file = '../escape';
    try {
      await assert.rejects(installNative(f.options), /checksum|mismatch|download/i);
      assert.equal(readFileSync(join(destination, 'harbor-host'), 'utf8'), 'previous binary');
      assert.deepEqual(readdirSync(join(f.root, 'native-bin')), ['linux-x64']);
    } finally { f.clean(); }
  }
});

test('a missing native runtime fails even when the legacy opt-in flag is disabled', () => {
  const previous = process.env.HARBOR_HOST_BINARY, required = process.env.HARBOR_REQUIRE_NATIVE;
  process.env.HARBOR_HOST_BINARY = join(tmpdir(), 'missing-harbor-native-' + process.pid);
  process.env.HARBOR_REQUIRE_NATIVE = '0';
  try {
    assert.throws(() => nativeBinary('harbor-host'), /Node fallback is not supported/);
    assert.throws(() => createNativeHost(null), /required/);
  } finally {
    if (previous === undefined) delete process.env.HARBOR_HOST_BINARY; else process.env.HARBOR_HOST_BINARY = previous;
    if (required === undefined) delete process.env.HARBOR_REQUIRE_NATIVE; else process.env.HARBOR_REQUIRE_NATIVE = required;
  }
});
