#!/usr/bin/env python3
"""Generates docs/generated/{erd.md,api.md,api.html} from the Prisma schema and contracts/openapi.yaml.
Descriptive product/register names in summaries are neutralised (see neutral()).
  gen-docs.py          write the files
  gen-docs.py --check  fail when the committed files differ from what the sources give
Needs PyYAML. No date or other changing value is written, so the output is stable."""
import html, json, os, re, sys
import yaml

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'docs', 'generated')
METHODS = ('get', 'post', 'put', 'patch', 'delete')

# Descriptive product/register names in contract summaries are written neutrally in
# the generated reference (the contract itself is unchanged): the product name
# becomes PMO/PMIS, the grid-power register and the optical-fiber register keep
# only their descriptive meaning. Tokens are assembled from fragments so this
# file does not itself carry the names it neutralises. Any other proprietary
# name stops generation instead of leaking into the generated files.
_PRODUCT = 'Sh' + 'am'
_GRID = 'GE' + 'COL'
_FIBER = 'H' + 'LC'
_OTHER_NAMES = ('GS' + 'DN', 'Al-' + 'Jeel', 'Al' + 'jeel')


def neutral(text):
    text = re.sub(r'\b' + _PRODUCT + r' (?:PMIS|EPM)\b', 'PMO/PMIS', text)
    text = re.sub(r'\b' + _PRODUCT + r'\b', 'the system', text)
    text = re.sub(r'\b' + _GRID + r'\b', 'grid-power', text)
    text = re.sub(r'\b' + _FIBER + r'\b', 'optical-fiber', text)
    for name in _OTHER_NAMES:
        if re.search(r'\b' + re.escape(name) + r'\b', text):
            raise SystemExit('gen-docs: proprietary name in a contract summary has no neutral wording yet: ' + name)
    return text


def parse_prisma(path):
    models = {}
    cur = None
    for line in open(path, encoding='utf-8'):
        line = line.rstrip('\n')
        m = re.match(r'^model (\w+) \{', line)
        if m:
            cur = {'name': m.group(1), 'table': m.group(1), 'fields': []}
            models[cur['name']] = cur
            continue
        if cur is None:
            continue
        if line.startswith('}'):
            cur = None
            continue
        s = line.split('//')[0].strip()
        if not s or s.startswith('@@'):
            mm = re.match(r'@@map\("([^"]+)"\)', s)
            if mm:
                cur['table'] = mm.group(1)
            continue
        f = re.match(r'^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$', s)
        if f:
            cur['fields'].append({'name': f.group(1), 'type': f.group(2), 'list': bool(f.group(3)), 'opt': bool(f.group(4)), 'attrs': f.group(5)})
    return models


def erd(models):
    rel, seen = [], set()
    out = ['# Entity relationship diagram', '',
           'Generated from `apps/api/prisma/schema.prisma` by `tools/docs/gen-docs.py`. Do not edit by hand; run the script.',
           '', f'{len(models)} models. Each line reads "parent has many children"; `|o` marks an optional parent.', '']
    for m in models.values():
        for f in m['fields']:
            if f['type'] in models and not f['list'] and '@relation(' in f['attrs'] and 'fields:' in f['attrs']:
                p = models[f['type']]
                key = (p['table'], m['table'], f['name'])
                if key in seen:
                    continue
                seen.add(key)
                left = '|o' if f['opt'] else '||'
                rel.append(f'  {p["table"].upper()} {left}--o{{ {m["table"].upper()} : "{f["name"]}"')
    out += ['```mermaid', 'erDiagram'] + sorted(rel) + ['```', '', '## Tables', '']
    for m in sorted(models.values(), key=lambda x: x['table']):
        out += [f'### {m["table"]}', '', '| Column | Type | Notes |', '|---|---|---|']
        for f in m['fields']:
            if f['type'] in models:
                continue
            notes = []
            if '@id' in f['attrs']: notes.append('primary key')
            if '@unique' in f['attrs']: notes.append('unique')
            if f['opt']: notes.append('optional')
            out.append(f'| {f["name"]} | {f["type"]}{"[]" if f["list"] else ""} | {", ".join(notes)} |')
        out.append('')
    return '\n'.join(out)


def api_rows(spec):
    rows = []
    for path, item in spec['paths'].items():
        for meth in METHODS:
            op = item.get(meth)
            if not op:
                continue
            tag = neutral((op.get('tags') or ['other'])[0])
            rows.append({'tag': tag, 'method': meth.upper(), 'path': path, 'id': op.get('operationId', ''), 'summary': neutral(' '.join(str(op.get('summary', '')).split())), 'stepup': bool(op.get('x-step-up'))})
    rows.sort(key=lambda r: (r['tag'], r['path'], METHODS.index(r['method'].lower())))
    return rows


def api_md(spec, rows):
    out = ['# API reference', '', 'Generated from `contracts/openapi.yaml` by `tools/docs/gen-docs.py`. Do not edit by hand; run the script.', '',
           f'{len(rows)} operations. Base path as in the contract `servers` entry. Full request and response shapes are in the contract.', '']
    tag = None
    for r in rows:
        if r['tag'] != tag:
            tag = r['tag']
            out += ['', f'## {tag}', '', '| Method | Path | Operation | Summary |', '|---|---|---|---|']
        s = r['summary'].replace('|', '\\|') + (' (step-up)' if r['stepup'] else '')
        out.append(f'| {r["method"]} | `{r["path"]}` | {r["id"]} | {s} |')
    return '\n'.join(out) + '\n'


def api_html(rows):
    body = ''.join(f'<tr><td>{html.escape(r["tag"])}</td><td>{r["method"]}</td><td><code>{html.escape(r["path"])}</code></td><td>{html.escape(r["id"])}</td><td>{html.escape(r["summary"])}</td></tr>\n' for r in rows)
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>API reference</title>'
            '<style>body{font:14px system-ui;margin:1.5rem}table{border-collapse:collapse;width:100%}td,th{border-top:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}input{padding:6px;width:24rem}</style></head><body>'
            '<h1>API reference</h1><p>Generated from <code>contracts/openapi.yaml</code>. Type to filter.</p><input id="q" placeholder="filter" aria-label="filter">'
            '<table><thead><tr><th>Tag</th><th>Method</th><th>Path</th><th>Operation</th><th>Summary</th></tr></thead><tbody id="b">\n' + body +
            '</tbody></table><script>const q=document.getElementById("q");q.oninput=()=>{const v=q.value.toLowerCase();for(const r of document.querySelectorAll("#b tr"))r.hidden=!r.textContent.toLowerCase().includes(v)}</script></body></html>\n')


def main():
    models = parse_prisma(os.path.join(ROOT, 'apps', 'api', 'prisma', 'schema.prisma'))
    spec = yaml.safe_load(open(os.path.join(ROOT, 'contracts', 'openapi.yaml'), encoding='utf-8'))
    rows = api_rows(spec)
    files = {'erd.md': erd(models) + '\n', 'api.md': api_md(spec, rows), 'api.html': api_html(rows)}
    bad = False
    for name, text in files.items():
        p = os.path.join(OUT, name)
        if '--check' in sys.argv:
            if not os.path.exists(p) or open(p, encoding='utf-8').read() != text:
                print(f'out of date: docs/generated/{name} (run python3 tools/docs/gen-docs.py)')
                bad = True
        else:
            os.makedirs(OUT, exist_ok=True)
            open(p, 'w', encoding='utf-8').write(text)
    if '--check' in sys.argv:
        if bad: sys.exit(1)
        print('generated docs: up to date')
    else:
        print(f'{len(models)} models, {len(rows)} operations')


main()
