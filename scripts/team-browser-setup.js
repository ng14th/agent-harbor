import { teamBrowserEnabled } from '../common/team-browser-feature.js';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync, lstatSync, existsSync, renameSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {createServer} from 'node:net';
if(!teamBrowserEnabled){console.error('Team Browser is temporarily disabled.');process.exit(1);}
const root=resolve(process.env.DATA_DIR||join(homedir(),'.local/share/terminal-monitor'));
mkdirSync(root,{recursive:true,mode:0o700});
const file=join(root,'team-browser-runtime.json');
const valid=c=>Number.isInteger(c?.port)&&c.port>=1024&&c.port<=65535&&/^[a-f0-9]{64}$/.test(c.token);
let current=null;
if(existsSync(file)){
 if(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw Error('Invalid browser runtime config');
 current=JSON.parse(readFileSync(file,'utf8'));if(!valid(current))throw Error('Invalid browser runtime config');
}
async function freePort(preferred){
 const server=createServer();
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(preferred,'127.0.0.1',resolve);});}
 catch{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
// Upgrade in parallel: never restart a browser containing a user's login.
const config=current?.version===3?current:{
 version:3,port:await freePort(current?4389:4387),token:randomBytes(32).toString('hex'),
 ...(current?{legacy:current.version===2?current.legacy:{port:current.port,token:current.token},
 ...(current.version===2?{previous:{2:{port:current.port,token:current.token}}}:{})}:{})
};
const cwd=fileURLToPath(new URL('../runtime/team-browser',import.meta.url));
const result=spawnSync('docker',['compose','-p','agent-harbor-team-browser-v3','up','-d','--build'],{cwd,env:{...process.env,HARBOR_BROWSER_PORT:String(config.port),HARBOR_BROWSER_TOKEN:config.token},stdio:'inherit'});
if(result.status!==0)process.exit(result.status||1);
for(let i=0;i<25;i++){
 try{
  const r=await fetch('http://127.0.0.1:'+config.port+'/health',{headers:{Authorization:'Bearer '+config.token},signal:AbortSignal.timeout(2000)});
  if(r.ok&&(await r.json()).qualityVersion===2){
   const temp=file+'.'+randomBytes(8).toString('hex');try{writeFileSync(temp,JSON.stringify(config),{mode:0o600,flag:'wx'});renameSync(temp,file);}finally{if(existsSync(temp))unlinkSync(temp);}
   console.log('Agent Harbor HD realtime browser ready (loopback only).'+(config.legacy?' Existing browser sessions remain on the previous runtime until closed.':''));
   process.exit(0);
  }
 }catch{}
 await new Promise(r=>setTimeout(r,1000));
}
throw Error('Realtime browser runtime did not start; previous settings preserved.');
