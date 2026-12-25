export const teamAccessVersion = 5;
export const accessModes = ['default', 'full-access', 'ask-leader'];
export function accessMode(value = 'default') {
  if (!accessModes.includes(value)) throw new Error('Quyền agent không hợp lệ.');
  return value;
}
export function executionAccess(member, job, structured) {
  if (job.employeeRestricted === true && job.employeeTeamPolicy !== true) return member.id === job.leaderId || structured ? 'default' : 'ask-leader';
  if (job.fullServerAccess === true && member.id === job.leaderId) return 'full-access';
  const mode = accessMode(member.accessMode);
  if (member.id === job.leaderId) return mode === 'default' ? 'default' : 'full-access';
  if (mode === 'full-access') return 'full-access';
  return structured ? 'default' : 'ask-leader';
}
export async function authorizeAccess(mode, approve, request) {
  if (mode === 'full-access') return true;
  if (mode !== 'ask-leader' || !approve) return false;
  try { return await approve(request) === true; } catch { return false; }
}

// Return one-shot protocol decisions; never install persistent allow rules.
export async function permissionReply(provider, message, authorize) {
  const params = message.params || {};
  if (provider === 'claude') {
    if (message.type !== 'control_request') return null;
    const request = message.request || {};
    const response = request.subtype === 'can_use_tool'
      ? { subtype: 'success', response: await authorize({ method: 'can_use_tool', ...request }) ? { behavior: 'allow', updatedInput: request.input } : { behavior: 'deny', message: 'Thao tác chưa được trưởng nhóm phê duyệt.' } }
      : { subtype: 'error', error: 'Tương tác này không được hỗ trợ trong phiên team.' };
    return { type: 'control_response', response: { request_id: message.request_id, ...response } };
  }
  if (!message.method || message.id === undefined) return null;
  let result;
  if (provider === 'gemini' && message.method === 'session/request_permission') {
    const option = params.options?.find(option => option.kind === 'allow_once');
    const approved = option && await authorize({ method: message.method, ...params });
    result = { outcome: approved ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } };
  }
  if (provider === 'codex') {
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(message.method)) result = { decision: await authorize({ method: message.method, ...params }) ? 'accept' : 'decline' };
    if (message.method === 'item/permissions/requestApproval') {
      const approved = await authorize({ method: message.method, ...params });
      const permissions = Object.fromEntries(Object.entries(params.permissions || {}).filter(([key, value]) => ['network', 'fileSystem'].includes(key) && value != null));
      result = { permissions: approved ? permissions : {}, scope: 'turn' };
    }
    if (message.method === 'item/tool/requestUserInput') result = { answers: {} };
    if (message.method === 'mcpServer/elicitation/request') result = { action: 'decline' };
  }
  return { ...(provider === 'gemini' ? { jsonrpc: '2.0' } : {}), id: message.id, ...(result ? { result } : { error: { code: -32601, message: 'Tương tác này không được hỗ trợ trong phiên team.' } }) };
}
