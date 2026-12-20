import { runReviewWorker } from './review-worker-client.js';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const questionReviewVersion = 1;
export const questionReviewKey = sessionKey => 'workspaceReviewQuestions:' + sessionKey;
export const questionReviews = (store, sessionKey) => store.get(questionReviewKey(sessionKey)) || [];

// Snapshot before dispatch and seal after completion. Git work runs off the HTTP
// thread; a failed review snapshot must not prevent the agent doing its task.
export async function beginQuestionReview(store, session, item) {
  let directory = session.cwd;
  while (directory && !existsSync(join(directory, '.git'))) {
    const parent = dirname(directory);
    if (parent === directory) return;
    directory = parent;
  }
  if (!directory) return;
  const rows = questionReviews(store, session.key), existing = rows.find(row => row.id === item.id);
  if (existing) {
    store.set(questionReviewKey(session.key), rows.map(row => row.id === item.id ? { ...row, status: 'running', endedAt: null } : row));
    return;
  }
  for (const row of rows.filter(row => row.status === 'running')) await endQuestionReview(store, session, row.id, 'interrupted');
  const key = session.key + ':question:' + item.id + ':before';
  try {
    const baseline = await runReviewWorker({ operation: 'capture', cwd: session.cwd, key });
    if (!baseline) return;
    store.set('workspaceReviewBaseline:' + key, baseline);
    const row = { id: item.id, label: String(item.text || item.prompt || '').slice(0, 180), beforeKey: key, cwd: baseline.cwd || session.cwd, startedAt: baseline.at || Date.now(), status: 'running' };
    store.set(questionReviewKey(session.key), [...questionReviews(store, session.key), row]);
  } catch { /* Review availability never changes prompt execution. */ }
}

export async function endQuestionReview(store, session, id, status = 'completed') {
  const row = questionReviews(store, session.key).find(row => row.id === id);
  if (!row || row.status !== 'running') return;
  const key = session.key + ':question:' + id + ':after';
  try {
    const baseline = await runReviewWorker({ operation: 'capture', cwd: row.cwd, key });
    if (baseline) store.set('workspaceReviewBaseline:' + key, baseline);
    store.set(questionReviewKey(session.key), questionReviews(store, session.key).map(item => item.id === id ? { ...item, afterKey: baseline ? key : null, endedAt: Date.now(), status, error: baseline?.error || (!baseline ? 'Không lưu được mốc kết thúc câu hỏi.' : null) } : item));
  } catch {
    store.set(questionReviewKey(session.key), questionReviews(store, session.key).map(item => item.id === id ? { ...item, endedAt: Date.now(), status, error: 'Không lưu được mốc kết thúc câu hỏi.' } : item));
  }
}
