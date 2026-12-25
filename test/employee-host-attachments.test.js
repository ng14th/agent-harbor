import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import yauzl from 'yauzl';
import {storedZip} from '../common/zip-store.js';
import {hostAttachmentPicker} from '../apps/employee/server/employee-host-attachments.js';
async function unzip(bytes) {
  return new Promise((resolve,reject)=>yauzl.fromBuffer(Buffer.from(bytes),{lazyEntries:true},(err,z)=>{
    if(err)return reject(err);const result={};
    z.on('error',reject);z.on('end',()=>resolve(result));z.on('entry',e=>z.openReadStream(e,(err,stream)=>{
      if(err)return reject(err);let parts=[];stream.on('error',reject);stream.on('data',chunk=>parts.push(chunk));stream.on('end',()=>{result[e.fileName]=Buffer.concat(parts).toString();z.readEntry();});
    }));z.readEntry();
  }));
}
test('folder ZIP contains actual content and preserves relative names',async()=>{
  const bytes=storedZip([{name:'folder/hello.txt',data:Buffer.from('hello')},{name:'folder/sub/việt.txt',data:Buffer.from('chào')}]);
  assert.deepEqual(await unzip(bytes),{'folder/hello.txt':'hello','folder/sub/việt.txt':'chào'});
  assert.throws(()=>storedZip([{name:'../escape',data:Buffer.from('x')}]),/không hợp lệ/);
  assert.throws(()=>storedZip([{name:'hello.txt',data:Buffer.alloc(100)}],100),/64 MiB/);
});
test('host picker restricts a normal employee to canonical assigned project, excludes hidden entries and zips real bytes',async()=>{
  const root=mkdtempSync(join(tmpdir(),'harbor-host-attachment-'));
  try{
    const project=join(root,'project');mkdirSync(project);mkdirSync(join(project,'sub'));
    writeFileSync(join(project,'sub','report.txt'),'authorized content');
    writeFileSync(join(project,'.env'),'do not expose');
    writeFileSync(join(root,'outside.txt'),'outside');
    if(process.platform!=='win32')symlinkSync(join(root,'outside.txt'),join(project,'alias.txt'));
    const picker=hostAttachmentPicker({cwd:project,adminView:false,grantedCwd:project});
    const listed=picker.list();
    assert.deepEqual(listed.items.map(row=>row.name),['sub']);assert.equal(listed.parent,null);assert.ok(!JSON.stringify(listed).includes(project));
    assert.throws(()=>picker.read('../outside.txt',false),/ngoài dự án/);
    if(process.platform!=='win32')assert.throws(()=>picker.read('alias.txt',false),/ngoài dự án/);
    assert.deepEqual(await unzip(picker.read('sub',true).bytes),{'report.txt':'authorized content'});
    assert.equal(picker.read('sub/report.txt',false).bytes.toString(),'authorized content');
    assert.throws(()=>hostAttachmentPicker({cwd:root,adminView:false,grantedCwd:project}),/không thuộc quyền/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
