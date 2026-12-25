import test from 'node:test';
import assert from 'node:assert/strict';
import { bindSessionListResize } from '../apps/admin/src/components/session-list-resize.js';

test('session splitter drags, clamps, persists, resets and cleans up its listeners', t => {
  const descriptors = Object.fromEntries(['localStorage', 'ResizeObserver'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const saved = new Map([['width', '300']]);
  let observer;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) } });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class {
    constructor(callback) { observer = this; this.callback = callback; }
    observe() {} disconnect() { this.disconnected = true; }
  } });
  t.after(() => { for (const [key, descriptor] of Object.entries(descriptors)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const handle = new EventTarget(), attributes = {}, styles = {}, classes = new Set();
  Object.assign(handle, { setAttribute: (key, value) => attributes[key] = value, focus() {}, setPointerCapture() {} });
  const workspace = { clientWidth: 1000, querySelector: () => handle, style: { setProperty: (key, value) => styles[key] = value }, classList: { add: key => classes.add(key), remove: key => classes.delete(key) } };
  const emit = (name, properties = {}) => {
    const event = new Event(name, { cancelable: true });
    Object.assign(event, { button: 0, pointerId: 1, clientX: 0, ...properties });
    handle.dispatchEvent(event);
  };
  const dispose = bindSessionListResize(workspace, handle, 'width');
  assert.equal(styles['--session-list-width'], '300px');
  emit('pointerdown', { clientX: 300 }); emit('pointermove', { clientX: 440 });
  assert.equal(styles['--session-list-width'], '440px');
  emit('pointerup'); assert.equal(saved.get('width'), '440'); assert.equal(classes.size, 0);
  emit('keydown', { key: 'End' }); assert.equal(attributes['aria-valuenow'], '520');
  workspace.clientWidth = 600; observer.callback(); assert.equal(attributes['aria-valuenow'], '320');
  workspace.clientWidth = 1000; observer.callback(); assert.equal(attributes['aria-valuenow'], '520');
  emit('keydown', { key: 'Home' }); assert.equal(saved.get('width'), '180');
  emit('keydown', { key: 'ArrowRight' }); assert.equal(saved.get('width'), '200');
  emit('dblclick'); assert.equal(saved.get('width'), '240');
  dispose(); assert.equal(observer.disconnected, true);
  emit('keydown', { key: 'ArrowRight' }); assert.equal(saved.get('width'), '240');
  workspace.clientWidth = 1600;
  const disposeWide = bindSessionListResize(workspace, handle, 'new-width');
  assert.equal(styles['--session-list-width'], '336px');
  workspace.clientWidth = 1100; observer.callback();
  assert.equal(styles['--session-list-width'], '240px');
  disposeWide();
});
