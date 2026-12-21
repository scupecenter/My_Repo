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
# SEC27-05: Permissions-Policy + COOP/COEP/CORP live in the http-headers include the Settings screen
# rewrites through sham-pmis-http-headers (migration 9977), like the CSP include.
http_inc = 'include @@NGX_HTTP_INC@@;'
csp = 'include @@NGX_CSP_INC@@;'  # SEC-3: the page policy include the systemd unit rewrites (sham-pmis-csp-mode)
https = site.split('listen @@HTTPS_PORT@@ ssl;')[1]
bad = []
# server level: text before the first location
head = https.split('location', 1)[0]
for h in need:
    if 'add_header ' + h not in head:
        bad.append(f'server: {h}')
if csp not in head:
    bad.append('server: CSP')
if http_inc not in head:
    bad.append('server: http headers include')
for loc in re.finditer(r'location ([^{]+)\{(.*?)\n  \}|location ([^{]+)\{([^}]*)\}', https, re.S):
    name = (loc.group(1) or loc.group(3)).strip()
    body = loc.group(2) or loc.group(4) or ''
    if 'add_header' in body:
        for h in need:
            if 'add_header ' + h not in body:
                bad.append(f'location {name}: {h}')
        if csp not in body:
            bad.append(f'location {name}: CSP')
        if http_inc not in body:
            bad.append(f'location {name}: http headers include')
if bad:
    print('missing security headers:', *bad, sep='\n  ')
    sys.exit(1)
# The policy and transport settings behind those headers: style elements only from this server (inline style
# attributes stay allowed for React), HSTS covering subdomains unless opted out, and no downloaded script run
# as root to install Node.js (signed NodeSource repository, pinned key fingerprint, Node 24 as in CI).
checks = [
    ("style-src-elem 'self'" in s, 'CSP: style-src-elem self'),
    ("style-src 'self' 'unsafe-inline'" not in s, 'CSP: no unsafe-inline on style-src'),
    ('includeSubDomains' in s and 'HSTS_INCLUDE_SUBDOMAINS' in s, 'HSTS: includeSubDomains with opt-out'),
    ('add_header Strict-Transport-Security "max-age=31536000"' not in s, 'HSTS: every header uses $HSTS_VALUE'),
    ('deb.nodesource.com/setup_' not in s, 'Node: no curl-piped setup script'),
    ('node_24.x' in s and '6F71F525282841EEDAF851B42F59B5F99B1BE0B4' in s, 'Node: 24.x repository, pinned key fingerprint'),
    ('PDF_CHROMIUM_NO_SANDBOX=0' in s, 'PDF: Chromium sandbox on by default'),
    ('CORS_ALLOWED_ORIGINS=${CORS_ALLOWED_ORIGINS:-${PREV_CORS_ALLOWED_ORIGINS:-}}' in s, 'SEC27-06: CORS empty by default in the installer'),
    ('sham-pmis-http-headers.path' in s and 'PathModified=$HTTP_STATE' in s, 'SEC27-05: Settings header changes apply to nginx through the path unit'),
    ('add_header Permissions-Policy' in s and 'add_header Cross-Origin-Opener-Policy' in s
     and 'add_header Cross-Origin-Embedder-Policy' in s and 'add_header Cross-Origin-Resource-Policy' in s,
     'SEC27-05: the installer writes the four headers into the include'),
]
# A mode an administrator set in Settings (written only to the state file) must survive the next upgrade: the installer reads the state file
# before it resolves CSP_MODE. Run the real lines against a temporary state file.
import re, subprocess, tempfile, os
m = re.search(r"CSP_STATE_MODE=''\n.*?\ncase \$CSP_STATE_MODE in[^\n]*\n", s, re.S)
state_ok = False
if m:
    state_ok = True
    for state, prev, want in (('report-only', 'enforce', 'report-only'), ('off', 'enforce', 'off'), ('', 'report-only', 'report-only'), ('junk', 'enforce', 'enforce')):
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, 'csp-mode')
            if state:
                open(f, 'w').write(state + '\n')
            r = subprocess.run(['bash', '-c', 'CSP_STATE=' + f + "; PREV_CSP_MODE='" + prev + "'; " + m.group(0) + 'printf %s "$PREV_CSP_MODE"'], capture_output=True, text=True)
            if r.stdout != want:
                state_ok = False
checks.append((state_ok and s.index("CSP_STATE_MODE=''") < s.index('CSP_MODE=${CSP_MODE:-${PREV_CSP_MODE:-enforce}}'), 'CSP: the mode set in Settings (state file) wins over install.conf on upgrade'))
failed = [name for ok, name in checks if not ok]
if failed:
    print('installer security settings missing:', *failed, sep='\n  ')
    sys.exit(1)
print('ok: security headers present on the HTTPS server and on every location with its own add_header')
PY
