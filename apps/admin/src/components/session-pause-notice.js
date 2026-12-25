import { ui } from '../app/i18n.js';

const notice = message => `<div class="session-pause-notice" role="status">${ui(message)}</div>`;

export function renderTerminalPauseNotice(status) {
  if (status !== 'hibernated') return '';
  return notice('Đã tạm dừng phiên để giải phóng RAM và tiến trình. Bấm Tiếp tục phiên để mở lại. Shell chỉ khôi phục thư mục, không giữ biến trong bộ nhớ. Phiên bị xóa sau 24 giờ không hoạt động.');
}

export const teamSessionPaused = status => ['paused', 'stopped', 'hibernated'].includes(status);

export function renderTeamPauseNotice({ status, canContinue, preview }) {
  if (!canContinue || preview) return '';
  if (status === 'pausing') return notice('Đang chờ lượt agent hiện tại kết thúc để tạm dừng…');
  if (!teamSessionPaused(status)) return '';
  return notice('Team đã tạm dừng. Bấm Tiếp tục để làm việc tiếp.');
}
