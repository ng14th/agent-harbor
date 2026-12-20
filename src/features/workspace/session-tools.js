import { ui } from '../../app/i18n.js';
import { refreshImageGallery } from './images.js';
import { renderMarkdown } from '../../components/chat-content.js';

export function createSessionTools({ api, serverId = 'local' }) {
  let viewer, previewToken, generation = 0, boundSession;
  function releasePreview() {
    if (previewToken) { api('/session-previews/' + previewToken, { method: 'DELETE' }).catch(() => {}); previewToken = null; }
  }
  function close() {
    generation++;
    releasePreview();
    viewer?.close(); viewer?.remove(); viewer = null;
  }
  function open(title, session) {
    close();
    const dialog = document.createElement('dialog'); dialog.className = 'session-tool-viewer';
    const header = document.createElement('header'); header.className = 'session-tool-header';
    const back = button('Quay lại terminal', 'secondary session-tool-back', 'back'); back.onclick = close;
    const heading = document.createElement('div'), name = document.createElement('strong'), directory = document.createElement('small');
    name.textContent = title + ' · ' + session.name; directory.textContent = session.cwd; heading.append(name, directory); header.append(back, heading);
    const content = document.createElement('section'); content.className = 'session-tool-content';
    dialog.append(header, content); document.body.append(dialog); viewer = dialog;
    dialog.oncancel = event => { event.preventDefault(); close(); };
    dialog.showModal();
    return { dialog, header, content, current: () => viewer === dialog && dialog.isConnected };
  }
  function button(label, className = 'secondary', symbol) {
    const element = document.createElement('button'); element.type = 'button'; element.className = className; element.textContent = ui(label);
    if (symbol) {
      const paths = { back: 'm12 5-7 7 7 7M5 12h15', open: 'M5 12h14m-6-6 6 6-6 6', refresh: 'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1' };
      element.classList.add('session-tool-icon-action'); element.setAttribute('aria-label', ui(label)); element.title = ui(label);
      element.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[symbol]}"/></svg>`;
      const text = document.createElement('span'); text.textContent = ui(label); element.append(text);
    }
    return element;
  }
  function showImages(session) {
    const { dialog, header, content, current } = open(ui('Ảnh trong phiên'), session);
    dialog.classList.add('session-images-viewer');
    const reload = button('Làm mới', 'secondary', 'refresh'); header.append(reload);
    async function load() {
      reload.disabled = true;
      const loading = document.createElement('p'); loading.className = 'session-tool-help'; loading.setAttribute('role', 'status'); loading.textContent = ui('Đang tải ảnh…');
      const gallery = document.createElement('details'); gallery.className = 'image-gallery'; gallery.open = true; gallery.dataset.keepEmpty = 'true'; gallery.dataset.manualToggle = 'true';
      content.replaceChildren(loading, gallery);
      await refreshImageGallery(gallery, api, session.id);
      if (current()) { loading.remove(); reload.disabled = false; }
    }
    reload.onclick = load; load();
  }
  function bindDocuments(root, session, base) {
    root.querySelectorAll('[data-document-source]').forEach(link => {
      link.onclick = event => { event.preventDefault(); showDocument(session, link.dataset.documentSource, base); };
    });
  }
  async function showDocument(session, source, base) {
    const { dialog, header, content, current } = open(ui('Tài liệu'), session);
    dialog.classList.add('session-document-viewer');
    const status = document.createElement('p'); status.className = 'session-tool-help'; status.setAttribute('role', 'status'); status.textContent = ui('Đang tải tài liệu…');
    const article = document.createElement('article'); article.className = 'session-document-body chat-markdown';
    content.append(status, article);
    try {
      const result = await api('/session-tools/' + encodeURIComponent(session.id) + '/document?source=' + encodeURIComponent(source) + (base ? '&base=' + encodeURIComponent(base) : ''));
      if (!current()) return;
      header.querySelector('strong').textContent = result.name;
      header.querySelector('small').textContent = result.path;
      article.innerHTML = renderMarkdown(result.content);
      bindDocuments(article, session, result.path); status.remove();
    } catch (error) { if (current()) status.textContent = error.message; }
  }
  function showChanges(session) {
    const { dialog, header, content, current } = open('Code change', session);
    dialog.classList.add('session-diff-viewer');
    const reload = button('Làm mới', 'secondary', 'refresh'); header.append(reload);
    const help = document.createElement('p'); help.className = 'session-tool-help'; help.textContent = ui('Thay đổi Git kể từ mốc riêng của phiên. Quyết định review giữ nguyên file.');
    const status = document.createElement('p'); status.className = 'session-review-status'; status.setAttribute('role', 'status');
    const diff = document.createElement('pre'); diff.className = 'session-diff'; diff.tabIndex = 0; diff.setAttribute('aria-label', ui('Nội dung diff'));
    const footer = document.createElement('footer'); footer.className = 'session-review-actions';
    const note = document.createElement('textarea'); note.rows = 2; note.maxLength = 4000; note.placeholder = ui('Ghi chú review (không bắt buộc)'); note.setAttribute('aria-label', note.placeholder);
    const actions = document.createElement('div'), approve = button('Approve', 'primary'), reject = button('Từ chối', 'secondary danger-text');
    actions.append(reject, approve); footer.append(note, actions); content.append(help, status, diff, footer);
    let snapshot, busy = false;
    const updateButtons = () => { reload.disabled = busy; approve.disabled = reject.disabled = busy || !snapshot?.diff || Boolean(snapshot?.sharedWorkspace); footer.hidden = Boolean(snapshot?.sharedWorkspace); };
    function decisionStatus(decision) {
      if (snapshot?.sharedWorkspace) {
        status.textContent = (snapshot.diff ? '' : ui('Chưa có thay đổi.') + ' ') + ui('Workspace dùng chung: diff có thể gồm thay đổi từ phiên khác. Chỉ xem; Approve/Từ chối bị khóa.');
        return;
      }
      status.textContent = decision ? (decision.decision === 'approved' ? ui('Đã approve') : ui('Đã từ chối')) + ' · ' + new Date(decision.at).toLocaleString() : snapshot?.diff ? ui('Chờ review') : ui('Chưa có thay đổi.');
    }
    async function load() {
      busy = true; snapshot = null; updateButtons(); status.textContent = ui('Đang tải diff…');
      try {
        const result = await api('/session-tools/' + encodeURIComponent(session.id) + '/changes');
        if (!current()) return;
        snapshot = result; diff.replaceChildren();
        help.textContent = ui(result.sharedWorkspace ? 'Thay đổi Git của workspace kể từ mốc phiên; có thể gồm thay đổi từ phiên khác.' : 'Thay đổi Git kể từ mốc riêng của phiên. Quyết định review giữ nguyên file.') + (result.since ? ' · ' + new Date(result.since).toLocaleString() : '');
        const fragment = document.createDocumentFragment();
        for (const line of result.diff.split('\n')) {
          const row = document.createElement('span'); row.className = line.startsWith('+') ? 'diff-added' : line.startsWith('-') ? 'diff-removed' : /^(diff |@@|index )/.test(line) ? 'diff-heading' : ''; row.textContent = line; fragment.append(row);
        }
        diff.append(fragment); note.value = result.decision?.note || ''; decisionStatus(result.decision);
      } catch (error) { if (current()) { diff.textContent = ''; status.textContent = error.message; } }
      finally { busy = false; if (current()) updateButtons(); }
    }
    async function decide(decision) {
      if (busy || !snapshot?.diff || snapshot.sharedWorkspace) return;
      busy = true; updateButtons();
      try {
        const result = await api('/session-tools/' + encodeURIComponent(session.id) + '/changes', { method: 'POST', body: JSON.stringify({ revision: snapshot.revision, decision, note: note.value }) });
        if (current()) { snapshot.decision = result; decisionStatus(result); }
      } catch (error) { if (current()) { status.textContent = error.message; snapshot = null; } }
      finally { busy = false; if (current()) updateButtons(); }
    }
    reload.onclick = load; approve.onclick = () => decide('approved'); reject.onclick = () => decide('rejected'); load();
  }
  function showPreview(session) {
    const { dialog, content, current } = open('Web preview', session);
    dialog.classList.add('session-preview-viewer');
    const key = 'web-preview:v2:' + serverId + ':' + session.id;
    const form = document.createElement('form'); form.className = 'session-preview-controls';
    const input = document.createElement('input'); input.type = 'url'; input.required = true; input.placeholder = 'http://localhost:5173/'; input.setAttribute('aria-label', ui('URL web local trên server')); input.value = localStorage.getItem(key) || ''; input.autocapitalize = 'off'; input.spellcheck = false; input.enterKeyHint = 'go';
    const submit = button('Mở URL', 'secondary', 'open'); submit.type = 'submit';
    const reload = button('Làm mới', 'secondary', 'refresh'); reload.disabled = true; form.append(input, submit, reload);
    const status = document.createElement('p'); status.className = 'session-tool-help'; status.setAttribute('role', 'status'); status.textContent = ui('Chạy web trong terminal trên server đang chọn, rồi nhập URL localhost. Dùng Làm mới để xem thay đổi mới nhất.');
    const frame = document.createElement('iframe'); frame.title = 'Web preview · ' + session.name; frame.className = 'session-preview-frame'; frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-downloads'); frame.referrerPolicy = 'no-referrer'; frame.hidden = true;
    content.append(form, status, frame);
    form.onsubmit = async event => {
      event.preventDefault(); const request = ++generation, url = input.value; submit.disabled = true; status.hidden = false; status.textContent = ui('Đang kết nối web local…');
      releasePreview(); frame.hidden = true; frame.removeAttribute('src'); reload.disabled = true;
      try {
        const result = await api('/session-tools/' + encodeURIComponent(session.id) + '/preview', { method: 'POST', body: JSON.stringify({ url }) });
        if (!current() || request !== generation) { api('/session-previews/' + result.token, { method: 'DELETE' }).catch(() => {}); return; }
        previewToken = result.token; localStorage.setItem(key, url); frame.src = result.url; frame.hidden = false; reload.disabled = false; status.hidden = true;
      } catch (error) { if (current() && request === generation) status.textContent = error.message; }
      finally { if (current() && request === generation) submit.disabled = false; }
    };
    reload.onclick = () => { frame.src = frame.src; };
    if (input.value) form.requestSubmit();
  }
  return {
    close, dispose: close,
    showDocument, bindDocuments,
    bind(root, session) {
      if (!root) return;
      if (boundSession !== session?.id) { close(); boundSession = session?.id; }
      let actions = root.querySelector('.session-tool-buttons');
      if (!session) { actions?.remove(); return; }
      if (!actions) { actions = document.createElement('div'); actions.className = 'session-tool-buttons'; root.append(actions); }
      const sessionKey = JSON.stringify([session.id, session.name, session.cwd]);
      if (actions.dataset.sessionKey === sessionKey) return;
      actions.dataset.sessionKey = sessionKey;
      actions.replaceChildren();
      const images = button('Ảnh trong phiên'), changes = button('Code change'), preview = button('Web preview');
      const symbols = ['<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m21 15-5-5L5 21"/>', '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18"/>', '<rect x="2" y="3" width="20" height="18" rx="2"/><path d="M2 8h20M6 5.5h.01M9 5.5h.01"/>'];
      [images, changes, preview].forEach((control, index) => {
        const label = document.createElement('span'); label.textContent = control.textContent; control.setAttribute('aria-label', label.textContent); control.title = label.textContent;
        control.setAttribute('aria-haspopup', 'dialog');
        control.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${symbols[index]}</svg>`; control.append(label);
      });
      images.onclick = () => showImages(session); changes.onclick = () => showChanges(session); preview.onclick = () => showPreview(session); actions.append(images, changes, preview);
    },
  };
}
