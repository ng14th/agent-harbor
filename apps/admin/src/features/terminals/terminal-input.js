import { ui } from '../../app/i18n.js';
import { createMediaReplyDrafts, renderMediaReplyChips, mergeMediaReplyText, splitMediaReplyText } from '../workspace/media-reply-chips.js';
import { createImageInput } from '../workspace/images.js';
import { createVoiceInput } from '../../components/voice-input.js';
import { pasteComposerText } from '../../components/composer-paste.js';
import { createComposerQueue, renderComposerAction } from '../../components/prompt-queue.js';
import { createTerminalModelPicker } from './terminal-model-picker.js';

export function handleTerminalCopy(event, terminal, copy) {
  const text = terminal.getSelection();
  if (!text) return false;
  if (event.type === 'copy' && event.clipboardData) {
    event.clipboardData.setData('text/plain', text);
    event.preventDefault(); event.stopImmediatePropagation();
    return true;
  }
  if (!['keydown', 'keyup', 'keypress'].includes(event.type) || !(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing || event.key?.toLowerCase() !== 'c') return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'keydown' && !event.repeat) copy(text);
  return true;
}

export function terminalPayload(text, bracketed = false) {
  const value = text.replace(/\r\n?/g, '\n');
  return (bracketed && value.includes('\n') ? `\x1b[200~${value}\x1b[201~` : value.replace(/\n/g, '\r')) + '\r';
}

export function terminalDraftEdit(previous, next, bracketed) {
  const before = [...previous.normalize('NFC')], after = [...next.replace(/\r\n?/g, '\n').normalize('NFC')];
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(after.join('')) || !bracketed && /[\n\t]/.test(after.join(''))) return null;
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  const tail = after.slice(prefix).join('');
  return { prefix: before.slice(0, prefix).join(''), erase: '\x7f'.repeat(before.length - prefix), append: /[\n\t]/.test(tail) ? '\x1b[200~' + tail + '\x1b[201~' : tail };
}

