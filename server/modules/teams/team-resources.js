import { dirname } from 'node:path';

export const memberSkillDirectories = member => member.skillsPaths || (member.skillsPath ? [member.skillsPath] : []);

export function sharedResourceDirectories(member) {
  if (member.sharedResourcePath !== undefined) return member.sharedResourcePath ? [member.sharedResourcePath] : [];
  const source = member[{ codex: 'sharedCodexPath', claude: 'sharedClaudePath', gemini: 'sharedGeminiPath' }[member.provider || 'codex']];
  if (source) return [source];
  // Older jobs saved the source paths alongside inline shared instructions.
  const legacy = /^SHARED [\w.]+ \(([^\n]+)\):\n/.exec(member.sharedInstructions || '');
  return legacy ? [dirname(legacy[1])] : [];
}
