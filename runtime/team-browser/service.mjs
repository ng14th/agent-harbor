import http from 'node:http';
import {timingSafeEqual,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {browserAction, WIDTH, HEIGHT} from './actions.mjs';
import {publishPacket, refreshCapture, stopCapture, encodeFrame, writeLatest, DEVICE_SCALE} from './frame-stream.mjs';
const token=process.env.HARBOR_BROWSER_TOKEN;
if(!/^[a-f0-9]{64}$/.test(token||''))throw Error('Missing runtime token');
let browserPromise;
const sessions=new Map(),queues=new Map();
const authorized=req=>{const v=String(req.headers.authorization||'');const expected='Bearer '+token;return Buffer.byteLength(v)===Buffer.byteLength(expected)&&timingSafeEqual(Buffer.from(v),Buffer.from(expected));};
const err=(status,message)=>Object.assign(Error(message),{status});
async function browser(){
 if(!browserPromise)browserPromise=chromium.launch({headless:true,chromiumSandbox:true,proxy:{server:'http://egress:8088',bypass:'<-loopback>'},args:['--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--disable-background-networking'],env:{PATH:process.env.PATH,HOME:'/home/pwuser',LANG:'en_US.UTF-8',PLAYWRIGHT_BROWSERS_PATH:'/ms-playwright'}}).then(b=>{b.on('disconnected',()=>{for(const s of sessions.values())for(const res of s.viewers)res.end();sessions.clear();browserPromise=null});return b;}).catch(e=>{browserPromise=null;throw e});
 return browserPromise;
}
async function safeTitle(s,page){
 let timer;try{return await Promise.race([page.title().then(value=>{s.titles.set(page,value.slice(0,100));return value.slice(0,100);}).catch(()=>s.titles.get(page)||''),new Promise(resolve=>timer=setTimeout(()=>resolve(s.titles.get(page)||''),300))]);}finally{clearTimeout(timer);}
}
async function metadata(s){
 if(!s)return {opened:false};
 const pages=[...s.pages],tabs=await Promise.all(pages.map(async(p,index)=>({index,id:s.ids.get(p),title:await safeTitle(s,p),url:p.url().slice(0,2048)})));
 const active=s.pages[s.index],tab=tabs.find(row=>row.id===s.ids.get(active));
 return {opened:true,index:s.index,tabId:s.ids.get(active)||'',tabs,width:s.width,height:s.height,title:tab?.title||'',url:active?.url().slice(0,2048)||'',pageCrashed:!!(active&&s.crashed.has(active)),dialog:s.dialog?{id:s.dialog.id,type:s.dialog.type,message:s.dialog.message}:null};
}
function notify(s){
 if(!s.viewers.size)return;
 const rev=++s.metaRevision;
 void metadata(s).then(value=>{if(rev===s.metaRevision)publishPacket(s,{type:'state',...value});}).catch(()=>{});
}
function switchCapture(s,force=false){
 if(force)s.capturePage=null;
 void refreshCapture(s);
 notify(s);
}
async function make(id){
 if(sessions.size>=6||queues.size>6)throw err(429,'Browser vượt số phiên cho phép.');
 const ctx=await (await browser()).newContext({viewport:{width:WIDTH,height:HEIGHT},deviceScaleFactor:DEVICE_SCALE,acceptDownloads:false,serviceWorkers:'block'});
 const s={ctx,pages:[],ids:new WeakMap(),titles:new WeakMap(),crashed:new WeakSet(),index:0,last:Date.now(),width:WIDTH,height:HEIGHT,viewers:new Set(),seq:0,generation:0,metaRevision:0,capture:null,capturePage:null,captureTask:null,dialog:null};sessions.set(id,s);
 ctx.on('page',p=>{
   if(s.pages.length>=6){void p.close();return;}
   s.ids.set(p,randomUUID());s.pages.push(p);s.index=s.pages.length-1;
   // A site-created OAuth/login popup is an ordinary isolated tab; follow it.
   void p.setViewportSize({width:s.width,height:s.height}).catch(()=>{});
   p.on('framenavigated',f=>{if(f===p.mainFrame())notify(s);});
   p.on('domcontentloaded',()=>notify(s));
   p.on('crash',()=>{s.crashed.add(p);if(s.pages[s.index]===p)switchCapture(s,true);else notify(s);});
   p.on('close',()=>{
     const old=s.pages[s.index],i=s.pages.indexOf(p);if(i>=0)s.pages.splice(i,1);
     const retained=s.pages.indexOf(old);s.index=retained>=0?retained:Math.min(Math.max(0,i),Math.max(0,s.pages.length-1));switchCapture(s);
   });
   p.on('dialog',d=>{
     if(s.dialog){void d.dismiss().catch(()=>{});return;}
     const entry={dialog:d,id:randomUUID(),type:d.type(),message:d.message().slice(0,500)};
     s.dialog=entry;notify(s);
     entry.timer=setTimeout(()=>{if(s.dialog===entry){s.dialog=null;void d.dismiss().catch(()=>{});notify(s);}},90000);entry.timer.unref();
   });
   switchCapture(s);
 });
 await ctx.route('**/*',route=>{const u=route.request().url();return /^(https?:|data:|blob:)/i.test(u)?route.continue():route.abort()});
 await ctx.newPage();return s;
}
async function close(id){
 const s=sessions.get(id);if(s){sessions.delete(id);for(const res of s.viewers)res.end();s.viewers.clear();if(s.dialog){clearTimeout(s.dialog.timer);void s.dialog.dialog.dismiss().catch(()=>{});s.dialog=null;}await stopCapture(s);await s.ctx.close().catch(()=>{});}
}
function checkTarget(s,p,a){
 if(a.targetTab&&a.targetTab!==s.ids.get(p))throw err(409,'Tab đã đổi. Hãy thử lại trên tab đang hiển thị.');
 if(a.viewportWidth&&(a.viewportWidth!==s.width||a.viewportHeight!==s.height))throw err(409,'Khung browser đã đổi kích thước. Bấm lại vào ảnh mới.');
}
async function dialogAction(id,a){
 const s=sessions.get(id),entry=s?.dialog;
 if(!entry||entry.id!==a.dialogId)throw err(409,'Hộp thoại đã đóng.');
 clearTimeout(entry.timer);s.dialog=null;
 if(a.action==='dialog-accept')await entry.dialog.accept(a.text||'');else await entry.dialog.dismiss();
 notify(s);return metadata(s);
}
// A renderer can die while its authenticated browser context survives. On an
// explicit navigation, replace only that unusable tab, never the context.
async function navigateTab(s,p,url,light=false){
 const replace=async old=>{
  const index=s.pages.indexOf(old);
  if(index>=0){await old.close().catch(()=>{});}
  const next=await s.ctx.newPage();await next.setViewportSize({width:s.width,height:s.height});
  s.index=s.pages.indexOf(next);switchCapture(s);return next;
 };
 let retried=false;
 if(s.crashed.has(p)||p.isClosed()){p=await replace(p);retried=true;}
 const options={waitUntil:light?'commit':'domcontentloaded',timeout:light?12000:20000};
 try{await p.goto(url,options);return p;}
 catch(e){
  if(!retried&&(s.crashed.has(p)||p.isClosed()||/page crashed/i.test(String(e.message)))){
   p=await replace(p);await p.goto(url,options);return p;
  }
  throw e;
 }
}
async function action(id,body){
 const a=browserAction(body);
 if(a.action==='dialog-accept'||a.action==='dialog-dismiss')return dialogAction(id,a);
 if(a.action==='close'){await close(id);return{opened:false};}
 let s=sessions.get(id);
 if(!s&&a.action==='snapshot')return{opened:false};
 if(!s)s=await make(id);
 s.last=Date.now();
 if(!s.pages.length)await s.ctx.newPage();
 let p=s.pages[s.index];checkTarget(s,p,a);
 if(s.dialog&&a.action!=='snapshot')throw err(409,'Website đang chờ xác nhận hộp thoại.');
 if(a.action==='new-tab'){if(s.pages.length>=6)throw err(429,'Tối đa 6 tab.');p=await s.ctx.newPage();await p.setViewportSize({width:s.width,height:s.height});s.index=s.pages.indexOf(p);if(a.url)await p.goto(a.url,{waitUntil:'domcontentloaded',timeout:20000});switchCapture(s);}
 else if(a.action==='select-tab'){if(!s.pages[a.index])throw err(409,'Tab đã đóng.');s.index=a.index;p=s.pages[s.index];switchCapture(s);}
 else if(a.action==='close-tab'){if(!s.pages[a.index])throw err(409,'Tab đã đóng.');await s.pages[a.index].close();if(!s.pages.length)await s.ctx.newPage();p=s.pages[s.index];}
 else if(a.action==='navigate')p=await navigateTab(s,p,a.url,body.light===true);
 else if(a.action==='back')await p.goBack({waitUntil:'domcontentloaded',timeout:15000}).catch(()=>{});
 else if(a.action==='forward')await p.goForward({waitUntil:'domcontentloaded',timeout:15000}).catch(()=>{});
 else if(a.action==='reload'){if(s.crashed.has(p)||p.isClosed()){const oldUrl=p.url();p=await navigateTab(s,p,/^https?:/i.test(oldUrl)?oldUrl:'about:blank',body.light===true);}else await p.reload({waitUntil:body.light===true?'commit':'domcontentloaded',timeout:15000});}
 else if(a.action==='resize'){s.width=a.width;s.height=a.height;await Promise.all(s.pages.map(page=>page.setViewportSize({width:s.width,height:s.height})));switchCapture(s,true);}
 else if(a.action==='click'){if(a.x>=s.width||a.y>=s.height)throw err(409,'Vị trí nằm ngoài Browser.');await p.mouse.click(a.x,a.y);}
 else if(a.action==='type')await p.keyboard.insertText(a.text);
 else if(a.action==='key')await p.keyboard.press(a.key);
 else if(a.action==='scroll')await p.mouse.wheel(0,a.delta);
 else if(a.action==='click-text')await p.getByText(a.text,{exact:true}).first().click({timeout:5000});
 else if(a.action==='fill-label')await p.getByLabel(a.label,{exact:true}).first().fill(a.text,{timeout:5000});
 p=s.pages[s.index]||p;notify(s);
 const state=await metadata(s);
 // UI actions return promptly; screencast runs independently. CLI snapshots
 // retain the detailed tree and screenshot when explicitly requested.
 if(body.light===true&&a.action!=='open')return state;
 const tree=body.light===true?'':(await p.locator('body').ariaSnapshot({timeout:2000}).catch(()=>'' )).slice(0,14000);
 const shot=await p.screenshot({type:'jpeg',quality:90,timeout:4000}).catch(()=>null);
 return {...state,tree,screenshot:shot?.toString('base64')||null};
}
async function read(req){let size=0,data='';for await(const chunk of req){size+=chunk.length;if(size>16384)throw err(413,'Request too large');data+=chunk;}return JSON.parse(data||'{}')}
function enqueue(id,body){
 let q=queues.get(id);
 if(!q){q={tail:Promise.resolve(),count:0};queues.set(id,q);}
 if(q.count>=12)return Promise.reject(err(429,'Browser có quá nhiều thao tác đang chờ.'));
 q.count++;const result=q.tail.catch(()=>{}).then(()=>action(id,body));q.tail=result;
 return result.finally(()=>{if(!--q.count)queues.delete(id);});
}
async function view(id,res){
 const s=sessions.get(id);if(!s)return false;
 if(s.viewers.size>=4)throw err(429,'Quá nhiều người xem Browser.');
 res.writeHead(200,{'content-type':'application/x-harbor-browser-stream','cache-control':'no-store, no-transform','x-accel-buffering':'no','content-encoding':'identity'});
 res.flushHeaders();s.viewers.add(res);s.last=Date.now();
 res.on('close',()=>{s.viewers.delete(res);if(!s.viewers.size){s.capturePage=null;void refreshCapture(s);}});
 writeLatest(res,encodeFrame({type:'state',...(await metadata(s))}));
 if(s.lastFramePacket)writeLatest(res,s.lastFramePacket);
 void refreshCapture(s);
 return true;
}
const server=http.createServer({maxHeaderSize:8192,requestTimeout:45000},async(req,res)=>{
 const reply=(code,data)=>{if(res.headersSent){res.end();return;}res.writeHead(code,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));};
 if(!authorized(req))return reply(401,{error:'Unauthorized'});
 if(req.url==='/health'&&req.method==='GET')return reply(200,{ready:true,streamVersion:1,qualityVersion:2,activeSessions:sessions.size});
 const stream=req.url?.match(/^\/session\/([a-f0-9]{64})\/stream$/)?.[1];
 if(stream&&req.method==='GET'){try{if(!await view(stream,res))reply(404,{error:'Browser chưa mở.'});}catch(e){reply(e.status||400,{error:e.status?e.message:'Không mở được stream.'});}return;}
 const id=req.url?.match(/^\/session\/([a-f0-9]{64})$/)?.[1];
 if(!id||req.method!=='POST')return reply(404,{error:'Not found'});
 try{const body=await read(req);const a=browserAction(body);
  if(['dialog-accept','dialog-dismiss'].includes(a.action))reply(200,await dialogAction(id,a));
  else if(a.action==='snapshot'&&body.light===true)reply(200,await metadata(sessions.get(id)));
  else reply(200,await enqueue(id,body));
 }catch(e){reply(e.status||400,{error:e.status?e.message:'Không thực hiện được thao tác browser. Kiểm tra URL, kết nối hoặc mạng công khai.'});}
});
export {make, action, close, enqueue, view, sessions, browser};
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){server.listen(8090,'0.0.0.0');
setInterval(()=>{for(const[id,s]of sessions){if(s.viewers.size){s.last=Date.now();notify(s);}else if(!queues.has(id)&&Date.now()-s.last>20*60*1000)void close(id)}},2000).unref();
}
