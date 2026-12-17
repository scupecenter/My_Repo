#!/usr/bin/env python3
"""Fragment hygiene and merging for the hot, append-only record files.

Run from pmis/ (the CI pr-hygiene job does), or pass --root <pmis dir>:

    python3 tools/release/merge-fragments.py --check
    python3 tools/release/merge-fragments.py --apply

One small fragment file per pull request instead of every pull request
editing the same record file (the cause of most merge conflicts there).
Three fragment families, each merged into exactly one target:

  docs/changelog-fragments/*.md         -> CHANGELOG.md
      The entry as it would go in CHANGELOG.md (see that directory's
      README.md, rule N-027). README.md itself is not a fragment.
  docs/contract-history-fragments/*.md  -> contracts/openapi.yaml
      One contract-history line per line of the fragment, in the form
      "- 0.15.<migration> (<date>, ...): <text>", inserted at the top of
      the info.description history list. A version that is already in
      the history, or claimed by two fragments, fails the check: the
      fragment was already merged (delete it) or two carriers claim the
      same contract version (renumber one, with its migration).
  docs/handover-fragments/*.md          -> HANDOVER.md
      One table row per line of the fragment ("| Area | Path | State |"
      shape), inserted at the top of the handover table. A row whose
      first cell already exists in HANDOVER.md, or in two fragments,
      fails the check for the same reason.

Fragment names are YYYY-MM-DD-short-name.md (the historical
backfill-YYYY-MM-DD-short-name.md form is also accepted). Content must
be non-empty UTF-8 with no merge-conflict markers.

--check validates every waiting fragment and writes nothing; CI runs it
on every pull request. --apply is the owner/final-review step (see
docs/dev/freeze-checklist.md): it validates first, merges the waiting
fragments into their targets newest first, and only then deletes the
merged fragment files. It refuses to run while any fragment is invalid,
and it never edits a target whose anchor it cannot find.
"""
import argparse
import datetime
import re
import sys
from pathlib import Path

# Historical exception, named exactly like the exceptions in
# tools/checks/check-migration-reservations.mjs: this fragment landed
# empty on main and its entry was never written, so it stays as shipped
# and is named here so the gate can run. Any other empty fragment
# fails. Delete this entry once the fragment is filled or removed.
EMPTY_EXCEPTIONS = {
    ("changelog", "2026-12-05-ask5-ask-in-chat.md"),
}

NAME_RE = re.compile(
    r"^(?:backfill-)?(\d{4})-(\d{2})-(\d{2})-([a-z0-9][a-z0-9_-]*)\.md$"
)
CONTRACT_LINE_RE = re.compile(r"^- 0\.15\.(\d+) \([^)]*\): .+")
CONTRACT_HISTORY_RE = re.compile(r"^    - 0\.15\.(\d+) ", re.MULTILINE)
CONFLICT_RE = re.compile(r"^(?:<{7}|>{7}|\|{7})(?:\s|$)", re.MULTILINE)

FAMILIES = {
    "changelog": ("docs/changelog-fragments", "CHANGELOG.md"),
    "contract-history": ("docs/contract-history-fragments", "contracts/openapi.yaml"),
    "handover": ("docs/handover-fragments", "HANDOVER.md"),
}


def find_root(explicit):
    if explicit:
        return Path(explicit)
    cwd = Path.cwd()
    for candidate in (cwd, cwd / "pmis", Path(__file__).resolve().parents[2]):
        if (candidate / "docs" / "changelog-fragments").is_dir():
            return candidate
    return cwd


def load_fragments(root):
    """Return {family: [(name, text)]} sorted newest first, plus errors."""
    fragments = {}
    errors = []
    for family, (rel_dir, _target) in FAMILIES.items():
        directory = root / rel_dir
        entries = []
        if directory.is_dir():
            for path in sorted(directory.iterdir()):
                if not path.is_file() or path.name == "README.md":
                    continue
                match = NAME_RE.match(path.name)
                if not match:
                    errors.append(
                        f"{rel_dir}/{path.name}: name must be "
                        "YYYY-MM-DD-short-name.md"
                    )
                    continue
                try:
                    datetime.date(
                        int(match.group(1)), int(match.group(2)), int(match.group(3))
                    )
                except ValueError:
                    errors.append(f"{rel_dir}/{path.name}: not a real calendar date")
                    continue
                try:
                    text = path.read_text(encoding="utf-8")
                except UnicodeDecodeError:
                    errors.append(f"{rel_dir}/{path.name}: not valid UTF-8")
                    continue
                if not text.strip() and (family, path.name) not in EMPTY_EXCEPTIONS:
                    errors.append(f"{rel_dir}/{path.name}: fragment is empty")
                    continue
                if CONFLICT_RE.search(text):
                    errors.append(
                        f"{rel_dir}/{path.name}: contains merge-conflict markers"
                    )
                    continue
                entries.append((path.name, text))
        # Newest first: the date prefix (after any backfill-) sorts as text.
        entries.sort(key=lambda item: item[0].removeprefix("backfill-"), reverse=True)
        fragments[family] = entries
    return fragments, errors


