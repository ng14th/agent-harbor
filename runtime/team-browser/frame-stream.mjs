// Binary records: 4 byte JSON length, 4 byte JPEG length, header and payload.
// A slow viewer loses stale frames rather than building a latency queue.
const MAX_JPEG=2*1024*1024;
export const DEVICE_SCALE=1.5, STREAM_JPEG_QUALITY=90;
const STILL_DELAY=450;
export function encodeFrame(header,jpeg=Buffer.alloc(0)){
 const data=Buffer.from(JSON.stringify(header));if(data.length>32768||jpeg.length>MAX_JPEG)throw Error('Frame too large');
 const prefix=Buffer.allocUnsafe(8);prefix.writeUInt32BE(data.length,0);prefix.writeUInt32BE(jpeg.length,4);
 return Buffer.concat([prefix,data,jpeg]);
}
export function writeLatest(res,packet){
 if(res.destroyed||res.writableEnded||res.writableNeedDrain||res.writableLength>512*1024)return false;
 res.write(packet);return true;
}
export function publishPacket(s,header,jpeg){
 let packet;try{packet=encodeFrame(header,jpeg);}catch{return;}
 for(const res of s.viewers)writeLatest(res,packet);
}
export async function stopCapture(s){
 s.generation++;
 clearTimeout(s.stillTimer);s.stillTimer=null;s.lastFramePacket=null;
 const old=s.capture;s.capture=null;
 if(old){await old.send('Page.stopScreencast').catch(()=>{});await old.detach().catch(()=>{});}
}
// Serial rebinds: an old tab's late frame cannot be displayed under the new tab.
export function refreshCapture(s){
 const desired=s.viewers.size?s.pages[s.index]:null;
 if(desired===s.capturePage&&s.capture)return s.captureTask||Promise.resolve();
 s.capturePage=desired;clearTimeout(s.stillTimer);s.stillTimer=null;s.lastFramePacket=null;
 const previous=s.captureTask||Promise.resolve();
 s.captureTask=previous.catch(()=>{}).then(async()=>{
  await stopCapture(s);
  if(!s.viewers.size||!desired||desired!==s.capturePage||desired.isClosed()||s.crashed?.has(desired))return;
  const gen=s.generation,cdp=await s.ctx.newCDPSession(desired);s.capture=cdp;
  let last=0;
  cdp.on('Page.screencastFrame',event=>{
   // ACK before encoding or writing. Backpressure is per viewer, never Chromium.
   void cdp.send('Page.screencastFrameAck',{sessionId:event.sessionId}).catch(()=>{});
   if(s.generation!==gen||desired!==s.pages[s.index]||!s.viewers.size)return;
   const now=performance.now();if(now-last<5)return;last=now; // display is paced by requestAnimationFrame; do not discard normal 60 Hz frames
   const jpeg=Buffer.from(event.data,'base64');
   if(!jpeg.length||jpeg.length>MAX_JPEG)return;
   const header={type:'frame',tabId:s.ids.get(desired),width:s.width,height:s.height,mime:'image/jpeg',seq:++s.seq,timestamp:Date.now()};
   const packet=encodeFrame(header,jpeg);s.lastFramePacket=packet;
   for(const res of s.viewers)writeLatest(res,packet);
   clearTimeout(s.stillTimer);const seq=header.seq;
   // Keep motion on JPEG; polish settled pages (text, QR, documents) with a
   // single lossless PNG, without polling or building a frame queue.
   s.stillTimer=setTimeout(async()=>{
    if(s.generation!==gen||s.seq!==seq||!s.viewers.size)return;
    try{
     const png=await desired.screenshot({type:'png',scale:'device',timeout:1500});
     if(s.generation!==gen||s.seq!==seq||!s.viewers.size)return;
     if(!png.length||png.length>MAX_JPEG)return;
     const sharp=encodeFrame({...header,mime:'image/png',seq:++s.seq,timestamp:Date.now()},png);
     s.lastFramePacket=sharp;for(const res of s.viewers)writeLatest(res,sharp);
    }catch{}
   },STILL_DELAY);s.stillTimer.unref();

  });
  try{await cdp.send('Page.startScreencast',{format:'jpeg',quality:STREAM_JPEG_QUALITY,everyNthFrame:1,maxWidth:Math.round(s.width*DEVICE_SCALE),maxHeight:Math.round(s.height*DEVICE_SCALE)});}
  catch{await cdp.detach().catch(()=>{});if(s.capture===cdp)s.capture=null;}
 }).catch(()=>{});
 return s.captureTask;
}
