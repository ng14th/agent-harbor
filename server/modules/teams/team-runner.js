import { readFileSync, writeFileSync, renameSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { coordinatorDecision, workerPrivilegeRequest, workerConsultation } from '../agents/provider-runs.js';
import { createAgentSessions } from '../agents/agent-sessions.js';
import { waitForTeamResume } from './team-pause.js';
import { teamAccessVersion } from './team-access.js';
import { createLeaderApprover } from './team-approval.js';
import { openStore } from '../../infrastructure/store.js';
import { createPromptQueue } from '../agents/prompt-queue.js';
import { createTeamHarness, harnessSchema, harnessVersion, harnessRoundLimit } from './team-harness.js';
import { createTeamPrompt, teamPromptVersion, teamPromptFormatVersion } from './team-prompts.js';
import { beginQuestionReview, endQuestionReview, questionReviewVersion } from '../workspace/question-reviews.js';
import { ensureSessionOutput } from '../workspace/session-output.js';
import { promptLogVersion } from './team-prompt-log.js';

// A marker may outlive the runner between persisting the steering update and
// unlinking the file. Its identity distinguishes a retry from a new steer.
function readSteerMarker(file) {
  const raw = readFileSync(file, 'utf8'), item = JSON.parse(raw);
  const stat = statSync(file);
  const id = item.id || item.steerId || createHash('sha256').update(raw + '\0' + stat.ino + '\0' + stat.mtimeMs).digest('hex');
  return { item, id };
}
function lateSteerQueueId(id) {
  const hash = createHash('sha256').update('late-steer:' + id).digest('hex');
  return [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join('-');
}
const alreadySteered = (messages, id) => messages.some(message => message.kind === 'steer' && message.steerId === id);
const providerName = member => ({ codex: 'Codex', gemini: 'Antigravity', claude: 'Claude' })[member.provider || 'codex'] || member.provider;

// Runs inside tmux, independently of the web service and browser connection.
export async function runTeam(job, history = [], runtime, revision = 0, checkpoint = null) {
  const ownsRuntime = !runtime;
  runtime ||= createAgentSessions(job);
  runtime.requestId = job.requestId || job.id;
  process.umask(0o077);
  const state = { revision, requestId: job.requestId || job.id, taskPrompt: job.prompt, configurationRevision: job.configurationRevision || null, configurationSupported: true, status: 'running', pauseSupported: true, messages: [...history], result: null, error: null };
  const harness = job.harnessVersion === harnessVersion ? createTeamHarness(job, checkpoint) : null;
  if (harness) {
    state.harness = harness.snapshot; state.taskPrompt = harness.request.prompt;
    if (harness.request.prompt !== job.prompt) job = { ...job, prompt: harness.request.prompt + '\n\nCONTINUATION REQUEST:\n' + job.prompt };
  }
  let stopped = false, interrupted = false, resuming = null, steerInFlight = null;
  const activities = new Map();
  function activity(member, phase) {
    if (phase) activities.set(member.id, { agentId: member.id, phase, startedAt: new Date().toISOString() });
    else activities.delete(member.id);
    state.activity = [...activities.values()].at(-1) || null;
  }
  function wait() {
    return resuming ||= waitForTeamResume(job.path, state, save, () => stopped || interrupted).finally(() => { resuming = null; });
  }
  function save() {
    state.revision = (state.revision || 0) + 1;
    state.configurationSupported = true;
    state.diagnosticsVersion = 1; state.promptPolicyVersion = teamPromptVersion; state.promptFormatVersion = teamPromptFormatVersion; state.questionReviewVersion = questionReviewVersion;
    state.accessPolicyVersion = teamAccessVersion; state.promptLogVersion = promptLogVersion;
    state.promptControlsVersion = 1; state.steerStatusSupported = true; state.memberPolicySupported = true;
    state.runnerPid = process.pid;
    state.agentSessions = runtime.snapshot();
    writeFileSync(join(job.path, 'state.tmp'), JSON.stringify(state), { mode: 0o600 });
    renameSync(join(job.path, 'state.tmp'), join(job.path, 'state.json'));
  }
  function message(agentId, kind, text, target = null) {
    state.messages.push({ agentId, kind, text, target, at: new Date().toISOString() });
    save(); console.log(`\n[${agentId} · ${kind}${target ? ` → ${target}` : ''}]\n${text}\n`);
  }
  runtime.onChange = save;
  function stop() { stopped = true; approvals.close(); runtime.close(); }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  const workers = job.members.filter(member => member.id !== job.leaderId);
  const leader = job.members.find(member => member.id === job.leaderId);
  const approvals = createLeaderApprover(job, { runtimeFactory: runtime.createReviewRuntime, onChange: snapshot => { state.leaderSubagents = snapshot; save(); }, context: () => state.messages.slice(-12), event: (kind, member, summary, decision) => {
    if (kind === 'request') {
      activity(leader, 'approving');
      message(member.id, 'approval_request', `Xin trưởng nhóm phê duyệt: ${summary}`, leader.id);
    } else {
      message(leader.id, 'approval_decision', `${decision.approved ? 'Cho phép' : 'Từ chối'}: ${summary}\n${decision.reason}`, member.id);
      activity(leader, null); activity(member, 'working'); save();
    }
  } });
  state.leaderSubagentsSupported = true; state.leaderSubagentSettingsSupported = true;
  state.leaderSubagents = approvals.snapshot();
  let policyStamp = '';
  function syncSubagentPolicy() {
    const file = join(job.path, 'job.json'), stat = statSync(file, { throwIfNoEntry: false });
    const stamp = stat ? `${stat.mtimeMs}:${stat.size}` : '';
    if (!stat || stamp === policyStamp) return;
    policyStamp = stamp;
    const configured = JSON.parse(readFileSync(file, 'utf8'));
    if (configured.leaderSubagentsRevision === job.leaderSubagentsRevision) return;
    job = { ...job, leaderSubagentsEnabled: configured.leaderSubagentsEnabled === true, leaderSubagentModels: configured.leaderSubagentModels || [], leaderSubagentSettings: configured.leaderSubagentSettings, leaderSubagentsRevision: configured.leaderSubagentsRevision };
    approvals.configure(job.leaderSubagentsEnabled, job.leaderSubagentModels, job.leaderSubagentSettings);
  }
  const controlTimer = setInterval(() => {
    syncSubagentPolicy();
    const interruptFile = join(job.path, 'interrupt.json'), steerFile = join(job.path, 'steer.json');
    if (existsSync(interruptFile) && !interrupted) {
      interrupted = true; rmSync(interruptFile, { force: true }); state.status = 'pausing'; save();
      approvals.close(); Promise.resolve(runtime.interrupt?.()).catch(error => { console.error(error.message); });
    }
    if (existsSync(steerFile) && !interrupted && !steerInFlight) {
      try {
        const { item, id } = readSteerMarker(steerFile);
        if (item.taskRequestId && item.taskRequestId !== (job.requestId || job.id)) return;
        if (alreadySteered(state.messages, id)) { rmSync(steerFile, { force: true }); return; }
        const current = new Map(runtime.snapshot().map(entry => [entry.id, entry]));
        const active = job.members.filter(member => current.has(member.id)
          ? current.get(member.id).status === 'running' : activities.has(member.id));
        const activeLeader = active.find(member => member.id === job.leaderId);
        const activeWorkers = active.filter(member => member.id !== job.leaderId);
        // A general team request must not be broadcast to multiple workers with
        // unrelated assignments. Only steer a live, unambiguous, supported turn.
        const candidate = activeLeader || (activeWorkers.length === 1 ? activeWorkers[0] : null);
        const target = candidate && (candidate.provider || 'codex') === 'codex' && candidate.connectionMode !== 'api' && runtime.steer ? candidate : null;
        const working = job.members.filter(member => activities.has(member.id)).map(member => {
          const started = activities.get(member.id).startedAt;
          return member.name + ' (' + providerName(member) + ', ' + Math.max(0, Math.floor((Date.now() - Date.parse(started)) / 1000)) + ' giây)';
        });
        const summary = working.length ? ' Agent đang xử lý: ' + working.join(', ') + '.' : '';
        const reason = candidate
          ? providerName(candidate) + (candidate.connectionMode === 'api' ? ' API' : '') + ' không hỗ trợ steer trực tiếp ở lượt hiện tại.'
          : activeWorkers.length > 1 ? 'Nhiều Worker đang xử lý; không gửi steer đồng loạt vào các nhiệm vụ khác nhau.'
            : 'Chưa có lượt CLI hỗ trợ steer trực tiếp.';
        const notice = target
          ? 'Đã lưu yêu cầu steer. Đang chuyển đến ' + target.name + '; Leader sẽ nhận khi điều phối tiếp.' + summary
          : 'Đã lưu yêu cầu steer. ' + reason + ' Đợi lượt hiện tại kết thúc; Leader sẽ nhận khi điều phối tiếp. Không ngắt tác vụ đang chạy.' + summary;
        // Persist the new user task, conversation event and acknowledgement in
        // one state write before deleting the marker or attempting RPC delivery.
        const previousJob = job, previousTask = state.taskPrompt, previousHarnessPrompt = harness?.request.prompt;
        const previousLength = state.messages.length;
        job = { ...job, prompt: item.replaceTask ? item.prompt : job.prompt + '\n\nUSER STEERING UPDATE:\n' + item.prompt };
        state.taskPrompt = job.prompt;
        if (harness) harness.request.prompt = job.prompt;
        const at = new Date().toISOString();
        state.messages.push({ agentId: 'user', kind: 'steer', text: item.prompt, target: null, at, steerId: id });
        state.messages.push({ agentId: 'system', kind: 'steer_status', text: notice, target: null, at, steerId: id });
        try { save(); }
        catch (error) {
          job = previousJob; state.taskPrompt = previousTask; state.messages.length = previousLength;
          if (harness) harness.request.prompt = previousHarnessPrompt;
          throw error;
        }
        try { rmSync(steerFile, { force: true }); }
        catch (error) {
          if (target) message('system', 'steer_status', 'Không xác nhận được steer trực tiếp tới ' + target.name + '. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.');
          throw error;
        }
        console.log('\n[system · steer_status]\n' + notice);
        if (target) {
          const content = (item.replaceTask ? 'User changed the team task. Preserve existing evidence but reassess what is required; add or revise work to satisfy this updated task.\n' : 'User steering update:\n') + item.prompt
            + (target.id !== job.leaderId ? '\nApply this update only within your current assignment, then report any needed coordination to the leader.' : '');
          steerInFlight = Promise.resolve().then(() => runtime.steer(target.id, content)).then(accepted => {
            message('system', 'steer_status', accepted === true
              ? 'Đã chuyển steer trực tiếp đến ' + target.name + '. Agent đã nhận yêu cầu; Leader vẫn sẽ nhận ngữ cảnh khi điều phối tiếp.'
              : 'Không chuyển trực tiếp được tới ' + target.name + '. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.');
          }, error => {
            console.error('Steer RPC failed:', error.message);
            message('system', 'steer_status', 'Không xác nhận được steer trực tiếp tới ' + target.name + '. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.');
          }).catch(error => console.error('Không lưu được trạng thái steer:', error.message)).finally(() => { steerInFlight = null; });
        }
      } catch (error) { console.error('Không đọc được yêu cầu steer:', error.message); }
    }
  }, 100);
  controlTimer.unref();
  runtime.onApproval = async (member, request) => {
    const approved = await approvals.approve(member, request);
    await wait();
    return !stopped && !interrupted && approved;
  };
  const schema = { type: 'object', additionalProperties: false, properties: { action: { type: 'string', enum: ['delegate', 'finish'] }, assignments: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { memberId: { type: 'string' }, task: { type: 'string' } }, required: ['memberId', 'task'] } }, result: { type: 'string' } }, required: ['action', 'assignments', 'result'] };
  async function call(member, assignment, structured = false) {
    await wait();
    if (stopped) throw new Error('Phiên team đã bị dừng.');
    if (interrupted) throw new Error('Lượt xử lý đã tạm dừng.');
    activity(member, structured ? 'coordinating' : 'working');
    const conversation = [...state.messages];
    save();
    console.log(`Đang chạy ${member.name} · ${member.model}${member.effort ? ` · ${member.effort}` : ''} · cùng phiên agent…`);
    let answer;
    const prompt = createTeamPrompt(job, member, conversation, assignment, harness);
    try { answer = await runtime.request(member, prompt.build, conversation.length, structured, harness ? harnessSchema : schema, prompt.promptState); }
    catch (error) {
      error.message = `Agent: ${member.name} (${member.id}) · ${member.provider || 'codex'} · ${member.model || 'Mặc định'}\n${error.message}`;
      error.agentId = member.id; throw error;
    } finally { if (steerInFlight) await steerInFlight; activity(member, null); save(); }
    if (interrupted) throw new Error('Lượt xử lý đã tạm dừng.');
    await wait();
    if (stopped) throw new Error('Phiên team đã bị dừng.');
    return answer;
  }
  try {
    if (job.dataDir && job.id) ensureSessionOutput(job.dataDir, job.id);
    message('user', 'task', job.prompt);
    for (let turn = 0; turn <= 12; turn++) {
      const taskAtDispatch = job.prompt;
      const limit = harness ? harness.request.rounds >= harnessRoundLimit : turn === 12;
      const answer = await call(leader, limit ? harness ? 'Delegation limit reached: return finish with valid reviews if all criteria are met, otherwise return incomplete.' : 'Delegation limit reached: finish now, explaining any incomplete work.' : 'Coordinate this round using the current task, new messages and checkpoint.', true);
      if (taskAtDispatch !== job.prompt) { turn--; continue; }
      const decision = coordinatorDecision(answer);
      if (harness) { harness.decide(decision, workers.map(member => member.id)); save(); }
      if (harness && decision.action === 'incomplete') {
        state.status = 'failed'; state.error = decision.result;
        message(leader.id, 'error', decision.result); return state;
      }
      if (decision.action === 'finish' && typeof decision.result === 'string' && decision.result.trim()) {
        state.result = decision.result;
        message(leader.id, 'result', decision.result);
        state.status = 'completed'; save(); return state;
      }
      const assignments = decision.assignments ?? [{ memberId: decision.memberId, task: decision.task }];
      if (turn === 12 || decision.action !== 'delegate' || new Set(assignments.map(item => item.memberId)).size !== assignments.length || assignments.some(item => !workers.some(worker => worker.id === item.memberId))) throw new Error('Trưởng nhóm trả về phân công không hợp lệ hoặc vượt giới hạn 12 lượt.');
      for (const item of assignments) message(leader.id, 'assignment', item.task, item.memberId);
      // Drain the entire round even if one worker fails, keeping sessions and state consistent.
      const results = await Promise.allSettled(assignments.map(async item => {
        const member = workers.find(worker => worker.id === item.memberId);
        try {
          const answer = await call(member, item);
          const privileged = workerPrivilegeRequest(answer), consultation = privileged ? null : workerConsultation(answer);
          const blocked = privileged || consultation;
          harness?.report(item.taskId, blocked ? 'blocked' : 'reported', answer);
          message(member.id, privileged ? 'privileged_request' : consultation ? 'consultation_request' : 'reply', blocked ? JSON.stringify(blocked) : answer, leader.id);
          if (!blocked) return { member, taskId: item.taskId || member.id, task: item.task, acceptance: harness?.request.tasks.find(task => task.id === item.taskId)?.acceptance || 'Complete the assigned work and report checks and limitations.', report: answer };
        } catch (error) {
          harness?.report(item.taskId, stopped || interrupted ? 'interrupted' : 'failed', error.message);
          if (harness) message(member.id, 'error', error.message, leader.id);
          throw error;
        }
      }));
      const reports = results.filter(result => result.status === 'fulfilled' && result.value).map(result => result.value);
      const reviews = await approvals.reviewReports(reports);
      reviews.forEach((review, index) => {
        if (review && !stopped && !interrupted) message('system', 'subagent_review', JSON.stringify({ taskId: reports[index].taskId, memberId: reports[index].member.id, source: 'leader-subagent', ...review }));
      });
      const failed = results.find(result => result.status === 'rejected');
      if (failed && (!harness || stopped || interrupted)) throw failed.reason;
    }
  } catch (error) {
    state.status = stopped ? 'stopped' : interrupted ? 'paused' : 'failed';
    harness?.end(stopped ? 'stopped' : interrupted ? 'paused' : harness.request.rounds >= harnessRoundLimit ? 'incomplete' : 'failed', error.message);
    state.error = interrupted ? null : error.message;
    message(interrupted ? 'user' : error.agentId || 'system', interrupted ? 'interrupted' : 'error', interrupted ? 'Đã tạm dừng lượt xử lý. Hội thoại và công việc đã thực hiện được giữ lại.' : error.message);
  } finally {
    clearInterval(controlTimer);
    approvals.close(); runtime.onApproval = null;
    if (ownsRuntime) runtime.close();
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, stop);
  }
  return state;
}

