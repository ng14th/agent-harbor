import { parentPort, workerData } from 'node:worker_threads';
import { buildReviewDiff } from './workspace-review.js';

try {
  parentPort.postMessage({ diff: buildReviewDiff(workerData.cwd, workerData.baseline) });
} catch (error) {
  parentPort.postMessage({
    status: error.status || 400,
    error: error.status ? error.message : 'Không đọc được thay đổi Git trong thư mục phiên.',
  });
}
