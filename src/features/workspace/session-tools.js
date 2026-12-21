import { ui } from '../../app/i18n.js';
import { refreshImageGallery } from './images.js';
import { mountSessionMedia } from './session-media.js';
import { clearMediaReturn, mediaSessionHref, rememberMediaWorkspace, saveMediaReturn } from './media-return.js';
import { bindMediaHistory } from './media-history.js';
import { renderMarkdown } from '../../components/chat-content.js';
import { sessionMediaSource } from '../../../shared/session-media-links.js';
import { renderReviewFileTree } from './review-file-tree.js';

export function createSessionTools({ api, serverId = 'local', kind = 'terminal', triggerIcon = 'lines', menuGroup, onMediaReply }) {
  let viewer, previewToken, generation = 0, boundSession, mediaSession, menu, mediaHistory, mediaOpen = false;
  function releasePreview() {
    if (previewToken) { api('/session-previews/' + previewToken, { method: 'DELETE' }).catch(() => {}); previewToken = null; }
  }
  function close() {
    if (menu) menu.open = false;
    generation++;
    if (mediaOpen) { clearMediaReturn(); mediaOpen = false; }
    mediaHistory?.dispose(); mediaHistory = null;
    releasePreview();
    viewer?.close(); viewer?.remove(); viewer = null;
  }
  function open(title, session) {
    close();
    const dialog = document.createElement('dialog'); dialog.className = 'session-tool-viewer';
    const header = document.createElement('header'); header.className = 'session-tool-header';
    const back = button('Quay lại terminal', 'secondary session-tool-back', 'back'); back.onclick = close;
    const heading = document.createElement('div'), name = document.createElement('strong'), directory = document.createElement('small');
    name.textContent = ui(title) + ' · ' + session.name; directory.textContent = session.cwd; heading.append(name, directory); header.append(back, heading);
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
  function showMedia(session, initialSource, restoreState, origin, trigger) {
    let view;
    if (initialSource) {
      close();
      const dialog = document.createElement('dialog');
      dialog.className = 'session-media-preview session-media-direct';
      document.body.append(dialog); viewer = dialog; dialog.showModal();
      view = { dialog, content: dialog, current: () => viewer === dialog && dialog.isConnected };
    } else {
      view = open('Tệp phương tiện', session);
      view.dialog.classList.add('session-media-viewer');
    }
    mediaOpen = true;
    const onReply = session.canMediaReply === false ? null : onMediaReply;
    const target = { serverId, kind, id: session.id };
    const checkpoint = session.archived ? undefined : state => saveMediaReturn({ ...state, ...target });
    // An unexpected document reload while inspecting a file must not fall
    // through to the app's default view. Explicit handoffs save the gallery too.
    if (!session.archived) rememberMediaWorkspace(target);
    checkpoint?.({ tab: 'images', mode: 'session' });
    const backHref = session.archived ? '' : mediaSessionHref(target);
    let mounted;
    mediaHistory = bindMediaHistory(depth => {
      if (depth === 1 && mounted?.closeNestedPreview()) return;
      close();
    });
    mounted = mountSessionMedia({ ...view, api, session, close, onReply, initialSource, restoreState, checkpoint, origin, trigger,
      navigation: mediaHistory, backHref, onLegacy: initialSource ? undefined : showLegacyImages });
  }
  function showLegacyImages(session) {
    const { dialog, header, content } = open('Tệp phương tiện', session);
    dialog.classList.add('session-images-viewer');
    const status = document.createElement('p'); status.className = 'session-tool-help';
    status.textContent = ui('Máy chủ chưa hỗ trợ tệp phương tiện. Hiện chỉ xem được ảnh.');
    const gallery = document.createElement('details'); gallery.className = 'image-gallery';
    gallery.open = true; gallery.dataset.keepEmpty = 'true'; gallery.dataset.manualToggle = 'true';
    const reload = button('Làm mới', 'secondary', 'refresh');
    reload.onclick = () => refreshImageGallery(gallery, api, session.id);
    header.append(reload); content.append(status, gallery); void reload.onclick();
  }
  function bindDocuments(root, session, base) {
    root.querySelectorAll("a[data-media-source], .chat-markdown a[href], .session-document-body a[href]").forEach(link => {
      link.onclick = event => {
        let source = link.getAttribute("href");
        try { if (link.dataset.mediaSource) source = decodeURIComponent(link.dataset.mediaSource); } catch { return; }
        const path = sessionMediaSource(source, { origin: globalThis.location?.origin, cwd: session.cwd });
        if (!path) return;
        event.preventDefault();
        showMedia(session, path.startsWith('harbor-') ? path : path.split('/').map(encodeURIComponent).join('/'), undefined, link.closest('.chat-user-message') ? 'user' : 'agent', link);
      };
    });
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
    const controls = document.createElement('div'); controls.className = 'review-scope-controls';
    const scopeLabel = document.createElement('label'), mode = document.createElement('select');
    scopeLabel.textContent = ui('Phạm vi thay đổi'); mode.setAttribute('aria-label', ui('Phạm vi thay đổi'));
    for (const [value, label] of [['question', 'Theo câu hỏi'], ['commit', 'Commit mới nhất']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = ui(label); mode.append(option);
    }
    mode.value = 'question'; scopeLabel.append(mode);
    const questionLabel = document.createElement('label'), question = document.createElement('select');
    questionLabel.textContent = ui('Câu hỏi trong phiên'); question.setAttribute('aria-label', ui('Câu hỏi trong phiên')); questionLabel.append(question);
    controls.append(scopeLabel, questionLabel);
    const help = document.createElement('p'); help.className = 'session-tool-help';
    const status = document.createElement('p'); status.className = 'session-review-status'; status.setAttribute('role', 'status');
    const layout = document.createElement('div'); layout.className = 'review-file-layout';
    const tree = document.createElement('nav'); tree.className = 'review-file-tree'; tree.setAttribute('aria-label', ui('Danh sách file đã sửa'));
    const panel = document.createElement('section'); panel.className = 'review-file-panel';
    const filename = document.createElement('p'); filename.className = 'review-file-heading';
    const diff = document.createElement('pre'); diff.className = 'session-diff'; diff.tabIndex = 0; diff.setAttribute('aria-label', ui('Nội dung diff'));
    panel.append(filename, diff); layout.append(tree, panel);
    const footer = document.createElement('footer'); footer.className = 'session-review-actions';
    const note = document.createElement('textarea'); note.rows = 2; note.maxLength = 4000; note.placeholder = ui('Ghi chú review (không bắt buộc)'); note.setAttribute('aria-label', note.placeholder);
    const actions = document.createElement('div'), approve = button('Approve', 'primary'), reject = button('Từ chối', 'secondary danger-text');
    actions.append(reject, approve); footer.append(note, actions); content.append(controls, help, status, layout, footer);
    let snapshot, busy = false, request = 0, selectedQuestion = '', selectedFile = '', firstLoad = true;
    const updateButtons = () => { reload.disabled = busy; approve.disabled = reject.disabled = busy || !snapshot?.diff || Boolean(snapshot?.sharedWorkspace); footer.hidden = Boolean(snapshot?.sharedWorkspace) || !snapshot?.files?.length; questionLabel.hidden = mode.value !== 'question'; };
    function decisionStatus(decision) {
      if (snapshot?.fileError) { status.textContent = snapshot.fileError; return; }
      if (snapshot?.sharedWorkspace) {
        status.textContent = (snapshot.files.length ? '' : ui('Chưa có thay đổi.') + ' ') + ui('Workspace dùng chung: diff có thể gồm thay đổi từ phiên khác. Chỉ xem; Approve/Từ chối bị khóa.');
        return;
      }
      status.textContent = decision ? (decision.decision === 'approved' ? ui('Đã approve') : ui('Đã từ chối')) + ' · ' + new Date(decision.at).toLocaleString() : snapshot?.files.length ? ui('Chờ review') : ui(mode.value === 'question' ? snapshot?.unavailable ? 'Chưa có mốc thay đổi cho câu hỏi này.' : 'Câu hỏi này chưa có thay đổi file.' : snapshot?.commit ? 'Commit này không thay đổi file trong thư mục phiên.' : 'Chưa có commit mới trong phiên.');
    }
    async function load() {
      const ticket = ++request, selectedMode = mode.value;
      busy = true; snapshot = null; updateButtons(); status.textContent = ui('Đang tải diff…');
      const query = new URLSearchParams({ mode: selectedMode });
      if (selectedMode === 'question' && selectedQuestion) query.set('questionId', selectedQuestion);
      if (selectedFile) query.set('file', selectedFile);
      try {
        const result = await api('/session-tools/' + encodeURIComponent(session.id) + '/changes?' + query);
        if (!current() || ticket !== request) return;
        if (!Array.isArray(result.files)) throw new Error(ui('Máy chủ chưa hỗ trợ diff theo câu hỏi/commit. Cập nhật máy chủ.'));
        if (firstLoad && result.unavailable && selectedMode === 'question') {
          firstLoad = false; mode.value = 'commit'; selectedFile = ''; return load();
        }
        firstLoad = false; snapshot = result; selectedFile = result.selectedFile || ''; if (selectedMode === 'question') selectedQuestion = result.questionId || ''; diff.replaceChildren();
        question.replaceChildren();
        for (const [index, row] of (result.questions || []).entries()) {
          const option = document.createElement('option'); option.value = row.id;
          option.textContent = `${index + 1}. ${row.label || ui('Không có tiêu đề')} · ${new Date(row.startedAt).toLocaleTimeString()}`;
          question.append(option);
        }
        question.disabled = !result.questions?.length; question.value = result.questionId || selectedQuestion;
        const selected = result.questions?.find(row => row.id === result.questionId);
        help.textContent = selectedMode === 'commit' ? result.commit ? ui('Commit mới nhất') + ` · ${result.commit.hash.slice(0, 8)} · ${result.commit.subject}` : ui('Chưa có commit mới trong phiên.') : selected ? ui('Thay đổi trong câu hỏi đã chọn') + ' · ' + new Date(selected.startedAt).toLocaleString() + (selected.status === 'running' ? ' · ' + ui('Đang xử lý…') : '') : ui('Các câu hỏi cũ chưa có mốc Git riêng. Có thể xem commit mới nhất.');
        renderReviewFileTree(tree, result.files, selectedFile, path => { selectedFile = path; load(); });
        filename.textContent = selectedFile || ui('Chưa có file thay đổi.');
        const fragment = document.createDocumentFragment();
        for (const line of result.diff.split('\n')) {
          const row = document.createElement('span'); row.className = line.startsWith('+') ? 'diff-added' : line.startsWith('-') ? 'diff-removed' : /^(diff |@@|index )/.test(line) ? 'diff-heading' : ''; row.textContent = line; fragment.append(row);
        }
        diff.append(fragment); diff.scrollTop = 0; note.value = result.decision?.note || ''; decisionStatus(result.decision);
      } catch (error) { if (current() && ticket === request) { tree.replaceChildren(); diff.textContent = ''; filename.textContent = ''; status.textContent = error.message; } }
      finally { if (current() && ticket === request) { busy = false; updateButtons(); } }
    }
    async function decide(decision) {
      if (busy || !snapshot?.diff || snapshot.sharedWorkspace) return;
      const reviewed = snapshot, ticket = ++request;
      busy = true; updateButtons();
      try {
        const result = await api('/session-tools/' + encodeURIComponent(session.id) + '/changes', { method: 'POST', body: JSON.stringify({ revision: reviewed.revision, decision, note: note.value, mode: reviewed.mode, questionId: reviewed.questionId || undefined, file: selectedFile || undefined }) });
        if (current() && ticket === request) { reviewed.decision = result; decisionStatus(result); }
      } catch (error) { if (current() && ticket === request) { status.textContent = error.message; snapshot = null; } }
      finally { if (current() && ticket === request) { busy = false; updateButtons(); } }
    }
    mode.onchange = () => { selectedQuestion = ''; selectedFile = ''; load(); };
    question.onchange = () => { selectedQuestion = question.value; selectedFile = ''; load(); };
    reload.onclick = () => { selectedFile = ''; return load(); }; approve.onclick = () => decide('approved'); reject.onclick = () => decide('rejected'); load();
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
  const dismissMenu = event => { if (menu?.open && !menu.contains(event.target)) menu.open = false; };
  const escapeMenu = event => {
    if (event.key !== 'Escape' || !menu?.open || !menu.isConnected || menu.closest('[hidden]')) return;
    event.preventDefault(); menu.open = false; menu.querySelector('summary').focus();
  };
  document.addEventListener('pointerdown', dismissMenu, true);
  document.addEventListener('keydown', escapeMenu, true);
  return {
    close,
    dispose() {
      close();
      document.removeEventListener('pointerdown', dismissMenu, true);
      document.removeEventListener('keydown', escapeMenu, true);
      menu?.remove(); menu = null;
    },
    showDocument, bindDocuments, showMedia,
    restoreMedia(state) {
      if (!mediaSession || mediaSession.id !== state.id) return;
      showMedia(mediaSession, typeof state.source === 'string' ? state.source : undefined, state);
    },
    bind(root, session) {
      mediaSession = root ? session : null;
      if (boundSession !== session?.id) { close(); boundSession = session?.id; }
      if (!root || !session) { menu?.remove(); menu = null; return; }
      const sessionKey = JSON.stringify([session.id, session.name, session.cwd, session.canMediaReply]);
      if (menu?.dataset.sessionKey === sessionKey) {
        if (root.querySelector('.session-tools-menu') !== menu) root.append(menu);
        return;
      }
      menu?.remove();
      menu = document.createElement('details'); menu.className = 'session-tools-menu'; menu.dataset.sessionKey = sessionKey;
      const trigger = document.createElement('summary'); trigger.className = 'session-tools-trigger';
      trigger.setAttribute('aria-label', ui('Công cụ phiên')); trigger.title = ui('Công cụ phiên');
      const checklist = triggerIcon === 'checklist';
      if (menuGroup) menu.setAttribute('name', menuGroup);
      if (checklist) trigger.classList.add('session-tools-checklist');
      const glyph = checklist
        ? '<circle cx="6" cy="8" r="2"/><circle cx="6" cy="16" r="2"/><path d="M12 8h8m-8 8h8"/>'
        : '<path d="M4 6h16M4 12h16M4 18h16"/>';
      trigger.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${glyph}</svg>`;
      const actions = document.createElement('div'); actions.className = 'session-tool-buttons';
      const items = [['Tệp phương tiện', showMedia], ['Code change', showChanges], ['Web preview', showPreview]];
      const symbols = ['<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m21 15-5-5L5 21"/>', '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18"/>', '<rect x="2" y="3" width="20" height="18" rx="2"/><path d="M2 8h20M6 5.5h.01M9 5.5h.01"/>'];
      items.forEach(([text, openTool], index) => {
        const control = button(text, 'session-tool-action');
        const label = document.createElement('span'); label.textContent = control.textContent;
        control.setAttribute('aria-haspopup', 'dialog');
        control.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${symbols[index]}</svg>`; control.append(label);
        control.onclick = () => { menu.open = false; trigger.focus(); openTool(session); };
        actions.append(control);
      });
      menu.append(trigger, actions); root.append(menu);
    },
  };
}
