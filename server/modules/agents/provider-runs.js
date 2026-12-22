import { isAbsolute } from 'node:path';

export const providerEfforts = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], gemini: [] };

export function claudeAnswer(result, structured) {
  if (result.is_error || result.error) throw new Error('claude: CLI báo lỗi. Kiểm tra đăng nhập, model và quyền của hồ sơ thành viên.');
  if (structured && result.structured_output) return JSON.stringify(result.structured_output);
  const answer = result.result;
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('claude: không có phản hồi cuối cùng từ CLI.');
  return answer.trim() + (!structured && result.permission_denials?.length ? `\n\nCLI đã từ chối ${result.permission_denials.length} thao tác cần phê duyệt; các phần phụ thuộc những thao tác đó có thể chưa hoàn tất.` : '');
}

export function coordinatorDecision(answer) {
  const value = answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
  let result;
  try { result = JSON.parse(value); } catch { throw new Error('Trưởng nhóm không trả JSON điều phối hợp lệ.'); }
  const assignments = result?.assignments ?? [{ memberId: result?.memberId, task: result?.task }];
  if (!result || !['delegate', 'finish', 'leader_result', 'incomplete'].includes(result.action) || typeof result.result !== 'string' || (result.action === 'delegate' && (!Array.isArray(assignments) || !assignments.length || assignments.some(item => !item || typeof item.memberId !== 'string' || !item.memberId.trim() || typeof item.task !== 'string' || !item.task.trim())))) throw new Error('Phản hồi điều phối của trưởng nhóm không hợp lệ.');
  return result;
}

export function workerPrivilegeRequest(answer) {
  let request;
  try { request = JSON.parse(answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1')); } catch { return null; }
  if (!request || request.action !== 'request_privileged' || typeof request.command !== 'string' || !request.command.trim() || typeof request.cwd !== 'string' || !isAbsolute(request.cwd) || typeof request.reason !== 'string' || !request.reason.trim()) return null;
  return { action: 'request_privileged', command: request.command, cwd: request.cwd, reason: request.reason };
}

export function workerConsultation(answer) {
  let request;
  try { request = JSON.parse(answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1')); } catch { return null; }
  if (request?.action !== 'consult_leader') return null;
  if (['question', 'reason'].some(key => typeof request[key] !== 'string' || !request[key].trim() || request[key].length > 16000) || request.recommendation !== undefined && (typeof request.recommendation !== 'string' || request.recommendation.length > 16000)) throw new Error('Yêu cầu tham khảo leader cần câu hỏi, lý do và đề xuất hợp lệ.');
  return { action: 'consult_leader', question: request.question, reason: request.reason, ...(request.recommendation !== undefined ? { recommendation: request.recommendation } : {}) };
}
