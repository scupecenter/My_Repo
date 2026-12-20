-- 9997_assignment_project_scope_late_binding: install the project foreign
-- keys, grants and notification backfill of 12312 that lexicographic order
-- skipped on a fresh install (12312 replays before 2640 creates projects and
-- sites.project_id, and before the portfolio tables). Mirror:
-- db/sql/9997_assignment_project_scope_late_binding.sql (kept byte-identical).
-- Every step is guarded and idempotent; on a database where 12312 already
-- bound everything this changes nothing.

DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL
     AND to_regclass('public.user_role_assignment_projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_assignment_projects_project_id_fkey') THEN
    ALTER TABLE public.user_role_assignment_projects
      ADD CONSTRAINT user_role_assignment_projects_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE RESTRICT;
  END IF;
  IF to_regclass('public.projects') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'project_id')
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_project_id_fkey') THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    IF to_regclass('public.projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.projects TO pmis_identity_owner';
    END IF;
    IF to_regclass('public.project_members') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.project_members TO pmis_identity_owner';
    END IF;
    IF to_regclass('public.pmo_portfolio_members') IS NOT NULL
       AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.pmo_portfolio_members, public.pmo_portfolio_projects TO pmis_identity_owner';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    IF to_regclass('public.project_members') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.project_members TO pmis_definer';
    END IF;
    IF to_regclass('public.pmo_portfolio_members') IS NOT NULL
       AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.pmo_portfolio_members, public.pmo_portfolio_projects TO pmis_definer';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    IF to_regclass('public.project_members') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.project_members TO sham_definer';
    END IF;
    IF to_regclass('public.pmo_portfolio_members') IS NOT NULL
       AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON public.pmo_portfolio_members, public.pmo_portfolio_projects TO sham_definer';
    END IF;
  END IF;
END $$;

-- Notification project backfill (12312), now that sites.project_id exists.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id')
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'project_id') THEN
    EXECUTE $q$
      UPDATE notifications n SET project_id = s.project_id
        FROM task_instances t JOIN sites s ON s.id = t.site_id
       WHERE n.project_id IS NULL AND n.task_id = t.id AND s.project_id IS NOT NULL;
      UPDATE notifications n SET project_id = s.project_id
        FROM register_records r JOIN sites s ON s.id = r.site_id
       WHERE n.project_id IS NULL AND n.task_id IS NULL AND s.project_id IS NOT NULL
         AND n.link ~ '^/registers/[^/]+/records/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
         AND r.id = (regexp_match(n.link, '^/registers/[^/]+/records/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$'))[1]::uuid
         AND r.register_key = (regexp_match(n.link, '^/registers/([^/]+)/records/'))[1];
    $q$;
  END IF;
END $$;
