#!/usr/bin/env bash
# L-2 check: the nginx site the installer writes has a calendar-feed location with access_log off, ahead of the general /api/ location.
# The site lives in infra/templates/nginx-site.conf.tpl on current main; older bases carry it as a heredoc in install-ubuntu.sh. Check whichever is present.
# Run: tools/install/test-nginx-feed-log.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
python3 - "$here" <<'PY'
import os, re, sys
here = sys.argv[1]
tpl = os.path.join(here, '..', '..', 'infra', 'templates', 'nginx-site.conf.tpl')
if os.path.exists(tpl):
    site = open(tpl).read()
    proxy = 'proxy_pass http://127.0.0.1:@@API_PORT@@;'
else:
    s = open(os.path.join(here, 'install-ubuntu.sh')).read()
    ms = [x for x in re.finditer(r'cat > "\$SITE" <<EOF\n(.*?)\nEOF\n', s, re.S) if 'listen $HTTPS_PORT ssl;' in x.group(1)]
    assert ms, 'site heredoc not found'
    site = ms[-1].group(1)
    proxy = 'proxy_pass http://127.0.0.1:$API_PORT;'
m = re.search(r'location \^~ /api/v1/me/calendar-feed/ \{(.*?)\n  \}', site, re.S)
assert m, 'feed location missing'
assert 'access_log off;' in m.group(1), 'feed location still logs'
assert proxy in m.group(1), 'feed location does not reach the API'
assert 'add_header' not in m.group(1), 'feed location must inherit the server headers'
assert site.index('calendar-feed/') < site.index('location /api/ {'), 'feed location must come before /api/'
print('test-nginx-feed-log: ok')
PY
