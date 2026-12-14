import { ui } from '../app/i18n.js';

let owner;
const microphone = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></svg>';
const stopIcon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
const errors = {
  'not-allowed': 'Chưa được cấp quyền micro. Cho phép micro trong trình duyệt rồi thử lại.',
  'service-not-allowed': 'Trình duyệt chưa cho phép nhận dạng giọng nói.',
  'audio-capture': 'Không tìm thấy micro. Kiểm tra kết nối và quyền micro của thiết bị.',
  'no-speech': 'Chưa nghe rõ giọng nói. Bấm micro để thử lại.',
  network: 'Không kết nối được dịch vụ nhận dạng giọng nói. Kiểm tra mạng rồi thử lại.',
  'language-not-supported': 'Dịch vụ nhận dạng chưa hỗ trợ ngôn ngữ này.',
};

function storedLanguage(fallback) {
  try {
    const value = globalThis.localStorage?.getItem('voice-language');
    if (value === 'vi-VN' || value === 'en-US') return value;
  } catch {}
  return fallback;
}

export function createVoiceInput(getScope) {
  const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  const unavailable = globalThis.isSecureContext === false ? ui('Voice cần HTTPS hoặc localhost để sử dụng micro.') : !Recognition ? ui('Trình duyệt này chưa hỗ trợ nhập giọng nói. Bạn vẫn có thể gõ hoặc dùng micro trên bàn phím thiết bị.') : '';
  let mounted, scope, active, message = '', disposed = false, language = 'vi-VN', menuOpen = false;
  function render() {
    if (!mounted) return;
    const { input, button, status } = mounted;
    const label = active ? ui('Dừng nhập giọng nói') : ui('Nhập bằng giọng nói');
    button.innerHTML = active ? stopIcon : microphone;
    button.setAttribute('aria-label', label); button.setAttribute('aria-pressed', String(Boolean(active)));
    button.title = unavailable || label + ' · ' + ui('Giọng nói do trình duyệt xử lý; có thể cần mạng.');
    button.disabled = Boolean(unavailable || !getScope() || input.disabled || input.readOnly || active?.stopping);
    if (mounted.menu) {
      mounted.menu.hidden = !menuOpen;
      button.setAttribute('aria-expanded', String(menuOpen));
      for (const choice of mounted.choices) { choice.setAttribute('aria-checked', String(choice.dataset.voiceLanguage === language)); choice.disabled = button.disabled; }
    }
    if (status) status.textContent = unavailable || message;
  }
  function clear() {
    const run = active; active = null;
    if (owner === controller) owner = null;
    if (run) run.recognition.onstart = run.recognition.onresult = run.recognition.onerror = run.recognition.onend = null;
    return run;
  }
  function stop() {
    menuOpen = false;
    const run = clear(); message = '';
    if (run) { try { run.recognition.abort(); } catch {} }
    render();
  }
  function current(run) {
    return active === run && run.scope === getScope() && mounted?.input.isConnected !== false && !mounted?.input.disabled && !mounted?.input.readOnly;
  }
  function insert(transcript) {
    const input = mounted.input, start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
    const before = input.value.slice(0, start), after = input.value.slice(end);
    const text = transcript.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
    if (!text) return false;
    let addition = (before && !/\s$/.test(before) && !/^[,.;:!?]/.test(text) ? ' ' : '') + text + (after && !/^[\s,.;:!?]/.test(after) ? ' ' : '');
    const limit = input.maxLength >= 0 ? input.maxLength : Infinity;
    const truncated = before.length + addition.length + after.length > limit;
    addition = addition.slice(0, Math.max(0, limit - before.length - after.length));
    if (/[\uD800-\uDBFF]$/.test(addition)) addition = addition.slice(0, -1);
    if (addition) {
      input.value = before + addition + after;
      input.setSelectionRange?.(before.length + addition.length, before.length + addition.length);
      input.oninput?.();
    }
    return truncated;
  }
  function toggle() {
    if (active) {
      active.stopping = true; message = ui('Đang hoàn tất nhận dạng…'); render();
      try { active.recognition.stop(); } catch { stop(); }
      return;
    }
    update();
    if (disposed || unavailable || !mounted || mounted.button.disabled) return;
    if (mounted.menu) {
      menuOpen = !menuOpen; render();
      if (menuOpen) mounted.choices.find(choice => choice.dataset.voiceLanguage === language)?.focus();
      return;
    }
    start();
  }
  function start() {
    menuOpen = false; update();
    if (disposed || unavailable || active || !mounted || mounted.button.disabled) return;
    owner?.stop();
    let recognition;
    try { recognition = new Recognition(); } catch { message = ui('Không khởi động được nhận dạng giọng nói. Thử lại hoặc dùng micro trên bàn phím thiết bị.'); render(); return; }
    recognition.lang = language; recognition.continuous = true; recognition.interimResults = true; recognition.maxAlternatives = 1;
    const run = { recognition, scope: getScope(), committed: 0, heard: false, stopping: false };
    active = run; owner = controller; message = ui('Đang mở micro…'); render();
    recognition.onstart = () => {
      if (!current(run)) { if (active === run) stop(); return; }
      message = ui('Đang nghe… Bấm micro để dừng.'); render();
    };
    recognition.onresult = event => {
      if (!current(run)) { if (active === run) stop(); return; }
      for (let index = run.committed; index < event.results.length; index++) {
        const result = event.results[index];
        if (!result.isFinal) break;
        run.committed = index + 1; run.heard ||= Boolean(result[0]?.transcript?.trim());
        if (insert(result[0]?.transcript || '')) { stop(); message = ui('Đã đạt giới hạn ký tự của ô nhập.'); render(); return; }
      }
      const interim = Array.from(event.results).filter(result => !result.isFinal).map(result => result[0]?.transcript || '').join(' ').trim();
      message = interim ? ui`Đang nghe: ${interim}` : ui('Đang nghe… Bấm micro để dừng.'); render();
    };
    recognition.onerror = event => {
      if (active !== run) return;
      stop(); message = event.error === 'aborted' ? '' : ui(errors[event.error] || 'Không nhận dạng được giọng nói. Bấm micro để thử lại.'); render();
    };
    recognition.onend = () => {
      if (active !== run) return;
      if (!current(run)) { stop(); return; }
      clear(); message = ui(run.heard ? 'Đã nhập giọng nói. Kiểm tra nội dung rồi bấm Gửi.' : 'Chưa nghe rõ giọng nói. Bấm micro để thử lại.'); render();
      if (run.heard) mounted.input.focus?.({ preventScroll: true });
    };
    try { recognition.start(); }
    catch { stop(); message = ui('Không khởi động được nhận dạng giọng nói. Thử lại hoặc dùng micro trên bàn phím thiết bị.'); render(); }
  }
  function update() {
    const next = getScope();
    if (next !== scope) { stop(); scope = next; }
    if (active && !current(active)) stop();
    if (!active) language = storedLanguage(language);
    render();
  }
  const hidden = () => { if (globalThis.document?.hidden) stop(); };
  function closeMenu() { if (menuOpen) { menuOpen = false; render(); } }
  const outside = event => {
    if (menuOpen && event.target !== mounted.button && !mounted.button.contains?.(event.target) && !mounted.menu.contains(event.target)) closeMenu();
  };
  function unbind() {
    if (!mounted) return;
    mounted.button.onclick = null;
    if (mounted.menu) mounted.menu.onkeydown = null;
    for (const choice of mounted.choices) choice.onclick = null;
  }
  globalThis.document?.addEventListener?.('visibilitychange', hidden);
  globalThis.document?.addEventListener?.('pointerdown', outside);
  globalThis.addEventListener?.('pagehide', stop);
  const controller = {
    get active() { return Boolean(active); }, stop, update,
    bind(input, button, status, menu) {
      if (!input || !button) return;
      unbind();
      mounted = { input, button, status, menu, choices: [...(menu?.querySelectorAll('[data-voice-language]') || [])] }; button.onclick = toggle;
      for (const choice of mounted.choices) choice.onclick = () => {
        if (mounted?.menu !== menu) return;
        owner?.stop(); language = choice.dataset.voiceLanguage;
        try { globalThis.localStorage?.setItem('voice-language', language); } catch {}
        start(); button.focus?.({ preventScroll: true });
      };
      if (menu) menu.onkeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); closeMenu(); button.focus?.(); }
        else if (event.key === 'Tab') closeMenu();
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const choices = mounted.choices, index = choices.indexOf(event.target);
          choices[(index + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length]?.focus();
        }
      };
      update();
    },
    dispose() { stop(); disposed = true; unbind(); mounted = null; globalThis.document?.removeEventListener?.('visibilitychange', hidden); globalThis.document?.removeEventListener?.('pointerdown', outside); globalThis.removeEventListener?.('pagehide', stop); },
  };
  return controller;
}
