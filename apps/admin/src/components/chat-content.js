import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { isDocumentLink } from '../../../../common/document-links.js';
import { sessionMediaSource } from '../../../../common/session-media-links.js';

// Provider output is untrusted, including any embedded HTML or links.
export function renderMarkdown(text, mediaScope) {
  const escape = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const renderer = new marked.Renderer();
  const link = renderer.link;
  renderer.link = function(token) {
    if (mediaScope && sessionMediaSource(token.href, mediaScope)) {
      return '<a href="#session-media" data-media-source="' + escape(encodeURIComponent(token.href)) + '">' + this.parser.parseInline(token.tokens) + '</a>';
    }
    if (!isDocumentLink(token.href)) return link.call(this, token);
    return '<a href="#workspace-document" data-document-source="' + escape(token.href) + '">' + this.parser.parseInline(token.tokens) + '</a>';
  };
  renderer.image = ({ href, text }) => '<img data-image-source="' + escape(href) + '" alt="' + escape(text) + '" loading="lazy">';
  return DOMPurify.sanitize(marked.parse(String(text || ''), { gfm: true, breaks: true, renderer }), {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'del', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'code', 'a', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img'],
    ALLOWED_ATTR: ['href', 'title', 'start', 'align', 'alt', 'loading', 'data-image-source', 'data-document-source', 'data-media-source'],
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
      (['result', 'leader_result', 'error'].includes(message.kind) ? turn.answers : turn.exchanges).push({ ...message, index });
    }
  }
  if (run.result && run.status !== 'running' && !turns.at(-1)?.answers.some(message => !message.target)) {
    const kind = run.resultVerification === 'leader-unverified' ? 'leader_result' : 'result';
    if (!turns.length && kind === 'leader_result') turns.push({ index: -1, question: run.prompt || null, exchanges: [], answers: [] });
    turns.at(-1)?.answers.push({ kind, text: run.result });
  }
  return turns;
}
