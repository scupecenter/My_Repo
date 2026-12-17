#!/usr/bin/env bash
# S-3 check: the nginx files the installer writes define the rate-limit zones, and the locations reference them: the general API zone (30 r/s, burst 60,
# 50 connections) and the auth zone (10 r/m, burst 20) on /api/v1/auth/, /api/v1/email-in and /api/v1/public/. Run: tools/install/test-nginx-ratelimits.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
python3 - "$here/install-ubuntu.sh" "$here/../../infra/templates/nginx-site.conf.tpl" <<'PY'
import re, sys
s = open(sys.argv[1]).read()
site = open(sys.argv[2]).read()
bad = []
zones = dict(re.findall(r'limit_req_zone \\\$binary_remote_addr zone=(\w+):\w+ rate=(\S+);', s))
if zones.get('sham_api') != '30r/s':
    bad.append('zone sham_api 30r/s missing')
if zones.get('sham_auth') != '10r/m':
    bad.append('zone sham_auth 10r/m missing')
if not re.search(r'limit_conn_zone \\\$binary_remote_addr zone=sham_conn:', s):
    bad.append('limit_conn_zone sham_conn missing')
if 'listen @@HTTPS_PORT@@ ssl;' not in site:
    bad.append('https server block not found in the site template')
    https = ''
else:
    https = site.split('listen @@HTTPS_PORT@@ ssl;')[1]
    def loc(name):
        m = re.search(r'location ' + re.escape(name) + r'\s*\{(.*?)\n  \}', https, re.S)
        return m.group(1) if m else None
    for name in ('/api/v1/auth/', '/api/v1/email-in', '/api/v1/public/'):
        body = loc(name)
        if body is None:
            bad.append(f'location {name} missing')
        elif 'limit_req zone=sham_auth burst=20' not in body:
            bad.append(f'location {name}: limit_req zone=sham_auth burst=20 missing')
    api = loc('/api/')
    if api is None:
        bad.append('location /api/ missing')
    else:
        if 'limit_req zone=sham_api burst=60' not in api:
            bad.append('location /api/: limit_req zone=sham_api burst=60 missing')
        if 'limit_conn sham_conn 50' not in api:
            bad.append('location /api/: limit_conn sham_conn 50 missing')
    used = set(re.findall(r'limit_req zone=(\w+)', https))
    for z in used:
        if z not in zones:
            bad.append(f'zone {z} used but not defined')
if bad:
    print('nginx rate limits: ' + '; '.join(bad))
    sys.exit(1)
print('nginx rate limits ok')
PY
