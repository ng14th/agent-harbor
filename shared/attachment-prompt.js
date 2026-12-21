export function attachmentPrompt(text, attachments, ui = value => value) {
  const fallback = attachments.some(item => item.source.startsWith('harbor-file:')) ? ui('Hãy xem và phân tích tệp đính kèm.') : ui('Hãy xem và phân tích ảnh đính kèm.');
  return (text.trim() ? text : fallback) + (attachments.length ? '\n\n' + attachments.map(item => {
    if (item.source.startsWith('harbor-file:')) {
      const label = String(item.name).replace(/[\[\]\\]/g, char => '\\' + char);
      return ui('Tệp đính kèm: ') + '[' + label + '](' + item.source + ')' + ui('\nHãy mở tệp tại đường dẫn: ') + JSON.stringify(item.path);
    }
    return ui('![Ảnh đính kèm](') + item.source + ui(')\nHãy mở ảnh tại đường dẫn: ') + JSON.stringify(item.path);
  }).join('\n') : '');
}
