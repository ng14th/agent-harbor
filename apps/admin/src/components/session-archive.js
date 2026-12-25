import { ui, locale, localizeError } from '../app/i18n.js';
import { renderSessionFolderSummary } from './session-folders.js';

function archiveTime(value, esc) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? `<time datetime="${date.toISOString()}">${esc(date.toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }))}</time>`
    : '';
}

export function createSessionArchive({ api, esc, icon, openDialog, toast }) {
  function confirm(path, after) {
    openDialog(ui('Lưu trữ phiên?'), ui('<p class="dialog-description">Tiến trình và kết nối của phiên sẽ dừng. Lịch sử và ngữ cảnh đã lưu có thể được nạp lại; lệnh đang chạy không tự chạy lại.</p>'), ui('Lưu trữ phiên'), async () => {
      await api(path, { method: 'POST' });
      return after;
    }, { archive: true });
  }

  function modal(title, body, variant = '') {
    const dialog = document.createElement('dialog');
    dialog.className = 'session-archive-dialog';
    if (variant) dialog.classList.add(variant);
    dialog.setAttribute('aria-labelledby', 'session-archive-dialog-title');
    dialog.innerHTML = ui`<div class="dialog-heading"><h2 id="session-archive-dialog-title">${esc(title)}</h2><button type="button" class="icon-button" data-close-archive aria-label="Đóng">${icon('close')}</button></div>${body}`;
    const close = dialog.querySelector('[data-close-archive]');
    close.onclick = () => dialog.close();
    dialog.addEventListener('close', () => { dialog.querySelector('form')?.reset(); dialog.remove(); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  function restore(row, id, route, isTeam, onRestore) {
    const dialog = modal(ui('Bỏ lưu trữ phiên'), ui`<form class="archive-restore-form"><p class="dialog-description">${esc(row.name || id)}</p><div data-archive-replacements></div><label data-archive-password hidden>Mật khẩu sudo trên máy chủ<input type="password" name="sudoPassword" autocomplete="off" disabled></label><p data-archive-status class="subtle" role="status"></p><p data-archive-error class="error" role="alert"></p><div class="dialog-actions"><button class="primary" type="submit" disabled>Bỏ lưu trữ phiên</button></div></form>`, 'archive-restore-dialog');
    const form = dialog.querySelector('form'), password = form.elements.namedItem('sudoPassword');
    const submit = form.querySelector('[type="submit"]'), close = dialog.querySelector('[data-close-archive]');
    const status = form.querySelector('[data-archive-status]'), errorField = form.querySelector('[data-archive-error]');
    let pending = false, ready = false, requiresSudo = true;
    const passwordField = dialog.querySelector('[data-archive-password]');
    const update = () => { submit.disabled = !ready || pending || (requiresSudo && !password.value) || !form.checkValidity(); };
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); else password.value = ''; });
    close.onclick = () => { if (!pending) { password.value = ''; dialog.close(); } };
    form.onsubmit = async event => {
      event.preventDefault();
      update();
      if (submit.disabled) return;
      const selections = [...form.querySelectorAll('[data-archive-member]')];
      const replacements = Object.fromEntries(selections.map(select => [select.dataset.archiveMember, select.value]));
      const chosen = Object.values(replacements);
      if (new Set(chosen).size !== chosen.length) {
        errorField.textContent = ui('Mỗi vị trí cần một agent thay thế khác nhau.');
        return;
      }
      const body = JSON.stringify({ ...(requiresSudo ? { sudoPassword: password.value } : {}), ...(isTeam ? { replacements } : {}) });
      password.value = '';
      pending = true; close.disabled = true;
      [password, ...selections].forEach(control => { control.disabled = true; });
      form.setAttribute('aria-busy', 'true');
      status.textContent = ui('Đang nạp lại nội dung và ngữ cảnh…');
      errorField.textContent = ''; update();
      try {
        const result = await api(route, { method: 'POST', body });
        try { await onRestore(result, id); }
        catch (error) { toast(error.message); }
        dialog.close();
      } catch (error) {
        if (dialog.open) errorField.textContent = localizeError(error.message);
        else toast(error.message);
      } finally {
        pending = false; close.disabled = false; form.removeAttribute('aria-busy');
        password.disabled = !requiresSudo;
        selections.forEach(control => { control.disabled = false; });
        status.textContent = ''; update();
      }
    };
    async function prepare() {
      status.textContent = ui(isTeam ? 'Đang kiểm tra agent của phiên…' : 'Đang kiểm tra phiên lưu trữ…');
      try {
        const { replacementsRequired = [], requiresSudo: required = true } = await api(route).catch(error => {
          // An older SSH companion had no Terminal restore preflight.
          if (!isTeam && error.status === 404) return { requiresSudo: true };
          throw error;
        });
        if (!dialog.open) return;
        requiresSudo = required !== false;
        passwordField.hidden = !requiresSudo;
        password.disabled = !requiresSudo;
        password.required = requiresSudo;
        if (replacementsRequired.length) {
          form.querySelector('[data-archive-replacements]').innerHTML = ui`<p class="dialog-description">Xác nhận agent cho các vị trí bên dưới trước khi mở lại phiên.</p>${replacementsRequired.map(member => ui`<label><span>${esc(member.name || member.id)}${member.provider ? ` · ${esc(member.provider === 'gemini' ? 'Antigravity' : member.provider)}` : ''}</span>${member.reason ? `<small class="subtle">${esc(ui(({ configuration: 'Cấu hình agent khác lúc lưu trữ.', identity: 'Hồ sơ agent không còn khớp.', unavailable: 'Không tìm thấy agent trong team.' })[member.reason] || 'Cần xác nhận lại agent.'))}</small>` : ''}<select required data-archive-member="${esc(member.id)}"><option value="">Chọn agent thay thế</option>${(member.options || []).map(option => `<option value="${esc(option.id)}">${esc(option.name || option.id)}</option>`).join('')}</select></label>`).join('')}`;
          if (replacementsRequired.some(member => !member.options?.length)) {
            errorField.textContent = ui('Chưa có agent tương thích. Hãy cấu hình agent thay thế rồi thử lại.');
            return;
          }
        }
        ready = true;
      } catch (error) { errorField.textContent = localizeError(error.message); }
      finally { status.textContent = ''; update(); }
    }
    void prepare();
  }

  async function open(kind, { onRestore, onDelete, teamId } = {}) {
    const dialog = modal(kind === 'team' ? ui('Phiên team đã lưu trữ') : ui('Phiên terminal đã lưu trữ'), ui('<div class="archive-session-tree" data-archive-tree aria-live="polite"><p>Đang tải danh sách lưu trữ…</p></div>'));
    const tree = dialog.querySelector('[data-archive-tree]');
    try {
      const data = await api('/session-archives');
      if (!dialog.open) return;
      const isTeam = kind === 'team';
      const rows = (isTeam ? data.teams : data.terminals) || [];
      const groups = new Map();
      const config = { onRestore, onDelete, teamId };
      const entries = new Map();
      for (const row of [...rows].sort((a, b) => new Date(b.archivedAt) - new Date(a.archivedAt))) {
        const id = isTeam ? row.sessionId : row.id;
        if (!id || (isTeam && teamId && (row.teamId || 'legacy') !== teamId)) continue;
        entries.set(id, row);
        const path = row.cwd || '';
        if (!groups.has(path)) groups.set(path, []);
        groups.get(path).push({ row, id });
      }
      tree.innerHTML = [...groups].map(([path, group]) => ui`<details class="session-folder" open>${renderSessionFolderSummary(path, { esc, icon })}<div class="session-folder-runs">${group.map(({ row, id }) => ui`<article class="archive-session-row"><div><strong>${esc(row.name || id)}</strong><small>${archiveTime(row.archivedAt || row.createdAt, esc)}</small>${row.status === 'archiving' ? ui('<small>Đang chờ tiến trình dừng</small>') : ''}</div><div class="archive-session-row-actions">${row.status === 'archiving' ? ui`<button type="button" class="secondary" data-retry-archive="${esc(id)}">Kiểm tra lại</button>` : ui`<button type="button" class="secondary" data-restore="${esc(id)}">Bỏ lưu trữ phiên</button><button type="button" class="icon-button danger-text" data-delete="${esc(id)}" aria-label="Xóa phiên" title="Xóa phiên">${icon('close', 16)}</button>`}</div></article>`).join('')}</div></details>`).join('') || ui('<p class="subtle">Chưa có phiên lưu trữ.</p>');
      tree.onclick = event => {
        const button = event.target.closest('button[data-restore], button[data-delete], button[data-retry-archive]');
        if (!button) return;
        const id = button.dataset.restore || button.dataset.delete || button.dataset.retryArchive, row = entries.get(id);
        if (!row) return;
        if (button.dataset.retryArchive) {
          if (button.disabled) return;
          button.disabled = true;
          const report = document.createElement('p');
          report.className = 'error'; report.setAttribute('role', 'alert');
          button.parentElement.querySelector('[role="alert"]')?.remove();
          void api(`/${isTeam ? 'team-runs' : 'sessions'}/${encodeURIComponent(id)}/archive`, { method: 'POST' }).then(() => {
            if (dialog.open) { dialog.close(); void open(kind, config); }
          }).catch(error => { report.textContent = localizeError(error.message); button.after(report); })
            .finally(() => { button.disabled = false; });
          return;
        }
        dialog.close();
        if (button.dataset.delete) onDelete(row, id);
        else restore(row, id, `/${isTeam ? 'team-runs' : 'sessions'}/${encodeURIComponent(id)}/restore-archive`, isTeam, onRestore);
      };
    } catch (error) { tree.textContent = localizeError(error.message); }
  }
  return { open, confirm, restore };
}
