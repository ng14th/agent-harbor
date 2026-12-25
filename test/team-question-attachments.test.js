import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachmentPrompt} from '../common/attachment-prompt.js';
import {questionAttachmentSources,questionImageItems,withoutQuestionImageLinks} from '../common/team-question-attachments.js';
import {teamQuestionImages} from '../apps/admin/src/features/teams/team-question-images.js';
import {employeeQuestionImageRows} from '../apps/employee/server/employee-workspace.js';

const source='harbor-file:11111111-2222-4333-8444-123456789abc',other='harbor-file:22222222-3333-4444-8555-123456789abc';
const prompt=attachmentPrompt('Ảnh đính kèm',[{source,name:'test [1].png'},{source:other,name:'notes.txt'}]);
const image={key:source,origin:'user',format:'image',name:'test [1].png',version:'v1',size:200,mime:'image/png'};
const file={key:other,origin:'user',format:'text',name:'notes.txt',version:'v2',size:100};
test('extract only actual managed question links and preserve non-image text',()=>{
 assert.deepEqual(questionAttachmentSources(prompt),[source,other]);
 assert.deepEqual(questionImageItems(prompt,[image,file]),[image]);
 assert.match(withoutQuestionImageLinks(prompt,[source]),/notes\.txt/);
 assert.doesNotMatch(withoutQuestionImageLinks(prompt,[source]),/test \[1/);
 assert.deepEqual(questionAttachmentSources('[spoof](https://example.test/x.png) /tmp/test.png '+source),[]);
 const admin=teamQuestionImages(prompt,[image,file],String);
 assert.match(admin.markup,/data-question-media-key/);assert.doesNotMatch(admin.markup,/test \[1\]\.png|<span>/);
 assert.equal(teamQuestionImages(prompt,[{...image,origin:'agent'},file],String).markup,'');
});
test('Employee receives only image metadata for its own exact request; cannot borrow another question or path',()=>{
 const req={id:'request-a',prompt,userText:'Ảnh đính kèm'},record={id:'task-a',messages:[{requestId:'request-a',text:'Ảnh đính kèm'}]},run={messages:[]};
 const rows=employeeQuestionImageRows(run,record,req,false,[image,file]);
 assert.equal(rows.length,1);assert.equal(rows[0].key,source);
 assert.equal(employeeQuestionImageRows(run,record,{...req,id:'request-b'},false,[image,file]).length,0);
 assert.equal(employeeQuestionImageRows(run,record,req,false,[{...image,origin:'agent'},file]).length,0);
 assert.equal(employeeQuestionImageRows(run,record,req,false,[{...image,key:'harbor-file:33333333-4444-4555-8666-123456789abc'},file]).length,0);
 assert.equal(employeeQuestionImageRows(run,record,{...req,prompt:'[bad](https://example.test/a.png)'},false,[image,file]).length,0);
 assert.equal(employeeQuestionImageRows(run,record,{...req,id:'request-b'},true,[image,file]).length,1);
});
