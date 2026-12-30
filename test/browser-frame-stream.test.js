import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeFrame,writeLatest} from '../runtime/team-browser/frame-stream.mjs';
import {createBrowserFrameDecoder} from '../common/browser-frame-decoder.js';
import {browserAction} from '../runtime/team-browser/actions.mjs';

test('binary decoder survives fragmented headers and JPEGs and multiple records',()=>{
 const state={type:'state',tabId:'abc'},head={type:'frame',tabId:'abc',width:900,height:700,seq:1},jpeg=Buffer.from([255,216,1,2,255,217]);
 const data=Buffer.concat([encodeFrame(state),encodeFrame(head,jpeg),encodeFrame({...head,seq:2},jpeg)]),out=[];
 const decode=createBrowserFrameDecoder((h,j)=>out.push([h,[...j]]));
 for(let i=0;i<data.length;i+=7)decode(data.subarray(i,i+7));
 assert.deepEqual(out,[[state,[]],[head,[...jpeg]],[{...head,seq:2},[...jpeg]]]);
 const malformed=Buffer.alloc(8);malformed.writeUInt32BE(999999,0);
 assert.throws(()=>decode(malformed),/Invalid browser frame/);
});
test('slow viewer drops stale records instead of queueing frames',()=>{
 const sink={destroyed:false,writableEnded:false,writableNeedDrain:true,writableLength:0,writes:0,write(){this.writes++;return true;}};
 assert.equal(writeLatest(sink,Buffer.from('a')),false);assert.equal(sink.writes,0);
 sink.writableNeedDrain=false;assert.equal(writeLatest(sink,Buffer.from('b')),true);assert.equal(sink.writes,1);
 sink.writableLength=600*1024;assert.equal(writeLatest(sink,Buffer.from('c')),false);
});
test('browser user actions carry exact tab/viewport and dialog IDs; arbitrary evaluation remains blocked',()=>{
 const tab='c4e67580-a849-4235-9348-5bd4a9177610';
 assert.deepEqual(browserAction({action:'click',x:8,y:9,targetTab:tab,viewportWidth:900,viewportHeight:700}),{action:'click',x:8,y:9,targetTab:tab,viewportWidth:900,viewportHeight:700});
 assert.throws(()=>browserAction({action:'click',x:8,y:9,targetTab:'other',viewportWidth:900,viewportHeight:700}));
 assert.throws(()=>browserAction({action:'dialog-accept',dialogId:'unknown'}));
 assert.equal(browserAction({action:'dialog-dismiss',dialogId:tab}).dialogId,tab);
 assert.throws(()=>browserAction({action:'evaluate',text:'do not expose'}));
});
