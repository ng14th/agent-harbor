import express from 'express';
import { marked } from 'marked';
import { findSessionMedia } from '../../../common/session-media-links.js';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { realpathSync, statSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, basename, join } from 'node:path';
import { passwordRecord, checkPassword, hashToken, cookieToken } from '../../../server/infrastructure/store.js';
import { thumbnail } from '../../../server/modules/workspace/media-thumbnails.js';
import { questionAttachmentSources, questionImageItems, withoutQuestionImageLinks } from '../../../common/team-question-attachments.js';
import { mediaByteRange } from '../../../server/modules/workspace/media-byte-range.js';
import { pipeline } from 'node:stream/promises';
import { estimateTeamRemaining, teamEstimateWaiting } from '../../../common/team-remaining.js';
import { sanitizeTeamEstimate } from '../../../common/team-estimate.js';
import { attachmentPrompt, attachmentLink } from '../../../common/attachment-prompt.js';
import { requestNeedsUserAcceptance } from '../../../common/team-request-review.js';
import { workerAcceptanceRequired } from '../../../common/team-worker-acceptance.js';
import { hostAttachmentPicker } from './employee-host-attachments.js';
import { subagentSettings } from '../../../common/leader-subagent-settings.js';
import { requestOwnedMedia } from '../../../common/team-request-media.js';
import { createTeamReply, appendTeamReply, readTeamReply } from '../../../common/team-message-reply.js';
import {
  attachmentCount,
  attachmentBytes,
  binaryAttachmentChunk,
} from '../../../common/attachment-limits.js';

const safeError = (status, message) => Object.assign(new Error(message), { status });
const statuses = new Set([
  'running',
  'idle',
  'paused',
  'pausing',
  'stopped',
  'hibernated',
  'completed',
  'failed',
  'cancelled',
  'incomplete',
  'pending',
  'accepted',
  'reported',
  'blocked',
  'rejected',
  'interrupted',
]);
const status = (value) => (statuses.has(value) ? value : 'pending');
const providers = new Set(['codex', 'claude', 'gemini']);
const safeDate = (value) =>
  Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : null;
// Only display bounded labels the employee supplied or the admin explicitly published. Never
// project raw messages, task instructions, paths, tool events, stack traces or provider payloads.
export function employeeText(value, max = 500) {
  return String(value ?? '')
    .slice(0, max)
    .replace(/```[\s\S]*?(?:```|$)/g, '[Nội dung đã ẩn]')
    .replace(/https?:\/\/[^\s<>]+/gi, '[Liên kết đã ẩn]')
    .replace(/(?:[A-Za-z]:\\|~\/|\/(?:[\w.-]+\/)+)[^\s<>]+/gi, '[Đường dẫn đã ẩn]')
    .replace(
      /(?:sk-[A-Za-z0-9_-]{12,}|(?:api[_ -]?key|password|secret|token|authorization)\s*[:=]\s*[^\s,;]+)/gi,
      '[Thông tin đã ẩn]',
    )
    .replace(
      /(^|\n)\s*(?:sudo|curl|wget|ssh|chmod|rm|export|npm|node|python3?|bash|sh|git)\b[^\n]*/gi,
      '$1[Lệnh đã ẩn]',
    )
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}
function approvedName(value, fallback = 'Task') {
  const v = employeeText(value, 80).trim();
  return v || fallback;
}
function validateText(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw safeError(400, `${label} không hợp lệ.`);
  return value.trim();
}
function validateCwd(value) {
  if (typeof value !== 'string' || !isAbsolute(value)) throw safeError(400, 'Chọn thư mục làm việc cụ thể.');
  const r = realpathSync(value);
  if (
    !statSync(r).isDirectory() ||
    r === homedir() ||
    r.startsWith(homedir() + '/.') ||
    ['/', '/Users', '/home', '/root', '/tmp', '/var', '/etc', '/private', '/opt'].includes(r)
  )
    throw safeError(400, 'Thư mục làm việc không hợp lệ.');
  return r;
}
const stableId = (data) => createHash('sha256').update(data).digest('hex');
const mediaFormats = new Set(['image', 'video', 'audio', 'pdf']);
// Results remain output-scoped for normal employees. Managed user uploads are
// projected separately only when authorized by the task's recorded send.
export function employeeArtifacts(runId, rows, adminView = false, allowedInputs = new Set()) {
  return (rows || [])
    .filter(
      (row) =>
        typeof row.key === 'string' &&
        ((row.origin === 'agent' && (row.key.startsWith('output:') || adminView) &&
          (mediaFormats.has(row.format) ||
            (['code', 'text'].includes(row.format) && /\.html?$/i.test(row.name) && row.size <= 512 * 1024))) ||
         (row.origin === 'user' && /^harbor-file:[a-f0-9-]{36}$/.test(row.key) &&
           (adminView || allowedInputs.has(row.key)) && row.format !== 'folder')) &&
        Number.isFinite(row.size) &&
        row.size > 0 &&
        row.size <= 64 * 1024 * 1024 &&
        typeof row.version === 'string',
    )
    .map((row) => ({
      id: stableId(JSON.stringify([runId, row.key, row.version])),
      origin: row.origin,
      key: row.key,
      path: row.path,
      outputKey: row.outputKey,
      version: row.version,
      name: approvedName(basename(row.name || 'artifact'), 'Tệp kết quả'),
      format: row.origin === 'user' && !mediaFormats.has(row.format) ? 'download'
        : /\.html?$/i.test(row.name) && ['code', 'text'].includes(row.format) ? 'web' : row.format,
      mime: row.mime,
      size: row.size,
      updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
    }));
}
const artifactPublic = ({ key, path, outputKey, version, ...row }) => row;
// Map only genuine Markdown links to this run's already-authorized artifacts.
// Send opaque IDs and sanitized text, never the destination or storage path.
export function employeeResultParts(value, files) {
  const source = String(value ?? '').slice(0, 6000),
    links = [];
  try {
    marked.walkTokens(marked.lexer(source), (token) => {
      if (
        ['link', 'image'].includes(token.type) &&
        typeof token.raw === 'string' &&
        typeof token.href === 'string'
      )
        links.push(token);
    });
  } catch {}
  const parts = [];
  let cursor = 0;
  const addText = (text) => {
    if (text) parts.push({ text: employeeText(text, 6000) });
  };
  for (const link of links) {
    const at = source.indexOf(link.raw, cursor);
    if (at < 0) continue;
    addText(source.slice(cursor, at));
    const file = findSessionMedia(files, link.href);
    if (file) parts.push({ fileId: file.id, name: file.name });
    else addText(link.text || 'Tệp chưa được chia sẻ');
    cursor = at + link.raw.length;
  }
  addText(source.slice(cursor));
  return parts;
}

