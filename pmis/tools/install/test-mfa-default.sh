#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
bash -n tools/install/install-ubuntu.sh
python3 - <<'CHECK'
from pathlib import Path
s = Path('tools/install/install-ubuntu.sh').read_text()
assert 'MFA_ADMINS_ON=1' not in s
assert 'mfa_admins_install_default' not in s
assert 'Nobody turns it on or off for themselves' not in s
assert 'My Profile, Two-factor' in s
assert 'security.mfa_admins' not in s
print('PASS: fresh and unattended installs cannot enable administrator MFA; self-enrol guidance is present.')
CHECK
