// Small bounded, uncompressed ZIP writer, shared by browser and server.
const MAX_BYTES = 64 * 1024 * 1024;
const table = Uint32Array.from({length:256},(_,index)=>{
  let value=index;
  for(let i=0;i<8;i++) value=value&1?0xedb88320^(value>>>1):value>>>1;
  return value>>>0;
});
function crc32(data) {
  let crc=0xffffffff;
  for(const byte of data)crc=(crc>>>8)^table[(crc^byte)&255];
  return (crc^0xffffffff)>>>0;
}
export function storedZip(entries, limit=MAX_BYTES) {
  if(!Array.isArray(entries)||!entries.length||entries.length>1000)throw new Error('Thư mục phải có từ 1 đến 1.000 tệp.');
  const encoder=new TextEncoder(), names=new Set();
  let total=22, offset=0;
  const rows=entries.map(({name,data})=>{
    if(typeof name!=='string'||name.length>1024||name.split('/').some(part=>!part||part==='.'||part==='..'||/[\\\x00-\x1f]/.test(part))||names.has(name)||!(data instanceof Uint8Array))throw new Error('Đường dẫn tệp trong thư mục không hợp lệ.');
    names.add(name);const bytes=encoder.encode(name);
    total+=76+2*bytes.length+data.length;
    if(total>limit)throw new Error('Thư mục vượt giới hạn 64 MiB.');
    const row={bytes,data,crc:crc32(data),offset};offset+=30+bytes.length+data.length;return row;
  });
  const out=new Uint8Array(total),view=new DataView(out.buffer);
  const u16=(at,v)=>view.setUint16(at,v,true),u32=(at,v)=>view.setUint32(at,v,true);
  let pos=0;
  for(const row of rows){
    u32(pos,0x04034b50);u16(pos+4,20);u16(pos+6,0x800);u16(pos+12,0x21);
    u32(pos+14,row.crc);u32(pos+18,row.data.length);u32(pos+22,row.data.length);u16(pos+26,row.bytes.length);
    out.set(row.bytes,pos+30);out.set(row.data,pos+30+row.bytes.length);pos+=30+row.bytes.length+row.data.length;
  }
  const start=pos;
  for(const row of rows){
    u32(pos,0x02014b50);u16(pos+4,20);u16(pos+6,20);u16(pos+8,0x800);u16(pos+14,0x21);
    u32(pos+16,row.crc);u32(pos+20,row.data.length);u32(pos+24,row.data.length);u16(pos+28,row.bytes.length);u32(pos+42,row.offset);
    out.set(row.bytes,pos+46);pos+=46+row.bytes.length;
  }
  u32(pos,0x06054b50);u16(pos+8,rows.length);u16(pos+10,rows.length);u32(pos+12,pos-start);u32(pos+16,start);
  return out;
}
