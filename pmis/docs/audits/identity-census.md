# Identity census

## Purpose

Every commit on `main` carries an author identity and a committer identity
(name and email; GitHub also records the linked account login when the email
belongs to an account). This census classifies every identity in `main`
history, re-attributes what can be proven from repository evidence, and
documents what cannot — so no commit is silently attributed to an unknown
person, and no new commit arrives with an unverified identity.

Re-attribution changes this record and the baseline file only. History is
never rewritten: no commit is amended, rebased or re-authored.

## Census snapshot

- Source: GitHub API commit list for `main`, paginated in full (100 per page).
- Main head at census: `490bead900c28ed4e15e866da6043eeb061a09f8`
- Census date: 2026-12-12
- Total commits on `main`: **4216** (author dates 2026-08-12 to 2026-12-11;
  1473 merge commits; 1871 commits carry a verified signature)
- Distinct identities (author or committer email): **46**
  (44 as author, 42 as committer)
- Authored by the owner account: **2749** (65.2%);
  authored by non-owner identities: **1467** (34.8%)
- Largest non-owner author identities: `noreply@anthropic.com` (687),
  `agent@instinct.com` (266), `dev@example.com` (79),
  `y.gashot@mscit.ly` (76, name `MsCiT`, account `mscit-admin`)

Earlier planning figures (1,826 commits, 1,032 non-owner, 76 from
`y.gashot@mscit.ly`) described an older, shorter history. The 76 still holds
exactly; the totals have since grown with `main`, and the figures above are
the live re-derivation at the recorded head.

## Classification summary

| Classification | Identities | As author | As committer |
| --- | ---: | ---: | ---: |
| owner | 4 | 2749 | 1605 |
| known-person | 3 | 138 | 62 |
| known-agent | 13 | 1074 | 2308 |
| unknown | 26 | 255 | 241 |
| **Total** | **46** | **4216** | **4216** |

Classifications, and the evidence each one requires:

- `owner` — the repository owner account. Evidence: GitHub links the email to
  the `scupecenter` account login, or (one row) the address is a spelling
  variant carrying the same account-id prefix and name.
- `known-person` — a named person or named account as stated in the commit
  metadata. Evidence: full name and/or a real account login with a
  non-placeholder address. The person behind an account is claimed only as
  far as the metadata states it; nobody is identified by guessing.
- `known-agent` — a specific named agent system or platform automation.
  Evidence: the name/email identify that system (for example the `Claude`,
  `Instinct` and `Muse` rows, `dependabot[bot]`, and the platform committer
  `web-flow`). Which human operated an agent is not claimed.
- `unknown` — a role label (`build`, `builder`, `dev`, …) and/or a
  placeholder address (`example.com`, `example.invalid`, `localhost`, …).
  The operator cannot be proven from commit metadata. These rows stay
  documented as unknown; they are never re-attributed and never dropped.

## Identity map

Names and emails below are reproduced verbatim from commit metadata.

