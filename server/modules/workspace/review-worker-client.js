import { Worker } from 'node:worker_threads';

let active = 0;
const waiting = [];
export async function runReviewWorker(data) {
  if (active === 2) await new Promise(resolve => waiting.push(resolve)); else active++;
  try { return await new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./workspace-review-worker.js', import.meta.url), { workerData: data, execArgv: [] });
    let result, failure;
    worker.once('message', message => { result = message; });
    worker.once('error', error => { failure = error; });
    worker.once('exit', code => {
      if (failure) return reject(failure);
      if (code || !result) return reject(new Error('Git review worker stopped.'));
      if (result.error) return reject(Object.assign(new Error(result.error), { status: result.status || 400 }));
      resolve(result.value);
    });
  }); } finally {
    const next = waiting.shift();
    if (next) next(); else active--;
  }
}
