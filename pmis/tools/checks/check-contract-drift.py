#!/usr/bin/env python3
"""Contract drift guard (Lane B): OpenAPI operations vs Nest controller routes.

The contract (contracts/openapi.yaml) is the single source of truth for the HTTP
API, but CI only linted it: operations could be promised and never built, or
built and never promised, with nothing failing. This check compares the two
operation sets (method + path, parameter names ignored) and fails on any
difference that is not allow-listed below with a reason. A stale allow-list
entry (the operation got built, or left the contract) also fails, so the list
can only shrink. Run from pmis/: python3 tools/checks/check-contract-drift.py
"""
import glob
import re
import sys

# Promised in the contract, not built in the API yet (verified on main
# 2026-12-06). Each entry is a known gap to build or to remove from the
# contract; it is not permission to add more.
CONTRACT_ONLY = {
    # M365/OIDC sign-in and step-up redirects (local sign-in is built instead).
    "GET /auth/callback", "GET /auth/login", "GET /auth/step-up",
    "GET /auth/step-up/callback", "POST /auth/break-glass",
    # Dashboard slices with no controller route.
    "GET /dashboard/by-region", "GET /dashboard/delay-attribution",
    "GET /dashboard/final-closure", "GET /dashboard/health-index",
    "GET /dashboard/milestone-pipeline",
    # Generated forms / form templates: contract only.
    "GET /form-templates", "POST /form-templates/{}/versions",
    "GET /generated-forms", "GET /generated-forms/{}",
    "GET /generated-forms/{}/download", "PATCH /generated-forms/{}",
    "POST /generated-forms", "POST /generated-forms/{}/generate",
    "POST /generated-forms/{}/void",
    # Personal notification preferences (the /me/notification-prefs route is built).
    "GET /me/notification-preferences", "PUT /me/notification-preferences",
    # Settings index and client-error intake: contract only.
    "GET /settings", "POST /client-errors",
    # Group edit (create/read are built).
    "PATCH /groups/{}",
    # Staff registry: card, visibility and edit are built; list, create,
    # deactivate, reactivate and the TPL-STAFF import are not.
    "GET /staff-registry", "POST /staff-registry", "POST /staff-registry/import",
    "POST /staff-registry/{}/deactivate", "POST /staff-registry/{}/reactivate",
}

# Built in the API, not promised in the contract.
IMPL_ONLY = {
    # Imports settings screen (the upload-policy/match sub-routes are in the contract).
    "GET /settings/imports", "PUT /settings/imports",
    # List-catalogue values import.
    "POST /list-catalogues/{}/values/import",
}

# Legacy alias prefix of the site-master controllers (@Controller(['site-master', 'site360'])).
ALIAS_PREFIXES = ("/site360/", "/site360")


def contract_ops(path="contracts/openapi.yaml"):
    ops, current = set(), None
    for line in open(path, encoding="utf-8"):
        m = re.match(r"  (/\S+):\s*$", line)
        if m:
            current = m.group(1)
            continue
        m = re.match(r"    (get|post|put|patch|delete):\s*$", line)
        if m and current:
            ops.add(f"{m.group(1).upper()} " + re.sub(r"\{[^}]+\}", "{}", current))
    return ops


def controller_ops(pattern="apps/api/src/**/*.controller.ts"):
    ops = set()
    for name in glob.glob(pattern, recursive=True):
        text = open(name, encoding="utf-8").read()
        parts = re.split(r"@Controller\((\[[^\]]*\]|'[^']*'|\"[^\"]*\"|)\)", text)
        for i in range(1, len(parts) - 1, 2):
            bases = re.findall(r"['\"]([^'\"]*)['\"]", parts[i]) or [""]
            for method, route in re.findall(
                r"@(Get|Post|Put|Patch|Delete)\((?:['\"]([^'\"]*)['\"])?\)", parts[i + 1]
            ):
                for base in bases:
                    full = "/" + "/".join(
                        x.strip("/") for x in (base, route or "") if x.strip("/")
                    )
                    if full.startswith(ALIAS_PREFIXES):
                        continue
                    ops.add(f"{method.upper()} " + re.sub(r":[A-Za-z_]+", "{}", full))
    return ops


def main():
    contract, impl = contract_ops(), controller_ops()
    problems = []
    for op in sorted(contract - impl - CONTRACT_ONLY):
        problems.append(f"in contract, not built, not allow-listed: {op}")
    for op in sorted(impl - contract - IMPL_ONLY):
        problems.append(f"built, not in contract, not allow-listed: {op}")
    for op in sorted(CONTRACT_ONLY - (contract - impl)):
        problems.append(f"stale CONTRACT_ONLY entry (built or removed): {op}")
    for op in sorted(IMPL_ONLY - (impl - contract)):
        problems.append(f"stale IMPL_ONLY entry (promised or removed): {op}")
    if problems:
        print("contract drift:")
        print("\n".join("  " + p for p in problems))
        return 1
    print(
        f"contract drift ok: {len(contract)} contract operations, "
        f"{len(impl)} controller routes, {len(CONTRACT_ONLY)} known unbuilt, "
        f"{len(IMPL_ONLY)} known unpromised"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
