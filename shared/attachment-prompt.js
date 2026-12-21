export function attachmentPrompt(text, attachments, ui = value => value) {
  const fallback = attachments.some(item => item.source.startsWith('harbor-file:')) ? ui('Hãy xem và phân tích tệp đính kèm.')
    : attachments.some(item => item.source.startsWith('harbor-image:')) ? ui('Hãy xem và phân tích ảnh đính kèm.') : ui('Thư mục được đính kèm để tham khảo.');
  return (text.trim() ? text : fallback) + (attachments.length ? '\n\n' + attachments.map(item => {
    if (/^harbor-(file|folder):/.test(item.source)) {
      const label = String(item.name).replace(/[\[\]\\]/g, char => '\\' + char);
      if (item.source.startsWith('harbor-folder:')) return ui('Thư mục đính kèm: ') + '[' + label + '](' + item.source + ')';
      return ui('Tệp đính kèm: ') + '[' + label + '](' + item.source + ')' + ui('\nHãy mở tệp tại đường dẫn: ') + JSON.stringify(item.path);
    }
    return ui('![Ảnh đính kèm](') + item.source + ui(')\nHãy mở ảnh tại đường dẫn: ') + JSON.stringify(item.path);
  }).join('\n') : '');
}
