import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/infrastructure/store.js';
import { createTerminals, providers } from '../server/modules/terminals/terminals.js';
import { shellColorDefaults, zshShellPrompt } from '../server/modules/terminals/shell-colors.js';

test('shell colors set native defaults without overriding an exported prompt or color choice', () => {
  const mac = shellColorDefaults('/bin/zsh', { platform: 'darwin', env: { ZDOTDIR: '/personal' } });
  assert.match(mac.ZDOTDIR, /shell-zsh$/);
  assert.equal(mac.HARBOR_SHELL_ORIGINAL_ZDOTDIR, '/personal');
  assert.equal(mac.HARBOR_SHELL_PROMPT, zshShellPrompt);
  assert.equal(mac.CLICOLOR, '1');
  assert.deepEqual(shellColorDefaults('zsh', { platform: 'linux', env: {} }), { PS1: zshShellPrompt });
  assert.deepEqual(shellColorDefaults('/bin/bash', { platform: 'linux', env: {} }), {});
  assert.deepEqual(shellColorDefaults('/bin/zsh', { platform: 'darwin', env: { PS1: 'mine', CLICOLOR: '' } }), {});
  assert.deepEqual(shellColorDefaults('/bin/zsh', { platform: 'darwin', env: { NO_COLOR: '1' } }), {});
  assert.deepEqual(shellColorDefaults('/bin/zsh', { platform: 'darwin', env: { HARBOR_SHELL_COLORS: '0' } }), {});
});

const macTmux = process.platform === 'darwin' && spawnSync('tmux', ['-V']).status === 0;
test('real macOS zsh panes show colored prompt, a red failure symbol, and colored ls while honoring a custom zshrc', {skip: !macTmux}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harbor-shell-colors-'));
  const home = join(dir, 'home'), work = join(dir, 'work');
  mkdirSync(home); mkdirSync(work); mkdirSync(join(work, 'harbor-colored-directory'));
  const rc = join(home, '.zshrc');
  writeFileSync(rc, 'export HARBOR_RC_CHECK=original\n');
  writeFileSync(join(home,'.zshenv'), 'export HARBOR_ENV_CHECK=original\n');
  writeFileSync(join(home,'.zprofile'), 'export HARBOR_PROFILE_CHECK=original\n');
  writeFileSync(join(home,'.zlogin'), 'export HARBOR_LOGIN_CHECK=original\n');
  const restore = Object.fromEntries(['PS1','PROMPT','CLICOLOR','HOME','ZDOTDIR','NO_COLOR','HARBOR_SHELL_COLORS'].map(key => [key,process.env[key]]));
  const oldCommand = providers.shell.command;
  for (const key of Object.keys(restore)) delete process.env[key];
  process.env.HOME = home;
  providers.shell.command = '/bin/zsh';
  const store = openStore(dir), terminals = createTerminals(store, dir);
  const tmux = (...args) => execFileSync(terminals.tmux, [...terminals.baseArgs,...args], { encoding:'utf8', stdio:['ignore','pipe','pipe'] });
  const create = name => terminals.create({name,provider:'shell',cwd:work}).id;
  const send = (id, ...args) => tmux('send-keys','-t',id,...args,'Enter');
  async function paneUntil(id, match) {
    let output;
    for(let i=0;i<25;i++) {
      output = tmux('capture-pane','-p','-e','-t',id);
      if(match.test(output)) return output;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    assert.match(output,match);
  }
  try {
    const id=create('Color fixture');
    await paneUntil(id,/\x1b\[34mwork\x1b/);
    send(id,'printf "rc:%s:%s:%s:%s\\n" "$HARBOR_RC_CHECK" "$HARBOR_ENV_CHECK" "$HARBOR_PROFILE_CHECK" "$HARBOR_LOGIN_CHECK"; ls -d harbor-colored-directory');
    const output=await paneUntil(id,/\x1b\[[0-9;]*mharbor-colored-directory/);
    assert.match(output,/rc:original:original:original:original/);
    assert.match(output,/\x1b\[3[24]m/);
    send(id,'false');
    await paneUntil(id,/\x1b\[31m[%#]/);
    const custom="PROMPT='CUSTOM> '\n";
    writeFileSync(rc,custom);
    await paneUntil(create('Custom fixture'),/CUSTOM>/);
    assert.equal(readFileSync(rc,'utf8'),custom);
  } finally {
    try { tmux('kill-server'); } catch {}
    store.db.close();
    providers.shell.command=oldCommand;
    for(const [key,value] of Object.entries(restore)) {
      if(value===undefined) delete process.env[key]; else process.env[key]=value;
    }
    rmSync(dir,{recursive:true,force:true});
  }
});
