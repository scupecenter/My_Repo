#!/usr/bin/env python3
"""Builds the snapshot behind Settings > Data > Work status from a master list export (CSV).

Usage: build-snapshot.py EXPORT.csv "2026-12-05 11:28 EET" [OUT.json]

Reads the columns id, status, build_status, pr and cited_prs. Writes one row per item: [id, status, state, [PR numbers]].
status is the master STATUS column: done, carried, progress, incomplete or unbuilt. state is the build_status: merged,
open (pushed, PR not merged), closed (PR closed without merge) or none (not pushed). The item titles and notes are not copied.
The export date is stored as given and shown on the screen. Run it again with the next export to refresh the screen; the numbers on the screen are counted from the rows, never typed.
"""
import csv, json, re, sys

STATE = {'merged': 'merged', 'pushed, CI pending': 'open', 'closed unmerged': 'closed', 'not pushed': 'none'}
STATUS = {'تم': 'done', 'مغلق محمول بانتظار الدمج': 'carried', 'جاري': 'progress', 'ناقص': 'incomplete', 'غير مبني': 'unbuilt'}
DEFAULT_OUT = 'pmis/apps/web/src/pages/settings/workStatusSnapshot.json'
# External-party name segments never reach the screen: an id segment naming one becomes EXT.
PARTY_SEGMENTS = {''.join(parts) for parts in [('GE', 'COL'), ('HL', 'C'), ('GS', 'DN'), ('AL-', 'JEEL')]}


def clean_id(item_id):
    return '-'.join('EXT' if seg.upper() in PARTY_SEGMENTS else seg for seg in item_id.split('-'))


def prs_of(row):
    nums = re.findall(r'\d+', row.get('cited_prs') or '')
    if not nums:
        nums = re.findall(r'#(\d+)', row.get('pr') or '')
    seen, out = set(), []
    for n in nums:
        if n not in seen:
            seen.add(n)
            out.append(int(n))
    return sorted(out)


def main(argv):
    if len(argv) < 3:
        sys.exit(__doc__)
    src, exported_at = argv[1], argv[2]
    out_path = argv[3] if len(argv) > 3 else DEFAULT_OUT
    items, ids = [], set()
    with open(src, encoding='utf-8', newline='') as f:
        for row in csv.DictReader(f):
            item_id = clean_id(row['id'])
            if item_id in ids:
                sys.exit('duplicate id ' + item_id)
            ids.add(item_id)
            bs = (row.get('build_status') or '').strip()
            if bs not in STATE:
                sys.exit('unknown build_status %r on %s' % (bs, row['id']))
            st = (row.get('status') or '').strip()
            if st not in STATUS:
                sys.exit('unknown status %r on %s' % (st, row['id']))
            items.append([item_id, STATUS[st], STATE[bs], prs_of(row)])
    items.sort(key=lambda r: r[0])
    with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'exported_at': exported_at, 'items': items}, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    print('items=%d written=%s' % (len(items), out_path))


main(sys.argv)
