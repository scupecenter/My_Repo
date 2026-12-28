#!/usr/bin/env python3
"""Unit tests for fetch-lcov-artifacts.py (stdlib only, no network)."""
import importlib.util
import io
import json
import os
import tempfile
import unittest
import zipfile

_spec = importlib.util.spec_from_file_location(
    "fetch_lcov", os.path.join(os.path.dirname(__file__), "fetch-lcov-artifacts.py"))
fetch_lcov = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fetch_lcov)

SHA = "a" * 40
LCOV = b"TN:\nSF:src/app.ts\nDA:1,1\nend_of_record\n"


def make_zip(content=LCOV, name="lcov.info"):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(name, content)
    return buf.getvalue()


def fake_fetch(artifacts, zips, runs=None):
    def fetch(url, token):
        if "/actions/workflows/ci.yml/runs" in url:
            return json.dumps({"workflow_runs": runs or []}).encode()
        if url.endswith("/artifacts?per_page=100"):
            return json.dumps({"artifacts": artifacts}).encode()
        for artifact_id, blob in zips.items():
            if f"/actions/artifacts/{artifact_id}/zip" in url:
                return blob
        raise AssertionError(f"unexpected url {url}")
    return fetch


class FetchArtifactsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def both(self):
        artifacts = [
            {"id": 1, "name": f"lcov-api-{SHA}", "expired": False},
            {"id": 2, "name": f"lcov-web-{SHA}", "expired": False},
        ]
        return fake_fetch(artifacts, {1: make_zip(), 2: make_zip()})

    def test_both_artifacts_land(self):
        self.assertTrue(fetch_lcov.fetch_artifacts(
            "o/r", SHA, 9, "t", self.both(), root=self.tmp.name))
        for target in fetch_lcov.TARGETS.values():
            with open(os.path.join(self.tmp.name, target), "rb") as fh:
                self.assertEqual(fh.read(), LCOV)

    def test_missing_artifact_raises_and_cleans_partial(self):
        artifacts = [{"id": 1, "name": f"lcov-api-{SHA}", "expired": False}]
        fetch = fake_fetch(artifacts, {1: make_zip()})
        with self.assertRaises(LookupError):
            fetch_lcov.fetch_artifacts("o/r", SHA, 9, "t", fetch, root=self.tmp.name)
        self.assertFalse(os.path.exists(
            os.path.join(self.tmp.name, fetch_lcov.TARGETS["api"])))

    def test_expired_artifact_is_missing(self):
        artifacts = [
            {"id": 1, "name": f"lcov-api-{SHA}", "expired": True},
            {"id": 2, "name": f"lcov-web-{SHA}", "expired": False},
        ]
        fetch = fake_fetch(artifacts, {1: make_zip(), 2: make_zip()})
        with self.assertRaises(LookupError):
            fetch_lcov.fetch_artifacts("o/r", SHA, 9, "t", fetch, root=self.tmp.name)

    def test_empty_lcov_rejected(self):
        artifacts = [
            {"id": 1, "name": f"lcov-api-{SHA}", "expired": False},
            {"id": 2, "name": f"lcov-web-{SHA}", "expired": False},
        ]
        fetch = fake_fetch(artifacts, {1: make_zip(b""), 2: make_zip()})
        with self.assertRaises(ValueError):
            fetch_lcov.fetch_artifacts("o/r", SHA, 9, "t", fetch, root=self.tmp.name)

    def test_find_ci_run_picks_successful_main_push(self):
        runs = [
            {"id": 5, "conclusion": "failure", "head_branch": "main", "event": "push"},
            {"id": 6, "conclusion": "success", "head_branch": "feat/x", "event": "push"},
            {"id": 7, "conclusion": "success", "head_branch": "main", "event": "push"},
        ]
        fetch = fake_fetch([], {}, runs=runs)
        self.assertEqual(fetch_lcov.find_ci_run("o/r", SHA, "t", fetch), 7)

    def test_main_falls_back_safely_without_run(self):
        out = os.path.join(self.tmp.name, "out")
        env = {"GITHUB_TOKEN": "t", "GITHUB_REPOSITORY": "o/r",
               "HEAD_SHA": SHA, "GITHUB_OUTPUT": out}
        fetch = fake_fetch([], {}, runs=[])
        self.assertEqual(fetch_lcov.main(env, fetch), 0)
        with open(out) as fh:
            self.assertEqual(fh.read(), "found=false\n")


if __name__ == "__main__":
    unittest.main()
