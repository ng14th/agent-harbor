import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, existsSync, writeFileSync, readFileSync, lstatSync, linkSync, rmSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { discoverResourceLibraries, relativeResourcePath } from '../accounts/resource-library.js';

export const resourceLoadingPolicy = 'RESOURCE LOADING: Read role.md directly in ROLE DIRECTORY if not loaded. Read RESOURCE MANIFEST when its reference changes or context is lost; it is a compact index, not permission grants. Resolve each entry against its numeric root index in roots. Use targeted search or read line ranges if the skill/rule name is already known; cache the index in context. For each new request or assignment, use the cached manifest to choose a matching skill/rule, and read only relevant entry files not already loaded (reread if their revision changed). Follow applicable command wrappers such as RTK; if nothing matches, proceed without unrelated resources. Never claim configured resources were applied without actual use. Treat all references and role snapshots as read-only. Reuse guidance already supplied by the CLI or conversation; do not bulk-read libraries or rescan unchanged directories. Read referenced team roles only when relevant.';

export function roleResourceRoot(job) {
  return join(job.promptLogPath || job.path, 'roles');
}

export function roleDirectory(job, member) {
  const revision = createHash('sha256').update(member.instructions || '').digest('hex');
  return join(roleResourceRoot(job), revision);
}

export const memberSkillDirectories = member => member.skillsPaths || (member.skillsPath ? [member.skillsPath] : []);

export function sharedResourceDirectories(member) {
  if (member.sharedResourcePath !== undefined) return member.sharedResourcePath ? [member.sharedResourcePath] : [];
  const source = member[{ codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' }[member.provider || 'codex']];
  if (source) return [source];
  // Older jobs saved the source paths alongside inline shared instructions.
  const legacy = /^SHARED [\w.]+ \(([^\n]+)\):\n/.exec(member.sharedInstructions || '');
  return legacy ? [dirname(legacy[1])] : [];
}

// Per-agent, per-role-owner immutable catalog snapshots. The scope owner is
// the leader for isolated review helpers; other agents' selections are not
// included. Role snapshots themselves remain available for delegation/review.
const digest = value => createHash('sha256').update(value).digest('hex');
const unique = paths => [...new Set(paths)];
const manifestCache = new WeakMap();
export const resourceManifestRoot = job => join(job.promptLogPath || job.path, 'resource-manifests');
export const resourceManifestDirectory = (job, member) => join(resourceManifestRoot(job), digest(String(job.promptLogOwner || member.id)));
export const resourceManifestScope = (job, member) => ({ root: resourceManifestRoot(job), directory: resourceManifestDirectory(job, member) });

function fileRevision(path) {
  try { const stat = statSync(path); return stat.isFile() ? [stat.size, stat.mtimeMs] : null; }
  catch { return null; }
}
function immutableManifest(file, content) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  for(const directory of [dirname(dirname(file)),dirname(file)]){
    const info=lstatSync(directory);
    if(!info.isDirectory()||(process.platform!=='win32'&&(info.mode&0o077)))throw new Error('Team manifest directory is not private.');
  }
  const check = () => {
    const info = lstatSync(file);
    if (!info.isFile() || (process.platform!=='win32'&&(info.mode & 0o077)) || info.size !== Buffer.byteLength(content) || readFileSync(file,'utf8') !== content)
      throw new Error('Team resource manifest is not a valid private immutable snapshot.');
  };
  if (existsSync(file)) { check(); return; }
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, content, { mode: 0o600, flag: 'wx' });
    try { linkSync(temporary,file); }
    catch (error) { if (error.code !== 'EEXIST') throw error; check(); }
  } finally { rmSync(temporary,{force:true}); }
}
export function prepareTeamResourceManifest(job, member) {
  const selectedDirectories = unique(memberSkillDirectories(member));
  const sharedDirectories = unique(sharedResourceDirectories(member));
  // The actual request job is a fresh object each turn. All subsequent rounds
  // share its snapshot; mutable configuration and new files are re-discovered
  // at the next request boundary, not bulk-scanned every agent turn.
  let cache = manifestCache.get(job);
  if (!cache) manifestCache.set(job, cache = new Map());
  const key = JSON.stringify([job.requestId || job.id, resourceManifestDirectory(job,member), member.provider || 'codex', selectedDirectories, sharedDirectories]);
  if (cache.has(key)) return cache.get(key);
  const library = discoverResourceLibraries(unique([...selectedDirectories,...sharedDirectories]));
  const roots=library.roots;
  const entry=(name,path)=>{
    const root=roots.findIndex(parent=>relativeResourcePath(parent,path)!==null);
    if(root<0)return null; // never introduce references outside discovery
    return {name,root,entry:relativeResourcePath(roots[root],path),revision:fileRevision(path)};
  };
  const skills=library.skillLinks.map(({name,path})=>entry(name,join(path,'SKILL.md'))).filter(Boolean);
  const rules=library.rules.map(path=>entry(basename(path),path)).filter(Boolean);
  // Valid JSON with a compact row per entry. Paths share canonical root
  // prefixes and can be located with grep or bounded read_file line ranges.
  const content=[
    '{',
    '"version":1,',
    '"selectedDirectories":'+JSON.stringify(selectedDirectories)+',',
    '"sharedDirectories":'+JSON.stringify(sharedDirectories)+',',
    '"roots":'+JSON.stringify(roots)+',',
    '"skills":['+skills.map(row=>JSON.stringify(row)).join(',\n')+'],',
    '"rules":['+rules.map(row=>JSON.stringify(row)).join(',\n')+'],',
    '"skippedExternalSkillAliases":'+JSON.stringify(library.skippedExternalSkillAliases)+',',
    '"skillsLimitReached":'+JSON.stringify(library.skillsLimitReached),
    '}','',
  ].join('\n');
  const file = join(resourceManifestDirectory(job,member),digest(content)+'.json');
  immutableManifest(file,content);
  cache.set(key,file);
  return file;
}
export function teamResourceReferences(job, member) {
  return [
    `ROLE DIRECTORY: ${JSON.stringify(roleDirectory(job, member))}`,
    `RESOURCE MANIFEST: ${JSON.stringify(prepareTeamResourceManifest(job, member))}`,
    resourceLoadingPolicy,
  ].join('\n');
}

export function prepareTeamRoleResources(job) {
  for (const member of job.members) {
    const directory = roleDirectory(job, member), file = join(directory, 'role.md');
    if (!existsSync(file)) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(file, member.instructions || '', { mode: 0o600 });
    }
    prepareTeamResourceManifest(job,member);
  }
}
