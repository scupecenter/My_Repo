# Content library: AI prompts, letters/minutes/reports, common mistakes

Migration 9928 on the PMO register-templates carrier, settings `content.library`, off by default.
Admin only chooses, activates and adds data; writes need admin.settings edit, a reason, and are audited;
admins are notified through the central notification engine when `notify_admins` is on.

- One table `pmo_content_library` hosted in the existing template engine: kind
  prompt/letter/minutes/report/mistake, bilingual title and body, category, `{{variables}}`,
  system seeds that can be edited, custom items while `allow_custom` is on.
- Seeded ready content (20 items): 6 AI prompts (risk, status, delay, meeting actions,
  benefits, lessons), 4 letters (EOT notice, claim notice, handover, delay recovery), 2 minutes
  (progress, HSE), 3 reports (weekly, monthly executive, final account), 5 common mistakes
  (late notice, no baseline, red without narrative, benefit without owner, HSE without man-hours).
- `content_library_json(kind, q)` searches bilingual titles and codes; `content_library_save` is the
  one write door. While off, every function answers `not_found`.
