import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
const transient = new Set(['id','itemId','turnId','requestId','request_id','tool_use_id','toolUseId','threadId','sessionId','session_id']);
function stable(value, depth = 0) {
  if (depth > 12) throw new Error('Invalid approval payload');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(item => stable(item, depth + 1));
  if (!value || typeof value !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw new Error('Invalid approval payload');
  return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, stable(value[key], depth + 1)]));
}

// Transport IDs change on each native callback. The semantic request retains
// concrete arguments, cwd, requested permissions, targets and provider method.
export function approvalFingerprint(request, cwd) {
  try {
    if (!request || typeof request.method !== 'string') return null;
    const payload = Object.fromEntries(Object.entries(request).filter(([key]) => !transient.has(key)));
    const serialized = JSON.stringify(stable({ cwd, payload }));
    return serialized.length <= 256 * 1024 ? 'v2:' + hash(serialized) : null;
  } catch { return null; }
}

export function legacyApprovalFingerprint(request) {
  const concrete = request.command || request.changes || request.toolCall?.rawInput || (request.path && [request.path, request.tool_name, request.content]);
  return concrete ? hash(JSON.stringify([request.method || '', concrete])) : null;
}

function within(root, file) {
  const rel = relative(root, file);
  return rel === '' || !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}
const sensitive = name => name.startsWith('.') || /(?:credential|password|passwd|secret|token|api[-_]?key|private[-_.]?key|id_rsa|id_ed25519|auth\.json|session[-_.]?key|\.pem$|\.key$)/i.test(name);
function readTarget(root, cwd, value, directory) {
  if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('Unknown target');
  const target = resolve(cwd, value), rel = relative(root, target);
  if (!within(root,target) || rel.split(sep).filter(Boolean).some(sensitive)) throw new Error('Outside safe task scope');
  // Do not reuse an approval for a symlink, even if it currently points inside
  // the workspace. A changed inode/metadata also requires fresh review.
  for(let p=target;p!==root;){
    const next=resolve(p,'..');
    if(next===p||lstatSync(p).isSymbolicLink())throw new Error('Unstable target');
    p=next;
  }
  if(realpathSync(target)!==target)throw new Error('Unstable target');
  const stat=lstatSync(target,{bigint:true});
  if(directory ? !stat.isDirectory() : !stat.isFile())throw new Error('Unknown target type');
  return [target,String(stat.dev),String(stat.ino),String(stat.size),String(stat.mtimeNs),String(stat.ctimeNs)];
}
const onlyKeys = (object, keys, transport = true) => object && Object.keys(object).every(key=>keys.includes(key)||transport&&transient.has(key));

// This is deliberately narrower than a shell command allowlist. It does not
// authorize commands; it determines if a previous one-shot approval can be
// *reviewed as the same low-risk read*. Unknown providers/fields/actions and
// any write, network, sudo, shell expansion, credential or broad capability
// always need a real fresh decision.
export function safeApprovalReuseKey(member, request, workspace) {
  try {
    const root=realpathSync(workspace), fingerprint=approvalFingerprint(request,root);
    if(!fingerprint||member.connectionMode==='api')return null;
    let targets=[];
    if(member.provider==='codex'&&request.method==='item/commandExecution/requestApproval'){
      if(!onlyKeys(request,['method','command','cwd','reason'])||typeof request.command!=='string'||typeof request.cwd!=='string'||!isAbsolute(request.cwd))return null;
      const cwd=realpathSync(request.cwd);
      if(!within(root,cwd)||cwd!==resolve(request.cwd))return null;
      // Bare executable and literal simple arguments only. No quoting,
      // globbing, variable/command substitution, shell operators or env flags.
      if(!/^[a-zA-Z0-9_./ -]+$/.test(request.command))return null;
      const [executable,...args]=request.command.trim().split(/ +/);
      const trusted = {'/bin/pwd':'pwd','/bin/ls':'ls','/bin/cat':'cat','/usr/bin/head':'head','/usr/bin/tail':'tail','/usr/bin/wc':'wc'};
      const command=trusted[executable];
      if(!command)return null;
      if(command==='pwd'&&!args.length)targets=[readTarget(root,cwd,'.',true)];
      else if(command==='ls'){
        const paths=args.filter(arg=>!['-l','-h','-lh','-hl','-1'].includes(arg));
        if(paths.some(path=>path.startsWith('-')))return null;
        targets=(paths.length?paths:['.']).map(path=>readTarget(root,cwd,path,true));
      }else if(['cat','head','tail','wc'].includes(command)){
        const paths=[...args];
        if(['head','tail'].includes(command)&&paths[0]==='-n'){
          if(!/^\d{1,3}$/.test(paths[1]||''))return null;
          paths.splice(0,2);
        }
        if(command==='wc'&&['-l','-c','-w'].includes(paths[0]))paths.shift();
        if(!paths.length||paths.length>8||paths.some(path=>path.startsWith('-')))return null;
        targets=paths.map(path=>readTarget(root,cwd,path,false));
      }else return null;
    }else if(member.provider==='claude'&&request.method==='can_use_tool'&&request.tool_name==='Read'){
      if(!onlyKeys(request,['method','subtype','tool_name','input'])||!onlyKeys(request.input,['file_path','offset','limit'],false))return null;
      if(!isAbsolute(request.input.file_path)||['offset','limit'].some(key=>request.input[key]!==undefined&&(!Number.isSafeInteger(request.input[key])||request.input[key]<0)))return null;
      targets=[readTarget(root,root,request.input.file_path,false)];
    }else return null;
    return hash(JSON.stringify(stable({ fingerprint, targets, authority:{ member:member.id, account:member.accountId||null, provider:member.provider, connection:member.connectionMode||'cli', access:member.accessMode||'default', thread:request.threadId||request.sessionId||request.session_id||null }})));
  }catch{return null;}
}
