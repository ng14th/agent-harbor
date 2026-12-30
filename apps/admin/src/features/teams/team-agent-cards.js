import { agentProbeStatus } from '../accounts/agent-probe-ui.js';
import { ui } from '../../app/i18n.js';
import { renderAgentAccessChoices } from '../../components/agent-access.js';
import { renderAgentMarkdownImport, bindAgentMarkdownImport } from './agent-markdown-import.js';
import { agentMarkdownMaxBytes, decodeAgentMarkdown } from '../../../../../common/agent-markdown.js';

export function renderTeamAgentPaths(value, { esc, id, label }) {
  const paths=[...new Set((Array.isArray(value)?value:[value]).filter(path=>typeof path==='string'&&path.trim()))];
  if(!paths.length)return ui('Chưa cấu hình');
  if(paths.length<=2)return paths.map(path=>`<span class="team-agent-path-inline" title="${esc(path)}">${esc(path)}</span>`).join('');
  return `<div class="team-agent-path-group"><button type="button" class="team-agent-path-count" aria-expanded="false" aria-controls="${esc(id)}" aria-label="${esc(label)}: ${paths.length} ${ui('mục')}"><span>${paths.length} ${ui('mục')}</span><span aria-hidden="true">⌄</span></button><div class="team-agent-path-popover" id="${esc(id)}" role="region" aria-label="${esc(label)}"><ul>${paths.map(path=>`<li>${esc(path)}</li>`).join('')}</ul></div></div>`;
}

export function bindTeamAgentPathLists(root) {
  const buttons=[...root.querySelectorAll('.team-agent-path-count')];
  const close=except=>buttons.forEach(button=>{if(button!==except)button.setAttribute('aria-expanded','false');});
  for(const button of buttons){
    const group=button.parentElement;
    const place=()=>{
      if(innerWidth<=820)return;
      const rect=group.getBoundingClientRect(), width=Math.min(320,innerWidth*.7);
      group.style.setProperty('--team-path-shift',Math.min(0,innerWidth-12-rect.left-width)+'px');
      group.dataset.pathUp=String(innerHeight-rect.bottom<230 && rect.top>innerHeight-rect.bottom);
    };
    group.onpointerenter=place;
    button.onfocus=place;
    button.onclick=()=>{place();const opened=button.getAttribute('aria-expanded')==='true';close(button);button.setAttribute('aria-expanded',String(!opened));};
    button.onkeydown=event=>{if(event.key==='Escape'){button.setAttribute('aria-expanded','false');button.blur();}};
    button.onblur=()=>button.setAttribute('aria-expanded','false');
  }
}

// Reuse the existing team-member workflow; this tile is a visual shortcut.
export function renderTeamAddAgentCard(team, { icon }) {
  if (!team || !(team.profileLibrary || team.legacy) && (team.members || []).length >= 10) return '';
  return ui`<button type="button" class="team-agent-add-card" data-add-team-agent><span class="team-agent-add-icon">${icon('users',24)}</span><strong>Thêm agents</strong><span class="team-agent-add-description">Thêm tài khoản agent vào team</span><span class="team-agent-add-cta">${icon('plus',16)}Thêm agents</span></button>`;
}

