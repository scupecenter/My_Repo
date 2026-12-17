// Lockfile root-identity gate: every package-lock.json in the tree must
// name the same package as the package.json beside it, at the top level
// and in the root ("") entry of "packages", with the same version.
//
// Why: vulnerability scanners read the lockfile root identity. When
// pmis/design/forms/package-lock.json called its root package "forms"
// while package.json said "sham-cw-forms", grype matched the root
// against the unrelated public npm package "forms" and reported its
// advisories (GHSA-c56f-grv3-gpfr, GHSA-vwjj-2852-3765) against this
// repository. A stale root identity is therefore a false-positive
// generator, and this gate makes it a build failure instead.
//
// Node only, no dependencies, never executes repository code.
// Usage: node check-lockfile-identity.mjs [repoRoot]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
export const repoRoot = process.argv[2] ?? join(here, '..', '..', '..');

const SKIP_DIRS = new Set(['.git', 'node_modules']);

export function findLockfiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === 'package-lock.json') {
        out.push(relative(root, full).split(sep).join('/'));
      }
    }
  };
  walk(root);
  return out.sort();
}

// Pure comparison, exported for tests. Returns a list of problems;
// an empty list means the lockfile root identity matches package.json.
export function identityProblems(lockPath, pkg, lock) {
  const problems = [];
  const rootEntry = lock?.packages?.[''];
  if (!pkg?.name) {
    problems.push(`${lockPath}: sibling package.json has no "name" to match against`);
    return problems;
  }
  if (lock?.name !== pkg.name) {
    problems.push(
      `${lockPath}: lockfile name "${lock?.name ?? '(missing)'}" does not match package.json name "${pkg.name}" (regenerate the lockfile)`,
    );
  }
  if (!rootEntry) {
    problems.push(`${lockPath}: lockfile has no root ("") entry in "packages"`);
    return problems;
  }
  if (rootEntry.name !== pkg.name) {
    problems.push(
      `${lockPath}: lockfile root package name "${rootEntry.name ?? '(missing)'}" does not match package.json name "${pkg.name}" (regenerate the lockfile)`,
    );
  }
  if (pkg.version !== undefined) {
    if (lock.version !== pkg.version) {
      problems.push(
        `${lockPath}: lockfile version "${lock.version ?? '(missing)'}" does not match package.json version "${pkg.version}" (regenerate the lockfile)`,
      );
    }
    if (rootEntry.version !== pkg.version) {
      problems.push(
        `${lockPath}: lockfile root package version "${rootEntry.version ?? '(missing)'}" does not match package.json version "${pkg.version}" (regenerate the lockfile)`,
      );
    }
  }
  return problems;
}

export function checkLockfileIdentity(root = repoRoot) {
  const problems = [];
  const lockfiles = findLockfiles(root);
  for (const lockPath of lockfiles) {
    const pkgPath = join(dirname(lockPath), 'package.json');
    if (!existsSync(join(root, pkgPath))) {
      problems.push(`${lockPath}: no sibling package.json (${pkgPath})`);
      continue;
    }
    let pkg;
    let lock;
    try {
      pkg = JSON.parse(readFileSync(join(root, pkgPath), 'utf8'));
    } catch (error) {
      problems.push(`${pkgPath}: not valid JSON (${error.message})`);
      continue;
    }
    try {
      lock = JSON.parse(readFileSync(join(root, lockPath), 'utf8'));
    } catch (error) {
      problems.push(`${lockPath}: not valid JSON (${error.message})`);
      continue;
    }
    problems.push(...identityProblems(lockPath, pkg, lock));
  }
  return { lockfiles, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { lockfiles, problems } = checkLockfileIdentity();
  if (problems.length) {
    console.error(`Lockfile identity check FAILED (${problems.length}):`);
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log(
    `Lockfile identity check passed: ${lockfiles.length} lockfile(s) match their package.json name and version.`,
  );
}
