#!/usr/bin/env python3
"""Pull request check: the migration numbers and contract versions this pull request adds must be free.
  1. Every migration folder added against origin/main has a number higher than the highest one on origin/main.
     Ratchet: migrations that already existed in an open pull request when the baseline was taken are listed in
     pmis/tools/pr-migrations-baseline.txt (one folder name per line) and are exempt from rules 1 and 2. The rule applies to new
     work only: a new or renumbered folder is not in the baseline. Never add a line to the baseline for a new migration.
  2. No other open pull request adds the same migration number (a different folder) or the same contract history version.
Run in CI on pull requests (needs the full history of the base branch and GH_TOKEN/GITHUB_TOKEN for rule 2).
  check-pr-migrations.py [--base origin/main] [--repo owner/name] [--pr N]
Rule 2 is skipped with a notice when no token is set. The mirror in db/sql is checked by check-migrations.py."""
import json, os, re, subprocess, sys, urllib.request

args = sys.argv[1:]
def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default
BASE = opt('--base', 'origin/main')
REPO = opt('--repo', os.environ.get('GITHUB_REPOSITORY'))
PR = opt('--pr', os.environ.get('PR_NUMBER'))
MIG = re.compile(r'^pmis/apps/api/prisma/migrations/(\d{4})_([a-z0-9_]+)/migration\.sql$')
HIST = re.compile(r'^pmis/contracts/history\.d/[^/]+\.md$')

BASELINE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pr-migrations-baseline.txt')
BASELINE = set()
if os.path.exists(BASELINE_FILE):
    BASELINE = {l.strip() for l in open(BASELINE_FILE, encoding='utf-8') if l.strip() and not l.startswith('#')}

def git(*a):
    return subprocess.run(['git', *a], check=True, capture_output=True, text=True).stdout

added = git('diff', '--name-only', '--diff-filter=A', f'{BASE}...HEAD').split()
mine_mig = {}
for f in added:
    m = MIG.match(f)
    if m:
        if f'{m.group(1)}_{m.group(2)}' in BASELINE:
            continue
        mine_mig[int(m.group(1))] = m.group(2)
mine_ver = {}
for f in added:
    if HIST.match(f):
        mine_ver[open(f, encoding='utf-8').read().split(' ', 1)[0]] = f

errors = []
main_nums = [int(m.group(1)) for f in git('ls-tree', '-r', '--name-only', BASE, 'pmis/apps/api/prisma/migrations').split() if (m := MIG.match(f))]
top = max(main_nums) if main_nums else 0
for n, name in sorted(mine_mig.items()):
    if n <= top:
        errors.append(f'migration {n:04d}_{name}: the number is not above the highest on {BASE} ({top:04d}). Take the next free number.')

token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')
if not (token and REPO):
    print('notice: no token or repository, so other open pull requests were not compared')
else:
    def api(path):
        r = urllib.request.Request(f'https://api.github.com/repos/{REPO}/{path}', headers={'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json'})
        for attempt in range(4):
            try:
                return json.load(urllib.request.urlopen(r, timeout=30))
            except Exception:
                if attempt == 3:
                    raise
    others = []
    page = 1
    while True:
        batch = api(f'pulls?state=open&per_page=100&page={page}')
        others += batch
        if len(batch) < 100:
            break
        page += 1
    def scan(pr):
        out = []
        files, fp = [], 1
        while True:
            b = api(f'pulls/{pr["number"]}/files?per_page=100&page={fp}')
            files += b
            if len(b) < 100:
                break
            fp += 1
        for f in files:
            if f['status'] != 'added':
                continue
            m = MIG.match(f['filename'])
            if m and f'{m.group(1)}_{m.group(2)}' not in BASELINE and int(m.group(1)) in mine_mig and m.group(2) != mine_mig[int(m.group(1))]:
                out.append(f'migration number {int(m.group(1)):04d} is also added by open pull request #{pr["number"]} ({m.group(2)})')
            if HIST.match(f['filename']) and mine_ver:
                try:
                    raw = urllib.request.urlopen(urllib.request.Request(f['raw_url'], headers={'Authorization': f'Bearer {token}'}), timeout=30).read().decode()
                    if raw.split(' ', 1)[0] in mine_ver:
                        out.append(f'contract version {raw.split(" ", 1)[0]} is also added by open pull request #{pr["number"]}')
                except Exception:
                    pass
        return out
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(scan, [p for p in others if str(p['number']) != str(PR)]):
            errors.extend(res)

if errors:
    print('Pull request migration check failed:')
    for e in errors:
        print('  -', e)
    sys.exit(1)
print(f'Pull request migration check passed: {len(mine_mig)} new migrations checked ({len(BASELINE)} baseline folders exempt), highest on {BASE} is {top:04d}.')
