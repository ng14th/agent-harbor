import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestOwnedMedia} from '../common/team-request-media.js';
import {requestNeedsUserAcceptance,employeeNeedsUserAcceptance} from '../common/team-request-review.js';

test('only finished reported attempts qualify for user acceptance, not missing, blocked or failed actions',()=>{
 const base={status:'incomplete',stopReason:'leader_incomplete'};
 const delivered={status:'rejected',attempts:[{status:'failed',error:'First attempt failed'},{status:'reported',report:'Result delivered'}]};
 const positive={...base,tasks:[delivered]};
 assert.equal(requestNeedsUserAcceptance(positive),true);
 for(const bad of [
  {...positive,status:'completed'},
  {...positive,stopReason:'provider_error'},
  {...positive,tasks:[]},
  {...positive,tasks:[{...delivered,attempts:[{status:'reported',report:''}]}]},
  {...positive,tasks:[{...delivered,status:'failed'}]},
  {...positive,tasks:[delivered,{status:'blocked',attempts:[{status:'blocked'}]}]},
  {...positive,tasks:[{...delivered,status:'accepted'}]},
 ])assert.equal(requestNeedsUserAcceptance(bad),false);
});

test('legacy Employee projection is conservative and prefers the authoritative review flag',()=>{
 const view={requestStatus:'incomplete',totalTasks:1,members:[{role:'leader',status:'pending'},{role:'worker',status:'rejected'}]};
 assert.equal(employeeNeedsUserAcceptance(view),true);
 assert.equal(employeeNeedsUserAcceptance({...view,totalTasks:2}),false);
 assert.equal(employeeNeedsUserAcceptance({...view,reviewRequired:false}),false);
 assert.equal(employeeNeedsUserAcceptance({...view,totalTasks:2,reviewRequired:true}),true);
 assert.equal(employeeNeedsUserAcceptance({...view,requestStatus:'failed',reviewRequired:true}),false);
 assert.equal(employeeNeedsUserAcceptance({...view,members:[{role:'worker',status:'failed'}]}),false);
});

test('review-needed requests may preview only authorized managed artifacts created during that request',()=>{
 const start=Date.now()-6000, finish=start+5000;
 const request={id:'review',status:'incomplete',stopReason:'leader_incomplete',startedAt:new Date(start).toISOString(),finishedAt:new Date(finish).toISOString(),tasks:[{status:'reported',attempts:[{status:'reported',report:'Actual output'}]}]};
 const valid={key:'output:result.mp4',origin:'agent',format:'video',updatedAt:start+100,size:50};
 const files=[valid,{...valid,key:'output:older.mp4',updatedAt:start-1},{...valid,key:'user.mp4'},{...valid,key:'output:upload.mp4',origin:'client'},{...valid,key:'output:empty.mp4',size:0}];
 assert.deepEqual(requestOwnedMedia(request,[request],files),[valid]);
 assert.deepEqual(requestOwnedMedia({...request,status:'failed'},[request],files),[]);
});
