import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { discoverUpdateService,restartUpdateService } from '../scripts/update-service.js';

test('launchd discovery refuses wrong loaded paths and ambiguous matching services', () => {
  const home=realpathSync(mkdtempSync(join(tmpdir(),'harbor-service-ownership-')));
  try {
    const root=join(home,'checkout'), other=join(home,'unrelated');
    for(const dir of [root,other]) {mkdirSync(join(dir,'server'),{recursive:true});writeFileSync(join(dir,'server/index.js'),'// fixture');}
    const agents=join(home,'Library/LaunchAgents');mkdirSync(agents,{recursive:true});
    const first=join(agents,'custom.plist'), second=join(agents,'other.plist');
    writeFileSync(first,'fixture');writeFileSync(second,'fixture');
    const owners=new Map([[first,root],[second,other]]);
    const loadedOwners=new Map([[first,root],[second,other]]);
    const run=(program,args)=>{
      if(program==='plutil'){
        const path=args.at(-1), key=args[1];
        return {WorkingDirectory:owners.get(path),Label:path===first?'custom':'other',ProgramArguments:JSON.stringify(['/usr/local/bin/node',join(owners.get(path),'server/index.js')])}[key];
      }
      assert.equal(program,'launchctl');
      assert.equal(args[0],'print');
      const file=args[1].endsWith('/custom')?first:second;
      const directory=loadedOwners.get(file);
      return `\tpath = ${file}\n\tworking directory = ${directory}\n\targuments = {\n\t\t/usr/local/bin/node\n\t\t${directory}/server/index.js\n\t}\n\tpid = 123`;
    };
    const discover=()=>discoverUpdateService(root,{platform:'darwin',home,uid:501,run});
    assert.equal(discover().name,'custom');
    loadedOwners.set(first,other);assert.equal(discover(),null);
    loadedOwners.set(first,root);owners.set(second,root);loadedOwners.set(second,root);
    assert.throws(discover,/More than one/);
  } finally{rmSync(home,{recursive:true,force:true})}
});

test('systemd discovery uses exact loaded working directory and executable arguments', () => {
  const home=realpathSync(mkdtempSync(join(tmpdir(),'harbor-systemd-ownership-')));
  try {
    const root=join(home,'app');mkdirSync(join(root,'server'),{recursive:true});writeFileSync(join(root,'server/index.js'),'');
    const units=join(home,'.config/systemd/user');mkdirSync(units,{recursive:true});
    const path=join(units,'custom.service');writeFileSync(path,'fixture');
    let command='/usr/bin/node '+join(root,'server/index.js'), cwd=root;
    const run=(program,args)=>{
      assert.equal(program,'systemctl');assert.deepEqual(args.slice(0,3),['--user','show','custom.service']);
      return `FragmentPath=${path}\nWorkingDirectory=${cwd}\nExecStart={ path=/usr/bin/node ; argv[]=${command} ; }\nActiveState=active\nMainPID=111`;
    };
    const discover=()=>discoverUpdateService(root,{platform:'linux',home,run});
    assert.equal(discover().name,'custom.service');
    command='/usr/bin/node '+join(root,'server/other.js');assert.equal(discover(),null);
    command='/usr/bin/node '+join(root,'server/index.js');cwd=home;assert.equal(discover(),null);
    cwd=root;
    const calls=[];
    restartUpdateService(discover(),{run:(program,args)=>calls.push([program,...args]),automatic:true});
    assert.deepEqual(calls,[['systemctl','--user','restart','custom.service'],['systemctl','--user','is-active','--quiet','custom.service']]);
  } finally{rmSync(home,{recursive:true,force:true})}
});

test('automatic update never starts a stopped service', () => {
  assert.equal(restartUpdateService({running:false},{automatic:true,run:()=>assert.fail('manager called')}),false);
});