export function renderTeamAgentCard(agent, { esc, icon, badge, leaderId, leaderSaving, skillsPaths, providerNames, sharedFields, probe, probeBusy = false }) {
  const leader = agent.id === leaderId;
  const provider = providerNames[agent.provider] || 'Codex';
  const pathOptions=(kind,label)=>({esc,id:'team-agent-path-'+agent.id+'-'+kind,label:ui(label)});
  const shared=renderTeamAgentPaths(skillsPaths,pathOptions('shared','Rules/skills chung'));
  const personal=renderTeamAgentPaths(agent.personalSkillsPaths,pathOptions('personal','Rules/skills riêng'));
  const providerPaths=renderTeamAgentPaths(agent[sharedFields[agent.provider]],pathOptions('provider',provider+' dùng chung'));
  const path = esc(agent.path);
  const id = esc(agent.id);
  const probeTone=probeBusy?'processing':!probe?'neutral':probe.status==='responded'?(probe.verified?'complete':'warning'):'error';
  return ui`<article class="account-card agent-folder team-agent-card" data-agent-folder-id="${id}">
    <header class="agent-folder-heading"><div class="agent-pick">${badge(agent.provider)}<div class="team-agent-identity"><div class="team-agent-name-row"><strong title="${esc(agent.name)}">${esc(agent.name)}</strong><button type="button" class="icon-button team-agent-probe" data-team-agent-probe="${id}" data-probe-tone="${probeTone}" aria-busy="${probeBusy}" title="${esc(ui('Kiểm tra phản hồi agent'))}" aria-label="${esc(ui('Kiểm tra phản hồi agent')+': '+agent.name)}" ${probeBusy||agent.metadataPending?'disabled':''}>${icon('activity',16)}</button></div><span>${esc(provider)}${agent.connectionMode === 'api' ? ui(' · API trực tiếp') : ' · CLI'}</span>${agentProbeStatus(probe,esc)}</div></div>
      <button type="button" class="session-leader-toggle team-leader-toggle" role="switch" data-team-leader="${id}" aria-label="Leader: ${esc(agent.name)}" aria-checked="${leader}" ${leaderSaving ? 'disabled' : ''}><span>Leader</span><span class="session-leader-switch" aria-hidden="true"></span></button>
    </header>
    <div class="agent-folder-info"><p class="team-agent-path" title="${path}">${icon('folder',17)}<span>${path}</span></p>
      <div class="team-agent-metadata"><dl class="team-agent-account-metadata"><dt>${icon('account',15)}<span>Tài khoản</span></dt><dd>${esc(agent.accountName)}</dd>
        <dt>${icon('model',15)}<span>Model</span></dt><dd><span class="team-agent-model" title="${esc(agent.model)}">${esc(agent.model)}</span></dd>
        <dt>${icon('effort',15)}<span>Effort</span></dt><dd><span class="team-agent-effort">${esc(agent.effort || ui('Mặc định'))}</span></dd></dl>
        <dl class="team-agent-resource-metadata"><dt>${icon('tag',15)}<span>Rules/skills riêng</span></dt><dd>${personal}</dd>
        <dt>${icon('layers',15)}<span>Rules/skills chung</span></dt><dd>${shared}</dd>
        <dt>${icon('folder',15)}<span>${esc(provider)} dùng chung</span></dt><dd>${providerPaths}</dd></dl></div>
      ${agent.sharedProfile ? ui`<p class="directory-help">Antigravity dùng hồ sơ gốc; model/effort đồng bộ giữa Tài khoản và Team. Hồ sơ chỉ thuộc team này đến khi được gỡ.<br><code>${esc(agent.profilePath)}</code></p>` : ''}
      ${agent.metadataPending ? ui('<p class="directory-help">Chưa có cấu hình của web; sẽ tạo khi bạn lưu chỉnh sửa.</p>') : ''}
    </div>
    <div class="agent-folder-controls"><span class="agent-info-heading">${icon('info',16)}Thông tin</span>
      <button type="button" class="secondary agent-edit-button" data-edit-agent="${id}">${icon('info',16)}<span>Thông tin agent</span></button>
      ${agent.provider === 'codex' && agent.connectionMode !== 'api' && !agent.metadataPending ? ui`<button type="button" class="secondary agent-edit-button" data-computer-use-agent="${id}">${icon('shield',16)}<span>Computer Use</span></button>` : ''}
      <button type="button" class="secondary agent-edit-button" data-edit-agent-skills="${id}">${icon('layers',16)}<span>Danh sách rules/skills</span></button>
      <button type="button" class="secondary danger-text" data-remove-team-agent="${id}">${icon('trash',16)}<span>Gỡ khỏi team</span></button>
      <div class="agent-access-select"><span class="agent-access-heading">${icon('shield',16)}Quyền</span>${renderAgentAccessChoices({ mode: agent.accessMode, name: 'agent-access-' + agent.id, agentId: agent.id, locked: leader, label: ui('Quyền thực thi') + ': ' + agent.name }, esc)}</div>
    </div>
    <footer class="team-agent-readme">
      <button type="button" class="team-agent-readme-open" data-agent-readme="${id}" aria-label="Xem toàn màn hình Agent.md / README: ${esc(agent.name)}">${icon('message',17)}<span><strong>Agent.md / README</strong><small>Vai trò · Xem toàn màn hình</small></span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>

    </footer>
  </article>`;
}

