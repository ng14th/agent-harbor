#!/usr/bin/env node
import { readFileSync } from 'node:fs';
if (!/password/i.test(process.argv.slice(2).join(' '))) process.exit(1);
try { process.stdout.write(JSON.parse(readFileSync(process.env.HARBOR_SSH_SECRET_FILE, 'utf8')).password + '\n'); }
catch { process.exit(1); }
