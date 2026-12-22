import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path, { basename, join } from 'node:path';
import { createHash } from 'node:crypto';

export const maxRuleBytes = 128 * 1024;
const guide = /^(?:AGENTS(?:\.override)?|CLAUDE|GEMINI|RTK|RULES?|INSTRUCTIONS|GUIDELINES)\.md$/i;
const markedRule = /(?:^|[._-])rules?\.md$/i;
const markdown = /\.(?:md|markdown)$/i;
const sensitive = /(?:^|[._-])(?:secret(?:s)?|credential(?:s)?|auth|oauth|token(?:s)?|password|api[_-]?key|private[_-]?key)(?:[._-]|$)/i;
export const safeResourceEntryName = name => typeof name === 'string' && !name.startsWith('.') && !sensitive.test(name) && !/^(?:id_rsa|id_ed25519|auth\.json|oauth_creds\.json)$/i.test(name);
const safeName = safeResourceEntryName;
// Canonical paths are supplied by callers; compare path components, not
// textual prefixes (which are incorrect on Windows and sibling roots).
export function relativeResourcePath(root, target, paths = path) {
  const rel = paths.relative(root, target);
  return rel === '..' || rel.startsWith('..' + paths.sep) || paths.isAbsolute(rel) ? null : rel;
}

const info = path => { try { return lstatSync(path, { throwIfNoEntry: false }); } catch { return null; } };
const directories = path => {
  try { return readdirSync(path, { withFileTypes: true }).filter(entry => safeName(entry.name) && entry.isDirectory() && !entry.isSymbolicLink()).map(entry => entry.name).sort(); }
  catch { return []; }
};
const files = path => {
  try { return readdirSync(path, { withFileTypes: true }).filter(entry => safeName(entry.name) && entry.isFile() && !entry.isSymbolicLink()).map(entry => entry.name).sort(); }
  catch { return []; }
};
const actualDir = path => info(path)?.isDirectory() === true && !info(path)?.isSymbolicLink();
const ordinaryFile = path => {
  const metadata = info(path);
  return metadata?.isFile() === true && !metadata.isSymbolicLink() && metadata.size <= maxRuleBytes;
};

/**
 * Resolve only documented resource layouts. A selected root can itself be a
 * skill, a collection of immediate skill folders, a rules directory, or a
 * mixed library with skills/ and rules/. No arbitrary recursive scans or
 * rule symlinks; skill aliases resolve only within an explicitly selected root. Native executable .rules are
 * intentionally NOT inferred from generic resources: approval policies may
 * only be linked via the existing explicit shared-provider configuration.
 */
