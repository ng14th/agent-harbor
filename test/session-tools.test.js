import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createWorkspaceReview, captureSessionReview, markSharedSessionReviews, clearSessionReviews } from '../server/modules/workspace/workspace-review.js';
import { previewTarget, rewritePreview } from '../server/modules/workspace/web-preview.js';
import { createMonitor } from '../server/index.js';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
async function listen(server) { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return server.address().port; }
function repository(cwd) {
  mkdirSync(cwd, { recursive: true }); git(cwd, 'init', '-q'); git(cwd, 'config', 'user.email', 'fixture@example.test'); git(cwd, 'config', 'user.name', 'Fixture');
  writeFileSync(join(cwd, 'file.txt'), 'before\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', 'Initial');
}

test('deleting session memory removes only its review references and metadata without changing project files or index', () => {
  const root = mkdtempSync('/tmp/tm-review-clear-');
  try {
    const cwd = join(root, 'repo'); repository(cwd);
    const saved = new Map(), store = { get: key => saved.get(key), set: (key, value) => saved.set(key, value), settings: {
      delete: key => saved.delete(key),
      deletePrefix: prefix => { for (const key of saved.keys()) if (key.startsWith(prefix)) saved.delete(key); },
    } };
    for (const key of ['deleted', 'kept']) { captureSessionReview(store, { key, cwd }); store.set('workspaceReview:' + key, { note: key }); store.set('workspaceReview:' + key + ':question', { note: key }); }
    const index = readFileSync(join(cwd, '.git', 'index')), references = git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/harbor/reviews').trim().split('\n');
    assert.equal(references.length, 2);
    clearSessionReviews(store, ['deleted']);
    assert.equal(store.get('workspaceReviewBaseline:deleted'), undefined); assert.equal(store.get('workspaceReview:deleted'), undefined);
    assert.ok(store.get('workspaceReviewBaseline:kept')); assert.ok(store.get('workspaceReview:kept'));
    assert.equal(store.get('workspaceReview:deleted:question'), undefined); assert.ok(store.get('workspaceReview:kept:question'));
    assert.equal(git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/harbor/reviews').trim().split('\n').length, 1);
    assert.equal(readFileSync(join(cwd, 'file.txt'), 'utf8'), 'before\n'); assert.deepEqual(readFileSync(join(cwd, '.git', 'index')), index);
    rmSync(cwd, { recursive: true, force: true });
    clearSessionReviews(store, ['kept']); assert.equal(store.get('workspaceReviewBaseline:kept'), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('review includes staged, unstaged, new and binary files; decisions bind to the exact diff and shared team scope', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-review-'));
  try {
    const cwd = join(root, 'repo'); repository(cwd);
    const saved = new Map(), store = { get: key => saved.get(key), set: (key, value) => saved.set(key, value) };
    captureSessionReview(store, { key: 'shared', cwd });
    writeFileSync(join(cwd, 'staged.txt'), 'staged\n'); git(cwd, 'add', '.');
    writeFileSync(join(cwd, 'file.txt'), 'after\n'); writeFileSync(join(cwd, 'new file.txt'), '<script>literal</script>\n');
    writeFileSync(join(cwd, 'image.bin'), Buffer.from([0, 1, 2, 3])); symlinkSync('/etc/hosts', join(cwd, 'link'));
    const sessionFor = id => ['terminal', 'team'].includes(id) ? { key: 'shared', cwd } : null;
    const review = createWorkspaceReview(store, sessionFor), snapshot = await review.snapshot('terminal');
    for (const text of ['+after', '+staged', '+<script>literal</script>', 'GIT binary patch', '+/etc/hosts']) assert.ok(snapshot.diff.includes(text), text);
    assert.ok(!snapshot.diff.includes('127.0.0.1\tlocalhost'));
    await review.decide('terminal', { revision: snapshot.revision, decision: 'approved', note: 'Reviewed' });
    assert.equal((await review.snapshot('team')).decision.decision, 'approved');
    assert.equal(readFileSync(join(cwd, 'file.txt'), 'utf8'), 'after\n');
    writeFileSync(join(cwd, 'image.bin'), Buffer.from([0, 1, 2, 4]));
    assert.equal((await review.snapshot('team')).decision, null);
    await assert.rejects(review.decide('terminal', { revision: snapshot.revision, decision: 'rejected' }), { status: 409 });
    const next = await review.snapshot('team'); await review.decide('team', { revision: next.revision, decision: 'rejected' });
    assert.equal((await createWorkspaceReview(store, sessionFor).snapshot('terminal')).decision.decision, 'rejected');
    await assert.rejects(review.snapshot('missing'), { status: 404 });
    await assert.rejects(review.decide('team', { decision: 'delete', revision: next.revision }), { status: 400 });
    const sub = join(cwd, 'sub'); mkdirSync(sub); captureSessionReview(store, { key: 'sub', cwd: sub }); writeFileSync(join(sub, 'own.txt'), 'only scoped file');
    const scoped = createWorkspaceReview(store, () => ({ key: 'sub', cwd: sub }));
    assert.match((await scoped.snapshot('sub')).diff, /only scoped file/);
    assert.doesNotMatch((await scoped.snapshot('sub')).diff, /\+after/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('review handles a repository without commits and refuses oversized changes', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'harbor-review-new-'));
  try {
    git(cwd, 'init', '-q');
    const saved = new Map(), store = { get: key => saved.get(key), set: (key, value) => saved.set(key, value) };
    captureSessionReview(store, { key: 'new', cwd });
    writeFileSync(join(cwd, 'new.txt'), 'first change'); git(cwd, 'add', '.');
    const review = createWorkspaceReview(store, () => ({ key: 'new', cwd }));
    assert.match((await review.snapshot('new')).diff, /\+first change/);
    writeFileSync(join(cwd, 'large.txt'), 'x'.repeat(1024 * 1024 + 1));
    await assert.rejects(review.snapshot('new'), { status: 400 });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('a runtime shared flag blocks decisions before capturing an ambiguous baseline', async () => {
  const review = createWorkspaceReview({ get() {}, set() { assert.fail('Must not save an ambiguous approval'); } }, () => ({ key: 'first', cwd: '/unused', sharedWorkspace: true }));
  await assert.rejects(review.decide('first', { decision: 'approved', revision: 'global' }), { status: 409 });
});

test('review excludes pre-session changes, preserves the real index and persists the baseline through restart', async () => {
  const cwd = mkdtempSync('/tmp/tm-review-baseline-');
  try {
    repository(cwd); writeFileSync(join(cwd, 'file.txt'), 'before session\n');
    writeFileSync(join(cwd, 'existing.txt'), 'other session file\n');
    const index = readFileSync(join(cwd, '.git', 'index'));
    const saved = new Map(), store = { get: key => saved.get(key), set: (key, value) => saved.set(key, value) };
    captureSessionReview(store, { key: 'first', cwd });
    writeFileSync(join(cwd, 'file.txt'), 'first session edit\n');
    const sessionFor = id => ({ key: id, cwd });
    const one = createWorkspaceReview(store, sessionFor), first = await one.snapshot('first');
    assert.match(first.diff, /-before session/); assert.match(first.diff, /\+first session edit/);
    assert.doesNotMatch(first.diff, /other session file/);
    captureSessionReview(store, { key: 'second', cwd });
    assert.equal((await one.snapshot('second')).diff, '');
    assert.notEqual(first.revision, (await one.snapshot('second')).revision);
    assert.deepEqual(readFileSync(join(cwd, '.git', 'index')), index);
    const restarted = createWorkspaceReview(store, sessionFor);
    assert.equal((await restarted.snapshot('first')).diff, first.diff);
    await assert.rejects(restarted.decide('second', { revision: first.revision, decision: 'approved' }), { status: 409 });
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('deleting a shared-workspace sibling never reattributes its edits to the remaining session', async () => {
  const cwd = mkdtempSync('/tmp/tm-review-ambiguous-');
  try {
    repository(cwd);
    const saved = new Map(), store = { get: key => saved.get(key), set: (key, value) => saved.set(key, value) };
    for (const key of ['first', 'second']) captureSessionReview(store, { key, cwd });
    markSharedSessionReviews(store, [{ id: 'first', cwd }, { id: 'second', cwd }]);
    writeFileSync(join(cwd, 'file.txt'), 'second session edit\n');
    const remaining = createWorkspaceReview(store, id => id === 'first' ? { key: 'first', cwd } : null);
    const result = await remaining.snapshot('first');
    assert.match(result.diff, /\+second session edit/); assert.equal(result.sharedWorkspace, true); assert.equal(result.decision, null);
    for (const decision of ['approved', 'rejected']) await assert.rejects(remaining.decide('first', { revision: result.revision, decision }), { status: 409 });
    const newSession = createWorkspaceReview(store, () => ({ key: 'new', cwd }));
    assert.equal((await newSession.snapshot('new')).diff, '');
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('shared-workspace snapshots retain committed changes and block queued approvals after sharing begins', async () => {
  const cwd = mkdtempSync('/tmp/tm-review-shared-diff-');
  try {
    repository(cwd);
    const saved = new Map(), store = { get: key => saved.get(key), set: (key, value) => saved.set(key, value) };
    const session = { key: 'first', cwd };
    captureSessionReview(store, session);
    writeFileSync(join(cwd, 'file.txt'), 'committed session change\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', 'Session changes');
    const index = readFileSync(join(cwd, '.git', 'index'));
    const review = createWorkspaceReview(store, () => session), first = await review.snapshot('first');
    assert.match(first.diff, /\+committed session change/); assert.equal(first.sharedWorkspace, false);
    await review.decide('first', { revision: first.revision, decision: 'approved' });
    const pending = review.snapshot('first');
    const approval = review.decide('first', { revision: first.revision, decision: 'approved', note: 'Must not replace prior decision' });
    const rejected = assert.rejects(approval, { status: 409 });
    session.sharedWorkspace = true;
    const result = await pending;
    assert.match(result.diff, /\+committed session change/); assert.equal(result.sharedWorkspace, true); assert.equal(result.decision, null);
    await rejected;
    assert.equal(saved.get('workspaceReview:first').note, '');
    assert.equal(git(cwd, 'status', '--porcelain'), ''); assert.deepEqual(readFileSync(join(cwd, '.git', 'index')), index);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('preview validates loopback destinations and rewrites local assets without modifying binary data', () => {
  assert.deepEqual(previewTarget('http://localhost:5173/demo?q=1#section'), { port: 5173, path: '/demo?q=1#section' });
  for (const url of ['https://localhost:5173', 'http://example.com:5173', 'http://127.0.0.2:5173', 'http://user:pass@localhost:5173', 'http://localhost:22', 'http://localhost:4310']) assert.throws(() => previewTarget(url, [4310]));
  const prefix = '/preview/token/';
  const source = '<script type="module" src="/src/main.js"></script><img src="http://localhost:5173/a.png"><a href="nested/page">next</a>';
  const rewritten = rewritePreview(Buffer.from(source), 'text/html', prefix, 5173).toString();
  assert.match(rewritten, /src="\/preview\/token\/src\/main.js"/); assert.match(rewritten, /src="\/preview\/token\/a.png"/); assert.match(rewritten, /href="nested\/page"/);
  const bytes = Buffer.from([0, 255, 1]); assert.deepEqual(rewritePreview(bytes, 'image/png', prefix, 5173), bytes);
});

test('authenticated local and SSH sessions expose review and isolated preview, with revocation and safe redirects', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-session-tools-'));
  let monitor, cookie, base; const sessions = [];
  const web = createServer(async (req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { Location: '/next' }); res.end(); return; }
    if (req.url === '/external') { res.writeHead(302, { Location: 'http://example.com/' }); res.end(); return; }
    if (req.url === '/echo') { const chunks = []; for await (const chunk of req) chunks.push(chunk); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ body: Buffer.concat(chunks).toString(), cookie: req.headers.cookie || '', userAgent: req.headers['user-agent'] })); return; }
    res.setHeader('Content-Type', req.url.endsWith('.js') ? 'text/javascript' : 'text/html');
    res.setHeader('Set-Cookie', 'tm_session=untrusted'); res.end(req.url.endsWith('.js') ? 'export const value = 42;' : '<html><head><script type="module" src="/app.js"></script></head><body>LOCAL_PREVIEW</body></html>');
  });
  const webPort = await listen(web);
  try {
    const cwd = join(root, 'repo'); repository(cwd); writeFileSync(join(cwd, 'file.txt'), 'review me\n');
    writeFileSync(join(cwd, 'report.md'), '# Mobile report\n\nĐọc trên điện thoại');
    const ssh = join(root, 'ssh');
    writeFileSync(ssh, `#!${process.execPath}\nconst cp=require('node:child_process');const child=cp.spawn('/bin/sh',['-c',process.argv.at(-1)],{env:{...process.env,DATA_DIR:${JSON.stringify(join(root, 'remote-data'))},HOME:${JSON.stringify(root)},SHELL:'/bin/sh'},stdio:['pipe','pipe','inherit']});child.stdout.pipe(process.stdout);process.stdin.pipe(child.stdin);process.on('SIGTERM',()=>child.kill('SIGTERM'));child.on('exit',code=>process.exit(code||0));\n`, { mode: 0o700 });
    const reserve = createServer(); const port = await listen(reserve); await new Promise(resolve => reserve.close(resolve));
    monitor = await createMonitor({ port, dataDir: join(root, 'data'), usageHome: root, noVite: true, sshCommand: ssh });
    await listenOn(monitor.server, port); base = 'http://127.0.0.1:' + port; cookie = 'tm_session=' + monitor.store.login().token;
    async function call(path, method = 'GET', body, serverId = 'local', auth = true) {
      const response = await fetch(base + '/api' + path, { method, headers: { Origin: base, Cookie: auth ? cookie : '', 'Content-Type': 'application/json', 'X-Harbor-Server': serverId }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() };
    }
    assert.equal((await call('/session-tools/missing/changes', 'GET', undefined, 'local', false)).status, 401);
    assert.equal((await call('/session-tools/missing/changes')).status, 404);
    assert.equal((await call('/session-tools/missing/document?source=report.md', 'GET', undefined, 'local', false)).status, 401);
    assert.equal((await call('/session-tools/missing/document?source=report.md')).status, 404);
    const profile = await call('/servers', 'POST', { name: 'SSH preview', host: 'fixture', appPath: resolve('.') });
    assert.equal(profile.status, 201);
    for (const serverId of ['local', profile.body.id]) {
      const created = await call('/sessions', 'POST', { name: 'Tools fixture', provider: 'shell', cwd }, serverId);
      assert.equal(created.status, 201, JSON.stringify(created)); sessions.push({ id: created.body.id, serverId });
      writeFileSync(join(cwd, 'file.txt'), 'review me ' + serverId + '\n');
      const endpoint = '/session-tools/' + created.body.id;
      const document = await call(endpoint + '/document?source=report.md', 'GET', undefined, serverId);
      assert.equal(document.status, 200, JSON.stringify(document)); assert.match(document.body.content, /Đọc trên điện thoại/);
      assert.equal((await call(endpoint + '/document?source=file.txt', 'GET', undefined, serverId)).status, 400);
      const snapshot = await call(endpoint + '/changes', 'GET', undefined, serverId); assert.equal(snapshot.status, 200); assert.match(snapshot.body.diff, /\+review me/);
      assert.equal((await call(endpoint + '/changes', 'POST', { revision: snapshot.body.revision, decision: 'approved' }, serverId)).status, 200);
      assert.equal((await call(endpoint + '/changes', 'GET', undefined, serverId)).body.decision.decision, 'approved');
      git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', 'Scoped review ' + serverId);
      writeFileSync(join(cwd, 'later-' + serverId + '.txt'), 'not committed\n');
      const commit = await call(endpoint + '/changes?mode=commit&file=file.txt', 'GET', undefined, serverId);
      assert.equal(commit.status, 200); assert.equal(commit.body.mode, 'commit');
      assert.ok(commit.body.files.some(file => file.path === 'file.txt')); assert.ok(!commit.body.files.some(file => file.path === 'later-' + serverId + '.txt'));
      assert.match(commit.body.diff, /\+review me/);
      const missingQuestion = await call(endpoint + '/changes?mode=question', 'GET', undefined, serverId);
      assert.equal(missingQuestion.status, 200); assert.equal(missingQuestion.body.unavailable, true); assert.deepEqual(missingQuestion.body.files, []);
      const preview = await call(endpoint + '/preview', 'POST', { url: `http://localhost:${webPort}/` }, serverId); assert.equal(preview.status, 200, JSON.stringify(preview));
      const response = await fetch(base + preview.body.url);
      assert.equal(response.status, 200); assert.equal(response.headers.get('set-cookie'), null); assert.equal(response.headers.get('x-frame-options'), null);
      assert.match(response.headers.get('content-security-policy'), /sandbox allow-scripts/); assert.equal(response.headers.get('access-control-allow-origin'), '*');
      const html = await response.text(); assert.match(html, /LOCAL_PREVIEW/); assert.ok(html.includes(preview.body.url + 'app.js'));
      assert.equal((await fetch(base + preview.body.url + 'app.js')).status, 200);
      const echo = await fetch(base + preview.body.url + 'echo', { method: 'POST', headers: { Origin: 'null', Cookie: cookie, 'Content-Type': 'application/json', 'User-Agent': 'Mobile-Preview-Fixture' }, body: '{"preview":true}' });
      assert.deepEqual(await echo.json(), { body: '{"preview":true}', cookie: '', userAgent: 'Mobile-Preview-Fixture' });
      const redirect = await fetch(base + preview.body.url + 'redirect', { redirect: 'manual' }); assert.equal(redirect.headers.get('location'), preview.body.url + 'next');
      assert.equal((await fetch(base + preview.body.url + 'external', { redirect: 'manual' })).status, 400);
      await call('/session-previews/' + preview.body.token, 'DELETE', undefined, serverId);
      assert.equal((await fetch(base + preview.body.url)).status, 401);
      const sibling = await call('/sessions', 'POST', { name: 'Shared tools fixture', provider: 'shell', cwd }, serverId);
      assert.equal(sibling.status, 201);
      const shared = await call(endpoint + '/changes', 'GET', undefined, serverId);
      assert.equal(shared.status, 200); assert.equal(shared.body.sharedWorkspace, true);
      assert.match(shared.body.diff, /\+review me/); assert.equal(shared.body.decision, null);
      for (const decision of ['approved', 'rejected']) assert.equal((await call(endpoint + '/changes', 'POST', { revision: shared.body.revision, decision }, serverId)).status, 409);
      await call('/sessions/' + sibling.body.id, 'DELETE', undefined, serverId);
      assert.equal((await call(endpoint + '/changes', 'GET', undefined, serverId)).body.sharedWorkspace, true);
      await call('/sessions/' + created.body.id, 'DELETE', undefined, serverId);
    }
    assert.equal((await fetch(base + '/preview/invalid/')).status, 401);
  } finally {
    if (monitor) { for (const session of monitor.terminals.list()) monitor.terminals.remove(session.id); await monitor.close(); }
    await new Promise(resolve => web.close(resolve)); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

async function listenOn(server, port) { await new Promise(resolve => server.listen(port, '127.0.0.1', resolve)); }
