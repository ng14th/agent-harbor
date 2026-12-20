import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, rmSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inspectSharedCodex, prepareSharedCodex } from '../server/modules/accounts/shared-codex.js';
import { parse } from 'smol-toml';

function fixture() {
  const root = mkdtempSync('/tmp/tm-shared-codex-'), source = join(root, 'source'), home = join(root, 'private');
  for (const path of [source, home, join(source, 'plugins/cache/demo'), join(source, '.tmp/marketplaces/demo'), join(source, 'rules'), join(source, 'skills'), join(home, 'rules')]) mkdirSync(path, { recursive: true });
  writeFileSync(join(source, 'config.toml'), 'model = "DO_NOT_INHERIT"\n[plugins."demo@local"]\nenabled=true\n[marketplaces.local]\nsource_type="local"\nsource="/tmp/local-marketplace"\n[mcp_servers.private.env]\nTOKEN="SOURCE_SECRET"\n');
  writeFileSync(join(source, 'auth.json'), 'SOURCE_SECRET');
  writeFileSync(join(source, 'AGENTS.md'), 'Shared coding instructions');
  writeFileSync(join(source, 'RTK.md'), 'Always prefix shell commands with rtk');
  writeFileSync(join(source, 'rules/default.rules'), '# SHARED_RULE');
  writeFileSync(join(home, 'auth.json'), 'PRIVATE_AUTH');
  writeFileSync(join(home, 'config.toml'), 'model="private-model"\n');
  writeFileSync(join(home, 'rules/default.rules'), '# PRIVATE_RULE');
  return { root, source, home };
}

test('shared Codex loads plugin/rule/skill assets and instructions while keeping auth/config private', () => {
  const { root, source, home } = fixture();
  try {
    const result = prepareSharedCodex(source, home);
    assert.equal(parse(result.args.find(arg => arg.startsWith('plugins='))).plugins['demo@local'].enabled, true);
    assert.ok(!JSON.stringify(result).includes('SOURCE_SECRET')); assert.ok(!JSON.stringify(result).includes('DO_NOT_INHERIT'));
    assert.ok(result.instructions.includes(source)); assert.doesNotMatch(result.instructions, /Shared coding instructions|prefix shell commands with rtk|AGENTS\.md|RTK\.md/);
    for (const path of ['plugins/cache', '.tmp/marketplaces', 'skills']) assert.equal(realpathSync(join(home, path)), realpathSync(join(source, path)));
    assert.equal(readFileSync(join(home, 'rules/agent-harbor-default.rules'), 'utf8'), '# SHARED_RULE');
    assert.equal(readFileSync(join(home, 'rules/default.rules'), 'utf8'), '# PRIVATE_RULE');
    assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), 'PRIVATE_AUTH');
    assert.equal(readFileSync(join(home, 'config.toml'), 'utf8'), 'model="private-model"\n');
    assert.equal(statSync(join(home, '.agent-harbor-shared.json')).mode & 0o777, 0o600);
    assert.ok(!existsSync(join(home, 'plugins/.plugin-appserver')));
    prepareSharedCodex(source, home);
    assert.deepEqual(readdirSync(join(home, 'rules')).sort(), ['agent-harbor-default.rules', 'default.rules']);
    prepareSharedCodex('', home);
    assert.ok(!existsSync(join(home, 'plugins/cache'))); assert.ok(!existsSync(join(home, 'rules/agent-harbor-default.rules')));
    assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), 'PRIVATE_AUTH');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('shared assets merge with private caches and switching sources replaces only managed links', () => {
  const { root, source, home } = fixture();
  try {
    mkdirSync(join(home, 'plugins/cache/private'), { recursive: true });
    writeFileSync(join(home, 'plugins/cache/private/file'), 'KEEP_PRIVATE');
    prepareSharedCodex(source, home);
    assert.ok(existsSync(join(home, 'plugins/cache/demo')));
    const second = join(root, 'second'); mkdirSync(join(second, 'rules'), { recursive: true }); writeFileSync(join(second, 'rules/default.rules'), '# NEW_SHARED_RULE');
    prepareSharedCodex(second, home);
    assert.ok(!existsSync(join(home, 'plugins/cache/demo')));
    assert.equal(readFileSync(join(home, 'plugins/cache/private/file'), 'utf8'), 'KEEP_PRIVATE');
    assert.equal(readFileSync(join(home, 'rules/agent-harbor-default.rules'), 'utf8'), '# NEW_SHARED_RULE');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('invalid shared config leaves existing links/auth intact and a resource-only folder needs no config file', () => {
  const { root, source, home } = fixture();
  try {
    prepareSharedCodex(source, home);
    writeFileSync(join(source, 'config.toml'), '[INVALID');
    assert.throws(() => prepareSharedCodex(source, home), /config.toml/);
    assert.equal(realpathSync(join(home, 'plugins/cache')), realpathSync(join(source, 'plugins/cache')));
    const empty = join(root, 'empty'); mkdirSync(empty);
    assert.deepEqual(inspectSharedCodex(empty), { args: [], instructions: `SHARED RESOURCE DIRECTORY: ${JSON.stringify(realpathSync(empty))}` });
    assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), 'PRIVATE_AUTH');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
