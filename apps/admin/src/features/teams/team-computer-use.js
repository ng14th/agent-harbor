import { ui } from '../../app/i18n.js';

const statusText = {
  unsupported: 'Chưa hỗ trợ thiết lập Computer Use cho loại agent hoặc hệ điều hành này.',
  desktop_missing: 'Máy chủ chưa có ChatGPT Desktop.',
  desktop_setup: 'Cần bật Computer Use trong ChatGPT Desktop trên máy chủ.',
  profile_invalid: 'Không đọc được cấu hình profile agent. Kiểm tra lại trong Tài khoản agents.',
  profile_runtime_missing: 'Profile này chưa có runtime chính thức. Bật Computer Use trên Desktop trước khi tạo agent riêng.',
  profile_plugin_missing: 'Profile cần cài plugin Computer Use.',
  configured: 'Đã có runtime và plugin trong profile. Quyền hệ điều hành và thao tác thực tế chưa được kiểm tra.',
};

export function computerUseGuideMarkup(icon) {
  return ui`<section class="computer-use-guide"><p class="dialog-description">Thiết lập trên máy đang chạy agent, không phải máy đang mở website. Harbor chỉ chuẩn bị plugin; Admin trực tiếp duyệt quyền điều khiển.</p>
  <div class="agent-info-card"><h3>${icon('info',18)}Trạng thái thiết lập</h3><p data-computer-use-status role="status">Đang kiểm tra…</p><ul class="computer-use-checks">
  <li>ChatGPT Desktop <strong data-cua-desktop>—</strong></li>
  <li>Computer Use trên Desktop <strong data-cua-host>—</strong></li>
  <li>Runtime trong profile agent <strong data-cua-runtime>—</strong></li>
  <li>Plugin trong profile agent <strong data-cua-plugin>—</strong></li>
  <li>Quyền điều khiển ứng dụng <strong>Kiểm tra khi sử dụng</strong></li></ul>  <div class="computer-use-guide-actions"><button type="button" class="secondary" data-computer-use-refresh>${icon('activity',16)}Kiểm tra lại</button><button type="button" class="primary" data-computer-use-prepare hidden>Chuẩn bị plugin</button></div></div>
  <section class="agent-info-card"><h3>${icon('shield',18)}Cấp quyền trên máy chủ</h3><ol class="computer-use-steps">
  <li>Nếu chưa có, <a href="https://chatgpt.com/download" target="_blank" rel="noopener noreferrer">tải ChatGPT Desktop chính thức</a> và cài trên máy chủ.</li>
  <li>Trong ChatGPT Desktop, mở <strong>Settings → Computer use → Any App</strong>. Chọn Install hoặc bật tính năng theo hướng dẫn hiển thị.</li>
  <li>Trên Mac, mở <strong>System Settings → Privacy &amp; Security</strong>. Cho phép Codex Computer Use dùng Screen Recording và Accessibility khi hệ thống hỏi. Chỉ Admin có quyền duyệt.</li>
  <li>Quay lại Harbor, bấm <strong>Kiểm tra lại</strong>, sau đó chuẩn bị plugin nếu cần. Dừng các phiên sử dụng agent trước khi cài; mở lại phiên để nạp plugin.</li>
  <li>Gửi yêu cầu dùng Computer Use với một ứng dụng cụ thể. Duyệt yêu cầu truy cập của ứng dụng nếu runtime hiển thị; việc cài plugin không đồng nghĩa đã cấp quyền.</li></ol>
  <a href="https://learn.chatgpt.com/docs/computer-use" target="_blank" rel="noopener noreferrer">Hướng dẫn chính thức của OpenAI</a></section>
  <p class="directory-help">Nếu profile được tạo trước khi Desktop bật Computer Use và thiếu runtime, tạo agent riêng từ tài khoản đã cấu hình hoặc thiết lập runtime chính thức cho profile đó. Harbor không sao chép quyền, token hay phiên đăng nhập.</p>
</section>`;
}

export function bindComputerUseGuide(form, { api, endpoint }) {
  const status = form.querySelector('[data-computer-use-status]');
  const refresh = form.querySelector('[data-computer-use-refresh]');
  const prepare = form.querySelector('[data-computer-use-prepare]');
  let busy = false;
  function apply(value) {
    status.textContent = ui(statusText[value.state] || 'Không xác định được trạng thái Computer Use.');
    for (const [key, selector] of [['desktopInstalled', 'desktop'], ['desktopSetup', 'host'], ['profileRuntime', 'runtime'], ['pluginInstalled', 'plugin']]) {
      form.querySelector('[data-cua-' + selector + ']').textContent = value.supported ? ui(value[key] ? 'Đã có' : 'Chưa có') : '—';
    }
    prepare.hidden = !value.canPrepare;
  }
  async function run(install = false) {
    if (busy || !form.isConnected) return;
    busy = true; refresh.disabled = prepare.disabled = true;
    status.textContent = ui(install ? 'Đang chuẩn bị plugin…' : 'Đang kiểm tra…');
    try {
      const result = await api(endpoint, install ? { method: 'POST', body: JSON.stringify({ confirmed: true }) } : undefined);
      if (form.isConnected) apply(result);
    } catch (error) { if (form.isConnected) status.textContent = error.message; }
    finally { busy = false; if (form.isConnected) refresh.disabled = prepare.disabled = false; }
  }
  refresh.onclick = () => run();
  prepare.onclick = () => run(true);
  void run();
}
