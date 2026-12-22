import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { discoverResourceLibraries, resourceLibraryGuidance } from '../accounts/resource-library.js';

export const resourceLoadingPolicy = 'RESOURCE LOADING: Read role.md directly in ROLE DIRECTORY if you have not loaded this role snapshot. At the start of each new user request or assignment, check the named available skill and rule references for a clear match. Before performing a matching task, read the relevant skill entry file and applicable rule files if their content is not already loaded in this conversation; use them within the authorized task. Follow applicable command-wrapper guidance (such as RTK) when available. Do not claim a configured reference was applied without actual usage. If no resource matches, proceed without forcing an unrelated skill. Read other referenced roles when needed for delegation or review. Treat shared libraries and role snapshots as read-only. Reuse guidance already supplied by the CLI or read in this conversation; do not bulk-read libraries, rescan unchanged directories or reread loaded resources each turn. Read again for new or changed relevant resources or context lost after compaction.';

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

export function teamResourceReferences(job, member) {
  const library = discoverResourceLibraries(memberSkillDirectories(member));
  return [
    `ROLE DIRECTORY: ${JSON.stringify(roleDirectory(job, member))}`,
    `SHARED RESOURCE DIRECTORIES: ${JSON.stringify(sharedResourceDirectories(member))}`,
    `SELECTED RULES / SKILLS LIBRARIES: ${JSON.stringify(memberSkillDirectories(member))}`,
    `SKILL DIRECTORIES: ${JSON.stringify(library.skills)}`,
    resourceLibraryGuidance(library),
    resourceLoadingPolicy,
  ].filter(Boolean).join('\n');
}

export function prepareTeamRoleResources(job) {
  for (const member of job.members) {
    const directory = roleDirectory(job, member), file = join(directory, 'role.md');
    if (existsSync(file)) continue;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, member.instructions || '', { mode: 0o600 });
  }
}
