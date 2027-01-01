import { ui } from '../../app/i18n.js';
import { renderMarkdown } from '../../components/chat-content.js';
import { hydrateImages } from '../workspace/images.js';
import { createTerminalChatMedia, terminalChatAttachments, terminalChatAttachmentSources } from './terminal-chat-media.js';

export const supportsTerminalChat = session => session?.kind === 'agent' && ['codex', 'claude', 'gemini'].includes(session.provider);
const visibleMessage = message => message.role !== 'tool' || !/^(?:(?:functions|tools)[.:])?(?:exec|exec_command|write_stdin|wait|shell_command)$/.test(message.name || '');

// Keep the rendered prefix when a provider appends text to the same message.
// Historical messages are hydrated in full; only newly received text is revealed.
export function advanceTerminalChatMessages(received, previous, animate = true) {
  const shown = new Map(previous.map(message => [message.id, message]));
  return received.map(message => {
    if (!animate || message.role !== 'assistant') return message;
    const before = shown.get(message.id)?.text || '';
    if (!message.text.startsWith(before) || before === message.text) return message;
    const remaining = Array.from(message.text.slice(before.length));
    return { ...message, text: before + remaining.slice(0, Math.max(2, Math.ceil(remaining.length / 12))).join('') };
  });
}

export function renderTerminalChatMessages(messages, { esc, icon, badge, provider, mediaScope, mediaItems = [] }) {
  return messages.filter(visibleMessage).map(message => {
    const id = esc(message.id);
    if (message.role === 'error') return '<article class="terminal-chat-error" data-chat-id="' + id + '" role="alert"><strong>' + ui('Có lỗi') + '</strong><p>' + esc(message.text) + '</p></article>';
    if (message.role === 'tool') {
      const status = message.status === 'failed' ? ui('Có lỗi') : message.status === 'completed' ? ui('Đã xong') : '';
      return '<details class="terminal-chat-tool" data-chat-id="' + id + '"><summary>' + icon('terminal', 15) + '<strong>' + esc(message.name || 'Tool') + '</strong><span>' + esc(status) + '</span>' + icon('chevron', 14) + '</summary>' +
        (message.text ? '<pre><code>' + esc(message.text) + '</code></pre>' : '') +
        (message.output ? '<pre class="terminal-chat-tool-output"><code>' + esc(message.output) + '</code></pre>' : '') + '</details>';
    }
    if (!['user', 'assistant'].includes(message.role)) return '';
    const user = message.role === 'user';
    const attachments = terminalChatAttachments(message, mediaItems, esc);
    return '<article class="terminal-chat-message ' + (user ? 'is-user' : 'is-assistant') + '" data-chat-id="' + id + '"><header>' +
      (user ? '<span class="terminal-chat-user-icon">' + icon('account', 15) + '</span>' : badge(provider)) +
      '<strong>' + esc(user ? ui('Bạn') : { codex: 'Codex', claude: 'Claude', gemini: 'Antigravity' }[provider]) + '</strong>' +
      '<button type="button" class="icon-button" data-chat-copy="' + id + '" aria-label="' + ui('Sao chép') + '" title="' + ui('Sao chép') + '">' + icon('copy', 15) + '</button></header>' + attachments.markup + '<div class="chat-markdown">' + renderMarkdown(attachments.text, mediaScope) + '</div>' +
      (user ? '' : '<footer><button type="button" class="icon-button" data-chat-copy="' + id + '" aria-label="' + ui('Sao chép') + '" title="' + ui('Sao chép') + '">' + icon('copy', 18) + '</button></footer>') + '</article>';
  }).join('');
}

