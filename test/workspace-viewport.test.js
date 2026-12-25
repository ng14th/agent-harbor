import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackWorkspaceViewport } from '../apps/admin/src/app/workspace-viewport.js';

function fixture(viewport = { height: 844, offsetTop: 0, scale: 1 }) {
  const styles = new Map(), listeners = new Map(), viewportListeners = new Map(), attributes = new Set();
  const window = {
    innerHeight: 844,
    document: { documentElement: { style: { setProperty: (key, value) => styles.set(key, value) }, toggleAttribute: (name, enabled) => enabled ? attributes.add(name) : attributes.delete(name) } },
    addEventListener: (type, callback) => listeners.set(type, callback),
    visualViewport: viewport && { ...viewport, addEventListener: (type, callback) => viewportListeners.set(type, callback) },
  };
  trackWorkspaceViewport(window);
  return { window, styles, listeners, viewportListeners, attributes };
}

test('workspace follows keyboard resize and Safari viewport panning, then restores on close', () => {
  const { window, styles, viewportListeners, attributes } = fixture();
  assert.equal(styles.get('--workspace-height'), '844px');
  assert.equal(styles.get('--workspace-top'), '0px');
  window.visualViewport.height = 390;
  viewportListeners.get('resize')();
  assert.equal(styles.get('--workspace-height'), '390px');
  assert.equal(attributes.has('data-compact-workspace'), true);
  assert.equal(attributes.has('data-keyboard-workspace'), true);
  window.visualViewport.offsetTop = 120;
  viewportListeners.get('scroll')();
  assert.equal(styles.get('--workspace-top'), '120px');
  window.visualViewport.height = 844; window.visualViewport.offsetTop = 0;
  viewportListeners.get('resize')();
  assert.equal(styles.get('--workspace-height'), '844px');
  assert.equal(styles.get('--workspace-top'), '0px');
  assert.equal(attributes.has('data-compact-workspace'), false);
  assert.equal(attributes.has('data-keyboard-workspace'), false);
});

test('pinch zoom keeps the existing layout so users can magnify the workspace', () => {
  const { window, styles, viewportListeners } = fixture();
  Object.assign(window.visualViewport, { height: 422, offsetTop: 100, scale: 2 });
  viewportListeners.get('resize')(); viewportListeners.get('scroll')();
  assert.equal(styles.get('--workspace-height'), '844px');
  assert.equal(styles.get('--workspace-top'), '0px');
});

test('window resizing still works without VisualViewport support', () => {
  const { window, styles, listeners } = fixture(null);
  window.innerHeight = 390; listeners.get('resize')();
  assert.equal(styles.get('--workspace-height'), '390px');
  assert.equal(styles.get('--workspace-top'), '0px');
});

test('normal mobile browser chrome does not force the keyboard dialog layout', () => {
  const { attributes } = fixture({ height: 785, offsetTop: 0, scale: 1 });
  assert.equal(attributes.has('data-keyboard-workspace'), false);
});
