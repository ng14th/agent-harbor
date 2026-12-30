import {test} from 'node:test';
import assert from 'node:assert/strict';
import {employeeArtifacts,employeeResultParts,employeeRunView,employeeOwnedInputSources,employeeArchiveMessages} from '../apps/employee/server/employee-workspace.js';

const files=employeeArtifacts('run-a',[
 {key:'output:one/video.mp4',outputKey:'one/video.mp4',path:'/private/demo/one/video.mp4',name:'video.mp4',format:'video',mime:'video/mp4',origin:'agent',size:100,version:'v1'},
 {key:'output:two/video.mp4',outputKey:'two/video.mp4',path:'/private/demo/two/video.mp4',name:'video.mp4',format:'video',mime:'video/mp4',origin:'agent',size:200,version:'v2'},
 {key:'output:photo one.png',outputKey:'photo one.png',path:'/private/demo/photo one.png',name:'photo one.png',format:'image',mime:'image/png',origin:'agent',size:60,version:'v3'}
]);
test('employee result link buttons use exact authorized artifact IDs, not arbitrary names or latest file',()=>{
 const p=employeeResultParts('[Video 2](/private/demo/two/video.mp4) — kết quả. ![Ảnh](<file:///private/demo/photo one.png>)\n[Video 1](output:one/video.mp4)',files);
 assert.deepEqual(p.filter(x=>x.fileId).map(x=>x.fileId),[files[1].id,files[2].id,files[0].id]);
 assert.ok(p.some(x=>x.text?.includes('kết quả')));
 assert.ok(!JSON.stringify(p).includes('/private/demo/'));
});
test('unmatched destinations are not made into buttons and no raw paths or URLs are returned',()=>{
 const p=employeeResultParts('[Video](/private/demo/other/video.mp4) [nguồn](https://example.invalid/secret)\n/raw/secret/path',files);
 assert.equal(p.filter(x=>x.fileId).length,0);
 assert.ok(!JSON.stringify(p).includes('/private/demo/'));
 assert.ok(!JSON.stringify(p).includes('https://'));
 assert.ok(!JSON.stringify(p).includes('/raw/secret/path'));
});
test('artifact projection omits internal path, output key and revision',()=>{
 const view=employeeRunView({status:'idle'}, {id:'run-a',name:'Demo',teamId:'team-a',messages:[]},files);
 for(const f of view.files)for(const key of ['key','path','outputKey','version'])assert.equal(key in f,false);
});
test('employee preview buttons belong only to the completed request, without borrowing older results',()=>{
  const first={id:'first',status:'completed',startedAt:'2026-12-25T03:53:51Z',finishedAt:'2026-12-25T03:54:33Z',tasks:[]};
  const textOnly={id:'second',status:'completed',startedAt:'2026-12-25T04:24:00Z',finishedAt:'2026-12-25T04:24:32Z',tasks:[]};
  const item={id:'generated-image',key:'harbor-image:11111111-2222-3333-4444-555555555555',name:'Ảnh AI tạo',origin:'agent',format:'image',size:100,updatedAt:Date.parse('2026-12-25T03:54:27Z')};
  const record={id:'safe-task',name:'Fixture',teamId:'team',messages:[]};
  const run={status:'idle',members:[],harness:{requests:[first,textOnly]}};
  assert.equal(employeeRunView(run,record,[item]).previewFiles.length,0);
  assert.doesNotMatch(employeeRunView(run,record,[item]).result.description,/Xem các tệp/);
  assert.deepEqual(employeeRunView({...run,harness:{requests:[first]}},record,[item]).previewFiles,[{fileId:'generated-image',name:'Ảnh AI tạo'}]);
});

test('Leader-only result omits the Worker warning; delegated but unverified result retains it',()=>{
  const record={id:'safe-task',name:'Fixture',teamId:'team',messages:[]};
  const base={id:'direct',status:'completed',resultVerification:'leader-unverified',requiresWorkerAcceptance:false,rounds:0,tasks:[]};
  const view=request=>employeeRunView({status:'idle',harness:{requests:[request]}},record);
  const solo=view(base);
  assert.equal(solo.directResult,true);assert.equal(solo.workerAcceptanceRequired,false);assert.equal(solo.result.verified,false);
  assert.doesNotMatch(JSON.stringify([solo.steps,solo.result]),/chưa nghiệm thu qua Worker/i);
  const delegated=view({...base,requiresWorkerAcceptance:true,rounds:1,tasks:[{status:'failed'}]});
  assert.equal(delegated.workerAcceptanceRequired,true);assert.equal(delegated.result.verified,false);
  assert.match(JSON.stringify([delegated.steps,delegated.result]),/chưa nghiệm thu qua Worker/i);
  assert.equal(view({...base,requiresWorkerAcceptance:undefined}).workerAcceptanceRequired,false);
  assert.equal(view({...base,requiresWorkerAcceptance:undefined,tasks:undefined}).workerAcceptanceRequired,true);
});

