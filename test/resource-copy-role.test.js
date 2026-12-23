import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,statSync,utimesSync,existsSync,symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copyResources,updateResourceGuideRole } from '../server/modules/accounts/resource-copy.js';
import { formats,resourceHome } from '../server/modules/accounts/agent-formats/index.js';

for(const provider of ['codex','claude','gemini'])test(provider+' role-only guide update keeps managed file hashes, private text and skill resources',t=>{
  const root=mkdtempSync(join(tmpdir(),'harbor-role-fast-')),source=join(root,'source'),profile=join(root,'profile');
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const home=resourceHome(provider,profile),{guide,skills}=formats[provider];
  mkdirSync(home,{recursive:true});mkdirSync(join(source,'skills','demo'),{recursive:true});
  const src=join(source,'skills','demo','SKILL.md'),dest=join(home,skills,'demo','SKILL.md'),guidePath=join(home,guide);
  writeFileSync(src,'SKILL FIRST');writeFileSync(join(source,guide),'SHARED EXACT\n');writeFileSync(guidePath,'PRIVATE USER TEXT\n');
  const oldRole='OLD ROLE\n exact',newRole='NEW ROLE\n unchanged trailing space ';
  const options={skillsPaths:[source],role:oldRole};
  copyResources(provider,profile,'',options);
  const ledgerPath=join(home,provider==='codex'?'.agent-harbor-shared.json':'.agent-harbor-shared-resources.json');
  const oldLedger=JSON.parse(readFileSync(ledgerPath,'utf8'));
  const originalGuide=readFileSync(guidePath,'utf8');
  const origStat=statSync(dest);writeFileSync(src,'SKILL LATER');utimesSync(src,origStat.atime,origStat.mtime);
  writeFileSync(join(source,guide),'SOURCE GUIDE CHANGED');
  assert.ok(updateResourceGuideRole(provider,profile,oldRole,newRole));
  const nextGuide=readFileSync(guidePath,'utf8'),nextLedger=JSON.parse(readFileSync(ledgerPath,'utf8'));
  assert.match(nextGuide,/^PRIVATE USER TEXT\n/);assert.ok(nextGuide.includes(newRole+'\n\nSHARED EXACT\n'));assert.ok(!nextGuide.includes('SOURCE GUIDE CHANGED'));
  assert.deepEqual(nextLedger,oldLedger);assert.equal(readFileSync(dest,'utf8'),'SKILL FIRST');assert.equal(statSync(dest).ino,origStat.ino);
  assert.notEqual(nextGuide,originalGuide);
  // Normal explicit refresh uses current file content even if length and mtime were unchanged.
  copyResources(provider,profile,'',{...options,role:newRole});
  assert.equal(readFileSync(dest,'utf8'),'SKILL LATER');assert.match(readFileSync(guidePath,'utf8'),/SOURCE GUIDE CHANGED/);
  // A locally edited destination with identical size and restored mtime must not be overwritten.
  const changed=statSync(dest);writeFileSync(dest,'LOCAL EXACT');utimesSync(dest,changed.atime,changed.mtime);writeFileSync(src,'SKILL THIRD');
  copyResources(provider,profile,'',{...options,role:newRole});
  assert.equal(readFileSync(dest,'utf8'),'LOCAL EXACT');
  // Tampering with a marked managed block fails closed rather than truncating it.
  const tampered=readFileSync(guidePath,'utf8').replace(newRole,'USER MODIFIED');
  writeFileSync(guidePath,tampered);
  assert.throws(()=>updateResourceGuideRole(provider,profile,newRole,'other'),/đã bị chỉnh sửa/);
  assert.equal(readFileSync(guidePath,'utf8'),tampered);
});
test('legacy whole managed guide digest updates exactly; locally modified unmarked guide goes through full sync',t=>{
  const root=mkdtempSync(join(tmpdir(),'harbor-guide-legacy-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const profile=join(root,'profile'),source=join(root,'source');mkdirSync(source);mkdirSync(profile);
  writeFileSync(join(source,'CLAUDE.md'),'RULES');
  copyResources('claude',profile,'',{skillsPaths:[source],role:'old role'});
  const guidePath=join(profile,'CLAUDE.md');
  assert.equal(readFileSync(guidePath,'utf8'),'old role\n\nRULES');
  assert.ok(updateResourceGuideRole('claude',profile,'old role','new role'));
  assert.equal(readFileSync(guidePath,'utf8'),'new role\n\nRULES');
  writeFileSync(guidePath,'my private unmarked modified text');
  assert.equal(updateResourceGuideRole('claude',profile,'new role','next role'),null);
  assert.equal(readFileSync(guidePath,'utf8'),'my private unmarked modified text');
  copyResources('claude',profile,'',{skillsPaths:[source],role:'next role'});
  assert.match(readFileSync(guidePath,'utf8'),/^my private unmarked modified text\n\n<!-- harbor:start /);
});
test('role update does not follow symlinked guide or ledger',t=>{
  const root=mkdtempSync(join(tmpdir(),'harbor-guide-link-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const profile=join(root,'profile');mkdirSync(profile);
  const outside=join(root,'outside');writeFileSync(outside,'PRIVATE');
  copyResources('claude',profile,'',{role:'old'});
  const guide=join(profile,'CLAUDE.md'),ledger=join(profile,'.agent-harbor-shared-resources.json');
  rmSync(guide);symlinkSync(outside,guide);
  assert.throws(()=>updateResourceGuideRole('claude',profile,'old','new'),/riêng/);
  assert.equal(readFileSync(outside,'utf8'),'PRIVATE');
  rmSync(ledger);symlinkSync(outside,ledger);
  assert.throws(()=>updateResourceGuideRole('claude',profile,'old','new'),/Ledger/);
  assert.equal(readFileSync(outside,'utf8'),'PRIVATE');
});