/** Open the existing agent.md as a fullscreen draft. Imports only replace the
 * draft; the scoped, revision-checked update occurs after explicit save. */
export function openTeamAgentMarkdown(agent, { esc, icon, api, openDialog, endpoint, save, renderMarkdown, initialMode = 'preview' }) {
  let importer;
  const instructions = agent.instructions || '';
  openDialog('Agent.md / README · ' + esc(agent.name), ui`
    <section class="team-agent-md-editor">
      <div class="team-agent-md-top"><p class="directory-help team-agent-md-path">${icon('folder',15)}<span>${esc(agent.path)}/agent.md</span></p>
        <div class="team-agent-md-modes" role="group" aria-label="Agent.md"><button type="button" class="secondary" data-md-mode="preview" aria-pressed="true">Xem trước</button><button type="button" class="secondary" data-md-mode="edit" aria-pressed="false">Chỉnh sửa</button></div>
      </div>
      ${renderAgentMarkdownImport(icon)}
      <div data-md-preview class="team-agent-md-preview chat-markdown" tabindex="0" aria-label="Nội dung agent.md"></div>
      <textarea name="instructions" id="agent-instructions" class="team-agent-md-draft" aria-label="Nội dung agent.md" maxlength="${agentMarkdownMaxBytes}" spellcheck="false" hidden></textarea>
      <p class="directory-help team-agent-md-length" data-md-length aria-live="polite"></p>
    </section>`, ui('Lưu thay đổi'), async (fields, onProgress) => {
    // Validate byte length, UTF-8 and nonempty content before touching saved profile.
    const next = decodeAgentMarkdown(new TextEncoder().encode(fields.instructions || ''));
    await save(next, onProgress);
  }, { progress: true, canSubmit: fields => !importer?.busy && typeof fields.instructions === 'string' && fields.instructions.trim() && fields.instructions !== instructions && new TextEncoder().encode(fields.instructions).byteLength <= agentMarkdownMaxBytes });
  const form = document.querySelector('#dialog-form');
  const editor = form.querySelector('#agent-instructions');
  const preview = form.querySelector('[data-md-preview]');
  const length = form.querySelector('[data-md-length]');
  const modes = [...form.querySelectorAll('[data-md-mode]')];
  editor.value = instructions;
  const refresh = () => {
    length.textContent = `${new TextEncoder().encode(editor.value).byteLength.toLocaleString()} / 65,536 B · UTF-8`;
    if (!preview.hidden) preview.innerHTML = renderMarkdown(editor.value);
  };
  const mode = (value, focus = false) => {
    const editing = value === 'edit';
    editor.hidden = !editing; preview.hidden = editing;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mdMode === value));
    refresh(); if (focus) (editing ? editor : preview).focus({ preventScroll: true });
  };
  modes.forEach(button => { button.onclick = () => mode(button.dataset.mdMode, true); });
  editor.addEventListener('input', refresh);
  importer = bindAgentMarkdownImport(form, { api, endpoint, initialPath: agent.path });
  const device = form.querySelector('[data-agent-md-device]'), host = form.querySelector('[data-agent-md-host]');
  device.addEventListener('click', () => mode('edit'), { capture: true });
  host.addEventListener('click', () => mode('edit'), { capture: true });
  mode(initialMode === 'preview' ? 'preview' : 'edit');
  form.dispatchEvent(new Event('input', { bubbles: true }));
  // This is a synchronous continuation of the card button click, preserving
  // the browser's user gesture for the native device file picker.
  if (initialMode === 'device') device.click();
  if (initialMode === 'host') host.click();
}
