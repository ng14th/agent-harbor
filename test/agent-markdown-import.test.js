import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { agentMarkdownMaxBytes, isAgentMarkdownName, decodeAgentMarkdown } from '../shared/agent-markdown.js';
import { readAgentMarkdown } from '../server/modules/teams/agent-markdown.js';

test('device and server share UTF-8 markdown validation without changing the content', () => {
  assert.equal(isAgentMarkdownName('ROLE.MD'),true);
  assert.equal(isAgentMarkdownName('role.markdown'),true);
  for(const name of ['role.md.exe','role.txt','role.md\0',''])assert.equal(isAgentMarkdownName(name),false);
  const role='# Vai trò\n\nNội dung tiếng Việt\n';
  assert.equal(decodeAgentMarkdown(new TextEncoder().encode(role)),role);
  assert.equal(decodeAgentMarkdown(new Uint8Array([0xef,0xbb,0xbf,65])),'A');
  assert.equal(decodeAgentMarkdown(new Uint8Array(agentMarkdownMaxBytes).fill(65)).length,agentMarkdownMaxBytes);
  for(const bytes of [new Uint8Array(agentMarkdownMaxBytes+1).fill(65),new Uint8Array([0xff,0xfe]),new Uint8Array([65,0,66]),new TextEncoder().encode('  \n')])assert.throws(()=>decodeAgentMarkdown(bytes));
});

test('host markdown import only reads regular absolute markdown files and does not alter originals', async t => {
  const dir=mkdtempSync('/tmp/harbor-md-import-');t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const role='# Vai trò\n\nGiữ nguyên newline.\n', file=join(dir,'Role.MD');
  writeFileSync(file,role);
  assert.deepEqual(await readAgentMarkdown(file),{name:'Role.MD',instructions:role});
  assert.deepEqual(await readAgentMarkdown(file),{name:'Role.MD',instructions:role});
  const large=join(dir,'large.md');writeFileSync(large,Buffer.alloc(agentMarkdownMaxBytes+1,65));
  const invalid=join(dir,'invalid.md');writeFileSync(invalid,Buffer.from([0xff,0xfe]));
  const empty=join(dir,'empty.md');writeFileSync(empty,' \n');
  const txt=join(dir,'secret.txt');writeFileSync(txt,'Not markdown');
  const symlink=join(dir,'link.md');symlinkSync(txt,symlink);
  const directory=join(dir,'folder.md');mkdirSync(directory);
  for(const path of [large,invalid,empty,txt,symlink,directory,'relative.md',file+'\0'])await assert.rejects(readAgentMarkdown(path),{status:400});
  await assert.rejects(readAgentMarkdown(join(dir,'missing.md')),{status:404});
});
