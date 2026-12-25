import { ui } from './i18n.js';
import { themePalettes, themePalette, resolveThemePalette } from './theme-palettes.js';
const darkTerminal = { foreground: '#ececec', cursor: '#6fe2bd', selectionBackground: '#30483f', black: '#1c2330', red: '#ef8c8c', green: '#6fe2bd', yellow: '#e8c58b', blue: '#91b9ff', magenta: '#c2a7e7', cyan: '#80d4d8', white: '#d4dbe5' };
const lightTerminal = { foreground: '#243247', cursor: '#087858', selectionBackground: '#cce8dd', black: '#243247', red: '#991b1b', green: '#166534', yellow: '#854d0e', blue: '#1e40af', magenta: '#86198f', cyan: '#155e75', white: '#475569', brightBlack: '#475569', brightRed: '#991b1b', brightGreen: '#166534', brightYellow: '#854d0e', brightBlue: '#1e40af', brightMagenta: '#86198f', brightCyan: '#155e75', brightWhite: '#243247' };
export function terminalTheme() {
  const root = document.documentElement;
  const palette = root.dataset.theme === 'light' ? lightTerminal : darkTerminal;
  return { ...palette, background: getComputedStyle(root).getPropertyValue('--session-surface').trim() };
}
export function createThemeToggle(onChange) {
  let saved, preview;
  try { saved=localStorage.getItem('theme'); preview=localStorage.getItem('harbor-local-preview-theme'); } catch {}
  let palette=resolveThemePalette(saved,preview,matchMedia('(prefers-color-scheme: light)').matches);
  const control=document.createElement('span');
  control.className='theme-toggle theme-control';
  const select=document.createElement('select');
  select.className='theme-select'; select.dataset.optionIcon='theme';
  select.setAttribute('aria-label',ui('Chọn giao diện'));
  select.replaceChildren(...themePalettes.map(choice=>{
    const option=document.createElement('option');
    option.value=choice.id;option.textContent=ui(choice.name);return option;
  }));
  select.value=palette.id;
  control.append(select);
  function apply() {
    const root=document.documentElement;
    root.dataset.theme=palette.id==='light'?'light':'dark';
    root.dataset.themePalette=palette.id;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content',root.dataset.theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',palette.header);
    select.title=ui('Chọn giao diện')+' · '+ui(palette.name);
    onChange?.();
  }
  function persist() { try { localStorage.setItem('theme',palette.id); } catch {} }
  // Migrate chosen legacy and preview preferences; do not freeze an unsaved
  // system-default preference until the person actually chooses a theme.
  if(saved==='dark'||!themePalette(saved)&&themePalette(preview))persist();
  select.onchange=()=>{
    const next=themePalette(select.value);
    if(!next){select.value=palette.id;return;}
    if(next.id===palette.id)return;
    palette=next;persist();apply();
  };
  apply();
  return control;
}