test('employee EST is the same request-wide envelope through working and approval steps',()=>{
 const end=Date.now(), start=end-110000, stamp=ms=>new Date(ms).toISOString();
 const record={id:'safe-task',name:'Fixture',teamId:'team',messages:[]};
 const request={id:'req',status:'running',startedAt:stamp(start),tasks:[{memberId:'worker',status:'running',attempts:[{status:'running'}]}],estimate:{source:'leader',lowSeconds:90,highSeconds:180,planSignature:'actual-plan',estimatedAt:stamp(start+10000)}};
 for(const [phase,status] of [['working','running'],['approving','reported'],['working','blocked'],['working','accepted']]){
   const req={...request,tasks:[{...request.tasks[0],status}]};
   const view=employeeRunView({status:'running',activity:{phase},harness:{currentRequestId:'req',requests:[req]}},record);
   assert.equal(view.timingVisible,true);
   assert.equal(view.timingWaiting,phase==='approving'||status==='blocked');
   assert.equal(view.eta.totalLowMs,90000);
   assert.equal(view.eta.totalHighMs,180000);
   assert.ok(view.elapsed>=110 && view.elapsed<115);
 }
 const terminal=employeeRunView({status:'idle',harness:{requests:[{...request,status:'completed',finishedAt:stamp(end)}]}},record);
 assert.equal(terminal.timingVisible,false);assert.equal(terminal.eta,null);assert.equal(terminal.elapsed,110);
});

test('Employee projection separates delivered but unaccepted work from execution failures',()=>{
 const record={id:'safe-task',name:'Fixture',teamId:'team',messages:[]};
 const task={id:'one',memberId:'worker',status:'rejected',attempts:[{status:'reported',report:'Delivered video'}],review:{passed:false}};
 const request={id:'req',status:'incomplete',stopReason:'leader_incomplete',tasks:[task],result:'Video ready'};
 const run={status:'idle',members:[{id:'worker',name:'Worker',provider:'claude'},{id:'leader',name:'Leader',provider:'codex'}],leaderId:'leader',harness:{requests:[request]}};
 const view=employeeRunView(run,record);
 assert.equal(view.reviewRequired,true);assert.equal(view.hasError,false);assert.equal(view.error,null);
 assert.equal(view.review.title,'Cần người dùng nghiệm thu');
 assert.deepEqual(view.steps.map(s=>s.status),['completed','completed','completed','needs-review']);
 for(const bad of ['failed','blocked','interrupted']){
  const req={...request,tasks:[task,{id:'two',memberId:'worker',status:bad,attempts:[{status:bad,error:'Failure'}]}]};
  const invalid=employeeRunView({...run,harness:{requests:[req]}},record);
  assert.equal(invalid.reviewRequired,false);assert.equal(invalid.hasError,true);assert.ok(invalid.error);
 }
});

test('Employee gallery includes its sent media and download-only documents without exposing unrelated inputs',()=>{
 const file=(n)=>'harbor-file:'+String(n).padStart(8,'0')+'-1111-2222-3333-444444444444';
 const names=['sent.png','sent.mp3','notes.txt','other.png','unowned.mp3'];
 const inputs=names.map((name,i)=>({key:file(i+1),name,origin:'user',format:['image','audio','text','image','audio'][i],mime:'application/octet-stream',version:'1',size:100,updatedAt:100}));
 const run={harness:{requests:[{id:'legacy',prompt:'[audio]('+file(2)+')'},{id:'someone-else',prompt:'[other]('+file(4)+')'},{id:'new',prompt:'[forged]('+file(5)+')'}]}};
 const record={id:'run-a',messages:[{requestId:'legacy'},{requestId:'new',attachmentSources:[file(1),file(3)]}]};
 const allowed=employeeOwnedInputSources(run,record);
 assert.deepEqual([...allowed].sort(),[file(1),file(2),file(3)].sort());
 const output={key:'output:generated.mp4',name:'generated.mp4',origin:'agent',format:'video',size:100,version:'1'};
 const rows=[output,...inputs,{...output,key:'private.mp4'}];
 const included=employeeArtifacts('run-a',rows,false,allowed);
 assert.deepEqual(included.map(f=>[f.name,f.origin,f.format]),[['generated.mp4','agent','video'],['sent.png','user','image'],['sent.mp3','user','audio'],['notes.txt','user','download']]);
 assert.equal(employeeArtifacts('run-a',rows,true).length,7);
 const publicView=employeeRunView({status:'idle'},record,included);
 assert.equal(publicView.files.length,4);assert.ok(publicView.files.every(f=>!('key' in f)));
 assert.equal(publicView.previewFiles.length,0);
});

test('Employee direct prompts and archived conversations project only recorded employee sends',()=>{
 const record={id:'run',teamId:'team',messages:[{requestId:'employee-request',text:'My public request'},{text:'Initial request'}]};
 const pending={id:'admin-request',text:'Internal unreleased pricing 900',at:'2026-12-25T04:24:00Z'};
 const run={status:'idle',directPrompt:pending};
 assert.ok(!JSON.stringify(employeeRunView(run,record)).includes(pending.text));
 assert.equal(employeeRunView(run,record,[],null,true).directPrompt.text,pending.text);
 assert.equal(employeeRunView({...run,directPrompt:{...pending,id:'employee-request'}},record).directPrompt.text,'My public request');
 const messages=[{kind:'task',text:'Initial request'},{kind:'task',requestId:'employee-request',text:'Raw expanded request'},{kind:'task',requestId:'admin-request',text:pending.text},{kind:'result',text:'Internal result'}];
 const projection=employeeArchiveMessages(messages,record);
 assert.deepEqual(projection.map(m=>m.text),['Initial request','My public request','Yêu cầu đã gửi tới Team.','Đã ghi nhận kết quả của lượt làm việc.']);
 assert.equal(employeeArchiveMessages(messages,record,true)[2].text,pending.text);
});

