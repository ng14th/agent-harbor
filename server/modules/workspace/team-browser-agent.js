// CLI bridge for the current Leader. The per-run capability is never printed.
import net from 'node:net';
import {readFileSync,lstatSync,writeFileSync,renameSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {browserAction} from '../../../runtime/team-browser/actions.mjs';
const [file,command,...args]=process.argv.slice(2);
const actions={snapshot:()=>({action:'snapshot'}),screenshot:()=>({action:'snapshot'}),navigate:()=>({action:'navigate',url:args[0]}),back:()=>({action:'back'}),forward:()=>({action:'forward'}),reload:()=>({action:'reload'}),'new-tab':()=>({action:'new-tab',url:args[0]}),'select-tab':()=>({action:'select-tab',index:Number(args[0])}),'close-tab':()=>({action:'close-tab',index:Number(args[0])}),click:()=>({action:'click',x:Number(args[0]),y:Number(args[1])}),type:()=>({action:'type',text:args.join(' ')}),key:()=>({action:'key',key:args[0]}),scroll:()=>({action:'scroll',delta:Number(args[0])}),'click-text':()=>({action:'click-text',text:args.join(' ')}),'fill-label':()=>({action:'fill-label',label:args[0],text:args.slice(1).join(' ')})};
try{
 const info=lstatSync(file);if(!info.isFile()||info.isSymbolicLink()||info.size>2048||!Object.hasOwn(actions,command))throw Error();
 const cap=JSON.parse(readFileSync(file,'utf8')),action=browserAction(actions[command]());
 const s=net.createConnection(cap.socket);let response='';
 s.setTimeout(40000,()=>{s.destroy();console.error('Browser request timed out');process.exitCode=1;});
 s.on('connect',()=>s.write(JSON.stringify({runId:cap.runId,token:cap.token,action,wantImage:command==='screenshot'})+'\n'));
 s.on('data',chunk=>{response+=chunk;if(response.length>(command==='screenshot'?2200000:30000))s.destroy();});
 s.on('error',()=>{console.error('Browser unavailable; open the Browser panel for this task.');process.exitCode=1;});
 s.on('end',()=>{try{const r=JSON.parse(response);if(r.screenshot){const encoded=r.screenshot;delete r.screenshot;if(command==='screenshot'&&/^[A-Za-z0-9+/=]+$/.test(encoded)&&encoded.length<=2097152){const target=join(dirname(file),'browser-observation.jpg'),temp=target+'.'+randomUUID();writeFileSync(temp,Buffer.from(encoded,'base64'),{mode:0o600,flag:'wx'});renameSync(temp,target);r.imagePath=target;}}console.log(JSON.stringify(r,null,2));if(!r.ok)process.exitCode=1;}catch{console.error('Browser unavailable');process.exitCode=1;}});
}catch{console.error('Usage: team-browser-agent.js <current capability file> snapshot|screenshot|navigate|click-text|fill-label|click|type|key|scroll|back|forward|reload|new-tab|select-tab|close-tab');process.exitCode=1;}
