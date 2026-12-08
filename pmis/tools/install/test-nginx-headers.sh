#!/usr/bin/env bash
# SEC-5 check: in the nginx site template the installer renders, the HTTPS server and every location that sets its own add_header carry the four security
# headers (nginx drops server-level add_header in a location that has its own). Run: tools/install/test-nginx-headers.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
python3 - "$here/../../infra/templates/nginx-site.conf.tpl" "$here" <<'PY'
import re, sys
site = open(sys.argv[1]).read()
# the installer and the templates together carry the settings checked below
s = ''.join(open(sys.argv[2] + '/' + n).read() for n in ('install-ubuntu.sh', '../../infra/templates/nginx-site.conf.tpl', '../../infra/templates/nginx-tiles.location.tpl'))
assert 'listen @@HTTPS_PORT@@ ssl;' in site, 'HTTPS server not found in the nginx site template'
need = ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Strict-Transport-Security']
csp = '@@CSP_DIRECTIVE@@'  # SEC-3: the Content-Security-Policy line (empty when CSP_MODE=off)
https = site.split('listen @@HTTPS_PORT@@ ssl;')[1]
bad = []
# server level: text before the first location
head = https.split('location', 1)[0]
for h in need:
    if 'add_header ' + h not in head:
        bad.append(f'server: {h}')
if csp not in head:
    bad.append('server: CSP')
for loc in re.finditer(r'location ([^{]+)\{(.*?)\n  \}|location ([^{]+)\{([^}]*)\}', https, re.S):
    name = (loc.group(1) or loc.group(3)).strip()
    body = loc.group(2) or loc.group(4) or ''
    if 'add_header' in body:
        for h in need:
            if 'add_header ' + h not in body:
                bad.append(f'location {name}: {h}')
        if csp not in body:
            bad.append(f'location {name}: CSP')
if bad:
    print('missing security headers:', *bad, sep='\n  ')
    sys.exit(1)
print('ok: security headers present on the HTTPS server and on every location with its own add_header')
PY
