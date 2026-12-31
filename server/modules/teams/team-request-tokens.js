import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { findTranscript, history, references } from '../agents/session-tokens.js';
import { readPromptLog } from './team-prompt-log.js';

const count = value => Number.isSafeInteger(value) && value >= 0;
const time = value => typeof value === 'string' ? Date.parse(value) : NaN;
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value);
const providerNames = new Set(['codex','claude','gemini']);
const pair = (inputTokens, outputTokens) => count(inputTokens) && count(outputTokens) && count(inputTokens + outputTokens) ? {inputTokens,outputTokens} : null;
const extra = value => count(value) ? value : 0;
const refKey = row => JSON.stringify([row.agentId,row.provider,row.sessionId]);
const empty = () => ({inputTokens:0,outputTokens:0,observed:0,missing:0});
// Leader's real model calls belong to Leader. Only separate helper/approval/
// review/planning calls explicitly attributed to the harness count there.
// Instructions in a combined Leader prompt cannot be split by provider usage.
const isHarness = entry => entry.role === 'leader-helper';
function unionDuration(intervals) {
  let total=0,start=null,end=null;
  for(const [a,b] of [...intervals].sort((x,y)=>x[0]-y[0])){
    if(start===null){start=a;end=b;continue;}
    if(a<=end){end=Math.max(end,b);continue;}
    total+=end-start;start=a;end=b;
  }
  return total+(start===null?0:end-start);
}
function add(sum, usage) {
  if (!usage) { sum.missing++; return; }
  sum.inputTokens += usage.inputTokens; sum.outputTokens += usage.outputTokens; sum.observed++;
}
function apiUsage(provider, usage) {
  if (provider === 'codex') return pair(usage?.prompt_tokens,usage?.completion_tokens);
  if (provider === 'claude' && count(usage?.input_tokens) && count(usage?.output_tokens))
    return pair(usage.input_tokens + extra(usage.cache_creation_input_tokens) + extra(usage.cache_read_input_tokens),usage.output_tokens);
  if (provider === 'gemini' && count(usage?.promptTokenCount) && count(usage?.candidatesTokenCount))
    return pair(usage.promptTokenCount,usage.candidatesTokenCount + extra(usage.thoughtsTokenCount));
  return null;
}

function firstAtOrAfter(ordered, at) {
  let low = 0, high = ordered.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (ordered[mid].start < at) low = mid + 1;
    else high = mid;
  }
  return low;
}

