import { teamReport } from './team-report.js';
import { conversationTurns } from '../../components/chat-content.js';
import { ui, getLanguage } from '../../app/i18n.js';

// A status snapshot is anchored between observed server messages, never to the bottom of a turn.
export function teamConversationTimeline(run, progress = [], busy = false, { compact = false } = {}) {
  const turns = conversationTurns(run), count = run.messages?.length || 0, events = [];
  const failed = run.status === 'failed' || run.status === 'idle' && run.lastStatus === 'failed';
  if (failed && typeof run.error === 'string' && run.error &&
      !turns.at(-1)?.answers.some(message => message.kind === 'error' && !message.target)) {
    if (!turns.length) turns.push({ index: -1, question: run.prompt || null, exchanges: [], answers: [] });
    turns.at(-1).answers.push({ agentId: 'system', kind: 'error', text: run.error });
  }
  for (const turn of turns) {
    const assigned = new Set(turn.exchanges.filter(message => message.kind === 'assignment' && message.target).map(message => message.target));
    const isAnswer = message => ['result', 'leader_result'].includes(message.kind) || message.kind === 'error' && !message.target &&
      (!assigned.has(message.agentId) || (turn === turns.at(-1) && failed && message.text === run.error));
    const final = turn.answers.findLast(isAnswer);
    events.push({ position: turn.index * 2 + 1, kind: 'question', turn });
    const messages = [...turn.exchanges, ...turn.answers];
    const latestDenial = !final && messages.findLast(message => message.kind === 'approval_denied');
    for (const message of messages) {
      // Restore real dialogue as collapsed exchanges. The final answer remains
      // the only Harbor result; interim reports and old denials stay in exchanges.
      const displayedKind = compact && message !== final && message !== latestDenial && !['steer','steer_status','cancelled'].includes(message.kind) ? 'exchange'
        : ['steer', 'steer_status', 'leader_report', 'approval_denied', 'cancelled'].includes(message.kind) ? message.kind : isAnswer(message) ? 'answer' : 'exchange';
      events.push({
      position: Number.isInteger(message.index) ? message.index * 2 + 1 : count * 2 - 0.75,
      kind: displayedKind, turn,
      message: message === final ? { ...message, report: teamReport(run, turn, message) } : message,
    });
    }
  }
  if (busy && turns.length) events.push({ position: count * 2 - 0.5, kind: 'working', turn: turns.at(-1) });
  for (const [index, item] of progress.entries()) events.push({ position: item.after * 2, kind: 'progress', key: 'status:' + item.after + ':' + (item.progress.at || index), progress: item.progress });
  events.sort((a, b) => a.position - b.position);
  const timeline = [];
  let fragment = null;
  for (const event of events) {
    if (event.kind === 'progress') {
      timeline.push({ type: 'progress', key: event.key, progress: event.progress }); fragment = null; continue;
    }
    if (['steer', 'steer_status', 'leader_report', 'approval_denied', 'cancelled'].includes(event.kind)) {
      timeline.push({ type: event.kind, message: event.message }); fragment = null; continue;
    }
    if (!fragment || fragment.index !== event.turn.index) {
      fragment = { type: 'turn', index: event.turn.index, key: `${event.turn.index}:${event.position}`, question: null, questionAt: null, exchanges: [], answers: [], working: false };
      timeline.push(fragment);
    }
    if (event.kind === 'question') {
      fragment.question = event.turn.question;
      fragment.questionAt = event.turn.at ?? null;
    }
    else if (event.kind === 'working') fragment.working = true;
    else fragment[event.kind === 'answer' ? 'answers' : 'exchanges'].push(event.message);
  }
  return timeline;
}

// Only localize the system-authored phrases. Keep any dynamic agent names literal.
export function localizeSteerStatus(value) {
  const full = String(value ?? '');
  const marker = ' Agent đang xử lý: ';
  const splitAt = full.lastIndexOf(marker);
  const text = splitAt >= 0 ? full.slice(0, splitAt) : full;
  const active = splitAt >= 0 ? full.slice(splitAt + marker.length) : '';
  const summary = active ? ' ' + ui('Agent đang xử lý: ') + (getLanguage() === 'en' ? active.replace(/(\d+) giây(?=\))/g, '$1 seconds') : active) : '';
  const messages = [
    [/^Đã lưu yêu cầu steer\. Đang chuyển đến ([\s\S]+); Leader sẽ nhận khi điều phối tiếp\.$/, name => ui`Đã lưu yêu cầu steer. Đang chuyển đến ${name}; Leader sẽ nhận khi điều phối tiếp.`],
    [/^Đã chuyển steer trực tiếp đến ([\s\S]+)\. Agent đã nhận yêu cầu; Leader vẫn sẽ nhận ngữ cảnh khi điều phối tiếp\.$/, name => ui`Đã chuyển steer trực tiếp đến ${name}. Agent đã nhận yêu cầu; Leader vẫn sẽ nhận ngữ cảnh khi điều phối tiếp.`],
    [/^Không chuyển trực tiếp được tới ([\s\S]+)\. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp\.$/, name => ui`Không chuyển trực tiếp được tới ${name}. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.`],
    [/^Không xác nhận được steer trực tiếp tới ([\s\S]+)\. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp\.$/, name => ui`Không xác nhận được steer trực tiếp tới ${name}. Yêu cầu đã lưu và Leader sẽ nhận khi điều phối tiếp.`],
  ];
  for (const [pattern, format] of messages) {
    const match = text.match(pattern);
    if (match) return format(match[1]) + summary;
  }
  const oldDeferred = 'Đã lưu yêu cầu steer. Chuyển trực tiếp không khả dụng ở lượt hiện tại; Leader sẽ nhận khi điều phối tiếp. Không ngắt tác vụ đang chạy.';
  if (text === oldDeferred) return ui(oldDeferred) + summary;
  const deferred = text.match(/^Đã lưu yêu cầu steer\. ([\s\S]+) Đợi lượt hiện tại kết thúc; Leader sẽ nhận khi điều phối tiếp\. Không ngắt tác vụ đang chạy\.$/);
  if (deferred) {
    const reason = deferred[1];
    const unsupported = reason.match(/^(Codex|Claude|Antigravity)( API)? không hỗ trợ steer trực tiếp ở lượt hiện tại\.$/);
    const localized = unsupported ? ui`${unsupported[1] + (unsupported[2] || '')} không hỗ trợ steer trực tiếp ở lượt hiện tại.` : ui(reason);
    return ui`Đã lưu yêu cầu steer. ${localized} Đợi lượt hiện tại kết thúc; Leader sẽ nhận khi điều phối tiếp. Không ngắt tác vụ đang chạy.` + summary;
  }
  return full;
}
