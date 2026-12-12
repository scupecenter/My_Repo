# Changelog fragments

Each pull request that changes behaviour adds one file here: `changelog.d/<pr-number-or-short-name>.md`.

Format (Arabic text, one file per change):

```
kind: إضافة
title: عنوان قصير للتغيير
- سطر يشرح ما تغيّر ولماذا.
- سطر آخر عند الحاجة.
```

`kind` is one of: قرارات, إضافة, تعديل, أمان, مفتوح (the headings used in `CHANGELOG.md`).

At release time the maintainer runs `bash tools/release/release-notes.sh --version X.Y.Z --apply`. It writes the new section at the top of `CHANGELOG.md`
(newest first), saves the same text to `docs/releases/X.Y.Z.md`, updates `VERSION`, and removes the fragments. Without `--apply` it only prints the notes.
`bash tools/release/release-notes.sh --check` validates every fragment (used by CI).
