import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTerminalConversations, parseTerminalConversation } from '../server/modules/terminals/terminal-conversation.js';

const entries = events => events.map((event, offset) => ({ event, offset }));
const codex = payload => ({ type: 'response_item', payload });
const message = (role, value) => codex({ type: 'message', role, content: [{ type: 'text', text: value }] });

test('Codex chat uses native user messages once and pairs tool results without exposing internal records', () => {
  const parsed = parseTerminalConversation('codex', entries([
    { type: 'session_meta', payload: { id: 'native' } },
    message('user', 'seeded instructions'),
    message('developer', 'internal developer instructions'),
    { type: 'event_msg', payload: { type: 'user_message', message: 'Check the build' } },
    message('user', 'Check the build'),
    codex({ type: 'reasoning', summary: [{ text: 'private analysis' }] }),
    codex({ type: 'message', role: 'assistant', channel: 'analysis', content: [{ type: 'text', text: 'private channel' }] }),
    codex({ type: 'function_call', call_id: 'command', name: 'exec_command', arguments: JSON.stringify({ cmd: 'npm run build', private: 'hidden metadata' }) }),
    codex({ type: 'function_call_output', call_id: 'command', output: 'Build passed' }),
    message('assistant', 'All checks passed.'),
    { type: 'event_msg', payload: { type: 'agent_message', message: 'All checks passed.' } },
  ]), 'native');
  assert.deepEqual(parsed.map(item => item.role), ['user', 'tool', 'assistant']);
  assert.equal(parsed[0].text, 'Check the build');
  assert.equal(parsed[1].text, 'npm run build');
  assert.equal(parsed[1].output, 'Build passed');
  assert.equal(parsed[1].status, 'completed');
  assert.doesNotMatch(JSON.stringify(parsed), /seeded|private|internal|hidden/);
  assert.deepEqual(parseTerminalConversation('codex', entries([{ type: 'session_meta', payload: { id: 'other' } }, message('assistant', 'Other session')]), 'native'), []);
});

test('Claude chat excludes sidechains, other sessions, thinking and tool-result user bubbles', () => {
  const parsed = parseTerminalConversation('claude', entries([
    { type: 'user', sessionId: 'native', uuid: 'u', message: { content: 'Read the file' } },
    { type: 'assistant', sessionId: 'other', message: { content: 'Other account' } },
    { type: 'assistant', isSidechain: true, message: { content: 'Child conversation' } },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'private' }, { type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'README.md' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read', content: 'File content' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Here is the summary.' }] } },
  ]), 'native');
  assert.deepEqual(parsed.map(item => item.role), ['user', 'tool', 'assistant']);
  assert.equal(parsed[1].output, 'File content');
  assert.equal(parsed[1].text, 'README.md');
  assert.doesNotMatch(JSON.stringify(parsed), /private|Other account|Child conversation/);
});

test('Codex legacy history hides its injected AGENTS and environment pair while retaining actual user prompts', () => {
  const context = codex({ type: 'message', role: 'user', content: [
    { type: 'input_text', text: '# AGENTS.md instructions\n<INSTRUCTIONS>Project setup</INSTRUCTIONS>' },
    { type: 'input_text', text: '<environment_context>\n<cwd>/workspace</cwd>\n</environment_context>' },
  ] });
  const parsed = parseTerminalConversation('codex', entries([context, message('user', 'Hello'), message('assistant', 'Welcome'), message('user', '# AGENTS.md instructions\nPlease edit these instructions.')]), 'native');
  assert.deepEqual(parsed.map(item => item.text), ['Hello', 'Welcome', '# AGENTS.md instructions\nPlease edit these instructions.']);
});

test('Antigravity chat projects explicit user input, planner text and native tool output', () => {
  const parsed = parseTerminalConversation('gemini', entries([
    { source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'Internal prompt' },
    { source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'Inspect this project' },
    { source: 'MODEL', type: 'PLANNER_RESPONSE', thinking: 'private', tool_calls: [{ name: 'view_file', args: { Path: 'main.js' } }] },
    { source: 'MODEL', type: 'GENERIC', status: 'DONE', content: 'File content' },
    { source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'Project inspected.', thinking: 'private' },
  ]), 'native');
  assert.deepEqual(parsed.map(item => item.role), ['user', 'tool', 'tool', 'assistant']);
  assert.equal(parsed[1].text, 'main.js');
  assert.equal(parsed[2].output, 'File content');
  assert.doesNotMatch(JSON.stringify(parsed), /Internal|private/);
});

test('direct API conversations preserve visible text and tools across all providers', () => {
  const parsed = parseTerminalConversation('claude', entries([
    { role: 'system', content: 'Internal' },
    { role: 'user', content: 'Read a file' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'read', name: 'read_file', input: { path: 'app.js' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'read', content: 'OK' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: 'First' }, { type: 'text', text: 'Second' }] },
  ]), 'native', true);
  assert.deepEqual(parsed.map(item => item.role), ['user', 'tool', 'assistant']);
  assert.equal(parsed[1].output, 'OK');
  assert.equal(parsed[2].text, 'First\nSecond');
  assert.doesNotMatch(JSON.stringify(parsed), /Internal|private/);
});

