#!/usr/bin/env python3
"""Unit tests for cancel-closed-pr-runs.py (stdlib only, no network)."""
import importlib.util
import os
import unittest

_spec = importlib.util.spec_from_file_location(
    "cancel_runs", os.path.join(os.path.dirname(__file__), "cancel-closed-pr-runs.py"))
cancel_runs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cancel_runs)


def run(run_id, status="in_progress", prs=(42,), head_sha="abc", name="CI"):
    return {"id": run_id, "status": status, "name": name, "head_sha": head_sha,
            "pull_requests": [{"number": n} for n in prs]}


class FakeCall:
    def __init__(self, runs, cancel_status=None):
        self.runs = runs
        self.cancel_status = cancel_status or {}
        self.cancelled = []

    def __call__(self, method, url, token):
        if method == "GET":
            return 200, {"workflow_runs": self.runs}
        run_id = int(url.rsplit("/", 2)[-2])
        self.cancelled.append(run_id)
        return self.cancel_status.get(run_id, 202), {}


class CancelClosedPrRunsTest(unittest.TestCase):
    def cancel(self, fake, pr=42, sha="abc", own=""):
        return cancel_runs.cancel_closed_pr_runs(
            "o/r", pr, "feat/x", sha, own, "t", fake)

    def test_cancels_only_active_runs_of_this_pr(self):
        fake = FakeCall([
            run(1),                                   # active, this PR
            run(2, status="queued", name="Security"),  # queued, this PR
            run(3, status="completed"),               # finished
            run(4, prs=(43,)),                        # another PR, same branch name
            run(5, prs=(), head_sha="abc"),           # no membership, exact head
            run(6, prs=(), head_sha="other"),         # no membership, other head
        ])
        self.assertEqual(self.cancel(fake), 0)
        self.assertEqual(fake.cancelled, [1, 2, 5])

    def test_own_run_never_cancelled(self):
        fake = FakeCall([run(7)])
        self.assertEqual(self.cancel(fake, own="7"), 0)
        self.assertEqual(fake.cancelled, [])

    def test_409_counts_as_done(self):
        fake = FakeCall([run(1)], cancel_status={1: 409})
        self.assertEqual(self.cancel(fake), 0)

    def test_other_cancel_failure_fails_after_trying_all(self):
        fake = FakeCall([run(1), run(2)], cancel_status={1: 500})
        self.assertEqual(self.cancel(fake), 1)
        self.assertEqual(fake.cancelled, [1, 2])

    def test_main_requires_env(self):
        self.assertEqual(cancel_runs.main({}, FakeCall([])), 1)


if __name__ == "__main__":
    unittest.main()
