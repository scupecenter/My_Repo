# Plan: Document Transmittals

1. Done here (migration 2350): the `transmittals` register on the register framework, off by default, with lists, fields, template, nav key, Matrix row (empty), data-reset part, declared links and an off reply-due radar entry. Spec `docs/spec/transmittals.md`, ops `docs/ops/transmittals.md`.
2. Next, when GR-15 (per-register auto-numbering) merges: turn it on for `transmittals` in Settings; no code change here.
3. Next, when FR-4 (file sources) merges: add the file-sources link to this register.
4. Next, after the first use: whether an answered transmittal should stop the reply-due radar (needs a stop field in the radar, a change to the radar itself).
