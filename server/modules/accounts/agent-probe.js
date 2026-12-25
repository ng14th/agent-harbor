import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createAgentSessions } from '../agents/agent-sessions.js';

const marker='HARBOR_OK';
const schema={type:'object',properties:{status:{type:'string',enum:[marker]}},required:['status'],additionalProperties:false};
const prompt='Connection health check only. Do not read files, run commands, use tools or change anything. Respond exactly with the JSON object {"status":"HARBOR_OK"}.';
function category(error) {
  const value=String(error?.message||'');
  if(error?.code==='PROBE_TIMEOUT'||/timeout|time limit|quá.*thời gian|hết.*thời gian/i.test(value))return 'timeout';
  if(error?.code==='PROBE_CANCELLED')return 'cancelled';
  if(/429|rate.limit|quota|usage.limit|limit exceeded/i.test(value))return 'quota';
  if(/401|403|unauthori[sz]ed|authenticat|not logged|credential|api.key|đăng nhập/i.test(value))return 'auth';
  if(/model.*(?:not found|unavailable|unsupported|invalid)|không cung cấp model/i.test(value))return 'model';
  if(/ENOENT|not installed|chưa được cài/i.test(value))return 'unavailable';
  return 'failed';
}

// One real isolated native/provider turn. No Team/Terminal session is created,
// no configured Full Access or sudo is inherited, and raw replies are discarded.
export async function probeAgent({account,agent,accounts,apiFetch,runtimeFactory=createAgentSessions,signal,deadlineMs=35000}) {
  const started=performance.now(), checkedAt=()=>new Date().toISOString();
  let dir,runtime,timer,onAbort,work;
  let model='default',effort=null;
  const result=(status,extra={})=>({status,model,effort,connectionMode:account.connectionMode||'cli',latencyMs:Math.round(performance.now()-started),checkedAt:checkedAt(),...extra});
  try {
    const selected=agent?{model:agent.model,effort:agent.effort}:accounts.modelSelection(account);
    model=selected.model||'default';effort=selected.effort||null;
    if(signal?.aborted)throw Object.assign(new Error('Cancelled'),{code:'PROBE_CANCELLED'});
    const command=account.connectionMode==='api'?process.execPath:accounts.cliCommand(account);
    if(!command)return result('failed',{reason:'unavailable'});
    dir=realpathSync(mkdtempSync(join(tmpdir(),'harbor-agent-probe-')));
    const cwd=join(dir,'workspace'),path=join(dir,'probe');mkdirSync(cwd,{mode:0o700});mkdirSync(path,{mode:0o700});
    const scope=accounts.environment(account);
    if(account.provider==='gemini')scope.values={...scope.values,AGY_ENABLE_SHARED_SERVER:'false'};
    const id=randomUUID(),member={id:'probe',name:'Agent probe',accountId:account.id,provider:account.provider,
      connectionMode:account.connectionMode||'cli',model,effort,selectionOverride:true,accessMode:'default',instructions:'',
      command,args:accounts.args(account),scope,timeoutSeconds:Math.max(1,Math.floor(deadlineMs/1000))};
    const job={id,requestId:id,path,dataDir:dir,cwd,leaderId:member.id,members:[member],command,prompt,probe:true,fullServerAccess:false,promptLogPurpose:'agent-probe'};
    runtime=runtimeFactory(job,{apiFetch});
    const deadline=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Object.assign(new Error('Probe timed out'),{code:'PROBE_TIMEOUT'})),deadlineMs);
      onAbort=()=>reject(Object.assign(new Error('Probe cancelled'),{code:'PROBE_CANCELLED'}));
      signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();
    });
    work=Promise.resolve().then(()=>runtime.request(member,()=>prompt,1,true,schema));
    const reply=await Promise.race([work,deadline]);
    const value=String(reply||'').trim();
    if(!value)return result('failed',{reason:'empty'});
    let matches=value===marker;
    try{matches ||= JSON.parse(value.replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')).status===marker;}catch{}
    return result('responded',{verified:matches});
  } catch(error) {return result('failed',{reason:category(error)});}
  finally {
    clearTimeout(timer);if(onAbort)signal?.removeEventListener('abort',onAbort);
    runtime?.close();
    if(work)await Promise.race([work.catch(()=>{}),new Promise(resolve=>{const t=setTimeout(resolve,1000);t.unref?.();})]);
    if(dir)rmSync(dir,{recursive:true,force:true});
  }
}
