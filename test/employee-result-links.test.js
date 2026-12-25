import {test} from 'node:test';
import assert from 'node:assert/strict';
import {employeeArtifacts,employeeResultParts,employeeRunView} from '../server/modules/employees/employee-workspace.js';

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
