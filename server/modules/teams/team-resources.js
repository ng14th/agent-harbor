import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

export const resourceLoadingPolicy = 'RESOURCE LOADING: Directory references contain no file contents. On first use, discover and read your role in ROLE DIRECTORY, then only shared guidance, rules and skills relevant to the task. Use other TEAM role directories when needed for delegation. Shared libraries and role snapshots are read-only. Do not bulk-read libraries. Retain discovered paths and loaded guidance in this native conversation and reuse that context on later turns; do not rescan unchanged directories or reread loaded resources each turn. Read again only for a new relevant resource, an explicitly changed reference or resource, or context lost after compaction. Never assume provider cache hits or token savings.';

export function roleDirectory(job, member) {
  const revision = createHash('sha256').update(member.instructions || '').digest('hex');
  return join(job.path, 'roles', revision);
}

export function sharedResourceDirectories(member) {
  if (member.sharedResourcePath !== undefined) return member.sharedResourcePath ? [member.sharedResourcePath] : [];
  const source = member[{ codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' }[member.provider || 'codex']];
  if (source) return [source];
  // Older jobs saved the source paths alongside inline shared instructions.
  const legacy = /^SHARED [\w.]+ \(([^\n]+)\):\n/.exec(member.sharedInstructions || '');
  return legacy ? [dirname(legacy[1])] : [];
}

export function teamResourceReferences(job, member) {
  return [
    `ROLE DIRECTORY: ${JSON.stringify(roleDirectory(job, member))}`,
    `SHARED RESOURCE DIRECTORIES: ${JSON.stringify(sharedResourceDirectories(member))}`,
    `SKILL DIRECTORIES: ${JSON.stringify(member.skillsPaths || (member.skillsPath ? [member.skillsPath] : []))}`,
    resourceLoadingPolicy,
  ].join('\n');
}

export function prepareTeamRoleResources(job) {
  for (const member of job.members) {
    const directory = roleDirectory(job, member), file = join(directory, 'role.md');
    if (existsSync(file)) continue;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, member.instructions || '', { mode: 0o600 });
  }
}
