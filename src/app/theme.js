import { ui } from './i18n.js';
const darkTerminal = { foreground: '#ececec', cursor: '#6fe2bd', selectionBackground: '#30483f', black: '#1c2330', red: '#ef8c8c', green: '#6fe2bd', yellow: '#e8c58b', blue: '#91b9ff', magenta: '#c2a7e7', cyan: '#80d4d8', white: '#d4dbe5' };
const lightTerminal = { foreground: '#243247', cursor: '#087858', selectionBackground: '#cce8dd', black: '#243247', red: '#991b1b', green: '#166534', yellow: '#854d0e', blue: '#1e40af', magenta: '#86198f', cyan: '#155e75', white: '#475569', brightBlack: '#475569', brightRed: '#991b1b', brightGreen: '#166534', brightYellow: '#854d0e', brightBlue: '#1e40af', brightMagenta: '#86198f', brightCyan: '#155e75', brightWhite: '#243247' };
export function terminalTheme() {
  const root = document.documentElement;
  const palette = root.dataset.theme === 'light' ? lightTerminal : darkTerminal;
  return { ...palette, background: getComputedStyle(root).getPropertyValue('--session-surface').trim() };
}
export function createThemeToggle(onChange) {
  let saved;
  try { saved = localStorage.getItem('theme'); } catch {}
  let theme = ['light', 'dark'].includes(saved) ? saved : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'secondary theme-toggle';
  function apply() {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#f4f7fb' : '#0c1016';
    const shape = theme === 'light' ? '<path d="M20.9 13a9 9 0 0 1-9.9-9.9A9 9 0 1 0 20.9 13Z"/>' : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
    button.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
    button.setAttribute('aria-label', theme === 'light' ? ui('Chuyển sang giao diện tối') : ui('Chuyển sang giao diện sáng'));
    button.title = theme === 'light' ? ui('Chuyển sang giao diện tối') : ui('Chuyển sang giao diện sáng');
    button.setAttribute('aria-pressed', String(theme === 'light'));
    onChange();
  }
  button.onclick = () => {
    theme = theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem('theme', theme); } catch {}
    apply();
  };
  apply();
  return button;
}
