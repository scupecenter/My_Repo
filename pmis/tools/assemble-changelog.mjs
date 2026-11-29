// Prints the changelog fragments (docs/changelog-fragments/*.md except README.md), newest first, to stdout. It never writes CHANGELOG.md (N-027).
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'changelog-fragments');
const files = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort().reverse();
process.stdout.write(files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n') + (files.length ? '\n' : ''));
