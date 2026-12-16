# AI visual inspection (ISDP-09, migration 12232 + 9970 late binding, contract 0.15.12232)

AI visual inspection is a human reviewer's assistant, first and only. The vision model drafts
findings over quality photos; a person decides. It never accepts a photo, a slot or a work-order
task, never sends anything onward and never deletes anything (`auto_accepted` is always false).

## Flow

1. A caller with the `ai` view right and `sites` view in the region registers a request
   (`POST /ai/visual-inspection`) with a checklist, 1..4 images (JPEG/PNG/WebP, magic-checked,
   never stored) and relations: quality photo (`document_files`/`document_slots`), site, work-order
   task, quality-record reference and key-control-point code. Relations are validated against each
   other and the caller's region membership in the database door; outside scope reads as not found.
2. The model runs through the one AI door (feature `visual_inspection`, `ai_calls` audit, provider
   locks, daily caps, redaction, governance). Its reply must match the closed findings shape;
   a malformed reply leaves the request open for retry, never a guessed draft.
3. The draft carries findings (pass/fail/unclear, evidence, confidence), a diff against the
   checklist, low-confidence codes and sources. Reviewers are notified centrally
   (`ai_visual_draft`).
4. A person approves or rejects the draft (`POST /ai/visual-inspection/:id/decision`; rejection
   needs a reason; maker-checker is a setting, on by default). Settling a draft changes nothing
   else in the system.
5. `GET /ai/visual-inspection` is the region-scoped queue; `GET /ai/visual-inspection/stats` is
   the live dashboard/report reading (counts, pending, average confidence, cost today, by site).

## Settings (`ai.visual`, Settings > AI, all off by default)

Scope kinds (quality photo / site / task / KCP), vision model override, image limits, minimum
confidence, retention days, draft TTL, daily cost cap and per-call cost, external-provider lock,
emergency stop, auto-request on photo upload (queues a `requested` row only; the model still runs
when a person opens it), reviewer notifications, maker-checker, escalation hours. Saved through
`PUT /settings/ai/visual` with reason, If-Match, step-up and audit (`ai_visual_update`).

## Automation and retention

A trigger on `document_files` queues requests while `auto_request_on_photo` is on (uploads never
fail because of it). The daily `ai_visual_retention` job expires stale drafts, escalates pending
drafts once (`ai_visual_escalated`) and purges settled drafts past retention. Photos are untouched.

Migration order: 12232 replays before 1661 (`ai_calls`) and 9639 (`settings_registry`) in
lexicographic order, so its references to those objects are guarded and late-bound in
9970_ai_visual_late_binding, which also re-applies the union shared AI functions after the
later definers. A fresh install and an existing install end in the same state.
