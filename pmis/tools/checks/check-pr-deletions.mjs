#!/usr/bin/env node
// Merge-result deletion guard (MRG-02).
//
// Some carriers carry reverts or deletions of files that exist on main.
// Their own checks run on the branch itself, so nothing notices that the
// merge result would silently remove part of main if conflicts were
// resolved in favour of the branch. This guard fails a pull request whose
// merge result deletes more than MAX_UNDECLARED files that the pull
// request body does not list by exact repository-relative path. A carrier
// that really removes files declares every one of them in its body (one
// path per line is the clearest form) and passes at any count.
//
// The comparison is against the merge result, not the branch alone:
//   - when BASE is an ancestor of HEAD (the CI checkout of a pull request
//     is the merge commit, so this is the normal case), deletions are
//     `git diff --diff-filter=D BASE HEAD` — files present on the base
//     branch and absent from the merged tree, including files main gained
//     after the branch point that a conflict resolution dropped;
//   - otherwise HEAD is a bare branch head and deletions are measured from
//     the merge-base, which is the closest statement available without a
//     merge result.
// Renames are detected (-M) so a moved file is a rename, not a deletion.
//
// Run from the repository root:
//   PR_BODY="..." node pmis/tools/checks/check-pr-deletions.mjs --base <sha> --head <sha>
// The body may also come from --body-file <path>. Exit 1 on a violation,
// exit 2 on a usage or git error (never a silent pass).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MAX_UNDECLARED = 5;

/**
 * deleted: repository-relative paths the merge result removes.
 * body: the pull request body text. A deletion is declared when the body
 * contains its exact path.
 */
export function evaluateDeletions(deleted, body, maxUndeclared = MAX_UNDECLARED) {
  const text = body ?? '';
  const declared = deleted.filter((path) => text.includes(path));
  const undeclared = deleted.filter((path) => !text.includes(path));
  return { declared, undeclared, ok: undeclared.length <= maxUndeclared };
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

function isAncestor(maybeAncestor, head) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', maybeAncestor, head], { stdio: 'ignore' });
    return true;
  } catch (e) {
    if (e.status === 1) return false;
    throw e;
  }
}

/** Paths present at `base` and absent from the merge result at `head`. */
export function deletedInMergeResult(base, head) {
  const from = isAncestor(base, head)
    ? base
    : git(['merge-base', base, head]).trim();
  const out = git(['diff', '--diff-filter=D', '-M', '--name-only', from, head]);
  return out.split('\n').map((line) => line.trim()).filter(Boolean);
}

function main(argv) {
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const base = opt('--base') ?? process.env.PR_BASE_SHA;
  const head = opt('--head') ?? process.env.PR_HEAD_SHA ?? 'HEAD';
  const bodyFile = opt('--body-file');
  const body = bodyFile ? readFileSync(bodyFile, 'utf8') : (process.env.PR_BODY ?? '');
  if (!base) {
    console.error('usage: check-pr-deletions.mjs --base <sha> [--head <sha>] [--body-file <path>] (body from PR_BODY)');
    process.exit(2);
  }
  let deleted;
  try {
    deleted = deletedInMergeResult(base, head);
  } catch (e) {
    console.error(`deletion guard could not diff ${base}..${head}: ${e.stderr ?? e.message}`);
    process.exit(2);
  }
  const { declared, undeclared, ok } = evaluateDeletions(deleted, body);
  console.log(
    `merge-result deletions: ${deleted.length} total, ${declared.length} declared in the PR body, ` +
    `${undeclared.length} undeclared (limit ${MAX_UNDECLARED})`,
  );
  if (!ok) {
    console.error(
      `FAIL: this pull request's merge result deletes ${undeclared.length} files its body does not list ` +
      `(more than ${MAX_UNDECLARED}). List every deleted path in the PR body, or restore the files:`,
    );
    for (const path of undeclared) console.error(`- ${path}`);
    process.exit(1);
  }
  console.log('deletion guard ok');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
