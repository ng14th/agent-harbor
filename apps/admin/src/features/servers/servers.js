import { ui, localizeMetadata } from '../../app/i18n.js';
import { bindFolderPicker } from '../../components/folders.js';

function tmuxHelp() {
  return ui`<section class="server-install-help" aria-label="Chuẩn bị tmux"><p><strong>Lưu ý:</strong> Máy chạy terminal cần cài tmux trước khi sử dụng. Hãy tự chạy lệnh trên máy muốn thêm; Agent Harbor không tự cài phần mềm.</p><label for="tmux-platform">Hệ điều hành của máy muốn thêm<select id="tmux-platform"><option value="mac">macOS</option><option value="win">Windows (WSL / Ubuntu)</option><option value="linux">Linux</option></select></label><div data-tmux-platform="mac"><p>Chạy trong Terminal trên Mac (cần có Homebrew):</p><pre>brew install tmux</pre><p>Chưa có Homebrew? Xem <a href="https://brew.sh/" target="_blank" rel="noopener noreferrer">hướng dẫn cài Homebrew</a>.</p></div><div data-tmux-platform="win" hidden><p>Windows cần dùng WSL. Mở PowerShell với quyền Administrator:</p><pre>wsl --install -d Ubuntu</pre><p>Khởi động lại máy nếu được yêu cầu, mở Ubuntu và hoàn tất tạo tài khoản Linux. Sau đó chạy trong Ubuntu:</p><pre>sudo apt update
sudo apt install -y tmux</pre><p>Chạy Node.js, npm và Agent Harbor bên trong WSL. Nếu dùng SSH, kết nối vào môi trường Linux/WSL, không dùng shell Windows. <a href="https://learn.microsoft.com/windows/wsl/install" target="_blank" rel="noopener noreferrer">Hướng dẫn WSL</a>.</p></div><div data-tmux-platform="linux" hidden><p>Ubuntu / Debian:</p><pre>sudo apt update
sudo apt install -y tmux</pre><p>Fedora:</p><pre>sudo dnf install tmux</pre></div><p>Kiểm tra sau khi cài trên máy muốn thêm:</p><pre>tmux -V</pre><p><a href="https://github.com/tmux/tmux/wiki/Installing" target="_blank" rel="noopener noreferrer">Hướng dẫn cài tmux</a></p></section>`;
}

function bindTmuxHelp() {
  const select = document.querySelector('#tmux-platform');
  select.onchange = () => document.querySelectorAll('[data-tmux-platform]').forEach(panel => { panel.hidden = panel.dataset.tmuxPlatform !== select.value; });
}

