import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalModels } from '../server/modules/terminals/terminal-models.js';

function fixture() {
  const values = new Map(), applied = [], defaults = { model: 'pro', effort: 'high', revision: 'profile-one' };
  const rows = [{ id: 'one', accountId: 'account', provider: 'codex', kind: 'agent', status: 'running' }, { id: 'two', accountId: 'account', provider: 'codex', kind: 'agent', status: 'running' }];
  const activity = { busy: false }, account = { id: 'account', provider: 'codex', connectionMode: 'cli' };
  const models = [{ id: 'pro', efforts: ['low', 'high'], defaultEffort: 'high' }, { id: 'fast', efforts: ['low'], defaultEffort: 'low' }];
  const terminals = { list: () => rows, activity: () => activity, async applyModelSelection(id, selection) { applied.push({ id, ...selection }); } };
  const catalog = { async catalog() { return { models, ...defaults }; }, async validate(_account, input) {
    const model = models.find(row => row.id === input.model);
    if (!model || input.effort && !model.efforts.includes(input.effort)) throw new Error('Unsupported selection');
    return input;
  } };
  const service = createTerminalModels({ get: key => values.get(key), set: (key, value) => values.set(key, value) }, terminals,
    { get: () => account, modelSelection: () => ({ ...defaults }) }, catalog);
  return { service, values, applied, defaults, activity, account, rows, terminals, catalog };
}

test('terminal model selection is scoped to one session, confirms the CLI before saving and chooses supported default effort', async () => {
  const f = fixture(), before = await f.service.catalog('one');
  const saved = await f.service.update('one', { model: 'fast', effort: null, revision: before.revision });
  assert.equal(saved.model, 'fast'); assert.equal(saved.effort, 'low');
  assert.notEqual(saved.revision, before.revision);
  assert.deepEqual(f.applied, [{ id: 'one', model: 'fast', effort: 'low' }]);
  assert.deepEqual(f.values.get('terminalModel:one'), { model: 'fast', effort: 'low' });
  assert.equal((await f.service.catalog('two')).model, 'pro');
  assert.deepEqual(f.defaults, { model: 'pro', effort: 'high', revision: 'profile-one' });
  await assert.rejects(f.service.update('one', { model: 'pro', effort: 'low', revision: before.revision }), { status: 409 });
});

test('busy, unsupported, missing and invalid selections cannot reach the CLI or persist overrides', async () => {
  const f = fixture(), selection = await f.service.catalog('one');
  f.activity.busy = true;
  await assert.rejects(f.service.update('one', { model: 'fast', effort: 'low', revision: selection.revision }), { status: 409 });
  f.activity.busy = false;
  await assert.rejects(f.service.update('one', { model: 'fast', effort: 'high', revision: selection.revision }));
  await assert.rejects(f.service.update('one', { model: 'default', effort: null, revision: selection.revision }));
  await assert.rejects(f.service.catalog('missing'), { status: 404 });
  for (const provider of ['claude', 'gemini']) {
    f.rows[0].provider = provider;
    assert.equal((await f.service.catalog('one')).editable, false);
    await assert.rejects(f.service.update('one', { model: 'fast', effort: 'low', revision: selection.revision }), { status: 409 });
  }
  f.rows[0].provider = 'codex'; f.account.connectionMode = 'api';
  assert.equal((await f.service.catalog('one')).editable, false);
  await assert.rejects(f.service.update('one', { model: 'fast', effort: 'low', revision: selection.revision }), { status: 409 });
  assert.deepEqual(f.applied, []); assert.equal(f.values.size, 0);
});

test('failed native confirmation and profile changes during catalog discovery never record a successful change', async () => {
  const f = fixture(), before = await f.service.catalog('one');
  f.terminals.applyModelSelection = async () => { throw new Error('Native confirmation failed'); };
  await assert.rejects(f.service.update('one', { model: 'fast', effort: 'low', revision: before.revision }), /Native confirmation failed/);
  assert.equal(f.values.size, 0);
  const catalog = f.catalog.catalog;
  f.catalog.catalog = async () => { f.defaults.revision = 'profile-two'; return catalog(); };
  await assert.rejects(f.service.update('one', { model: 'fast', effort: 'low', revision: before.revision }), { status: 409 });
  assert.equal(f.values.size, 0);
});

test('the model catalog and save use the same native readiness check and preserve its reason', async () => {
  const f = fixture();
  const reason = 'Terminal đang có nội dung chưa gửi. Gửi hoặc xóa bản nháp đó trước khi đổi model.';
  f.terminals.modelAvailability = () => ({ available: false, unavailableReason: reason });
  const blocked = await f.service.catalog('one');
  assert.equal(blocked.available, false);
  assert.equal(blocked.unavailableReason, reason);
  await assert.rejects(f.service.update('one', { model: 'fast', effort: 'low', revision: blocked.revision }), error => error.status === 409 && error.message === reason);
  assert.equal(f.applied.length, 0);
  f.terminals.modelAvailability = () => ({ available: true });
  const ready = await f.service.catalog('one');
  assert.equal(ready.available, true);
  assert.equal(ready.unavailableReason, undefined);
  assert.equal((await f.service.update('one', { model: 'fast', effort: 'low', revision: ready.revision })).model, 'fast');
});
