import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServerAccessPolicy } from '../server/modules/servers/server-access-policy.js';

const password = 'fixture-host-credential-only';
const authorized = { isAuthorized: () => true };
const active = { isActive: () => true };
const withCode = code => error => error.code === code && !String(error.message).includes(password);

function fixture(overrides = {}) {
  let checks = 0, created = 0, clock = 1700000000000;
  const brokers = [];
  const access = createServerAccessPolicy({
    platform: 'darwin',
    now: () => clock,
    verifyPassword: async value => { checks++; return value === password; },
    createGrant: async (value, callbacks) => {
      assert.equal(await callbacks.verify(value), true);
      assert.equal(await callbacks.verify('wrong'), false);
      const broker = {
        environment: { HARBOR_SUDO_SOCKET: '/tmp/fixture-' + (++created), HARBOR_SUDO_TOKEN: 'token-' + created },
        callbacks, closed: 0,
        close() { this.closed++; },
      };
      brokers.push(broker);
      return broker;
    },
    ...overrides,
  });
  return { access, brokers, get checks() { return checks; }, get created() { return created; }, advance(ms) { clock += ms; } };
}

test('verifies once, issues distinct bound session grants and revokes every broker at disable', async () => {
  const f = fixture();
  assert.deepEqual(f.access.snapshot(), { supported: true, enabled: false });
  await assert.rejects(f.access.grant(active), withCode('SUDO_PASSWORD_REQUIRED'));
  assert.deepEqual(await f.access.enable(password, authorized), { supported: true, enabled: true });
  let live = true;
  const terminal = await f.access.grant({ isActive: () => live });
  const teamRunnerPid = () => 42;
  const team = await f.access.grant({ ...active, teamRunnerPid });
  assert.equal(f.checks, 1);
  assert.equal(f.created, 2);
  assert.notDeepEqual(terminal.environment, team.environment);
  assert.equal(f.brokers[1].callbacks.teamRunnerPid, teamRunnerPid);
  assert.equal(f.brokers[0].callbacks.isActive(), true);
  live = false;
  assert.equal(f.brokers[0].callbacks.isActive(), false);
  live = true;
  assert.ok(!JSON.stringify(f.access.snapshot()).includes(password));
  assert.ok(!JSON.stringify(terminal.environment).includes(password));

  // A paused/ended session can close its own broker; server authorization
  // remains available for a resumed session without another password check.
  terminal.close(); terminal.close();
  assert.equal(f.brokers[0].closed, 1);
  assert.equal(f.access.snapshot().enabled, true);
  const resumed = await f.access.grant(active);
  assert.equal(f.checks, 1);
  assert.notDeepEqual(resumed.environment, terminal.environment);
  assert.deepEqual(f.access.disable(), { supported: true, enabled: false });
  assert.equal(f.brokers[1].closed, 1);
  assert.equal(f.brokers[2].closed, 1);
  assert.equal(f.brokers[1].callbacks.isActive(), false);
  assert.equal(await f.brokers[2].callbacks.verify(password), false);
  await assert.rejects(f.access.grant(active), withCode('SUDO_PASSWORD_REQUIRED'));

  await f.access.enable(password, authorized);
  assert.equal(f.checks, 2);
  assert.equal(f.brokers[2].callbacks.isActive(), false);
  f.access.close();
  await assert.rejects(f.access.enable(password, authorized), withCode('SUDO_SETUP_REQUIRED'));
});

test('fails closed for restricted Employee, unauthorized Admin and unsupported host', async () => {
  const f = fixture();
  await assert.rejects(f.access.enable(password), withCode('SUDO_AUTH_REQUIRED'));
  assert.equal(f.checks, 0);
  await f.access.enable(password, authorized);
  await assert.rejects(f.access.grant(active, { restricted: true }), withCode('SUDO_POLICY_RESTRICTED'));
  await assert.rejects(f.access.grant(), withCode('SUDO_GRANT_UNBOUND'));
  await assert.rejects(f.access.grant({ ...active, teamRunnerPid: 42 }), withCode('SUDO_GRANT_UNBOUND'));
  assert.equal(f.created, 0);
  f.access.close();
  const win = fixture({ platform: 'win32' });
  assert.deepEqual(win.access.snapshot(), { supported: false, enabled: false });
  await assert.rejects(win.access.enable(password, authorized), withCode('SUDO_SETUP_REQUIRED'));
  await assert.rejects(win.access.grant(active), withCode('SUDO_SETUP_REQUIRED'));
  assert.equal(win.checks, 0);
});

