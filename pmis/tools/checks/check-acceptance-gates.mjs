#!/usr/bin/env node
/**
 * Go-live acceptance gates (engines batch 3/3, item 14): the signed server
 * restore drill in pmis/infra/restore-drill.md and, when a filled device
 * run sheet is given, the signed real-device matrix. Operator-run before
 * go-live, never a CI gate: it stays red (exit 1) until the signed
 * evidence exists, and an automated script test, a local demo entry or an
 * emulator pass never satisfies it.
 *
 *   node pmis/tools/checks/check-acceptance-gates.mjs [device-run-sheet.csv]
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** A signed server drill entry: heading under ## Entries plus every signed marker. Returns the entry heading or null. */
export function signedRestoreEntry(text) {
  const entries = text.split(/^## Entries$/m)[1] ?? '';
  for (const block of entries.split(/^### /m).slice(1)) {
    const heading = block.split('\n')[0].trim();
    const has = (re) => re.test(block);
    if (
      has(/^- Signed: \S.* \d{4}-\d{2}-\d{2}$/m) &&
      has(/^- Snapshot id: \S/m) &&
      has(/^- Scratch database: \S/m) &&
      has(/^- RTO: \S/m) &&
      has(/^- Result: pass$/m)
    ) return heading;
  }
  return null;
}

/** Scores a filled device run sheet CSV: every row passed, signed, with evidence. */
export function deviceSheetVerdict(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const header = (lines[0] ?? '').split(',');
  const col = (n) => header.indexOf(n);
  const [outcome, signedBy, evidenceRef] = [col('outcome'), col('signedBy'), col('evidenceRef')];
  if ([outcome, signedBy, evidenceRef].some((i) => i < 0)) return { ok: false, reason: 'sheet header lacks outcome/signedBy/evidenceRef' };
  const rows = lines.slice(1).map((l) => l.split(',').map((c) => c.trim()));
  if (rows.length === 0) return { ok: false, reason: 'sheet has no cases' };
  const bad = rows.filter((r) => r[outcome] !== 'pass' || !r[signedBy] || !r[evidenceRef]).length;
  return bad === 0
    ? { ok: true, reason: `${rows.length} cases passed, signed, with evidence` }
    : { ok: false, reason: `${bad} of ${rows.length} cases not passed/signed/with evidence` };
}

export function main(argv) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const drill = readFileSync(join(root, 'infra', 'restore-drill.md'), 'utf8');
  const entry = signedRestoreEntry(drill);
  console.log(entry
    ? `restore gate: signed server drill entry "${entry}"`
    : 'restore gate: OUTSTANDING — no signed server drill entry in pmis/infra/restore-drill.md');
  let ok = entry !== null;
  if (argv[0]) {
    const v = deviceSheetVerdict(readFileSync(argv[0], 'utf8'));
    console.log(`device gate: ${v.ok ? 'signed sheet accepted' : 'OUTSTANDING'} — ${v.reason}`);
    ok = ok && v.ok;
  } else {
    console.log('device gate: OUTSTANDING — no filled run sheet given (device-acceptance-cli sheet/check)');
    ok = false;
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
