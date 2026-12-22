import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function sharedConversationScope(job) {
  const directory = join(job.path, 'shared-conversation');
  return { root: directory, directory };
}

export function sharedConversationReference(job, messages, cursor) {
  if (!messages.length) return [];
  const { directory } = sharedConversationScope(job);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // One message per line keeps absolute message indexes usable for ranged reads.
  const text = '[\n' + messages.map(message => JSON.stringify(message)).join(',\n') + '\n]\n';
  const path = join(directory, createHash('sha256').update(text).digest('hex') + '.json');
  try { writeFileSync(path, text, { mode: 0o600, flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return { path, firstMessageIndex: cursor, messageCount: Math.max(0, messages.length - cursor),
    ...(cursor < messages.length ? { start_line: cursor + 2, end_line: messages.length + 1 } : {}) };
}