def check_contract_history(root, entries):
    errors = []
    if not entries:
        return errors
    target = root / FAMILIES["contract-history"][1]
    if not target.is_file():
        return [f"contract-history fragments waiting but {target} is missing"]
    existing = set(CONTRACT_HISTORY_RE.findall(target.read_text(encoding="utf-8")))
    claimed = {}
    for name, text in entries:
        for line in text.splitlines():
            if not line.strip():
                continue
            match = CONTRACT_LINE_RE.match(line)
            if not match:
                errors.append(
                    f"docs/contract-history-fragments/{name}: line is not a "
                    f"contract-history line: {line[:80]!r}"
                )
                continue
            version = match.group(1)
            if version in existing:
                errors.append(
                    f"docs/contract-history-fragments/{name}: contract "
                    f"0.15.{version} is already in contracts/openapi.yaml "
                    "(fragment already merged; delete it)"
                )
            if version in claimed:
                errors.append(
                    f"contract 0.15.{version} claimed by both "
                    f"{claimed[version]} and {name}"
                )
            claimed[version] = name
    return errors


def handover_rows(text):
    rows = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("|") and stripped.endswith("|"):
            cells = [cell.strip() for cell in stripped.strip("|").split("|")]
            if cells and not all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells):
                rows.append(cells)
    return rows


def check_handover(root, entries):
    errors = []
    if not entries:
        return errors
    target = root / FAMILIES["handover"][1]
    if not target.is_file():
        return [f"handover fragments waiting but {target} is missing"]
    existing = {
        cells[0] for cells in handover_rows(target.read_text(encoding="utf-8")) if cells
    }
    claimed = {}
    for name, text in entries:
        for line in text.splitlines():
            if not line.strip():
                continue
            rows = handover_rows(line)
            if not rows or len(rows[0]) < 3:
                errors.append(
                    f"docs/handover-fragments/{name}: line is not a "
                    f"three-cell table row: {line[:80]!r}"
                )
                continue
            first = rows[0][0]
            if first in existing:
                errors.append(
                    f"docs/handover-fragments/{name}: handover row "
                    f"{first!r} already exists in HANDOVER.md "
                    "(fragment already merged; delete it)"
                )
            if first in claimed:
                errors.append(
                    f"handover row {first!r} claimed by both "
                    f"{claimed[first]} and {name}"
                )
            claimed[first] = name
    return errors


def validate(root):
    fragments, errors = load_fragments(root)
    errors += check_contract_history(root, fragments["contract-history"])
    errors += check_handover(root, fragments["handover"])
    return fragments, errors


def apply_changelog(root, entries):
    target = root / FAMILIES["changelog"][1]
    text = target.read_text(encoding="utf-8")
    anchor = re.search(r"^## ", text, re.MULTILINE)
    if not anchor:
        raise SystemExit(f"cannot merge changelog fragments: no '## ' entry in {target}")
    block = "\n\n".join(entry.strip() for _name, entry in entries if entry.strip())
    if not block:
        return 0
    merged = text[: anchor.start()] + block + "\n\n" + text[anchor.start() :]
    target.write_text(merged, encoding="utf-8")
    return len(entries)


def apply_contract_history(root, entries):
    target = root / FAMILIES["contract-history"][1]
    text = target.read_text(encoding="utf-8")
    anchor = "  description: |\n"
    if anchor not in text:
        raise SystemExit(
            f"cannot merge contract-history fragments: no info.description in {target}"
        )
    lines = []
    for _name, entry in entries:
        lines += [line for line in entry.splitlines() if line.strip()]
    block = "".join(f"    {line}\n" for line in lines)
    target.write_text(text.replace(anchor, anchor + block, 1), encoding="utf-8")
    return len(entries)


def apply_handover(root, entries):
    target = root / FAMILIES["handover"][1]
    lines = target.read_text(encoding="utf-8").splitlines(keepends=True)
    for index, line in enumerate(lines):
        if re.match(r"^\|[\s:|-]+\|\s*$", line) and "---" in line:
            rows = []
            for _name, entry in entries:
                rows += [row for row in entry.splitlines() if row.strip()]
            lines[index + 1 : index + 1] = [row + "\n" for row in rows]
            target.write_text("".join(lines), encoding="utf-8")
            return len(entries)
    raise SystemExit(f"cannot merge handover fragments: no table header in {target}")


APPLIERS = {
    "changelog": apply_changelog,
    "contract-history": apply_contract_history,
    "handover": apply_handover,
}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="validate fragments only")
    group.add_argument("--apply", action="store_true", help="merge fragments into targets")
    parser.add_argument("--root", help="pmis directory (default: auto-detect)")
    args = parser.parse_args()

    root = find_root(args.root)
    fragments, errors = validate(root)
    counts = {family: len(entries) for family, entries in fragments.items()}
    if errors:
        for error in errors:
            print(f"fragment check failed: {error}", file=sys.stderr)
        return 1
    if args.check:
        print(
            "fragments ok: "
            + ", ".join(f"{family} {count}" for family, count in counts.items())
        )
        return 0
    for family, entries in fragments.items():
        if not entries:
            continue
        merged = APPLIERS[family](root, entries)
        directory = root / FAMILIES[family][0]
        for name, _text in entries:
            (directory / name).unlink()
        print(f"merged {merged} {family} fragment(s) into {FAMILIES[family][1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
