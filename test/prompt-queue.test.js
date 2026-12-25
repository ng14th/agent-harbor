import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStore } from '../server/infrastructure/store.js';
import { createPromptQueue } from '../server/modules/agents/prompt-queue.js';

function fixture(t) {
  const path = mkdtempSync(join(tmpdir(), 'harbor-prompt-queue-')), store = openStore(path), other = openStore(path);
  t.after(() => { store.db.close(); other.db.close(); rmSync(path, { recursive: true, force: true }); });
  return { queue: createPromptQueue(store, 'one'), peer: createPromptQueue(other, 'one'), separate: createPromptQueue(store, 'two') };
}
const entry = text => ({ id: randomUUID(), text, prompt: text, attachments: [] });

test('a durable queue claims each prompt once across connections, preserving FIFO and session isolation', t => {
  const { queue, peer, separate } = fixture(t), first = entry('first'), second = entry('second');
  queue.add(first); peer.add(second); queue.add(first);
  assert.equal(peer.read().items.length, 2); assert.equal(separate.read().items.length, 0);
  assert.equal(queue.take().id, first.id); assert.equal(peer.take(), null);
  queue.delivered(first); queue.finish(first.id);
  assert.equal(peer.take().id, second.id); peer.finish(second.id);
  queue.add(first); assert.equal(queue.read().items.length, 0);
});

test('editing holds a prompt with its image references; stale edits and deletes cannot affect a claimed prompt', t => {
  const { queue, peer } = fixture(t), first = entry('with image');
  first.attachments = [{ source: 'harbor-image:' + randomUUID(), name: 'screen.png', path: '/private/demo/screen.png' }];
  queue.add(first); const editing = queue.edit(first.id, 1);
  assert.equal(peer.take(), null); assert.deepEqual(editing.attachments, first.attachments);
  assert.throws(() => peer.remove(first.id, 1), /đã thay đổi/);
  peer.replace(first.id, editing.revision, { ...first, text: 'revised', prompt: 'revised' });
  assert.equal(queue.take().text, 'revised');
  assert.throws(() => queue.remove(first.id), /đã được nhận/);
});

test('pause survives a new queue instance, resume drains held requests, and failures stay editable without replay', t => {
  const { queue, peer } = fixture(t), first = entry('work');
  queue.pause(); queue.add(first); assert.equal(peer.take(), null);
  peer.resume(); assert.equal(queue.take().id, first.id);
  queue.fail(first.id, new Error('Transport unavailable'));
  assert.equal(peer.take(), null); assert.equal(peer.read().items[0].error, 'Transport unavailable');
  const editing = queue.edit(first.id); queue.replace(first.id, editing.revision, first);
  assert.equal(peer.take().id, first.id);
});

test('invalid prompts and oversized queues are rejected before consuming valid work', t => {
  const { queue } = fixture(t);
  assert.throws(() => queue.add(entry('bad\x1bcommand')), /không hợp lệ/);
  assert.throws(() => queue.add(entry('a'.repeat(32001))), /quá dài/);
  for (let i = 0; i < 32; i++) queue.add(entry(String(i)));
  assert.throws(() => queue.add(entry('overflow')), /32/);
  assert.equal(queue.take().text, '0');
});

test('applying a paused current edit runs it before queued requests without duplicating a retry', t => {
  const { queue } = fixture(t), waiting = entry('waiting'), revised = entry('revised current');
  queue.add(waiting); queue.pause(true);
  queue.add(revised, { resume: true, replaceCurrent: true });
  queue.add(revised, { resume: true, replaceCurrent: true });
  assert.equal(queue.take().id, revised.id);
  queue.finish(revised.id);
  assert.equal(queue.take().id, waiting.id);
  assert.throws(() => queue.add(entry('invalid replacement'), { resume: true, replaceCurrent: true }), /Tạm dừng/);
});

test('paused steer selects one queued request and cancellation drops only the current continuation', t => {
  const { queue, peer } = fixture(t), first = entry('first'), selected = entry('selected');
  queue.add(first); queue.add(selected); queue.pause(true);
  const before = queue.read();
  assert.throws(() => peer.resumeWith(selected.id, 9), /đã thay đổi/);
  assert.deepEqual(queue.read(), before);
  queue.resumeWith(selected.id, 1);
  assert.equal(queue.read().needsContinuation, false);
  assert.equal(queue.take().id, selected.id);
  queue.delivered(selected); queue.cancelCurrent();
  assert.equal(peer.read().active, null); assert.equal(peer.read().last, null);
  assert.equal(peer.read().needsContinuation, false); assert.equal(peer.read().paused, true);
  assert.deepEqual(peer.read().items.map(item => item.id), [first.id]);
  assert.equal(peer.take(), null);
});


test('reopening waits for a new command without losing queued work or retaining pause state', t => {
  const { queue, peer } = fixture(t), held = entry('held'), next = entry('new command');
  queue.add(held); queue.pause(true); queue.wait();
  assert.equal(peer.read().paused, false); assert.equal(peer.read().needsContinuation, false); assert.equal(peer.read().waiting, true); assert.equal(peer.take(), null);
  peer.add(next); assert.equal(queue.read().waiting, false); assert.equal(queue.take().id, held.id); queue.finish(held.id); assert.equal(peer.take().id, next.id);
});

