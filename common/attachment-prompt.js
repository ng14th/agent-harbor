export function attachmentLink({ source, name }) {
  const label = String(name).replace(/[\r\n]+/g, ' ').replace(/[\[\]\\*_`]/g, char => '\\' + char);
  const locator = source.startsWith('harbor-file:')
    ? ' "Use the link ID in the inputs directory beside $HARBOR_SESSION_OUTPUT and open the file in its data directory."'
    : source.startsWith('output:') ? ' "Read this file relative to $HARBOR_SESSION_OUTPUT."' : '';
  return '[' + label + '](' + source + locator + ')';
}

export function attachmentPrompt(text, attachments, ui = value => value) {
  const fallback = attachments.some(item => item.source.startsWith('harbor-file:')) ? ui('Hãy xem và phân tích tệp đính kèm.')
    : attachments.some(item => item.source.startsWith('harbor-image:')) ? ui('Hãy xem và phân tích ảnh đính kèm.') : ui('Thư mục được đính kèm để tham khảo.');
  return (text.trim() ? text : fallback) + (attachments.length ? '\n\n' + attachments.map(attachmentLink).join('\n') : '');
}
