# Plan: genericize names in comments

Status: built in this PR. Spec: `docs/plans/specs/genericize-comments.md`.

1. List files that carry the names; exclude migrations, mirrors, generated and contract files.
2. Rewrite comment text and test titles with a script that asserts the code part of each line is unchanged.
3. Review the diff for sentences that became odd; revert files where the sentence quotes the name as a fact.
4. Ready PR, comment lines only; CI is the check.
