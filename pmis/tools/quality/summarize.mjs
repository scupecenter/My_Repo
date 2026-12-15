// Summarise Knip, jscpd and Spectral JSON reports into one Markdown table.
// Advisory first measurement: findings are counted and classified, never hidden;
// the workflow fails only when a report is missing or unparseable (tool crash),
// not on the findings themselves. Tighten to a shrink-only ratchet once the
// baseline below is recorded in the Master.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const dir = new URL('./quality-reports/', import.meta.url);
const read = (name) => {
  const path = new URL(name, dir);
  if (!existsSync(path)) throw new Error(`missing report: ${name}`);
  return JSON.parse(readFileSync(path, 'utf8'));
};

const knip = read('knip.json');
const knipIssues = Array.isArray(knip.issues) ? knip.issues : [];
const knipCount = (key) => knipIssues.reduce((n, issue) => n + (Array.isArray(issue[key]) ? issue[key].length : 0), 0);
const knipByWorkspace = {};
for (const issue of knipIssues) {
  const ws = issue.file?.includes('apps/api/') ? 'api' : issue.file?.includes('apps/web/') ? 'web' : 'other';
  knipByWorkspace[ws] = (knipByWorkspace[ws] ?? 0) + ['files','dependencies','unlisted','unresolved','exports','types','duplicates'].reduce((n,k)=>n+(Array.isArray(issue[k])?issue[k].length:0),0);
}

const jscpd = read('jscpd/jscpd-report.json');
const clones = jscpd.duplicates ?? [];
const stats = jscpd.statistics?.total ?? {};
const formatClones = (format) => jscpd.statistics?.formats?.[format]?.clones ?? 0;

const spectral = read('spectral.json');
const sev = { 0: 'error', 1: 'warn', 2: 'info', 3: 'hint' };
const spectralBy = {};
for (const item of spectral) {
  const key = `${sev[item.severity] ?? item.severity}:${item.code}`;
  spectralBy[key] = (spectralBy[key] ?? 0) + 1;
}
const spectralCount = (name) => spectral.filter((i) => sev[i.severity] === name).length;

const lines = [
  '## Code quality tools (advisory measurement)',
  '',
  '| Tool | Measure | Count |',
  '|---|---|---:|',
  `| Knip | unused files | ${knipCount('files')} |`,
  `| Knip | unused exports | ${knipCount('exports')} |`,
  `| Knip | unused types | ${knipCount('types')} |`,
  `| Knip | unused dependencies | ${knipCount('dependencies')} |`,
  `| Knip | unlisted dependencies | ${knipCount('unlisted')} |`,
  `| Knip | unresolved imports | ${knipCount('unresolved')} |`,
  `| Knip | duplicate exports | ${knipCount('duplicates')} |`,
  `| Knip | issues in API tree | ${knipByWorkspace.api ?? 0} |`,
  `| Knip | issues in web tree | ${knipByWorkspace.web ?? 0} |`,
  `| jscpd | clones | ${clones.length} |`,
  `| jscpd | duplicated lines | ${stats.duplicatedLines ?? 0} |`,
  `| jscpd | duplicated percentage | ${stats.percentage ?? 0} |`,
  `| jscpd | TypeScript clones | ${formatClones('typescript')} |`,
  `| jscpd | TSX clones | ${formatClones('tsx')} |`,
  `| Spectral | errors | ${spectralCount('error')} |`,
  `| Spectral | warnings | ${spectralCount('warn')} |`,
  `| Spectral | info | ${spectralCount('info')} |`,
  '',
  '### Spectral by rule',
  '',
  ...Object.entries(spectralBy).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`- ${k}: ${v}`),
  '',
];
const out = lines.join('\n');
writeFileSync(new URL('summary.md', dir), out);
console.log(out);
