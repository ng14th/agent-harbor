import { writeFileSync, linkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function queueTeamPrompt(path, prompt) {
  const temporary = join(path, `.prompt-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify({ prompt }), { mode: 0o600, flag: 'wx' });
    linkSync(temporary, join(path, 'next-prompt.json'));
  } catch (cause) {
    const error = new Error(cause.code === 'EEXIST' ? 'Đã có yêu cầu đang chờ xử lý.' : 'Không lưu được yêu cầu tiếp theo.');
    error.status = cause.code === 'EEXIST' ? 409 : 400;
    throw error;
  } finally { rmSync(temporary, { force: true }); }
}
