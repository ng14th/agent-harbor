import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createAgentSessions } from '../server/agent-sessions.js';

test('missing or damaged native session metadata never silently creates a fresh conversation', () => {
  const path = mkdtempSync('/tmp/tm-native-metadata-');
  try {
    writeFileSync(join(path, 'state.json'), JSON.stringify({ agentSessions: [{ id: 'agent', sessionId: 'existing-session' }] }));
    assert.throws(() => createAgentSessions({ path, members: [] }), /Thiếu mã phiên/);
    for (const value of [null, [], { agent: null }, { agent: { sessionId: 'bad/id', cursor: 0 } }, { agent: { sessionId: 'valid-id', cursor: -1 } }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify(value));
      assert.throws(() => createAgentSessions({ path, members: [] }), /Không đọc được/);
    }
    for (const value of [{}, { agent: { provider: 'codex', sessionId: 'replacement-session', cursor: 0 } }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify(value));
      assert.throws(() => createAgentSessions({ path, members: [] }), /Thiếu mã phiên/);
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test('a saved provider or transcript mismatch fails before starting any CLI', async () => {
  const path = mkdtempSync('/tmp/tm-native-mismatch-');
  try {
    const member = { id: 'agent', provider: 'codex', command: '/invalid-cli' };
    for (const record of [{ provider: 'claude', cursor: 0 }, { provider: 'codex', cursor: 10 }]) {
      writeFileSync(join(path, 'agent-sessions.json'), JSON.stringify({ agent: { ...record, sessionId: 'existing-session', seeded: true } }));
      const runtime = createAgentSessions({ path, members: [member] });
      await assert.rejects(runtime.request(member, () => 'must not send', 1, false, {}), /không khớp/);
      assert.equal(runtime.snapshot()[0].sessionId, 'existing-session');
      assert.equal(runtime.snapshot()[0].pid, null);
      runtime.close();
    }
  } finally { rmSync(path, { recursive: true, force: true }); }
});