test('employee gets a fixed authentication diagnosis for a revoked Codex token, never raw provider logs',()=>{
 const record={id:'run',name:'Fixture',teamId:'team',messages:[]};
 const leader={id:'internal-leader-id',name:'Default on Mac',provider:'codex',model:'gpt-6.1-sol'};
 const secret='fixture-secret-never-expose';
 const diagnostic=`Agent: ${leader.name} (${leader.id}) · codex · gpt-6.1-sol
Codex: lượt xử lý failed · turn 01a2ba57-58a7-7f22-af00-83ed1db2bc4e.
message: Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.
codexErrorInfo: unauthorized
ERROR rmcp: Transport channel closed, status: 401, code: token_revoked, Authorization: Bearer ${secret}, /private/secret/path`;
 const request={id:'req',status:'failed',stopReason:diagnostic,tasks:[]};
 const run={status:'idle',requestId:'req',error:diagnostic,leaderId:leader.id,members:[leader],harness:{requests:[request]}};
 const view=employeeRunView(run,record);
 assert.equal(view.hasError,true);
 assert.equal(view.error.agentErrors.length,1);
 assert.deepEqual(view.error.agentErrors[0],{
  code:'token_revoked',title:'Lỗi xác thực agent',description:'401 · token_revoked: Phiên đăng nhập đã bị thu hồi.',
  action:'Liên hệ quản trị viên đăng xuất và đăng nhập lại tài khoản agent, rồi thử lại.',agent:'Default on Mac',provider:'Codex'
 });
 assert.equal(view.result.description,'Lỗi xác thực agent');
 assert.doesNotMatch(JSON.stringify(view.result),/Default on Mac|401|token_revoked|đăng nhập lại/);
 for(const privateText of [secret,'rmcp','/private/secret/path','01a2ba57','codexErrorInfo','internal-leader-id']) assert.ok(!JSON.stringify(view.error).includes(privateText));
 // Legacy and historic request-local stopReason is sufficient without current run.error.
 assert.equal(employeeRunView({...run,requestId:'new',error:null},record).error.agentErrors[0].code,'token_revoked');
 // The next request must never inherit an old request's diagnosis.
 assert.deepEqual(employeeRunView({...run,requestId:'new',harness:{requests:[{...request,id:'other',stopReason:'leader_incomplete'}]}},record).error.agentErrors,[]);
});

test('employee classifies unresolved Worker connection, timeout, auth, quota and unavailable errors without echoing diagnostics',()=>{
 const record={id:'run',name:'Fixture',teamId:'team',messages:[]};
 const worker={id:'worker',name:'Video Worker',provider:'claude'};
 const cases=[
  ['Connection closed: ECONNRESET','connection'],
  ['Claude: kết nối CLI đã đóng.','connection'],
  ['claude: quá thời gian initialize.','timeout'],
  ['Request failed: ETIMEDOUT','timeout'],
  ['message: authentication failed','authentication'],
  ['HTTP 403 Forbidden','access_denied'],
  ['{"status": 429}','rate_limit'],
  ['spawn /private/bin/agent ENOENT','agent_unavailable'],
  ['HTTP 503 service unavailable','service_unavailable'],
  ['Unknown private report: secret-example','none'],
 ];
 for(const [detail,expected] of cases){
  const diagnostic=`Agent: Video Worker (worker) · claude · default\n${detail}\nprivate fixture-secret`;
  const attempt={memberId:'worker',status:'failed',error:diagnostic};
  const request={id:'one',status:'failed',stopReason:'leader_incomplete',tasks:[{id:'task',memberId:'worker',status:'failed',attempts:[attempt]}]};
  const view=employeeRunView({status:'idle',members:[worker],harness:{requests:[request]}},record);
  assert.equal(view.error.agentErrors[0]?.code||'none',expected,detail);
  if(expected!=='none')assert.equal(view.result.description,view.error.agentErrors[0].title);
  assert.doesNotMatch(JSON.stringify(view.result),/Video Worker|ECONNRESET|fixture-secret/);
  assert.ok(!JSON.stringify(view.error).includes('fixture-secret'));
  assert.ok(!JSON.stringify(view.error).includes('/private/bin/agent'));
  // A later successful retry must not expose the earlier failed attempt.
  const retry={...request,status:'completed',tasks:[{...request.tasks[0],status:'accepted',attempts:[attempt,{memberId:'worker',status:'reported'}]}]};
  assert.equal(employeeRunView({status:'idle',members:[worker],harness:{requests:[retry]}},record).error,null);
 }
});
