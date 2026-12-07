import { createImageInput } from './images.js';
export function terminalPayload(text, bracketed = false) {
  const value = text.replace(/\r\n?/g, '\n');
  return (bracketed && value.includes('\n') ? `\x1b[200~${value}\x1b[201~` : value.replace(/\n/g, '\r')) + '\r';
}

export async function sendTerminalPrompt(text, { send, bracketed = false, codex = false, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  if (!codex) return send(terminalPayload(text, bracketed));
  const pasted = '\x1b[200~' + text.replace(/\r\n?/g, '\n') + '\x1b[201~';
  if (!send(pasted)) return false;
  // Let Codex finish handling the paste before treating Enter as submit.
  await wait(150);
  return send('\r');
}

export function createTerminalInput(root, { send, sendPrompt, bracketed, onDirect, api }) {
  const drafts = new Map();
  let currentId = null, connected = false, sending = false, imagesAvailable = true;
  root.innerHTML = `<form id="terminal-input-form" class="terminal-input-form"><label for="terminal-command">Nhập lệnh / prompt</label><div class="terminal-input-row"><textarea id="terminal-command" rows="1" maxlength="32000" placeholder="Nhập lệnh hoặc yêu cầu cho agent…" disabled></textarea><button type="submit" class="primary" disabled>Gửi <span aria-hidden="true">↵</span></button></div><section class="image-input"></section><div class="terminal-input-tools"><span>Enter để gửi · Shift + Enter xuống dòng</span><label><input type="checkbox" id="terminal-direct">Tương tác trực tiếp</label><details><summary>Phím điều khiển</summary><div>${['Enter', 'Tab', 'Esc', '↑', '↓', '←', '→', 'Ctrl + C'].map((label, index) => `<button type="button" data-terminal-key="${index}" class="secondary">${label}</button>`).join('')}</div></details></div><p id="terminal-input-status" role="status"></p></form>`;
  const form = root.querySelector('form'), input = root.querySelector('textarea'), submit = root.querySelector('[type="submit"]'), status = root.querySelector('[role="status"]');
  const images = api ? createImageInput(api, () => imagesAvailable ? currentId : null) : null;
  images?.bind(input, root.querySelector('.image-input'));
  const keys = ['\r', '\t', '\x1b', '\x1b[A', '\x1b[B', '\x1b[D', '\x1b[C', '\x03'];
  function resize() { input.style.height = 'auto'; input.style.height = `${Math.min(150, input.scrollHeight)}px`; }
  input.oninput = () => { if (currentId) drafts.set(currentId, input.value); resize(); };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (sending || (!input.value.trim() && !images?.hasImages)) return;
    if (images?.pending) { status.textContent = 'Đợi ảnh tải xong trước khi gửi.'; return; }
    const id = currentId, text = input.value, attached = images?.snapshot() || [];
    sending = true; submit.disabled = true;
    try {
      const prepared = images ? await images.prepare(id, attached) : [];
      const prompt = images ? images.prompt(text, prepared) : text;
      if (prompt.length > 32000) throw new Error('Nội dung kèm ảnh vượt 32.000 ký tự.');
      if (currentId !== id) return;
      const sent = connected && await (sendPrompt ? sendPrompt(prompt) : send(terminalPayload(prompt, bracketed())));
      if (sent) images?.clear(id, attached);
      if (currentId !== id) return;
      if (!sent) { status.textContent = 'Chưa kết nối terminal. Nội dung nhập được giữ lại.'; return; }
      if (input.value === text) { input.value = ''; drafts.delete(id); }
      status.textContent = 'Đã gửi vào terminal.'; resize(); input.focus();
    } catch {
      if (currentId === id) status.textContent = 'Chưa gửi được. Nội dung nhập được giữ lại.';
    } finally { sending = false; submit.disabled = !connected; }
  };
  root.querySelectorAll('[data-terminal-key]').forEach(button => { button.onclick = () => {
    if (!connected || !send(keys[Number(button.dataset.terminalKey)])) status.textContent = 'Chưa kết nối terminal.';
  }; });
  root.querySelector('#terminal-direct').onchange = event => onDirect(event.target.checked);
  return {
    dispose() { images?.dispose(); drafts.clear(); },
    pasteImages(event) { if (!images?.paste(event)) return false; input.focus(); return true; },
    get direct() { return root.querySelector('#terminal-direct').checked; },
    update(id, online, available, allowImages = true) {
      imagesAvailable = allowImages;
      if (currentId !== id) { if (currentId) drafts.set(currentId, input.value); currentId = id; input.value = drafts.get(id) || ''; resize(); }
      images?.render();
      connected = online; input.disabled = !available; submit.disabled = !online || sending;
      root.querySelectorAll('[data-terminal-key]').forEach(button => { button.disabled = !online; });
      status.textContent = !id ? 'Chọn một terminal để nhập.' : !available ? 'Phiên đã dừng.' : !online ? 'Đang kết nối · bản nháp được giữ lại.' : '';
    },
  };
}
