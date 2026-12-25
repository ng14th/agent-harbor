import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindMediaHistory } from '../apps/admin/src/features/workspace/media-history.js';

function fixture(initial) {
  const page = new EventTarget(), stack = [{ existing: true }, ...(initial ? [initial] : [])];
  let cursor = stack.length - 1;
  const moves = [];
  page.history = {
    get state() { return stack[cursor]; },
    replaceState(value) { stack[cursor] = value; },
    pushState(value) { stack.splice(cursor + 1, Infinity, value); cursor++; },
    go(delta) { moves.push(delta); },
    back() { this.go(-1); },
  };
  const flush = () => {
    cursor += moves.shift();
    assert.ok(cursor >= 0);
    const pop = new Event('popstate'); pop.state = page.history.state; page.dispatchEvent(pop);
  };
  return { page, moves, flush };
}

test('browser Back returns from preview to gallery and then to the workspace', () => {
  const { page, flush, moves } = fixture();
  const levels = [];
  const nav = bindMediaHistory(depth => levels.push(depth), page);
  assert.equal(page.history.state.existing, true);
  nav.enterPreview();
  page.history.back(); flush();
  assert.deepEqual(levels, [1]);
  page.history.back(); flush();
  assert.deepEqual(levels, [1, 0]);
  nav.dispose();
  assert.deepEqual(moves, []);
});

test('X consumes the preview step exactly once without closing the gallery', () => {
  const { page, flush, moves } = fixture();
  const nav = bindMediaHistory(() => assert.fail('X should not trigger another close'), page);
  nav.enterPreview();
  nav.exitPreview();
  flush();
  nav.dispose();
  assert.deepEqual(moves, [-1]);
  flush();
  assert.deepEqual(page.history.state, { existing: true });
});

test('closing the gallery while the preview Back is in flight does not leave the app', () => {
  const { page, flush, moves } = fixture();
  const nav = bindMediaHistory(() => assert.fail('workspace already revealed'), page);
  nav.enterPreview();
  nav.exitPreview();
  nav.dispose();
  assert.deepEqual(moves, [-1]);
  flush();
  assert.deepEqual(moves, [-1]);
  flush();
  assert.deepEqual(page.history.state, { existing: true });
});

test('the browser entry retains the exact originating workspace after Back without web storage', async () => {
  const { rememberMediaWorkspace, readMediaWorkspace, clearMediaWorkspace } = await import('../apps/admin/src/features/workspace/media-return.js');
  const { page, flush } = fixture();
  const team = { id: 'team-42', kind: 'team', serverId: 'remote-mac' };
  rememberMediaWorkspace(team, page.history);
  const nav = bindMediaHistory(() => {}, page);
  nav.enterPreview();
  page.history.back(); flush();
  page.history.back(); flush();
  assert.deepEqual(readMediaWorkspace(page.history), { ...team, mode: 'session' });
  clearMediaWorkspace(page.history);
  assert.equal(readMediaWorkspace(page.history), null);
  assert.equal(page.history.state.existing, true);
});
