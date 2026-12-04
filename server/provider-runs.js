import { readFileSync } from 'node:fs';

export const providerEfforts = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], gemini: [] };

export function invocation(member, structured, output, schemaPath, cwd) {
  const provider = member.provider || 'codex';
  const model = member.model && member.model !== 'default' ? ['--model', member.model] : [];
  if (provider === 'codex') return [...member.args, 'exec', '-c', 'approval_policy="never"', ...(member.effort ? ['-c', `model_reasoning_effort=${JSON.stringify(member.effort)}`] : []), '--sandbox', structured ? 'read-only' : 'workspace-write', '--skip-git-repo-check', '--color', 'never', '--json', ...model, '-C', cwd, '-o', output, ...(structured ? ['--output-schema', schemaPath] : []), '-'];
  if (provider === 'claude') return ['--print', '--output-format', 'json', '--no-session-persistence', '--permission-prompts', 'none', '--permission-mode', structured ? 'plan' : 'acceptEdits', ...(structured ? ['--tools', 'Read,Glob,Grep', '--json-schema', readFileSync(schemaPath, 'utf8')] : []), ...model, ...(member.effort ? ['--effort', member.effort] : [])];
  if (provider === 'gemini') return ['--prompt', 'Complete the assignment provided on stdin. Follow its output requirements.', '--output-format', 'json', '--approval-mode', structured ? 'plan' : 'auto_edit', ...model];
  throw new Error('Loại agent không được hỗ trợ.');
}

export function providerAnswer(provider, stdout, structured) {
  let result;
  try { result = JSON.parse(stdout.trim()); }
  catch {
    for (const line of stdout.trim().split('\n').reverse()) {
      try { result = JSON.parse(line); break; } catch {}
    }
  }
  if (!result || typeof result !== 'object') throw new Error(`${provider}: CLI không trả JSON hợp lệ.`);
  if (result.is_error || result.error) throw new Error(`${provider}: CLI báo lỗi. Kiểm tra đăng nhập, model và quyền của hồ sơ thành viên.`);
  if (provider === 'claude' && structured && result.structured_output) return JSON.stringify(result.structured_output);
  const answer = provider === 'claude' ? result.result : result.response;
  if (typeof answer !== 'string' || !answer.trim()) throw new Error(`${provider}: không có phản hồi cuối cùng từ CLI.`);
  return answer.trim() + (!structured && result.permission_denials?.length ? `\n\nCLI đã từ chối ${result.permission_denials.length} thao tác cần phê duyệt; các phần phụ thuộc những thao tác đó có thể chưa hoàn tất.` : '');
}

export function coordinatorDecision(answer) {
  const value = answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
  let result;
  try { result = JSON.parse(value); } catch { throw new Error('Trưởng nhóm không trả JSON điều phối hợp lệ.'); }
  if (!result || !['delegate', 'finish'].includes(result.action) || typeof result.result !== 'string' || (result.action === 'delegate' && (typeof result.memberId !== 'string' || typeof result.task !== 'string'))) throw new Error('Phản hồi điều phối của trưởng nhóm không hợp lệ.');
  return result;
}
