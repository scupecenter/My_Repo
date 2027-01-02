#!/usr/bin/env node
// SET-11 gate: the app role may not insert into audit_log/settings/settings_scoped directly;
// audit goes through log_audit_write and settings through a definer door. Static over apps/api/src.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(root, 'apps/api/src');
const bad = /INSERT\s+INTO\s+(?:public\.)?(audit_log|settings|settings_scoped)\b/i;
const hits = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.ts')) {
      readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
        if (bad.test(line)) hits.push(`${p.slice(root.length + 1)}:${i + 1}: ${line.trim()}`);
      });
    }
  }
};
walk(src);
if (hits.length) { console.error(`direct audit/settings writes:\n${hits.join('\n')}`); process.exit(1); }
console.log('direct audit/settings writes in apps/api/src: 0');
