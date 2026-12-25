#!/usr/bin/env python3
"""Drift gate: every CI tool image/action/rule reference must stay pinned.

Fails (exit 1) when any workflow under .github/workflows:
  * uses an action without a full 40-char commit SHA (local ./ actions aside),
    or a registered action at a SHA/version comment different from
    .github/tool-pins.json;
  * references a registered tool image repository in any form other than the
    exact pinned `repository:tag@sha256:<digest>` reference;
  * sets a service `image:` or job `container:` without `@sha256:<64 hex>`;
  * uses a `docker://` action image without a digest;
  * fetches Semgrep rules remotely (`p/default`, `--config http...`) instead
    of the vendored, hash-pinned rules file, or that file's sha256 differs
    from the registry;
  * does not use a registered tool image at all: usage is either the exact
    pinned reference in a workflow, or `tool-image.py ensure|warm <name>`
    together with the image's exact digest `cache_key` (tool-image.py reads
    the pinned reference from the registry and verifies the digest, so an
    image used only that way never appears as a literal reference);
  * restores a tool-image cache with `restore-keys` or a key that does not
    contain the pinned digest, or grants `packages: write` anywhere (the
    image cache needs no package permission; a future GHCR mirror must add
    its own reviewed exception here, in the mirror job only).
"""
import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PINS = json.load(open(os.path.join(ROOT, ".github", "tool-pins.json")))
WF_DIR = os.path.join(ROOT, ".github", "workflows")
errors = []


def err(path, lineno, msg):
    errors.append(f"{path}:{lineno}: {msg}")


workflows = {}
for name in sorted(os.listdir(WF_DIR)):
    if name.endswith((".yml", ".yaml")):
        workflows[name] = open(os.path.join(WF_DIR, name)).read()

uses_re = re.compile(r"uses:\s*([^\s#]+)(?:\s*#\s*(\S+))?")
for fname, text in workflows.items():
    for lineno, line in enumerate(text.splitlines(), 1):
        m = uses_re.search(line)
        if m:
            ref, comment = m.group(1), (m.group(2) or "").rstrip(",")
            if ref.startswith("./"):
                pass
            elif ref.startswith("docker://"):
                if not re.search(r"@sha256:[0-9a-f]{64}$", ref):
                    err(fname, lineno, f"docker action image not digest-pinned: {ref}")
            else:
                action, _, sha = ref.rpartition("@")
                if not re.fullmatch(r"[0-9a-f]{40}", sha or ""):
                    err(fname, lineno, f"action not pinned by full commit SHA: {ref}")
                elif action in PINS["actions"]:
                    want = PINS["actions"][action]
                    if sha != want["sha"]:
                        err(fname, lineno, f"{action} pinned at {sha}, registry says {want['sha']}")
                    if comment != want["version"]:
                        err(fname, lineno, f"{action} version comment {comment!r}, registry says {want['version']!r}")
        stripped = line.strip()
        for key in ("image:", "container:"):
            if stripped.startswith(key):
                value = stripped[len(key):].split("#")[0].strip().strip("'\"")
                if value and not re.search(r"@sha256:[0-9a-f]{64}$", value):
                    err(fname, lineno, f"{key} not digest-pinned: {value}")
        if "packages: write" in line:
            err(fname, lineno, "packages: write granted; tool-image cache needs no package permission")
        if re.search(r"--config\s+(p/|https?://)", line):
            err(fname, lineno, "Semgrep rules fetched remotely; use the vendored pinned rules file")

# Every mention of a registered image repository must be the exact pinned ref,
# and every pinned ref must actually be used by a consumer workflow.
all_text = "\n".join(workflows.values())
for im in PINS["images"]:
    repo = re.escape(im["repository"])
    for fname, text in workflows.items():
        for lineno, line in enumerate(text.splitlines(), 1):
            for m in re.finditer(r"(?<![\w/.-])" + repo + r":[A-Za-z0-9][A-Za-z0-9._-]*(?:@sha256:[0-9a-f]+)?", line):
                if m.group(0) != im["ref"]:
                    err(fname, lineno, f"image reference {m.group(0)!r} != pinned {im['ref']!r}")
    # Usage via tool-image.py: the exact image name as an ensure/warm
    # argument on one line (other image names may precede it), plus the
    # exact digest cache_key checked below. Any literal repository mention
    # was already required above to equal the pinned ref exactly.
    via_tool_image = bool(re.search(
        r"tool-image\.py[^\S\n]+(?:ensure|warm)[^\S\n]+"
        r"(?:[A-Za-z0-9_-]+[^\S\n]+)*" + re.escape(im["name"]) + r"(?![\w-])",
        all_text))
    if im["ref"] not in all_text and not via_tool_image:
        err("tool-pins.json", 0,
            f"pinned image {im['name']} ({im['ref']}) is not used in any workflow "
            f"(exact ref, or tool-image.py ensure/warm {im['name']} with its cache_key)")
    if im["cache_key"] not in all_text:
        err("tool-pins.json", 0, f"cache key for {im['name']} not found in any workflow")

# Tool-image cache restores: exact digest key, never restore-keys.
for fname, text in workflows.items():
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if "tool-image-" in line and "key:" in line:
            block = "\n".join(lines[max(0, i - 4): i + 3])
            if "restore-keys" in block:
                err(fname, i + 1, "tool-image cache restore must not use restore-keys")
            if not re.search(r"tool-image-[a-z-]+-[0-9a-f]{64}-linux-amd64-v1", line):
                err(fname, i + 1, "tool-image cache key must contain the full pinned digest")

for b in PINS.get("binaries", []):
    if b["url"] not in all_text:
        err("tool-pins.json", 0, "pinned binary %s url not used in any workflow" % b["name"])
    if b["sha256"] not in all_text:
        err("tool-pins.json", 0, "pinned binary %s sha256 not verified in any workflow" % b["name"])

rules = PINS["semgrep_rules"]
rules_path = os.path.join(ROOT, rules["path"])
if not os.path.isfile(rules_path):
    err(rules["path"], 0, "vendored Semgrep rules file missing")
else:
    digest = hashlib.sha256(open(rules_path, "rb").read()).hexdigest()
    if digest != rules["file_sha256"]:
        err(rules["path"], 0, f"Semgrep rules sha256 {digest} != pinned {rules['file_sha256']}")
if rules["path"] not in all_text:
    err("tool-pins.json", 0, "vendored Semgrep rules file is not referenced by any workflow")

if errors:
    print("tool pin drift gate FAILED:")
    for e in errors:
        print(" ", e)
    sys.exit(1)
print(f"tool pin drift gate OK: {len(workflows)} workflows, "
      f"{len(PINS['images'])} pinned images, {len(PINS['actions'])} registered actions, "
      f"Semgrep rules {rules['file_sha256'][:12]}...")
