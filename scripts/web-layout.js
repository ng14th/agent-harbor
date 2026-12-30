import { employeeIconSprite } from '../common/ui-icons.js';
import { cpSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const projectRoot=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export const adminRoot=join(projectRoot,'apps/admin');
export const employeeRoot=join(projectRoot,'apps/employee/web');
export const commonRoot=join(projectRoot,'common');
export function copyCommonWeb(outDir) {
  mkdirSync(outDir,{recursive:true});
  cpSync(join(commonRoot,'public'),outDir,{recursive:true});
}
export function copyEmployeeWeb(outDir) {
  const dest=join(outDir,'employee');mkdirSync(dest,{recursive:true});
  cpSync(employeeRoot,dest,{recursive:true});
  const index=join(dest,'index.html');
  writeFileSync(index,readFileSync(index,'utf8').replace('<!-- shared-ui-icon-sprite -->',employeeIconSprite()));
  copyFileSync(join(commonRoot,'zip-store.js'),join(dest,'zip-store.js'));
  copyFileSync(join(commonRoot,'team-command-input.js'),join(dest,'team-command-input.js'));
  copyFileSync(join(commonRoot,'dialog-light-dismiss.js'),join(dest,'dialog-light-dismiss.js'));
  copyFileSync(join(commonRoot,'team-request-review.js'),join(dest,'team-request-review.js'));
  copyFileSync(join(commonRoot,'mobile-session-swipe.js'),join(dest,'mobile-session-swipe.js'));
  copyFileSync(join(commonRoot,'team-browser-panel.js'),join(dest,'team-browser-panel.js'));
  copyFileSync(join(commonRoot,'team-browser-feature.js'),join(dest,'team-browser-feature.js'));
  copyFileSync(join(commonRoot,'browser-frame-decoder.js'),join(dest,'browser-frame-decoder.js'));
  copyFileSync(join(commonRoot,'assets/ai/codex.svg'),join(dest,'codex.svg'));
  copyFileSync(join(commonRoot,'assets/ai/antigravity-color.png'),join(dest,'antigravity.png'));
  copyCommonWeb(outDir);
}
export function copyAdminManagement(outDir) {
  const dest=join(outDir,'employee');mkdirSync(dest,{recursive:true});
  cpSync(join(adminRoot,'employee-management'),dest,{recursive:true});
}
