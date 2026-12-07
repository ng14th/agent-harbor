import { marked } from 'marked';
import DOMPurify from 'dompurify';

// Provider output is untrusted, including any embedded HTML or links.
export function renderMarkdown(text) {
  const escape = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const renderer = new marked.Renderer();
  renderer.image = ({ href, text }) => '<img data-image-source="' + escape(href) + '" alt="' + escape(text) + '" loading="lazy">';
  return DOMPurify.sanitize(marked.parse(String(text || ''), { gfm: true, breaks: true, renderer }), {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'del', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'code', 'a', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img'],
    ALLOWED_ATTR: ['href', 'title', 'start', 'align', 'alt', 'loading', 'data-image-source'],
    ALLOW_DATA_ATTR: false,
  });
}

export function conversationTurns(run) {
  const turns = [];
  for (const [index, message] of (run.messages || []).entries()) {
    if (message.kind === 'task') turns.push({ index, question: message.text, at: message.at, exchanges: [], answers: [] });
    else {
      if (!turns.length) turns.push({ index: -1, question: run.prompt || '', exchanges: [], answers: [] });
      const turn = turns.at(-1);
      (['result', 'error'].includes(message.kind) ? turn.answers : turn.exchanges).push({ ...message, index });
    }
  }
  if (run.result && turns.length && !turns.at(-1).answers.length && run.status !== 'running') {
    turns.at(-1).answers.push({ kind: 'result', text: run.result });
  }
  return turns;
}
