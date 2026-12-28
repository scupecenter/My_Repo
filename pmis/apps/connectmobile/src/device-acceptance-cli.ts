/**
 * Operator consumer of the MOB-18 real-device acceptance gate.
 *
 *   node dist/device-acceptance-cli.js sheet            print the run sheet CSV
 *   node dist/device-acceptance-cli.js check <sheet>    score a filled sheet
 *
 * `check` exits 0 only when every matrix case passed on a real reference
 * device with a signer and evidence; anything else exits 1 and prints the
 * verdict. It never claims acceptance on its own: the signed sheet is the
 * evidence, this is only its reader.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { deviceAcceptanceGate, deviceRunSheetCsv, type DeviceTestResult } from './device-acceptance.js';

/** Parses a filled run sheet (the CSV `deviceRunSheetCsv` prints) into gate results. Blank outcome rows are unrun cases. */
export function parseRunSheetCsv(text: string): DeviceTestResult[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const header = lines[0]?.split(',') ?? [];
  const col = (name: string) => header.indexOf(name);
  const [caseId, outcome, signedBy, evidenceRef] = [col('caseId'), col('outcome'), col('signedBy'), col('evidenceRef')];
  if ([caseId, outcome, signedBy, evidenceRef].some((i) => i < 0)) {
    throw new Error('run sheet header must carry caseId,outcome,signedBy,evidenceRef');
  }
  const results: DeviceTestResult[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',').map((c) => c.trim());
    const o = cells[outcome];
    if (!o) continue;
    if (o !== 'pass' && o !== 'fail' && o !== 'blocked') throw new Error(`unknown outcome "${o}" for ${cells[caseId]}`);
    results.push({
      caseId: cells[caseId] as string,
      outcome: o,
      signedBy: cells[signedBy] || undefined,
      evidenceRef: cells[evidenceRef] || undefined,
    });
  }
  return results;
}

export function main(argv: string[]): number {
  const [cmd, arg] = argv;
  if (cmd === 'sheet') {
    process.stdout.write(deviceRunSheetCsv());
    return 0;
  }
  if (cmd === 'check' && arg) {
    const verdict = deviceAcceptanceGate(parseRunSheetCsv(readFileSync(arg, 'utf8')));
    process.stdout.write(`${JSON.stringify(verdict, null, 2)}\n`);
    return verdict.accepted ? 0 : 1;
  }
  process.stderr.write('usage: device-acceptance-cli sheet | check <run-sheet.csv>\n');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
