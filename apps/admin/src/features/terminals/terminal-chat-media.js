import { ui } from '../../app/i18n.js';
import { questionAttachmentSources, withoutQuestionImageLinks } from '../../../../../common/team-question-attachments.js';
import { hydrateTeamQuestionImages } from '../teams/team-question-images.js';
import { mediaData } from '../workspace/session-media.js';

export function terminalChatAttachmentSources(message) {
  if (message.role !== 'user') return [];
  return [...new Set([...questionAttachmentSources(message.text), ...(message.attachments || []).map(item => item.source)
    .filter(source => /^harbor-(?:file|image):[a-f0-9-]{36}$/.test(source))])];
}

export function terminalChatAttachments(message, catalog, esc) {
  const items = terminalChatAttachmentSources(message).flatMap(source => {
    const item = catalog.find(item => item.key === source && item.origin === 'user' && ['image', 'legacy-image', 'video'].includes(item.format));
    return item ? [item] : [];
  });
  const markup = items.length ? '<div class="terminal-chat-attachments">' + items.map(item => {
    const source = esc(encodeURIComponent(item.key)), name = esc(item.name), video = item.format === 'video';
    const image = '<img data-question-media-key="' + esc(item.key) + '" data-question-media-version="' + esc(item.version || '') + '" data-question-media-format="' + esc(item.format) + '" data-question-media-size="' + esc(item.size || 0) + '" data-question-media-mime="' + esc(item.mime || '') + '" alt="' + name + '" loading="lazy" decoding="async">';
    return '<figure class="terminal-chat-attachment' + (video ? ' is-video' : '') + '">' + (video
      ? '<button type="button" class="terminal-chat-media-preview" data-chat-play="' + source + '" aria-label="' + ui('Phát video') + ': ' + name + '">' + image + '<span class="terminal-chat-media-play" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="m8 5 12 7-12 7Z"/></svg></span></button><video hidden controls playsinline preload="none" aria-label="' + name + '"></video>'
      : '<a href="#session-media" class="terminal-chat-media-preview" data-media-source="' + source + '" aria-label="' + ui('Xem trước') + ': ' + name + '">' + image + '</a>') +
      '<figcaption><a href="#session-media" data-media-source="' + source + '">' + name + '</a></figcaption><p class="terminal-chat-attachment-status" role="status" hidden></p></figure>';
  }).join('') + '</div>' : '';
  return { items, markup, text: withoutQuestionImageLinks(message.text, items.map(item => item.key)) };
}

export function createTerminalChatMedia(api) {
  const thumbnails = new Map(), urls = new Map();
  let controller = new AbortController();
  function pause(root) { for (const video of root.querySelectorAll('.terminal-chat-attachment video')) video.pause(); }
  function release(root) {
    for (const video of root.querySelectorAll('.terminal-chat-attachment video')) {
      video.onerror = null; video.pause(); video.removeAttribute('src'); video.load();
      if (urls.has(video)) { URL.revokeObjectURL(urls.get(video)); urls.delete(video); }
    }
  }
  return {
    hydrate(root, id) { hydrateTeamQuestionImages(root, api, id, thumbnails); },
    pause,
    release,
    async play(button, id, items, rangeStreaming) {
      if (button.disabled) return;
      const source = decodeURIComponent(button.dataset.chatPlay), item = items.find(item => item.key === source && item.origin === 'user' && item.format === 'video');
      if (!item) return;
      const card = button.closest('.terminal-chat-attachment'), video = card.querySelector('video'), status = card.querySelector('[role="status"]'), signal = controller.signal;
      const endpoint = '/session-tools/' + encodeURIComponent(id) + '/media';
      button.disabled = true; status.hidden = true;
      const failed = () => {
        if (signal.aborted || !card.isConnected) return;
        release(card);
        video.hidden = true; button.hidden = false;
        status.textContent = ui('Trình duyệt không phát được video này. Hãy tải xuống để mở.'); status.hidden = false;
      };
      try {
        let url;
        if (api.binaryMedia?.() !== false && rangeStreaming) url = '/api' + endpoint + '/stream?' + new URLSearchParams({ key: item.key, version: item.version });
        else {
          status.textContent = ui('Đang đọc tệp…'); status.hidden = false;
          const result = await mediaData(api, endpoint, item, 'preview', signal, () => {});
          if (signal.aborted || !card.isConnected) return;
          if (!result.blob) throw new Error('Missing video');
          url = URL.createObjectURL(result.blob); urls.set(video, url);
        }
        if (signal.aborted || !card.isConnected) return;
        const poster = button.querySelector('img');
        if (poster?.src) video.poster = poster.src;
        video.onerror = failed; video.src = url; video.hidden = false; button.hidden = true; status.hidden = true;
        await video.play().catch(() => {});
      } catch { failed(); }
      finally { button.disabled = false; }
    },
    reset(root) {
      controller.abort(); controller = new AbortController(); release(root);
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear(); thumbnails.clear();
    },
  };
}
