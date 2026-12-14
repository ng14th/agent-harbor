import { ui, locale } from '../../app/i18n.js';

function bytes(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  const unit = value > 0 ? Math.min(4, Math.floor(Math.log(value) / Math.log(1024))) : 0;
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(value / 1024 ** unit) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit];
}

export function renderServerMonitoring(data, esc) {
  const metric = (label, value, detail, note) => {
    const percent = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
    return `<article class="server-metric"><header><h3>${label}</h3><strong>${percent == null ? '—' : new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(percent) + '%'}</strong></header>${percent == null ? '' : `<div class="server-metric-bar${percent >= 90 ? ' is-high' : ''}" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><span style="width:${percent}%"></span></div>`}<p>${detail}</p><small>${note}</small></article>`;
  };
  const capacity = value => Number.isFinite(value?.totalBytes) ? ui`${bytes(value.usedBytes)} / ${bytes(value.totalBytes)} đang dùng` : ui('Chưa có dữ liệu');
  const available = value => Number.isFinite(value?.availableBytes) ? ui`Còn trống ${bytes(value.availableBytes)}` : ui('Không đọc được số liệu trên server này.');
  const memory = data?.memory;
  const details = [
    ['Bộ nhớ ứng dụng', memory?.appBytes], ['RAM cố định (Wired)', memory?.wiredBytes],
    ['RAM nén', memory?.compressedBytes], ['Bộ nhớ đệm', memory?.cachedBytes],
    ['RAM trống', memory?.freeBytes], ['Swap đã dùng', memory?.swapUsedBytes],
  ].filter(([, value]) => Number.isFinite(value) && value >= 0);
  const memoryDetails = details.length ? `<dl class="server-memory-details">${details.map(([label, value]) => `<div><dt>${ui(label)}</dt><dd>${bytes(value)}</dd></div>`).join('')}</dl>` : '';
  const memoryNote = memory?.source === 'macos-vm' ? ui('RAM macOS = tổng RAM − RAM trống − cache có thể thu hồi. Swap nằm trên ổ đĩa; % RAM không phải Memory Pressure.')
    : ['linux-meminfo', 'os-available'].includes(memory?.source) ? ui('RAM đã dùng không gồm bộ nhớ khả dụng theo hệ điều hành. Swap nằm trên ổ đĩa; % RAM không phải Memory Pressure.')
    : ui('RAM đã dùng = tổng RAM − RAM trống do hệ điều hành báo cáo, có thể gồm bộ nhớ đệm.');
  return ui`<section class="server-monitoring" aria-labelledby="server-monitoring-title"><header class="server-monitoring-heading"><div><h2 id="server-monitoring-title">Monitoring server</h2><p>CPU, RAM và ổ đĩa trên máy chủ đang chọn · cập nhật mỗi 10 giây</p></div>${data?.observedAt ? `<time datetime="${esc(new Date(data.observedAt).toISOString())}">${esc(new Date(data.observedAt).toLocaleTimeString(locale()))}</time>` : ''}</header><div class="server-monitoring-grid">${metric('CPU', data?.cpu?.usedPercent, data?.cpu?.cores ? ui`${data.cpu.cores} luồng CPU` : ui('Chưa có dữ liệu'), esc(data?.cpu?.model || ui('Không đọc được số liệu trên server này.')))}${metric('RAM', data?.memory?.usedPercent, capacity(memory), Number.isFinite(memory?.availableBytes) ? ui`Khả dụng ${bytes(memory.availableBytes)}` : available(memory))}${metric('Disk', data?.disk?.usedPercent, capacity(data?.disk), available(data?.disk))}</div>${memoryDetails}<p class="server-monitoring-note">${ui('Ổ đĩa chứa thư mục làm việc mặc định: ')}<code>${esc(data?.disk?.path || '—')}</code></p><p class="server-monitoring-note">${memoryNote}</p></section>`;
}
