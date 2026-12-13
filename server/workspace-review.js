import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const execute = promisify(execFile);
const limit = 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
async function git(cwd, args, differences = false) {
  try { return (await execute('git', ['--no-pager', '-C', cwd, ...args], { encoding: 'utf8', timeout: 15_000, maxBuffer: limit })).stdout; }
  catch (error) {
    if (differences && error.code === 1) return error.stdout;
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw fail('Diff vượt 1 MB. Thu nhỏ thay đổi trước khi review.');
    throw error;
  }
}

export function createWorkspaceReview(store, sessionFor) {
  async function snapshot(id) {
    const session = sessionFor(id);
    if (!session) throw fail('Không tìm thấy phiên.', 404);
    const cwd = await realpath(session.cwd);
    let repository;
    try { repository = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim(); }
    catch { throw fail('Thư mục phiên chưa thuộc Git repository.'); }
    const flags = ['--no-ext-diff', '--no-textconv', '--binary', '--no-color'];
    let head = true;
    try { await git(cwd, ['rev-parse', '--verify', 'HEAD']); } catch { head = false; }
    let diff = head ? await git(cwd, ['diff', ...flags, 'HEAD', '--', '.'])
      : await git(cwd, ['diff', ...flags, '--cached', '--', '.']) + await git(cwd, ['diff', ...flags, '--', '.']);
    const untracked = (await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.'])).split('\0').filter(Boolean);
    if (untracked.length > 200) throw fail('Quá nhiều file mới. Thêm file không cần review vào .gitignore.');
    for (const name of untracked) {
      const path = resolve(cwd, name);
      const info = await lstat(path);
      if (!info.isSymbolicLink() && (!info.isFile() || !(await realpath(path)).startsWith(cwd + sep) || info.size > limit)) {
        throw fail('File mới vượt giới hạn review hoặc nằm ngoài thư mục phiên.');
      }
      diff += await git(cwd, ['diff', ...flags, '--no-index', '--', '/dev/null', name], true);
      if (Buffer.byteLength(diff) > limit) throw fail('Diff vượt 1 MB. Thu nhỏ thay đổi trước khi review.');
    }
    if (Buffer.byteLength(diff) > limit) throw fail('Diff vượt 1 MB. Thu nhỏ thay đổi trước khi review.');
    const revision = createHash('sha256').update(cwd).update('\0').update(diff).digest('hex');
    const saved = store.get('workspaceReview:' + session.key);
    return { cwd, repository, diff, revision, decision: saved?.revision === revision ? saved : null };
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
