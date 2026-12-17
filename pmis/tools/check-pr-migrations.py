#!/usr/bin/env python3
"""Migration numbers claimed by a pull request must be free.

Run from the repository root (the CI pr-hygiene job does):

    git fetch --quiet origin main
    python3 pmis/tools/check-pr-migrations.py --base origin/main

The one claim ledger is pmis/docs/reference/migration-reservations.md
(see tools/checks/check-migration-reservations.mjs, which enforces the
same ledger on the whole tree). This check is the pull-request side of
that ledger: for every migration the pull request adds relative to the
base, it proves the number is free before merge, while renumbering is
still cheap. A number is free when all of these hold:

  1. No other migration added by the same pull request claims it under
     a different name (the prisma migration and its db/sql mirror are
     one claim, not two).
  2. No migration already on the base claims it under a different name.
     Applied migrations are never renumbered, so the pull request
     renumbers, updating its mirror, spec, changelog fragment and
     contract version together (registry rule 3).
  3. From 9600 up, the registry in this tree carries a row for the
     number naming this migration. The row is the reservation and the
     first merged row wins the number, so a row naming a different
     migration means another carrier claimed the number first; when
     PR_NUMBER is set (CI sets it) a row owned by a different pull
     request is reported as that claim.
  4. The prisma migration and its pmis/db/sql mirror are both present
     in this tree (they stay byte-identical; check-mirrors.sh enforces
     the bytes, this check enforces that neither side is missing).

Numbers below 9600 predate the registry and need no row, matching
check-migration-reservations.mjs. Historical duplicate numbers already
applied on main (8040, 9669, 9943) are not re-litigated here: only
numbers this pull request adds are checked, and rule 2 still stops a
new claimant of any of them.
"""
import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

MIGRATION_RE = re.compile(
    r"^pmis/apps/api/prisma/migrations/(\d{4,5})_([a-z0-9_-]+)/migration\.sql$"
)
MIRROR_RE = re.compile(r"^pmis/db/sql/(\d{3,5})_([a-z0-9_-]+)\.sql$")
REGISTRY_ROW_RE = re.compile(r"^\|\s*(\d{4,5})\s*\|\s*([a-z0-9_-]+)\s*\|([^|]*)\|")
FIRST_RESERVED = 9600
REGISTRY = "pmis/docs/reference/migration-reservations.md"


def git(*args):
    result = subprocess.run(
        ["git", *args], capture_output=True, text=True, check=False
    )
    if result.returncode != 0:
        raise SystemExit(
            f"git {' '.join(args)} failed: {result.stderr.strip()}"
        )
    return result.stdout


def claims_from_paths(paths):
    """Map number -> {names} from migration and mirror paths.

    Mirror names drop one leading zero on the oldest migrations
    (0002_audit_append_only mirrors as 002_audit_append_only), so the
    number is compared as an integer and the suffix must match.
    """
    claims = {}
    for path in paths:
        match = MIGRATION_RE.match(path) or MIRROR_RE.match(path)
        if match:
            number = int(match.group(1))
            claims.setdefault(number, set()).add(match.group(2))
    return claims


def tree_paths(ref):
    return git("ls-tree", "-r", "--name-only", ref).splitlines()


def added_paths(base):
    return git(
        "diff", "--name-only", "--diff-filter=A", f"{base}...HEAD"
    ).splitlines()


def registry_rows():
    path = Path(REGISTRY)
    if not path.is_file() and Path("pmis", REGISTRY).is_file():
        path = Path("pmis", REGISTRY)
    rows = {}
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            match = REGISTRY_ROW_RE.match(line)
            if match:
                rows.setdefault(int(match.group(1)), []).append(
                    (match.group(2), match.group(3).strip())
                )
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--base", required=True, help="base ref the pull request targets, e.g. origin/main"
    )
    args = parser.parse_args()

    added = claims_from_paths(added_paths(args.base))
    if not added:
        print("pr migrations ok: no migrations added")
        return 0

    on_base = claims_from_paths(tree_paths(args.base))
    head_paths = tree_paths("HEAD")
    in_tree = claims_from_paths(head_paths)
    rows = registry_rows()
    pr_number = os.environ.get("PR_NUMBER", "").strip()
    errors = []

    for number in sorted(added):
        names = added[number]
        if len(names) > 1:
            errors.append(
                f"migration number {number} claimed twice by this pull "
                f"request: {', '.join(sorted(names))}"
            )
            continue
        name = next(iter(names))
        for other in sorted(on_base.get(number, set()) - {name}):
            errors.append(
                f"migration number {number} is not free: {number}_{other} "
                f"is already on {args.base}; renumber {number}_{name} "
                "with its mirror, spec, changelog fragment and contract "
                "version"
            )
        if name not in in_tree.get(number, set()):
            errors.append(
                f"migration {number}_{name} is added but missing from this tree"
            )
        # Both sides of the pair must exist in this tree.
        def present(pattern):
            for path in head_paths:
                match = pattern.match(path)
                if match and int(match.group(1)) == number and match.group(2) == name:
                    return True
            return False

        prisma = present(MIGRATION_RE)
        mirror = present(MIRROR_RE)
        if not prisma or not mirror:
            missing = "prisma migration" if not prisma else "db/sql mirror"
            errors.append(f"migration {number}_{name} has no {missing} in this tree")
        if number >= FIRST_RESERVED:
            reservations = rows.get(number, [])
            if not reservations:
                errors.append(
                    f"unreserved migration: {number}_{name} has no row in "
                    f"{REGISTRY}; add the reservation row in this pull request"
                )
            for reserved_name, owner in reservations:
                if reserved_name != name:
                    errors.append(
                        f"migration number {number} is reserved for "
                        f"{reserved_name} ({owner or 'registry'}) in "
                        f"{REGISTRY}; renumber {number}_{name}"
                    )
                elif pr_number and owner.startswith("#"):
                    owners = re.findall(r"#(\d+)", owner.split("(")[0])
                    if owners and pr_number not in owners:
                        errors.append(
                            f"migration number {number} ({name}) is reserved "
                            f"for pull request {'/'.join('#' + o for o in owners)}, "
                            f"not #{pr_number}"
                        )

    if errors:
        for error in errors:
            print(f"pr migration check failed: {error}", file=sys.stderr)
        return 1
    claimed = ", ".join(
        f"{number}_{next(iter(added[number]))}" for number in sorted(added)
    )
    print(f"pr migrations ok: {len(added)} added, numbers free: {claimed}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