export function createTerminalChat({ host, panel, toolbar, api, esc, icon, badge, onModeChange, openDocument, openMedia, copy, onError }) {
  let preferred = false;
  try { preferred = localStorage.getItem('terminal-chat-beta') === 'true'; } catch {}
  let session, visible = true, disposed = false, timer, frame, generation = 0, messages = [], displayed = [], signature = '', hydrated = false, busy = false, interaction = false, truncated = false, terminalError = '', ignoredError = '';
  const toggle = document.createElement('div');
  toggle.className = 'terminal-view-switch'; toggle.setAttribute('role', 'group'); toggle.setAttribute('aria-label', ui('Giao diện phiên'));
  toggle.innerHTML = '<button type="button" data-terminal-view="terminal">' + icon('terminal', 15) + '<span>Terminal</span></button><button type="button" data-terminal-view="chat">' + icon('chat', 15) + '<span>Chat</span><small>Beta</small></button>';
  toolbar.append(toggle);
  const root = document.createElement('section');
  root.id = 'terminal-chat'; root.setAttribute('aria-label', ui('Hội thoại agent')); root.hidden = true;
  root.innerHTML = '<div class="terminal-chat-scroll"><div class="terminal-chat-content"></div><div class="terminal-chat-typing" role="status" aria-label="' + ui('Agent đang xử lý…') + '" hidden><span></span></div></div><button type="button" class="terminal-chat-bottom secondary" hidden>' + icon('chevron', 15) + ui('Tin nhắn mới') + '</button><div class="terminal-chat-status" role="status" aria-live="polite"></div><div class="terminal-chat-interaction" hidden><span>' + ui('Agent cần thao tác trong terminal.') + '</span><button type="button" class="secondary" data-open-terminal>Terminal ' + icon('terminal', 14) + '</button></div>';
  const failure = document.createElement('div'); failure.className = 'terminal-chat-error terminal-chat-live-error'; failure.setAttribute('role', 'alert'); failure.hidden = true;
  root.querySelector('.terminal-chat-typing').before(failure);
  panel.querySelector('#terminal').before(root);
  const scroll = root.querySelector('.terminal-chat-scroll'), content = root.querySelector('.terminal-chat-content'), status = root.querySelector('.terminal-chat-status'), bottom = root.querySelector('.terminal-chat-bottom');
  const chatMedia = createTerminalChatMedia(api);
  let mediaItems = [], mediaRequest, mediaCheckedAt = 0, rangeStreaming = false;
  const active = () => preferred && (!session || supportsTerminalChat(session));
  const atBottom = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 100;
  const toBottom = () => { scroll.scrollTop = scroll.scrollHeight; bottom.hidden = true; };
  const running = () => !disposed && visible && active() && session && !document.hidden;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function render() {
    clearTimeout(frame);
    if (!running()) return;
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed && content.contains(selection.anchorNode)) { frame = setTimeout(render, 100); return; }
    const follow = atBottom(), top = scroll.scrollTop;
    failure.textContent = terminalError; failure.hidden = !terminalError || messages.some(message => message.role === 'error' && message.text === terminalError);
    root.classList.toggle('has-terminal-error', !failure.hidden);
    root.classList.toggle('is-processing', busy && !terminalError);
    displayed = advanceTerminalChatMessages(messages, displayed, hydrated && !reducedMotion);
    const options = { esc, icon, badge, provider: session.provider, mediaItems, mediaScope: { origin: location.origin, cwd: session.cwd } };
    const expected = new Set(displayed.map(message => message.id));
    const nodes = new Map([...content.children].map(node => [node.dataset.chatId, node]));
    for (const node of content.querySelectorAll('[data-chat-id]')) if (!expected.has(node.dataset.chatId)) { chatMedia.release(node); node.remove(); }
    if (displayed.length) {
      content.querySelector('.terminal-chat-empty')?.remove();
      for (const message of displayed) {
        let node = nodes.get(message.id);
        const value = JSON.stringify([message, terminalChatAttachments(message, mediaItems, esc).items]);
        if (!node) {
          const html = renderTerminalChatMessages([message], options);
          if (!html) continue;
          const template = document.createElement('template'); template.innerHTML = html; node = template.content.firstElementChild;
          content.append(node); node._chatText = message.text; node._chatValue = value;
        } else if (message.role === 'assistant' && node._chatText !== message.text) {
          node.querySelector('.chat-markdown').innerHTML = renderMarkdown(message.text, options.mediaScope); node._chatText = message.text;
        } else if (message.role !== 'assistant' && node._chatValue !== value) {
          const template = document.createElement('template'); template.innerHTML = renderTerminalChatMessages([message], options);
          const next = template.content.firstElementChild; next.open = node.open; next._chatValue = value; chatMedia.release(node); node.replaceWith(next); node = next;
        }
        node.classList.toggle('is-streaming', message.text !== messages.find(target => target.id === message.id)?.text || message.streaming === true);
      }
      let note = content.querySelector('.terminal-chat-history-note');
      if (truncated && !note) { note = document.createElement('p'); note.className = 'terminal-chat-history-note'; note.textContent = ui('Đang hiển thị phần hội thoại gần nhất.'); content.prepend(note); }
      if (!truncated) note?.remove();
      hydrateImages(content, api, session.id);
      chatMedia.hydrate(content, session.id);
    } else empty();
    const revealing = displayed.some((message, index) => message.text !== messages[index].text);
    root.querySelector('.terminal-chat-typing').hidden = !busy || Boolean(terminalError) || displayed.at(-1)?.role === 'error' || displayed.at(-1)?.role === 'assistant' && (revealing || displayed.at(-1)?.streaming);
    if (follow) toBottom(); else { scroll.scrollTop = top; bottom.hidden = false; }
    if (revealing) frame = setTimeout(render, 30);
  }
  function loadAttachments(received) {
    const sources = [...new Set(received.flatMap(terminalChatAttachmentSources))];
    if (!sources.some(source => !mediaItems.some(item => item.key === source)) || mediaRequest || Date.now() - mediaCheckedAt < 3000) return;
    const request = { generation, id: session.id }; mediaRequest = request; mediaCheckedAt = Date.now();
    void api('/session-tools/' + encodeURIComponent(request.id) + '/media').then(data => {
      if (disposed || request.generation !== generation || session?.id !== request.id) return;
      mediaItems = (data.items || []).filter(item => item.origin === 'user' && sources.includes(item.key)); rangeStreaming = data.rangeStreaming === true; render();
    }).catch(() => {}).finally(() => { if (mediaRequest === request) mediaRequest = null; });
  }
  function empty() {
    content.innerHTML = '<div class="terminal-chat-empty"><span class="terminal-chat-empty-icon">' + icon('chat', 30) + '</span><span class="terminal-chat-kicker">AGENT HARBOR <small>BETA</small></span><h2>' + ui(session ? 'Bạn muốn làm gì trong project này?' : 'Không gian làm việc cùng agent') + '</h2><p>' + ui(session ? 'Gửi yêu cầu bên dưới để bắt đầu. Hội thoại và hoạt động của agent sẽ xuất hiện tại đây.' : 'Chọn một phiên Codex, Claude hoặc Antigravity để bắt đầu.') + '</p>' + (session ? '<span class="terminal-chat-project">' + icon('folder', 15) + '<span>' + esc(session.cwd) + '</span></span>' : '') + '</div>';
  }
  function setMode(chat) {
    preferred = chat;
    try { localStorage.setItem('terminal-chat-beta', String(preferred)); } catch {}
    applyMode();
  }
  function applyMode() {
    generation++; clearTimeout(timer); clearTimeout(frame);
    const enabled = active();
    if (!enabled) chatMedia.pause(content);
    host.dataset.terminalView = enabled ? 'chat' : 'terminal'; root.hidden = !enabled;
    for (const button of toggle.querySelectorAll('[data-terminal-view]')) button.setAttribute('aria-pressed', String((button.dataset.terminalView === 'chat') === enabled));
    const chat = toggle.querySelector('[data-terminal-view="chat"]');
    chat.disabled = Boolean(session && !supportsTerminalChat(session));
    chat.title = chat.disabled ? ui('Chat Beta dành cho phiên agent.') : ui('Chuyển sang Chat Beta');
    root.querySelector('.terminal-chat-interaction').hidden = !enabled || !interaction;
    onModeChange(enabled);
    if (enabled) { render(); void poll(); }
  }
  async function poll() {
    clearTimeout(timer);
    if (!running()) return;
    const epoch = generation, current = session;
    try {
      const data = await api('/sessions/' + encodeURIComponent(current.id) + '/conversation');
      if (disposed || epoch !== generation) return;
      busy = data.busy;
      const received = (data.messages || []).filter(visibleMessage), pending = data.pendingPrompt;
      if (pending && !received.some(message => message.role === 'user' && Date.parse(message.at) >= Date.parse(pending.at) - 1000 && message.text.trim().startsWith(pending.text.trim()))) received.push({ ...pending, id: 'pending:' + pending.id, role: 'user' });
      loadAttachments(received);
      const next = JSON.stringify([received, data.busy, data.truncated]);
      if (next !== signature) { messages = received; signature = next; truncated = data.truncated; render(); }
      hydrated = true;
      status.textContent = !terminalError && !data.available && !busy && session.status === 'running' ? ui('Đang chờ hội thoại từ CLI. Bạn có thể xem tiến trình trong Terminal.') : '';
    } catch (error) {
      if (!disposed && epoch === generation) status.textContent = error.message;
    } finally {
      if (epoch === generation && running()) timer = setTimeout(poll, busy ? 300 : 1500);
    }
  }
  toggle.onclick = event => { const button = event.target.closest('[data-terminal-view]'); if (button && !button.disabled) setMode(button.dataset.terminalView === 'chat'); };
  root.querySelector('[data-open-terminal]').onclick = () => setMode(false);
  bottom.onclick = toBottom;
  scroll.onscroll = () => { if (atBottom()) bottom.hidden = true; };
  root.onclick = async event => {
    const play = event.target.closest('[data-chat-play]');
    if (play) { event.preventDefault(); await chatMedia.play(play, session.id, mediaItems, rangeStreaming); return; }
    const button = event.target.closest('[data-chat-copy]');
    if (button) { const message = messages.find(message => message.id === button.dataset.chatCopy); if (message) try { await copy(message.text); } catch (error) { onError(error.message); } }
    const media = event.target.closest('[data-media-source]'), doc = event.target.closest('[data-document-source]');
    if (media || doc) {
      event.preventDefault();
      if (media) openMedia(session, decodeURIComponent(media.dataset.mediaSource));
      else openDocument(session, doc.dataset.documentSource);
    }
    const link = event.target.closest('.chat-markdown a[href]');
    if (link && !media && !doc) { event.preventDefault(); if (/^https?:\/\//i.test(link.href)) window.open(link.href, '_blank', 'noopener,noreferrer'); }
  };
  const visibility = () => { generation++; clearTimeout(timer); clearTimeout(frame); if (running()) { render(); void poll(); } };
  document.addEventListener('visibilitychange', visibility);
  return {
    get active() { return active(); },
    get needsInteraction() { return active() && interaction; },
    refresh(id) { if (id === session?.id) { ignoredError = terminalError; terminalError = ''; visibility(); } },
    setSession(next) {
      const changed = next?.id !== session?.id;
      session = next;
      if (changed) { chatMedia.reset(content); mediaItems = []; mediaRequest = null; mediaCheckedAt = 0; rangeStreaming = false; messages = []; displayed = []; signature = ''; hydrated = false; interaction = false; terminalError = ''; ignoredError = ''; failure.hidden = true; status.textContent = ''; content.replaceChildren(); empty(); scroll.scrollTop = 0; bottom.hidden = true; applyMode(); }
    },
    setVisible(value) { if (visible !== value) { visible = value; if (!value) chatMedia.pause(content); visibility(); } },
    setTerminalError(value) {
      if (!value) ignoredError = '';
      const next = value === ignoredError ? '' : value;
      if (terminalError === next) return;
      terminalError = next;
      if (next) status.textContent = '';
      render();
    },
    setInteraction(value) {
      if (interaction === value) return;
      interaction = value; root.querySelector('.terminal-chat-interaction').hidden = !active() || !value;
      if (active()) onModeChange(true);
    },
    mount() { empty(); applyMode(); },
    dispose() { disposed = true; generation++; chatMedia.reset(content); clearTimeout(timer); clearTimeout(frame); document.removeEventListener('visibilitychange', visibility); },
  };
}
