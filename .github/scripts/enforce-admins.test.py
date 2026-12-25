#!/usr/bin/env python3
"""Unit tests for enforce-admins.py (stdlib only, mocked HTTP, no token).

The fake records every request, so the tests prove the narrowness of
the activation: exactly one write, the POST to
``branches/main/protection/enforce_admins``, and no write at all while
main is red, still running, or protected differently than recorded.
"""
import copy
import importlib.util
import os
import unittest

_spec = importlib.util.spec_from_file_location(
    "enforce_admins",
    os.path.join(os.path.dirname(__file__), "enforce-admins.py"))
enforce_admins = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(enforce_admins)

HEAD = "a" * 40


def protection(contexts=None, strict=False, enforced=False):
    contexts = list(enforce_admins.EXPECTED_CONTEXTS
                    if contexts is None else contexts)
    return {
        "required_status_checks": {
            "strict": strict,
            "contexts": contexts,
            "checks": [{"context": c, "app_id": 15368} for c in contexts]},
        "enforce_admins": {"enabled": enforced},
        "required_pull_request_reviews": {
            "required_approving_review_count": 0},
        "required_conversation_resolution": {"enabled": True},
        "required_linear_history": {"enabled": False},
        "allow_force_pushes": {"enabled": False},
        "allow_deletions": {"enabled": False},
        "block_creations": {"enabled": False},
        "lock_branch": {"enabled": False},
    }


def check_run(name, status="completed", conclusion="success"):
    return {"name": name, "status": status, "conclusion": conclusion}


class FakeCall:
    """In-memory GitHub: green main, recorded protection, proof rejected."""

    def __init__(self, runs=None, prot=None, proof_status=422,
                 post_enables=True):
        self.head = HEAD
        self.runs = ([check_run(c) for c in enforce_admins.EXPECTED_CONTEXTS]
                     + [check_run("CodeQL", conclusion="skipped")]
                     if runs is None else runs)
        self.prot = protection() if prot is None else prot
        self.proof_status = proof_status
        self.post_enables = post_enables
        self.calls = []

    def __call__(self, method, path, token, body=None):
        self.calls.append((method, path, body))
        if path.endswith("/git/ref/heads/main") and method == "GET":
            return 200, {"object": {"sha": self.head}}
        if "/check-runs" in path:
            return 200, {"total_count": len(self.runs),
                         "check_runs": self.runs}
        if path.endswith("/protection/enforce_admins"):
            if self.post_enables:
                self.prot["enforce_admins"]["enabled"] = True
            return 200, {"enabled": self.prot["enforce_admins"]["enabled"]}
        if path.endswith("/branches/main/protection"):
            return 200, copy.deepcopy(self.prot)
        if path.endswith(f"/git/commits/{HEAD}") and method == "GET":
            return 200, {"tree": {"sha": "tree1"}}
        if path.endswith("/git/commits") and method == "POST":
            return 201, {"sha": "proofcommit"}
        if path.endswith("/git/refs/heads/main") and method == "PATCH":
            if 200 <= self.proof_status < 300:
                self.head = body["sha"]
            return self.proof_status, {"message": "protected branch"}
        raise AssertionError(f"unexpected request {method} {path}")

    def writes(self):
        return [(m, p) for m, p, _ in self.calls if m != "GET"]


class EnforceAdminsTest(unittest.TestCase):
    def activate(self, fake, **kwargs):
        return enforce_admins.activate(
            "scupecenter/My_Repo", "main", "t", fake, **kwargs)

    def test_happy_path_one_narrow_post_readback_and_proof(self):
        fake = FakeCall()
        result = self.activate(fake, prove=True)
        self.assertTrue(result["enforce_admins_after"])
        self.assertTrue(result["direct_push_rejected"])
        self.assertTrue(result["head_unchanged"])
        self.assertEqual(result["required_contexts"], 8)
        self.assertEqual(result["strict"], False)
        posts = [p for m, p in fake.writes()
                 if p.endswith("/protection/enforce_admins")]
        self.assertEqual(len(posts), 1)
        # No protection rewrite of any kind: no PUT/PATCH on protection.
        self.assertFalse(any(
            m in ("PUT", "PATCH") and "/protection" in p
            for m, p in fake.writes()))
        self.assertEqual(fake.head, HEAD)

    def test_red_main_blocks_activation_with_no_write(self):
        runs = [check_run("Merge gate", conclusion="failure")]
        fake = FakeCall(runs=runs)
        with self.assertRaises(enforce_admins.ActivationError):
            self.activate(fake, prove=True)
        self.assertEqual(fake.writes(), [])

    def test_pending_main_blocks_activation_with_no_write(self):
        runs = [check_run("Web", status="in_progress", conclusion=None)]
        fake = FakeCall(runs=runs)
        with self.assertRaises(enforce_admins.ActivationError):
            self.activate(fake)
        self.assertEqual(fake.writes(), [])

    def test_no_check_runs_is_not_proven_green(self):
        fake = FakeCall(runs=[])
        with self.assertRaises(enforce_admins.ActivationError):
            self.activate(fake)
        self.assertEqual(fake.writes(), [])

    def test_context_set_mismatch_blocks_activation(self):
        prot = protection(contexts=enforce_admins.EXPECTED_CONTEXTS[:7])
        fake = FakeCall(prot=prot)
        with self.assertRaises(enforce_admins.ActivationError):
            self.activate(fake)
        self.assertEqual(fake.writes(), [])

    def test_strict_true_blocks_activation(self):
        fake = FakeCall(prot=protection(strict=True))
        with self.assertRaises(enforce_admins.ActivationError):
            self.activate(fake)
        self.assertEqual(fake.writes(), [])

    def test_dry_run_writes_nothing(self):
        fake = FakeCall()
        result = self.activate(fake, dry_run=True, prove=True)
        self.assertTrue(result["would_activate"])
        self.assertEqual(fake.writes(), [])
        self.assertFalse(fake.prot["enforce_admins"]["enabled"])

    def test_already_enabled_skips_post_but_still_proves(self):
        fake = FakeCall(prot=protection(enforced=True))
        result = self.activate(fake, prove=True)
        self.assertTrue(result["already_enabled"])
        self.assertTrue(result["direct_push_rejected"])
        self.assertFalse(any(
            p.endswith("/protection/enforce_admins")
            for _, p in fake.writes()))

    def test_readback_still_disabled_fails_loudly(self):
        fake = FakeCall(post_enables=False)
        with self.assertRaises(enforce_admins.ActivationError):
            self.activate(fake)

    def test_accepted_direct_push_is_an_alert_not_a_proof(self):
        fake = FakeCall(proof_status=200)
        with self.assertRaises(enforce_admins.ActivationError) as ctx:
            self.activate(fake, prove=True)
        self.assertIn("NOT rejected", str(ctx.exception))

    def test_403_on_proof_is_a_stop_not_a_proof(self):
        fake = FakeCall(proof_status=403)
        with self.assertRaises(enforce_admins.ActivationError) as ctx:
            self.activate(fake, prove=True)
        self.assertIn("STOP", str(ctx.exception))

    def test_main_requires_a_token(self):
        self.assertEqual(enforce_admins.main([], {}, FakeCall()), 2)


if __name__ == "__main__":
    unittest.main()
