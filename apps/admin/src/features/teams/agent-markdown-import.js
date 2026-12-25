import { ui } from '../../app/i18n.js';
import { agentMarkdownMaxBytes, isAgentMarkdownName, decodeAgentMarkdown } from '../../../../../common/agent-markdown.js';

export function renderAgentMarkdownImport(icon, { teamRule = false } = {}) {
  return ui`<div class="agent-md-import"><div class="agent-md-import-actions"><button type="button" class="secondary" data-agent-md-device><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6"/></svg><span>Nhập .md từ thiết bị này</span></button><button type="button" class="secondary" data-agent-md-host aria-expanded="false" aria-controls="agent-md-host-picker">${icon('server',16)}<span>Nhập .md từ máy chủ</span></button></div><input type="file" data-agent-md-file accept=".md,.markdown,text/markdown" hidden><p class="directory-help">${teamRule ? ui('Nạp vào ô soạn thảo để xem lại; chỉ lưu rule cho phiên Team này khi bắt đầu hoặc lưu cấu hình.') : ui('Nạp vào ô soạn thảo để xem lại; chỉ ghi file agent.md khi bấm Lưu thay đổi.')}</p><section id="agent-md-host-picker" class="folder-picker" aria-label="Chọn file Markdown trên máy chủ" hidden></section><p data-agent-md-status class="directory-help" role="status" aria-live="polite" hidden></p></div>`;
}

export function bindAgentMarkdownImport(form, { api, endpoint, initialPath, editorSelector = '#agent-instructions' }) {
  const editor = form?.querySelector(editorSelector), device = form?.querySelector('[data-agent-md-device]'), file = form?.querySelector('[data-agent-md-file]'),
    host = form?.querySelector('[data-agent-md-host]'), picker = form?.querySelector('#agent-md-host-picker'), status = form?.querySelector('[data-agent-md-status]');
  if (!editor || !device || !file || !host || !picker || !status) return { busy: false };
  let current, loading = false, generation = 0;
  const living = () => form.isConnected && editor.isConnected;
  const setBusy = value => {
    loading = value; device.disabled = value; host.disabled = value;
    picker.setAttribute('aria-busy', String(value));
    if (living()) form.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const report = (message, error = false) => {
    if (!living()) return;
    status.hidden = !message; status.className = error ? 'error' : 'directory-help';
    status.textContent = message;
  };
  const close = () => { picker.hidden = true; host.setAttribute('aria-expanded', 'false'); };
  const cancelBrowse = () => { if (loading) { generation++; setBusy(false); } close(); report(''); };
  const apply = (name, instructions, prior) => {
    if (!living()) return;
    if (editor.value !== prior) throw new Error(ui('Nội dung đã thay đổi trong lúc đọc file. Chọn lại file.'));
    editor.value = instructions;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    close(); report(ui('Đã nạp file') + ': ' + name);
  };
  function element(tag, cls, text = '') { const el = document.createElement(tag); el.className = cls; el.textContent = text; return el; }
  function action(text, fn, cls = 'text-button') { const el = element('button', cls, text); el.type = 'button'; el.onclick = fn; return el; }
  async function loadHost(item) {
    if (loading) return;
    const prior = editor.value, token = ++generation; setBusy(true); report('');
    try {
      const response = await api(endpoint, { method: 'POST', body: JSON.stringify({ path: item.path }) });
      if (token !== generation || !living()) return;
      if (typeof response.instructions !== 'string') throw new Error(ui('Không đọc được file Markdown trên máy chủ.'));
      apply(response.name || item.name, decodeAgentMarkdown(new TextEncoder().encode(response.instructions)), prior);
    } catch (error) { if (token === generation) report(ui(error.message), true); }
    finally { if (token === generation && living()) setBusy(false); }
  }
  function draw() {
    const toolbar = element('div', 'folder-toolbar');
    const home = action(ui('Thư mục chính'), () => browse());
    const parent = action(ui('Thư mục cha'), () => browse(current?.parent)); parent.disabled = !current?.parent;
    toolbar.append(home, parent, action(ui('Đóng'), cancelBrowse));
    const list = element('div', 'folder-list');
    if (current) {
      for (const directory of current.directories || []) list.append(action(directory.name, () => browse(directory.path), 'folder-entry'));
      const files = (current.files || []).filter(item => isAgentMarkdownName(item.name));
      for (const item of files) list.append(action(item.name, () => loadHost(item), 'folder-entry agent-md-host-file'));
      if (!files.length) list.append(element('p', 'folder-message', ui('Không có file Markdown trong thư mục này.')));
    } else list.append(element('p','folder-message',ui('Chọn thư mục trên máy chủ.')));
    picker.replaceChildren(toolbar, element('div','folder-current',current?.path || ''), list);
  }
  async function browse(path) {
    if (loading) return;
    const token = ++generation; setBusy(true); report('');
    try {
      const query = new URLSearchParams({ files:'1' });
      if (path) query.set('path', path);
      const result = await api('/directories?' + query);
      if (token !== generation || !living()) return;
      current = result; draw();
    } catch (error) { if (token === generation && living()) { draw(); report(ui(error.message), true); } }
    finally { if (token === generation && living()) setBusy(false); }
  }
  device.onclick = () => { if (!loading) file.click(); };
  file.onchange = async () => {
    const selected = file.files?.[0]; file.value = '';
    if (!selected || loading) return;
    const prior = editor.value, token = ++generation; setBusy(true); report('');
    try {
      if (!isAgentMarkdownName(selected.name)) throw new Error(ui('Chọn file Markdown (.md hoặc .markdown) trên thiết bị.'));
      if (selected.size > agentMarkdownMaxBytes) throw new Error(ui('File Markdown phải nhỏ hơn hoặc bằng 64 KiB UTF-8.'));
      const instructions = decodeAgentMarkdown(new Uint8Array(await selected.arrayBuffer()));
      if (token === generation && living()) apply(selected.name, instructions, prior);
    } catch (error) { if (token === generation) report(ui(error.message), true); }
    finally { if (token === generation && living()) setBusy(false); }
  };
  host.onclick = () => {
    if (loading) return;
    if (!picker.hidden) return close();
    picker.hidden = false; host.setAttribute('aria-expanded', 'true'); draw();
    void browse(current?.path || initialPath);
  };
  return { get busy() { return loading; } };
}