test('an explicit Resume or Steer releases a reopened waiting queue', t => {
  const { queue, peer } = fixture(t), first = entry('first'), second = entry('second');
  queue.add(first); queue.add(second); queue.wait();
  queue.resumeWith(second.id, 1); assert.equal(peer.take().id, second.id); peer.finish(second.id);
  queue.wait(); queue.resume(); assert.equal(peer.take().id, first.id);
});

test('only server-created continuations retain a harness request ID and editing starts a new request', t => {
  const { queue, peer } = fixture(t), original = entry('original'), continued = entry('continue');
  queue.add({ ...original, continuationOf: 'untrusted-input' });
  assert.equal(queue.take().continuationOf, undefined); queue.finish(original.id);
  queue.add(continued, { continuationOf: original.id });
  assert.equal(peer.read().items[0].continuationOf, original.id);
  const editing = peer.edit(continued.id);
  peer.replace(continued.id, editing.revision, { ...continued, prompt: 'Changed goal' });
  assert.equal(queue.take().continuationOf, undefined);
});

test('team cancel holds ownership until acknowledged and leaves pending items untouched', t => {
  const {queue,peer}=fixture(t);
  const first=entry('first'), next=entry('next');
  queue.add(first);queue.add(next);queue.take();queue.delivered(first);
  peer.requestTeamCancel(next.id);
  assert.equal(queue.read().cancelRequest,undefined);
  peer.requestTeamCancel(first.id);
  assert.equal(queue.read().active.id,first.id);
  assert.equal(queue.read().cancelRequest.requestId,first.id);
  assert.equal(queue.sealTeamTurn(first.id),false);
  assert.equal(peer.take(),null);
  queue.acknowledgeTeamCancel(first.id);
  assert.equal(queue.read().active,null);assert.equal(queue.read().paused,false);
  assert.equal(queue.read().needsContinuation,false);assert.equal(queue.read().waiting,true);
  assert.deepEqual(queue.read().items.map(x=>x.id),[next.id]);assert.equal(peer.take(),null);
  queue.resume();assert.equal(peer.take().id,next.id);
  assert.equal(peer.sealTeamTurn(next.id),true);
  queue.requestTeamCancel(next.id);
  assert.equal(queue.read().cancelRequest,undefined);
});
test('team cancel of a paused continuation does not create a replay', t => {
  const {queue}=fixture(t);const first=entry('first'),next=entry('pending');
  queue.add(first);queue.add(next);queue.take();queue.delivered(first);queue.pause(true);queue.finish(first.id);
  queue.requestTeamCancel(first.id,first.id);queue.acknowledgeTeamCancel(first.id);
  assert.equal(queue.read().paused,false);assert.equal(queue.read().needsContinuation,false);assert.equal(queue.read().last,null);
  assert.equal(queue.take(),null);queue.resume();assert.equal(queue.take().id,next.id);
});

test('idle Team reserves direct active slot atomically; the second request alone enters FIFO',t=>{
  const {queue,peer,separate}=fixture(t),a=entry('direct'),b=entry('busy'),c=entry('next');
  const direct=queue.addTeamPrompt(a,{direct:true});
  assert.equal(direct.active.id,a.id);assert.equal(direct.active.directPending,true);assert.equal(direct.items.length,0);
  peer.addTeamPrompt(b,{direct:true});assert.deepEqual(queue.read().items.map(x=>x.id),[b.id]);assert.equal(separate.read().active,null);
  assert.equal(queue.takeTeam().id,a.id);assert.equal(peer.takeTeam(),null);assert.equal(queue.read().active.directPending,undefined);
  queue.delivered(a);queue.finish(a.id);assert.equal(peer.takeTeam().id,b.id);peer.finish(b.id);
  queue.addTeamPrompt(c,{direct:true});assert.equal(queue.read().active.id,c.id);assert.equal(queue.read().items.length,0);
});
test('direct reservation recovers before dispatch and cancellation cannot cancel an older completed request',t=>{
  const {queue,peer}=fixture(t),a=entry('direct'),b=entry('later');
  queue.addTeamPrompt(a,{direct:true});queue.takeTeam();queue.recoverTeamDirect(a.id);assert.equal(peer.read().active.directPending,true);
  peer.addTeamPrompt(b,{direct:true});queue.requestTeamCancel(a.id,'old-request');
  assert.equal(peer.read().active,null);assert.equal(peer.read().cancelRequest,undefined);assert.deepEqual(peer.read().items.map(x=>x.id),[b.id]);assert.equal(peer.takeTeam(),null);
  peer.resume();assert.equal(peer.takeTeam().id,b.id);
});
test('existing queued or paused requests never get overtaken by direct dispatch',t=>{
  const {queue,peer}=fixture(t),older=entry('older'),newer=entry('newer');
  queue.pause();queue.addTeamPrompt(older,{direct:true});assert.equal(queue.read().active,null);
  queue.resume();peer.addTeamPrompt(newer,{direct:true});
  assert.deepEqual(queue.read().items.map(x=>x.id),[older.id,newer.id]);
  assert.equal(queue.takeTeam().id,older.id);
});
