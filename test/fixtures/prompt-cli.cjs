#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), readline = require('node:readline');
const args = process.argv.slice(2), home = process.env.CODEX_HOME || process.cwd();
const log = value => fs.appendFileSync(path.join(home, 'prompt-events.jsonl'), JSON.stringify(value) + '\n');
if (args.includes('status')) { console.log('Logged in using ChatGPT'); process.exit(0); }
if (args.includes('app-server')) {
  const send = message => console.log(JSON.stringify(message));
  const harnessFile = path.join(__dirname, 'team-harness.cjs');
  const harnessDecision = fs.existsSync(harnessFile) ? require(harnessFile) : decision => decision;
  const historyFile = path.join(home, 'prompt-native-history.json');
  let histories = {}; try { histories = JSON.parse(fs.readFileSync(historyFile, 'utf8')); } catch {}
  let active = null;
  const finish = (status, result) => {
    if (!active) return;
    const { threadId, id, structured } = active;
    if (status === 'completed') send({ method: 'item/completed', params: { threadId, turnId: id, item: { type: 'agentMessage', text: structured ? JSON.stringify(harnessDecision({ action: 'finish', assignments: [], result }, active.prompt)) : harnessDecision.workerReply ? harnessDecision.workerReply(active.prompt,result) : result } } });
    send({ method: 'turn/completed', params: { threadId, turn: { id, status } } }); active = null;
  };
  readline.createInterface({ input: process.stdin }).on('line', line => {
    const message = JSON.parse(line), params = message.params || {};
    if (message.method === 'initialize') send({ id: message.id, result: {} });
    if (message.method === 'account/rateLimits/read') send({ id: message.id, result: { rateLimits: { primary: { usedPercent: 23, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: { usedPercent: 4, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 } } } });
    if (message.method === 'account/usage/read') send({ id: message.id, result: {} });
    if (['thread/start', 'thread/resume'].includes(message.method)) send({ id: message.id, result: { thread: { id: params.threadId || crypto.randomUUID() } } });
    if (message.method === 'turn/start') {
      active = { threadId: params.threadId, id: crypto.randomUUID(), structured: Boolean(params.outputSchema) };
      const prompt = params.input[0].text; log({ type: 'start', prompt, pid: process.pid, threadId: params.threadId });
      (histories[params.threadId] ||= []).push(prompt); fs.writeFileSync(historyFile, JSON.stringify(histories));
      active.prompt = (harnessDecision.readPrompt || (value => value))(histories[params.threadId].join('\n'));
      send({ id: message.id, result: { turn: { id: active.id, status: 'inProgress' } } });
      const task = [...active.prompt.matchAll(/USER TASK:\n([\s\S]*?)\n\n(?:TEAM:|SHARED CONVERSATION)/g)].at(-1)?.[1] || prompt;
      if (!task.includes('HOLD')) setTimeout(() => finish('completed', 'Completed: ' + task), 100);
    }
    if (message.method === 'turn/interrupt') { log({ type: 'interrupt', pid: process.pid }); send({ id: message.id, result: {} }); finish('interrupted'); }
    if (message.method === 'turn/steer') { log({ type: 'steer', prompt: params.input[0].text, pid: process.pid }); send({ id: message.id, result: { turnId: active?.id } }); setTimeout(() => finish('completed', 'Steered result'), 100); }
  }).on('close', () => process.exit(0));
} else {
  const file = process.env.HARBOR_TERMINAL_ACTIVITY, sessionId = crypto.randomUUID();
  let busy = false, timer, escapeTimer, escape = '';
  const activity = value => { busy = value; let previous = {}; try { previous = JSON.parse(fs.readFileSync(file)); } catch {} fs.writeFileSync(file, JSON.stringify({ ...previous, sessionId, busy, hasConversation: true, updatedAt: Date.now() })); };
  const cancel = () => { clearTimeout(timer); log({ type: 'interrupt', pid: process.pid }); activity(false); console.log('\r\nInterrupted.\r\n'); };
  import(process.env.HARBOR_FIXTURE_DECODER).then(({ createPromptDecoder }) => {
    const decode = createPromptDecoder({ echo: text => process.stdout.write(text), end: () => process.exit(0), interrupt: cancel, submit: prompt => {
      if (!prompt.trim()) return;
      const steering = busy; log({ type: steering ? 'steer' : 'start', prompt, pid: process.pid }); activity(true);
      if (!prompt.includes('HOLD') || steering) { clearTimeout(timer); timer = setTimeout(() => { console.log('\r\nCompleted: ' + prompt + '\r\n'); activity(false); }, 120); }
    } });
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', data => {
      clearTimeout(escapeTimer);
      if (data === '\x1b') { escape = data; escapeTimer = setTimeout(() => { escape = ''; cancel(); }, 25); return; }
      const value = escape + data; escape = ''; decode(value);
    });
    activity(false); console.log('\x1b[?2004hFixture agent ready\r\n');
  });
}
