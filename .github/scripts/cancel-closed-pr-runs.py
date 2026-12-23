#!/usr/bin/env python3
"""Cancel still-active pull_request workflow runs of a closed pull request.

Runs for a closed (merged or not) pull request only burn runner time: the
merge, when there is one, gets its own push-to-main runs. This lists the
pull_request runs for the head branch, keeps the ones that belong to this
pull request (by pull_requests membership, or by exact head SHA when the
run carries no membership, e.g. after branch deletion) and cancels every
queued or in-progress one across all workflows (CI, Security, ...).

A run that finished between listing and cancelling answers 409 and counts
as done. Any other cancel failure is reported and fails the job after all
cancels were attempted, so a stuck run is visible instead of silent.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.github.com"
ACTIVE = {"queued", "in_progress", "waiting", "pending", "requested"}


def _call(method, url, token):
    req = urllib.request.Request(url, method=method, headers={
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "cancel-closed-pr-runs",
    })
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = resp.read()
            return resp.status, json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        body = exc.read()
        try:
            return exc.code, json.loads(body) if body else {}
        except ValueError:
            return exc.code, {}


def list_pr_runs(repo, head_ref, token, call):
    runs = []
    page = 1
    while True:
        query = urllib.parse.urlencode({
            "event": "pull_request", "head_branch": head_ref,
            "per_page": 100, "page": page,
        })
        status, data = call("GET", f"{API}/repos/{repo}/actions/runs?{query}", token)
        if status != 200:
            raise RuntimeError(f"listing runs failed: HTTP {status}")
        batch = data.get("workflow_runs", [])
        runs.extend(batch)
        if len(batch) < 100:
            return runs
        page += 1


def belongs_to_pr(run, pr_number, head_sha):
    numbers = [p.get("number") for p in run.get("pull_requests") or []]
    if numbers:
        return pr_number in numbers
    return bool(head_sha) and run.get("head_sha") == head_sha


def cancel_closed_pr_runs(repo, pr_number, head_ref, head_sha, own_run_id,
                          token, call=_call):
    cancelled, already_done, errors = [], [], []
    for run in list_pr_runs(repo, head_ref, token, call):
        if run.get("status") not in ACTIVE:
            continue
        if own_run_id and str(run.get("id")) == str(own_run_id):
            continue
        if not belongs_to_pr(run, pr_number, head_sha):
            continue
        status, _ = call(
            "POST", f"{API}/repos/{repo}/actions/runs/{run['id']}/cancel", token)
        label = f"run {run['id']} ({run.get('name', '?')}, {run.get('status')})"
        if status == 202:
            cancelled.append(label)
        elif status == 409:
            already_done.append(label)
        else:
            errors.append(f"{label}: HTTP {status}")
    for label in cancelled:
        print(f"cancelled {label}")
    for label in already_done:
        print(f"already finished {label}")
    print(f"pull request #{pr_number} closed: {len(cancelled)} cancelled, "
          f"{len(already_done)} already finished, {len(errors)} failed")
    if errors:
        for error in errors:
            print(f"::error::could not cancel {error}")
        return 1
    return 0


def main(env=None, call=_call):
    env = os.environ if env is None else env
    token = env.get("GITHUB_TOKEN", "")
    repo = env.get("GITHUB_REPOSITORY", "")
    pr_number = env.get("PR_NUMBER", "")
    head_ref = env.get("HEAD_REF", "")
    if not token or not repo or not pr_number.isdigit() or not head_ref:
        print("::error::GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER and HEAD_REF are required")
        return 1
    return cancel_closed_pr_runs(
        repo, int(pr_number), head_ref, env.get("HEAD_SHA", ""),
        env.get("GITHUB_RUN_ID", ""), token, call)


if __name__ == "__main__":
    sys.exit(main())
