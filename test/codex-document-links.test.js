import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCodexDocumentLinks } from '../server/modules/workspace/codex-document-links.js';

test('hidden Codex captions resolve only unique assistant final links in the bound session', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-codex-links-')), cwd = join(root, 'work'), profile = join(root, 'profile');
  mkdirSync(cwd); mkdirSync(join(profile, 'sessions'), { recursive: true });
  const session = { id: 'terminal', cwd, createdAt: new Date().toISOString() };
  const message = (text, extra = {}) => ({ type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text }], ...extra } });
  const log = (name, meta, messages) => writeFileSync(join(profile, 'sessions', 'rollout-' + name + '.jsonl'), [
    { type: 'session_meta', payload: { cwd, source: 'vscode', timestamp: session.createdAt, ...meta } }, ...messages,
  ].map(row => JSON.stringify(row)).join('\n') + '\n');
  const lookup = label => createCodexDocumentLinks()(profile, session, label);
  try {
    log('primary', { instructions: 'x'.repeat(24000) }, [message('[báo cáo triển khai](docs/report.md)'), message('[báo cáo triển khai](docs/report.md)'),
      message('[user](docs/user.md)', { role: 'user' }), message('[analysis](docs/analysis.md)', { channel: 'analysis' }),
      message('[outside](../private.md) [remote](https://example.com/a.md)'),
      message('[ambiguous](docs/a.md) [ambiguous](docs/b.md)')]);
    log('agent', { source: { subagent: {} } }, [message('[báo cáo triển khai](docs/wrong.md)')]);
    log('different-cwd', { cwd: root }, [message('[báo cáo triển khai](docs/wrong.md)')]);
    assert.equal(await lookup('báo cáo triển khai'), join(realpathSync(cwd), 'docs/report.md'));
    for (const label of ['user', 'analysis', 'outside', 'remote', 'ambiguous', '', '\0', ['caption']]) assert.equal(await lookup(label), null);
    assert.equal(await createCodexDocumentLinks()(join(root, 'other-profile'), session, 'báo cáo triển khai'), null);
    assert.equal(await createCodexDocumentLinks()(profile, { ...session, createdAt: new Date(Date.now() - 3600000).toISOString() }, 'báo cáo triển khai'), null);
    log('second-primary', {}, [message('[báo cáo triển khai](docs/other.md)')]);
    assert.equal(await lookup('báo cáo triển khai'), null, 'ambiguous session identity must not borrow a target');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
