import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setLanguage} from '../apps/admin/src/app/i18n.js';
import {renderServerAccess,bindServerAccess} from '../apps/admin/src/features/servers/server-access-ui.js';
test('one server-level switch shows active state and reauthentication, no session Leader label',()=>{
 setLanguage('vi');
 const html=renderServerAccess({supported:true,enabled:true,requested:true},()=>'',String);
 assert.match(html,/Full access \+ sudo/);assert.match(html,/role="switch"[^>]*checked/);assert.doesNotMatch(html,/Leader:|name="sudoPassword"/);
 const expired=renderServerAccess({supported:true,requested:true,needsAuthorization:true},()=>'',String);
 assert.match(expired,/Xác thực lại máy chủ/);assert.match(expired,/Cần xác thực lại/);
 const unsupported=renderServerAccess({supported:false},()=>'',String);
 assert.match(unsupported,/role="switch"[^>]*disabled/);
});
test('create and edit terminal dialogs contain no per-session password or full-access field',()=>{
 const main=readFileSync(new URL('../apps/admin/src/main.js',import.meta.url),'utf8');
 const create=main.slice(main.indexOf('function createDialog()'),main.indexOf('async function refresh()'));
 assert.doesNotMatch(create,/terminalSudoFields|bindTerminalSudo|name="sudoPassword"|fields.fullServerAccess/);
 const edit=readFileSync(new URL('../apps/admin/src/features/terminals/terminal-subagents.js',import.meta.url),'utf8');
 assert.doesNotMatch(edit,/name="sudoPassword"|fullServerAccess/);
 assert.match(main,/renderServerAccess\(overview.serverAccess/);
});
test('host switch asks once at server level and guards host changes before sending credentials',async()=>{
 const toggle={checked:false,disabled:false}, retry={}, calls=[];let server='local',submit;
 const original=globalThis.document;
 globalThis.document={querySelector:()=>({value:''})};
 try{
  bindServerAccess({querySelector:s=>s==='#server-access-toggle'?toggle:retry},{policy:{supported:true},api:async(...args)=>{calls.push(args);return{}},esc:String,openDialog:(_title,_markup,_button,fn)=>{submit=fn},toast(){},refresh:async()=>{},serverId:'local',currentServer:()=>server});
  toggle.checked=true;await toggle.onchange();assert.equal(calls.length,0);
  server='different';await assert.rejects(submit({sudoPassword:'fixture'}),/Máy chủ đã thay đổi/);assert.equal(calls.length,0);
  server='local';await submit({sudoPassword:'fixture'});
  assert.equal(calls[0][0],'/server-access');assert.deepEqual(JSON.parse(calls[0][1].body),{enabled:true,sudoPassword:'fixture'});
 }finally{if(original===undefined)delete globalThis.document;else globalThis.document=original;}
});