// Employee diagnostics are a closed vocabulary, not redacted copies of logs.
// Only the selected request's failed runtime evidence is inspected. No provider
// response, model output, token, command, endpoint or turn ID is returned.
const agentErrorKinds = [
  [/\bcgWindowNotFound\b|computer use (?:plugin |runtime |tool )?(?:is |was )?(?:unavailable|not exposed|not installed)|computer use.*(?:screen recording|accessibility) permission/i, 'computer_use_setup', 'Computer Use cần kiểm tra', 'Agent chưa truy cập được cửa sổ ứng dụng hoặc runtime Computer Use.', 'Liên hệ quản trị viên mở Computer Use trong Agent Teams, kiểm tra plugin và quyền trên máy chủ rồi thử lại.'],
  [/\btoken_revoked\b|refresh token (?:was|has been|is) revoked|invalidated oauth token/i, 'token_revoked', 'Lỗi xác thực agent', '401 · token_revoked: Phiên đăng nhập đã bị thu hồi.', 'Liên hệ quản trị viên đăng xuất và đăng nhập lại tài khoản agent, rồi thử lại.'],
  [/\b(?:invalid_grant|invalid_token|token_expired|unauthorized|authentication_error|invalid_api_key)\b|\b(?:http|status(?: code)?|httpStatusCode|error|api)[\"']?\s*[:=]?\s*401\b|\b401\s+unauthorized\b|(?:access|refresh|oauth) token (?:has )?expired|(?:please )?(?:log|sign) in again|not authenticated|authentication failed/i, 'authentication', 'Lỗi xác thực agent', 'Tài khoản hoặc phiên xác thực của agent không còn hợp lệ.', 'Liên hệ quản trị viên kiểm tra và đăng nhập lại tài khoản agent.'],
  [/\b(?:permission_denied|forbidden)\b|\b(?:http|status(?: code)?|httpStatusCode|error|api)[\"']?\s*[:=]?\s*403\b/i, 'access_denied', 'Agent không có quyền truy cập', 'Dịch vụ từ chối quyền truy cập của agent.', 'Liên hệ quản trị viên kiểm tra quyền hoặc cấu hình tài khoản.'],
  [/\b(?:rate_limit_exceeded|insufficient_quota|resource_exhausted|too many requests)\b|\b(?:http|status(?: code)?|httpStatusCode|error|api)[\"']?\s*[:=]?\s*429\b|rate limit|quota exceeded/i, 'rate_limit', 'Agent bị giới hạn sử dụng', 'Dịch vụ giới hạn lượt gọi hoặc hạn mức sử dụng.', 'Thử lại sau hoặc liên hệ quản trị viên kiểm tra hạn mức.'],
  [/\b(?:AGENT_TIMEOUT|ETIMEDOUT|ESOCKETTIMEDOUT)\b|vượt timeout|quá thời gian|timed out|timeout exceeded|deadline exceeded|request timeout/i, 'timeout', 'Agent phản hồi quá thời gian', 'Agent không phản hồi trong thời gian cho phép.', 'Thử lại hoặc liên hệ quản trị viên kiểm tra timeout và kết nối.'],
  [/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_CONNECT_TIMEOUT)\b|transport channel closed|connection (?:closed|refused|reset|failed|lost)|network (?:error|unreachable)|fetch failed|socket hang up|kết nối CLI đã đóng|CLI đã dừng|không thể kết nối/i, 'connection', 'Mất kết nối với agent', 'Không thể duy trì kết nối với dịch vụ hoặc CLI của agent.', 'Liên hệ quản trị viên kiểm tra agent và kết nối, rồi thử lại.'],
  [/\b(?:ENOENT|command not found|executable not found)\b/i, 'agent_unavailable', 'Agent chưa khả dụng', 'Không tìm thấy chương trình thực thi của agent.', 'Liên hệ quản trị viên kiểm tra cài đặt và cấu hình agent.'],
  [/\b(?:service_unavailable|overloaded_error|bad_gateway)\b|\b(?:http|status(?: code)?|httpStatusCode|error|api)[\"']?\s*[:=]?\s*50[0234]\b|service unavailable|bad gateway/i, 'service_unavailable', 'Dịch vụ agent chưa khả dụng', 'Dịch vụ agent đang gặp sự cố tạm thời.', 'Thử lại sau; liên hệ quản trị viên nếu sự cố tiếp diễn.'],
];
function employeeAgentErrors(run, request, failedTasks) {
  const errors = [], seen = new Set();
  const members = [...(run.members || []), ...(run.historicalMembers || [])].filter(m => providers.has(m.provider));
  const add = (raw, member) => {
    if (typeof raw !== 'string' || !member || errors.length >= 10) return;
    // The runner prefixes provider exceptions with a server-owned Agent label.
    // Never display the prefix or any matched substring from the diagnostic.
    const body = raw.slice(0, 12000);
    const prefix = `Agent: ${member.name} (${member.id}) · ${member.provider} · `;
    if (!body.startsWith(prefix)) return;
    const lineEnd = body.indexOf('\n');
    if (lineEnd < 0) return;
    const detail = body.slice(lineEnd + 1);
    const kind = agentErrorKinds.find(([pattern]) => pattern.test(detail));
    if (!kind) return;
    const [,code,title,description,action] = kind;
    const key = JSON.stringify([member.id, code]);
    if (seen.has(key)) return;
    seen.add(key);
    const provider = {codex:'Codex',claude:'Claude',gemini:'Antigravity'}[member.provider];
    errors.push({code,title,description,action,agent:approvedName(member.name, 'Agent'),provider});
  };
  for (const task of failedTasks) {
    const attempt = task.attempts?.at(-1);
    if (attempt?.status === 'failed') add(attempt.error, members.find(m => m.id === (attempt.memberId || task.memberId)));
  }
  if (!request || ['failed','incomplete','interrupted'].includes(request.status)) {
    // stopReason is request-local, including historic reports. The top-level
    // run.error is used only for the current request or legacy no-ledger runs.
    const candidates = [request?.stopReason];
    if (!request || run.requestId === request.id) candidates.push(run.error);
    for (const raw of candidates) {
      if (typeof raw !== 'string') continue;
      // A combined runner diagnostic can include arbitrary Worker report text;
      // do not match through it. The failed task attempts above are authoritative.
      for (const member of members) add(raw, member);
    }
  }
  return errors;
}
export function employeeRunView(run, record, files = [], changeCount = null, adminView = false) {
  const pending = run.directPrompt;
  const pendingText = pending && (adminView ? pending.text : (record.messages || []).find(m => m.requestId === pending.id)?.text);
  const requests = Array.isArray(run.harness?.requests) ? run.harness.requests : [];
  const request = requests.at(-1);
  const tasks = Array.isArray(request?.tasks) ? request.tasks : [];
  const current = status(run.status);
  const rstatus = request ? status(request.status) : current;
  const completed = rstatus === 'completed' || current === 'completed';
  const previewFiles = requestOwnedMedia(request, requests, files).map((f) => ({
    fileId: f.id,
    name: f.name,
  }));
  const direct =
    request?.resultVerification === 'leader-unverified' || request?.stopReason === 'leader_result_unverified';
  const needsAcceptance = direct && workerAcceptanceRequired(request);
  const serverNow = Date.now();
  const timingVisible = current === 'running' && rstatus === 'running';
  const timingWaiting = timingVisible && teamEstimateWaiting(run, request);
  const eta = timingVisible ? estimateTeamRemaining(run.harness, request, serverNow, { waiting: timingWaiting }) : null;
  const storedEstimate = request?.estimate;
  const initialEstimate =
    storedEstimate?.source === 'leader' &&
    typeof storedEstimate.planSignature === 'string' &&
    storedEstimate.planSignature &&
    Number.isFinite(Date.parse(storedEstimate.estimatedAt)) &&
    Date.parse(storedEstimate.estimatedAt) >= Date.parse(request.startedAt) &&
    Date.parse(storedEstimate.estimatedAt) <= serverNow
      ? sanitizeTeamEstimate(storedEstimate)
      : null;

  const reviewRequired=requestNeedsUserAcceptance(request);
  const accepted = tasks.filter((t) => t.status === 'accepted').length;
  const reported = tasks.length > 0 && tasks.every((t) => ['accepted', 'reported'].includes(t.status));
  const failed = tasks.filter((t) => ['failed', 'blocked', 'rejected', 'interrupted'].includes(t.status));
  const error =
    !reviewRequired && (failed.length > 0 || ['failed', 'incomplete', 'interrupted'].includes(rstatus) || current === 'failed');
  const agentErrors = error ? employeeAgentErrors(run, request, failed) : [];
  const steps =
    direct && completed
      ? [
          { title: 'Đã tiếp nhận yêu cầu', status: 'completed' },
          { title: needsAcceptance ? 'Kết quả trực tiếp (chưa nghiệm thu qua Worker)' : 'Kết quả trực tiếp', status: 'completed' },
        ]
      : [
          { title: 'Đã tiếp nhận yêu cầu', status: 'completed' },
          {
            title: 'Lập kế hoạch và phân công',
            status: tasks.length || completed ? 'completed' : current === 'running' ? 'running' : 'pending',
          },
          {
            title: 'Thực hiện nhiệm vụ',
            status:
              reviewRequired || reported || completed ? 'completed' : error ? 'failed' : tasks.length ? 'running' : 'pending',
          },
          {
            title: 'Leader kiểm tra và tổng hợp',
            status: completed ? 'completed' : reviewRequired ? 'needs-review' : reported ? 'running' : error ? 'failed' : 'pending',
          },
        ];
  const start = Date.parse(request?.startedAt),
    finish = Date.parse(request?.finishedAt);
  const elapsed =
    Number.isFinite(start) && (Number.isFinite(finish) || rstatus === 'running')
      ? Math.max(0, Math.round(((Number.isFinite(finish) ? finish : serverNow) - start) / 1000))
      : null;
  const members = (run.members || [])
    .filter((m) => providers.has(m.provider))
    .map((m) => ({
      id: String(m.id),
      name: approvedName(m.name, 'Agent'),
      provider: m.provider,
      role: m.id === run.leaderId ? 'leader' : 'worker',
      status:
        m.id === run.leaderId
          ? completed
            ? 'accepted'
            : current === 'running'
              ? 'running'
              : 'pending'
          : status(tasks.find((t) => t.memberId === m.id)?.status),
    }));
  return {
    id: record.id,
    name: record.name,
    teamId: record.teamId,
    createdAt: safeDate(run.createdAt),
    status: current,
    requestStatus: rstatus,
    requestId: request?.id || null,
    awaitingFirstRequest: run.startEmpty === true && !request && !run.directPrompt && !(record.messages || []).length,
    directPrompt: pending ? { id: pending.id, text: pendingText === undefined ? 'Yêu cầu đã gửi tới Team.' : employeeText(readTeamReply(pendingText).text, 6000), at: safeDate(pending.at) } : null,
    previewFiles,
    directResult: Boolean(direct && completed),
    workerAcceptanceRequired: Boolean(needsAcceptance && completed),
    resultAt: request?.finishedAt ? safeDate(request.finishedAt) : null,
    revision: Number.isSafeInteger(run.revision) ? run.revision : 0,
    timingVisible,
    timingWaiting,
    eta,
    initialEstimate,
    elapsed,
    steps,
    accepted,
    totalTasks: tasks.length,
    reviewRequired,
    review: reviewRequired ? {title:'Cần người dùng nghiệm thu',description:'Worker đã gửi kết quả; Leader chưa nghiệm thu đầy đủ.',action:'Xem kết quả và phản hồi nếu cần điều chỉnh.'} : null,
    requiresMemberConfiguration: run.requiresMemberConfiguration === true,
    hasError: error,
    error: error
      ? {
          title: agentErrors.length ? 'Agent gặp sự cố' : 'Một phần công việc chưa hoàn tất',
          agentErrors,
          description: failed.length
            ? `${failed.length} nhiệm vụ cần được kiểm tra hoặc thực hiện lại.`
            : 'Lượt làm việc chưa hoàn tất.',
          action: 'Gửi yêu cầu tiếp theo hoặc liên hệ quản trị viên nếu sự cố tiếp diễn.',
        }
      : null,
    messages: (record.messages || [])
      .slice(-100)
      .map((m) => ({ text: employeeText(m.text, 6000), at: safeDate(m.at) })),
    result: {
      title: completed
        ? direct
          ? 'Tổng kết của Harbor'
          : 'Đã hoàn tất yêu cầu'
        : rstatus === 'running'
          ? 'Đang xử lý yêu cầu'
          : previewFiles.length
            ? 'Đã có kết quả để xem'
            : 'Chưa có kết quả',
      description: completed
        ? direct
          ? (needsAcceptance ? 'Leader trực tiếp trả kết quả; chưa nghiệm thu qua Worker.' : 'Leader trực tiếp trả kết quả.')
          : tasks.length
            ? `Team đã kết thúc lượt làm việc. Đã nghiệm thu ${accepted}/${tasks.length} nhiệm vụ.${previewFiles.length ? ' Xem các tệp kết quả được chia sẻ.' : ''}`
            : 'Team đã kết thúc lượt làm việc.' +
              (previewFiles.length ? ' Xem các tệp kết quả được chia sẻ.' : '')
        : rstatus === 'running'
          ? 'Kết quả của lượt này sẽ xuất hiện khi Team hoàn tất.'
          : agentErrors.length
            ? [...new Set(agentErrors.map(item => item.title))].join(' · ')
            : previewFiles.length
              ? 'Các tệp kết quả của lượt này đã sẵn sàng xem trước.'
              : error
                ? 'Lượt làm việc chưa hoàn tất. Xem Chi tiết lỗi để biết thêm thông tin.'
                : 'Agent Harbor đang xử lý hoặc chờ nhiệm vụ tiếp theo.',
      verified: completed && !direct && tasks.length > 0 && accepted === tasks.length,
    },
    members,
    files: files.map(artifactPublic),
    changeCount,
  };
}
// Only exact images referenced by a user's recorded request in this owned task
// can be previewed in chat; inputs never enter automatic AI result previews.
function employeeQuestionSource(run,record,request,adminView) {
  if(!request?.id || (!adminView && !(record.messages||[]).some(m=>m.requestId===request.id)))return '';
  const matched=(run.messages||[]).find(m=>m.kind==='task'&&m.requestId===request.id);
  return [request.prompt,matched?.text,request.userText].filter(v=>typeof v==='string').join('\n');
}
// For current sends, only server-recorded attachment IDs authorize a question
// image. A Markdown link can be typed by anyone and is not an access grant.
function employeeQuestionSources(run, record, request, adminView) {
  const sources = questionAttachmentSources(employeeQuestionSource(run, record, request, adminView));
  if (adminView) return sources;
  const messages = record.messages || [];
  const index = messages.findIndex(m => m.requestId === request?.id);
  const message = messages[index];
  if (!Array.isArray(message?.attachmentSources)) return sources; // Legacy records.
  // Replies can reference a previously sent input. Derive that permission only
  // from the server-recorded attachment lists, not earlier user-supplied links.
  const owned = new Set(messages.slice(0, index + 1).flatMap(row =>
    Array.isArray(row.attachmentSources) ? row.attachmentSources : []));
  return sources.filter(source => owned.has(source));
}
export function employeeOwnedInputSources(run,record) {
  const owned=new Set();
  for(const message of record.messages||[]) {
    if(Array.isArray(message.attachmentSources))
      for(const source of message.attachmentSources) if(/^harbor-file:[a-f0-9-]{36}$/.test(source)) owned.add(source);
  }
  // Older records predate persisted send IDs. Reuse the existing exact,
  // owner-matched request attachment scope; never scan arbitrary directories.
  for(const request of run.harness?.requests||[]) {
    const message=(record.messages||[]).find(m=>m.requestId===request.id);
    if(!message||Array.isArray(message.attachmentSources))continue;
    for(const source of questionAttachmentSources(employeeQuestionSource(run,record,request,false))) owned.add(source);
  }
  return owned;
}
async function employeeTaskMedia(media,own,run,adminView) {
  if(adminView)return employeeArtifacts(own.id,(await media.list(own.id)).items,true);
  const permitted=employeeOwnedInputSources(run,own);
  const results=(await media.listOutput(own.id)).items;
  const inputs=permitted.size?(await media.listInputs(own.id)).items:[];
  return employeeArtifacts(own.id,[...results,...inputs],false,permitted);
}
export function employeeQuestionImageRows(run,record,request,adminView,inputs) {
  const source=employeeQuestionSource(run,record,request,adminView);
  const permitted = new Set(employeeQuestionSources(run, record, request, adminView));
  return questionImageItems(source,inputs).filter(row=>permitted.has(row.key)&&row.format==='image'&&
    Number.isFinite(row.size)&&row.size>0&&row.size<=64*1024*1024&&typeof row.version==='string')
    .map(row=>({...row,id:stableId(JSON.stringify([record.id,request.id,row.key,row.version])),name:approvedName(basename(row.name||'image'),'Ảnh đính kèm')}));
}
function employeeQuestionDetails(run, record, request, adminView, inputs=[]) {
  if (!request) {
    const m = record.messages?.at(-1);
    return {
      question: m?.text ? employeeText(readTeamReply(m.text).text, 6000) : '',
      questionAt: m?.at ? safeDate(m.at) : null,
      questionReply: null,
    };
  }
  const matched = (run.messages || []).find((m) => m.kind === 'task' && m.requestId === request.id);
  const userText = typeof request.userText === 'string' ? request.userText : matched?.text;
  const own = (record.messages || []).find(
    (m) =>
      m.requestId === request.id ||
      (typeof userText === 'string' &&
        employeeText(readTeamReply(m.text).text, 6000) === employeeText(readTeamReply(userText).text, 6000)),
  );
  const source = adminView ? userText || 'Yêu cầu đã gửi tới Team.' : own?.text || 'Yêu cầu đã gửi tới Team.';
  const decoded = readTeamReply(source);
  const images=employeeQuestionImageRows(run,record,request,adminView,inputs);
  const quoted = decoded.quote || (adminView && matched ? readTeamReply(matched.text).quote : null);
  const at = (adminView ? matched?.at : own?.at) || request.startedAt;
  return {
    question: employeeText(withoutQuestionImageLinks(decoded.text,images.map(row=>row.key)), 6000),
    questionImages: images.map(row=>({id:row.id,name:row.name,size:row.size})),
    questionAt: at ? safeDate(at) : null,
    questionReply: quoted ? { author: quoted.author, excerpt: employeeText(quoted.excerpt, 361) } : null,
  };
}
function employeeReply(run, record, target, adminView) {
  if (target == null) return null;
  if (typeof target.requestId !== 'string' || !['user', 'harbor'].includes(target.author))
    throw safeError(400, 'Tin nhắn trả lời không hợp lệ.');
  const request = (run.harness?.requests || []).find((r) => r.id === target.requestId);
  if (!request) throw safeError(404, 'Không tìm thấy tin nhắn trong task.');
  const details = employeeQuestionDetails(run, record, request, adminView);
  if (target.author === 'user') return createTeamReply('user', details.question);
  if (!['completed', 'failed', 'incomplete', 'cancelled', 'interrupted'].includes(request.status))
    throw safeError(409, 'Lượt này chưa có kết quả để trả lời.');
  const value = adminView
    ? employeeText(request.result || 'Báo cáo của Harbor cho yêu cầu: ' + details.question, 6000)
    : 'Báo cáo của Harbor cho yêu cầu: ' + details.question;
  return createTeamReply('harbor', value);
}
function employeeHistory(run, record, files, adminView, inputs=[]) {
  const requests = (run.harness?.requests || []).slice(-100);
  return requests.slice(0, -1).map((request, index) => {
    const oldRun = { ...run, directPrompt: null, error: null, requestId: request.id, status: request.status, harness: { requests: [request] } };
    const matched = requestOwnedMedia(request, requests, files);
    const view = employeeRunView(oldRun, { ...record, messages: [] }, matched);
    const parts = adminView ? employeeResultParts(request.result || '', files) : [];
    return {
      ...view,
      files: [],
      requestId: request.id || 'earlier-' + index,
      ...employeeQuestionDetails(run, record, request, adminView, inputs),
      adminResultParts: parts,
    };
  });
}

// Match archived requests to the employee's stored send rather than projecting
// arbitrary administrator task text (including raw prompts and attachments).
export function employeeArchiveMessages(messages, record, adminView = false) {
  return messages.filter(m => ['task', 'result', 'leader_result'].includes(m.kind)).map(m => {
    const task = m.kind === 'task';
    const sent = task && (record.messages || []).find(row =>
      (m.requestId && row.requestId === m.requestId) ||
      (!row.requestId && row.text === m.text));
    const text = adminView
      ? (task ? readTeamReply(m.text).text : m.text)
      : task ? (sent ? readTeamReply(sent.text).text : 'Yêu cầu đã gửi tới Team.')
        : 'Đã ghi nhận kết quả của lượt làm việc.';
    return { author: task ? 'Bạn' : 'Agent Harbor', at: safeDate(m.at), text: employeeText(text, 6000) };
  });
}

// Unknown or disabled usernames must incur the same password verification
// work as an existing account. A dummy verification can never authenticate.
export function employeeLoginPasswordValid(user, password, dummyRecord, verify = checkPassword) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const valid = verify(password, user ? JSON.parse(user.password) : dummyRecord);
  return Boolean(user && valid);
}

export function installEmployeeWorkspace(
  app,
  {
    store,
    teams,
    media,
    reviews,
    attachments,
    teamBrowser,
    operationLocks,
    setCookie,
    requireAdmin,
    getAdmin = () => null,
    clearAdmin = () => {},
    requireSessionSudo = () => {},
    startEmployeeTeam, remapTeamGrant = () => {}, probeTeamAgent,
    archiveTeamTask, stopTeamTask, removeTeamTask, restoreTeamTask, lifecycleBusy = () => false,
    allowExecution = true,
    now = Date.now,
  },
) {
  const { users, logins, tasks } = store.employee;
  const cookie = 'harbor_employee_session',
    router = express.Router(),
    admin = express.Router(),
    rate = new Map();
  // Use the same salt/hash format and scrypt parameters as real accounts.
  const dummyPasswordRecord = passwordRecord(randomBytes(32).toString('hex'));
  let streams = 0,
    questionThumbnailRequests = 0,
    uploading = 0;
  const employeeUploads = new Map();
  const readUser = (id) => users.findEnabled(id);
  const byUsername = (name) =>
    users.findEnabledByUsername(name);
  const publicUser = (u) => ({ id: u.id, username: u.username, adminView: u.adminView === true });
  const assignment = (u) =>
    u.adminView
      ? teams.folders.list().map((t) => ({ teamId: t.id, allowExecution: true, roles: {} }))
      : JSON.parse(u.assignment);
  const taskRow = (id, userId) => {
    const r = tasks.findOwned(id, userId);
    return r ? { id: r.id, teamId: r.team_id, name: r.name, messages: JSON.parse(r.messages), workingCwd: r.working_cwd || null } : null;
  };
  const session = (req) => {
    const token = cookieToken(req, cookie);
    if (token) {
      const row = logins.findValid(hashToken(token), now());
      const user = row && readUser(row.user_id);
      if (user) return user;
    }
    const a = getAdmin(req);
    return a ? { id: 'admin-view', username: a.username || 'Admin', adminView: true } : null;
  };
  const secureCookie = (req, res, token, expires) => setCookie(req, res, token, expires, cookie);
  const auth = (req, res, next) => {
    req.employee = session(req);
    if (!req.employee) return res.status(401).json({ error: 'Vui lòng đăng nhập nhân viên.' });
    next();
  };
  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.status(e.status || 500).json({
        ...(String(e.code||'').startsWith('SUDO_') ? { code: e.code } : {}),
        error:
          e.status && e.status < 500
            ? employeeText(e.message, 180)
            : 'Không thực hiện được thao tác. Liên hệ quản trị viên.',
      });
    }
  };
  const allowedTeam = (user, id) => {
    const g = assignment(user).find((item) => item.teamId === id);
    if (!g || !teams.folders.list().some((t) => t.id === id))
      throw safeError(404, 'Không tìm thấy team được cấp quyền.');
    return g;
  };
  function adminWorkspaceChoices(teamId) {
    const known = teams
      .list()
      .filter((r) => r.teamId === teamId)
      .map((r) => r.cwd);
    const root = process.env.WORKSPACE_ROOT;
    if (root) {
      try {
        const base = realpathSync(root);
        for (const entry of readdirSync(base, { withFileTypes: true }).slice(0, 100)) {
          if (entry.isDirectory() && !entry.name.startsWith('.')) known.push(join(base, entry.name));
        }
      } catch {}
    }
    const result = new Map();
    for (const dir of known) {
      try {
        const cwd = validateCwd(dir);
        if (!result.has(cwd))
          result.set(cwd, {
            id: stableId(JSON.stringify([teamId, cwd])),
            name: approvedName(basename(cwd), 'Dự án'),
            cwd,
          });
      } catch {}
      if (result.size >= 50) break;
    }
    return [...result.values()];
  }
  function employeeWorkspace(teamId, group, adminView = false) {
    const team = teams.folders.get(teamId);
    if (team.defaultCwd) {
      let cwd;
      try { cwd = validateCwd(team.defaultCwd); } catch { throw safeError(409, 'Thư mục mặc định của Team không còn khả dụng. Liên hệ quản trị viên.'); }
      if (cwd !== team.defaultCwd) throw safeError(409, 'Thư mục mặc định của Team đã thay đổi. Liên hệ quản trị viên.');
      return { id: stableId(JSON.stringify([teamId, cwd])), name: approvedName(basename(cwd), 'Thư mục Team'), cwd };
    }
    // Backwards compatibility only for Teams that predate a configured default.
    // Existing employees retain their explicit grant; Admin-view may use an
    // already-used project until the Team default is set.
    if (adminView) {
      const previous = teams.list().filter(r => r.teamId === teamId).find(r => {
        try { validateCwd(r.cwd); return true; } catch { return false; }
      });
      const cwd = previous && validateCwd(previous.cwd);
      if (!cwd) throw safeError(409, 'Cấu hình thư mục làm việc mặc định của Team trước.');
      return { id: stableId(JSON.stringify([teamId, cwd])), name: approvedName(basename(cwd), 'Dự án'), cwd };
    }
    const cwd = validateCwd(group.cwd);
    return { id: stableId(JSON.stringify([teamId, cwd])), name: approvedName(basename(cwd), 'Phạm vi được cấp'), cwd };
  }
  // Defaults live on the Admin-configured Leader, not in any previous session.
  function leaderSupportDefaults(catalog, leaderId) {
    const leader = catalog.agents.find(a => a.id === leaderId);
    return { enabled: false, settings: subagentSettings(leader?.leaderSubagentSettings) };
  }
  function teamLeader(catalog, teamId) {
    const ids = new Set(catalog.agents.filter((a) => providers.has(a.provider)).map((a) => a.id));
    if (catalog.leaderId && ids.has(catalog.leaderId)) return catalog.leaderId;
    return teams.list().find((r) => r.teamId === teamId && ids.has(r.leaderId))?.leaderId || null;
  }
  function canManageTask(user, own, run) {
    const grant=allowedTeam(user, own.teamId);
    if (!allowExecution || !grant.allowExecution) return false;
    if(user.adminView)return true;
    let sameProject=false;
    try {
      const authorized = own.workingCwd || grant.cwd;
      sameProject = Boolean(authorized && run.cwd && realpathSync(authorized) === authorized && realpathSync(run.cwd) === authorized);
    } catch {}
    return sameProject && run.employeeRestricted === true && (run.employeeTeamPolicy === true || (!run.fullServerAccess &&
      !run.members?.some((m) => m.accessMode === 'full-access')));
  }
  function canExecuteTask(user, own, run) {
    return Boolean(run?.canContinue && !run.requiresMemberConfiguration && canManageTask(user, own, run));
  }
  function taskMenuControls(user, own, run) {
    const manage = canManageTask(user, own, run);
    return {
      canManage: manage,
      canPause: manage && Boolean(run.canContinue) && ['running','idle'].includes(run.status),
      canResume: manage && !run.requiresMemberConfiguration && Boolean(run.canContinue) && ['paused','stopped','hibernated','failed','completed'].includes(run.status),
      canArchive: manage && Boolean(run.canContinue) && run.status !== 'pausing',
    };
  }
  function safeArchivedTask(req) {
    const own = req.employee.adminView ? null : taskRow(req.params.id, req.employee.id);
    if (!req.employee.adminView && !own) throw safeError(404, 'Không tìm thấy task lưu trữ.');
    const row = teams.records().find((r) => r.sessionId === req.params.id && r.archivedAt);
    if (!row || (own && own.teamId !== row.teamId)) throw safeError(404, 'Không tìm thấy task lưu trữ.');
    allowedTeam(req.employee, row.teamId);
    if (lifecycleBusy(row.sessionId)) throw safeError(409, 'Task đang được cập nhật.');
    return { row, own: own || { id: row.sessionId, name: approvedName(row.name), teamId: row.teamId } };
  }
  const safeTask = (req) => {
    const preview = req.employee.adminView === true;
    const r = preview ? teams.get(req.params.id) : null;
    const own =
      preview && r
        ? {
            id: req.params.id,
            teamId: r.teamId,
            name: approvedName(r.name),
            messages: (() => {
              const sent = (r.messages || [])
                .filter((m) => m.kind === 'task' && typeof m.text === 'string')
                .map((m) => ({ text: m.text, at: m.at || r.createdAt }));
              const local = taskRow(req.params.id, req.employee.id)?.messages || [];
              return sent.length
                ? sent
                : local.length
                  ? local
                  : r.startEmpty ? [] : [{ text: 'Yêu cầu đã gửi tới Team.', at: r.createdAt }];
            })(),
          }
        : taskRow(req.params.id, req.employee.id);
    if (!own) throw safeError(404, 'Không tìm thấy task.');
    allowedTeam(req.employee, own.teamId);
    if (lifecycleBusy(own.id)) throw safeError(409, 'Task đang được cập nhật.');
    const run = r || teams.get(own.id);
    if (!run || run.teamId !== own.teamId) throw safeError(404, 'Task không còn khả dụng.');
    return { own, run };
  };
  router.get('/auth', (req, res) => {
    const u = session(req);
    res.json({ authenticated: Boolean(u), ...(u ? publicUser(u) : {}) });
  });
  router.post(
    '/login',
    wrap(async (req, res) => {
      const n = typeof req.body?.username === 'string' ? req.body.username.toLowerCase() : '';
      const p = req.body?.password;
      const key = 'all',
        attempt = rate.get(key) || { count: 0, until: now() + 15 * 60000 };
      if (attempt.until <= now()) {
        attempt.count = 0;
        attempt.until = now() + 15 * 60000;
      }
      if (attempt.count >= 10) throw safeError(429, 'Quá nhiều lần thử.');
      const u = byUsername(n);
      if (!employeeLoginPasswordValid(u, p, dummyPasswordRecord)) {
        attempt.count++;
        rate.set(key, attempt);
        throw safeError(401, 'Tên đăng nhập hoặc mật khẩu không đúng.');
      }
      rate.delete(key);
      const previous = cookieToken(req, cookie);
      if (previous) logins.delete(hashToken(previous));
      const token = randomBytes(32).toString('hex'),
        expires = now() + 12 * 3600000;
      logins.deleteExpired(now());
      logins.create(hashToken(token), u.id, expires);
      clearAdmin(req, res);
      secureCookie(req, res, token, expires);
      res.json(publicUser(u));
    }),
  );
  router.post('/logout', (req, res) => {
    const t = cookieToken(req, cookie);
    if (t) logins.delete(hashToken(t));
    secureCookie(req, res, '', 0);
    if (getAdmin(req)) clearAdmin(req, res);
    res.json({ ok: true });
  });
  router.use(auth);
  router.get('/tasks/:id/browser/stream', wrap(async (req,res) => {
    if (!teamBrowser) throw safeError(404,'Browser đang tạm tắt.');
    const {own,run}=safeTask(req);
    if (!teamBrowser || !canManageTask(req.employee,own,run)) throw safeError(403,'Task chưa được cấp quyền Browser.');
    await teamBrowser.stream(own.id,res,()=>{
      try{const fresh=session(req);if(!fresh||fresh.id!==req.employee.id)return false;const latest=safeTask({params:req.params,employee:fresh});return canManageTask(fresh,latest.own,latest.run);}catch{return false;}
    });
  }));
  router.get('/tasks/:id/browser', wrap(async (req,res) => {
    if (!teamBrowser) throw safeError(404,'Browser đang tạm tắt.');
    const {own,run}=safeTask(req);
    if (!teamBrowser || !canManageTask(req.employee,own,run)) throw safeError(403,'Task chưa được cấp quyền Browser.');
    res.set('Cache-Control','no-store').json(await teamBrowser.run(own.id,{action:'snapshot'}));
  }));
  router.post('/tasks/:id/browser', wrap(async (req,res) => {
    if (!teamBrowser) throw safeError(404,'Browser đang tạm tắt.');
    const {own,run}=safeTask(req);
    if (!teamBrowser || !canExecuteTask(req.employee,own,run)) throw safeError(403,'Task chưa được cấp quyền Browser.');
    res.set('Cache-Control','no-store').json(await teamBrowser.run(own.id,req.body));
  }));

  // The client selects only a published Team member. Never accept account IDs,
  // models, cwd, prompts or execution permissions from an employee probe request.
  router.post('/teams/:teamId/agents/:agentId/probe', wrap(async (req,res) => {
    const {teamId,agentId}=req.params;
    const grant=allowedTeam(req.employee,teamId);
    if(!probeTeamAgent||!allowExecution||grant.allowExecution!==true)throw safeError(403,'Team chưa được cấp quyền kiểm tra agent.');
    const resolveAgent=()=>teams.library(teamId,false,{resources:false,diagnostics:false}).agents.find(a=>a.id===agentId&&providers.has(a.provider)&&a.accountId&&!a.metadataPending);
    const agent=resolveAgent();
    if(!agent)throw safeError(404,'Không tìm thấy agent được cấp quyền.');
    const authorized=()=>{
      try{
        const user=session(req);
        if(!user||user.id!==req.employee.id||allowedTeam(user,teamId).allowExecution!==true)return false;
        return resolveAgent()?.accountId===agent.accountId;
      }catch{return false;}
    };
    return probeTeamAgent(req,res,agent,authorized,req.employee.id);
  }));
  router.get(
    '/teams',
    wrap(async (req, res) => {
      const all = teams.folders.list();
      res.json(
        assignment(req.employee).flatMap((g) => {
          const t = all.find((t) => t.id === g.teamId);
          if (!t) return [];
          try {
            const lib = teams.library(t.id, false, { resources: false, diagnostics: false });
            const leaderId = teamLeader(lib, t.id);
            let workspace = null;
            if (g.allowExecution) {
              try { const { cwd, ...visible } = employeeWorkspace(t.id, g, req.employee.adminView); workspace = visible; } catch {}
            }
            const workspaces = req.employee.adminView
              ? (t.defaultCwd ? (workspace ? [workspace] : []) : adminWorkspaceChoices(t.id).map(({ cwd, ...w }) => w))
              : [];
            const support = leaderSupportDefaults(lib, leaderId);
            const members = lib.agents.filter(a => providers.has(a.provider));
            return [
              {
                id: t.id,
                name: approvedName(t.name, 'Team'),
                canCreate:
                  allowExecution &&
                  g.allowExecution === true &&
                  members.length >= 1 && members.length <= 10 &&
                  Boolean(leaderId) &&
                  Boolean(workspace),
                canProbe: Boolean(probeTeamAgent && allowExecution && g.allowExecution === true),
                workspace, ...(req.employee.adminView ? { workspaces } : {}),
                leaderSupport: { enabled: support.enabled, maxConcurrent: support.settings.maxConcurrent },
                members: lib.agents
                  .filter((a) => providers.has(a.provider))
                  .map((a) => ({
                    id: String(a.id),
                    name: approvedName(a.name, 'Agent'),
                    provider: a.provider,
                    canProbe: Boolean(a.accountId && !a.metadataPending),
                    role: a.id === leaderId ? 'leader' : 'worker',
                    roleMd: employeeText(
                      (req.employee.adminView ? a.instructions : g.roles?.[a.id]) ||
                        (a.id === leaderId
                          ? '# Leader\nPhân tích yêu cầu, phân công và nghiệm thu.'
                          : '# Worker\nThực hiện nhiệm vụ được phân công và báo cáo kết quả.'),
                      4000,
                    ),
                  })),
              },
            ];
          } catch {
            return [{ id: t.id, name: approvedName(t.name, 'Team'), canCreate: false, members: [] }];
          }
        }),
      );
    }),
  );
  router.get(
    '/tasks',
    wrap(async (req, res) => {
      const groups = new Set(assignment(req.employee).map((x) => x.teamId));
      const active = teams.list();
      if (req.employee.adminView)
        return res.json(
          active
            .filter((r) => groups.has(r.teamId))
            .map((r) => ({
              id: r.sessionId,
              teamId: r.teamId,
              name: approvedName(r.name),
              status: status(r.status),
              createdAt: safeDate(r.createdAt),
              ...taskMenuControls(req.employee, { teamId: r.teamId }, r),
            })),
        );
      res.json(
        tasks.listOwned(req.employee.id)
          .filter((t) => groups.has(t.team_id))
          .flatMap((t) => {
            const r = active.find((r) => r.sessionId === t.id && r.teamId === t.team_id);
            return r
              ? [
                  {
                    id: t.id,
                    teamId: t.team_id,
                    name: t.name,
                    status: status(r.status),
                    createdAt: safeDate(r.createdAt),
                    ...taskMenuControls(req.employee, { teamId: t.team_id, workingCwd: t.working_cwd || null }, r),
                  },
                ]
              : [];
          }),
      );
    }),
  );
  router.get('/archives', wrap(async (req, res) => {
    const groups = new Set(assignment(req.employee).map((g) => g.teamId));
    const owned = new Set(tasks.ownedIds(req.employee.id));
    res.json(teams.records().filter((r) => r.archivedAt && groups.has(r.teamId) &&
      (req.employee.adminView || owned.has(r.sessionId))).map((r) => {
      const own = req.employee.adminView ? { teamId: r.teamId } : taskRow(r.sessionId, req.employee.id);
      const manage = canManageTask(req.employee, own, r);
      return { id: r.sessionId, teamId: r.teamId, name: approvedName(r.name), archivedAt: safeDate(r.archivedAt),
        canManage: manage, requiresAdminRestore: (r.fullServerAccess !== false && !(r.employeeRestricted && r.employeeTeamPolicy)) || !manage };
    }));
  }));
  router.get('/archives/:id/conversation', wrap(async (req, res) => {
    const { row, own } = safeArchivedTask(req);
    const before = req.query.before;
    if (before !== undefined && (typeof before !== 'string' || !/^\d{1,8}$/.test(before))) throw safeError(400, 'Vị trí lịch sử không hợp lệ.');
    const history = teams.archivedConversation(row.sessionId, before === undefined ? undefined : Number(before), true);
    res.json({ before: history.before, messages: employeeArchiveMessages(history.messages, own, req.employee.adminView) });
  }));
  router.post('/tasks/:id/pause', wrap(async (req, res) => {
    const { own, run } = safeTask(req);
    if (!taskMenuControls(req.employee, own, run).canPause) throw safeError(403,'Task không được phép tạm dừng.');
    await stopTeamTask(own.id);
    res.json({ ok: true });
  }));
  router.post('/tasks/:id/archive', wrap(async (req, res) => {
    const { own, run } = safeTask(req);
    if (!taskMenuControls(req.employee, own, run).canArchive) throw safeError(403,'Task không được phép lưu trữ.');
    await archiveTeamTask(own.id);
    res.json({ ok: true });
  }));
  router.post('/archives/:id/restore', wrap(async (req, res) => {
    const { own, row } = safeArchivedTask(req);
    if (!canManageTask(req.employee, own, row)) throw safeError(403,'Task không được phép khôi phục.');
    await restoreTeamTask(own.id);
    res.json({ ok: true });
  }));
  async function deleteEmployeeTask(req,res,archived) {
    const target = archived ? safeArchivedTask(req) : safeTask(req);
    const own = target.own, run = archived ? target.row : target.run;
    if (!canManageTask(req.employee,own,run)) throw safeError(403,'Task không được phép xóa.');
    if (typeof req.body?.confirmName !== 'string' || req.body.confirmName !== own.name) throw safeError(400,'Nhập đúng tên task để xác nhận xóa.');
    await removeTeamTask(own.id);
    tasks.delete(own.id);
    res.json({ ok: true });
  }
  router.delete('/tasks/:id', wrap((req,res)=>deleteEmployeeTask(req,res,false)));
  router.delete('/archives/:id', wrap((req,res)=>deleteEmployeeTask(req,res,true)));
  router.post(
    '/tasks',
    wrap(async (req, res) => {
      if (!allowExecution) throw safeError(409, 'Máy chủ chưa hỗ trợ Employee task.');
      const { teamId, name, prompt, workspaceId, agentIds, leaderSupport } = req.body || {};
      const group = allowedTeam(req.employee, teamId);
      if (!group.allowExecution) throw safeError(403, 'Quản trị viên chưa cấp quyền thực thi cho team này.');
      const title = approvedName(validateText(name, 80, 'Tên task')),
        message = prompt === undefined || prompt === '' ? '' : validateText(prompt, 6000, 'Yêu cầu');
      const catalog = teams.library(teamId, false, { resources: false, diagnostics: false });
      const agents = catalog.agents.filter((a) => providers.has(a.provider));
      const leaderId = teamLeader(catalog, teamId);
      if (agents.length < 1 || agents.length > 10 || !leaderId)
        throw safeError(409, 'Team chưa có cấu hình hợp lệ.');
      const ids = agentIds === undefined ? agents.map(a => a.id) : agentIds;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 10 || new Set(ids).size !== ids.length ||
          !ids.includes(leaderId) || ids.some(id => typeof id !== 'string' || !agents.some(a => a.id === id)))
        throw safeError(400, 'Chọn Leader và các nhân viên thuộc Team đã cấp.');
      const team = teams.folders.get(teamId);
      // Only legacy Admin-view callers can supply an old workspace choice.
      // A configured Team default is authoritative for ALL Employee-site tasks.
      const legacyAdminChoice = req.employee.adminView && !team.defaultCwd && workspaceId !== undefined;
      const selectedWorkspace = legacyAdminChoice
        ? adminWorkspaceChoices(teamId).find(w => w.id === workspaceId)
        : employeeWorkspace(teamId, group, req.employee.adminView);
      if (!selectedWorkspace || (workspaceId !== undefined && workspaceId !== selectedWorkspace.id))
        throw safeError(400, 'Thư mục mặc định đã thay đổi. Tải lại Team.');
      const cwd = selectedWorkspace.cwd;
      const defaults = leaderSupportDefaults(catalog, leaderId);
      // New client may change only the support switch/count. A legacy client
      // continues to create a Team-configured task with helpers disabled.
      if (leaderSupport !== undefined && (!leaderSupport || typeof leaderSupport !== 'object' ||
          Array.isArray(leaderSupport) || Object.keys(leaderSupport).some(k => !['enabled','maxConcurrent'].includes(k)) ||
          typeof leaderSupport.enabled !== 'boolean' || !Number.isInteger(leaderSupport.maxConcurrent) ||
          leaderSupport.maxConcurrent < 1 || leaderSupport.maxConcurrent > 10))
        throw safeError(400, 'Cấu hình hỗ trợ Leader không hợp lệ.');
      const enabled = leaderSupport?.enabled === true;
      const settings = subagentSettings({ maxConcurrent: leaderSupport?.maxConcurrent ?? defaults.settings.maxConcurrent }, defaults.settings);
      let models = [];
      if (enabled) {
        try { models = await teams.leaderSubagentModels(leaderId, teamId, settings); }
        catch { throw safeError(409, 'Model/effort hỗ trợ Leader chưa phù hợp. Liên hệ quản trị viên cập nhật Team.'); }
      }
      // Recheck the authenticated assignment after asynchronous catalog work.
      const revalidate = () => {
        const user = session(req);
        if (!user || user.id !== req.employee.id) throw safeError(401, 'Vui lòng đăng nhập nhân viên.');
        const latestGroup = allowedTeam(user, teamId);
        const latestTeam = teams.folders.get(teamId);
        const stillLegacy = legacyAdminChoice && !latestTeam.defaultCwd;
        if (!latestGroup.allowExecution || (!stillLegacy && employeeWorkspace(teamId, latestGroup, user.adminView).cwd !== cwd) ||
            (stillLegacy && !adminWorkspaceChoices(teamId).some(w => w.id === workspaceId && w.cwd === cwd)))
          throw safeError(403, 'Phạm vi hoặc quyền thực thi đã thay đổi. Tải lại Team.');
        const latestCatalog=teams.library(teamId,false,{resources:false,diagnostics:false});
        if(teamLeader(latestCatalog,teamId)!==leaderId || ids.some(id=>!latestCatalog.agents.some(agent=>agent.id===id)))
          throw safeError(409,'Thành viên hoặc Leader đã thay đổi. Tải lại Team.');
      };
      revalidate();
      const input = {
        teamId, name: title, cwd, prompt: message,
        coordinationPrompt: catalog.coordinationPrompt,
        agentIds: ids, leaderId,
        fullServerAccess: false,
        leaderSubagentsEnabled: enabled,
        leaderSubagentSettings: settings,
        leaderSubagentModels: models,
        promptLanguage: 'vi',
      };
      let r;
      try {
        r = await startEmployeeTeam(input, {allowLeaderSupport:enabled,revalidate});
      } catch(error) {
        if(String(error.code||'').startsWith('SUDO_') || error.status===403 || error.status===401)throw error;
        throw safeError(409, 'Không tạo được task; kiểm tra trạng thái Team với quản trị viên.');
      }
      tasks.create({
        id: r.session.id,
        owner: req.employee.id,
        teamId,
        name: title,
        messages: JSON.stringify(message ? [{ text: message, at: new Date(now()).toISOString() }] : []),
        workingCwd: cwd,
      });
      res.status(201).json({ id: r.session.id, name: title });
    }),
  );
  function taskControls(user, own, run) {
    const allowed = canExecuteTask(user, own, run);
    let q = {};
    try {
      q = teams.promptQueue(own.id).read();
    } catch {}
    const paused = Boolean(q.paused || ['paused', 'pausing'].includes(run.status));
    const queueSupported =
      run.promptControlsVersion === 1 || ['idle', 'stopped', 'hibernated'].includes(run.status);
    const canceling = Boolean(q.cancelRequest);
    return {
      canSend: allowed && !paused && !canceling && (run.status !== 'running' || queueSupported),
      canResume: allowed && ['paused', 'stopped', 'hibernated', 'failed', 'completed'].includes(run.status),
      canCancel:
        allowed &&
        Boolean(
          run.teamCancelVersion === 1 &&
          run.hasTerminal &&
          q.active?.id &&
          !canceling &&
          !q.active?.finalizing,
        ),
      canAttach: allowed && Boolean(attachments),
      queueSupported,
      queueCount: Array.isArray(q.items) ? q.items.length : 0,
      queueActiveId: q.active?.id || null,
      canceling,
      composerPaused: paused,
    };
  }
  router.get(
    '/tasks/:id/live',
    wrap(async (req, res) => {
      const { own, run } = safeTask(req);
      res.json({
        ...employeeRunView(run, own, [], null, req.employee.adminView),
        ...employeeQuestionDetails(run, own, (run.harness?.requests || []).at(-1), req.employee.adminView),
        ...taskControls(req.employee, own, run),
      });
    }),
  );
  router.get(
    '/tasks/:id',
    wrap(async (req, res) => {
      const { own, run } = safeTask(req);
      let files = [];
      try {
        files = await employeeTaskMedia(media,own,run,req.employee.adminView);
      } catch {}
      const request = (run.harness?.requests || []).at(-1);
      let inputs=[];
      try {
        if((run.harness?.requests||[]).some(row=>employeeQuestionSources(run,own,row,req.employee.adminView).length))
          inputs=(await media.listInputs(own.id)).items;
      } catch{}
      const adminResultParts =
        req.employee.adminView && request?.status !== 'running'
          ? employeeResultParts(request ? request.result || '' : run.result || '', files)
          : [];
      res.json({
        ...employeeRunView(run, own, files, null, req.employee.adminView),
        ...employeeQuestionDetails(run, own, request, req.employee.adminView, inputs),
        history: employeeHistory(run, own, files, req.employee.adminView, inputs),
        ...taskControls(req.employee, own, run),
        ...(req.employee.adminView
          ? { adminResultParts, adminResult: adminResultParts.map((p) => p.text ?? 'Xem kết quả').join('') }
          : {}),
      });
    }),
  );
  const uploadOwner = (req, own) => req.employee.id + ':' + own.id;
  function checkUpload(req, own) {
    const row = employeeUploads.get(req.params.upload);
    if (!row || row.owner !== uploadOwner(req, own) || row.expires <= now())
      throw safeError(404, 'Không tìm thấy đính kèm.');
    return row;
  }
  function reapUploads() {
    for (const [id, row] of employeeUploads)
      if (row.expires <= now()) {
        employeeUploads.delete(id);
        try {
          attachments.discard(id);
        } catch {}
      }
  }
  function taskHostPicker(req) {
    const {own,run}=safeTask(req);
    if(!attachments||!canExecuteTask(req.employee,own,run))throw safeError(403,'Không có quyền đính kèm.');
    const grant=allowedTeam(req.employee,own.teamId);
    return {own,picker:hostAttachmentPicker({cwd:run.cwd,adminView:req.employee.adminView,grantedCwd:grant.cwd})};
  }
  router.get('/tasks/:id/attachment-browser',wrap(async(req,res)=>{
    const {picker}=taskHostPicker(req);res.json(picker.list(req.query.path??''));
  }));
  router.post('/tasks/:id/attachments/host',wrap(async(req,res)=>{
    const {own,picker}=taskHostPicker(req);reapUploads();
    const owner=uploadOwner(req,own);
    if(employeeUploads.size>=32||[...employeeUploads.values()].filter(row=>row.owner===owner).length>=attachmentCount)throw safeError(429,'Đã đầy kho đính kèm tạm.');
    if(typeof req.body?.folder!=='boolean')throw safeError(400,'Mục đính kèm không hợp lệ.');
    const id=randomUUID();
    const {name,bytes}=picker.read(req.body.path,req.body.folder);
    employeeUploads.set(id,{owner,name,size:bytes.length,expires:now()+30*60*1000,complete:false});
    try {
      for(let offset=0;offset<bytes.length||offset===0;offset+=binaryAttachmentChunk){
        const end=Math.min(bytes.length,offset+binaryAttachmentChunk);
        await attachments.stageBinary({id,name,size:bytes.length,offset,last:end===bytes.length,bytes:bytes.subarray(offset,end)});
        if(end===bytes.length)break;
      }
      employeeUploads.get(id).complete=true;
      res.status(201).json({id,name});
    }catch(error){employeeUploads.delete(id);attachments.discard(id);throw error;}
  }));
  router.post(
    '/tasks/:id/attachments',
    wrap(async (req, res) => {
      const { own, run } = safeTask(req);
      if (!attachments || !canExecuteTask(req.employee, own, run))
        throw safeError(403, 'Không có quyền đính kèm.');
      reapUploads();
      const { name, size } = req.body || {},
        owner = uploadOwner(req, own);
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 120 ||
        /[\x00-\x1f\x7f/\\]/.test(name) ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        size > attachmentBytes
      )
        throw safeError(400, 'Tên tệp hoặc kích thước không hợp lệ.');
      if (
        employeeUploads.size >= 32 ||
        [...employeeUploads.values()].filter((row) => row.owner === owner).length >= attachmentCount
      )
        throw safeError(429, 'Đã đầy kho đính kèm tạm.');
      const id = randomUUID();
      employeeUploads.set(id, { owner, name, size, expires: now() + 30 * 60 * 1000, complete: false });
      res.status(201).json({ id, chunkSize: binaryAttachmentChunk });
    }),
  );
  router.put(
    '/tasks/:id/attachments/:upload',
    (req, res, next) => {
      if (
        !req.is('application/octet-stream') ||
        (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')
      )
        return res.status(415).json({ error: 'Đính kèm không hợp lệ.' });
      if (uploading >= 8) return res.status(429).json({ error: 'Đang tải nhiều tệp, thử lại.' });
      uploading++;
      let ended = false;
      const release = () => {
        if (!ended) {
          ended = true;
          uploading--;
        }
      };
      res.once('close', release);
      express.raw({ type: 'application/octet-stream', limit: binaryAttachmentChunk, inflate: false })(
        req,
        res,
        (e) => {
          if (e) {
            release();
            return next(e);
          }
          next();
        },
      );
    },
    wrap(async (req, res) => {
      const { own, run } = safeTask(req);
      if (!attachments || !canExecuteTask(req.employee, own, run))
        throw safeError(403, 'Không có quyền đính kèm.');
      const row = checkUpload(req, own);
      const offset = Number(req.query.offset),
        last = req.query.last === '1';
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      await attachments.stageBinary({
        id: req.params.upload,
        name: row.name,
        size: row.size,
        offset,
        last,
        bytes,
      });
      if (last) row.complete = true;
      row.expires = now() + 30 * 60 * 1000;
      res.json({ ok: true });
    }),
  );
  router.delete(
    '/tasks/:id/attachments/:upload',
    wrap(async (req, res) => {
      const { own } = safeTask(req);
      checkUpload(req, own);
      attachments.discard(req.params.upload);
      employeeUploads.delete(req.params.upload);
      res.json({ ok: true });
    }),
  );
  router.post(
    '/tasks/:id/messages',
    wrap(async (req, res) => {
      const { own, run } = safeTask(req);
      if (!canExecuteTask(req.employee, own, run))
        throw safeError(403, 'Task không còn được phép chạy dưới quyền này.');
      const controls = taskControls(req.employee, own, run);
      if (!controls.canSend)
        throw safeError(
          409,
          controls.composerPaused ? 'Tiếp tục phiên trước khi gửi.' : 'Team chưa thể nhận yêu cầu.',
        );
      const ids = req.body?.attachmentIds || [];
      if (
        !Array.isArray(ids) ||
        ids.length > attachmentCount ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => typeof id !== 'string')
      )
        throw safeError(400, 'Đính kèm không hợp lệ.');
      for (const id of ids) {
        const row = employeeUploads.get(id);
        if (!row || row.owner !== uploadOwner(req, own) || !row.complete || row.expires <= now())
          throw safeError(400, 'Đính kèm không thuộc task hoặc chưa tải xong.');
      }
      const replyIds=req.body?.assetReplyIds||[];
      if(!Array.isArray(replyIds)||replyIds.length>12||new Set(replyIds).size!==replyIds.length||replyIds.some(id=>typeof id!=='string'))throw safeError(400,'Tệp phản hồi không hợp lệ.');
      const authorizedReplies=replyIds.length?await employeeTaskMedia(media,own,run,req.employee.adminView):[];
      const refsForReply=replyIds.map(id=>{
        const file=authorizedReplies.find(row=>row.id===id);
        if(!file)throw safeError(404,'Không tìm thấy tệp phản hồi.');
        const key=file.key||'';
        const source=/^harbor-(?:image|file|folder):[a-f0-9-]{36}$/.test(key)?key:(key.startsWith('output:')?'output:':'./')+(key.startsWith('output:')?key.slice(7):key).split('/').map(part=>encodeURIComponent(part).replaceAll('(','%28').replaceAll(')','%29')).join('/');
        return {name:file.name,source};
      });
      const text = validateText(req.body?.prompt || (ids.length ? 'Xem tệp đính kèm.' : replyIds.length?'Phản hồi tệp kết quả.':''), 6000, 'Yêu cầu');
      const replyText=[text,...refsForReply.map(file=>'Phản hồi về tệp: '+attachmentLink(file))].join('\n\n');
      if(replyText.length>6000)throw safeError(400,'Nội dung phản hồi quá dài.');
      if (/^\/status$/i.test(text.trim()))
        throw safeError(400, 'Dùng lệnh /status để xem tiến độ, không gửi tới agent.');
      const quote = employeeReply(run, own, req.body?.reply, req.employee.adminView);
      const requestId = randomUUID();
      const displayText = appendTeamReply(replyText, quote);
      const access = await requireSessionSudo(own.id);
      const latestUser=session(req);
      if (!latestUser || latestUser.id!==req.employee.id || !canExecuteTask(latestUser, own, teams.get(own.id))) throw safeError(403,'Quyền task đã thay đổi.');
      let published, sentSources=[];
      try {
        if (ids.length) published = attachments.publish(run.id, ids);
        const refs = published?.items || [];
        sentSources=[...new Set([...refs, ...refsForReply].map(file=>file.source).filter(source=>/^harbor-file:[a-f0-9-]{36}$/.test(source)))];
        const prompt = appendTeamReply(attachmentPrompt(replyText, refs), quote);
        if (controls.queueSupported)
          teams.addPrompt(own.id, { id: requestId, text: displayText, prompt, attachments: refs });
        else if (!ids.length) teams.followup(own.id, { prompt }, operationLocks());
        else throw safeError(409, 'Phiên chưa hỗ trợ hàng đợi đính kèm.');
        if(access?.key)remapTeamGrant(own.id,access.key);
        published?.release();
        ids.forEach((id) => employeeUploads.delete(id));
      } catch (e) {
        published?.rollback();
        throw safeError(
          e.status && e.status < 500 ? e.status : 409,
          e.message || 'Team chưa thể nhận yêu cầu.',
        );
      }
      if (taskRow(own.id, req.employee.id))
        tasks.updateMessages(
          own.id,
          req.employee.id,
          JSON.stringify(
            [...own.messages, { text: displayText, requestId, attachmentSources:sentSources, at: new Date(now()).toISOString() }].slice(
              -100,
            ),
          ),
        );
      res.status(202).json({ ok: true });
    }),
  );
  router.post(
    '/tasks/:id/cancel',
    wrap(async (req, res) => {
      const { own, run } = safeTask(req);
      if (!canExecuteTask(req.employee, own, run)) throw safeError(403, 'Không có quyền hủy yêu cầu.');
      const controls = taskControls(req.employee, own, run);
      if (!controls.canCancel || req.body?.expectedId !== controls.queueActiveId)
        throw safeError(409, 'Yêu cầu đã thay đổi hoặc không thể hủy.');
      teams.cancelPrompt(own.id, controls.queueActiveId);
      res.status(202).json({ ok: true });
    }),
  );
  router.post(
    '/tasks/:id/resume',
    wrap(async (req, res) => {
      const { own, run } = safeTask(req);
      if (!canExecuteTask(req.employee, own, run)) throw safeError(403, 'Task không được phép tiếp tục.');
      if (!['paused', 'stopped', 'hibernated', 'failed', 'completed'].includes(run.status))
        throw safeError(409, 'Team không ở trạng thái cần tiếp tục.');
      const access=await requireSessionSudo(own.id);
      const latestUser=session(req);
      if (!latestUser || latestUser.id!==req.employee.id || !canExecuteTask(latestUser, own, teams.get(own.id))) throw safeError(403,'Quyền task đã thay đổi.');
      try {
        teams.validateResume(own.id, operationLocks());
        teams.reopen(own.id,{reauthorize:access?.newGrant===true});
        if(access?.key)remapTeamGrant(own.id,access.key);
      } catch {
        throw safeError(409, 'Team chưa thể tiếp tục. Kiểm tra cấu hình từ Admin.');
      }
      res.status(202).json({ ok: true });
    }),
  );
  router.get('/tasks/:id/questions/:requestId/images/:imageId/:mode',wrap(async(req,res)=>{
    const {own,run}=safeTask(req),{requestId,imageId,mode}=req.params;
    if(!['thumbnail','stream'].includes(mode))throw safeError(404,'Không tìm thấy ảnh.');
    const isThumb=mode==='thumbnail';
    if(isThumb?questionThumbnailRequests>=8:streams>=8)throw safeError(429,'Đang mở nhiều ảnh. Thử lại sau.');
    if(isThumb)questionThumbnailRequests++;else streams++;
    let opened, timer;
    const abort=new AbortController();
    const permitted=()=>{
      const user=session(req);
      return Boolean(user&&user.id===req.employee.id&&(user.adminView||taskRow(own.id,user.id))&&assignment(user).some(g=>g.teamId===own.teamId));
    };
    try{
      const request=(run.harness?.requests||[]).find(row=>row.id===requestId);
      const sources=employeeQuestionSources(run,own,request,req.employee.adminView);
      if(!sources.length)throw safeError(404,'Không tìm thấy ảnh đính kèm.');
      const inputs=(await Promise.all(sources.map(async source=>(await media.listInputs(own.id,source)).items))).flat();
      const row=employeeQuestionImageRows(run,own,request,req.employee.adminView,inputs).find(r=>r.id===imageId);
      if(!row||!permitted())throw safeError(404,'Không tìm thấy ảnh đính kèm.');
      opened=await media.openStream(own.id,row.key,row.version,true);
      res.set({'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'});
      if(isThumb){
        const bytes=await thumbnail(opened);
        if(!permitted())throw safeError(403,'Không còn quyền xem ảnh.');
        if(!await opened.current())throw safeError(409,'Ảnh đã thay đổi.');
        return bytes?res.type('image/jpeg').send(bytes):res.status(204).end();
      }
      if(!permitted())throw safeError(403,'Không còn quyền xem ảnh.');
      res.set({'Content-Type':opened.mime,'Content-Length':String(opened.size)});
      if(req.method==='HEAD')return res.end();
      timer=setInterval(()=>{try{if(!permitted())abort.abort();}catch{abort.abort();}},1000);timer.unref();
      await pipeline(opened.handle.createReadStream({start:0,autoClose:false}),res,{signal:abort.signal});
    }finally{
      clearInterval(timer);if(isThumb)questionThumbnailRequests--;else streams--;
      await opened?.handle.close();
    }
  }));
  async function findFile(req) {
    const { own,run } = safeTask(req);
    const row = (await employeeTaskMedia(media,own,run,req.employee.adminView)).find((x) => x.id === req.params.file);
    if (!row) throw safeError(404, 'Không tìm thấy tệp được phép xem.');
    return { own, row };
  }
  router.get(
    '/tasks/:id/files/:file/chunk',
    wrap(async (req, res) => {
      const { own, row } = await findFile(req);
      if (row.format === 'web') throw safeError(415, 'Web preview chỉ hỗ trợ xem.');
      const offset = Number(req.query.offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0) throw safeError(400, 'Vị trí không hợp lệ.');
      const got = await media.read(own.id, row.key, row.version, row.origin==='user'?'download':'preview', offset);
      if (typeof got.data !== 'string') throw safeError(415, 'Tệp không hỗ trợ xem.');
      res.json({ data: got.data, next: got.next, size: got.size });
    }),
  );
  router.get(
    '/tasks/:id/files/:file/stream',
    wrap(async (req, res) => {
      const { own, row } = await findFile(req);
      if (!['image', 'video', 'audio'].includes(row.format)) throw safeError(415, 'Tệp không hỗ trợ phát.');
      if (streams >= 8) throw safeError(429, 'Đang mở nhiều tệp. Thử lại sau.');
      streams++;
      let opened;
      try {
        opened = await media.openStream(own.id, row.key, row.version, row.format === 'image');
        const part = mediaByteRange(req.headers.range, opened.size);
        if (!part)
          return res
            .status(416)
            .set('Content-Range', 'bytes */' + opened.size)
            .end();
        const { start, end } = part;
        res.set({
          'Accept-Ranges': 'bytes',
          'Content-Type': opened.mime,
          'Content-Length': String(end - start + 1),
          'Cache-Control': 'private, no-store',
          'Cross-Origin-Resource-Policy': 'same-origin',
        });
        if (req.headers.range) res.status(206).set('Content-Range', `bytes ${start}-${end}/${opened.size}`);
        if (req.method === 'HEAD') return res.end();
        const abort = new AbortController(),
          timer = setInterval(() => {
            try {
              if (
                !session(req) ||
                (!req.employee.adminView && !taskRow(own.id, req.employee.id)) ||
                !assignment(session(req)).some((g) => g.teamId === own.teamId)
              )
                abort.abort();
            } catch {
              abort.abort();
            }
          }, 1000);
        timer.unref();
        try {
          await pipeline(opened.handle.createReadStream({ start, end, autoClose: false }), res, {
            signal: abort.signal,
          });
        } finally {
          clearInterval(timer);
        }
      } finally {
        streams--;
        await opened?.handle.close();
      }
    }),
  );
  router.get(
    '/tasks/:id/files/:file/web',
    wrap(async (req, res) => {
      const { own, row } = await findFile(req);
      if (row.format !== 'web') throw safeError(415, 'Tệp không hỗ trợ web preview.');
      const got = await media.read(own.id, row.key, row.version, 'preview', 0);
      if (typeof got.text !== 'string') throw safeError(415, 'Không đọc được nội dung.');
      res
        .set({
          'Content-Type': 'text/html; charset=utf-8',
          'X-Frame-Options': 'SAMEORIGIN',
          'Cache-Control': 'private, no-store',
          'Content-Security-Policy':
            "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; frame-ancestors 'self'; base-uri 'none'",
        })
        .send(got.text);
    }),
  );
  // Separate cookie and route namespace; employees can never pass the old Admin guard.
  app.use('/api/employee', router);
  admin.use(requireAdmin);
  admin.get(
    '/accounts',
    wrap(async (_req, res) =>
      res.json({
        users: users.list()
          .map((u) => ({ ...u, assignment: JSON.parse(u.assignment) })),
        teams: teams.folders.list().map((t) => ({
          id: t.id,
          name: t.name,
          defaultCwd: t.defaultCwd || null,
          members: (() => {
            try {
              return teams
                .library(t.id, false, { resources: false, diagnostics: false })
                .agents.map((a) => ({ id: a.id, name: a.name }));
            } catch {
              return [];
            }
          })(),
        })),
      }),
    ),
  );
  admin.post(
    '/accounts',
    wrap(async (req, res) => {
      const username = validateText(req.body?.username, 64, 'Username').toLowerCase();
      const password = req.body?.password;
      if (
        !/^[\w.@-]{3,64}$/.test(username) ||
        typeof password !== 'string' ||
        password.length < 12 ||
        password.length > 256
      )
        throw safeError(400, 'Username 3–64 ký tự, mật khẩu 12–256 ký tự.');
      const groups = req.body?.assignment;
      if (
        !Array.isArray(groups) ||
        !groups.length ||
        groups.length > 20 ||
        new Set(groups.map((g) => g.teamId)).size !== groups.length
      )
        throw safeError(400, 'Chọn ít nhất một team.');
      const grants = groups.map((g) => {
        const team = teams.folders.list().find(t => t.id === g.teamId);
        if (!team) throw safeError(400, 'Team không tồn tại.');
        return {
          teamId: g.teamId,
          cwd: employeeWorkspace(g.teamId, g).cwd,
          allowExecution: g.allowExecution === true,
          roles: Object.fromEntries(
            Object.entries(g.roles || {}).filter(
              ([k, v]) => typeof k === 'string' && typeof v === 'string' && v.length <= 4000,
            ),
          ),
        };
      });
      if (users.usernameExists(username))
        throw safeError(409, 'Username đã tồn tại.');
      const id = randomUUID();
      users.create({
        id,
        username,
        password: JSON.stringify(passwordRecord(password)),
        assignment: JSON.stringify(grants),
      });
      res.status(201).json({ id, username });
    }),
  );
  admin.delete(
    '/accounts/:id',
    wrap(async (req, res) => {
      users.disable(req.params.id);
      logins.deleteForUser(req.params.id);
      res.json({ ok: true });
    }),
  );
  app.use('/api/employee-admin', admin);
}
