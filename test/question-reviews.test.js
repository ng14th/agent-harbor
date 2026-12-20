import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { openStore } from '../server/infrastructure/store.js';
import { captureSessionReview, createWorkspaceReview, clearSessionReviews } from '../server/modules/workspace/workspace-review.js';
import { beginQuestionReview, endQuestionReview, questionReviews } from '../server/modules/workspace/question-reviews.js';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
function fixture(t, initial = true) {
  const root = mkdtempSync('/tmp/harbor-question-review-'), cwd = join(root, 'repo'); mkdirSync(cwd);
  git(cwd, 'init', '-q'); git(cwd, 'config', 'user.name', 'Fixture'); git(cwd, 'config', 'user.email', 'fixture@example.test');
  writeFileSync(join(cwd, 'file.txt'), 'base\n'); if (initial) { git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', 'Initial'); }
  const store = openStore(join(root, 'data')), session = { key: 'session', cwd };
  captureSessionReview(store, session);
  const review = createWorkspaceReview(store, id => id === session.key ? session : null);
  t.after(() => { store.db.close(); rmSync(root, { recursive: true, force: true }); });
  return { cwd, store, session, review };
}

test('question diffs exclude earlier dirty work and remain sealed while later questions edit the same files', async t => {
  const f = fixture(t);
  assert.deepEqual((await f.review.snapshot('session', { mode: 'commit' })).files, []);
  assert.equal((await f.review.snapshot('session', { mode: 'question' })).unavailable, true);
  writeFileSync(join(f.cwd, 'preexisting.txt'), 'not this question\n');
  const index = readFileSync(join(f.cwd, '.git', 'index'));
  await beginQuestionReview(f.store, f.session, { id: 'q1', text: 'First question' });
  writeFileSync(join(f.cwd, 'file.txt'), 'one\n'); mkdirSync(join(f.cwd, 'src')); writeFileSync(join(f.cwd, 'src/a.js'), 'first source\n');
  const active = await f.review.snapshot('session', { mode: 'question' });
  assert.deepEqual(active.files.map(file => file.path), ['file.txt', 'src/a.js']);
  assert.match(active.diff, /\+one/); assert.equal(active.questionId, 'q1');
  await endQuestionReview(f.store, f.session, 'q1');
  writeFileSync(join(f.cwd, 'file.txt'), 'manual between questions\n');
  await beginQuestionReview(f.store, f.session, { id: 'q2', text: 'Second question' });
  writeFileSync(join(f.cwd, 'file.txt'), 'two\n'); rmSync(join(f.cwd, 'src/a.js'));
  await endQuestionReview(f.store, f.session, 'q2');
  const first = await f.review.snapshot('session', { mode: 'question', questionId: 'q1' });
  assert.match(first.diff, /\+one/); assert.doesNotMatch(first.diff, /two|manual between/);
  const second = await f.review.snapshot('session', { mode: 'question', questionId: 'q2' });
  assert.match(second.diff, /-manual between questions/); assert.match(second.diff, /\+two/);
  assert.deepEqual(second.files.map(file => [file.path, file.status]), [['file.txt', 'M'], ['src/a.js', 'D']]);
  assert.equal(second.questions.length, 2);
  await assert.rejects(f.review.snapshot('session', { mode: 'question', questionId: 'other' }), { status: 404 });
  await assert.rejects(f.review.snapshot('session', { mode: 'question', file: '../outside' }), { status: 404 });
  assert.deepEqual(readFileSync(join(f.cwd, '.git', 'index')), index);
});

test('latest commit mode excludes working changes and supports file names, renames and binary metadata', async t => {
  const f = fixture(t), name = 'src/tên file\tline\n.js'; mkdirSync(join(f.cwd, 'src'));
  await beginQuestionReview(f.store, f.session, { id: 'q', text: 'Commit one change' });
  renameSync(join(f.cwd, 'file.txt'), join(f.cwd, 'renamed.txt'));
  writeFileSync(join(f.cwd, name), 'hello\n'); writeFileSync(join(f.cwd, 'image.bin'), Buffer.from([0, 1, 2, 3]));
  writeFileSync(join(f.cwd, ':(glob)*'), 'literal pathspec\n');
  git(f.cwd, 'add', '.'); git(f.cwd, 'commit', '-qm', 'Latest change');
  writeFileSync(join(f.cwd, 'future.txt'), 'not committed\n');
  const commit = await f.review.snapshot('session', { mode: 'commit', file: name });
  assert.equal(commit.commit.subject, 'Latest change'); assert.match(commit.diff, /\+hello/);
  assert.ok(!commit.files.some(file => file.path === 'future.txt'));
  assert.deepEqual(commit.files.find(file => file.status === 'R'), { path: 'renamed.txt', oldPath: 'file.txt', status: 'R', additions: 0, deletions: 0, binary: false });
  assert.equal(commit.files.find(file => file.path === 'image.bin').binary, true);
  const literal = await f.review.snapshot('session', { mode: 'commit', file: ':(glob)*' });
  assert.match(literal.diff, /\+literal pathspec/); assert.doesNotMatch(literal.diff, /\+hello/);
  const renamed = await f.review.snapshot('session', { mode: 'commit', file: 'renamed.txt' });
  assert.equal(renamed.revision, commit.revision); assert.match(renamed.diff, /rename from/);
  await f.review.decide('session', { mode: 'commit', file: name, revision: commit.revision, decision: 'approved' });
  assert.equal((await f.review.snapshot('session', { mode: 'commit' })).decision.decision, 'approved');
  await endQuestionReview(f.store, f.session, 'q');
  const rows = questionReviews(f.store, 'session'); assert.equal(rows.length, 1);
  clearSessionReviews(f.store, ['session']);
  assert.deepEqual(questionReviews(f.store, 'session'), []);
  assert.equal(git(f.cwd, 'for-each-ref', '--format=%(refname)', 'refs/harbor/reviews').trim(), '');
  assert.equal(f.store.db.prepare("SELECT count(*) AS n FROM settings WHERE key LIKE 'workspaceReview:%'").get().n, 0);
});

test('latest commit supports a first commit and a merge relative to its first parent', async t => {
  const f = fixture(t, false);
  assert.deepEqual((await f.review.snapshot('session', { mode: 'commit' })).files, []);
  git(f.cwd, 'add', '.'); git(f.cwd, 'commit', '-qm', 'Root commit');
  const root = await f.review.snapshot('session', { mode: 'commit' });
  assert.equal(root.files[0].status, 'A'); assert.match(root.diff, /\+base/);
  const main = git(f.cwd, 'branch', '--show-current').trim();
  git(f.cwd, 'checkout', '-qb', 'feature'); writeFileSync(join(f.cwd, 'file.txt'), 'feature\n');
  git(f.cwd, 'add', '.'); git(f.cwd, 'commit', '-qm', 'Feature change'); git(f.cwd, 'checkout', '-q', main);
  writeFileSync(join(f.cwd, 'main.txt'), 'main branch\n'); git(f.cwd, 'add', '.'); git(f.cwd, 'commit', '-qm', 'Main change');
  git(f.cwd, 'merge', '-q', '--no-ff', 'feature', '-m', 'Merge feature');
  const merge = await f.review.snapshot('session', { mode: 'commit' });
  assert.equal(merge.commit.subject, 'Merge feature'); assert.deepEqual(merge.files.map(file => file.path), ['file.txt']);
  assert.match(merge.diff, /-base/); assert.match(merge.diff, /\+feature/);
});

test('an oversized file diff keeps its entry in the scoped file tree', async t => {
  const f = fixture(t);
  await beginQuestionReview(f.store, f.session, { id: 'large', text: 'Large tracked file' });
  writeFileSync(join(f.cwd, 'file.txt'), 'large line\n'.repeat(120_000));
  await endQuestionReview(f.store, f.session, 'large');
  const result = await f.review.snapshot('session', { mode: 'question' });
  assert.equal(result.files[0].path, 'file.txt'); assert.equal(result.files[0].additions, 120_000);
  assert.equal(result.diff, ''); assert.match(result.fileError, /1 MB/);
});
