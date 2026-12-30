import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync,symlinkSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {parse,stringify} from 'smol-toml';
import {computerUseStatus,prepareComputerUse} from '../server/modules/accounts/computer-use-setup.js';
import {computerUseGuideMarkup} from '../apps/admin/src/features/teams/team-computer-use.js';

function fixture() {
  const root=realpathSync(mkdtempSync('/tmp/harbor-cua-fixture-')),home=join(root,'home'),profile=join(root,'agent'),appRoot=join(root,'ChatGPT.app');
  const put=(path,text='fixture')=>{mkdirSync(dirname(path),{recursive:true});writeFileSync(path,text)};
  const vendor=join(appRoot,'Contents/Resources/plugins/openai-bundled'),approved=join(home,'.codex/.tmp/bundled-marketplaces/openai-bundled');
  const manifest={name:'openai-bundled',plugins:['computer-use','unified-computer-use'].map(name=>({name,source:{source:'local',path:'./plugins/'+name}}))};
  put(join(vendor,'.agents/plugins/marketplace.json'),JSON.stringify(manifest));put(join(approved,'.agents/plugins/marketplace.json'),JSON.stringify(manifest));
  for(const {name} of manifest.plugins){put(join(vendor,'plugins',name,'.codex-plugin/plugin.json'),JSON.stringify({name,version:'1'}));if(name==='computer-use')put(join(vendor,'plugins',name,'skills/computer-use/SKILL.md'),'Official test fixture');}
  const runtime=join(appRoot,'Contents/Resources/cua_node/bin/node_repl'),helper=join(home,'.codex/computer-use/Codex Computer Use.app');
  put(join(appRoot,'Contents/Info.plist'));put(runtime);put(join(helper,'Contents/Info.plist'));
  put(join(home,'.codex/auth.json'),'DO NOT COPY');put(join(home,'.codex/computer-use/config.json'),'DO NOT COPY APPROVALS');
  put(join(profile,'auth.json'),'isolated auth');put(join(profile,'agent.md'),'keep role');
  put(join(profile,'config.toml'),stringify({model:'default',mcp_servers:{node_repl:{command:runtime,env:{CODEX_HOME:join(home,'.codex'),SKY_CUA_SERVICE_PATH:helper}}},plugins:{'other@curated':{enabled:true}}}));
  const input={home,profile,appRoot,platform:'darwin',provider:'codex',connectionMode:'cli',command:'/fixture/codex'};
  const calls=[];
  const run=async(command,args,options)=>{
    calls.push({command,args,options});
    if(command==='/usr/bin/codesign')return;
    assert.equal(command,input.command);assert.deepEqual(args.slice(0,2),['plugin','add']);assert.equal(options.cwd,profile);assert.equal(options.env.CODEX_HOME,profile);assert.equal('OPENAI_API_KEY' in options.env,false);
    const name=args[2].split('@')[0],file=join(profile,'config.toml'),config=parse(readFileSync(file,'utf8'));
    config.plugins[args[2]]={enabled:true};writeFileSync(file,stringify(config));
    const cache=join(profile,'plugins/cache/openai-bundled',name,'1');
    put(join(cache,'.codex-plugin/plugin.json'),JSON.stringify({name}));if(name==='computer-use')put(join(cache,'skills/computer-use/SKILL.md'));
  };
  return {root,home,profile,appRoot,vendor,approved,input,manifest,put,calls,run,close:()=>rmSync(root,{recursive:true,force:true})};
}
test('Computer Use setup distinguishes new hosts, incompatible agents, and never claims GUI permission',async()=>{
 const f=fixture();try{
  assert.equal(computerUseStatus({...f.input,platform:'linux'}).state,'unsupported');
  assert.equal(computerUseStatus({...f.input,connectionMode:'api'}).state,'unsupported');
  assert.equal(computerUseStatus({...f.input,appRoot:join(f.root,'absent')}).state,'desktop_missing');
  assert.equal(computerUseStatus(f.input).state,'profile_plugin_missing');
  assert.equal(computerUseStatus(f.input).canPrepare,true);
  assert.equal(computerUseStatus({...f.input,system:true}).canPrepare,false);
  const result=await prepareComputerUse(f.input,{run:f.run});
  assert.equal(result.state,'configured');assert.equal(result.permissionsVerified,false);
  assert.equal(f.calls.length,3);assert.equal(f.calls[0].command,'/usr/bin/codesign');
  assert.equal(readFileSync(join(f.profile,'auth.json'),'utf8'),'isolated auth');
  assert.equal(readFileSync(join(f.profile,'agent.md'),'utf8'),'keep role');
  assert.equal(existsSync(join(f.profile,'computer-use/config.json')),false);
  const config=parse(readFileSync(join(f.profile,'config.toml'),'utf8'));
  assert.equal(config.mcp_servers.node_repl.env.CODEX_HOME,f.profile);
  assert.equal(config.plugins['other@curated'].enabled,true);
  assert.equal((await prepareComputerUse(f.input,{run:f.run})).configured,true);assert.equal(f.calls.length,3);
 }finally{f.close()}
});
test('rejects tampered vendor marketplace and symlinked profile without copying auth or installing',async()=>{
 const f=fixture();try{
  const modified=structuredClone(f.manifest);modified.plugins[0].source.path='../bad';
  f.put(join(f.approved,'.agents/plugins/marketplace.json'),JSON.stringify(modified));
  await assert.rejects(prepareComputerUse(f.input,{run:f.run}),/Marketplace/);
  assert.equal(f.calls.length,1);assert.equal(existsSync(join(f.profile,'.tmp/bundled-marketplaces/openai-bundled')),false);
  const link=join(f.root,'link');symlinkSync(f.profile,link);
  assert.equal(computerUseStatus({...f.input,profile:link}).state,'profile_invalid');
 }finally{f.close()}
});
test('setup guide uses explicit buttons and official links, not a browser-side permission grant',()=>{
 const markup=computerUseGuideMarkup(()=>'<svg aria-hidden="true"></svg>');
 assert.match(markup,/data-computer-use-refresh/);
 assert.match(markup,/data-computer-use-prepare hidden/);
 assert.match(markup,/role="status"/);
 assert.match(markup,/https:\/\/learn\.chatgpt\.com\/docs\/computer-use/);
 assert.match(markup,/https:\/\/chatgpt\.com\/download/);
 assert.doesNotMatch(markup,/javascript:/);
});
