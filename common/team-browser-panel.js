import {createBrowserFrameDecoder} from './browser-frame-decoder.js';
// Shared Admin/Employee browser viewer. Stream is authenticated same-origin;
// website HTML, CDP and login cookies never enter Harbor's origin.
export function mountTeamBrowserPanel(parent,{api,endpoint,streamEndpoint=null,onClose,onAsk,translate=value=>value}) {
 const panel=document.createElement('aside');panel.className='harbor-browser-panel';panel.setAttribute('aria-label','Browser');
 panel.innerHTML=`<header class="harbor-browser-header"><strong>Browser</strong><span class="harbor-browser-host">Server <span data-browser-live></span></span><button type="button" data-browser-hide aria-label="Close browser panel" title="Close panel">×</button></header>
 <div class="harbor-browser-tabs" role="group" aria-label="Browser tabs"><div data-browser-tabs></div><button type="button" data-browser-new title="New tab" aria-label="New tab">+</button></div>
 <form class="harbor-browser-address" data-browser-address><button type="button" data-browser-action="back" title="Back" aria-label="Back">‹</button><button type="button" data-browser-action="forward" title="Forward" aria-label="Forward">›</button><button type="button" data-browser-action="reload" title="Reload" aria-label="Reload">↻</button><input type="text" inputmode="url" spellcheck="false" autocomplete="off" aria-label="URL" placeholder="https://example.com"><button type="submit" data-browser-go>Go</button></form>
 <p data-browser-status role="status" class="harbor-browser-status">Đang kết nối server browser…</p>
 <div data-browser-dialog class="harbor-browser-dialog" hidden><strong>Website yêu cầu xác nhận</strong><p data-browser-dialog-message></p><input data-browser-dialog-input type="text" aria-label="Dialog input" autocomplete="off" hidden><div><button type="button" data-browser-dialog-dismiss>Hủy</button><button type="button" data-browser-dialog-accept>Đồng ý</button></div></div>
 <div class="harbor-browser-stage"><canvas data-browser-canvas tabindex="0" aria-label="Live server browser" width="1280" height="800" hidden></canvas><img data-browser-image tabindex="0" alt="Server browser screenshot" draggable="false" hidden><div data-browser-placeholder>Browser chạy trên máy chủ và được tách riêng theo task.</div></div>
 <form class="harbor-browser-input" data-browser-input><input type="text" autocomplete="off" spellcheck="false" aria-label="Text to enter in browser" placeholder="Nhập văn bản vào ô đang chọn"><button type="button" data-browser-secret aria-label="Ẩn nội dung gõ" aria-pressed="false" title="Ẩn nội dung gõ">◉</button><button type="submit">Nhập</button><button type="button" data-browser-key="Enter">↵</button><button type="button" data-browser-key="Backspace" aria-label="Backspace">⌫</button><button type="button" data-browser-key="Tab">Tab</button><button type="button" data-browser-scroll="-620" aria-label="Scroll up">↑</button><button type="button" data-browser-scroll="620" aria-label="Scroll down">↓</button></form>
 <footer class="harbor-browser-footer"><button type="button" data-browser-ask>Yêu cầu agent</button><button type="button" data-browser-retry hidden>Mở browser</button><button type="button" data-browser-end>Đóng browser</button></footer>`;
 parent.append(panel);parent.classList.add('harbor-browser-open');
 const q=sel=>panel.querySelector(sel),canvas=q('[data-browser-canvas]'),image=q('[data-browser-image]'),url=q('[data-browser-address] input'),status=q('[data-browser-status]'),retry=q('[data-browser-retry]'),live=q('[data-browser-live]');
 const tabs=q('[data-browser-tabs]'),input=q('[data-browser-input] input'),ctx=canvas.getContext('2d',{alpha:false});
 let closed=false,opened=false,lastUrl='',tabSignature='',timer,viewportWidth=1280,viewportHeight=800,requestedSize='',resizeTimer;
 const crashNotice='Tab gặp lỗi. Nhấn Reload hoặc nhập URL rồi Enter để mở lại, phiên đăng nhập vẫn được giữ.';
 let qualityUpgradeAvailable=false,userError='',missingFrameSince=0,lastFallback=0,pendingAddress='';
 let activeTab='',displayedTab='',displayWidth=1280,displayHeight=800,streamAbort=null,streamActive=false,streamUnsupported=false,lastStreamTry=0,dialog=null;
 let actionTail=Promise.resolve(),queued=0,snapshotBusy=false,revision=0,framePending=null,decoding=false,rendered=0,fpsClock=performance.now(),lastFrame=0,fpsTimer;
 let accumulatedScroll=0,scrollTimer,typed='',typedTarget=null,typeTimer;
 const stateText={server:'Browser chạy trên server · Agent dùng cùng phiên',closed:'Browser đã đóng.',busy:'Đang thực hiện thao tác…'};
 for(const node of panel.querySelectorAll('[data-browser-ask],[data-browser-retry],[data-browser-end],[data-browser-go],[data-browser-input] button[type=submit]'))node.textContent=translate(node.textContent);
 function buttons(){
   for(const b of panel.querySelectorAll('[data-browser-action],[data-browser-new],[data-browser-go],[data-browser-input] button,[data-browser-end]'))b.disabled=!opened||queued>=12;
   url.disabled=!opened;input.disabled=!opened;retry.disabled=queued>0;
 }
 function hideFrame(){missingFrameSince=performance.now();canvas.hidden=true;image.hidden=true;image.removeAttribute('src');displayedTab='';q('[data-browser-placeholder]').hidden=false;}
 function render(value,fromStream=false,fromFallback=false){
   if(closed||!panel.isConnected)return;
   opened=!!value.opened;retry.hidden=opened;if(value.qualityUpgradeAvailable!==undefined)qualityUpgradeAvailable=value.qualityUpgradeAvailable;
   if(value.pageCrashed){userError=crashNotice;}else if(value.pageCrashed===false&&userError===crashNotice){userError='';}
   if(!queued||!opened||value.error)status.textContent=value.error||userError||translate(value.legacyRuntime?'Phiên Browser cũ vẫn được giữ. Đóng Browser rồi mở lại để dùng realtime (có thể cần đăng nhập lại).':opened?(qualityUpgradeAvailable?'Phiên hiện tại được giữ; mở Browser mới để dùng HD (nếu đã đăng nhập, không cần đóng ngay).':stateText.server):stateText.closed);
   if(!opened){hideFrame();tabs.replaceChildren();tabSignature='';buttons();return;}
   viewportWidth=value.width||1280;viewportHeight=value.height||800;
   activeTab=value.tabId||'';
   if(activeTab&&displayedTab&&activeTab!==displayedTab)hideFrame();
   if(value.url!==lastUrl&&document.activeElement!==url){url.value=value.url==='about:blank'?'':value.url;lastUrl=value.url;}
   if(!fromStream&&(!streamActive||fromFallback)&&typeof value.screenshot==='string'&&/^[A-Za-z0-9+/=]+$/.test(value.screenshot)&&value.screenshot.length<=2*1024*1024){
     displayWidth=viewportWidth;displayHeight=viewportHeight;displayedTab=activeTab;
     image.style.aspectRatio=displayWidth+'/'+displayHeight;image.src='data:image/jpeg;base64,'+value.screenshot;
     canvas.hidden=true;image.hidden=false;missingFrameSince=0;q('[data-browser-placeholder]').hidden=true;
   }
   const signature=JSON.stringify([value.index,value.tabs]);if(signature!==tabSignature){tabSignature=signature;tabs.replaceChildren();for(const t of value.tabs||[]){
     const wrap=document.createElement('span');wrap.className='harbor-browser-tab';wrap.dataset.active=String(t.index===value.index);
     const choose=document.createElement('button');choose.type='button';choose.textContent=t.title|| (t.url==='about:blank'?'New tab':t.url);choose.title=t.url;choose.setAttribute('aria-pressed',String(t.index===value.index));choose.onclick=()=>act({action:'select-tab',index:t.index});
     const x=document.createElement('button');x.type='button';x.textContent='×';x.setAttribute('aria-label','Close tab');x.onclick=()=>act({action:'close-tab',index:t.index});wrap.append(choose,x);tabs.append(wrap);
   }}
   if(dialog?.id!==value.dialog?.id){
     dialog=value.dialog||null;q('[data-browser-dialog]').hidden=!dialog;q('[data-browser-dialog-message]').textContent=dialog?.message||'';
     const field=q('[data-browser-dialog-input]');field.value='';field.hidden=dialog?.type!=='prompt';
   }
   buttons();
 }
 function paint(header,jpeg){
   if(closed||!opened||!header.tabId||!jpeg.length)return;
   if(header.tabId!==activeTab){activeTab=header.tabId;hideFrame();}
   framePending={header,jpeg};if(decoding)return;
   decoding=true;
   const next=async()=>{
    const frame=framePending;framePending=null;
    if(!frame||closed){decoding=false;return;}
    try{
     const bitmap=await createImageBitmap(new Blob([frame.jpeg],{type:frame.header.mime==='image/png'?'image/png':'image/jpeg'}));
     await new Promise(resolve=>requestAnimationFrame(resolve));
     if(!closed&&streamActive&&frame.header.tabId===activeTab){
      if(canvas.width!==bitmap.width||canvas.height!==bitmap.height){canvas.width=bitmap.width;canvas.height=bitmap.height;}
      ctx.drawImage(bitmap,0,0);
      displayWidth=frame.header.width;displayHeight=frame.header.height;displayedTab=frame.header.tabId;
      canvas.style.aspectRatio=displayWidth+'/'+displayHeight;missingFrameSince=0;canvas.hidden=false;image.hidden=true;image.removeAttribute('src');q('[data-browser-placeholder]').hidden=true;
      rendered++;lastFrame=performance.now();
     }bitmap.close();
    }catch{}
    if(framePending&&!closed)void next();else decoding=false;
   };void next();
 }
 async function startStream(){
  if(!streamEndpoint||streamUnsupported||streamAbort||closed||!opened||document.hidden||Date.now()-lastStreamTry<1500)return;
  lastStreamTry=Date.now();const controller=new AbortController();streamAbort=controller;
  try{
   const response=await fetch(streamEndpoint,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(response.status===404||response.status===409){streamUnsupported=true;return;}
   if(!response.ok||!response.body||!response.headers.get('Content-Type')?.startsWith('application/x-harbor-browser-stream'))return;
   streamActive=true;rendered=0;fpsClock=performance.now();live.textContent='· Live';
   const decode=createBrowserFrameDecoder((header,jpeg)=>{if(closed||controller.signal.aborted)return;if(header.type==='state')render(header,true);else if(header.type==='frame')paint(header,jpeg);});
   const reader=response.body.getReader();try{while(!closed){const {done,value}=await reader.read();if(done)break;decode(value);}}finally{try{await reader.cancel();}catch{}reader.releaseLock();}
  }catch{}
  finally{if(streamAbort===controller){streamAbort=null;streamActive=false;framePending=null;live.textContent='';if(!closed&&opened)void snapshot();}}
 }
 async function snapshot(){
  if(closed||!opened||queued||snapshotBusy||document.hidden)return;
  // An old runtime may return only metadata after a renderer stalls. Recover
  // the first static image without stopping the stream or blocking navigation.
  const fallback=streamActive&&canvas.hidden&&image.hidden;
  if(streamActive&&!fallback)return;
  if(fallback){if(!missingFrameSince)missingFrameSince=performance.now();if(performance.now()-missingFrameSince<3000||Date.now()-lastFallback<5000)return;lastFallback=Date.now();}
  const start=revision;snapshotBusy=true;
  try{const value=await api(endpoint);if(start===revision&&!closed&&(!streamActive||(fallback&&canvas.hidden&&image.hidden))){render(value,false,fallback);if(fallback&&!value.screenshot&&!userError){userError='Tab chưa trả về hình ảnh. Thử Reload, Enter hoặc mở tab mới.';status.textContent=userError;}}}
  catch{}finally{snapshotBusy=false;}
 }
 async function post(a){
   return api(endpoint,{method:'POST',body:JSON.stringify({...a,...(streamActive?{light:true}:{})})});
 }
 function act(a){
   if(closed)return Promise.resolve();
   if(queued>=12){status.textContent='Browser đang có nhiều thao tác. Đợi một chút.';return Promise.resolve();}
   const target={...a};
   if(['click','scroll','type','key'].includes(a.action)&&displayedTab&&!target.targetTab){target.targetTab=displayedTab;target.viewportWidth=displayWidth;target.viewportHeight=displayHeight;}
   if(['click','scroll','type','key'].includes(a.action)&&((activeTab&&activeTab!==displayedTab)||(target.targetTab&&target.targetTab!==displayedTab))){status.textContent='Tab đang chuyển. Đợi hình ảnh mới.';return Promise.resolve();}
   revision++;queued++;userError='';buttons();status.textContent=translate(stateText.busy);
   const slot=actionTail.catch(()=>{}).then(async()=>{
    if(closed)return;
    try{
     let result;
     for(let attempt=0;attempt<12;attempt++){
       try{result=await post(target);break;}
       catch(e){if(!/Browser đang bận/i.test(e.message)||attempt===11)throw e;await new Promise(resolve=>setTimeout(resolve,120));}
     }
     if(!closed&&result)render(result);
    }catch(e){if(!closed){userError=e.message;status.textContent=userError;}}
    finally{
     if(!closed&&target.action==='open'){
       if(opened){resize();void startStream();}
     }
    }
   }).finally(()=>{queued--;if(!closed)buttons();});
   actionTail=slot;return slot;
 }
 async function answerDialog(action){
  const current=dialog;if(!current)return;
  try{const value=await post({action,dialogId:current.id,text:q('[data-browser-dialog-input]').value});if(!closed)render(value);}
  catch(e){status.textContent=e.message;}
 }
 function dispose(){if(closed)return;closed=true;streamAbort?.abort();clearInterval(timer);clearInterval(fpsTimer);clearTimeout(resizeTimer);clearTimeout(scrollTimer);clearTimeout(typeTimer);typed='';observer?.disconnect();framePending=null;image.removeAttribute('src');canvas.width=1;canvas.height=1;input.value='';panel.remove();parent.classList.remove('harbor-browser-open');onClose?.();}
 q('[data-browser-hide]').onclick=dispose;
 q('[data-browser-retry]').onclick=()=>act({action:'open'});
 q('[data-browser-end]').onclick=async()=>{await act({action:'close'});dispose();};
 q('[data-browser-ask]').onclick=()=>onAsk?.();
 q('[data-browser-new]').onclick=()=>act({action:'new-tab'});
 q('[data-browser-dialog-accept]').onclick=()=>answerDialog('dialog-accept');
 q('[data-browser-dialog-dismiss]').onclick=()=>answerDialog('dialog-dismiss');
 q('[data-browser-secret]').onclick=e=>{const secret=input.type!=='password';input.type=secret?'password':'text';e.currentTarget.setAttribute('aria-pressed',String(secret));};
 panel.querySelectorAll('[data-browser-action]').forEach(b=>b.onclick=()=>act({action:b.dataset.browserAction}));
 panel.querySelectorAll('[data-browser-key]').forEach(b=>b.onclick=()=>act({action:'key',key:b.dataset.browserKey}));
 panel.querySelectorAll('[data-browser-scroll]').forEach(b=>b.onclick=()=>act({action:'scroll',delta:Number(b.dataset.browserScroll)}));
 function submitAddress(){let value=url.value.trim();if(!opened||!value)return;if(!/^[a-z][a-z0-9+.-]*:/i.test(value))value='https://'+value;if(pendingAddress===value)return;pendingAddress=value;url.blur();void act({action:'navigate',url:value}).finally(()=>{if(pendingAddress===value)pendingAddress='';});}
 q('[data-browser-address]').onsubmit=e=>{e.preventDefault();submitAddress();};
 url.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();submitAddress();}});
 q('[data-browser-input]').onsubmit=e=>{e.preventDefault();const text=input.value;if(text&&(!activeTab||displayedTab===activeTab)){input.value='';act({action:'type',text});}else if(text)status.textContent='Đợi tab đăng nhập hiển thị rồi nhập lại.';};
 for(const surface of [image,canvas]){
   surface.onclick=e=>{surface.focus({preventScroll:true});const r=surface.getBoundingClientRect();if(r.width&&r.height)act({action:'click',x:Math.min(displayWidth-1,Math.max(0,(e.clientX-r.left)/r.width*displayWidth)),y:Math.min(displayHeight-1,Math.max(0,(e.clientY-r.top)/r.height*displayHeight))});};
   const flushText=()=>{clearTimeout(typeTimer);typeTimer=null;const text=typed,target=typedTarget;typed='';typedTarget=null;if(text)void act({action:'type',text,...(target||{})});};
   surface.addEventListener('keydown',e=>{
     if(e.metaKey||e.ctrlKey||e.altKey||e.isComposing)return;
     if(e.key.length===1){e.preventDefault();if(typed&&typedTarget?.targetTab!==displayedTab)flushText();if(!typed)typedTarget={targetTab:displayedTab||undefined,viewportWidth:displayedTab?displayWidth:undefined,viewportHeight:displayedTab?displayHeight:undefined};typed+=e.key;clearTimeout(typeTimer);typeTimer=setTimeout(flushText,30);return;}
     if(['Enter','Backspace','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End','Escape'].includes(e.key)){
       e.preventDefault();flushText();void act({action:'key',key:e.key});
     }
   });
   surface.addEventListener('paste',e=>{const text=e.clipboardData?.getData('text/plain');if(text){e.preventDefault();flushText();void act({action:'type',text});}});
   function flushScroll(){scrollTimer=null;if(closed)return;if(queued>2){scrollTimer=setTimeout(flushScroll,32);return;}const delta=accumulatedScroll;accumulatedScroll=0;if(delta)void act({action:'scroll',delta});}
   surface.addEventListener('wheel',e=>{e.preventDefault();accumulatedScroll=Math.max(-1600,Math.min(1600,accumulatedScroll+e.deltaY));if(!scrollTimer)scrollTimer=setTimeout(flushScroll,24);},{passive:false});
 }
 function resize(){
   clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{
     if(closed||!opened)return;if(queued)return resize();
     const rect=q('.harbor-browser-stage').getBoundingClientRect();
     const w=Math.max(360,Math.min(1440,Math.floor(rect.width))),h=Math.max(400,Math.min(1100,Math.floor(rect.height)));
     const key=Math.round(w/24)+':'+Math.round(h/24);if(key===requestedSize)return;requestedSize=key;void act({action:'resize',width:w,height:h});
   },290);
 }
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(resize):null;observer?.observe(q('.harbor-browser-stage'));
 timer=setInterval(()=>{if(document.hidden){streamAbort?.abort();return;}if(opened){void startStream();void snapshot();}},900);
 fpsTimer=setInterval(()=>{if(streamActive){const elapsed=performance.now()-fpsClock;live.textContent=performance.now()-lastFrame<1500?'· Live '+Math.round(rendered*1000/Math.max(1,elapsed))+' FPS':'· Live';rendered=0;fpsClock=performance.now();}},1000);
 buttons();void act({action:'open'});return {dispose};
}