// Every window is an actual finished dispatch from the audit log. Scan a native
// session once, attribute only timestamped measurements inside exactly one
// window, and never use account/session cumulative totals as request totals.
async function nativeWindowUsage(ref, windows) {
  const file = ref.provider === 'gemini' ? join(ref.profile,'.gemini','antigravity-cli','brain',ref.sessionId,'.system_generated','logs','transcript.jsonl')
    : await findTranscript(join(ref.profile,ref.provider === 'codex' ? 'sessions' : 'projects'),ref.sessionId,ref.provider === 'codex' ? 3 : 2);
  const sums = new Map(windows.map(w=>[w.id,empty()]));
  if (!file || !existsSync(file)) return sums;
  const ordered = [...windows].sort((a,b)=>a.start-b.start);
  const overlapping = ordered.some((w,i)=>i>0 && w.start<=ordered[i-1].end);
  const locate = at => {
    if (!Number.isFinite(at)) return null;
    if (!overlapping) {
      const w = ordered[firstAtOrAfter(ordered, at + 1) - 1];
      return w && at <= w.end ? w : null;
    }
    const matches = ordered.filter(w=>at>=w.start && at<=w.end);
    return matches.length === 1 ? matches[0] : null;
  };
  const steps = new Map(); let old = null, sawMeta = false;
  const lines = createInterface({input:createReadStream(file), crlfDelay:Infinity});
  for await (const line of lines) {
    let evt; try {evt=JSON.parse(line);} catch {continue;}
    if (ref.provider==='codex') {
      if (evt.type==='session_meta' && evt.payload?.id) {
        if (evt.payload.id!==ref.sessionId) return new Map(windows.map(w=>[w.id,empty()]));
        sawMeta=true;
      }
      if (evt.type!=='event_msg' || evt.payload?.type!=='token_count') continue;
      const total=evt.payload.info?.total_token_usage, current=pair(total?.input_tokens,total?.output_tokens);
      if (!current) continue;
      const last=evt.payload.info?.last_token_usage;
      const delta=old ? pair(current.inputTokens-old.inputTokens,current.outputTokens-old.outputTokens)
        : sawMeta && last?.input_tokens===current.inputTokens && last?.output_tokens===current.outputTokens ? current : null;
      old=current;
      const w=locate(time(evt.timestamp));
      if (w && delta && delta.inputTokens+delta.outputTokens>0) add(sums.get(w.id),delta);
      else if (w && !delta) sums.get(w.id).missing++;
      // Repeated cumulative samples with no increase are not another call.
    } else {
      let id, input, output, at;
      if (ref.provider==='claude') {
        if (evt.type!=='assistant' || evt.sessionId && evt.sessionId!==ref.sessionId) continue;
        const u=evt.message?.usage;
        if (!count(u?.input_tokens)||!count(u?.output_tokens)) continue;
        id=evt.message?.id||evt.uuid; input=u.input_tokens+extra(u.cache_read_input_tokens)+extra(u.cache_creation_input_tokens); output=u.output_tokens; at=time(evt.timestamp);
      } else {
        if (evt.source!=='MODEL'||!Number.isInteger(evt.step_index)||!count(evt.input_tokens)||!count(evt.output_tokens)) continue;
        id=evt.step_index; input=evt.input_tokens+extra(evt.cache_read_tokens); output=evt.output_tokens; at=time(evt.created_at);
      }
      if (id==null || !pair(input,output)) continue;
      const prev=steps.get(id), w=locate(at);
      // Stream updates for the same call can repeat; if they cross a window
      // boundary, mark that call ambiguous rather than assigning it twice.
      const windowId=w?.id||null;
      steps.set(id,{inputTokens:Math.max(prev?.inputTokens||0,input),outputTokens:Math.max(prev?.outputTokens||0,output),windowId:prev?.windowId||windowId,
        ambiguous:Boolean(prev?.ambiguous||prev&&prev.windowId!==windowId)});
    }
  }
  for (const step of steps.values()) if (step.windowId) add(sums.get(step.windowId),step.ambiguous?null:step);
  return sums;
}
function completedWindows(messages) {
  const turns=[]; let turn=null;
  for (const [index,row] of (messages||[]).entries()) {
    if (row.kind==='task') { if (turn) turns.push(turn); turn={start:time(row.at),index,assigned:new Set(),participants:new Set(),leaderId:null,final:null}; continue; }
    if (!turn) continue;
    if (row.kind==='assignment'&&row.target) {turn.assigned.add(row.target);turn.participants.add(row.target); if(row.agentId){turn.participants.add(row.agentId);turn.leaderId ||= row.agentId;}}
    if (['result','leader_result'].includes(row.kind)||row.kind==='error'&&!row.target&&!turn.assigned.has(row.agentId)) {
      turn.final={index,end:time(row.at)}; if(row.agentId&&!['user','system','harbor'].includes(row.agentId))turn.participants.add(row.agentId);
    }
  }
  if (turn) turns.push(turn);
  return turns.filter(t=>t.final&&Number.isFinite(t.start)&&Number.isFinite(t.final.end)&&t.final.end>=t.start);
}
async function allRefs(job) {
  const read = path => {
    try {return history({...job,path});} catch{return [];}
  };
  let current=[];
  try {current=references(job,JSON.parse(readFileSync(join(job.path,'agent-sessions.json'),'utf8')));}catch{}
  let helpers=[];
  try {helpers=(await readdir(join(job.path,'leader-subagents'),{withFileTypes:true})).filter(row=>row.isDirectory()&&validId(row.name)).flatMap(row=>read(join(job.path,'leader-subagents',row.name)));} catch{}
  return new Map([...read(job.path),...current,...helpers].filter(ref=>validId(ref.sessionId)&&providerNames.has(ref.provider)&&typeof ref.profile==='string'&&ref.connectionMode!=='api').map(ref=>[refKey(ref),ref]));
}
export async function readTeamRequestTokens(job, messages) {
  const turns=completedWindows(messages), result={}, statistics={};
  if (!turns.length) return {reports:result,statistics};
  const entries=readPromptLog(job.path).entries
    .filter(e=>typeof e.agentId==='string'&&providerNames.has(e.provider))
    .map((e,index)=>({...e,index,start:time(e.at),end:time(e.endedAt)}))
    .filter(e=>Number.isFinite(e.start)).sort((a,b)=>a.start-b.start);
  const refs=await allRefs(job);
  const rows=new Map(), native=new Map(), indexed=new Map();
  for (const turn of turns) {
    const byAgent=new Map(); rows.set(turn.final.index,byAgent);
    // Both endpoints are inclusive. Preserve audit order for reports even if clocks moved.
    const matching=entries.slice(firstAtOrAfter(entries,turn.start),firstAtOrAfter(entries,turn.final.end+1))
      .sort((a,b)=>a.index-b.index);
    const lookup=id=>job.members?.find(m=>m.id===id);
    const rowFor=entry=>{
      const category=isHarness(entry)?'harness':['leader','worker'].includes(entry.role)?'agent':'unclassified';
      const id=category==='harness'?(entry.ownerId||entry.agentId):entry.agentId, key=JSON.stringify([id,entry.provider,category]);
      if (!byAgent.has(key)) byAgent.set(key,{id,name:category==='harness'?(lookup(id)?.name||entry.agentName||id):(entry.agentName||lookup(id)?.name||id),provider:entry.provider,category,leader:category==='agent'&&entry.role==='leader',...empty()});
      const row=byAgent.get(key);if(category==='agent'&&entry.role==='leader')row.leader=true;
      return row;
    };
    // Top-level dispatch intervals measure agent wall time; nested API calls
    // and steering belong to their parent and must not be counted twice.
    const agentTimes=new Map(), allIntervals=[];
    let incompleteTime=false;
    const parents=new Map(matching.filter(e=>e.connectionMode==='api'&&e.purpose!=='api-call'&&e.purpose!=='steer').map(e=>[e.id,e]));
    const timedEntries=matching.filter(e=>e.purpose!=='steer'&&(e.purpose!=='api-call'||!parents.has(e.parentId)));
    for(const e of timedEntries){
      const id=isHarness(e)?e.ownerId||e.agentId:e.agentId;
      const tag=JSON.stringify([id,e.provider]);
      if(!agentTimes.has(tag))agentTimes.set(tag,{id,name:isHarness(e)?lookup(id)?.name||e.agentName||id:e.agentName||lookup(id)?.name||id,provider:e.provider,intervals:[],partial:false});
      const row=agentTimes.get(tag),{start,end}=e;
      if(e.purpose==='api-call'){row.partial=true;incompleteTime=true;}
      if(!Number.isFinite(end)||end<start||end>turn.final.end){row.partial=true;incompleteTime=true;continue;}
      row.intervals.push([start,end]);allIntervals.push([start,end]);
    }
    for(const id of turn.participants) if(![...agentTimes.values()].some(row=>row.id===id)){
      const info=lookup(id);
      if(info&&providerNames.has(info.provider)){agentTimes.set(JSON.stringify([id,info.provider]),{id,name:info.name||id,provider:info.provider,intervals:[],partial:true});incompleteTime=true;}
    }
    const totalMs=turn.final.end-turn.start;
    statistics[turn.final.index]={totalMs,harnessSeparateCallsKnownAbsent:matching.length>0&&!incompleteTime&&matching.every(e=>['leader','worker'].includes(e.role)),agentTimes:[...agentTimes.values()].map(({id,name,provider,intervals,partial})=>({id,name,provider,durationMs:intervals.length?unionDuration(intervals):null,partial})),
      harborMs:allIntervals.length&&!incompleteTime?Math.max(0,totalMs-unionDuration(allIntervals)):null,partialTime:incompleteTime||!allIntervals.length};
    const childParents=new Set();
    for(const e of matching) {
      if(e.purpose==='steer') continue;
      if(e.connectionMode==='api') {
        if(e.purpose!=='api-call') continue;
        childParents.add(e.parentId);
        const parent=parents.get(e.parentId);
        const sum=rowFor(parent?{...e,role:parent.role,ownerId:parent.ownerId}:e);
        add(sum,e.status==='responded'&&e.end<=turn.final.end?apiUsage(e.provider,e.usage):null);
        continue;
      }
      const sum=rowFor(e), {start,end}=e, ref=refs.get(refKey(e));
      if(!ref||!Number.isFinite(end)||end<start||end>turn.final.end) {add(sum,null);continue;}
      const key=refKey(ref);
      if(!native.has(key))native.set(key,{ref,windows:[]});
      native.get(key).windows.push({id:e.id,start,end});
      indexed.set(e.id,sum);
    }
    for(const parent of parents.values()) if(!childParents.has(parent.id))add(rowFor(parent),null);
    for(const id of turn.participants) if(![...byAgent.values()].some(row=>row.id===id)){
      const info=lookup(id); if(info&&providerNames.has(info.provider))add(rowFor({agentId:id,provider:info.provider,agentName:info.name,role:turn.assigned.has(id)?'worker':turn.leaderId===id?'leader':undefined}),null);
    }
  }
  // Sequential streams avoid unbounded descriptors/CPU on long histories.
  for(const {ref,windows} of native.values()){
    let sums;try{sums=await nativeWindowUsage(ref,windows);}catch{}
    for(const w of windows){
      const source=sums?.get(w.id),target=indexed.get(w.id);
      if(source?.observed){target.inputTokens+=source.inputTokens;target.outputTokens+=source.outputTokens;target.observed+=source.observed;target.missing+=source.missing;}
      else target.missing++;
    }
  }
  for(const [index,byAgent] of rows) result[index]=[...byAgent.values()].map(({id,name,provider,category,leader,inputTokens,outputTokens,observed,missing})=>({
    id,name,provider,category,leader,inputTokens:observed?inputTokens:null,outputTokens:observed?outputTokens:null,totalTokens:observed?inputTokens+outputTokens:null,partial:observed>0&&missing>0
  }));
  return {reports:result,statistics};
}
