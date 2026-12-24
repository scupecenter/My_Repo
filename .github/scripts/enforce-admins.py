#!/usr/bin/env python3
"""One-time activation of ``enforce_admins`` on ``main`` (items 15, 28).

This is the narrow, ready-to-run command recorded in
``.github/BRANCH_PROTECTION.md``. It flips exactly one setting through
the narrowest GitHub endpoint and changes nothing else:

    POST /repos/{owner}/{repo}/branches/{branch}/protection/enforce_admins

Hard preconditions, verified live in this order before anything is
written; any failure aborts with no write at all:

1. ``main`` is green on its exact head: at least one check run, every
   check run completed, 0 failures and 0 queued/in-progress
   (skipped/neutral are not failures), and the head does not move
   while the checks are read. A red or still-running ``main`` means
   stop -- repair first, activate after. This tool must never be used
   to flip the setting before that proven-green moment.
2. Current protection read back first: ``strict=false``, exactly the
   8 required contexts below, required pull-request reviews present,
   force-push and branch deletion forbidden. Anything else means stop
   and reconcile before touching the setting.

After the POST the protection is read back and must show
``enforce_admins.enabled=true`` with ``strict`` and the same 8 required
contexts (and every other captured setting) unchanged.

With ``--prove-direct-push-rejected`` the tool then proves the admin
bypass is gone: it creates a throwaway commit object (same tree as
``main``, parent ``main``) and attempts the API equivalent of a direct
push, ``PATCH /git/refs/heads/main``. GitHub must reject it (422) and
the ``main`` head SHA must be unchanged afterwards. If the update is
accepted, or answered 403/429, the tool stops and alerts loudly; it
never retries and never forces anything.

``--dry-run`` performs only the precondition reads and reports whether
activation would proceed; it writes nothing.

The token comes from ``GH_TOKEN`` or ``GITHUB_TOKEN`` and is never
printed. Stdlib only; unit tests in ``enforce-admins.test.py`` mock the
HTTP layer, so they need no network and no token.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

# The complete required set for pull requests to main (owner decision
# 2026-12-22, recorded in .github/BRANCH_PROTECTION.md). Activation
# must not add, drop or rename any of these.
EXPECTED_CONTEXTS = (
    "OpenAPI contract lint",
    "Installer scripts (syntax and shellcheck)",
    "API (typecheck, lint, build, tests on PostgreSQL 16)",
    "Web (typecheck, lint, unit tests, build, Playwright e2e)",
    "SAST (semgrep)",
    "Dependencies (grype)",
    "Secrets (gitleaks)",
    "RLS coverage",
)

# Conclusions that are not failures on a proven-green head.
NON_FAILURE_CONCLUSIONS = ("success", "skipped", "neutral")


class ActivationError(Exception):
    """A precondition or proof failed; nothing further may be written."""


def api_call(method, path, token, body=None):
    """One GitHub API request; returns (status, parsed-json-or-{})."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        "https://api.github.com" + path, data=data, method=method, headers={
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
            "User-Agent": "enforce-admins-activation"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            text = resp.read().decode()
            return resp.status, json.loads(text) if text else {}
    except urllib.error.HTTPError as err:
        text = err.read().decode(errors="replace")
        try:
            return err.code, json.loads(text) if text else {}
        except json.JSONDecodeError:
            return err.code, {"message": text}


def _require_ok(status, data, what):
    if status in (403, 429):
        raise ActivationError(
            f"STOP: HTTP {status} on {what}: {json.dumps(data)[:500]}. "
            "Do not retry or switch endpoints; report and wait.")
    if not 200 <= status < 300:
        raise ActivationError(
            f"HTTP {status} on {what}: {json.dumps(data)[:500]}")
    return data


def _enabled(protection, key):
    return bool((protection.get(key) or {}).get("enabled"))


