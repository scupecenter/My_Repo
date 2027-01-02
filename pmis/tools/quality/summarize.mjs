// Summarise Knip, jscpd and Spectral JSON reports into one Markdown table.
// Every Knip issue type present in the report is counted and shown, never
// hidden: the shrink-only ratchet gate (check-ratchet.mjs against
// ratchet-baseline.json) fails the job on any count above its baseline and
// on any issue type with no baseline entry. A missing report (for example
// when an early architecture gate fails before the tools run) must not
// suppress the summary: it is named explicitly below, its counts are shown
// as missing rather than zero, the summary file is still written, and only
// then does this script exit non-zero so the missing report still fails.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';

const dir = new URL('./quality-reports/', import.meta.url);
const missing = [];
const read = (name, fallback) => {
  const path = new URL(name, dir);
  if (!existsSync(path)) {
    missing.push(name);
    return fallback;
  }
  return JSON.parse(readFileSync(path, 'utf8'));
};
const isMissing = (name) => missing.includes(name);
const show = (name, value) => (isMissing(name) ? 'missing report' : value);

const knip = read('knip.json', {});
const knipIssues = Array.isArray(knip.issues) ? knip.issues : [];
const knipCount = (key) => knipIssues.reduce((n, issue) => n + (Array.isArray(issue[key]) ? issue[key].length : 0), 0);
const knipKeys = [...new Set(knipIssues.flatMap((issue) =>
  Object.entries(issue).filter(([, value]) => Array.isArray(value)).map(([key]) => key)))].sort();
const knipByWorkspace = {};
for (const issue of knipIssues) {
  const ws = issue.file?.includes('apps/api/') ? 'api' : issue.file?.includes('apps/web/') ? 'web' : 'other';
  knipByWorkspace[ws] = (knipByWorkspace[ws] ?? 0) + knipKeys.reduce((n,k)=>n+(Array.isArray(issue[k])?issue[k].length:0),0);
}

const jscpd = read('jscpd/jscpd-report.json', {});
const clones = jscpd.duplicates ?? [];
const stats = jscpd.statistics?.total ?? {};
const formatClones = (format) => jscpd.statistics?.formats?.[format]?.clones ?? 0;

const spectral = read('spectral.json', []);
const sev = { 0: 'error', 1: 'warn', 2: 'info', 3: 'hint' };
const spectralBy = {};
for (const item of spectral) {
  const key = `${sev[item.severity] ?? item.severity}:${item.code}`;
  spectralBy[key] = (spectralBy[key] ?? 0) + 1;
}
const spectralCount = (name) => spectral.filter((i) => sev[i.severity] === name).length;

const lines = [
  '## Code quality tools (shrink-only ratchet gate)',
  '',
  '| Tool | Measure | Count |',
  '|---|---|---:|',
  ...knipKeys.map((key) => `| Knip | ${key} | ${show('knip.json', knipCount(key))} |`),
  `| Knip | suppressed | ${show('knip.json', Array.isArray(knip.suppressed) ? knip.suppressed.length : 'missing')} |`,
  `| Knip | issues in API tree | ${show('knip.json', knipByWorkspace.api ?? 0)} |`,
  `| Knip | issues in web tree | ${show('knip.json', knipByWorkspace.web ?? 0)} |`,
  `| jscpd | clones | ${show('jscpd/jscpd-report.json', clones.length)} |`,
  `| jscpd | duplicated lines | ${show('jscpd/jscpd-report.json', stats.duplicatedLines ?? 0)} |`,
  `| jscpd | duplicated percentage | ${show('jscpd/jscpd-report.json', stats.percentage ?? 0)} |`,
  `| jscpd | TypeScript clones | ${show('jscpd/jscpd-report.json', formatClones('typescript'))} |`,
  `| jscpd | TSX clones | ${show('jscpd/jscpd-report.json', formatClones('tsx'))} |`,
  `| Spectral | errors | ${show('spectral.json', spectralCount('error'))} |`,
  `| Spectral | warnings | ${show('spectral.json', spectralCount('warn'))} |`,
  `| Spectral | info | ${show('spectral.json', spectralCount('info'))} |`,
  '',
  '### Spectral by rule',
  '',
  ...(isMissing('spectral.json')
    ? ['- missing report: spectral.json']
    : Object.entries(spectralBy).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`- ${k}: ${v}`)),
  '',
  ...(missing.length
    ? [
        '### Missing reports',
        '',
        ...missing.map((name) => `- missing report: ${name} (not generated; an earlier step failed before this report was produced, so its counts above are not measurements)`),
        '',
      ]
    : []),
];
const out = lines.join('\n');
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('summary.md', dir), out);
console.log(out);
if (missing.length) {
  console.error(`missing report(s): ${missing.join(', ')}`);
  process.exitCode = 1;
}
