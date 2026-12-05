# DAY1-26: branch protection settings (D42, D45), text and live check only

Status: documentation only. No code, CI or GitHub setting is changed by this PR.

## Why
Muse's verdict on DAY1-26 was "execute": the branch protection settings exist only as paste-ready text in `docs/ops/repo-settings.md` section 2, and the live state could not be checked from the review environment. The check was done on 2026-12-05 with the repository token.

## What this PR does
Adds a live-check table under section 3 of `docs/ops/repo-settings.md`: setting, what the document says, what is live. Result: the 8 required checks, no required approvals, conversation resolution, no force pushes and no deletions all match. Two differences are recorded for the owner, not applied:
1. "Require the branch to be up to date" is off live (the document asks for it).
2. Administrators are not bound by the rule, so a direct push to `main` is still possible (the eleven non-merge commits of 2026-12-04).

## Owner steps (GitHub, not code)
Settings > Branches > edit rule `main`: "Require branches to be up to date before merging" and, when the team agrees, "Do not allow bypassing the above settings". Both are the owner's call; the document says why the second one is left off today.

## Tests
None (text only). The table was produced from `GET /repos/scupecenter/My_Repo/branches/main/protection`.