def protection_summary(protection):
    """The settings activation must leave untouched, in comparable form."""
    rsc = protection.get("required_status_checks") or {}
    return {
        "strict": rsc.get("strict"),
        "contexts": sorted(rsc.get("contexts") or []),
        "checks": sorted(
            (c.get("context"), c.get("app_id"))
            for c in (rsc.get("checks") or [])),
        "enforce_admins": _enabled(protection, "enforce_admins"),
        "required_pull_request_reviews":
            bool(protection.get("required_pull_request_reviews")),
        "required_conversation_resolution":
            _enabled(protection, "required_conversation_resolution"),
        "required_linear_history":
            _enabled(protection, "required_linear_history"),
        "allow_force_pushes": _enabled(protection, "allow_force_pushes"),
        "allow_deletions": _enabled(protection, "allow_deletions"),
        "block_creations": _enabled(protection, "block_creations"),
        "lock_branch": _enabled(protection, "lock_branch"),
    }


def _branch_head(call, repo, branch, token):
    status, data = call("GET", f"/repos/{repo}/git/ref/heads/{branch}", token)
    _require_ok(status, data, f"read {branch} head")
    return data["object"]["sha"]


def verify_green(call, repo, branch, token):
    """Proven green = exact head, >0 check runs, 0 failed, 0 pending."""
    head = _branch_head(call, repo, branch, token)
    runs, page, total = [], 1, None
    while total is None or len(runs) < total:
        status, data = call(
            "GET",
            f"/repos/{repo}/commits/{head}/check-runs"
            f"?per_page=100&page={page}",
            token)
        _require_ok(status, data, f"read check runs for {head}")
        total = data["total_count"]
        runs.extend(data["check_runs"])
        page += 1
        if not data["check_runs"]:
            break
    pending = [r["name"] for r in runs if r["status"] != "completed"]
    failed = [r["name"] for r in runs
              if r["status"] == "completed"
              and r.get("conclusion") not in NON_FAILURE_CONCLUSIONS]
    if _branch_head(call, repo, branch, token) != head:
        raise ActivationError(
            f"{branch} moved while its checks were read; re-verify the "
            "new exact head before activating.")
    if total == 0 or not runs:
        raise ActivationError(
            f"{branch} head {head} has no check runs; green is not proven.")
    if failed or pending:
        raise ActivationError(
            f"{branch} head {head} is not proven green: "
            f"{len(failed)} failed {failed}, {len(pending)} pending "
            f"{pending}. Repair first; do not activate enforce_admins.")
    return {"head": head, "check_runs": len(runs),
            "failed": 0, "pending": 0}


def read_protection(call, repo, branch, token):
    status, data = call(
        "GET", f"/repos/{repo}/branches/{branch}/protection", token)
    _require_ok(status, data, f"read {branch} protection")
    return data


def validate_protection(summary, branch):
    """The recorded pre-activation state; anything else means stop."""
    if summary["strict"] is not False:
        raise ActivationError(
            f"{branch} protection strict={summary['strict']!r}, expected "
            "false; stop and reconcile, activation changes nothing else.")
    if summary["contexts"] != sorted(EXPECTED_CONTEXTS):
        raise ActivationError(
            f"{branch} required contexts {summary['contexts']} are not "
            f"exactly the recorded 8 {sorted(EXPECTED_CONTEXTS)}; stop "
            "and reconcile, activation must not change the checks.")
    if not summary["required_pull_request_reviews"]:
        raise ActivationError(
            f"{branch} has no required pull-request reviews; stop and "
            "reconcile before activating.")
    if summary["allow_force_pushes"] or summary["allow_deletions"]:
        raise ActivationError(
            f"{branch} allows force-push or deletion; stop and reconcile "
            "before activating.")


