#!/usr/bin/env node
/**
 * identity-census.mjs — regenerate the commit-identity census from a checkout.
 *
 * Reads `git log` (all of HEAD by default), groups commits by author email
 * and by committer email, and emits a Markdown census: totals, one row per
 * identity (name spellings seen, linked account login when git records one
 * is not available locally, author/committer counts, first/last date), and
 * the classification recorded in the baseline file. An identity that is not
 * in the baseline is marked `new-unverified` — this script never guesses who
 * an identity is; classification is a human decision with evidence, under
 * pmis/docs/audits/identity-census.md.
 *
 * Usage:
 *   node pmis/tools/checks/identity-census.mjs [--repo <path>] [--range <rev-range>]
 *     [--since <date>] [--baseline <path>] [--out <path>]
 *
 *   --repo      repository checkout to read (default: current directory)
 *   --range     git rev range to read (default: HEAD, i.e. all of history)
 *   --since     only commits after this date (git log --since value)
 *   --baseline  identity-baseline.txt (default: beside this script)
 *   --out       write the census to this file instead of stdout
 *
 * Reads local git history only; writes no commit and changes nothing.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
function opt(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const repo = opt('--repo', '.');
const range = opt('--range', 'HEAD');
const since = opt('--since', null);
const out = opt('--out', null);
const baselinePath = opt(
  '--baseline',
  join(dirname(fileURLToPath(import.meta.url)), 'identity-baseline.txt'),
);

/** Baseline format: `<email> <classification>` per line; `#` starts a comment. */
export function parseBaseline(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [email, classification] = trimmed.split(/\s+/);
    if (email) map.set(email.toLowerCase(), classification || 'recorded');
  }
  return map;
}

export function censusRows(commits, baseline) {
  const byEmail = new Map();
  const row = (email) => {
    const key = email.toLowerCase();
    if (!byEmail.has(key)) {
      byEmail.set(key, {
        email: key, names: new Set(), author: 0, committer: 0, first: null, last: null,
      });
    }
    return byEmail.get(key);
  };
  for (const c of commits) {
    for (const role of ['author', 'committer']) {
      const r = row(c[`${role}Email`]);
      r.names.add(c[`${role}Name`] || '(no name)');
      r[role] += 1;
      const date = (c[`${role}Date`] || '').slice(0, 10);
      if (date && (!r.first || date < r.first)) r.first = date;
      if (date && (!r.last || date > r.last)) r.last = date;
    }
  }
  return [...byEmail.values()]
    .map((r) => ({ ...r, names: [...r.names].sort(), classification: baseline.get(r.email) || 'new-unverified' }))
    .sort((a, b) => b.author + b.committer - (a.author + a.committer) || a.email.localeCompare(b.email));
}

function readCommits() {
  const gitArgs = [
    '-C', repo, 'log', range,
    '--format=%H%x1f%ae%x1f%an%x1f%aI%x1f%ce%x1f%cn%x1f%cI',
  ];
  if (since) gitArgs.push('--since', since);
  let raw;
  try {
    raw = execFileSync('git', gitArgs, { encoding: 'utf-8', maxBuffer: 128 * 1024 * 1024 });
  } catch (err) {
    process.stderr.write(`identity-census: git log failed in ${repo}: ${err.message}\n`);
    process.exit(1);
  }
  return raw.split('\n').filter(Boolean).map((line) => {
    const [sha, authorEmail, authorName, authorDate, committerEmail, committerName, committerDate] =
      line.split('\x1f');
    return { sha, authorEmail, authorName, authorDate, committerEmail, committerName, committerDate };
  });
}

function main() {
  const baseline = parseBaseline(readFileSync(baselinePath, 'utf-8'));
  const commits = readCommits();
  const rows = censusRows(commits, baseline);
  const fresh = rows.filter((r) => r.classification === 'new-unverified');
  const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf-8' }).trim();
  const lines = [
    '# Identity census (generated)',
    '',
    `- Repository head: \`${head}\``,
    `- Generated: ${new Date().toISOString().slice(0, 10)}`,
    `- Scope: ${range}${since ? `, commits since ${since}` : ''}`,
    `- Total commits: ${commits.length}`,
    `- Distinct identities (author or committer email): ${rows.length}`,
    `- Identities not in the baseline: ${fresh.length}`,
    '',
    '| Email | Name(s) seen | Author | Committer | First | Last | Classification |',
    '| --- | --- | ---: | ---: | --- | --- | --- |',
    ...rows.map((r) =>
      `| ${r.email} | ${r.names.join('; ')} | ${r.author} | ${r.committer} | ${r.first ?? ''} | ${r.last ?? ''} | ${r.classification} |`),
    '',
  ];
  const text = lines.join('\n');
  if (out) writeFileSync(out, text, 'utf-8');
  else process.stdout.write(text);
  if (fresh.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
