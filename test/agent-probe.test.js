import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {probeAgent} from '../server/modules/accounts/agent-probe.js';
import {agentProbeMessage,agentProbeStatus} from '../apps/admin/src/features/accounts/agent-probe-ui.js';
import {setLanguage} from '../apps/admin/src/app/i18n.js';

const fakeScript=(provider,trace)=>`#!${process.execPath}
const fs=require('fs'), readline=require('readline'), args=process.argv.slice(2),p=${JSON.stringify(provider)};
const trace=${JSON.stringify(trace)}, mark=(data)=>fs.appendFileSync(trace,JSON.stringify(data)+'\\n');
mark({args,cwd:process.cwd(),pid:process.pid,sudo:!!process.env.HARBOR_SUDO_TOKEN});
const answer={status:'HARBOR_OK'}, send=(data)=>console.log(JSON.stringify(data));
let id=args[args.indexOf('--session-id')+1]||'probe-native';
for(const key of ['HARBOR_SUDO_TOKEN','SUDO_ASKPASS'])if(process.env[key])process.exit(9);
readline.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);mark({method:m.method||m.type,params:m.params});
 const reply=(result)=>send({id:m.id,result,...(p==='gemini'?{jsonrpc:'2.0'}:{})});
 if(p==='claude'&&m.type==='user'){send({type:'result',subtype:'success',session_id:id,structured_output:answer,result:JSON.stringify(answer)});return;}
 if(m.method==='initialize'){if(m.id!==undefined)reply(p==='gemini'?{protocolVersion:1,agentCapabilities:{}}:{});return;}
 if(m.method==='thread/start'){reply({thread:{id}});return;}
 if(m.method==='turn/start'){reply({turn:{id:'turn-probe'}});setTimeout(()=>{send({method:'item/completed',params:{threadId:id,turnId:'turn-probe',item:{type:'agentMessage',phase:'final_answer',text:JSON.stringify(answer)}}});send({method:'turn/completed',params:{threadId:id,turn:{id:'turn-probe',status:'completed'}}});},5);return;}
 if(m.method==='session/new'){reply({sessionId:id,modes:{currentModeId:'plan'},configOptions:[{id:'model',category:'model',currentValue:'fixture-model',options:[{value:'fixture-model'}]},{id:'reasoning',category:'thought_level',currentValue:'low',options:[{value:'low'}]}]});return;}
 if(m.method==='session/set_config_option'||m.method==='session/set_mode'){reply({});return;}
 if(m.method==='session/prompt'){send({jsonrpc:'2.0',method:'session/update',params:{sessionId:id,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(answer)}}}});reply({stopReason:'end_turn'});return;}
 if(m.id!==undefined)reply({});
});
`;
for(const provider of ['codex','claude','gemini'])test('native '+provider+' probe uses real hidden transport and configured model without sudo',async()=>{
 const root=mkdtempSync(join(tmpdir(),'probe-test-')), trace=join(root,'trace'),command=join(root,provider);
 try{
  writeFileSync(command,fakeScript(provider,trace),{mode:0o700});
  const account={id:'account-1',provider,connectionMode:'cli'};
  const accounts={cliCommand:()=>command,modelSelection:()=>({model:'fixture-model',effort:'low'}),args:()=>[],environment:()=>({unset:[],values:{HARBOR_SUDO_TOKEN:'not-granted'}})};
  const probe=await probeAgent({account,accounts,deadlineMs:5000});
  assert.equal(probe.status,'responded',JSON.stringify(probe));assert.equal(probe.verified,true);assert.equal(probe.model,'fixture-model');assert.equal(probe.effort,'low');
  const calls=readFileSync(trace,'utf8').trim().split('\n').map(JSON.parse), launch=calls[0];
  assert.equal(launch.sudo,false);assert.ok(!existsSync(launch.cwd),'temporary workspace cleaned');
  if(provider==='codex'){const start=calls.find(c=>c.method==='thread/start').params;assert.equal(start.ephemeral,true);assert.equal(start.sandbox,'read-only');assert.equal(start.model,'fixture-model');assert.equal(calls.find(c=>c.method==='turn/start').params.effort,'low');}
  if(provider==='claude'){assert.ok(launch.args.includes('--no-session-persistence'));assert.equal(launch.args[launch.args.indexOf('--tools')+1],'');assert.equal(launch.args[launch.args.indexOf('--model')+1],'fixture-model');assert.equal(launch.args[launch.args.indexOf('--effort')+1],'low');}
  if(provider==='gemini'){assert.equal(calls.find(c=>c.method==='session/set_config_option').params.value,'low');assert.ok(calls.some(c=>c.method==='session/prompt'));}
  await delay(100);assert.throws(()=>process.kill(launch.pid,0));
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('probe timeout closes the runtime, uses Team overrides, never exposes raw response or secrets',async()=>{
 let job,closed=false,reject;
 const account={id:'a',provider:'codex',connectionMode:'cli'};
 const accounts={cliCommand:()=>'/fixture/codex',modelSelection:()=>({model:'default',effort:null}),args:()=>[],environment:()=>({unset:[],values:{}})};
 const response=await probeAgent({account,agent:{model:'team-model',effort:'high'},accounts,deadlineMs:50,runtimeFactory:j=>{job=j;return{request:()=>new Promise((_,r)=>reject=r),close(){closed=true;reject?.(new Error('secret=private'));}}}});
 assert.equal(response.reason,'timeout');assert.equal(response.model,'team-model');assert.equal(response.effort,'high');assert.ok(closed);assert.ok(!existsSync(job.path));assert.ok(!JSON.stringify(response).includes('private'));
 assert.equal(job.members[0].accessMode,'default');assert.equal(job.fullServerAccess,false);
 setLanguage('vi');assert.match(agentProbeMessage(response),/không phản hồi/);assert.match(agentProbeStatus(response,String),/data-probe-tone="error"/);
});