| Email | Name(s) seen | Account login | Author | Committer | First | Last | Classification | Evidence / re-attribution |
| --- | --- | --- | ---: | ---: | --- | --- | --- | --- |
| 274085065+scupecenter@users.noreply.github.com | Ahmed; scupecenter | scupecenter | 2476 | 1344 | 2026-10-17 | 2026-12-11 | owner | account login `scupecenter` (repository owner account); names `scupecenter` and `Ahmed` are the same account |
| noreply@anthropic.com | Claude | claude | 687 | 687 | 2026-09-20 | 2026-12-08 | known-agent | account login `claude`; also named in `Co-authored-by` trailers |
| noreply@github.com | GitHub | web-flow | 0 | 1184 | 2026-08-12 | 2026-12-11 | known-agent | platform committer identity (`web-flow`), committer only — web merges/squashes |
| agent@instinct.com | Instinct; Instinct Agent | — | 266 | 284 | 2026-11-25 | 2026-12-10 | known-agent | named agent identity; also named in `Co-authored-by` trailers |
| scupecenter@users.noreply.github.com | scupecenter | scupecenter | 261 | 259 | 2026-12-01 | 2026-12-09 | owner | account login `scupecenter` |
| muse@local | Muse | — | 53 | 100 | 2026-12-07 | 2026-12-08 | known-agent | named agent identity (local address) |
| dev@example.com | dev | Fancyhe1 | 79 | 61 | 2026-11-25 | 2026-11-26 | unknown | account login `Fancyhe1` exists, but name/email are placeholders — operator unprovable |
| bot@users.noreply.github.com | build-worker | bot | 65 | 65 | 2026-12-04 | 2026-12-09 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| ahmed@scupecenter.com | Ahmed Omran | — | 59 | 59 | 2026-12-03 | 2026-12-04 | known-person | full name as stated in the metadata; no account link — not re-attributed to the owner account on name alone |
| y.gashot@mscit.ly | MsCiT | mscit-admin | 76 | 0 | 2026-10-29 | 2026-11-25 | known-person | account login `mscit-admin`, name `MsCiT`; the person behind the account is not proven by commit metadata and is not guessed |
| instinct@users.noreply.github.com | Instinct; Instinct Agent | instinct | 31 | 31 | 2026-11-27 | 2026-11-30 | known-agent | account login `instinct` |
| a@b.c | build agent | cincrement | 17 | 17 | 2026-11-27 | 2026-11-27 | unknown | account login `cincrement` exists, but name/email are placeholders — operator unprovable |
| agent3@example.invalid | GSDN-build-agent-3 | — | 16 | 16 | 2026-11-27 | 2026-11-28 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| builder@example.invalid | Builder 6; builder | — | 10 | 17 | 2026-11-29 | 2026-12-04 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| pmis@example.invalid | pmis | — | 11 | 11 | 2026-11-25 | 2026-11-25 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| builder8@users.noreply.github.com | Builder 8 | builder8 | 10 | 10 | 2026-12-04 | 2026-12-07 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| 49699333+dependabot[bot]@users.noreply.github.com | dependabot[bot] | dependabot[bot] | 16 | 0 | 2026-11-27 | 2026-12-10 | known-agent | platform automation account `dependabot[bot]` |
| build@example.com | build | — | 8 | 8 | 2026-12-08 | 2026-12-08 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| bot@example.com | gsdn-bot | rhoggs-bot-test-account | 6 | 6 | 2026-12-02 | 2026-12-02 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| instinct@example.invalid | instinct | — | 6 | 6 | 2026-11-27 | 2026-11-27 | known-agent | name/email identify the same named agent system as its other rows; operator beyond that is not claimed |
| build-agent@users.noreply.github.com | GSDN build agent; build-agent | build-agent | 6 | 5 | 2026-12-02 | 2026-12-08 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| noreply@instinct.invalid | Instinct | — | 5 | 5 | 2026-11-25 | 2026-11-25 | known-agent | name/email identify the same named agent system as its other rows; operator beyond that is not claimed |
| scupecenter@gmail.com | scupecenter | scupecenter | 10 | 0 | 2026-08-12 | 2026-09-20 | owner | account login `scupecenter` |
| builder@users.noreply.github.com | Instinct builder; Instinct-builder | builder | 4 | 4 | 2026-11-29 | 2026-11-30 | known-agent | name/email identify the same named agent system as its other rows; operator beyond that is not claimed |
| fix@sham.local | sham-fix | — | 4 | 4 | 2026-12-09 | 2026-12-10 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| ahmed-agent@users.noreply.github.com | Instinct Agent | Ahmed-Agent | 3 | 3 | 2026-11-28 | 2026-11-28 | known-agent | name/email identify the same named agent system as its other rows; operator beyond that is not claimed |
| d@e.invalid | d | — | 3 | 3 | 2026-11-27 | 2026-11-27 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| noreply@users.noreply.github.com | Ahmed Omran | noreply | 3 | 3 | 2026-12-05 | 2026-12-05 | known-person | full name as stated; generic noreply address, no account link — not re-attributed on name alone |
| 274085065+scupecenter@users.noreply.com | scupecenter | — | 2 | 2 | 2026-12-06 | 2026-12-06 | owner | no account link; same account-id prefix and name as the owner noreply address, domain missing `.github` — re-attributed to the owner account as a spelling variant |
| a@e.invalid | a | — | 2 | 2 | 2026-11-27 | 2026-11-27 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| build-worker@local | build-worker | — | 2 | 2 | 2026-12-09 | 2026-12-09 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| build@gsdn.invalid | GSDN build agent | — | 2 | 2 | 2026-11-28 | 2026-11-28 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| dev@example.invalid | GSDN dev; gsdn-dev | — | 2 | 2 | 2026-11-27 | 2026-11-28 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| muse@example.com | Muse | — | 2 | 2 | 2026-12-07 | 2026-12-07 | known-agent | named agent identity (placeholder domain) |
| registers-agent@users.noreply.github.com | registers-agent | — | 2 | 2 | 2026-12-05 | 2026-12-05 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| builder@localhost | Builder; Instinct Builder | — | 2 | 1 | 2026-11-29 | 2026-12-02 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| agent@users.noreply.github.com | GSDN data-entry agent | agent | 1 | 1 | 2026-11-27 | 2026-11-27 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| build@example.invalid | gsdn-build | — | 1 | 1 | 2026-12-07 | 2026-12-07 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| build@users.noreply.github.com | build-agent | build | 1 | 1 | 2026-11-28 | 2026-11-28 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| build@x | build | — | 1 | 1 | 2026-12-07 | 2026-12-07 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| ci@example.invalid | ci | — | 1 | 1 | 2026-12-08 | 2026-12-08 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| merger@example.invalid | merger | — | 1 | 1 | 2026-12-08 | 2026-12-08 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| s@x | s | sedbs | 1 | 1 | 2026-11-29 | 2026-11-29 | unknown | account login `sedbs` exists, but name/email are placeholders — operator unprovable |
| worker@localhost | instinct-worker | — | 1 | 1 | 2026-12-09 | 2026-12-09 | known-agent | name/email identify the same named agent system as its other rows; operator beyond that is not claimed |
| b@x.test | builder | — | 1 | 0 | 2026-12-05 | 2026-12-05 | unknown | role label and/or placeholder address only; operator unprovable from commit metadata |
| noreply@example.invalid | Instinct build agent D | — | 0 | 1 | 2026-12-01 | 2026-12-01 | known-agent | name/email identify the same named agent system as its other rows; operator beyond that is not claimed |

