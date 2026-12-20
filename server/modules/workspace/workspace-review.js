import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { runReviewWorker } from './review-worker-client.js';
import { questionReviews, questionReviewKey } from './question-reviews.js';
import { gitDiffFiles } from '../../../shared/git-diff-files.js';

const limit = 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const sharedMessage = 'Workspace đã được nhiều phiên dùng chung. Tạo phiên mới trong workspace riêng để review đúng thay đổi.';
function git(cwd, args, env = process.env) {
  try { return execFileSync('git', ['--no-pager', '--literal-pathspecs', '-C', cwd, ...args], { encoding: 'utf8', timeout: 15_000, maxBuffer: limit, env, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (error) {
    if (error.code === 'ENOBUFS') throw fail('Diff vượt 1 MB. Thu nhỏ thay đổi trước khi review.');
    throw error;
  }
}
function tree(cwd, baseline) {
  const untracked = git(cwd, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']).split('\0').filter(Boolean);
  if (untracked.length > 200) throw fail('Quá nhiều file mới. Thêm file không cần review vào .gitignore.');
  for (const name of untracked) {
    const path = resolve(cwd, name), info = lstatSync(path);
    if (!info.isSymbolicLink() && (!info.isFile() || !realpathSync(path).startsWith(cwd + sep) || info.size > limit)) throw fail('File mới vượt giới hạn review hoặc nằm ngoài thư mục phiên.');
  }
  const temporary = mkdtempSync(join(tmpdir(), 'harbor-review-index-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(temporary, 'index') };
    if (baseline) git(cwd, ['read-tree', baseline], env);
    else git(cwd, ['read-tree', '--empty'], env);
    git(cwd, ['add', '-A', '--', '.'], env);
    return git(cwd, ['write-tree'], env).trim();
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

// The private index records a baseline without staging or changing user files.
export function captureSessionReview(store, session) {
  const key = 'workspaceReviewBaseline:' + (session.reviewKey || session.key);
  if (store.get(key)) return;
  let cwd, repository;
  try { cwd = realpathSync(session.cwd); repository = git(cwd, ['rev-parse', '--show-toplevel']).trim(); }
  catch { return; }
  try {
    let head; try { head = git(cwd, ['rev-parse', '--verify', 'HEAD']).trim(); } catch {}
    const baseline = tree(cwd, head);
    const reference = 'refs/harbor/reviews/' + createHash('sha256').update(key).update('\0').update(cwd).digest('hex');
    git(cwd, ['update-ref', reference, baseline]);
    store.set(key, { cwd, repository, tree: baseline, head: head || null, at: Date.now() });
  } catch (error) { store.set(key, { cwd, error: error.status ? error.message : 'Không tạo được mốc review riêng cho phiên.' }); }
}

export function markSharedSessionReviews(store, sessions) {
  const contains = (parent, child) => { const path = relative(parent, child); return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path); };
  for (const session of sessions) {
    if (!sessions.some(other => other.id !== session.id && (contains(session.cwd, other.cwd) || contains(other.cwd, session.cwd)))) continue;
    const key = 'workspaceReviewBaseline:' + session.id, baseline = store.get(key);
    if (baseline && !baseline.shared) store.set(key, { ...baseline, shared: true });
  }
}

export function clearSessionReviews(store, ids) {
  for (const id of ids) {
    const questions = questionReviews(store, id);
    if (questions.length) clearSessionReviews(store, questions.flatMap(row => [row.beforeKey, row.afterKey].filter(Boolean)));
    const key = 'workspaceReviewBaseline:' + id, baseline = store.get(key);
    if (baseline?.repository && baseline.tree && existsSync(join(baseline.repository, '.git'))) {
      const reference = 'refs/harbor/reviews/' + createHash('sha256').update(key).update('\0').update(baseline.cwd).digest('hex');
      git(baseline.repository, ['update-ref', '-d', reference, baseline.tree]);
    }
    for (const entry of [key, 'workspaceReview:' + id, questionReviewKey(id)]) store.db.prepare('DELETE FROM settings WHERE key=?').run(entry);
    const prefix = 'workspaceReview:' + id + ':';
    store.db.prepare('DELETE FROM settings WHERE substr(key,1,?)=?').run(prefix.length, prefix);
  }
}

// Only the child worker executes these synchronous Git/file operations during a review.
// Session creation still records the baseline before launching the agent.
export function buildReviewDiff(cwd, baseline) {
  const current = tree(cwd, baseline);
  const diff = git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--binary', '--no-color', baseline, current, '--', '.']);
  if (Buffer.byteLength(diff) > limit) throw fail('Diff vượt 1 MB. Thu nhỏ thay đổi trước khi review.');
  return diff;
}

export function captureReviewSnapshot(cwd, key) {
  let result = null;
  captureSessionReview({ get: () => null, set: (_key, value) => { result = value; } }, { key, cwd });
  return result;
}

export function buildScopedReview(cwd, { mode, baseline, target, file, since, initialHead }) {
  let commit = null, args, revision;
  if (mode === 'commit') {
    try {
      const [hash, subject, seconds] = git(cwd, ['show', '-s', '--format=%H%x00%s%x00%ct', 'HEAD']).trim().split('\0');
      commit = { hash, subject, at: Number(seconds) * 1000 };
    } catch { return { diff: '', files: [], commit: null, target: null }; }
    if (commit.hash === initialHead || since && commit.at + 999 < since) return { diff: '', files: [], commit: null, target: commit.hash };
    args = ['show', '--format=', '--first-parent', '--no-ext-diff', '--no-textconv', '--find-renames', commit.hash]; revision = commit.hash;
  } else {
    revision = target || tree(cwd, baseline);
    args = ['diff', '--no-ext-diff', '--no-textconv', '--find-renames', baseline, revision];
  }
  const files = gitDiffFiles(git(cwd, [...args, '--relative', '--name-status', '-z', '--', '.']), git(cwd, [...args, '--relative', '--numstat', '-z', '--', '.']));
  const selected = file ? files.find(row => row.path === file) : files[0];
  if (file && !selected) throw fail('File không thuộc thay đổi đã chọn.', 404);
  let diff = '', fileError = null;
  if (selected) {
    try { diff = git(cwd, [...args, '--relative', '--no-ext-diff', '--no-textconv', '--binary', '--no-color', '--', ...new Set([selected.oldPath, selected.path].filter(Boolean))]); }
    catch (error) { fileError = error.status ? error.message : 'Không đọc được diff của file.'; }
  }
  return { diff, files, selectedFile: selected?.path || null, fileError, commit, target: revision };
}

// Two workers per monitor, one operation per workspace. Never share a previously
// computed diff with a decision, even if an identical GET is in progress.
function reviewQueue() {
  const active = new Set(), waiting = [];
  function drain() {
    while (active.size < 2) {
      const index = waiting.findIndex(task => !active.has(task.cwd));
      if (index < 0) return;
      const [task] = waiting.splice(index, 1);
      active.add(task.cwd);
      Promise.resolve().then(task.run).then(task.resolve, task.reject).finally(() => {
        active.delete(task.cwd);
        drain();
      });
    }
  }
  return (cwd, run) => new Promise((resolve, reject) => {
    if (waiting.length >= 16) return reject(fail('Có quá nhiều yêu cầu review. Hãy thử lại sau.', 429));
    waiting.push({ cwd, run, resolve, reject });
    drain();
  });
}

export function createWorkspaceReview(store, sessionFor) {
  const enqueue = reviewQueue();
  const changed = () => fail('Workspace của phiên đã thay đổi. Tạo phiên mới để review đúng phạm vi.', 409);
  function scope(id) {
    const session = sessionFor(id);
    if (!session) throw fail('Không tìm thấy phiên.', 404);
    return session;
  }
  async function review(id, input, options = {}) {
    if (options.mode !== undefined && !['question', 'commit'].includes(options.mode) || options.questionId !== undefined && (typeof options.questionId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(options.questionId)) || options.file !== undefined && (typeof options.file !== 'string' || options.file.length > 4096)) throw fail('Phạm vi diff không hợp lệ.');
    const session = scope(id);
    if (input && session.sharedWorkspace) throw fail(sharedMessage, 409);
    captureSessionReview(store, session);
    const key = 'workspaceReviewBaseline:' + (session.reviewKey || session.key);
    const baseline = store.get(key);
    if (!baseline) throw fail('Thư mục phiên chưa thuộc Git repository.');
    let sharedWorkspace = Boolean(session.sharedWorkspace || baseline.shared);
    if (input && sharedWorkspace) throw fail(sharedMessage, 409);
    if (baseline.error) throw fail(baseline.error);
    const cwd = realpathSync(session.cwd);
    if (cwd !== baseline.cwd) throw changed();
    const questions = questionReviews(store, session.key);
    const question = options.mode === 'question' ? options.questionId ? questions.find(row => row.id === options.questionId) : questions.at(-1) : null;
    if (options.questionId && !question) throw fail('Không tìm thấy mốc câu hỏi trong phiên.', 404);
    const before = question && store.get('workspaceReviewBaseline:' + question.beforeKey);
    const after = question?.status !== 'running' && question?.afterKey && store.get('workspaceReviewBaseline:' + question.afterKey);
    if (question && (question.cwd !== cwd || !before || before.error || question.status !== 'running' && (!after || after.error || question.error))) throw fail(question.error || before?.error || after?.error || 'Thiếu mốc Git của câu hỏi này.');
    function revalidate() {
      const latest = scope(id), saved = store.get(key);
      sharedWorkspace ||= Boolean(latest.sharedWorkspace || saved?.shared);
      if (input && sharedWorkspace) throw fail(sharedMessage, 409);
      if (latest.key !== session.key || latest.reviewKey !== session.reviewKey || realpathSync(latest.cwd) !== cwd ||
          !saved || saved.error || saved.cwd !== cwd || saved.repository !== baseline.repository ||
          saved.tree !== baseline.tree || saved.at !== baseline.at) throw changed();
      if (question) {
        const latestQuestion = questionReviews(store, session.key).find(row => row.id === question.id);
        if (!latestQuestion || latestQuestion.beforeKey !== question.beforeKey || latestQuestion.afterKey !== question.afterKey || latestQuestion.status !== question.status) throw Object.assign(fail('Mốc câu hỏi đã cập nhật. Làm mới diff.', 409), { code: 'QUESTION_SNAPSHOT_UPDATED' });
      }
    }
    return enqueue(cwd, async () => {
      revalidate();
      const details = options.mode === 'question' && !question ? { diff: '', files: [], selectedFile: null, target: null, unavailable: true } : options.mode ? await runReviewWorker({ operation: 'scoped', cwd, options: { mode: options.mode, baseline: before?.tree, target: after?.tree, file: options.file, since: baseline.at, initialHead: baseline.head } }) : { diff: await runReviewWorker({ cwd, baseline: baseline.tree }) };
      const { diff } = details;
      revalidate();
      const identity = options.mode ? JSON.stringify([options.mode, question?.id, before?.tree, details.target]) : diff;
      const revision = createHash('sha256').update(session.key).update('\0').update(cwd).update('\0').update(identity).digest('hex');
      const decisionKey = 'workspaceReview:' + session.key + (options.mode ? ':' + options.mode + ':' + (question?.id || details.target || 'none') : '');
      if (input) {
        if (!diff) throw fail('Chưa có thay đổi để review.', 409);
        if (revision !== input.revision) throw fail('Code đã thay đổi. Tải lại diff trước khi approve hoặc từ chối.', 409);
        const decision = { revision, decision: input.decision, note: (input.note || '').trim(), at: Date.now() };
        store.set(decisionKey, decision);
        return decision;
      }
      const saved = store.get(decisionKey);
      return { cwd, repository: baseline.repository, ...details, revision, since: before?.at || baseline.at, sharedWorkspace, decision: !sharedWorkspace && saved?.revision === revision ? saved : null,
        ...(options.mode ? { mode: options.mode, questionId: question?.id || null, questions: questions.map(({ id, label, startedAt, endedAt, status }) => ({ id, label, startedAt, endedAt, status })) } : {}),
      };
    });
  }
  return {
    async snapshot(id, options) {
      try { return await review(id, null, options); }
      catch (error) { if (error.code === 'QUESTION_SNAPSHOT_UPDATED') return review(id, null, options); throw error; }
    },
    async decide(id, input = {}) {
      if (!['approved', 'rejected'].includes(input.decision) || typeof input.revision !== 'string' || typeof (input.note ?? '') !== 'string' || (input.note || '').length > 4000) throw fail('Quyết định review không hợp lệ.');
      return review(id, input, { mode: input.mode, questionId: input.questionId, file: input.file });
    },
  };
}
