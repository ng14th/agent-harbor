import { timingSafeEqual } from 'node:crypto';
import { createSudoSession, verifySudoPassword } from '../teams/team-sudo.js';

const retryWindowMs = 15 * 60_000;
const maxAttempts = 5;
const setupRequired = () => failure(409, 'SUDO_SETUP_REQUIRED', 'Full access + sudo yêu cầu máy chủ macOS/Linux và native runtime tương thích.');
const required = () => failure(409, 'SUDO_PASSWORD_REQUIRED', 'Quyền sudo máy chủ chưa bật hoặc đã hết hiệu lực. Xác thực một lần tại Thông tin máy chủ.');
const invalid = () => failure(403, 'SUDO_PASSWORD_INVALID', 'Mật khẩu máy chủ không đúng hoặc tài khoản thực thi không có quyền sudo.');
const busy = () => failure(409, 'SUDO_VERIFY_BUSY', 'Đang xác thực sudo. Thử lại sau.');
const unauthorized = () => failure(401, 'SUDO_AUTH_REQUIRED', 'Vui lòng đăng nhập lại để cập nhật quyền máy chủ.');
const changed = () => failure(409, 'SUDO_POLICY_CHANGED', 'Quyền sudo máy chủ đã thay đổi. Thử lại sau.');
function failure(status, code, message) { return Object.assign(new Error(message), { status, code }); }
function validPassword(value) { return typeof value === 'string' && value.length > 0 && value.length <= 1024 && !/[\r\n\0]/.test(value); }
function safeAuthorized(check) {
  try { return check() === true; } catch { return false; }
}

// One instance per execution host / createMonitor. Never write its enabled
// state or verified password to settings, session metadata, disk or logs.
// The authenticated server settings route must check secure transport before
// calling enable (including before forwarding its password over SSH).
export function createServerAccessPolicy({
  platform = process.platform,
  supported = ['darwin', 'linux'].includes(platform),
  now = Date.now,
  verifyPassword = verifySudoPassword,
  createGrant = createSudoSession,
} = {}) {
  supported = Boolean(supported && ['darwin', 'linux'].includes(platform));
  let secret = null;
  let generation = 0, enabling = false, permanentlyClosed = false;
  let failures = 0, retryAt = 0;
  const grants = new Set();

  function snapshot() { return { supported, enabled: !permanentlyClosed && secret !== null }; }
  const current = epoch => !permanentlyClosed && secret !== null && generation === epoch;

  function disable() {
    // Make every existing and in-flight grant fail closed before cleanup.
    generation++;
    if (secret) secret.fill(0);
    secret = null;
    for (const grant of [...grants]) grant.close();
    return snapshot();
  }

  async function enable(password, { isAuthorized = () => false } = {}) {
    if (!supported || permanentlyClosed) throw setupRequired();
    if (!safeAuthorized(isAuthorized)) throw unauthorized();
    if (secret) throw failure(409, 'SUDO_POLICY_ENABLED', 'Quyền sudo máy chủ đã được bật.');
    if (enabling) throw busy();
    if (!validPassword(password)) throw invalid();
    const stamp = now();
    if (stamp >= retryAt) { failures = 0; retryAt = stamp + retryWindowMs; }
    if (failures >= maxAttempts) throw failure(429, 'SUDO_PASSWORD_RATE_LIMITED', 'Quá nhiều lần thử. Vui lòng thử lại sau 15 phút.');

    const epoch = generation;
    enabling = true;
    try {
      let verified;
      try { verified = await verifyPassword(password); }
      catch (error) {
        if (epoch !== generation || permanentlyClosed) throw changed();
        if (error?.code === 'SUDO_SETUP_REQUIRED') throw setupRequired();
        failures++;
        throw invalid();
      }
      if (epoch !== generation || permanentlyClosed) throw changed();
      if (verified !== true) { failures++; throw invalid(); }
      if (!safeAuthorized(isAuthorized)) throw unauthorized();
      secret = Buffer.from(password, 'utf8');
      failures = 0;
      return snapshot();
    } finally {
      // JS strings cannot be explicitly wiped; drop this reference. The only
      // retained policy credential is the mutable Buffer erased on disable.
      password = null;
      enabling = false;
    }
  }

  async function grant({ isActive, teamRunnerPid, terminalPid } = {}, { restricted = false } = {}) {
    if (restricted !== false) throw failure(403, 'SUDO_POLICY_RESTRICTED', 'Tài khoản nhân viên không được cấp quyền sudo của máy chủ.');
    if (!supported || permanentlyClosed) throw setupRequired();
    if (!secret) throw required();
    if (typeof isActive !== 'function') throw failure(400, 'SUDO_GRANT_UNBOUND', 'Quyền sudo phải gắn với một phiên đang được quản lý.');
    if(terminalPid!==undefined&&(typeof terminalPid!=='function'||teamRunnerPid!==undefined))throw failure(400,'SUDO_GRANT_UNBOUND','Terminal phải gắn với tiến trình được quản lý.');
    if (teamRunnerPid !== undefined && typeof teamRunnerPid !== 'function') throw failure(400, 'SUDO_GRANT_UNBOUND', 'Phiên team phải gắn với tiến trình đang được quản lý.');

    const epoch = generation;
    let password = secret.toString('utf8'), broker;
    // Each session gets a new capability/socket. Only this internal verifier
    // may skip OS reauthentication, and only for the current verified secret.
    const alreadyVerified = async candidate => {
      if (!current(epoch) || !validPassword(candidate)) return false;
      const bytes = Buffer.from(candidate, 'utf8');
      try { return bytes.length === secret.length && timingSafeEqual(bytes, secret); }
      finally { bytes.fill(0); }
    };
    const closeBroker = () => { try { broker?.close(); } catch { /* Other grants must still be revoked. */ } };
    try {
      broker = await createGrant(password, {
        verify: alreadyVerified,
        isActive: () => current(epoch) && safeAuthorized(isActive),
        ...(teamRunnerPid === undefined ? {} : { teamRunnerPid }),
        ...(terminalPid === undefined ? {} : { terminalPid }),
      });
      if (!current(epoch)) { closeBroker(); broker = null; throw changed(); }
      if (!broker || typeof broker.close !== 'function' || !broker.environment || typeof broker.environment !== 'object') throw new Error();
      let closed = false;
      const result = {
        environment: broker.environment,
        close() {
          if (closed) return;
          closed = true;
          grants.delete(result);
          closeBroker();
          broker = null;
        },
      };
      grants.add(result);
      return result;
    } catch (error) {
      closeBroker();
      if (!current(epoch)) throw changed();
      if (error?.code === 'SUDO_SETUP_REQUIRED') throw setupRequired();
      // Never pass an underlying error message across the HTTP boundary.
      throw failure(503, 'SUDO_GRANT_FAILED', 'Không cấp được quyền sudo cho phiên. Thử lại sau.');
    } finally { password = null; }
  }

  function close() {
    permanentlyClosed = true;
    disable();
  }

  return { snapshot, enable, disable, grant, close };
}
