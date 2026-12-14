-- 11619_report_board_pack: board pack settings for the Report Center (P1 point 19;
-- assembly rules in reports/board-pack.rules.ts over the existing catalogue).
-- Mirror: prisma/migrations/11619_report_board_pack/migration.sql (byte-identical).
-- One versioned document, off by default. RESET: configuration (KEEP).

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.board_pack',
  '{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true}'::jsonb,
  'Board pack (migration 11619): assembled sections over the Report Center catalogue. Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;
