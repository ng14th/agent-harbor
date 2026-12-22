// Resolve only a service that starts this exact checkout's Node entrypoint.
// Never infer a target from its name, port, or a matching process alone.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { serviceConfigPath } from './service-args.js';

const read = (program, args) => execFileSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).trim();
const canonical = path => {
  if (typeof path !== 'string' || !isAbsolute(path)) return null;
  try { return realpathSync(path); } catch { return null; }
};
const matches = (path, wanted) => Boolean(wanted && canonical(path) === wanted);
const safeLabel = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,199}$/;
const safeUnit = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,190}\.service$/;
const nodeProgram = path => typeof path === 'string' && isAbsolute(path) && ['node','nodejs'].includes(basename(path));

function configs(directory, suffix) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).filter(row =>
    (row.isFile() || row.isSymbolicLink()) && row.name.endsWith(suffix)).map(row => join(directory,row.name));
}
function field(source, name) {
  return source?.split('\n').find(line => line.startsWith(name + '='))?.slice(name.length + 1);
}
function parseLaunchd(path, run, root, entry) {
  const extract = (key,type) => attemptBy(run, 'plutil', ['-extract',key,type,'-o','-',path]);
  if (!matches(extract('WorkingDirectory','raw'), root)) return null;
  const label=extract('Label','raw');
  if (!safeLabel.test(label || '')) return null;
  let argv;
  try { argv=JSON.parse(extract('ProgramArguments','json')); } catch { return null; }
  if (!Array.isArray(argv) || argv.length !== 2 || !nodeProgram(argv[0]) || !matches(argv[1],entry)) return null;
  return {name:label, path, argv};
}
function attemptBy(run, program, args) { try { return run(program,args); } catch { return null; } }

export function discoverUpdateService(root, {platform=process.platform,home=homedir(),uid=process.getuid?.(),run=read}={}) {
  root=realpathSync(root);
  const entry=canonical(join(root,'server/index.js'));
  if (!entry) return null;
  const defaultPath=serviceConfigPath(platform,home);
  const result=[];
  if(platform==='darwin') {
    const domain='gui/'+uid;
    for(const path of configs(join(home,'Library/LaunchAgents'),'.plist')) {
      const row=parseLaunchd(path,run,root,entry);
      if(!row)continue;
      const target=domain+'/'+row.name;
      const state=attemptBy(run,'launchctl',['print',target]);
      if(state!==null) {
        // Check loaded configuration too. It could still reference another plist
        // or an old checkout even if the current file now matches this checkout.
        const loadedPath=state.match(/^\s*path = (.+)$/m)?.[1];
        const cwd=state.match(/^\s*working directory = (.+)$/m)?.[1];
        const args=state.match(/^\s*arguments = \{\s*\n([\s\S]*?)^\s*\}/m)?.[1]?.trim().split('\n').map(line=>line.trim());
        if(!matches(loadedPath,canonical(path)) || !matches(cwd,root) || !args || args.length!==2 || !nodeProgram(args[0]) || !matches(args[1],entry)) continue;
      }
      result.push({...row,target,domain,manager:'launchctl',loaded:state!==null,running:/^\s*pid = [1-9]\d*\s*$/m.test(state||''),pid:(state||'').match(/^\s*pid = ([1-9]\d*)\s*$/m)?.[1],isDefault:path===defaultPath});
    }
  } else if(platform==='linux') {
    for(const path of configs(join(home,'.config/systemd/user'),'.service')) {
      const name=basename(path);
      if(!safeUnit.test(name))continue;
      const description=attemptBy(run,'systemctl',['--user','show',name,'--property=FragmentPath,WorkingDirectory,ExecStart,ActiveState,MainPID','--no-pager']);
      if(!description || !matches(field(description,'FragmentPath'),canonical(path)) || !matches(field(description,'WorkingDirectory'),root))continue;
      const start=field(description,'ExecStart')||'';
      const program=start.match(/(?:^|\{\s*)path=([^;]+?)\s*;/)?.[1];
      const argv=start.match(/argv\[\]=(.*?)\s*;/)?.[1];
      // Only the ordinary, direct Node invocation. Refuse wrappers/compound units.
      if(!nodeProgram(program) || argv!==program+' '+join(root,'server/index.js'))continue;
      result.push({name,path,manager:'systemctl',running:field(description,'ActiveState')==='active'&&/^[1-9]\d*$/.test(field(description,'MainPID')||''),isDefault:path===defaultPath});
    }
  }
  if (result.length>1) throw new Error('More than one Agent Harbor service owns this checkout. No service was restarted; keep one service per checkout.');
  return result[0]||null;
}

export function restartUpdateService(service,{run=read,automatic=false}={}) {
  if(!service) return false;
  if(automatic&&!service.running) {
    console.log('Build updated. The Agent Harbor service is stopped; it was left stopped.');
    return false;
  }
  if(service.manager==='launchctl') {
    // bootout/bootstrap lets launchd stop the process and preserves the plist.
    // Custom jobs may not have KeepAlive/RunAtLoad, so kickstart without -k.
    if(service.loaded) run('launchctl',['bootout',service.target]);
    // Some launchd releases briefly retain an exiting job.
    for(let attempt=0;attempt<5;attempt++) {
      try{run('launchctl',['bootstrap',service.domain,service.path]);break;}
      catch(error){if(attempt===4)throw error;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500);}
    }
    const after=run('launchctl',['print',service.target]);
    if(!/^\s*pid = [1-9]\d*\s*$/m.test(after))run('launchctl',['kickstart',service.target]);
    // Confirm a new PID rather than declaring success for a registration that
    // is still starting, failed, or still referring to the old process.
    for(let attempt=0;attempt<30;attempt++) {
      const current=run('launchctl',['print',service.target]);
      const pid=current.match(/^\s*pid = ([1-9]\d*)\s*$/m)?.[1];
      if(pid && pid!==service.pid)break;
      if(attempt===29)throw new Error('Agent Harbor restart requested but not yet running: '+service.name);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500);
    }
  }else{
    run('systemctl',['--user','restart',service.name]);
    run('systemctl',['--user','is-active','--quiet',service.name]);
  }
  console.log('Agent Harbor service restarted: '+service.name);
  return true;
}
