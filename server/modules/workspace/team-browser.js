import {browserAction} from '../../../runtime/team-browser/actions.mjs';
import {createServer} from 'node:net';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
import {join} from 'node:path';
import {existsSync,lstatSync,readFileSync,writeFileSync,unlinkSync,chmodSync} from 'node:fs';

const error=(status,message)=>Object.assign(Error(message),{status});
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,100}$/.test(id);
const match=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export const browserCapabilityName='team-browser-capability.json';
export function createTeamBrowser({dataDir,findRun,fetcher=fetch}) {
 const configFile=join(dataDir,'team-browser-runtime.json'),socket=join(dataDir,'team-browser.sock');
 let bridge, bridgeStarting;const known=new Set(), activeStreams=new Set();
 const validRuntime=c=>c&&Number.isInteger(c.port)&&c.port>=1024&&c.port<=65535&&/^[a-f0-9]{64}$/.test(c.token);
 const config=()=>{
  try{const info=lstatSync(configFile);if(!info.isFile()||info.isSymbolicLink()||info.size>2048)return null;const c=JSON.parse(readFileSync(configFile,'utf8'));return validRuntime(c)?{...c,legacy:validRuntime(c.legacy)?c.legacy:null}:null;}catch{return null;}
 };
 const record=id=>{if(!validId(id))throw error(404,'Không tìm thấy phiên Team.');const r=findRun(id);if(!r||r.archivedAt||!validId(r.id))throw error(404,'Không tìm thấy phiên Team.');return r;};
 const capFile=id=>join(dataDir,'team-runs',id,browserCapabilityName);
 const chooseRuntime=(c,cap)=>{
  if(!c||!cap)return c;
  const version=cap.runtimeVersion||1;
  if(version===(c.version||1))return c;
  if(version===1&&c.legacy)return c.legacy;
  if(validRuntime(c.previous?.[version]))return c.previous[version];
  return c;
 };
 function capability(id,write=false){
  const file=capFile(id);try{const info=lstatSync(file);if(!info.isFile()||info.isSymbolicLink()||info.size>2048)throw Error();const d=JSON.parse(readFileSync(file,'utf8'));if(d.runId===id&&d.socket===socket&&/^[a-f0-9]{64}$/.test(d.token))return d;return null;}catch{}
  if(!write)return null;
  const d={runId:id,socket,token:randomBytes(32).toString('hex'),runtimeVersion:config()?.version||1};
  try{writeFileSync(file,JSON.stringify(d),{mode:0o600,flag:'wx'});return d;}catch{return capability(id,false);}
 }
 async function ensureBridge(){
  if(bridge)return;if(bridgeStarting)return bridgeStarting;
  bridgeStarting=new Promise((resolve,reject)=>{
   // A service restart can leave a Unix socket. Only remove a socket, never a path supplied by a user.
   if(existsSync(socket)){if(!lstatSync(socket).isSocket())return reject(error(409,'Browser bridge path is invalid.'));unlinkSync(socket);}
   const server=createServer(client=>{
    let data='';client.setTimeout(40_000,()=>client.destroy());
    client.on('error',()=>{});
    client.on('data',async chunk=>{
      data+=chunk.toString('utf8');if(data.length>20000)return client.destroy();
      if(!data.includes('\n'))return;
      client.pause();
      try{
       const message=JSON.parse(data.split('\n')[0]);const {runId,token,action}=message;
       const r=record(runId);const cap=capability(r.id);
       if(!cap||!match(cap.token,token)||r.requiresMemberConfiguration||!['running','idle'].includes(r.status))throw error(403,'Không được phép dùng Browser của phiên này.');
       if(['close','open','resize','dialog-accept','dialog-dismiss'].includes(action?.action))throw error(403,'Mở và đóng Browser từ giao diện Harbor.');
       const out=await invoke(r,action,false);
       // Agent receives the accessibility snapshot, not raw cookies, network or CDP.
       const {screenshot,...rest}=out;client.end(JSON.stringify({ok:true,...rest,...(message.wantImage===true&&action?.action==='snapshot'&&screenshot?{screenshot}:{})})+'\n');
      }catch(e){client.end(JSON.stringify({ok:false,error:e.status?e.message:'Browser không khả dụng.'})+'\n');}
    });
   });
   server.maxConnections=24; server.on('error',reject);
   server.listen(socket,()=>{try{chmodSync(socket,0o600);bridge=server;resolve();}catch(e){server.close();reject(e);}});
  }).finally(()=>{bridgeStarting=null;});return bridgeStarting;
 }
 async function invoke(r,body,ui=true){
  let a;try{a=browserAction(body);}catch{throw error(400,'Thao tác hoặc URL không hợp lệ (chỉ HTTP/HTTPS công khai).');}
  const existingCap=capability(r.id),c=chooseRuntime(config(),existingCap);
  if(a.action==='close'){for(const file of [capFile(r.id),join(dataDir,'team-runs',r.id,'browser-observation.jpg')])try{if(lstatSync(file).isFile())unlinkSync(file);}catch{}known.delete(r.id);}
  if(!c)return{available:false,opened:false,error:'Admin cần cài Browser runtime trên máy chủ: agent-harbor browser-setup'};
  if(!ui&&!capability(r.id))throw error(403,'Mở Browser của task trong Harbor trước.');
  const id=createHmac('sha256',c.token).update(r.id).digest('hex');
  let response;
  try{response=await fetcher('http://127.0.0.1:'+c.port+'/session/'+id,{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({...a,...(ui&&body.light===true?{light:true}:{})}),signal:AbortSignal.timeout(35000)});}catch{return{available:false,opened:false,error:'Browser runtime chưa chạy trên máy chủ. Liên hệ Admin.'};}
  if(!response.ok){
    const detail=await response.json().catch(()=>({}));
    const knownErrors=['Tab đã đổi. Hãy thử lại trên tab đang hiển thị.','Khung browser đã đổi kích thước. Bấm lại vào ảnh mới.','Website đang chờ xác nhận hộp thoại.','Hộp thoại đã đóng.','Browser có quá nhiều thao tác đang chờ.','Tab đã đóng.','Tối đa 6 tab.'];
    throw error(response.status===409?409:response.status===429?429:400,knownErrors.includes(detail.error)?detail.error:response.status===409?'Browser đang bận.':'Không thực hiện được thao tác Browser.');
  }
  const result=await response.json();
  if(ui&&a.action==='open'&&result.opened===true){await ensureBridge();if(!capability(r.id,true))throw error(409,'Không tạo được quyền Browser riêng.');known.add(r.id);}
  // Only bounded known fields are forwarded; no raw headers, cookies or CDP.
  return {available:true,legacyRuntime:Boolean(config()?.legacy&&existingCap&&(existingCap.runtimeVersion||1)===1),qualityUpgradeAvailable:Boolean(config()?.version===3&&existingCap?.runtimeVersion===2),opened:result.opened===true,index:result.index||0,tabId:typeof result.tabId==='string'?result.tabId.slice(0,36):'',dialog:result.dialog&&typeof result.dialog.id==='string'?{id:result.dialog.id.slice(0,36),type:String(result.dialog.type).slice(0,20),message:String(result.dialog.message||'').slice(0,500)}:null,tabs:Array.isArray(result.tabs)?result.tabs.slice(0,6).map(t=>({index:t.index,id:typeof t.id==='string'?t.id.slice(0,36):'',title:String(t.title||'').slice(0,100),url:String(t.url||'').slice(0,2048)})):[],width:Math.max(360,Math.min(1440,Number(result.width)||1280)),height:Math.max(400,Math.min(1100,Number(result.height)||800)),url:String(result.url||'').slice(0,2048),title:String(result.title||'').slice(0,100),tree:String(result.tree||'').slice(0,14000),screenshot:typeof result.screenshot==='string'&&result.screenshot.length<=2*1024*1024?result.screenshot:null};
 }
 async function run(id,body){const r=record(id);if(body?.action!=='snapshot'&&body?.action!=='close'&&(!r.canContinue||r.requiresMemberConfiguration||['paused','pausing','stopped','hibernated'].includes(r.status)))throw error(403,'Task đang tạm dừng hoặc chưa khả dụng.');return invoke(r,body);}
 // Raw framed stream stays inside the existing authenticated same-origin routes.
 async function stream(id,res,canView){
   const r=record(id),cap=capability(r.id),c=chooseRuntime(config(),cap);
   if(!c||!cap||!canView())throw error(404,'Browser chưa mở.');
   const key=createHmac('sha256',c.token).update(r.id).digest('hex');
   if(activeStreams.size>=24)throw error(429,'Có quá nhiều người xem Browser.');
   const abort=new AbortController();activeStreams.add(abort);
   const onClose=()=>abort.abort();res.on('close',onClose);
   const connectTimer=setTimeout(()=>abort.abort(),5000);
   const verify=setInterval(()=>{try{record(id);if(!capability(r.id)||!canView())abort.abort();}catch{abort.abort();}},5000);verify.unref();
   try{
     const response=await fetcher('http://127.0.0.1:'+c.port+'/session/'+key+'/stream',{headers:{Authorization:'Bearer '+c.token},signal:abort.signal});
     clearTimeout(connectTimer);
     if(!response.ok||!response.body||!response.headers.get('content-type')?.startsWith('application/x-harbor-browser-stream'))throw error(404,'Browser realtime chưa khả dụng.');
     if(!canView())throw error(403,'Không được phép xem Browser.');
     res.set({'Content-Type':'application/x-harbor-browser-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no','Content-Encoding':'identity'});
     res.flushHeaders();
     await pipeline(Readable.fromWeb(response.body),res,{signal:abort.signal});
   }catch(e){if(!res.headersSent&&!res.destroyed)throw e.status?e:error(503,'Browser realtime chưa khả dụng.');}
   finally{clearTimeout(connectTimer);clearInterval(verify);res.off('close',onClose);activeStreams.delete(abort);abort.abort();}
 }
 const cleanup=setInterval(()=>{for(const id of known){try{const shot=join(dataDir,'team-runs',id,'browser-observation.jpg'),info=lstatSync(shot,{throwIfNoEntry:false});if(info?.isFile()&&Date.now()-info.mtimeMs>300000)unlinkSync(shot);}catch{}try{record(id);}catch{void invoke({id},{action:'close'}).catch(()=>{});known.delete(id);}}},15000);cleanup.unref();
 return {run,stream,async close(){clearInterval(cleanup);for(const stream of activeStreams)stream.abort();if(bridge){await new Promise(resolve=>bridge.close(resolve));try{if(lstatSync(socket).isSocket())unlinkSync(socket);}catch{}}}};
}
