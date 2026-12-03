#!/usr/bin/env bash
# S-3 check: the nginx files the installer writes define the rate-limit zones, and the locations reference them: the general API zone (30 r/s, burst 60,
# 50 connections) and the auth zone (10 r/m, burst 20) on /api/v1/auth/, /api/v1/email-in and /api/v1/public/. Run: tools/install/test-nginx-ratelimits.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
python3 - "$here/install-ubuntu.sh" <<'PY'
import re, sys
s = open(sys.argv[1]).read()
bad = []
zones = dict(re.findall(r'limit_req_zone \\\$binary_remote_addr zone=(\w+):\w+ rate=(\S+);', s))
if zones.get('gsdn_api') != '30r/s':
    bad.append('zone gsdn_api 30r/s missing')
if zones.get('gsdn_auth') != '10r/m':
    bad.append('zone gsdn_auth 10r/m missing')
if not re.search(r'limit_conn_zone \\\$binary_remote_addr zone=gsdn_conn:', s):
    bad.append('limit_conn_zone gsdn_conn missing')
ms = [x for x in re.finditer(r'cat > "\$SITE" <<EOF\n(.*?)\nEOF\n', s, re.S) if 'listen $HTTPS_PORT ssl;' in x.group(1)]
if not ms:
    bad.append('site heredoc not found')
else:
    https = ms[-1].group(1).split('listen $HTTPS_PORT ssl;')[1]
    def loc(name):
        m = re.search(r'location ' + re.escape(name) + r'\s*\{(.*?)\n  \}', https, re.S)
        return m.group(1) if m else None
    for name in ('/api/v1/auth/', '/api/v1/email-in', '/api/v1/public/'):
        body = loc(name)
        if body is None:
            bad.append(f'location {name} missing')
        elif 'limit_req zone=gsdn_auth burst=20' not in body:
            bad.append(f'location {name}: limit_req zone=gsdn_auth burst=20 missing')
    api = loc('/api/')
    if api is None:
        bad.append('location /api/ missing')
    else:
        if 'limit_req zone=gsdn_api burst=60' not in api:
            bad.append('location /api/: limit_req zone=gsdn_api burst=60 missing')
        if 'limit_conn gsdn_conn 50' not in api:
            bad.append('location /api/: limit_conn gsdn_conn 50 missing')
    used = set(re.findall(r'limit_req zone=(\w+)', https))
    for z in used:
        if z not in zones:
            bad.append(f'zone {z} used but not defined')
if bad:
    print('nginx rate limits: ' + '; '.join(bad))
    sys.exit(1)
print('nginx rate limits ok')
PY
