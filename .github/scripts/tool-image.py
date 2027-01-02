#!/usr/bin/env python3
"""Load or pull digest-pinned CI tool images, verifying identity explicitly.

Usage:
  tool-image.py ensure <name> [<name> ...]   # cache tar if present, else pull
  tool-image.py warm <name>                  # pull, verify, docker save tar

Identity is the digest pinned in .github/tool-pins.json. After a pull the
image's RepoDigests must contain the pinned digest and its Id must equal the
pinned linux/amd64 config digest (image_id). After `docker load` of a cached
tar, Docker drops RepoDigests, so the binding check is the image Id (the
config digest of the pinned manifest, which references every layer); if
RepoDigests is present it must also contain the pinned digest. Any mismatch
is an explicit failure: nothing is run and no moving tag is ever substituted.
A missing cache tar is not a failure: the image is pulled by digest.
"""
import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PINS = json.load(open(os.path.join(ROOT, ".github", "tool-pins.json")))
IMAGES = {im["name"]: im for im in PINS["images"]}


def run(*args):
    print("+", " ".join(args), flush=True)
    subprocess.run(args, check=True)


def pull(ref, attempts=3):
    """Pull a digest-pinned image, retrying transient registry failures.

    A registry timeout (e.g. Docker Hub "context deadline exceeded") must
    not fail the gate before the scan even runs; the pinned digest is
    still verified by verify() after a successful pull, and exhausting
    the attempts re-raises, so the job still fails closed.
    """
    for attempt in range(1, attempts + 1):
        try:
            run("docker", "pull", ref)
            return
        except subprocess.CalledProcessError:
            if attempt == attempts:
                raise
            delay = 10 * attempt
            print(
                f"docker pull {ref}: attempt {attempt}/{attempts} failed; "
                f"retrying in {delay}s",
                flush=True,
            )
            time.sleep(delay)


def inspect(ref):
    out = subprocess.run(
        ["docker", "image", "inspect", ref], check=True, capture_output=True, text=True
    ).stdout
    return json.loads(out)[0]


def verify(im, ref, require_repo_digest):
    info = inspect(ref)
    if info.get("Id") != im["image_id"]:
        sys.exit(
            f"::error::tool image {im['name']}: image Id {info.get('Id')} != "
            f"pinned image_id {im['image_id']} for {im['ref']}; refusing to run it"
        )
    repo_digests = info.get("RepoDigests") or []
    expected = f"{im['repository']}@{im['digest']}"
    if require_repo_digest and expected not in repo_digests:
        sys.exit(
            f"::error::tool image {im['name']}: RepoDigests {repo_digests} does not "
            f"contain pinned {expected}; refusing to run it"
        )
    if repo_digests and expected not in repo_digests:
        sys.exit(
            f"::error::tool image {im['name']}: RepoDigests {repo_digests} does not "
            f"contain pinned {expected}; refusing to run it"
        )
    print(f"tool image {im['name']}: verified {im['ref']} (Id {info['Id']})")


def ensure(name):
    im = IMAGES[name]
    tar = os.path.join(ROOT, im["cache_path"])
    if os.path.isfile(tar) and os.path.getsize(tar) > 0:
        run("docker", "load", "-i", tar)
        # docker load restores RepoTags (repository:tag) but drops RepoDigests.
        verify(im, f"{im['repository']}:{im['tag']}", require_repo_digest=False)
        print(f"tool image {name}: loaded from cache tar {im['cache_path']}")
    else:
        pull(im["ref"])
        verify(im, im["ref"], require_repo_digest=True)
        print(f"tool image {name}: pulled by pinned digest (no cache tar)")


def warm(name):
    im = IMAGES[name]
    tar = os.path.join(ROOT, im["cache_path"])
    os.makedirs(os.path.dirname(tar), exist_ok=True)
    pull(im["ref"])
    verify(im, im["ref"], require_repo_digest=True)
    # A pull by digest creates no repository:tag reference, so saving by
    # tag failed with "reference does not exist" on main (2026-12-21,
    # audit item 7). Tag the verified digest first; the tar then restores
    # the repository:tag reference ensure() verifies after docker load.
    run("docker", "tag", im["ref"], f"{im['repository']}:{im['tag']}")
    run("docker", "save", "-o", tar, f"{im['repository']}:{im['tag']}")
    print(f"tool image {name}: saved {tar} ({os.path.getsize(tar)} bytes)")


if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in ("ensure", "warm"):
        sys.exit(__doc__)
    for name in sys.argv[2:]:
        if name not in IMAGES:
            sys.exit(f"unknown tool image {name!r}; known: {sorted(IMAGES)}")
        (ensure if sys.argv[1] == "ensure" else warm)(name)
