export function terminalPayload(text, bracketed = false) {
  const value = text.replace(/\r\n?/g, '\n');
  return (bracketed && value.includes('\n') ? `\x1b[200~${value}\x1b[201~` : value.replace(/\n/g, '\r')) + '\r';
}

export function createTerminalInput(root, { send, bracketed, onDirect }) {
  const drafts = new Map();
  let currentId = null, connected = false;
  root.innerHTML = `<form id="terminal-input-form" class="terminal-input-form"><label for="terminal-command">Nhập lệnh / prompt</label><div class="terminal-input-row"><textarea id="terminal-command" rows="1" maxlength="32000" placeholder="Nhập lệnh hoặc yêu cầu cho agent…" disabled></textarea><button type="submit" class="primary" disabled>Gửi <span aria-hidden="true">↵</span></button></div><div class="terminal-input-tools"><span>Enter để gửi · Shift + Enter xuống dòng</span><label><input type="checkbox" id="terminal-direct">Tương tác trực tiếp</label><details><summary>Phím điều khiển</summary><div>${['Enter', 'Tab', 'Esc', '↑', '↓', '←', '→', 'Ctrl + C'].map((label, index) => `<button type="button" data-terminal-key="${index}" class="secondary">${label}</button>`).join('')}</div></details></div><p id="terminal-input-status" role="status"></p></form>`;
  const form = root.querySelector('form'), input = root.querySelector('textarea'), submit = root.querySelector('[type="submit"]'), status = root.querySelector('[role="status"]');
  const keys = ['\r', '\t', '\x1b', '\x1b[A', '\x1b[B', '\x1b[D', '\x1b[C', '\x03'];
  function resize() { input.style.height = 'auto'; input.style.height = `${Math.min(150, input.scrollHeight)}px`; }
  input.oninput = () => { if (currentId) drafts.set(currentId, input.value); resize(); };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!input.value.trim()) return;
    if (!connected || !send(terminalPayload(input.value, bracketed()))) { status.textContent = 'Chưa kết nối terminal. Nội dung nhập được giữ lại.'; return; }
    input.value = ''; drafts.delete(currentId); status.textContent = 'Đã gửi vào terminal.'; resize(); input.focus();
  };
  root.querySelectorAll('[data-terminal-key]').forEach(button => { button.onclick = () => {
    if (!connected || !send(keys[Number(button.dataset.terminalKey)])) status.textContent = 'Chưa kết nối terminal.';
  }; });
  root.querySelector('#terminal-direct').onchange = event => onDirect(event.target.checked);
  return {
    get direct() { return root.querySelector('#terminal-direct').checked; },
    update(id, online, available) {
      if (currentId !== id) { if (currentId) drafts.set(currentId, input.value); currentId = id; input.value = drafts.get(id) || ''; resize(); }
      connected = online; input.disabled = !available; submit.disabled = !online;
      root.querySelectorAll('[data-terminal-key]').forEach(button => { button.disabled = !online; });
      status.textContent = !id ? 'Chọn một terminal để nhập.' : !available ? 'Phiên đã dừng.' : !online ? 'Đang kết nối · bản nháp được giữ lại.' : '';
    },
  };
}
