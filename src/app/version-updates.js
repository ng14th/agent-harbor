import { ui } from './i18n.js';
import { appVersion, isNewerVersion, releaseVersion } from '../../shared/app-version.js';

async function notifyVersion(version, active) {
  if (globalThis.Notification?.permission !== 'granted') return false;
  try {
    if (!['push', 'local', 'on'].includes(localStorage.getItem('harbor-completion-notifications'))) return false;
    if (localStorage.getItem('harbor-version-notified') === version) return true;
    const worker = await navigator.serviceWorker?.getRegistration('/');
    if (!worker || !active()) return false;
    await worker.showNotification(ui`Agent Harbor ${version} đã sẵn sàng`, {
      body: ui('Mở app để xem hướng dẫn cập nhật.'), icon: '/icons/agent-harbor-192.png',
      tag: 'harbor-version-' + version, data: { kind: 'update' },
    });
    try { localStorage.setItem('harbor-version-notified', version); } catch {}
    return true;
  } catch { return false; }
}

export function watchVersionUpdates({ api, anchor, clientVersion = appVersion, notify = notifyVersion }) {
  const banner = document.createElement('aside');
  banner.className = 'version-banner'; banner.hidden = true;
  banner.setAttribute('role', 'status');
  const message = document.createElement('span'), command = document.createElement('code');
  const reload = document.createElement('button'), copy = document.createElement('button'), help = document.createElement('a');
  for (const button of [reload, copy]) { button.type = 'button'; button.className = 'secondary'; }
  reload.textContent = ui('Tải lại app');
  reload.onclick = () => location.reload();
  copy.textContent = ui('Sao chép lệnh cập nhật');
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(command.textContent); copy.textContent = ui('Đã sao chép'); }
    catch { copy.textContent = ui('Chọn và sao chép lệnh bên cạnh'); }
  };
  help.textContent = ui('Hướng dẫn cập nhật');
  help.href = 'https://github.com/ng14th/agent-harbor#installation';
  help.target = '_blank'; help.rel = 'noopener noreferrer';
  banner.append(message, reload, command, copy, help);
  anchor.after(banner);
  let disposed = false, pending = false, notified = null;
  async function check() {
    if (disposed || pending) return;
    pending = true;
    try {
      const status = await api('/version');
      if (disposed || !releaseVersion(status.version)) return;
      const browserOld = isNewerVersion(status.version, clientVersion);
      const serverOld = isNewerVersion(status.latestVersion, status.version);
      banner.hidden = !browserOld && !serverOld;
      if (banner.hidden) return;
      const target = serverOld ? status.latestVersion : status.version;
      message.textContent = browserOld
        ? ui`Bạn đang dùng ${clientVersion}. Máy chủ đã có ${status.version}; tải lại app khi sẵn sàng.`
        : ui`Có phiên bản Agent Harbor ${target}. Cập nhật trên máy triển khai để sử dụng bản mới.`;
      help.textContent = serverOld ? ui`Cập nhật máy chủ lên ${target}` : ui('Hướng dẫn cập nhật');
      reload.hidden = !browserOld;
      command.hidden = copy.hidden = !serverOld || !status.updateCommand;
      command.textContent = serverOld ? status.updateCommand || '' : '';
      help.hidden = !serverOld;
      if (target !== notified && await notify(target, () => !disposed)) notified = target;
    } catch {} finally { pending = false; }
  }
  void check();
  const timer = setInterval(check, 60_000);
  globalThis.addEventListener('focus', check);
  return () => {
    disposed = true; clearInterval(timer);
    globalThis.removeEventListener('focus', check);
    banner.remove();
  };
}
