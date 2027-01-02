#!/usr/bin/env python3
"""Fetch the per-commit lcov artifacts CI uploaded for SonarQube.

The CI API and web jobs upload ``lcov-api-<sha>`` and ``lcov-web-<sha>``
artifacts on main. This script downloads both for the exact head commit
being scanned and places them where sonar-project.properties points.

Safe fallback is the contract: any absence or failure (no token, no
successful CI run for the commit, expired or missing artifact, download or
extraction error, empty file) prints the reason, writes ``found=false`` to
GITHUB_OUTPUT and exits 0, so the caller regenerates lcov from the real
test suites exactly as it did before artifacts existed. ``found=true`` is
written only when both files are present, non-empty and look like lcov.
"""
import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile

API = "https://api.github.com"
TARGETS = {
    "api": "pmis/apps/api/coverage/lcov.info",
    "web": "pmis/apps/web/coverage/lcov.info",
}


class _StripAuthOnRedirect(urllib.request.HTTPRedirectHandler):
    """Artifact downloads redirect to a signed storage URL; the GitHub
    token must not travel to that host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urllib.parse.urlparse(newurl).netloc != urllib.parse.urlparse(req.full_url).netloc:
            new.remove_header("Authorization")
        return new


def _request(url, token):
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "fetch-lcov-artifacts",
    })
    opener = urllib.request.build_opener(_StripAuthOnRedirect)
    with opener.open(req, timeout=60) as resp:
        return resp.read()


def _get_json(url, token, fetch):
    return json.loads(fetch(url, token).decode("utf-8"))


def find_ci_run(repo, head_sha, token, fetch):
    """Latest successful CI run on main for this exact commit, or None."""
    query = urllib.parse.urlencode({
        "head_sha": head_sha, "status": "completed", "per_page": 50,
    })
    data = _get_json(
        f"{API}/repos/{repo}/actions/workflows/ci.yml/runs?{query}", token, fetch)
    for run in data.get("workflow_runs", []):
        if (run.get("conclusion") == "success"
                and run.get("head_branch") == "main"
                and run.get("event") in ("push", "workflow_dispatch")):
            return run["id"]
    return None


def fetch_artifacts(repo, head_sha, run_id, token, fetch, root="."):
    """Download both lcov artifacts from one CI run. Returns True only when
    both files landed valid; on any failure removes partial output."""
    query = urllib.parse.urlencode({"per_page": 100})
    data = _get_json(
        f"{API}/repos/{repo}/actions/runs/{run_id}/artifacts?{query}", token, fetch)
    by_name = {a["name"]: a for a in data.get("artifacts", []) if not a.get("expired")}
    written = []
    try:
        for kind, target in TARGETS.items():
            name = f"lcov-{kind}-{head_sha}"
            artifact = by_name.get(name)
            if artifact is None:
                raise LookupError(f"artifact {name} not in CI run {run_id}")
            blob = fetch(f"{API}/repos/{repo}/actions/artifacts/{artifact['id']}/zip", token)
            with zipfile.ZipFile(io.BytesIO(blob)) as zf:
                members = [n for n in zf.namelist()
                           if os.path.basename(n) == "lcov.info" and not n.endswith("/")]
                if len(members) != 1:
                    raise ValueError(f"{name} holds {len(members)} lcov.info members")
                content = zf.read(members[0])
            if not content.strip() or b"SF:" not in content:
                raise ValueError(f"{name} lcov.info is empty or not lcov")
            path = os.path.join(root, target)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as fh:
                fh.write(content)
            written.append(path)
            print(f"{name}: {len(content)} bytes -> {target}")
    except Exception:
        for path in written:
            try:
                os.remove(path)
            except OSError:
                pass
        raise
    return True


def main(env=None, fetch=_request):
    env = os.environ if env is None else env
    found = False
    try:
        token = env.get("GITHUB_TOKEN", "")
        repo = env.get("GITHUB_REPOSITORY", "")
        head_sha = env.get("HEAD_SHA", "")
        if not token or not repo or not head_sha:
            raise LookupError("GITHUB_TOKEN, GITHUB_REPOSITORY and HEAD_SHA are required")
        run_id = env.get("CI_RUN_ID", "").strip()
        if not run_id:
            run_id = find_ci_run(repo, head_sha, token, fetch)
            if run_id is None:
                raise LookupError(f"no successful CI run on main for {head_sha}")
        found = fetch_artifacts(repo, head_sha, run_id, token, fetch)
    except Exception as exc:  # safe fallback: caller regenerates lcov
        print(f"lcov artifact fetch unavailable ({exc}); regenerating in-job")
        found = False
    output = env.get("GITHUB_OUTPUT", "")
    if output:
        with open(output, "a", encoding="utf-8") as fh:
            fh.write(f"found={'true' if found else 'false'}\n")
    print(f"found={'true' if found else 'false'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
