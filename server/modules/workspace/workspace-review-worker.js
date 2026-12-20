import { parentPort, workerData } from 'node:worker_threads';
import { buildReviewDiff, buildScopedReview, captureReviewSnapshot } from './workspace-review.js';

try {
  const value = workerData.operation === 'capture' ? captureReviewSnapshot(workerData.cwd, workerData.key) : workerData.operation === 'scoped' ? buildScopedReview(workerData.cwd, workerData.options) : buildReviewDiff(workerData.cwd, workerData.baseline);
  parentPort.postMessage({ value });
} catch (error) {
  parentPort.postMessage({
    status: error.status || 400,
    error: error.status ? error.message : 'Không đọc được thay đổi Git trong thư mục phiên.',
  });
}
