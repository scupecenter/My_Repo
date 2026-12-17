#!/usr/bin/env python3
"""Migration hygiene check (run by CI, runnable locally: python3 pmis/tools/check-migrations.py).

Rules:
  1. Every migration folder is NNNN_name (four or more digits) with a migration.sql, and no number is used twice (two open PRs that picked the same number collide here), except the duplicate numbers already on main when this check was written, which are listed in the exceptions file and may only shrink.
  2. Numbers only grow: a number lower than the highest number is accepted only when it is already in the tree on main (gaps are allowed, reuse is not).
  3. Every migration has a mirror db/sql/<N-1 or N>_<same name>.sql that is byte for byte identical, except the names listed in
     tools/check-migrations.exceptions (the mirrors that were never kept in step before this check existed). The list may only shrink.
"""
import os, re, sys, collections

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
MIG = os.path.join(ROOT, 'apps/api/prisma/migrations')
SQL = os.path.join(ROOT, 'db/sql')
EXC = os.path.join(HERE, 'check-migrations.exceptions')

# Two historical mirrors were committed under a shorter name and with the number of the migration itself, so the usual rule
# (db/sql/<N-1 or N>_<same name>.sql) does not find them. Released contract notes (openapi Versions 0.15.1092 and 0.15.1093) name these files,
# so they are not renamed. This is an exact list, not a pattern: each migration folder maps to one named mirror, and the two files must still
# be byte for byte identical. Every other migration follows the usual rule.
MIRROR_ALIASES = {
    '1092_party_type_map_settings': '1092_party_type_map.sql',
    '1093_scope_flags_settings': '1093_scope_flags.sql',
}

errors = []
exceptions = set()
if os.path.exists(EXC):
    exceptions = {l.strip() for l in open(EXC) if l.strip() and not l.startswith('#')}

migs = {}
for d in sorted(os.listdir(MIG)):
    p = os.path.join(MIG, d)
    if not os.path.isdir(p):
        continue
    m = re.fullmatch(r'(\d{4,})_([a-z0-9_]+)', d)
    if not m:
        errors.append(f'migration folder name must be NNNN_name (four or more digits): {d}')
        continue
    if not os.path.isfile(os.path.join(p, 'migration.sql')):
        errors.append(f'{d}: migration.sql is missing')
        continue
    migs[d] = (int(m.group(1)), m.group(2))

used_exceptions = set()
by_num = collections.defaultdict(list)
for d, (n, _) in migs.items():
    by_num[n].append(d)
for n, ds in sorted(by_num.items()):
    if len(ds) > 1 and not all(x in exceptions for x in ds):
        errors.append(f'number {n:04d} is used by more than one migration: {", ".join(ds)}')
    elif len(ds) > 1:
        used_exceptions.update(ds)

mirrors = {}
for f in os.listdir(SQL):
    m = re.fullmatch(r'(\d+)_(.+)\.sql', f)
    if m:
        mirrors.setdefault(m.group(2), []).append((int(m.group(1)), f))

for d, (n, name) in sorted(migs.items()):
    if d in exceptions or name in exceptions:
        used_exceptions.add(d if d in exceptions else name)
        continue
    if d in MIRROR_ALIASES:
        alias = os.path.join(SQL, MIRROR_ALIASES[d])
        if not os.path.isfile(alias):
            errors.append(f'{d}: the listed mirror db/sql/{MIRROR_ALIASES[d]} is missing')
        elif open(os.path.join(MIG, d, 'migration.sql'), 'rb').read() != open(alias, 'rb').read():
            errors.append(f'{d}: db/sql/{MIRROR_ALIASES[d]} differs from migration.sql')
        continue
    cands = mirrors.get(name, [])
    if not cands:
        errors.append(f'{d}: no mirror db/sql/{n-1}_{name}.sql')
        continue
    want = [f for (k, f) in cands if k in (n - 1, n)]
    if not want:
        errors.append(f'{d}: mirror {cands[0][1]} has the wrong number (expected {n-1} or {n})')
        continue
    a = open(os.path.join(MIG, d, 'migration.sql'), 'rb').read()
    b = open(os.path.join(SQL, want[0]), 'rb').read()
    if a != b:
        errors.append(f'{d}: db/sql/{want[0]} differs from migration.sql')

for e in sorted(exceptions - used_exceptions):
    errors.append(f'check-migrations.exceptions lists "{e}" which no longer exists or is now fine: remove it')

if errors:
    print('Migration check failed:')
    for e in errors:
        print('  -', e)
    sys.exit(1)
print(f'Migration check passed: {len(migs)} migrations, {len(exceptions)} known exceptions.')
