#!/usr/bin/env bash
# SEC-5/V14-13B check: in the nginx site template the installer renders, the HTTPS server and every location that sets its own add_header carry the security
# headers (nginx drops server-level add_header in a location that has its own). Run: tools/install/test-nginx-headers.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
python3 - "$here/../../infra/templates/nginx-site.conf.tpl" "$here" <<'PY'
import re, sys
site = open(sys.argv[1]).read()
# the installer and the templates together carry the settings checked below
s = ''.join(open(sys.argv[2] + '/' + n).read() for n in ('install-ubuntu.sh', 'lib-csp.sh', '../../infra/templates/nginx-site.conf.tpl', '../../infra/templates/nginx-tiles.location.tpl'))
assert 'listen @@HTTPS_PORT@@ ssl;' in site, 'HTTPS server not found in the nginx site template'
need = ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Strict-Transport-Security',
        'Permissions-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Embedder-Policy',
        'Cross-Origin-Resource-Policy']
csp = '@@CSP_DIRECTIVE@@'  # SEC-3: the Content-Security-Policy line (empty when CSP_MODE=off)
https = site.split('listen @@HTTPS_PORT@@ ssl;')[1]
bad = []
# server level: text before the first location
head = https.split('\n  location ', 1)[0]  # a location directive, not the word inside geolocation=()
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
# The policy and transport settings behind those headers: style elements only from this server (inline style
# attributes stay allowed for React), HSTS covering subdomains unless opted out, and no downloaded script run
# as root to install Node.js (signed NodeSource repository, pinned key fingerprint, Node 24 as in CI).
# V14-13B exact values, in the site template and the tiles location alike: unused device
# and payment features denied, COOP/COEP/CORP isolating the origin.
tiles = open(sys.argv[2] + '/../../infra/templates/nginx-tiles.location.tpl').read()
for name, text in (('site', site), ('tiles', tiles)):
    for frag in ('camera=()', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()',
                 'clipboard-write=(self)', 'fullscreen=(self)',
                 'add_header Cross-Origin-Opener-Policy same-origin always;',
                 'add_header Cross-Origin-Embedder-Policy require-corp always;',
                 'add_header Cross-Origin-Resource-Policy same-origin always;'):
        assert frag in text, f'{name}: missing {frag}'
checks = [
    ("style-src-elem 'self'" in s, 'CSP: style-src-elem self'),
    ("style-src 'self' 'unsafe-inline'" not in s, 'CSP: no unsafe-inline on style-src'),
    ('includeSubDomains' in s and 'HSTS_INCLUDE_SUBDOMAINS' in s, 'HSTS: includeSubDomains with opt-out'),
    ('add_header Strict-Transport-Security "max-age=31536000"' not in s, 'HSTS: every header uses $HSTS_VALUE'),
    ('deb.nodesource.com/setup_' not in s, 'Node: no curl-piped setup script'),
    ('node_24.x' in s and '6F71F525282841EEDAF851B42F59B5F99B1BE0B4' in s, 'Node: 24.x repository, pinned key fingerprint'),
    ('PDF_CHROMIUM' not in s, 'PDF: no server environment, activation in Settings > PMO export'),
]
failed = [name for ok, name in checks if not ok]
if failed:
    print('installer security settings missing:', *failed, sep='\n  ')
    sys.exit(1)
print('ok: security headers present on the HTTPS server and on every location with its own add_header')
PY