export async function runConversation(job) {
  let state = null, stopped = false, wake = null;
  const statePath = join(job.path, 'state.json'), inbox = join(job.path, 'next-prompt.json');
  const dataDir = job.dataDir || (basename(dirname(job.path)) === 'team-runs' ? dirname(dirname(job.path)) : join(job.path, 'runner-data'));
  const queueStore = openStore(dataDir), queue = createPromptQueue(queueStore, 'team:' + job.id);
  try { state = JSON.parse(readFileSync(statePath, 'utf8')); } catch {}
  let runtime = createAgentSessions(job, { reset: Boolean(job.configurationRevision && state?.configurationRevision !== job.configurationRevision) });
  if (state) state.configurationRevision = job.configurationRevision || null;
  const cleanup = () => { runtime.onChange = null; runtime.close(); };
  process.once('exit', cleanup);
  const stop = () => { stopped = true; wake?.(); };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  process.stdout.on('error', stop); process.stderr.on('error', stop);
  const input = createInterface({ input: process.stdin, terminal: false });
  input.on('error', stop);
  input.on('line', line => {
    const prompt = line.trim();
    if (!prompt || prompt.length > 6000) { console.log('Yêu cầu cần từ 1 đến 6000 ký tự.'); return; }
    try { queue.add({ text: prompt, prompt, attachments: [] }, { limit: 6000 }); wake?.(); }
    catch (error) { console.log(error.message); }
  });
  function save() {
    state.revision = (state.revision || 0) + 1;
    state.configurationSupported = true; state.promptControlsVersion = 1; state.steerStatusSupported = true; state.memberPolicySupported = true; state.leaderSubagentsSupported = true; state.leaderSubagentSettingsSupported = true;
    state.diagnosticsVersion = 1; state.promptPolicyVersion = teamPromptVersion; state.promptFormatVersion = teamPromptFormatVersion; state.questionReviewVersion = questionReviewVersion; state.accessPolicyVersion = teamAccessVersion;
    state.promptLogVersion = promptLogVersion; state.runnerPid = process.pid; state.agentSessions = runtime.snapshot();
    writeFileSync(join(job.path, 'state.tmp'), JSON.stringify(state), { mode: 0o600 });
    renameSync(join(job.path, 'state.tmp'), statePath);
  }
  if (!state) queue.add({ id: job.id, text: job.prompt, prompt: job.prompt, attachments: job.attachments || [] }, { limit: 6000 });
  else if (queue.read().active) { queue.finish(queue.read().active.id); queue.pause(true); }
  let item = state ? null : queue.take();
  try {
    while (!stopped) {
      if (item !== null) {
        const history = state?.messages || [];
        state = { ...state, status: 'running' }; queue.delivered(item);
        await beginQuestionReview(queueStore, { key: job.id, cwd: job.cwd }, { ...item, id: item.continuationOf || item.id });
        state = await runTeam({ ...job, prompt: item.prompt, requestId: item.continuationOf || item.id }, history, runtime, state.revision || 0, state.harness);
        await endQuestionReview(queueStore, { key: job.id, cwd: job.cwd }, item.continuationOf || item.id, state.status === 'completed' ? 'completed' : state.status);
        runtime.onChange = save; queue.finish(item.id); item = null;
        if (state.status === 'stopped' || stopped) break;
      }
      state.lastStatus = ['idle', 'paused'].includes(state.status) ? state.lastStatus : state.status;
      state.status = queue.read().paused ? 'paused' : 'idle'; state.pauseSupported = true; save();
      console.log('\nTeam sẵn sàng. Yêu cầu tiếp theo được giữ trong hàng đợi.\n');
      await new Promise(resolve => {
        const check = () => {
          if (!stopped && queue.read().waiting) return;
          // Controls can arrive just after the last native turn completes.
          if (existsSync(join(job.path, 'interrupt.json'))) rmSync(join(job.path, 'interrupt.json'), { force: true });
          const steerFile = join(job.path, 'steer.json');
          if (existsSync(steerFile)) {
            try {
              const { item, id } = readSteerMarker(steerFile);
              if (!alreadySteered(state.messages, id)) queue.add({ ...item, id: lateSteerQueueId(id) }, { limit: 6000 });
              rmSync(steerFile, { force: true });
            } catch (error) {
              // The queue may be full or the inbox temporarily unavailable.
              // Keep the marker until a future pass can recover it.
              console.error('Chưa đưa được steer vào hàng đợi:', error.message);
            }
          }
          const pending = queue.read();
          if (pending.paused && state.status !== 'paused') { state.status = 'paused'; save(); }
          if (stopped || !pending.paused && (existsSync(inbox) || pending.items.some(item => !item.editing && !item.error) || existsSync(join(job.path, 'pause.json')))) {
            clearInterval(timer); wake = null; resolve();
          }
        };
        const timer = setInterval(check, 400); wake = check; check();
      });
      if (stopped) break;
      await waitForTeamResume(job.path, state, save, () => stopped);
      if (stopped) break;
      if (queue.read().paused) continue;
      const configured = JSON.parse(readFileSync(join(job.path, 'job.json'), 'utf8'));
      if (configured.configurationRevision !== job.configurationRevision) {
        runtime.onChange = null; runtime.close(); job = configured;
        runtime = createAgentSessions(job, { reset: true }); runtime.onChange = save;
        state.configurationRevision = job.configurationRevision;
      } else job = { ...job, leaderSubagentsEnabled: configured.leaderSubagentsEnabled === true, leaderSubagentModels: configured.leaderSubagentModels || [], leaderSubagentSettings: configured.leaderSubagentSettings, leaderSubagentsRevision: configured.leaderSubagentsRevision };
      if (existsSync(inbox)) {
        const prompt = JSON.parse(readFileSync(inbox, 'utf8')).prompt;
        queue.add({ text: prompt, prompt, attachments: [] }, { limit: 6000 }); rmSync(inbox);
      }
      item = queue.take();
      if (item) { state.status = 'running'; save(); }
    }
  } finally {
    cleanup(); process.off('exit', cleanup); input.close();
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, stop);
    if (state) { state.status = 'stopped'; save(); }
    queueStore.db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  await runConversation(job);
}