export function createServerControls({ api, esc, openDialog, selected, onSelect, onError }) {
  const host = document.createElement('div'); host.className = 'server-controls';
  host.innerHTML = ui('<select aria-label="Máy chủ đang kết nối" id="active-server"><option value="">Chưa chọn máy chủ</option></select><button type="button" class="secondary" id="manage-servers">Máy chủ</button>');
  document.querySelector('.topbar-right').prepend(host);
  let profiles = [];
  async function refresh() {
    profiles = localizeMetadata(await api('/servers'));
    host.querySelector('select').innerHTML = '<option value=""' + (!selected ? ' selected' : '') + ui('>Chọn máy chủ…</option>') + profiles.map(profile => `<option value="${esc(profile.id)}" ${profile.id === selected ? 'selected' : ''}>${esc(profile.name)}${profile.type === 'ssh' ? ' · SSH' : ''}</option>`).join('');
    if (selected && !profiles.some(profile => profile.id === selected)) host.querySelector('select').insertAdjacentHTML('beforeend', ui`<option value="${esc(selected)}" selected>Máy chủ không còn trong danh sách</option>`);
    return profiles;
  }
  host.querySelector('select').onchange = event => onSelect(event.target.value);
  host.querySelector('button').onclick = () => manage().catch(error => onError(error.message));
  async function manage() {
    await refresh();
    if (!host.isConnected) return;
    openDialog(ui('Máy chủ kết nối'), ui`<p class="dialog-description">Chọn máy hiện tại hoặc kết nối SSH từ máy đang chạy Agent Harbor. Mỗi máy giữ tài khoản, team và terminal riêng; đổi máy không dừng phiên.</p><div class="server-profile-list">${profiles.map(profile => ui`<article class="${profile.id === selected ? 'is-selected' : ''}"><div class="server-profile-heading"><strong>${esc(profile.name)}</strong><p>${esc(profile.type === 'local' ? profile.hostname : `${profile.username ? profile.username + '@' : ''}${profile.host}${profile.port ? ':' + profile.port : ''}`)}</p><small>${profile.id === selected ? ui('Đang chọn') : profile.type === 'local' ? ui('Máy hiện tại') : profile.status === 'connected' ? ui('SSH đã kết nối') : ui('Chưa kết nối')}${profile.authMethod === 'password' ? ui(' · Mật khẩu') : profile.type === 'ssh' ? ' · SSH key / agent' : ''}</small></div><div class="server-profile-tools">${profile.type === 'ssh' ? ui`<details class="server-profile-menu"><summary aria-label="Tùy chọn máy ${esc(profile.name)}" title="Tùy chọn máy">⋯</summary><div><button type="button" class="text-button" data-edit-server="${esc(profile.id)}">Sửa cấu hình</button></div></details>` : ''}<button type="button" class="server-select-icon" data-select-server="${esc(profile.id)}" aria-label="Chọn máy ${esc(profile.name)}" aria-pressed="${profile.id === selected}" title="${profile.id === selected ? ui('Máy đang chọn') : ui('Chọn máy')}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/>${profile.id === selected ? '<path d="m8 12 3 3 5-6"/>' : ''}</svg></button></div><div class="server-profile-actions"><button type="button" class="secondary" data-check-server="${esc(profile.id)}">Kiểm tra</button><button type="button" class="secondary danger-text" data-remove-server="${esc(profile.id)}">Gỡ máy</button></div></article>`).join('')}${profiles.length ? '' : ui('<p class="dialog-description">Chưa có máy chủ. Thêm máy hiện tại hoặc máy chủ SSH để bắt đầu.</p>')}</div><div id="server-check-result" class="server-check-result" role="status" aria-live="polite" hidden></div>${!profiles.some(profile => profile.id === 'local') ? ui('<button type="button" id="add-local-server" class="secondary">Thêm máy hiện tại</button> ') : ''}<button type="button" id="add-ssh-server" class="secondary">Thêm máy chủ SSH</button>`, ui('Đóng'), async () => {});
    document.querySelector('#add-ssh-server').onclick = () => edit();
    const addLocal = document.querySelector('#add-local-server');
    if (addLocal) addLocal.onclick = () => {
      openDialog(ui('Thêm máy hiện tại'), ui`<p class="dialog-description">Thêm máy đang chạy Agent Harbor vào danh sách quản lý. Cài tmux trên máy này trước khi tạo phiên terminal.</p>${tmuxHelp()}`, ui('Thêm máy hiện tại'), async () => {
        await api('/servers/local', { method: 'POST' });
        return () => onSelect('local');
      });
      bindTmuxHelp();
    };
    document.querySelectorAll('[data-select-server]').forEach(button => { button.onclick = () => { document.querySelector('#modal').close(); onSelect(button.dataset.selectServer); }; });
    document.querySelectorAll('[data-edit-server]').forEach(button => { button.onclick = () => edit(profiles.find(row => row.id === button.dataset.editServer)); });
    let checkVersion = 0;
    document.querySelectorAll('[data-check-server]').forEach(button => { button.onclick = async () => {
      button.disabled = true; const result = document.querySelector('#server-check-result'), version = ++checkVersion;
      result.hidden = false; result.dataset.state = 'pending'; result.textContent = ui('Đang kiểm tra kết nối…');
      try {
        const profile = await api(`/servers/${button.dataset.checkServer}/check`, { method: 'POST' });
        if (!result.isConnected || version !== checkVersion) return;
        const title = document.createElement('strong'); title.textContent = ui('Kết nối thành công');
        const detail = document.createElement('span'); detail.textContent = [profile.remote?.hostname || profile.hostname, profile.remote?.platform || profile.platform].filter(Boolean).join(' · ');
        result.dataset.state = 'success'; result.replaceChildren(title, detail);
      } catch (error) { if (result.isConnected && version === checkVersion) { result.dataset.state = 'error'; result.textContent = error.message; } } finally { button.disabled = false; }
    }; });
    document.querySelectorAll('[data-remove-server]').forEach(button => { button.onclick = () => {
      const id = button.dataset.removeServer;
      openDialog(ui('Gỡ cấu hình máy chủ?'), ui`<p class="dialog-description">${id === 'local' ? ui('Bỏ máy hiện tại khỏi danh sách quản lý. Có thể thêm lại bằng nút Thêm máy hiện tại.') : ui('Gỡ kết nối đã lưu và mật khẩu SSH của cấu hình này.')} File, tài khoản, team và terminal trên máy được giữ nguyên.</p>`, ui('Gỡ cấu hình'), async () => {
        await api(`/servers/${id}`, { method: 'DELETE' }); await refresh();
        return () => id === selected ? onSelect('') : manage();
      });
    }; });
  }
  function edit(profile = {}) {
    openDialog(profile.id ? ui('Cấu hình máy chủ SSH') : ui('Thêm máy chủ SSH'), ui`<p class="dialog-description">SSH dùng key/ssh-agent hoặc mật khẩu trên máy chạy Agent Harbor. Host có thể là alias trong ~/.ssh/config. Máy đích cần Node.js ≥22.13, tmux và bản Agent Harbor mới.</p><label>Tên máy chủ<input name="name" value="${esc(profile.name || '')}" maxlength="80" required></label><div class="form-grid"><label>Host / SSH alias<input name="host" value="${esc(profile.host || '')}" required placeholder="server.example.com"></label><label>Username<input name="username" value="${esc(profile.username || '')}" placeholder="Để trống để dùng SSH config"></label><label>Port<input type="number" name="port" min="1" max="65535" value="${profile.port || ''}" placeholder="SSH config hoặc 22"></label><label>Xác thực<select name="authMethod"><option value="key">SSH key / ssh-agent</option><option value="password" ${profile.authMethod === 'password' ? 'selected' : ''}>Mật khẩu SSH</option></select></label></div><div id="ssh-key-field"><label for="ssh-identity-file">File private key trên máy chạy Agent Harbor</label><div class="directory-input"><input id="ssh-identity-file" name="identityFile" value="${esc(profile.identityFile || '')}" placeholder="Để trống để dùng ssh-agent / SSH config"><button type="button" id="browse-ssh-key" class="secondary">Chọn file</button></div><section id="ssh-key-picker" class="folder-picker" aria-label="Chọn private key SSH" hidden></section></div><label id="ssh-password-field">Mật khẩu SSH<input type="password" name="password" autocomplete="new-password" placeholder="${profile.passwordConfigured ? ui('Đã lưu · nhập để thay đổi') : ui('Nhập mật khẩu')}"></label><section class="server-proxy-settings"><label for="ssh-proxy-type">Proxy kết nối SSH</label><select id="ssh-proxy-type" name="proxyType"><option value="none">Không cấu hình proxy · theo SSH config</option><option value="socks5">SOCKS5</option><option value="http">HTTP CONNECT</option><option value="jump">SSH Jump Host</option></select><div id="ssh-proxy-fields" hidden><div class="form-grid"><label>Host proxy / Jump Host<input name="proxyHost" value="${esc(profile.proxy?.host || '')}" placeholder="127.0.0.1"></label><label>Port<input name="proxyPort" type="number" min="1" max="65535" value="${profile.proxy?.port || ''}" placeholder="Ví dụ: 1080, 8080 hoặc 22"></label></div><label>Username<input name="proxyUsername" value="${esc(profile.proxy?.username || '')}" placeholder="Để trống nếu không cần xác thực"></label><label id="ssh-proxy-password-field">Mật khẩu proxy<input name="proxyPassword" type="password" autocomplete="new-password" placeholder="${profile.proxyPasswordConfigured ? ui('Đã lưu · nhập để thay đổi') : ui('Nhập khi proxy yêu cầu xác thực')}"></label><div id="ssh-jump-key-field" hidden><label for="ssh-jump-identity">File SSH key của Jump Host</label><div class="directory-input"><input name="proxyIdentityFile" id="ssh-jump-identity" value="${esc(profile.proxy?.identityFile || '')}" placeholder="Để trống để dùng ssh-agent / SSH config"><button type="button" id="browse-jump-key" class="secondary">Chọn file</button></div><section id="ssh-jump-key-picker" class="folder-picker" hidden></section><p class="directory-help">Jump Host xác thực bằng SSH key hoặc ssh-agent trên máy quản trị.</p></div></div></section><label>Folder Agent Harbor trên máy đích<input name="appPath" value="${esc(profile.appPath || '~/agent-harbor')}" required></label><p class="directory-help">Chỉ kết nối host đã được xác minh trong known_hosts. Nếu đây là lần đầu, xác minh fingerprint bằng SSH trên máy chạy Agent Harbor trước.</p><details class="server-install-help"><summary>Chuẩn bị Agent Harbor trên máy đích</summary><p>Cài Node.js và tmux, sau đó chạy một lần trên máy đích:</p><pre>git clone https://github.com/ng14th/agent-harbor.git ~/agent-harbor
cd ~/agent-harbor
npm ci
npm run install:native</pre><p>Nếu đã cài, cập nhật bản mới bằng git pull, npm ci và npm run install:native. Điền đúng folder ở trên. Kết nối SSH không mở cổng web public trên máy đích.</p></details>`, ui('Lưu cấu hình'), async fields => {
      if (!fields.password) delete fields.password;
      fields.proxy = { type: fields.proxyType, host: fields.proxyHost, port: fields.proxyPort, username: fields.proxyUsername, identityFile: fields.proxyIdentityFile };
      for (const key of ['proxyType', 'proxyHost', 'proxyPort', 'proxyUsername', 'proxyIdentityFile']) delete fields[key];
      if (!fields.proxyPassword) delete fields.proxyPassword;
      await api(profile.id ? `/servers/${profile.id}` : '/servers', { method: profile.id ? 'PUT' : 'POST', body: JSON.stringify(fields) });
      await refresh(); return () => manage();
    });
    const form = document.querySelector('#dialog-form');
    form.querySelector('.dialog-description').insertAdjacentHTML('afterend', tmuxHelp());
    bindTmuxHelp();
    bindFolderPicker({ api, input: form.elements.identityFile, button: form.querySelector('#browse-ssh-key'), picker: form.querySelector('#ssh-key-picker'), endpoint: '/servers/identity-file/select' });
    bindFolderPicker({ api, input: form.elements.proxyIdentityFile, button: form.querySelector('#browse-jump-key'), picker: form.querySelector('#ssh-jump-key-picker'), endpoint: '/servers/identity-file/select' });
    form.elements.proxyType.value = profile.proxy?.type || 'none';
    function updateProxy() {
      const type = form.elements.proxyType.value, enabled = type !== 'none', jump = type === 'jump';
      form.querySelector('#ssh-proxy-fields').hidden = !enabled;
      for (const key of ['proxyHost', 'proxyPort', 'proxyUsername']) form.elements[key].disabled = !enabled;
      form.elements.proxyHost.required = enabled; form.elements.proxyPort.required = enabled && !jump;
      form.querySelector('#ssh-proxy-password-field').hidden = !enabled || jump;
      form.elements.proxyPassword.disabled = !enabled || jump;
      form.querySelector('#ssh-jump-key-field').hidden = !enabled || !jump;
      form.elements.proxyIdentityFile.disabled = !enabled || !jump; form.querySelector('#browse-jump-key').disabled = !enabled || !jump;
      const previous = profile.proxy || {};
      const changed = type !== previous.type || form.elements.proxyHost.value !== previous.host || Number(form.elements.proxyPort.value) !== Number(previous.port) || form.elements.proxyUsername.value !== previous.username;
      form.elements.proxyPassword.required = enabled && !jump && Boolean(form.elements.proxyUsername.value) && (!profile.proxyPasswordConfigured || changed);
    }
    form.elements.proxyType.onchange = updateProxy;
    for (const key of ['proxyHost', 'proxyPort', 'proxyUsername']) form.elements[key].addEventListener('input', updateProxy);
    updateProxy();
    function update() {
      const password = form.elements.authMethod.value === 'password';
      document.querySelector('#ssh-key-field').hidden = password; form.elements.identityFile.disabled = password; form.querySelector('#browse-ssh-key').disabled = password;
      document.querySelector('#ssh-password-field').hidden = !password; form.elements.password.disabled = !password; form.elements.password.required = password && !profile.passwordConfigured;
    }
    form.elements.authMethod.onchange = update; update();
  }
  return { refresh, manage };
}
