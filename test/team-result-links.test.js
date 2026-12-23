import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marked } from 'marked';
import { layoutHarborResultLinks } from '../src/features/teams/team-result-links.js';
import { renderTeamReportParts } from '../src/features/teams/team-report.js';

const video='[Tải video robot dùng máy tính](output:robot.mp4)';
test('a leading Harbor deliverable is presented above its full exact description',()=>{
  const details='MP4 H.264, 5 giây, độ phân giải 1080 × 1920.\n\n- Phụ đề tiếng Việt\n- Âm thanh AAC';
  const original=video+' — '+details;
  assert.equal(layoutHarborResultLinks(original),video+'\n\n'+details);
  for(const separator of [' – ',' - ',' · ',' | ',': '])assert.equal(layoutHarborResultLinks(video+separator+details),video+'\n\n'+details);
  const output=marked.parse(layoutHarborResultLinks(original),{gfm:true,breaks:true});
  assert.match(output, /^<p><a href="output:robot.mp4">Tải video robot dùng máy tính<\/a><\/p>\n<p>MP4 H.264/);
});

test('multiple leading artifacts retain exact anchors, titles, nested parentheses and original line endings',()=>{
  const first='[Tải (bản 1)](<folder/robot (v1).mp4> "exact title")';
  const second='[Download source](output:project.zip)';
  const third='[Xem bản demo](https://example.test/release(v2)?a=1&b=2 "title")';
  const body='**Thông số:** H.264\r\n- Giữ nguyên mọi chi tiết';
  assert.equal(layoutHarborResultLinks(first+', '+second+'\r\n'+third+' — '+body),[first,second,third,body].join('\r\n\r\n'));
  assert.equal(layoutHarborResultLinks(first+'\n\n'+second+' — details'),first+'\n\n'+second+'\n\ndetails');
  assert.equal(layoutHarborResultLinks(first+' | '+second+'\n\nDescription'),first+'\n\n'+second+'\n\nDescription');
  assert.equal(layoutHarborResultLinks('[Tải file](harbor-file:12345678-1234-1234-1234-123456789abc) — PDF'),'[Tải file](harbor-file:12345678-1234-1234-1234-123456789abc)\n\nPDF');
  assert.equal(layoutHarborResultLinks('[robot.mp4](https://example.test/files/robot.mp4) — MP4'),'[robot.mp4](https://example.test/files/robot.mp4)\n\nMP4');
});

test('ordinary citation/prose, escaped or already separated links and Markdown blocks are untouched',()=>{
  const check=[
    'Đã tạo '+video+' — MP4',
    '[Documentation](https://example.test/docs) — cited context',
    '[Research paper](https://example.test/paper.pdf) — supporting citation',
    '[Nguồn](https://example.test/article.pdf) — nguồn tham khảo',
    '[line](README.md:12) — source citation',
    '[See details](https://example.test/a(b)c) — plain external citation',
    video+' is ready for download.',
    video+'\n\nDescription',
    video+'\n[Audio](output:sound.wav)\nDetails',
    '\\'+video+' — MP4',
    '`'+video+'` — code',
    '```md\n'+video+' — MP4\n```',
    '> '+video+' — MP4',
    '- '+video+' — MP4',
    '    '+video+' — MP4',
    video+' | [Audio](output:sound.wav)\n--- | ---\nFile | file',
    '[Image](https://example.test) — description', // generic web link not a deliverable
    '![Video](output:robot.mp4) — image',
    '[file][id] — description\n\n[id]: output:robot.mp4',
    video+' — # Heading',
    video+' — - list item',
    video+' — [Source](https://example.test)',
    video+' — <https://example.test>',
    '[Download](javascript:alert(1)) — unsafe',
    '[Download](https://user:secret@example.test/file.mp4) — unsafe',
  ];
  for(const original of check)assert.equal(layoutHarborResultLinks(original),original,original);
});

test('only Harbor main result text is laid out; source and raw result object are unchanged',()=>{
  const original=video+' — MP4 H.264';
  const report={outcome:'complete',resultContent:{index:4,kind:'result',text:original},workers:[],leader:{},facts:{findings:[original],blockers:[],options:[]}};
  const texts=[];
  const parts=renderTeamReportParts(report,{esc:String,badge:()=>'',text:(value,plain)=>{texts.push({value,plain});return marked.parse(value);},includeStatistics:false});
  assert.equal(texts[0].value,video+'\n\nMP4 H.264');
  assert.equal(texts[1].value,original);assert.equal(report.resultContent.text,original);
  assert.match(parts.summary,/data-flow-message="4"/);
  assert.match(parts.summary,/<p>MP4 H.264<\/p>/);
  const diagnostic=renderTeamReportParts({...report,outcome:'failure'},{esc:String,badge:()=>'',text:(value,plain)=>{assert.equal(value,original);if(!plain)return '';return '<pre>error</pre>';},includeStatistics:false});
  assert.match(diagnostic.summary,/<pre>error<\/pre>/);
});
