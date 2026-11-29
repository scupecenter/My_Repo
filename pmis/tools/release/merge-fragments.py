#!/usr/bin/env python3
"""Merges the two kinds of fragment that used to be edited in place by every pull request and so conflicted.
  contracts/history.d/<name>.md   one line `X.Y.Z (YYYY-MM-DD): text` for the "Versions" list in contracts/openapi.yaml
  handover.d/<name>.md            one table row `| Area | Path | State |` for the "What exists" table in HANDOVER.md
  merge-fragments.py --check      validate every fragment (used by CI)
  merge-fragments.py --apply      insert them (newest version first, rows at the end of the table) and delete the fragment files
PMIS_ROOT overrides the project folder (used by the test)."""
import glob, os, re, sys

ROOT = os.environ.get('PMIS_ROOT') or os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
HIST = sorted(p for p in glob.glob(os.path.join(ROOT, 'contracts', 'history.d', '*.md')) if not p.endswith('README.md'))
HAND = sorted(p for p in glob.glob(os.path.join(ROOT, 'handover.d', '*.md')) if not p.endswith('README.md'))
ENTRY = re.compile(r'^(\d+)\.(\d+)\.(\d+) \(\d{4}-\d{2}-\d{2}\):? \S.*$')


def read(p):
    return open(p, encoding='utf-8').read().strip('\n')


def problems():
    errs = []
    seen = {}
    for p in HIST:
        t = read(p)
        if '\n' in t or not ENTRY.match(t):
            errs.append(f'{os.path.relpath(p, ROOT)}: must be one line "X.Y.Z (YYYY-MM-DD): text"')
            continue
        v = t.split(' ', 1)[0]
        if v in seen:
            errs.append(f'{os.path.relpath(p, ROOT)}: version {v} is also in {seen[v]}')
        seen[v] = os.path.relpath(p, ROOT)
    for p in HAND:
        t = read(p)
        if '\n' in t or not (t.startswith('|') and t.endswith('|') and t.count('|') >= 4):
            errs.append(f'{os.path.relpath(p, ROOT)}: must be one table row "| Area | Path | State |"')
    return errs


def apply():
    if HIST:
        p = os.path.join(ROOT, 'contracts', 'openapi.yaml')
        lines = open(p, encoding='utf-8').read().split('\n')
        i = next(k for k, l in enumerate(lines) if l.strip() == '## Versions')
        key = lambda t: tuple(int(x) for x in t.split(' ', 1)[0].split('.'))
        new = sorted((read(f) for f in HIST), key=key, reverse=True)
        lines[i + 1:i + 1] = ['    - ' + t for t in new]
        open(p, 'w', encoding='utf-8').write('\n'.join(lines))
    if HAND:
        p = os.path.join(ROOT, 'HANDOVER.md')
        lines = open(p, encoding='utf-8').read().split('\n')
        i = next(k for k, l in enumerate(lines) if l.startswith('## 2.'))
        j = next(k for k in range(i, len(lines)) if lines[k].startswith('|'))
        while j + 1 < len(lines) and lines[j + 1].startswith('|'):
            j += 1
        lines[j + 1:j + 1] = [read(f) for f in HAND]
        open(p, 'w', encoding='utf-8').write('\n'.join(lines))
    for f in HIST + HAND:
        os.remove(f)


def main():
    errs = problems()
    if errs:
        print('\n'.join(errs))
        sys.exit(1)
    if '--apply' in sys.argv:
        apply()
        print(f'merged {len(HIST)} contract history lines and {len(HAND)} handover rows')
    else:
        print(f'fragments: ok ({len(HIST)} contract history, {len(HAND)} handover)')


main()
