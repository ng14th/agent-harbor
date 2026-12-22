import { join } from 'node:path';
import codex from './codex/layout.json' with { type: 'json' };
import claude from './claude/layout.json' with { type: 'json' };
import gemini from './gemini/layout.json' with { type: 'json' };

export const formats = { codex, claude, gemini };
export const resourceHome = (provider, profile) => join(profile, formats[provider].home);
