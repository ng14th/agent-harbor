import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';

const limit = 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const sharedMessage = 'Workspace đã được nhiều phiên dùng chung. Tạo phiên mới trong workspace riêng để review đúng thay đổi.';
function git(cwd, args, env = process.env) {
  try { return execFileSync('git', ['--no-pager', '-C', cwd, ...args], { encoding: 'utf8', timeout: 15_000, maxBuffer: limit, env, stdio: ['ignore', 'pipe', 'pipe'] }); }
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
    store.set(key, { cwd, repository, tree: baseline, at: Date.now() });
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
    const key = 'workspaceReviewBaseline:' + id, baseline = store.get(key);
    if (baseline?.repository && baseline.tree && existsSync(join(baseline.repository, '.git'))) {
      const reference = 'refs/harbor/reviews/' + createHash('sha256').update(key).update('\0').update(baseline.cwd).digest('hex');
      git(baseline.repository, ['update-ref', '-d', reference, baseline.tree]);
    }
    for (const entry of [key, 'workspaceReview:' + id]) store.db.prepare('DELETE FROM settings WHERE key=?').run(entry);
  }
}

export function createWorkspaceReview(store, sessionFor) {
  async function snapshot(id) {
    const session = sessionFor(id);
    if (!session) throw fail('Không tìm thấy phiên.', 404);
    if (session.sharedWorkspace) throw fail(sharedMessage, 409);
    captureSessionReview(store, session);
    const baseline = store.get('workspaceReviewBaseline:' + (session.reviewKey || session.key));
    if (!baseline) throw fail('Thư mục phiên chưa thuộc Git repository.');
    if (baseline.shared) throw fail(sharedMessage, 409);
    if (baseline.error) throw fail(baseline.error);
    const cwd = realpathSync(session.cwd);
    if (cwd !== baseline.cwd) throw fail('Workspace của phiên đã thay đổi. Tạo phiên mới để review đúng phạm vi.', 409);
    const current = tree(cwd, baseline.tree);
    const diff = git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--binary', '--no-color', baseline.tree, current, '--', '.']);
    if (Buffer.byteLength(diff) > limit) throw fail('Diff vượt 1 MB. Thu nhỏ thay đổi trước khi review.');
    const revision = createHash('sha256').update(session.key).update('\0').update(cwd).update('\0').update(diff).digest('hex');
    const saved = store.get('workspaceReview:' + session.key);
    return { cwd, repository: baseline.repository, diff, revision, since: baseline.at, decision: saved?.revision === revision ? saved : null };
  }
  return {
    snapshot,
    async decide(id, input = {}) {
      if (!['approved', 'rejected'].includes(input.decision) || typeof input.revision !== 'string' || typeof (input.note ?? '') !== 'string' || (input.note || '').length > 4000) throw fail('Quyết định review không hợp lệ.');
      const current = await snapshot(id);
      if (!current.diff) throw fail('Chưa có thay đổi để review.', 409);
      if (current.revision !== input.revision) throw fail('Code đã thay đổi. Tải lại diff trước khi approve hoặc từ chối.', 409);
      const decision = { revision: current.revision, decision: input.decision, note: (input.note || '').trim(), at: Date.now() };
      store.set('workspaceReview:' + sessionFor(id).key, decision);
      return decision;
    },
  };
}