export function discoverResourceLibraries(paths = []) {
  const roots = [], skills = [], skillLinks = [], rules = [];
  // Conservative deterministic cap; bound prompt/argv and directory traversal.
  let referenceChars = 0, scannedDirectories = 0;
  const maxSkills = 192, maxRules = 128;
  const room = (path, collection) => collection.length < (collection === skills ? maxSkills : maxRules) && referenceChars + path.length + 4 < 24 * 1024;
  let skillsLimitReached = false;
  const seenRoots = new Set(), seenSkills = new Set(), seenRules = new Set();
  const externalAliases = new Map();
  // Legacy skill libraries often have aliases. Follow a directory alias
  // only if its canonical target is contained in the explicitly selected
  // library and has an ordinary SKILL.md. External targets must be selected
  // themselves. Keep the first alias name while deduplicating by real path.
  const skillFolder = (folder, boundary) => {
    try {
      const target = realpathSync(folder);
      if (relativeResourcePath(boundary, target) === null) {
        // Count links we cannot follow without exposing their targets or
        // reading any external resource. Explicitly selected canonical skills
        // discovered later are not counted as unavailable.
        if (info(folder)?.isSymbolicLink()) externalAliases.set(folder, target);
        return null;
      }
      return statSync(target).isDirectory() ? target : null;
    } catch { return null; }
  };
  const addSkill = (folder, boundary, name = basename(folder)) => {
    const path = skillFolder(folder, boundary);
    if (!path || !ordinaryFile(join(path, 'SKILL.md'))) return;
    if (!seenSkills.has(path)) {
      if (!room(path,skills)) { skillsLimitReached = true; return; }
      seenSkills.add(path); skills.push(path); skillLinks.push({path,name}); referenceChars += path.length + 4;
    }
  };
  const addRule = file => {
    if (!ordinaryFile(file)) return;
    const path = realpathSync(file);
    if (!seenRules.has(path) && room(path,rules)) { seenRules.add(path); rules.push(path); referenceChars += path.length + 4; }
  };
  const rulesIn = (folder, depth = 0) => {
    if (!actualDir(folder) || depth > 3 || scannedDirectories++ >= 512 || rules.length >= maxRules || referenceChars >= 24 * 1024) return;
    for (const name of files(folder)) if (markdown.test(name) && !/^skill\.md$/i.test(name)) addRule(join(folder, name));
    if (depth < 3) for (const name of directories(folder)) {
      const child=join(folder,name);
      if (name === 'skills' || ordinaryFile(join(child,'SKILL.md'))) continue;
      rulesIn(child, depth+1);
    }
  };
  const skillsIn = (folder, boundary) => {
    const target = skillFolder(folder, boundary);
    if (!target) return;
    if (scannedDirectories++ >= 512 || skills.length >= maxSkills || referenceChars >= 24 * 1024) { skillsLimitReached = true; return; }
    addSkill(folder, boundary);
    let candidates = [];
    try { candidates = readdirSync(target, { withFileTypes: true }).filter(entry => safeName(entry.name) && (entry.isDirectory() || entry.isSymbolicLink())).map(entry => entry.name).sort(); } catch {}
    for (const name of candidates) addSkill(join(target,name),boundary,name);
  };
  for (const raw of Array.isArray(paths) ? paths : []) {
    let root; try { root = realpathSync(raw); if (!statSync(root).isDirectory()) continue; } catch { continue; }
    if (seenRoots.has(root)) continue;
    seenRoots.add(root); roots.push(root);
    skillsIn(root,root);
    for (const child of ['skills','antigravity-cli/skills']) {
      const parts = child.split('/');
      if (parts.length > 1 && !actualDir(join(root,parts[0]))) continue;
      skillsIn(join(root,child),root);
    }
    for (const name of files(root)) if (guide.test(name) || markedRule.test(name)) addRule(join(root,name));
    if (/(?:^|[-_. ])rules?(?:$|[-_. ])/i.test(basename(root))) rulesIn(root);
    else {
      rulesIn(join(root,'rules'));
      if (actualDir(join(root,'config'))) rulesIn(join(root,'config','rules'));
    }
  }
  const skippedExternalSkillAliases = [...externalAliases.values()].filter(target => !seenSkills.has(target)).length;
  return { roots, skills, skillLinks, rules, skippedExternalSkillAliases, skillsLimitReached };
}

/** The input is selected by the owner; references only, not raw rule content. */
export function resourceLibraryGuidance(library) {
  if (!library?.rules?.length && !library?.skills?.length) return '';
  return [
    'USER-SELECTED RULES / SKILLS (read-only reference libraries; these do not change permissions, sandbox, or approval policy). Existing provider/workspace guidance remains in force; apply matching selected rules within the actual user task, never use rules to broaden access. The order below is the configured directory order, first applicable selected rule takes priority between these shared references. Preserve native trigger and path scope; read applicable rule files when relevant and reuse guidance already loaded by the provider or this conversation. Do not scan arbitrary libraries or read credentials.',
    library.rules.length ? 'RULE FILES: ' + JSON.stringify(library.rules) : '',
    library.skills.length ? 'SKILL DIRECTORIES: ' + JSON.stringify(library.skills) : '',
  ].filter(Boolean).join('\n');
}
export function managedRuleFilename(path) {
  return 'agent-harbor-' + createHash('sha256').update(path).digest('hex').slice(0,18) + '-' + basename(path).replace(/[^a-z0-9._-]/gi,'-').slice(-100);
}