test('rate-limits failed server auth and rejects injection-format passwords before verification', async () => {
  const f = fixture();
  for (const malformed of ['', 'a\nb', 'a\rb', 'a\0b', 'x'.repeat(1025), null]) {
    await assert.rejects(f.access.enable(malformed, authorized), withCode('SUDO_PASSWORD_INVALID'));
  }
  assert.equal(f.checks, 0);
  for (let i = 0; i < 5; i++) await assert.rejects(f.access.enable('wrong', authorized), withCode('SUDO_PASSWORD_INVALID'));
  await assert.rejects(f.access.enable(password, authorized), withCode('SUDO_PASSWORD_RATE_LIMITED'));
  assert.equal(f.checks, 5);
  f.access.disable(); // toggling off does not reset a failed-login throttle.
  await assert.rejects(f.access.enable(password, authorized), withCode('SUDO_PASSWORD_RATE_LIMITED'));
  f.advance(15 * 60_000);
  await f.access.enable(password, authorized);
  assert.equal(f.checks, 6);
  await assert.rejects(f.access.enable(password, authorized), withCode('SUDO_POLICY_ENABLED'));
  f.access.close();
});

test('disable or logout during credential verification cannot install a latent credential', async () => {
  let release, loggedIn = true;
  const f = fixture({ verifyPassword: () => new Promise(resolve => { release = resolve; }) });
  const pending = f.access.enable(password, { isAuthorized: () => loggedIn });
  await assert.rejects(f.access.enable(password, authorized), withCode('SUDO_VERIFY_BUSY'));
  loggedIn = false;
  release(true);
  await assert.rejects(pending, withCode('SUDO_AUTH_REQUIRED'));
  assert.equal(f.access.snapshot().enabled, false);

  loggedIn = true;
  const next = f.access.enable(password, { isAuthorized: () => loggedIn });
  f.access.disable();
  release(true);
  await assert.rejects(next, withCode('SUDO_POLICY_CHANGED'));
  assert.equal(f.access.snapshot().enabled, false);
});

test('disable during broker issue (including disable then re-enable) revokes the stale capability', async () => {
  let release, closed = 0, callbacks;
  const f = fixture({
    createGrant: async (value, options) => {
      callbacks = options;
      assert.equal(await options.verify(value), true);
      return new Promise(resolve => { release = () => resolve({ environment: { HARBOR_SUDO_TOKEN: 'stale' }, close() { closed++; } }); });
    },
  });
  await f.access.enable(password, authorized);
  const pending = f.access.grant(active);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof release, 'function');
  f.access.disable();
  await f.access.enable(password, authorized);
  assert.equal(callbacks.isActive(), false);
  assert.equal(await callbacks.verify(password), false);
  release();
  await assert.rejects(pending, withCode('SUDO_POLICY_CHANGED'));
  assert.equal(closed, 1);
  assert.equal(f.access.snapshot().enabled, true);
  f.access.close();
});

test('redacts underlying failures and revokes remaining brokers if one close fails', async () => {
  const failed = fixture({ verifyPassword: async () => { throw new Error('secret: ' + password); } });
  await assert.rejects(failed.access.enable(password, authorized), withCode('SUDO_PASSWORD_INVALID'));
  const broken = fixture({ createGrant: async () => { throw new Error('secret: ' + password); } });
  await broken.access.enable(password, authorized);
  await assert.rejects(broken.access.grant(active), withCode('SUDO_GRANT_FAILED'));
  broken.access.close();

  let ids = 0, closed = 0;
  const f = fixture({ createGrant: async () => {
    const id = ++ids;
    return { environment: { HARBOR_SUDO_TOKEN: String(id) }, close() { closed++; if (id === 1) throw new Error('fixture close'); } };
  }});
  await f.access.enable(password, authorized);
  await f.access.grant(active);
  await f.access.grant(active);
  f.access.disable();
  assert.equal(closed, 2);
});
