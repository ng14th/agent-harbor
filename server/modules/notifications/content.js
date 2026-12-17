const titles = {
  terminal: ['Terminal session ended', 'Phiên Terminal đã kết thúc'],
  agent: ['Agent finished its reply', 'Agent đã trả lời xong'],
  team: ['Team completed its work', 'Team đã hoàn tất công việc'],
};
const providers = { codex: 'Codex', claude: 'Claude Code', gemini: 'Antigravity', shell: 'Shell' };
const text = value => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
const label = value => text(value).replace(/\s+/g, ' ');
const cut = (value, limit) => value.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd();

export function notificationPreview(value) {
  const lines = text(value).replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(Boolean);
  const preview = lines.slice(0, 3).join('\n');
  return lines.length > 3 || preview.length > 200 ? cut(preview, 197) + '...' : preview;
}

export function completionCopy(event, language) {
  const fallback = titles[event.kind]?.[language === 'vi' ? 1 : 0] || 'Agent Harbor';
  const provider = providers[event.provider] || '';
  const agent = label(event.agentName);
  const actor = agent && provider && agent !== provider ? `${agent} (${provider})` : agent || provider;
  const session = label(event.sessionTitle);
  const title = session ? [session, actor].filter(Boolean).join(' · ') : fallback;
  return {
    title: title.length > 100 ? cut(title, 97) + '...' : title,
    body: notificationPreview(event.response) || (language === 'vi' ? 'Bấm để mở phiên trong Agent Harbor.' : 'Click to open the session in Agent Harbor.'),
  };
}