export async function sendTerminalPrompt(text, { send, bracketed = false, codex = false, streamed = false, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  if (streamed) { if (codex) await wait(150); return send('\r'); }
  if (!codex) return send(terminalPayload(text, bracketed));
  const pasted = '\x1b[200~' + text.replace(/\r\n?/g, '\n') + '\x1b[201~';
  if (!send(pasted)) return false;
  // Let Codex finish handling the paste before treating Enter as submit.
  await wait(150);
  return send('\r');
}

export function terminalControlKey(key, { ctrl = false, shift = false, alt = false, applicationCursor = false } = {}) {
  const arrow = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D' }[key];
  const modifier = 1 + Number(shift) + 2 * Number(alt) + 4 * Number(ctrl);
  if (arrow) return '\x1b' + (modifier > 1 ? '[1;' + modifier : applicationCursor ? 'O' : '[') + arrow;
  if (key === 'Tab') return shift ? '\x1b[Z' : '\t';
  const special = { Enter: '\r', Escape: '\x1b', Backspace: ctrl ? '\b' : '\x7f' }[key];
  if (special) return (alt ? '\x1b' : '') + special;
  if (key.length !== 1) return null;
  let value = shift ? key.toUpperCase() : key;
  if (ctrl) {
    const code = value.toUpperCase().charCodeAt(0);
    if (code >= 65 && code <= 90) value = String.fromCharCode(code - 64);
    else value = { ' ': '\0', '@': '\0', '[': '\x1b', '\\': '\x1c', ']': '\x1d', '^': '\x1e', '_': '\x1f', '?': '\x7f' }[value];
    if (value === undefined) return null;
  }
  return (alt ? '\x1b' : '') + value;
}

export function createTerminalInput(root, { send, sendPrompt, bracketed, applicationCursor = () => false, interaction = () => false, onDirect, onPromptSent, api, initialState, promptControls = false, queueRoot, queueControlsRoot }) {
  const drafts = new Map(initialState?.drafts);
  const mediaReplies = createMediaReplyDrafts(initialState?.mediaReplies);
  const streamed = new Map(initialState?.streamed);
  const cursors = new Map(initialState?.cursors);
  const modifiers = { ctrl: false, shift: false, alt: false };
  let currentId = null, connected = false, sending = false, composing = false, disposed = false, imagesAvailable = true, sessionAvailable = false, sessionPaused = false, queue, pendingSequence = '';
  const editBackups = new Map(initialState?.editBackups);
  const voice = createVoiceInput(() => currentId);
  root.innerHTML = ui`<form id="terminal-input-form" class="terminal-input-form"><label for="terminal-command">Nhắn tin cho agent</label><div class="terminal-input-tools"><label><input type="checkbox" id="terminal-direct">Tương tác trực tiếp</label><details><summary>Phím điều khiển</summary><div>${['Ctrl', 'Shift', 'Alt'].map(label => ui`<button type="button" data-terminal-modifier="${label.toLowerCase()}" class="secondary" aria-pressed="false" title="Bật ${label} cho phím tiếp theo">${label}</button>`).join('')}${['Enter', 'Tab', 'Esc', '↑', '↓', '←', '→', 'Ctrl + C'].map((label, index) => `<button type="button" data-terminal-key="${index}" class="secondary">${label}</button>`).join('')}</div></details></div><div class="terminal-composer-shell"><div class="terminal-input-row"><section class="image-input"></section><div class="composer-text-field"><textarea id="terminal-command" rows="1" maxlength="32000" placeholder="Nhập lệnh…" disabled></textarea></div><span class="voice-input-control"><button type="button" class="voice-input-button" aria-haspopup="menu" aria-expanded="false"></button><span class="voice-input-language-menu" role="menu" aria-label="Ngôn ngữ giọng nói" hidden><button type="button" role="menuitemradio" data-voice-language="vi-VN" aria-checked="true">Tiếng Việt</button><button type="button" role="menuitemradio" data-voice-language="en-US" aria-checked="false">English</button></span></span><button type="submit" class="primary" aria-label="Gửi" title="Gửi · Enter" disabled><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></button></div></div><p class="voice-input-status" role="status" aria-live="polite"></p><p id="terminal-input-status" role="status"></p></form>`;
  const form = root.querySelector('form'), input = root.querySelector('textarea'), submit = root.querySelector('[type="submit"]'), status = root.querySelector('#terminal-input-status');
  const tools = root.querySelector('.terminal-input-tools'), attachmentInput = root.querySelector('.image-input');
  const direct = tools.querySelector('#terminal-direct');
  let chatMode = false, chatBlocked = false, modelSaving = false, modelPicker;
  const directEnabled = () => !chatMode && !sessionPaused && direct.checked;
  const updateDirect = (focus = false) => onDirect(directEnabled(), focus && directEnabled());
  const images = api ? createImageInput(api, () => imagesAvailable ? currentId : null, updateSubmit) : null;
  if (initialState?.images) images?.restoreState(initialState.images);
  images?.bind(input, attachmentInput, { attachmentMenu: true });
  function showMediaReplies() { renderMediaReplyChips(form,mediaReplies.get(currentId),line=>{mediaReplies.remove(currentId,line);showMediaReplies();updateSubmit();input.focus();},sending||sessionPaused); }
  function updateSubmit() {
    if (api && chatMode && !modelPicker) modelPicker = createTerminalModelPicker({ row: root.querySelector('.terminal-input-row'), api, onBusy(value) { modelSaving = value; updateSubmit(); }, onError(message) { status.textContent = message; } });
    modelPicker?.update(currentId, { enabled: chatMode && imagesAvailable, busy: chatBlocked || Boolean(queue?.checking || queue?.state?.processing || queue?.state?.configuring), available: sessionPaused || connected && sessionAvailable });
    if (modelSaving || queue?.state?.configuring) { submit.disabled = true; return; }
    if (chatMode && chatBlocked) { submit.disabled = true; return; }
    if (!promptControls || !imagesAvailable) { submit.disabled = !connected || sending || Boolean(images?.blocked); return; }
    renderComposerAction(submit, { text: input.value, hasAttachments: images?.hasImages || mediaReplies.get(currentId).length > 0, state: queue?.state, disabled: !connected || !sessionAvailable || sending || images?.blocked || queue?.checking || queue?.busy }, action => queue.control(action));
  }
  if (promptControls && api) queue = createComposerQueue({
    api, controlsRoot: queueControlsRoot, initialState: initialState?.queue, onState() { updateSubmit(); if (!sending && !composing) syncDraft(input.value); }, onError: message => { status.textContent = message; },
    async onRestore(item, kind) {
      const id = currentId;
      if (kind === 'cancel') {
        const backup = editBackups.get(id); editBackups.delete(id);
        input.value = backup?.text || ''; images?.restoreState([[id, backup?.images || []]]); mediaReplies.set(id,backup?.media);
      } else {
        if (!editBackups.has(id)) editBackups.set(id, { text: input.value, images: images?.snapshot() || [],media:mediaReplies.get(id) });
        await images?.restoreAttachments(id, item.attachments);
        if (disposed || currentId !== id) return;
        const split=splitMediaReplyText(item.text);input.value=split.text;mediaReplies.set(id,split.entries);streamed.delete(id);
      }
      showMediaReplies();drafts.set(id, input.value); resize(); updateDirect(); updateSubmit(); input.focus({ preventScroll: true });
    },
  });
  const keys = ['Enter', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Ctrl+C'];
  const modifierButtons = tools.querySelectorAll('[data-terminal-modifier]');
  function resetModifiers() {
    for (const key of Object.keys(modifiers)) modifiers[key] = false;
    modifierButtons.forEach(button => button.setAttribute('aria-pressed', 'false'));
  }
  modifierButtons.forEach(button => { button.onclick = () => {
    const key = button.dataset.terminalModifier;
    modifiers[key] = !modifiers[key]; button.setAttribute('aria-pressed', String(modifiers[key]));
    input.focus({ preventScroll: true });
  }; });
  function syncDraft(text) {
    if (chatMode || modelSaving || queue?.state?.configuring) return false;
    if (interaction()) return false;
    if (promptControls && imagesAvailable && (queue?.checking || queue?.supported && (!queue.state.draftStreaming || queue.state.ready === false || queue.state.processing || queue.state.paused || queue.state.pausing || queue.state.items?.length))) return false;
    if (!currentId || !connected || composing) return false;
    const previous = streamed.get(currentId) || '';
    const edit = terminalDraftEdit(previous, text, bracketed());
    if (!edit) return false;
    if (previous === text.replace(/\r\n?/g, '\n').normalize('NFC')) return true;
    if (!alignCursor()) return false;
    if (edit.erase && !send(edit.erase)) return false;
    streamed.set(currentId, edit.prefix);
    // Keep UTF-8 packets below the websocket limit, including long Unicode pastes.
    const characters = [...edit.append];
    for (let offset = 0; offset < characters.length; offset += 8000) {
      if (!send(characters.slice(offset, offset + 8000).join(''))) return false;
    }
    streamed.set(currentId, text.replace(/\r\n?/g, '\n').normalize('NFC'));
    return true;
  }
  function alignCursor() {
    const remaining = [...(streamed.get(currentId) || '')].length - (cursors.get(currentId) ?? [...(streamed.get(currentId) || '')].length);
    for (let offset = 0; offset < remaining; offset += 8000) {
      if (!send('\x1b[C'.repeat(Math.min(8000, remaining - offset)))) return false;
    }
    cursors.delete(currentId);
    return true;
  }
  function eraseDraft() {
    const text = streamed.get(currentId) || '';
    if (!alignCursor()) return false;
    if (text && !send('\x7f'.repeat([...text].length))) return false;
    streamed.delete(currentId); return true;
  }
  function resize() { if (globalThis.CSS?.supports('field-sizing', 'content')) return; input.style.height = 'auto'; input.style.height = `${Math.min(150, input.scrollHeight)}px`; }
  input.oninput = event => {
    if (currentId) drafts.set(currentId, input.value);
    resize();
    updateDirect();
    updateSubmit();
    if (!sending && !event?.isComposing && !composing && connected) {
      syncDraft(input.value);
      status.textContent = '';
    }
  };
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; input.oninput(); };
  input.onpaste = event => { if (!images?.paste(event)) pasteComposerText(input, event); };
  function sendControl(key, pressed = modifiers) {
    if (sessionPaused) return;
    if (!interaction() && key === 'Enter' && pressed.shift && !pressed.ctrl && !pressed.alt) {
      const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
      input.value = input.value.slice(0, start) + '\n' + input.value.slice(end);
      input.selectionStart = input.selectionEnd = start + 1;
      input.oninput(); resetModifiers(); input.focus({ preventScroll: true }); return;
    }
    const data = terminalControlKey(key, { ...pressed, applicationCursor: applicationCursor() });
    if (data === null) return;
    if (!interaction() && data === '\r' && (input.value || mediaReplies.get(currentId).length)) { resetModifiers(); form.requestSubmit(); return; }
    if (!interaction() && input.value && !direct.checked && data !== '\x03') { status.textContent = ui('Gửi hoặc xóa nội dung trước khi dùng phím điều khiển.'); return; }
    if (!connected || !send(data)) { status.textContent = ui('Chưa kết nối terminal.'); return; }
    receiveDirectInput(data);
    resetModifiers(); input.focus({ preventScroll: true });
  }
  function handleKeyEvent(event) {
    if (sessionPaused) return false;
    if (interaction() && !disposed && !sending && !composing && !event.isComposing && event.keyCode !== 229 && !event.metaKey && (keys.includes(event.key) || /^[yYnN0-9]$/.test(event.key))) {
      event.preventDefault();
      if (!event.type || event.type === 'keydown') sendControl(event.key, { ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey });
      return true;
    }
    if (disposed || sending || composing || event.isComposing || event.keyCode === 229 || event.metaKey || input.value || images?.hasImages || mediaReplies.get(currentId).length || !keys.includes(event.key)) return false;
    event.preventDefault();
    if (!event.type || event.type === 'keydown') sendControl(event.key, {
      ctrl: modifiers.ctrl || event.ctrlKey,
      shift: modifiers.shift || event.shiftKey,
      alt: modifiers.alt || event.altKey,
    });
    return true;
  }
  input.onbeforeinput = event => {
    if (interaction() && !composing && !event.isComposing && event.inputType === 'insertText' && /^[yYnN0-9]$/.test(event.data || '')) {
      event.preventDefault(); sendControl(event.data, {}); return;
    }
    if (!composing && !event.isComposing && event.inputType === 'insertText' && event.data?.length === 1 && Object.values(modifiers).some(Boolean) && terminalControlKey(event.data, modifiers) !== null) {
      event.preventDefault(); sendControl(event.data);
    }
  };
  input.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === 'v') return;
    if (composing || event.isComposing || event.keyCode === 229 || handleKeyEvent(event)) return;
    if (!composing && !event.isComposing && Object.values(modifiers).some(Boolean)) {
      const pressed = { ctrl: modifiers.ctrl || event.ctrlKey, shift: modifiers.shift || event.shiftKey, alt: modifiers.alt || event.altKey };
      if (terminalControlKey(event.key, pressed) !== null) { event.preventDefault(); sendControl(event.key, pressed); return; }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (chatMode && chatBlocked) return;
    if (modelSaving || queue?.state?.configuring) return;
    voice.stop();
    if (sessionPaused || queue?.checking || queue?.busy) return;
    if (sending || composing || (!input.value.trim() && !images?.hasImages && !mediaReplies.get(currentId).length)) return;
    if (images?.blocked) return;
    const id = currentId, text = input.value, attached = images?.snapshot() || [], media=mediaReplies.get(id);
    sending = true; submit.disabled = true; input.readOnly = true;
    images?.setSending(id, true);showMediaReplies();
    try {
      const prepared = images ? await images.prepare(id, attached) : [];
      const textWithMedia=mergeMediaReplyText(text,media), prompt = images ? images.prompt(textWithMedia, prepared) : textWithMedia;
      if (prompt.length > 32000) throw new Error(ui('Nội dung kèm đính kèm vượt 32.000 ký tự.'));
      if (disposed || currentId !== id || sessionPaused) return;
      if (!alignCursor()) { status.textContent = ui('Chưa kết nối terminal. Nội dung nhập được giữ lại.'); return; }
      const live = !queue?.supported && syncDraft(prompt);
      const sent = queue?.supported ? connected && await queue.submit({ text:textWithMedia, prompt, attachments: prepared, streamedCharacters: [...(streamed.get(id) || '')].length }) : connected && (live || eraseDraft()) && await (sendPrompt ? sendPrompt(prompt, { streamed: live }) : send(live ? '\r' : terminalPayload(prompt, bracketed())));
      if (sent) { streamed.delete(id); cursors.delete(id); images?.clear(id, attached);mediaReplies.clear(id); }
      if (disposed || currentId !== id) return;
      if (!sent) { status.textContent = ui('Chưa kết nối terminal. Nội dung nhập được giữ lại.'); return; }
      onPromptSent?.(id);
      if (input.value === text) { input.value = ''; drafts.delete(id); }
      editBackups.delete(id);
      status.textContent = ''; resize(); updateDirect(); input.focus({ preventScroll: true });
    } catch (error) {
      if (currentId === id) status.textContent = `${ui('Chưa gửi được. Nội dung nhập được giữ lại.')}${error.message ? ' ' + error.message : ''}`;
    } finally { sending = false; input.readOnly = false; images?.setSending(id, false);showMediaReplies(); updateSubmit(); }
  };
  tools.querySelectorAll('[data-terminal-key]').forEach(button => { button.onclick = () => {
    const key = keys[Number(button.dataset.terminalKey)];
    sendControl(key === 'Ctrl+C' ? 'c' : key, key === 'Ctrl+C' ? { ctrl: true } : modifiers);
  }; });
  direct.onchange = () => updateDirect(true);
  direct.checked = Boolean(initialState?.direct);
  voice.bind(input, root.querySelector('.voice-input-button'), root.querySelector('.voice-input-status'), root.querySelector('.voice-input-language-menu'));
  function receiveDirectInput(data) {
    if (!currentId || !connected || composing || interaction()) return;
    let text = [...(streamed.get(currentId) || '')];
    let cursor = cursors.get(currentId) ?? text.length;
    const before = text.join(''), beforeCursor = cursor;
    // Consume editing keys, never terminal protocol replies or screen output.
    const tokens = (pendingSequence + data).match(/\x1b\[200~[\s\S]*?\x1b\[201~|\x1b[\]PX^_][\s\S]*?(?:\x07|\x1b\\|$)|\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)|[^\x1b]/gu) || [];
    pendingSequence = '';
    for (const token of tokens) {
      if (/^\x1b[\]PX^_]/.test(token)) {
        if (!/(?:\x07|\x1b\\)$/.test(token)) pendingSequence = token;
      } else if (token.startsWith('\x1b[200~')) {
        const pasted = [...token.slice(6, -6).replace(/\r\n?/g, '\n')];
        text.splice(cursor, 0, ...pasted); cursor += pasted.length;
      } else if (token === '\r' || token === '\n' || token === '\x03') { text = []; cursor = 0; }
      else if (token === '\x7f' || token === '\b') { if (cursor) text.splice(--cursor, 1); }
      else if (token === '\x01' || token === '\x1b[H' || token === '\x1bOH' || token === '\x1b[1~') cursor = 0;
      else if (token === '\x05' || token === '\x1b[F' || token === '\x1bOF' || token === '\x1b[4~') cursor = text.length;
      else if (token === '\x1b[D' || token === '\x1bOD' || token === '\x02') cursor = Math.max(0, cursor - 1);
      else if (token === '\x1b[C' || token === '\x1bOC' || token === '\x06') cursor = Math.min(text.length, cursor + 1);
      else if (token === '\x1b[3~' || token === '\x04') text.splice(cursor, 1);
      else if (token === '\x15') { text.splice(0, cursor); cursor = 0; }
      else if (token === '\x0b') text.splice(cursor);
      else if (token === '\x17') {
        const start = text.slice(0, cursor).join('').replace(/\S+\s*$/u, '');
        const count = [...start].length; text.splice(count, cursor - count); cursor = count;
      } else if (!/[\x00-\x1f\x7f]/u.test(token)) { text.splice(cursor++, 0, token); }
    }
    if (text.join('') === before && cursor === beforeCursor) return;
    input.value = text.join('');
    streamed.set(currentId, input.value); drafts.set(currentId, input.value); cursors.set(currentId, cursor);
    resize(); updateSubmit();
  }
  return {
    handleKeyEvent,
    mountTools(target) { target.append(tools); },
    receiveDirectInput,
    get busy() { return sending || composing || voice.active || Boolean(images?.busy || queue?.busy); },
    addMediaReply(files) { if(input.disabled || !currentId || sending) throw new Error(ui('Mở phiên để phản hồi cho agent.')); mediaReplies.add(currentId,files);showMediaReplies();updateSubmit();return ()=>input.focus(); },
    captureState() { if (currentId) drafts.set(currentId, input.value); return { drafts: [...drafts], mediaReplies:mediaReplies.capture(), streamed: [...streamed], cursors: [...cursors], direct: direct.checked, images: images?.captureState(), queue: queue?.captureState(), editBackups: [...editBackups] }; },
    dispose(options) { disposed = true; modelPicker?.dispose(); voice.dispose(); images?.dispose(options); queue?.dispose(); drafts.clear(); streamed.clear(); cursors.clear(); },
    stopVoice() { voice.stop(); },
    resetStream(id) { streamed.delete(id); cursors.delete(id); if (id === currentId) pendingSequence = ''; },
    cancelDraft() { voice.stop(); streamed.delete(currentId); cursors.delete(currentId); drafts.delete(currentId); mediaReplies.clear(currentId);showMediaReplies();pendingSequence = ''; input.value = ''; resize(); updateDirect(); },
    pasteImages(event) { if (sessionPaused || !images?.paste(event)) return false; input.focus({ preventScroll: true }); return true; },
    pasteText(event) { return !sessionPaused && pasteComposerText(input, event); },
    get direct() { return directEnabled(); },
    setChatMode(enabled, blocked = false) { chatMode = enabled; chatBlocked = blocked; input.placeholder = ui(sessionPaused ? 'Tiếp tục phiên để nhập lệnh…' : chatMode ? 'Nhắn tin…' : 'Nhập lệnh…'); updateDirect(); updateSubmit(); },
    update(id, online, available, allowImages = true, promptEndpoint = `/sessions/${encodeURIComponent(id)}/prompts`, paused = false) {
      const enteringPause = paused && (!sessionPaused || id !== currentId);
      sessionPaused = paused; connected = online && !paused;
      input.disabled = !available || paused;
      input.placeholder = ui(paused ? 'Tiếp tục phiên để nhập lệnh…' : chatMode ? 'Nhắn tin…' : 'Nhập lệnh…');
      form.toggleAttribute('data-composer-paused', paused);
      if (attachmentInput) {
        attachmentInput.inert = paused;
        const menu = attachmentInput.querySelector?.('.attachment-menu');
        if (paused && menu) menu.open = false;
      }
      if (enteringPause) { streamed.delete(id); cursors.delete(id); voice.stop(); }
      direct.disabled = paused;
      imagesAvailable = allowImages;
      sessionAvailable = available;
      if (currentId !== id) { resetModifiers(); pendingSequence = ''; if (currentId) drafts.set(currentId, input.value); currentId = id; input.value = drafts.get(id) || ''; resize(); }
      updateDirect();
      images?.render();
      showMediaReplies();
      submit.disabled = !connected || sending;
      queue?.mount(queueRoot, promptEndpoint, id, Boolean(id && allowImages));
      tools.querySelectorAll('[data-terminal-key]').forEach(button => { button.disabled = !connected; });
      modifierButtons.forEach(button => { button.disabled = !connected; });
      if (!connected) { resetModifiers(); pendingSequence = ''; }
      status.textContent = !id ? '' : !available ? ui('Phiên đã dừng.') : !online ? ui('Đang kết nối…') : '';
      voice.update();
      if (id && online && available && !sending && !composing) syncDraft(input.value);
      updateSubmit();
    },
  };
}