test('conversation reader stays scoped to the managed native session and refreshes appended history', async t => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-chat-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'sessions', '2027', '01', '01'); mkdirSync(directory, { recursive: true });
  const file = join(directory, 'rollout-native.jsonl');
  const write = events => writeFileSync(file, events.map(event => JSON.stringify(event)).join('\n') + '\n');
  write([message('user', 'Hello'), message('assistant', 'Welcome')]);
  writeFileSync(join(directory, 'rollout-unrelated.jsonl'), JSON.stringify(message('assistant', 'Unrelated session')) + '\n');
  const state = { sessionId: 'native', busy: false };
  const terminals = { records: () => [{ id: 'one', provider: 'codex', kind: 'agent', accountId: 'account' }, { id: 'shell', provider: 'shell', kind: 'agent' }], activity: () => state };
  const accounts = { get: () => ({ id: 'account' }), configPath: () => root };
  const read = createTerminalConversations(terminals, accounts);
  assert.deepEqual((await read('one')).messages.map(item => item.text), ['Hello', 'Welcome']);
  appendFileSync(file, JSON.stringify(message('assistant', 'Another visible message')) + '\n{"partial":');
  const updated = await read('one');
  assert.equal(updated.messages.at(-1).text, 'Another visible message');
  assert.doesNotMatch(JSON.stringify(updated), /Unrelated|rollout|account/);
  write(Array.from({ length: 200 }, (_, index) => message('assistant', 'Message ' + index)));
  const capped = await read('one');
  assert.equal(capped.messages.length, 160); assert.equal(capped.truncated, true);
  assert.equal(capped.messages.at(-1).text, 'Message 199');
  write(Array.from({ length: 12 }, () => message('assistant', 'x'.repeat(64_000))));
  const bounded = await read('one');
  assert.ok(Buffer.byteLength(JSON.stringify(bounded.messages)) <= 512 * 1024);
  assert.equal(bounded.truncated, true);
  await assert.rejects(read('missing'), { status: 404 });
  await assert.rejects(read('shell'), { status: 404 });
  state.sessionId = '../unrelated';
  assert.equal((await read('one')).available, false);
  state.sessionId = 'unrelated';
  assert.equal((await read('one')).messages[0].text, 'Unrelated session');
});

test('a transcript symlink cannot read outside its configured profile', async t => {
  const root = mkdtempSync(join(tmpdir(), 'harbor-chat-link-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'); mkdirSync(join(profile, 'sessions'), { recursive: true });
  const external = join(root, 'private.jsonl'); writeFileSync(external, JSON.stringify(message('assistant', 'outside-profile')));
  symlinkSync(external, join(profile, 'sessions', 'native.jsonl'));
  const read = createTerminalConversations({ records: () => [{ id: 'one', kind: 'agent', provider: 'codex' }], activity: () => ({ sessionId: 'native' }) }, { get: () => ({}), configPath: () => profile });
  assert.equal((await read('one')).available, false);
});

test('pending prompts are visible before the CLI assigns its native conversation id', async () => {
  const source = 'harbor-file:11111111-2222-4333-8444-123456789abc';
  const read = createTerminalConversations({ records: () => [{ id: 'one', kind: 'agent', provider: 'codex' }], activity: () => ({ busy: true }) }, { get: () => ({}) }, () => ({ id: 'prompt', text: 'Build this', createdAt: '2027-01-01T00:00:00Z', attachments: [{ source, name: 'clip.mp4', path: '/private/internal/path' }, { source: 'https://example.test/private.mp4', name: 'ignored' }] }));
  const result = await read('one');
  assert.equal(result.busy, true);
  assert.equal(result.available, false);
  assert.equal(result.pendingPrompt.text, 'Build this');
  assert.deepEqual(result.pendingPrompt.attachments, [{ source, name: 'clip.mp4' }]);
  assert.doesNotMatch(JSON.stringify(result), /private|ignored/);
});

test('provider failures appear in chat without projecting private error metadata', () => {
  const failure = { code: 'session_turn_limit_exceeded', message: 'Run /compact or /new.', internal: 'private metadata' };
  const codexError = parseTerminalConversation('codex', entries([{ type: 'event_msg', payload: { type: 'error', error: failure } }]), 'native');
  assert.deepEqual(codexError.map(item => [item.role, item.text]), [['error', failure.code + '\n' + failure.message]]);
  const claudeError = parseTerminalConversation('claude', entries([{ type: 'assistant', isApiErrorMessage: true, message: { content: 'API Error: 429' } }]), 'native');
  assert.equal(claudeError[0].role, 'error');
  const geminiError = parseTerminalConversation('gemini', entries([{ source: 'MODEL', type: 'GENERIC', status: 'ERROR', content: 'Model unavailable' }]), 'native');
  assert.equal(geminiError[0].role, 'error');
  assert.doesNotMatch(JSON.stringify(codexError), /private metadata/);
});
