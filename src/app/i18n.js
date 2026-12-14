import { english } from '../locales/en.js';

let language = 'en';
try { const saved = globalThis.localStorage?.getItem('language'); if (saved === 'vi') language = saved; } catch {}
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phrases = Object.keys(english).filter(key => key !== english[key]).sort((a, b) => b.length - a.length);
const pattern = new RegExp(phrases.map(escapePattern).join('|'), 'g');
const translateStatic = value => language === 'en' ? String(value).replace(pattern, source => english[source]) : String(value);
if (globalThis.document?.documentElement) document.documentElement.lang = language;

// Translate source-authored pieces before interpolation. User data never enters the catalog lookup.
export function ui(source, ...values) {
  if (Array.isArray(source) && Object.hasOwn(source, 'raw')) {
    const key = source.reduce((result, part, index) => result + part + (index < values.length ? `{${index}}` : ''), '');
    if (language === 'en' && Object.hasOwn(english, key)) return english[key].replace(/\{(\d+)\}/g, (_match, index) => values[Number(index)]);
    return source.reduce((result, part, index) => result + translateStatic(part) + (index < values.length ? values[index] : ''), '');
  }
  return translateStatic(source);
}

export const getLanguage = () => language;
export const locale = () => language === 'vi' ? 'vi-VN' : 'en-US';
export function setLanguage(value) {
  language = value === 'vi' ? 'vi' : 'en';
  try { globalThis.localStorage?.setItem('language', language); } catch {}
  if (globalThis.document?.documentElement) document.documentElement.lang = language;
  return language;
}

export function createLanguageSelect(onChange) {
  const select = document.createElement('select');
  select.className = 'language-select'; select.setAttribute('aria-label', ui('Ngôn ngữ'));
  select.innerHTML = '<option value="en">English</option><option value="vi">Tiếng Việt</option>';
  select.value = language;
  select.onchange = async () => {
    if (select.disabled) return;
    const previous = language;
    setLanguage(select.value); select.disabled = true;
    try { await onChange?.(previous); } finally { select.disabled = false; }
  };
  return select;
}

export function localizeError(value) {
  return language === 'en' && Object.hasOwn(english, value) ? english[value] : value;
}

export function usageSource(value) {
  return ['Quota trực tiếp từ Codex API', 'Log Codex CLI trên Mac', 'Nhập tay'].includes(value) ? ui(value) : value;
}

export function quotaLabel(value) {
  if (language !== 'en') return value;
  if (['5 giờ', '7 ngày'].includes(value)) return ui(value);
  return /^\d+ phút$/.test(value) ? value.replace('phút', 'minutes') : value;
}

export function localizeMetadata(value) {
  if (Array.isArray(value)) return value.map(localizeMetadata);
  if (!value || typeof value !== 'object') return value;
  if (value.system && /^mac-(codex|claude|gemini)$/.test(value.id)) value.name = ui(value.name === 'Mặc định trên Mac' ? 'Mặc định trên Mac' : 'Mặc định trên máy chủ');
  if (value.id === 'local' && value.type === 'local') value.name = value.name.replace(/ - gốc$/, ui(' - gốc'));
  return value;
}
