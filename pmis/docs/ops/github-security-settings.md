# GitHub security settings checklist (S-11)

These are repository settings, not code. A repository owner turns them on in **Settings**; this page lists what to set and how to confirm it. Nothing here is changed by a pull request.

| Setting | Where | Expected state | How to confirm |
| --- | --- | --- | --- |
| Secret scanning | Settings > Code security > Secret scanning | On | The Security tab shows "Secret scanning" with no open alerts |
| Push protection | same page | On | A test push of a fake token is refused |
| Code scanning | Settings > Code security > Code scanning | On (the `semgrep` job in CI also runs on every pull request) | Security tab > Code scanning lists a recent run |
| Dependabot alerts and security updates | Settings > Code security | On | Security tab > Dependabot |
| Private vulnerability reporting | Settings > Code security | On (`SECURITY.md` tells reporters to use it) | The "Report a vulnerability" button shows on the Security tab |
| Code owners | `.github/CODEOWNERS` lists two owners; Settings > Branches > main > "Require review from Code Owners" | Two owners listed (PR for S-11 second owner) | Open a draft pull request touching an owned path and read the requested reviewers |

## Notes
- Required status checks on `main` are managed separately (S-13b): the `rls-coverage` job is not a required check until a repository owner adds it.
- Turning these on needs repository admin rights. Record the date and who changed it in the handover file.
