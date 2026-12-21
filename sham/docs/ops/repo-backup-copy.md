# Repository copy on the owner's cloud drive (AH-68)

One rule: whenever work is complete locally and pushed to GitHub, or work stops with nothing new, the drive copy is updated so it mirrors the latest GitHub state. This note is the procedure. It changes no code, no setting and no permission.

## What exists

- One copy on the owner's cloud drive, in a private folder that is not shared with anyone.
- One isolated copy kept by the assistant, outside the drive and outside the repository host.
- Both are a full `git bundle` of the repository: every branch and the whole history. Never a partial export.
- Never more than one copy in each place. A new copy replaces the old one.
- A scheduled refresh runs every 12 hours. The rule above refreshes it earlier when work is pushed.

## Gates

1. The copy reflects pushed work, even if it is unreviewed or unmerged. Nothing local-only is included, because nothing stays local: built work is pushed first.
2. The first full upload, and any upload after a gap, happens only after the owner's permission and after every item in the list is built and pushed with zero verification errors.
3. The copy holds no secrets: no tokens, passwords, `.env` files or key material. Run the check below before every upload.

## Steps

1. Confirm the work is pushed: `git status` is clean in every working copy that holds work, and `git log origin/<branch>..<branch>` is empty for each branch.
2. Fetch every branch and pull-request head from the host: `git fetch --all --prune` and `git fetch origin '+refs/pull/*/head:refs/remotes/pr/*'`.
3. Make the bundle: `git bundle create repo-YYYY-MM-DD-HHMM.bundle --all`, then `git bundle verify repo-YYYY-MM-DD-HHMM.bundle`.
4. Secret check: scan the bundle's tree for tracked key files and tokens (`git ls-files | grep -Ei '\.env|\.pem|id_rsa|secret'` and a pattern scan of the history). Stop and report if anything matches.
5. Record the head of `main` and the number of branches in a small text file next to the bundle (`repo-YYYY-MM-DD-HHMM.txt`).
6. Upload the bundle and the text file to the private drive folder. Delete the previous pair there. Check the folder holds exactly one pair and that the sharing setting is "restricted".
7. Replace the isolated copy the same way: one pair only.
8. Write the result in one line: time, `main` head, bundle size, both places updated.

## Restore

`git clone repo-YYYY-MM-DD-HHMM.bundle restored`, then `cd restored && git bundle verify ../repo-YYYY-MM-DD-HHMM.bundle`. Every branch is available as `origin/<branch>`; pull-request heads are under `refs/remotes/pr/`. To make a new host repository, create an empty one and push each wanted ref to it.

## Not covered

The database, uploaded files and server settings. Those follow `../../infra/RUNBOOK.md` and `../../infra/restore-drill.md`.
