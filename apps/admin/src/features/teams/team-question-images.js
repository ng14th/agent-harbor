import { questionImageItems, withoutQuestionImageLinks } from '../../../../../common/team-question-attachments.js';

export function teamQuestionImages(value, items, esc) {
  const images=questionImageItems(value,items);
  return {
    text:withoutQuestionImageLinks(value,images.map(row=>row.key)),
    markup:images.length?`<div class="team-question-images">${images.map(row=>`<a href="#session-media" data-media-source="${esc(encodeURIComponent(row.key))}" title="Xem ảnh" aria-label="Xem ảnh đính kèm" class="team-question-image"><img data-question-media-key="${esc(row.key)}" data-question-media-version="${esc(row.version||'')}" data-question-media-format="${esc(row.format)}" data-question-media-size="${esc(row.size||0)}" data-question-media-mime="${esc(row.mime||'')}" alt="Ảnh đính kèm" loading="lazy" decoding="async"></a>`).join('')}</div>`:''
  };
}
const max=16*1024*1024;
function dataURL(blob) {
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
}
async function localImageData(api,id,row) {
  const endpoint='/session-tools/'+encodeURIComponent(id)+'/media/';
  const query=new URLSearchParams({key:row.key,version:row.version});
  if(api.binaryMedia?.()!==false && row.format!=='legacy-image'){
    try {
      const response=await fetch('/api'+endpoint+'thumbnail?'+query,{cache:'no-store'});
      if(response.ok&&response.headers.get('content-type')==='image/jpeg'){
        const blob=await response.blob();if(blob.size&&blob.size<=65536)return dataURL(blob);
      }
    } catch {}
  }
  if(row.format==='video')return null;
  if(row.format==='legacy-image'){
    const reply=await api('/images/read?scopeId='+encodeURIComponent(id)+'&source='+encodeURIComponent(row.key));
    if(/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(reply.dataUrl||''))return reply.dataUrl;
    throw Error('Unavailable image');
  }
  if(!row.size||row.size>max)throw Error('Image exceeds preview limit');
  const parts=[];let offset=0,total=0;
  do{
    const response=await api(endpoint+'read?'+new URLSearchParams({key:row.key,version:row.version,purpose:'preview',offset:String(offset)}));
    if(typeof response.data!=='string'||response.size!==row.size)throw Error('Unavailable image');
    const bytes=Uint8Array.from(atob(response.data),c=>c.charCodeAt(0));total+=bytes.length;
    if(total>max||!bytes.length||response.next!==null&&(!Number.isSafeInteger(response.next)||response.next<=offset))throw Error('Invalid preview');
    parts.push(bytes);offset=response.next;
  }while(offset!==null);
  if(total!==row.size||!/^image\/(?:png|jpeg|gif|webp)$/.test(row.mime))throw Error('Invalid image');
  // Remote/older hosts lack a binary thumbnail route; downscale just once.
  const blob=new Blob(parts,{type:row.mime}),bitmap=await createImageBitmap(blob);
  try{
    const scale=Math.min(1,256/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/jpeg',.8);
  }finally{bitmap.close();}
}
export function hydrateTeamQuestionImages(root,api,id,cache) {
  for(const img of root.querySelectorAll('img[data-question-media-key]')){
    if(img.dataset.loading)continue;img.dataset.loading='true';
    const row={key:img.dataset.questionMediaKey,version:img.dataset.questionMediaVersion,format:img.dataset.questionMediaFormat,size:Number(img.dataset.questionMediaSize),mime:img.dataset.questionMediaMime};
    const key=JSON.stringify([id,row.key,row.version]);
    if(!cache.has(key)){
      if(cache.size>=48)cache.delete(cache.keys().next().value);
      const pending=localImageData(api,id,row).catch(()=>{if(cache.get(key)===pending)cache.delete(key);return null;});
      cache.set(key,pending);
    }
    cache.get(key).then(url=>{if(!img.isConnected)return;if(url)img.src=url;else img.hidden=true;});
  }
}