## Re-attribution rules

Re-attribute an identity only where it can be proven. Proof is one of:

1. Account link: GitHub records the same account login for the email.
2. Same identity, two spellings: the name and a unique identifier (such as
   the account-id prefix of a noreply address) tie the rows together.
3. A trailer in the commit itself: `Co-authored-by:` or `Signed-off-by:`
   naming the identity (for example the agent trailers already in history).
4. A documented handover or owner confirmation recorded in writing in this
   document, with its date.

A matching name alone is not proof (see the `known-person` rows with no
account link), and a role label is never proof. If none of the above holds,
the identity is `unknown`: it stays in the table with its counts, and the
reason it cannot be proven is stated. An unknown identity is never
re-attributed, never deleted from the table, and never silently dropped
from the count.

## The verified-identity rule for new commits

Every new commit must carry a recorded identity: its author email and its
committer email must both appear in
`pmis/tools/checks/identity-baseline.txt`. The baseline records every
identity already in history at this census (grandfathered, with its
classification above — baseline membership is not verification, and the
`unknown` rows remain unknown). The check therefore gates only **new**
identities:

- The CI wiring is the workflow in the appendix below
  (`.github/workflows/identity-census.yml`): on every pull request it checks
  the pull request's commits and **fails** when a new unverified identity
  appears; weekly (Mondays 06:00 UTC) and on demand it re-checks the last
  7 days of `main` and regenerates the census as a build artifact, so a new
  identity that reaches `main` by any route alerts through the normal CI
  failure notification. Gating (rather than advisory) is safe here
  precisely because the baseline grandfathers all of history: nothing
  already recorded can fail, and the only way to fail is to introduce an
  identity nobody has documented.
