// Palette names are stable IDs shared by the picker, CSS and preference storage.
export const themePalettes = Object.freeze([
  { id:'deep-slate', name:'Deep Slate', header:'#151c26', frame:'#718397', ink:'#e2e8f0', icon:'<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><path d="M6.5 10h11m-7 0v7.5"/>' },
  { id:'dark-graphite', name:'Dark Graphite', header:'#15181f', frame:'#7b8797', ink:'#e2e8f0', icon:'<path d="m6.5 10 5.5-3 5.5 3-5.5 3-5.5-3Zm0 3.5 5.5 3 5.5-3"/>' },
  { id:'vs-code-dark', name:'VS Code Dark', header:'#181818', frame:'#888888', ink:'#91b9ff', icon:'<path d="m9.5 8-4 4 4 4m5-8 4 4-4 4m-1.1-9-2.8 10"/>' },
  { id:'midnight-navy', name:'Midnight Navy', header:'#0a0e13', frame:'#42566e', ink:'#dce3ed', icon:'<path d="M16.8 14.5A6 6 0 1 1 10 6.8a5.2 5.2 0 0 0 6.8 7.7Z"/><path d="M16 5.7v4.6m-2.3-2.3h4.6"/>' },
  { id:'light', name:'Giao diện sáng', header:'#f4f7fb', frame:'#9aadc4', ink:'#52647a', icon:'<circle cx="12" cy="12" r="3"/><path d="M12 5.8v1.5m0 9.4v1.5M5.8 12h1.5m9.4 0h1.5M7.6 7.6l1.1 1.1m6.6 6.6 1.1 1.1m0-8.8-1.1 1.1m-6.6 6.6-1.1 1.1"/>' },
].map(Object.freeze));

export function themePalette(id) {
  return themePalettes.find(palette => palette.id === id);
}

// Existing light/dark preferences remain authoritative. A separately chosen
// preview palette is only a fallback when no ordinary browser choice exists.
export function resolveThemePalette(saved, preview, prefersLight = false) {
  return themePalette(saved === 'dark' ? 'deep-slate' : saved) ||
    themePalette(preview) || themePalette(prefersLight ? 'light' : 'deep-slate');
}

export function renderThemeIcon(id) {
  const palette = themePalette(id) || themePalettes[0];
  return `<svg class="theme-palette-icon" data-theme-icon="${palette.id}" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="5" fill="${palette.header}" stroke="${palette.frame}"/><g stroke="${palette.ink}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${palette.icon}</g></svg>`;
}
