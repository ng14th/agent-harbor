import { isAbsolute } from 'node:path';
import { sanitizeTeamEstimate } from '../../../common/team-estimate.js';

const plainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (v, keys) => plainObject(v) && Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v,key));
const nonempty = v => typeof v === 'string' && !!v.trim();
const unFence = answer => answer.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/, '$1');
// JSON.parse normally silently accepts duplicate keys. Scan the already-valid
// JSON token stream so duplicates (including escaped spellings) fail closed.
function parseUnique(text) {
  const value = JSON.parse(text), stack = [];
  for (const match of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:,]/g)) {
    const token = match[0];
    if (token === '{') stack.push(new Set());
    else if(token === '[') stack.push(null);
    else if(token === '}' || token === ']') stack.pop();
    else if(token.startsWith('"') && /^\s*:/.test(text.slice(match.index+token.length))) {
      const key=JSON.parse(token), keys=stack.at(-1);
      if (!keys || keys.has(key)) throw new Error('Duplicate JSON key');
      keys.add(key);
    }
  }
  return value;
}
const workerActionFields = {
  report:['result','evidence','checks','limitations'],
  failed:['result','evidence','checks','limitations'],
  consult_leader:['question','reason','recommendation'],
  request_privileged:['command','cwd','reason'],
};
// Accept one known old instruction-induced shape only. No ambiguous IDs,
// unknown fields, multiple actions, or conversion of action semantics.
function flattenWorker(value) {
  if (!exactKeys(value,['common','actions'])) return value;
  if (!exactKeys(value.common,['taskId']) || !Array.isArray(value.actions) || value.actions.length!==1 ||
      !plainObject(value.actions[0]) || Object.hasOwn(value.actions[0],'taskId')) throw new Error('Invalid old Worker envelope');
  return {taskId:value.common.taskId,...value.actions[0]};
}

export const providerEfforts = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], gemini: [] };

export function appendWorkerDetails(answer, field, details) {
  if (!details.length) return answer;
  try {
    const projected = flattenWorker(parseUnique(unFence(answer)));
    const value = workerReport(JSON.stringify(projected), projected?.taskId, {strict:true});
    if (['report', 'failed'].includes(value.action) && Array.isArray(value[field])) return JSON.stringify({ ...value, [field]: [...value[field], ...details] });
    // A valid control response must stay blocked, rather than becoming invalid
    // JSON when the provider reports a denial or generated attachment.
    if (['consult_leader','request_privileged'].includes(value.action)) {
      const diagnostic = details.join('\n');
      return JSON.stringify({...value, reason:(value.reason+'\n\n'+diagnostic).slice(0,16000)});
    }
  } catch {}
  return [answer, ...details].filter(Boolean).join('\n\n');
}

export function claudeAnswer(result, structured) {
  if (result.is_error || result.error) throw new Error('claude: CLI báo lỗi. Kiểm tra đăng nhập, model và quyền của hồ sơ thành viên.');
  if (structured && result.structured_output) return JSON.stringify(result.structured_output);
  const answer = result.result;
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('claude: không có phản hồi cuối cùng từ CLI.');
  return !structured && result.permission_denials?.length
    ? appendWorkerDetails(answer.trim(), 'limitations', [`CLI đã từ chối ${result.permission_denials.length} thao tác cần phê duyệt; các phần phụ thuộc những thao tác đó có thể chưa hoàn tất.`])
    : answer.trim();
}

export function coordinatorDecision(answer, {strict=false}={}) {
  const value = answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
  let result;
  try { result = parseUnique(value); } catch { throw new Error('Trưởng nhóm không trả JSON điều phối hợp lệ.'); }
  if (strict && (!(exactKeys(result,['action','assignments','reviews','result']) || exactKeys(result,['action','assignments','reviews','result','estimate'])) ||
      !Array.isArray(result.assignments) || !Array.isArray(result.reviews) ||
      result.assignments.some(item=>!exactKeys(item,['taskId','memberId','task','acceptance']) || ['taskId','memberId','task','acceptance'].some(key=>typeof item[key]!=='string')) ||
      result.reviews.some(item=>!exactKeys(item,['taskId','passed','evidence']) || typeof item.taskId!=='string' || typeof item.passed!=='boolean' || typeof item.evidence!=='string'))) {
    throw new Error('Phản hồi điều phối của trưởng nhóm không hợp lệ.');
  }
  const assignments = result?.assignments ?? [{ memberId: result?.memberId, task: result?.task }];
  if (!result || !['delegate', 'finish', 'leader_result', 'incomplete'].includes(result.action) || typeof result.result !== 'string' || (result.action === 'delegate' && (!Array.isArray(assignments) || !assignments.length || assignments.some(item => !item || typeof item.memberId !== 'string' || !item.memberId.trim() || typeof item.task !== 'string' || !item.task.trim())))) throw new Error('Phản hồi điều phối của trưởng nhóm không hợp lệ.');
  // Estimate metadata cannot invalidate otherwise valid orchestration.
  if (Object.hasOwn(result,'estimate')) result.estimate = sanitizeTeamEstimate(result.estimate);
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

export function workerReport(answer, taskId, {strict=false}={}) {
  const text = unFence(answer);
  if (!/^[{\[]/.test(text) && !/^```(?:json)?\s*\n/.test(answer.trim())) {
    if (strict) throw new Error('Worker phải trả đúng một đối tượng JSON phẳng.');
    return null; // Only retained for earlier native history consumers.
  }
  let value;
  try { value = flattenWorker(parseUnique(text)); } catch { throw new Error('Worker trả JSON không hợp lệ.'); }
  if (!plainObject(value) || typeof value.action !== 'string' || !Object.hasOwn(workerActionFields,value.action) || value.taskId !== taskId || !nonempty(value.taskId))
    throw new Error('Phản hồi Worker sai hành động hoặc mã nhiệm vụ.');
  if (!exactKeys(value,['taskId','action',...workerActionFields[value.action]])) throw new Error('Phản hồi Worker thiếu hoặc thừa trường.');
  if (value.action === 'consult_leader') {
    if (!nonempty(value.question) || !nonempty(value.reason) || ['question','reason','recommendation'].some(key=>typeof value[key]!=='string'||value[key].length>16000)) throw new Error('Yêu cầu tham khảo leader cần câu hỏi, lý do và đề xuất hợp lệ.');
  } else if (value.action === 'request_privileged') {
    if (!nonempty(value.command) || !nonempty(value.cwd) || !isAbsolute(value.cwd) || !nonempty(value.reason)) throw new Error('Yêu cầu thao tác quản trị của Worker không hợp lệ.');
  } else if (!nonempty(value.result) || ['evidence','checks','limitations'].some(key=>!Array.isArray(value[key])||value[key].some(item=>typeof item!=='string'))) {
    throw new Error('Báo cáo Worker thiếu kết quả, bằng chứng, kiểm tra hoặc giới hạn hợp lệ.');
  }
  return value;
}
