#!/usr/bin/env bash
# GSDN Workspace installer: render a file from infra/templates. Source it: . lib-render.sh
#   render_template <template> <destination> NAME=value ...     (destination - writes to standard output)
# Every @@NAME@@ in the template is replaced by the value given for NAME. The result is written only when every placeholder was given a value:
# an unknown or missing name stops the install with a message, and the destination is left as it was. Text between the markers is never
# interpreted (no shell expansion, so nginx variables such as $host and systemd variables such as $MINIO_OPTS stay as written).
render_template() {
  local tpl=$1 dest=$2; shift 2
  [[ -r $tpl ]] || { echo "render_template: cannot read $tpl" >&2; return 1; }
  local tmp
  if [[ $dest == - ]]; then tmp=$(mktemp) || return 1; else tmp=$(mktemp "${dest}.XXXXXX") || return 1; fi
  if ! python3 - "$tpl" "$tmp" "$@" <<'PY'
import re, sys
tpl, out, *pairs = sys.argv[1:]
vals = {}
for p in pairs:
    k, sep, v = p.partition('=')
    if not sep or not re.fullmatch(r'[A-Z][A-Z0-9_]*', k):
        sys.exit('render_template: bad argument (want NAME=value): ' + k)
    vals[k] = v
text = open(tpl, encoding='utf-8').read()
missing = sorted({m for m in re.findall(r'@@([A-Z][A-Z0-9_]*)@@', text) if m not in vals})
if missing:
    sys.exit('render_template: %s needs a value for: %s' % (tpl, ', '.join(missing)))
text = re.sub(r'@@([A-Z][A-Z0-9_]*)@@', lambda m: vals[m.group(1)], text)
open(out, 'w', encoding='utf-8').write(text)
PY
  then rm -f "$tmp"; return 1; fi
  if [[ $dest == - ]]; then cat "$tmp"; rm -f "$tmp"; return 0; fi
  chmod 644 "$tmp"
  mv -f "$tmp" "$dest"
}
