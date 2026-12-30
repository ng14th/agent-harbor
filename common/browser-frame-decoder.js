// Decode the framed binary stream without buffering historical frames.
export function createBrowserFrameDecoder(onRecord){
 let rest=new Uint8Array(0);
 return chunk=>{
   const input=new Uint8Array(rest.length+chunk.length);input.set(rest);input.set(chunk,rest.length);
   let at=0;const view=new DataView(input.buffer,input.byteOffset,input.byteLength);
   while(input.length-at>=8){
    const h=view.getUint32(at),n=view.getUint32(at+4);
    if(h<2||h>32768||n>2*1024*1024)throw Error('Invalid browser frame');
    if(input.length-at<8+h+n)break;
    const header=JSON.parse(new TextDecoder().decode(input.subarray(at+8,at+8+h)));
    const jpeg=input.slice(at+8+h,at+8+h+n);
    onRecord(header,jpeg);at+=8+h+n;
   }
   rest=input.slice(at);
   if(rest.length>2*1024*1024+32776)throw Error('Incomplete browser frame');
 };
}
