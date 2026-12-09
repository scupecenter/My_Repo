import { Prisma } from '../generated/prisma/client';

/**
 * D31 (migration 5132): the two far-end flags. The far-end of a site is the MW Far-end Site of its current, non-voided RF & Design record (a site with no
 * such record has none). HUB and Terminal sites have a far-end: one that is blank or N/A is flagged (`hub_terminal_missing_far_end`). Core, MFN and FN
 * sites are fibre sites with no uplink: one with a far-end written is flagged (`fibre_site_with_far_end`); a far-end of N/A is the allowed way to say
 * so. Rows carry the site and the problem, never the value of a field.
 */
export function farEndCheckSql(check: 'hub_terminal_missing_far_end' | 'fibre_site_with_far_end', scope: Prisma.Sql, lim: number): Prisma.Sql {
  const missing = check === 'hub_terminal_missing_far_end';
  return Prisma.sql`
    SELECT s.id::text AS site_id, s.site_code, s.name, s.region_id, s.site_type, ${missing ? 'far_end_missing' : 'far_end_on_fibre_site'}::text AS problem, count(*) OVER () AS total
    FROM sites s
    LEFT JOIN LATERAL (SELECT nullif(btrim(r.data ->> 'mw_far_end_site'), '') AS far_end FROM register_records r
                       WHERE r.register_key = 'rf_design' AND r.site_id = s.id AND r.is_current AND r.state <> 'voided'
                       ORDER BY r.updated_at DESC, r.id LIMIT 1) f ON true
    WHERE s.is_active ${scope}
      AND ${missing
        ? Prisma.sql`lower(btrim(coalesce(s.site_type, ''))) IN ('hub', 'terminal') AND (f.far_end IS NULL OR upper(f.far_end) = 'N/A')`
        : Prisma.sql`lower(btrim(coalesce(s.site_type, ''))) IN ('core', 'mfn', 'fn') AND f.far_end IS NOT NULL AND upper(f.far_end) <> 'N/A'`}
    ORDER BY s.site_code COLLATE "C" LIMIT ${lim}`;
}