def prove_direct_push_rejected(call, repo, branch, token, head):
    """Attempt one direct ref update; GitHub must reject it (422)."""
    status, commit = call("GET", f"/repos/{repo}/git/commits/{head}", token)
    _require_ok(status, commit, f"read {branch} head commit")
    status, proof = call("POST", f"/repos/{repo}/git/commits", token, {
        "message": "enforce_admins direct-push rejection proof (throwaway)",
        "tree": commit["tree"]["sha"],
        "parents": [head]})
    _require_ok(status, proof, "create throwaway proof commit")
    status, data = call(
        "PATCH", f"/repos/{repo}/git/refs/heads/{branch}", token,
        {"sha": proof["sha"], "force": False})
    if status in (403, 429):
        raise ActivationError(
            f"STOP: HTTP {status} on the direct-push proof: "
            f"{json.dumps(data)[:500]}. This is not rejection proof; "
            "do not retry, report and wait.")
    if 200 <= status < 300:
        raise ActivationError(
            "ALERT: the direct push to "
            f"{branch} was NOT rejected (HTTP {status}); {branch} may "
            f"now be at {proof['sha']}. Alert the owner at once; do not "
            "retry, do not force anything, do not merge past this.")
    if status != 422:
        raise ActivationError(
            f"Direct-push proof inconclusive: HTTP {status} "
            f"{json.dumps(data)[:500]}; expected a 422 protected-branch "
            "rejection. Stop and report.")
    after = _branch_head(call, repo, branch, token)
    if after != head:
        raise ActivationError(
            f"ALERT: {branch} head moved during the proof "
            f"({head} -> {after}); stop and report before merging.")
    return {"direct_push_rejected": True, "proof_status": status,
            "head_unchanged": True}


def activate(repo, branch, token, call=api_call, prove=False,
             dry_run=False):
    """Verify preconditions, flip enforce_admins alone, read back, prove."""
    green = verify_green(call, repo, branch, token)
    before = protection_summary(read_protection(call, repo, branch, token))
    validate_protection(before, branch)
    result = {"repo": repo, "branch": branch, "main_head": green["head"],
              "check_runs": green["check_runs"], "failed": 0, "pending": 0,
              "enforce_admins_before": before["enforce_admins"],
              "required_contexts": len(before["contexts"]),
              "strict": before["strict"]}
    if dry_run:
        result.update({"dry_run": True,
                       "would_activate": not before["enforce_admins"]})
        return result
    if before["enforce_admins"]:
        result["already_enabled"] = True
    else:
        # The narrow endpoint: sets enforce_admins and nothing else.
        status, data = call(
            "POST",
            f"/repos/{repo}/branches/{branch}/protection/enforce_admins",
            token)
        _require_ok(status, data, "POST protection/enforce_admins")
    after = protection_summary(read_protection(call, repo, branch, token))
    validate_protection(after, branch)
    if not after["enforce_admins"]:
        raise ActivationError(
            "Read-back after activation still shows enforce_admins=false; "
            "stop and report, do not retry blindly.")
    unchanged = {k: v for k, v in before.items() if k != "enforce_admins"}
    if {k: v for k, v in after.items() if k != "enforce_admins"} != unchanged:
        raise ActivationError(
            "Read-back shows a protection setting other than "
            f"enforce_admins changed: before={before} after={after}. "
            "Stop and report.")
    result["enforce_admins_after"] = True
    if prove:
        result.update(prove_direct_push_rejected(
            call, repo, branch, token, green["head"]))
    return result


def main(argv=None, environ=None, call=api_call):
    parser = argparse.ArgumentParser(
        description="Activate enforce_admins on main once main is "
                    "proven green (0 failed / 0 pending on the exact "
                    "head). Changes no other protection setting.")
    parser.add_argument("--repo", default="scupecenter/My_Repo")
    parser.add_argument("--branch", default="main")
    parser.add_argument("--prove-direct-push-rejected", action="store_true",
                        help="after activation, attempt one direct ref "
                             "update and require GitHub to reject it")
    parser.add_argument("--dry-run", action="store_true",
                        help="precondition reads only; write nothing")
    args = parser.parse_args(argv)
    environ = os.environ if environ is None else environ
    token = environ.get("GH_TOKEN") or environ.get("GITHUB_TOKEN")
    if not token:
        print("GH_TOKEN or GITHUB_TOKEN is required (never printed)",
              file=sys.stderr)
        return 2
    try:
        result = activate(args.repo, args.branch, token, call,
                          prove=args.prove_direct_push_rejected,
                          dry_run=args.dry_run)
    except ActivationError as err:
        print(str(err), file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
