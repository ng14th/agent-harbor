// Agent default and per-session timeout validation. No permissions are changed.
export const defaultAgentTimeoutSeconds = 1800;
export const maxAgentTimeoutSeconds = 86400;
export function agentTimeoutSeconds(value = defaultAgentTimeoutSeconds) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maxAgentTimeoutSeconds) {
    throw new Error('Timeout agent phải là số nguyên từ 1 đến 86400 giây.');
  }
  return value;
}
