# Move settings between environments

Settings, Transfer page (System Admin, no delegation). Export gives one file with the settings of this environment. Import first shows a preview of each key: added, changed or unchanged. Sign-in, MFA and security keys are never exported or imported. To apply, give a reason and confirm; every written key gets an audit row. A bad file is refused and nothing is written.


Signed bundles (optional): when an administrator sets `SETTINGS_BUNDLE_SIGNING_KEY` on both environments (the same value, 32 or more characters, kept apart from every other key), the exported file carries a signature. The preview says whether the signature matches, and the import is refused, with nothing written, when it is missing or does not match. Without the key nothing changes.
