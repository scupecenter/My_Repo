# AI evaluation set (the golden cases)

Status: built (fixture + runner). **Nothing here calls a real model in CI.**

## What it is
A small, versioned set of golden cases (`apps/api/test/ai-eval/cases.json`) and a pure runner (`apps/api/src/ai/ai-eval.ts`). One case is: a stable id, the feature, a prompt, and the checks an answer must pass (substrings that must appear, substrings that must not, length bounds). The runner hands every case to a call function and reports one pass/fail with the failures per case; a failing call fails its case and never aborts the set.

## Why
NIST AI RMF's Measure function: an AI feature needs a repeatable check that it still answers as expected after a model swap, a prompt change or a provider move. The set is the yardstick; it grows with every feature PR (each feature adds its cases in the same file).

## How it runs
- **In CI / locally:** `apps/api/test/ai-eval.test.ts` runs the shipped cases through the real streaming client against a fake model server that answers each case with its scripted `fake_reply`. This proves the plumbing (fixture shape, streaming, checks, reporting), never the model.
- **Against a real model:** the same runner with the foundation's connection (Settings > AI, mode read, a configured provider). That run is an admin action against the local server; `fake_reply` is ignored then. A small admin runner endpoint can follow once the features exist; it is not part of this PR.

## Rules
- Ids are stable and kebab-case; a regression names its case.
- Cases assert behaviour (must mention the site, must keep the numbers, must not invent approvals), never exact model wording.
- Keep the set small and fast: one or two cases per feature per change, each under 500 chars of expected answer.