- Activation note: the credential used to build this change cannot write
  workflow files (GitHub returned 403 "Resource not accessible by personal
  access token" for `.github/workflows/identity-census.yml`), so the
  workflow is recorded verbatim in the appendix and must be added as that
  exact file by a credential with workflow write access. Until then the
  check runs by hand with the commands below; the census, baseline,
  generator and check themselves are complete.
- A genuinely new person or agent is added by documenting it in this file
  with evidence under the rules above and adding its email and
  classification to the baseline **in the same change** — never by adding
  the email alone to make the check pass.

Run the tools by hand from a checkout:

```sh
node pmis/tools/checks/identity-census.mjs --repo . --out /tmp/identity-census.md
sh pmis/tools/checks/check-commit-identities.sh --range origin/main..HEAD
sh pmis/tools/checks/check-commit-identities.sh --since "7 days ago"
```

The generator groups by author and committer email and takes each row's
classification from the baseline; an identity missing from the baseline is
reported as `new-unverified` and the generator exits non-zero. It never
guesses who an identity is.

## Settings surface

There is deliberately no in-application setting for this rule. Commit
identity is a repository/CI concern: the application settings govern runtime
product behaviour and cannot see or enforce git author/committer metadata,
so an in-app toggle would be a disconnected switch that enforces nothing.
The rule's settings surface is the baseline file (the recorded identity set
with classifications) plus the workflow in the appendix (pull-request gate,
weekly check);
changing either is a reviewed repository change, which is the correct
control point for who may author commits.

## Appendix: CI workflow to activate

Add this exact file as `.github/workflows/identity-census.yml` (see the
activation note above), then delete this appendix.

```yaml
# Identity census check (K-2): gate new unverified commit identities.
# The baseline (pmis/tools/checks/identity-baseline.txt) records every identity
# already in main history at the census, so this check can only fail on a NEW
# author/committer identity that nobody has documented with evidence in
# pmis/docs/audits/identity-census.md. That is why it gates pull requests
# instead of merely advising: nothing already recorded can fail it.
# Weekly, the last 7 days of main are re-checked and the census regenerated
# as an artifact, so a new identity reaching main by any route alerts through
# the normal CI failure notification.
name: Identity census

on:
  pull_request:
    branches: [main]
  schedule:
    - cron: '0 6 * * 1'
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: identity-census-${{ github.event_name }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  identity-census:
    name: Commit identities against the recorded baseline
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v4, pinned by commit (S-5)
        with:
          persist-credentials: false
          fetch-depth: 0
      - uses: actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v4, pinned by commit (S-5)
        with:
          node-version: '24'
      # On a pull request HEAD is the merge commit, so HEAD^1..HEAD is the
      # merge commit plus every commit the pull request adds.
      - name: Check pull request commits for new unverified identities
        if: github.event_name == 'pull_request'
        run: sh pmis/tools/checks/check-commit-identities.sh --range 'HEAD^1..HEAD'
      - name: Check the last 7 days of main for new unverified identities
        if: github.event_name != 'pull_request'
        run: sh pmis/tools/checks/check-commit-identities.sh --since '7 days ago'
      - name: Regenerate the census
        if: github.event_name != 'pull_request'
        run: node pmis/tools/checks/identity-census.mjs --repo . --since '7 days ago' --out identity-census-weekly.md
      - name: Keep the generated census
        if: github.event_name != 'pull_request'
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7, pinned by commit (S-5)
        with:
          name: identity-census-weekly
          path: identity-census-weekly.md
```
