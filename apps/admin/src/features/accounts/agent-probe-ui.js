import {ui,locale} from '../../app/i18n.js';

export function agentProbeMessage(probe) {
  if(!probe)return '';
  const duration=Number.isFinite(probe.latencyMs)?' · '+new Intl.NumberFormat(locale(),{maximumFractionDigits:1,style:'unit',unit:'second',unitDisplay:'short'}).format(probe.latencyMs/1000):'';
  if(probe.status==='responded')return ui(probe.verified?'Agent phản hồi OK':'Agent có phản hồi, khác mã kiểm tra')+duration;
  const labels={timeout:'Agent không phản hồi trong thời gian giới hạn',cancelled:'Đã hủy kiểm tra',quota:'Agent bị giới hạn quota',auth:'Lỗi xác thực agent',model:'Model không khả dụng',unavailable:'CLI chưa sẵn sàng',empty:'Phản hồi trống',failed:'Agent không phản hồi thành công'};
  return ui(labels[probe.reason]||labels.failed)+duration;
}
export function agentProbeStatus(probe,esc) {
  if(!probe)return '';
  const tone=probe.status==='responded'?(probe.verified?'complete':'warning'):'error';
  return `<span class="agent-probe-status" data-probe-tone="${tone}" title="${esc(agentProbeMessage(probe))}">${esc(agentProbeMessage(probe))}</span>`;
}
